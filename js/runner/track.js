// Трасса забега: прямые участки, повороты на 90°, барьеры, балки, деревья, финиш.
// Трасса идёт "змейкой" (повороты чередуются), поэтому никогда не пересекает сама себя.

export const RES = 0.5;

function rng(seed) {
  let a = (seed >>> 0) % 2147483647 || 1;
  return () => (a = (a * 16807) % 2147483647) / 2147483647;
}

export function makeTrack({ length = 600, seed = 1 } = {}) {
  const r = rng(seed);

  const turns = [];
  let d = 45, heading = 0;
  while (d < length - 70) {
    const len = 22 + Math.round(r() * 8);
    const dir = heading === 0 ? (r() < 0.5 ? -1 : 1) : -heading;
    turns.push({ at: d, len, dir });
    heading += dir;
    d += len + 45 + Math.round(r() * 45);
  }

  const total = length + 120;
  const n = Math.ceil(total / RES) + 2;
  const K = new Float64Array(n), H = new Float64Array(n), X = new Float64Array(n), Z = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const di = i * RES;
    let k = 0;
    for (const t of turns) if (di >= t.at && di < t.at + t.len) k = t.dir * (Math.PI / 2) / t.len;
    K[i] = k;
    if (i > 0) {
      H[i] = H[i - 1] + K[i - 1] * RES;
      X[i] = X[i - 1] + Math.sin(H[i - 1]) * RES;
      Z[i] = Z[i - 1] - Math.cos(H[i - 1]) * RES;
    }
  }
  const samp = (A, di) => {
    const x = Math.max(0, Math.min(n - 1.001, di / RES));
    const i = Math.floor(x), f = x - i;
    return A[i] * (1 - f) + A[i + 1] * f;
  };

  const obstacles = [];
  for (let x = 30; x < length - 25; x += 14 + r() * 10) {
    if (turns.some(t => x > t.at - 18 && x < t.at + t.len + 8)) continue;
    obstacles.push({ d: Math.round(x * 2) / 2, type: r() < 0.55 ? 'barrier' : 'beam' });
  }

  const trees = [];
  for (let x = -25; x < total; x += 3.4) {
    for (const side of [-1, 1]) {
      if (r() < 0.75) trees.push({ d: x + r() * 2, side, off: 1.6 + r() * 6.5, k: r() });
    }
  }

  return {
    length, total, seed, turns, obstacles, trees,
    curv: di => samp(K, di),
    // Положение на трассе. До старта трасса продолжается прямо назад.
    pos: di => (di < 0 ? { x: 0, z: -di, h: 0 } : { x: samp(X, di), z: samp(Z, di), h: samp(H, di) }),
    turnAt: di => turns.find(t => di >= t.at && di < t.at + t.len) || null,
  };
}
