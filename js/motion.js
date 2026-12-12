// Распознавание движений по точкам MediaPipe Pose (33 точки на человека).
//
// На входе координаты нормированы: x от 0 до 1 по ширине кадра, y от 0 до 1 по высоте (вниз).
// Внутри x умножается на соотношение сторон, чтобы x и y были в одних единицах (высота кадра),
// а все пороги задаются в длинах туловища: так они не зависят от расстояния до камеры.

export const LM = {
  NOSE: 0, L_EAR: 7, R_EAR: 8,
  L_SHOULDER: 11, R_SHOULDER: 12, L_ELBOW: 13, R_ELBOW: 14, L_WRIST: 15, R_WRIST: 16,
  L_HIP: 23, R_HIP: 24, L_KNEE: 25, R_KNEE: 26, L_ANKLE: 27, R_ANKLE: 28,
};

export const DEFAULTS = {
  minVis: 0.5,          // точка считается видимой, если уверенность выше
  lostMs: 1500,         // игрок пропал дольше: калибруем заново
  calibMs: 600,         // первые полсекунды только запоминаем, как человек стоит

  jumpHip: 0.17,        // прыжок: таз выше обычного на столько длин туловища
  jumpAnkle: 0.06,      // и обе стопы оторвались от пола
  jumpRelease: 0.07,    // приземлился

  squatHip: 0.28,       // присед: таз ниже обычного
  squatThigh: 0.7,      // и бедро "сжалось" по высоте (колени ближе к тазу по вертикали)
  squatHoldMs: 200,     // держать столько, чтобы не путать с подготовкой к прыжку
  squatRelease: 0.14,
  squatAfterJumpMs: 400, // приседание при приземлении не считаем

  rebaseMs: 2000,       // таз дольше этого не на обычной высоте без прыжка и приседа: запоминаем стойку заново
  maxAirMs: 1500,       // так долго в прыжке не бывают: значит, стойка запомнилась неверно
  maxSquatMs: 8000,

  leanEnter: 0.22,      // наклон: плечи сместились вбок относительно таза
  leanExit: 0.12,

  stepKnee: 0.12,       // шаг на месте: одно колено выше другого
  runMinRate: 1.2,      // бег: от 1,2 шага в секунду
};

// Пороги, которые меняются ползунком "Чувствительность"
const SENSITIVE = new Set(['jumpHip', 'jumpAnkle', 'squatHip', 'leanEnter', 'stepKnee']);

// Фильтр One Euro: сглаживает дрожание точек, но почти не тормозит быстрые движения
class OneEuro {
  constructor(minCutoff, beta, dCutoff = 1) {
    this.minCutoff = minCutoff; this.beta = beta; this.dCutoff = dCutoff;
    this.x = null; this.dx = 0; this.t = 0;
  }
  static alpha(cutoff, dt) {
    const tau = 1 / (2 * Math.PI * cutoff);
    return 1 / (1 + tau / dt);
  }
  filter(x, t) {
    if (this.x === null) { this.x = x; this.t = t; this.dx = 0; return x; }
    const dt = Math.max(0.001, (t - this.t) / 1000);
    this.t = t;
    this.dx += OneEuro.alpha(this.dCutoff, dt) * ((x - this.x) / dt - this.dx);
    const cutoff = this.minCutoff + this.beta * Math.abs(this.dx);
    this.x += OneEuro.alpha(cutoff, dt) * (x - this.x);
    return this.x;
  }
}

export class Player {
  constructor(id) {
    this.id = id;
    this.counts = { jumps: 0, squats: 0, steps: 0, leansL: 0, leansR: 0, handsUp: 0 };
    this.lastSeen = -Infinity;
    this.lastX = null;
    this.resetState();
  }

  resetState() {
    this.filters = Array.from({ length: 33 }, () => [new OneEuro(1.0, 10), new OneEuro(1.0, 10)]);
    this.lm = null;          // сглаженные точки в координатах экрана
    this.base = null;        // как человек стоит обычно
    this.startT = null;
    this.prevT = null;
    this.present = false;
    this.ready = false;
    this.air = false;
    this.airStart = 0;
    this.airEnd = -Infinity;
    this.squat = false;
    this.squatSince = null;
    this.squatStart = 0;
    this.offSince = null;
    this.rebasing = false;
    this.lean = 0;           // -1 влево, 0 прямо, 1 вправо (по экрану)
    this.handsUp = false;
    this.handL = false;
    this.handR = false;
    this.kneeSide = 0;
    this.stepTimes = [];
    this.rate = 0;           // шагов в секунду
    this.running = false;
    this.m = {};             // текущие величины для отладки
    this.hints = [];
  }

  resetCounts() { for (const k in this.counts) this.counts[k] = 0; }

  miss(t) {
    if (t - this.lastSeen > 300) {
      this.present = false;
      this.running = false;
      this.rate = 0;
      this.stepTimes = [];
    }
  }

  // raw: 33 точки {x, y, v} в координатах экрана. Возвращает список событий этого кадра.
  update(raw, t, aspect, cfg, sens = 1) {
    const ev = [];
    if (t - this.lastSeen > cfg.lostMs) this.resetState();
    this.lastSeen = t;
    this.present = true;
    if (this.startT === null) this.startT = t;
    const dt = this.prevT === null ? 0.05 : Math.min(0.25, Math.max(0.001, (t - this.prevT) / 1000));
    this.prevT = t;

    const L = this.lm = raw.map((p, i) => ({
      x: this.filters[i][0].filter(p.x, t),
      y: this.filters[i][1].filter(p.y, t),
      v: p.v,
    }));
    const vis = i => L[i].v >= cfg.minVis;
    const inFrame = i => vis(i) && L[i].y >= 0 && L[i].y <= 1;
    const X = i => L[i].x * aspect;
    const Y = i => L[i].y;
    const th = k => (SENSITIVE.has(k) ? cfg[k] / sens : cfg[k]);

    this.hints = [];
    if (!(vis(11) && vis(12) && vis(23) && vis(24))) {
      this.hints.push('Не видно туловища');
      return ev;
    }

    const shX = (X(11) + X(12)) / 2, shY = (Y(11) + Y(12)) / 2;
    const hipX = (X(23) + X(24)) / 2, hipY = (Y(23) + Y(24)) / 2;
    const torsoNow = Math.hypot(shX - hipX, shY - hipY);
    const kneesVis = inFrame(25) && inFrame(26);
    const anklesVis = inFrame(27) && inFrame(28);
    const thighNow = kneesVis ? (Y(25) + Y(26)) / 2 - hipY : null;

    if (!this.base) this.base = { hipY, torso: torsoNow, aL: null, aR: null, thigh: thighNow };
    const B = this.base;
    if (anklesVis && B.aL === null) { B.aL = Y(27); B.aR = Y(28); }
    if (thighNow !== null && B.thigh === null) B.thigh = thighNow;
    const T = B.torso;

    const hipRise = (B.hipY - hipY) / T;
    const leanVal = (shX - hipX) / T;
    const riseL = anklesVis ? (B.aL - Y(27)) / T : null;
    const riseR = anklesVis ? (B.aR - Y(28)) / T : null;
    const thighRatio = thighNow !== null && B.thigh > 0 ? thighNow / B.thigh : null;
    const kneeDiff = kneesVis ? (Y(25) - Y(26)) / T : null;
    const kneesLevel = kneeDiff === null || Math.abs(kneeDiff) < 0.06;

    this.ready = t - this.startT >= cfg.calibMs;

    // Стойка запомнилась неверно (человек вошёл в кадр нагнувшись, в прыжке и т.п.):
    // таз долго не на обычной высоте, а прыжка или приседа нет. Запоминаем заново.
    if (Math.abs(hipRise) >= 0.1 && !this.squat && !this.air) {
      if (this.offSince === null) this.offSince = t;
    } else {
      this.offSince = null;
    }
    const stuckAir = this.air && t - this.airStart > cfg.maxAirMs;
    const stuckSquat = this.squat && t - this.squatStart > cfg.maxSquatMs;
    if (this.ready && !this.rebasing && (stuckAir || stuckSquat || (this.offSince !== null && t - this.offSince > cfg.rebaseMs))) {
      this.rebasing = true;
      this.air = false;
      this.squat = false;
      this.squatSince = null;
    }

    // Обычная стойка подстраивается медленно, пока человек спокойно стоит
    const calm = !this.air && !this.squat && Math.abs(hipRise) < 0.1 && Math.abs(leanVal) < cfg.leanExit;
    const fast = !this.ready || this.rebasing;
    const k = 1 - Math.exp(-dt / (fast ? 0.15 : 1.0));
    if (calm || fast) {
      B.hipY += (hipY - B.hipY) * k;
      B.torso += (torsoNow - B.torso) * k;
      if (thighNow !== null && (kneesLevel || fast)) B.thigh += (thighNow - B.thigh) * k;
    }
    if (this.rebasing && Math.abs(hipRise) < 0.03) this.rebasing = false;
    // Уровень пола по каждой стопе: опускается быстро, поднимается медленно
    if (anklesVis) {
      const kUp = 1 - Math.exp(-dt / (fast ? 0.15 : 3.0)), kDown = 1 - Math.exp(-dt / 0.1);
      for (const [key, i] of [['aL', 27], ['aR', 28]]) {
        const y = Y(i);
        if (y > B[key]) B[key] += (y - B[key]) * kDown;
        else if ((calm && kneesLevel) || fast) B[key] += (y - B[key]) * kUp;
      }
    }

    if (this.ready && !this.rebasing) {
      // Прыжок
      const feetUp = riseL === null ? true : Math.min(riseL, riseR) > th('jumpAnkle');
      if (!this.air) {
        if (hipRise > th('jumpHip') && feetUp) {
          this.air = true;
          this.airStart = t;
          this.squat = false;
          this.squatSince = null;
          this.counts.jumps++;
          ev.push('jump');
        }
      } else if (hipRise < cfg.jumpRelease) {
        this.air = false;
        this.airEnd = t;
      }

      // Присед
      const hipDrop = -hipRise;
      const deep = hipDrop > th('squatHip') && (thighRatio === null || thighRatio < cfg.squatThigh);
      if (!this.squat) {
        if (deep && !this.air && t - this.airEnd > cfg.squatAfterJumpMs) {
          if (this.squatSince === null) this.squatSince = t;
          if (t - this.squatSince >= cfg.squatHoldMs) {
            this.squat = true;
            this.squatStart = t;
            this.counts.squats++;
            ev.push('squat');
          }
        } else {
          this.squatSince = null;
        }
      } else if (hipDrop < cfg.squatRelease) {
        this.squat = false;
        this.squatSince = null;
      }

      // Наклон влево или вправо (по экрану)
      if (this.lean === 0) {
        if (leanVal > th('leanEnter')) { this.lean = 1; this.counts.leansR++; ev.push('leanRight'); }
        else if (leanVal < -th('leanEnter')) { this.lean = -1; this.counts.leansL++; ev.push('leanLeft'); }
      } else if (Math.abs(leanVal) < cfg.leanExit) {
        this.lean = 0;
      }

      // Бег на месте: колени поднимаются по очереди
      if (kneeDiff !== null && !this.air) {
        const s = th('stepKnee');
        let stepped = false;
        if (this.kneeSide !== -1 && kneeDiff < -s) { this.kneeSide = -1; stepped = true; }     // левое колено выше
        else if (this.kneeSide !== 1 && kneeDiff > s) { this.kneeSide = 1; stepped = true; }   // правое колено выше
        if (stepped) {
          this.counts.steps++;
          this.stepTimes.push(t);
          if (this.stepTimes.length > 5) this.stepTimes.shift();
          ev.push('step');
        }
      }
      const st = this.stepTimes;
      if (st.length >= 2 && t - st[st.length - 1] < 2000) {
        const avg = (st[st.length - 1] - st[0]) / (st.length - 1);
        this.rate = 1000 / Math.max(avg, t - st[st.length - 1], 150);
      } else {
        this.rate = 0;
      }
      if (!this.running && this.rate >= cfg.runMinRate && st.length >= 3) { this.running = true; ev.push('runStart'); }
      else if (this.running && this.rate < cfg.runMinRate * 0.7) { this.running = false; ev.push('runStop'); }

      // Руки вверх
      if (vis(0) && vis(15) && vis(16)) {
        const nose = Y(0);
        const bothUp = Y(15) < nose - 0.05 * T && Y(16) < nose - 0.05 * T;
        const anyDown = Y(15) > nose + 0.15 * T || Y(16) > nose + 0.15 * T;
        if (!this.handsUp && bothUp) { this.handsUp = true; this.counts.handsUp++; ev.push('handsUp'); }
        else if (this.handsUp && anyDown) this.handsUp = false;
      }
      this.handL = vis(15) && Y(15) < Y(11) - 0.2 * T;
      this.handR = vis(16) && Y(16) < Y(12) - 0.2 * T;
    }

    this.m = { hipRise, leanVal, kneeDiff, thighRatio, riseL, riseR, torso: T, rate: this.rate };

    if (!anklesVis) this.hints.push('Не видно ног: отойдите дальше');
    if (vis(0) && Y(0) < 0.03) this.hints.push('Голова за кадром');
    if (T < 0.07) this.hints.push('Далеко: подойдите ближе');
    if (!this.ready || this.rebasing) this.hints.push('Калибровка: постойте ровно');
    return ev;
  }
}

function centerX(pts) {
  if (pts[23].v >= 0.3 && pts[24].v >= 0.3) return (pts[23].x + pts[24].x) / 2;
  if (pts[11].v >= 0.3 && pts[12].v >= 0.3) return (pts[11].x + pts[12].x) / 2;
  return pts.reduce((s, p) => s + p.x, 0) / pts.length;
}

const meanVis = pts => pts.reduce((s, p) => s + p.v, 0) / pts.length;

// Два игрока: слева на экране 🔵 игрок 1, справа 🟣 игрок 2
export class Tracker {
  constructor(cfg = {}) {
    this.cfg = { ...DEFAULTS, ...cfg };
    this.sens = 1;
    this.players = [new Player(0), new Player(1)];
  }

  reset() {
    for (const p of this.players) { p.resetState(); p.lastSeen = -Infinity; p.lastX = null; }
  }

  resetCounts() { for (const p of this.players) p.resetCounts(); }

  // poses: массив поз от MediaPipe (landmarks), координаты как у камеры
  update(poses, t, { aspect = 16 / 9, mirror = true } = {}) {
    let pts = (poses || []).slice(0, 2).map(lms => lms.map(p => ({
      x: mirror ? 1 - p.x : p.x,
      y: p.y,
      v: p.visibility ?? 1,
    })));
    let cx = pts.map(centerX);
    if (pts.length === 2 && Math.abs(cx[0] - cx[1]) < 0.04) {
      const keep = meanVis(pts[0]) >= meanVis(pts[1]) ? 0 : 1;   // одного человека нашли дважды
      pts = [pts[keep]];
      cx = [cx[keep]];
    }

    const assign = [null, null];
    if (pts.length === 2) {
      const order = cx[0] <= cx[1] ? [0, 1] : [1, 0];
      assign[0] = order[0];
      assign[1] = order[1];
    } else if (pts.length === 1) {
      assign[this.pickSlot(cx[0], t)] = 0;
    }

    const events = [];
    this.players.forEach((pl, i) => {
      if (assign[i] === null) { pl.miss(t); return; }
      const k = assign[i];
      for (const type of pl.update(pts[k], t, aspect, this.cfg, this.sens)) events.push({ player: i, type });
      pl.lastX = cx[k];
    });
    return events;
  }

  // В кадре один человек: решаем, кто это
  pickSlot(x, t) {
    const [a, b] = this.players;
    const live = p => p.lastX !== null && t - p.lastSeen < this.cfg.lostMs;
    if (live(a) && live(b)) return Math.abs(x - a.lastX) <= Math.abs(x - b.lastX) ? 0 : 1;
    if (live(a) && Math.abs(x - a.lastX) < 0.2) return 0;
    if (live(b) && Math.abs(x - b.lastX) < 0.2) return 1;
    return x < 0.5 ? 0 : 1;
  }
}
