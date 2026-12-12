// Прогон распознавания на синтетических движениях с шумом и разной частотой кадров.
import { Tracker } from '../js/motion.js';
import { makePose, choreo, seeded, jumpPhase, runPhase, CHOREO_EXPECT } from '../js/synth.js';
import { makeTrack } from '../js/runner/track.js';
import { Race, botInput } from '../js/runner/logic.js';
import { RemoteInput } from '../js/remote-input.js';
import { packPoses, unpackPoses } from '../js/link.js';

const ASPECT = 16 / 9;
const lines = [];
let passed = 0, failed = 0;

// script(tSec) -> параметры позы; players: [{ cx, script, scale }]
function simulate({ seconds, fps = 20, players, noise = 0.003, seed = 1, sens = 1, jitter = 0.3, drop = 0 }) {
  const rnd = seeded(seed);
  const tr = new Tracker();
  tr.sens = sens;
  const events = [];
  let t = 1000;
  const end = t + seconds * 1000;
  while (t < end) {
    const ts = (t - 1000) / 1000;
    const poses = players
      .filter(() => rnd() >= drop)
      .map(p => makePose({ cx: p.cx, aspect: ASPECT, scale: p.scale ?? 1, noise, rnd, ...p.script(ts) }));
    for (const e of tr.update(poses, t, { aspect: ASPECT, mirror: false })) events.push({ ...e, t: (t - 1000) / 1000 });
    t += (1000 / fps) * (1 + (rnd() * 2 - 1) * jitter);
  }
  return { tr, events };
}

function check(name, cond, detail = '') {
  if (cond) passed++; else failed++;
  lines.push(`<span class="${cond ? 'ok' : 'bad'}">${cond ? 'ДА ' : 'НЕТ'}</span> ${name}${detail ? `  (${detail})` : ''}`);
}

const fmt = c => `прыжки ${c.jumps}, присед ${c.squats}, шаги ${c.steps}, наклон ←${c.leansL} →${c.leansR}, руки ${c.handsUp}`;

function checkChoreo(label, c, loops = 1) {
  const E = CHOREO_EXPECT;
  check(`${label}: прыжки`, c.jumps === E.jumps * loops, fmt(c));
  check(`${label}: приседания`, c.squats === E.squats * loops);
  check(`${label}: шаги около ${E.steps * loops}`, Math.abs(c.steps - E.steps * loops) <= loops + 1);
  check(`${label}: наклоны`, c.leansL === E.leansL * loops && c.leansR === E.leansR * loops);
  check(`${label}: руки вверх`, c.handsUp === E.handsUp * loops);
}

// 1. Полная программа, один игрок слева
{
  const { tr, events } = simulate({ seconds: 20, players: [{ cx: 0.3 * ASPECT, script: choreo }] });
  checkChoreo('Один игрок, 20 к/с', tr.players[0].counts);
  check('Первые 0,6 с без событий (калибровка)', !events.some(e => e.t < 0.6));
  check('Игрок слева стал игроком 1', tr.players[1].counts.steps === 0 && tr.players[0].counts.steps > 0);
}

// 2. Низкая частота кадров, как может быть на старом телефоне
{
  const { tr } = simulate({ seconds: 20, fps: 12, players: [{ cx: 0.3 * ASPECT, script: choreo }], seed: 2 });
  checkChoreo('12 к/с', tr.players[0].counts);
}

// 3. Два игрока одновременно, каждый со своей программой
{
  const { tr } = simulate({
    seconds: 40, seed: 3,
    players: [
      { cx: 0.3 * ASPECT, script: choreo },
      { cx: 0.7 * ASPECT, script: t => choreo(t - 7), scale: 0.9 },
    ],
  });
  checkChoreo('Двое, игрок 1', tr.players[0].counts, 2);
  // У игрока 2 программа сдвинута на 7 с, за 40 с выходит неполных два круга
  const c2 = tr.players[1].counts;
  check('Двое, игрок 2: движения посчитаны', c2.jumps >= 3 && c2.squats >= 2 && c2.handsUp >= 1, fmt(c2));
}

// 4. Игрок далеко от камеры (маленький в кадре) и шум сильнее
{
  const { tr } = simulate({ seconds: 20, seed: 4, noise: 0.004, players: [{ cx: 0.4 * ASPECT, scale: 0.6, script: choreo }] });
  checkChoreo('Далеко от камеры', tr.players[0].counts);
}

// 5. Быстрый бег с подпрыгиванием: не должно быть ложных прыжков и приседаний
{
  const { tr } = simulate({ seconds: 6, seed: 5, players: [{ cx: 0.4 * ASPECT, script: t => (t < 1 ? {} : runPhase(t - 1, 3.2, 0.7, 0.03)) }] });
  const c = tr.players[0].counts;
  check('Быстрый бег: нет ложных прыжков и приседаний', c.jumps === 0 && c.squats === 0, fmt(c));
  check('Быстрый бег: шагов около 16', Math.abs(c.steps - 16) <= 2, `шаги ${c.steps}`);
  check('Быстрый бег: темп около 3,2 шага/с', Math.abs(tr.players[0].rate - 3.2) < 0.6, tr.players[0].rate.toFixed(2));
}

// 6. Прыжки с глубокой подготовкой: присед перед прыжком не считается приседанием
{
  const { tr } = simulate({ seconds: 6, seed: 6, players: [{ cx: 0.4 * ASPECT, script: t => (t < 1 ? {} : jumpPhase((t - 1) % 1, 0.6)) }] });
  const c = tr.players[0].counts;
  check('Глубокая подготовка к прыжку: 5 прыжков, 0 приседаний', c.jumps === 5 && c.squats === 0, fmt(c));
}

// 7. Просто стоит, сильное дрожание точек: никаких событий
{
  const { events } = simulate({ seconds: 10, seed: 7, noise: 0.006, players: [{ cx: 0.5 * ASPECT, script: () => ({}) }] });
  check('Стоит на месте при сильном шуме: нет событий', events.length === 0, events.map(e => e.type).join(', '));
}

// 8. Один человек справа становится игроком 2
{
  const { tr } = simulate({ seconds: 4, seed: 8, players: [{ cx: 0.75 * ASPECT, script: t => (t < 1 ? {} : runPhase(t - 1)) }] });
  check('Один человек справа: это игрок 2', tr.players[1].counts.steps > 3 && tr.players[0].counts.steps === 0);
}

// 9. Нейросеть иногда теряет человека (10% кадров): счёт не сбивается
{
  const { tr } = simulate({ seconds: 20, seed: 9, drop: 0.1, players: [{ cx: 0.3 * ASPECT, script: choreo }] });
  checkChoreo('Пропуски 10% кадров', tr.players[0].counts);
}

// 10. Пониженная и повышенная чувствительность не ломают основное
for (const sens of [0.8, 1.3]) {
  const { tr } = simulate({ seconds: 20, seed: 10, sens, players: [{ cx: 0.3 * ASPECT, script: choreo }] });
  checkChoreo(`Чувствительность ${sens}`, tr.players[0].counts);
}

// 11. Человек вошёл в кадр, сидя в приседе (программа начинается с середины приседаний).
// Первые секунды стойка запомнится неверно, к следующему кругу всё должно считаться правильно.
{
  const { events } = simulate({ seconds: 30, seed: 11, players: [{ cx: 0.3 * ASPECT, script: t => choreo(t + 10) }] });
  const c = { jumps: 0, squats: 0, steps: 0, leansL: 0, leansR: 0, handsUp: 0 };
  const map = { jump: 'jumps', squat: 'squats', step: 'steps', leanLeft: 'leansL', leanRight: 'leansR', handsUp: 'handsUp' };
  for (const e of events) if (e.t >= 10 && map[e.type]) c[map[e.type]]++;
  checkChoreo('Вошёл в кадр в приседе, следующий круг', c);
}

// 12. Вошёл в кадр в прыжке: не должен "зависнуть" в прыжке
{
  const { tr } = simulate({ seconds: 8, seed: 12, players: [{ cx: 0.3 * ASPECT, script: t => (t < 0.7 ? { jump: 0.09 } : t < 4 ? {} : jumpPhase((t - 4) % 1)) }] });
  const p = tr.players[0];
  check('Вошёл в кадр в прыжке: дальше прыжки считаются', p.counts.jumps >= 4 && p.counts.squats === 0 && !p.rebasing, fmt(p.counts));
}

// ================= Забег вдвоём: правила =================
lines.push('', '<b>Забег вдвоём</b>');

function runRace(track, inputFn, { dt = 1 / 30, maxT = 240 } = {}) {
  const race = new Race(track);
  const events = [];
  while (!race.done && race.t < maxT) {
    for (const e of race.step(dt, [0, 1].map(i => inputFn(race, i)))) events.push({ ...e, t: race.t });
  }
  return { race, events };
}

// Трасса: повороты не наслаиваются, препятствий нет в поворотах, трасса не пересекает сама себя
{
  let bad = [];
  for (let seed = 1; seed <= 25; seed++) {
    for (const length of [300, 600, 1000]) {
      const tr = makeTrack({ length, seed });
      for (let k = 1; k < tr.turns.length; k++) if (tr.turns[k].at < tr.turns[k - 1].at + tr.turns[k - 1].len + 20) bad.push(`повороты ${seed}/${length}`);
      for (const o of tr.obstacles) if (tr.turnAt(o.d) || tr.turnAt(o.d + 5) || tr.turnAt(o.d - 5)) bad.push(`препятствие в повороте ${seed}/${length}`);
      const pts = [];
      for (let d = 0; d <= tr.total - 10; d += 5) pts.push([d, tr.pos(d)]);
      for (let a = 0; a < pts.length; a++) for (let b = a + 1; b < pts.length; b++) {
        if (pts[b][0] - pts[a][0] < 50) continue;
        const dist = Math.hypot(pts[a][1].x - pts[b][1].x, pts[a][1].z - pts[b][1].z);
        if (dist < 12) { bad.push(`самопересечение ${seed}/${length}`); a = pts.length; break; }
      }
    }
  }
  check('Трассы: 75 случайных трасс без наложений и самопересечений', bad.length === 0, bad.slice(0, 3).join('; '));
}

// Идеальные боты проходят всё
{
  const tr = makeTrack({ length: 600, seed: 3 });
  const { race } = runRace(tr, (r, i) => botInput(r, i, { skill: 1 }));
  const [a, b] = race.players;
  check('Идеальные боты: оба финишировали', a.finished && b.finished, `${a.time?.toFixed(1)} с и ${b.time?.toFixed(1)} с`);
  check('Идеальные боты: ни одного сбитого препятствия', a.hits === 0 && b.hits === 0 && a.clears === tr.obstacles.length && b.clears === tr.obstacles.length, `препятствий ${tr.obstacles.length}, сбито ${a.hits} и ${b.hits}`);
  check('Идеальные боты: все повороты чистые', a.turnsOk === tr.turns.length && b.turnsOk === tr.turns.length, `поворотов ${tr.turns.length}`);
  check('600 м пробегаются примерно за минуту (50-90 с)', a.time > 50 && a.time < 90, a.time.toFixed(1));
}

// Бежит, но не прыгает, не приседает, не наклоняется
{
  const tr = makeTrack({ length: 600, seed: 3 });
  const lazy = () => ({ rate: 2.6, jump: false, squat: false, lean: 0 });
  const { race } = runRace(tr, lazy);
  const p = race.players[0];
  const perfect = runRace(tr, (r, i) => botInput(r, i, { skill: 1 })).race.players[0];
  check('Без прыжков и приседаний: сбиты все препятствия', p.hits === tr.obstacles.length, `сбито ${p.hits} из ${tr.obstacles.length}`);
  check('Без наклонов: все повороты с заносом', p.turnsBad === tr.turns.length);
  check('Ошибки заметно замедляют (хотя бы на 20%)', p.finished && p.time > perfect.time * 1.2, `${p.time?.toFixed(1)} с против ${perfect.time.toFixed(1)} с`);
}

// Стоит на месте
{
  const tr = makeTrack({ length: 300, seed: 5 });
  const race = new Race(tr);
  for (let k = 0; k < 300; k++) race.step(1 / 30, [{ rate: 0 }, { rate: 0 }]);
  check('Не бежит: стоит на старте', race.players[0].dist === 0 && race.players[1].dist === 0);
}

// Окно прыжка над барьером и приседа под балкой
function oneObstacle(type) {
  return { length: 100, total: 120, obstacles: [{ d: 50, type }], turns: [], turnAt: () => null };
}
function jumpAt(lead) {
  const tr = oneObstacle('barrier');
  let jumped = false;
  const { race } = runRace(tr, (r, i) => {
    const p = r.players[i];
    const j = !jumped && i === 0 && 50 - p.dist <= lead;
    if (j) jumped = true;
    return { rate: 2.5, jump: j };
  });
  return race.players[0];
}
check('Прыжок за 3 м до барьера: перепрыгнул', jumpAt(3).hits === 0);
check('Прыжок за 1 м до барьера: перепрыгнул', jumpAt(1).hits === 0);
check('Прыжок за 9 м до барьера (слишком рано): сбил', jumpAt(9).hits === 1);
function squatUntil(relEnd) {
  const tr = oneObstacle('beam');
  const { race } = runRace(tr, (r, i) => {
    const rel = 50 - r.players[i].dist;
    return { rate: 2.5, squat: rel < 4 && rel > relEnd };
  });
  return race.players[0];
}
check('Сидит, пока проходит под балкой: прошёл', squatUntil(-2).hits === 0);
check('Встал за 1,5 м до балки (0,2 с): прошёл, засчитали', squatUntil(1.5).hits === 0);
check('Встал за 6 м до балки (0,7 с): ударился', squatUntil(6).hits === 1);

// Частота кадров не меняет результат
{
  const tr = makeTrack({ length: 600, seed: 8 });
  const a = runRace(tr, (r, i) => botInput(r, i, { skill: 1 }), { dt: 1 / 60 }).race.players[0];
  const b = runRace(tr, (r, i) => botInput(r, i, { skill: 1 }), { dt: 1 / 12 }).race.players[0];
  check('60 к/с и 12 к/с: одинаковый результат (разница меньше 3%)', a.hits === b.hits && Math.abs(a.time - b.time) / a.time < 0.03, `${a.time.toFixed(1)} с и ${b.time.toFixed(1)} с, сбито ${a.hits} и ${b.hits}`);
}

// Конец забега: второй не добежал, ждём 20 секунд
{
  const tr = makeTrack({ length: 300, seed: 9 });
  const { race } = runRace(tr, (r, i) => (i === 0 ? botInput(r, i, { skill: 1 }) : { rate: 0 }));
  const first = race.players[0];
  check('Второй стоит: забег заканчивается через 20 с после первого', race.done && first.finished && Math.abs(race.t - first.time - 20) < 0.1);
}

// ---------- Камера на другом телефоне: точки тела идут по сети ----------
lines.push('');
lines.push('<b>Телефон как камера</b>');
{
  const pose = makePose({ cx: 0.5 * ASPECT, aspect: ASPECT, noise: 0.01, rnd: seeded(3) });
  const back = unpackPoses(JSON.parse(JSON.stringify(packPoses([pose]))))[0];
  const err = Math.max(...pose.map((p, i) => Math.max(Math.abs(p.x - back[i].x), Math.abs(p.y - back[i].y))));
  check('Упаковка для сети: точки почти не меняются (меньше 0,0001)', back.length === 33 && err <= 0.00005 + 1e-9, err.toExponential(1));
}
function feedRemote(seconds, { fps = 20, seed = 21, t0 = 0, remote = new RemoteInput(), direct = new Tracker() } = {}) {
  const rnd = seeded(seed), rb = seeded(seed + 100);
  let pending = 0;
  for (let k = 0; k < seconds * fps; k++) {
    const t = t0 + k * 1000 / fps, ts = k / fps;
    const poses = [
      makePose({ cx: 0.3 * ASPECT, aspect: ASPECT, noise: 0.003, rnd, ...choreo(ts) }),
      makePose({ cx: 0.7 * ASPECT, aspect: ASPECT, noise: 0.003, rnd, scale: 0.92, ...choreo(ts - 10) }),
    ];
    direct.update(poses, t, { aspect: ASPECT, mirror: false });
    remote.onMessage(JSON.parse(JSON.stringify({ type: 'pose', t, aspect: ASPECT, mirror: false, fps, ms: 30, poses: packPoses(poses) })));
    if (++pending >= 1 + Math.floor(rb() * 3)) { remote.poll(); pending = 0; }   // кадры приходят пачками по 1-3
  }
  remote.poll();
  return { remote, direct };
}
{
  const { remote, direct } = feedRemote(20);
  const same = [0, 1].every(i => JSON.stringify(remote.tracker.players[i].counts) === JSON.stringify(direct.players[i].counts));
  check('По сети движения распознаются так же, как на месте', same,
    `по сети: ${fmt(remote.tracker.players[0].counts)}; на месте: ${fmt(direct.players[0].counts)}`);
  checkChoreo('По сети, игрок 1', remote.tracker.players[0].counts);
  check('По сети, игрок 2 тоже распознан', remote.tracker.players[1].counts.jumps === 3 && remote.tracker.players[1].counts.squats === 2, fmt(remote.tracker.players[1].counts));
  check('Скорость телефона передана экрану', remote.fps === 20 && remote.detMs === 30);

  remote.lastRecv = performance.now() - 2000;   // телефон замолчал на 2 секунды
  remote.poll();
  check('Телефон замолчал: игроки пропадают, а не застывают', remote.tracker.players.every(p => !p.present));

  const before = remote.tracker.players[0].counts.jumps;
  feedRemote(20, { remote, direct: new Tracker(), seed: 22, t0: 0 });   // страницу на телефоне открыли заново: часы пошли с нуля
  const after = remote.tracker.players[0].counts.jumps;
  check('Страницу камеры открыли заново: распознавание продолжается', after - before === 3, `прыжков до ${before}, после ${after}`);
}

lines.push('');
lines.push(`ИТОГО: ${passed} из ${passed + failed} проверок пройдено`);
document.getElementById('out').innerHTML = lines.join('\n');
document.title = failed ? `НЕТ: ${failed}` : 'ВСЁ ОК';
