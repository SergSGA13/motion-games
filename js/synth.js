// Синтетический человек: для демо-режима без камеры и для автотестов.
// Расчёт идёт в единицах высоты кадра (Y вниз), на выходе x делится на соотношение сторон,
// чтобы получились такие же точки, как отдаёт MediaPipe.

const SIDE = { L: -1, R: 1 };

export function makePose(o = {}) {
  const {
    cx = 0.9, aspect = 16 / 9, scale = 1, ground = 0.9,
    jump = 0, squat = 0, lean = 0, kneeL = 0, kneeR = 0, armsUp = 0, bob = 0,
    noise = 0, rnd = Math.random, hideLegs = false,
  } = o;

  const hipH = 0.36 - 0.14 * squat;
  const shH = hipH + 0.24;
  const pts = new Array(33);
  // h: высота над полом, dx: смещение от центра (левая сторона человека на экране слева)
  const put = (i, dx, h) => { pts[i] = { dx, h }; };

  put(0, 0, shH + 0.09);
  put(1, -0.01, shH + 0.1); put(2, -0.016, shH + 0.1); put(3, -0.022, shH + 0.1);
  put(4, 0.01, shH + 0.1); put(5, 0.016, shH + 0.1); put(6, 0.022, shH + 0.1);
  put(7, -0.035, shH + 0.095); put(8, 0.035, shH + 0.095);
  put(9, -0.012, shH + 0.07); put(10, 0.012, shH + 0.07);

  for (const [side, s] of Object.entries(SIDE)) {
    const o2 = side === 'L' ? 0 : 1;
    const knee = side === 'L' ? kneeL : kneeR;
    put(11 + o2, s * 0.065, shH);
    put(13 + o2, s * (0.085 + 0.005 * armsUp), shH - 0.12 + 0.22 * armsUp);
    const wristH = shH - 0.23 + 0.45 * armsUp;
    const wristDx = s * (0.09 - 0.01 * armsUp);
    put(15 + o2, wristDx, wristH);
    put(17 + o2, wristDx + s * 0.01, wristH - 0.03);
    put(19 + o2, wristDx, wristH - 0.035);
    put(21 + o2, wristDx - s * 0.01, wristH - 0.025);
    put(23 + o2, s * 0.04, hipH);
    put(25 + o2, s * (0.045 + 0.03 * squat), 0.18 - 0.02 * squat + 0.14 * knee);
    const ankleH = 0.12 * knee;
    put(27 + o2, s * 0.05, ankleH);
    put(29 + o2, s * 0.055, ankleH - 0.015);
    put(31 + o2, s * 0.05, ankleH - 0.02);
  }

  const lift = jump + bob;
  let P = pts.map(p => ({ X: cx + p.dx * scale, Y: ground - (p.h + lift) * scale }));

  // Наклон: верх тела поворачивается вокруг центра таза
  if (lean) {
    const hx = (P[23].X + P[24].X) / 2, hy = (P[23].Y + P[24].Y) / 2;
    const c = Math.cos(lean), s = Math.sin(lean);
    for (let i = 0; i <= 22; i++) {
      const dx = P[i].X - hx, dy = P[i].Y - hy;
      P[i] = { X: hx + dx * c - dy * s, Y: hy + dx * s + dy * c };
    }
  }

  return P.map((p, i) => {
    const hidden = hideLegs && i >= 25;
    return {
      x: (p.X + gauss(rnd) * noise) / aspect,
      y: p.Y + gauss(rnd) * noise + (hidden ? 0.3 : 0),
      z: 0,
      visibility: hidden ? 0.1 : 0.98,
    };
  });
}

function gauss(rnd) {
  const u = Math.max(1e-9, rnd()), v = rnd();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

export function seeded(seed = 1) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Прыжок за 1 секунду: подготовка (присед), полёт, приземление, пауза
export function jumpPhase(tau, dip = 0.35, height = 0.09) {
  if (tau < 0.2) return { squat: dip * Math.sin(Math.PI * tau / 0.2) };
  if (tau < 0.6) return { jump: height * Math.sin(Math.PI * (tau - 0.2) / 0.4) };
  if (tau < 0.8) return { squat: 0.3 * Math.sin(Math.PI * (tau - 0.6) / 0.2) };
  return {};
}

// Бег на месте: f шагов в секунду, k высота подъёма колена
export function runPhase(t, f = 2.5, k = 0.6, bob = 0.015) {
  const ph = Math.PI * f * t;
  const s = Math.sin(ph);
  return { kneeL: Math.max(0, s) * k, kneeR: Math.max(0, -s) * k, bob: Math.abs(s) * bob };
}

const env = (tau, len, edge = 0.25) => Math.max(0, Math.min(1, tau / edge, (len - tau) / edge));

// Программа демо на 20 секунд. За круг: 3 прыжка, 2 приседа, ~10 шагов,
// наклон влево и вправо, руки вверх.
export const CHOREO_LEN = 20;
export const CHOREO_EXPECT = { jumps: 3, squats: 2, steps: 10, leansL: 1, leansR: 1, handsUp: 1 };

export function choreo(tSec) {
  const t = ((tSec % CHOREO_LEN) + CHOREO_LEN) % CHOREO_LEN;
  if (t < 2) return {};
  if (t < 6) return runPhase(t - 2);
  if (t < 9) return jumpPhase((t - 6) % 1);
  if (t < 13) {
    const tau = (t - 9) % 2;
    const q = tau < 0.4 ? tau / 0.4 : tau < 1.2 ? 1 : tau < 1.6 ? 1 - (tau - 1.2) / 0.4 : 0;
    return { squat: q };
  }
  if (t < 14) return { lean: -0.3 * env(t - 13, 1) };
  if (t < 15) return {};
  if (t < 16) return { lean: 0.3 * env(t - 15, 1) };
  if (t < 17) return {};
  if (t < 18) return { armsUp: env(t - 17, 1) };
  return {};
}

export const CHOREO_NAMES = [
  [0, 'стоит'], [2, 'бег на месте'], [6, 'прыжки'], [9, 'приседания'],
  [13, 'наклон влево'], [15, 'наклон вправо'], [17, 'руки вверх'], [18, 'стоит'],
];
