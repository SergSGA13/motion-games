// Правила забега без графики: скорость от темпа бега, прыжки, приседания, повороты, финиш.
// Ввод каждого игрока за кадр: { rate: шагов в секунду, jump: прыгнул в этом кадре,
// squat: сидит, lean: -1 влево, 0 прямо, 1 вправо }.

export const RULES = {
  maxSpeed: 12,       // м/с
  stepToSpeed: 3.6,   // 2,5 шага в секунду дают 9 м/с
  accel: 5,
  decel: 4,
  softDecel: 1,       // в прыжке и в приседе скорость почти не падает
  gravity: 16,
  jumpV: 5.6,         // прыжок около 1 м высотой и 0,7 с в воздухе
  clearH: 0.42,       // над барьером надо быть хотя бы так высоко
  squatGrace: 0.35,   // под балкой засчитываем, если встал совсем недавно
  stumbleTime: 0.9,
  stumbleSpeed: 0.35,
  turnSlow: 0.55,     // в повороте без наклона скорость падает почти вдвое
  finishWait: 20,     // после первого финиша ждём второго столько секунд
};

export const LANES = [-1.05, 1.05];

function newPlayer(i) {
  return {
    i, lane: LANES[i],
    dist: 0, speed: 0, y: 0, vy: 0,
    squat: false, squatT: -9, lean: 0, stumble: 0,
    finished: false, time: null, place: null,
    hits: 0, clears: 0, turnsOk: 0, turnsBad: 0,
    turnGood: 0, turnTotal: 0, turnWarn: false,
    phase: 0, lastHit: -9,
  };
}

export class Race {
  constructor(track, rules = {}) {
    this.track = track;
    this.R = { ...RULES, ...rules };
    this.t = 0;
    this.players = [newPlayer(0), newPlayer(1)];
    this.finishedCount = 0;
    this.firstFinish = null;
  }

  get done() {
    return this.players.every(p => p.finished) ||
      (this.firstFinish !== null && this.t - this.firstFinish > this.R.finishWait);
  }

  standings() {
    return [...this.players].sort((a, b) => {
      if (a.finished && b.finished) return a.time - b.time;
      if (a.finished !== b.finished) return a.finished ? -1 : 1;
      return b.dist - a.dist;
    });
  }

  leader() { return this.standings()[0].i; }

  step(dt, inputs) {
    const R = this.R, ev = [];
    this.t += dt;
    for (const p of this.players) {
      const inp = inputs[p.i] || {};
      const turn = this.track.turnAt(p.dist);

      let target = Math.min(R.maxSpeed, (inp.rate || 0) * R.stepToSpeed);
      if (p.finished) target = Math.min(target, 3);
      p.turnWarn = false;
      if (turn && !p.finished) {
        p.turnTotal += dt;
        if ((inp.lean || 0) === turn.dir) p.turnGood += dt;
        else { target *= R.turnSlow; p.turnWarn = true; }
      }
      if (p.stumble > 0) {
        p.stumble = Math.max(0, p.stumble - dt);
        target = Math.min(target, R.maxSpeed * 0.2);
      }

      if (inp.jump && p.y === 0 && p.vy === 0 && p.stumble === 0) {
        p.vy = R.jumpV;
        ev.push({ player: p.i, type: 'jump' });
      }
      if (p.y > 0 || p.vy > 0) {
        p.vy -= R.gravity * dt;
        p.y = Math.max(0, p.y + p.vy * dt);
        if (p.y === 0) p.vy = 0;
      }
      p.squat = !!inp.squat && p.y === 0;
      if (p.squat) p.squatT = this.t;
      p.lean = inp.lean || 0;

      const decel = (p.y > 0 || p.squat) && p.stumble === 0 ? R.softDecel : R.decel;
      p.speed += Math.max(-decel * dt, Math.min(R.accel * dt, target - p.speed));
      p.speed = Math.max(0, p.speed);

      const prev = p.dist;
      p.dist += p.speed * dt;
      p.phase += p.speed * dt * 1.15 * Math.PI;
      if (p.finished) continue;

      for (const o of this.track.obstacles) {
        if (o.d <= prev || o.d > p.dist) continue;
        const ok = o.type === 'barrier' ? p.y >= R.clearH : (p.squat || this.t - p.squatT < R.squatGrace);
        if (ok) {
          p.clears++;
          ev.push({ player: p.i, type: 'clear', obstacle: o });
        } else {
          p.hits++;
          p.stumble = R.stumbleTime;
          p.speed *= R.stumbleSpeed;
          p.lastHit = this.t;
          ev.push({ player: p.i, type: 'hit', obstacle: o });
        }
      }
      for (const tr of this.track.turns) {
        const end = tr.at + tr.len;
        if (end > prev && end <= p.dist) {
          const ok = p.turnTotal > 0 && p.turnGood / p.turnTotal >= 0.5;
          if (ok) p.turnsOk++; else p.turnsBad++;
          ev.push({ player: p.i, type: ok ? 'turnOk' : 'turnBad' });
          p.turnGood = 0;
          p.turnTotal = 0;
        }
      }
      if (p.dist >= this.track.length) {
        p.finished = true;
        p.time = this.t;
        p.place = ++this.finishedCount;
        if (this.firstFinish === null) this.firstFinish = this.t;
        ev.push({ player: p.i, type: 'finish', place: p.place });
      }
    }
    return ev;
  }
}

const hash = (a, b) => {
  const x = Math.sin(a * 12.9898 + b * 78.233) * 43758.5453;
  return x - Math.floor(x);
};

// Бот: бежит в хорошем темпе и почти всегда правильно проходит препятствия
export function botInput(race, i, { skill = 0.92 } = {}) {
  const p = race.players[i], tr = race.track, t = race.t;
  const rate = 2.6 + 0.35 * Math.sin(t * 0.6 + i * 1.7);
  let jump = false, squat = false, lean = 0;
  for (const o of tr.obstacles) {
    const rel = o.d - p.dist;
    if (rel < -0.6 || rel > 4) continue;
    if (hash(o.d, i) > skill) continue;   // иногда ошибается
    if (o.type === 'barrier' && rel > 0 && rel <= Math.max(1, p.speed * 0.33)) jump = true;
    if (o.type === 'beam' && rel < 2.5) squat = true;
  }
  const turn = tr.turnAt(p.dist + 2) || tr.turnAt(p.dist);
  if (turn && hash(turn.at, i + 7) < skill + 0.05) lean = turn.dir;
  return { rate, jump, squat, lean };
}

// Подсказка, что делать дальше: ближайшее препятствие или поворот в пределах range метров
export function nextPrompt(race, i, range = 14) {
  const p = race.players[i], tr = race.track;
  if (p.finished) return null;
  const turn = tr.turns.find(t => p.dist > t.at - range && p.dist < t.at + t.len - 4);
  if (turn) return { type: turn.dir < 0 ? 'left' : 'right', rel: turn.at - p.dist };
  let best = null;
  for (const o of tr.obstacles) {
    const rel = o.d - p.dist;
    if (rel > 0.3 && rel < range && (!best || rel < best.rel)) best = { type: o.type, rel };
  }
  return best;
}
