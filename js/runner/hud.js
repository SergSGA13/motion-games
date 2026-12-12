// Надписи поверх 3D: имена, дистанция, место, темп, подсказки, отсчёт, итоги, окно камеры.
import '../compat.js';
import { nextPrompt } from './logic.js';

const SOLID = ['#3b82f6', '#a855f7'];
const LIGHT = ['#93c5fd', '#d8b4fe'];
const NAMES = ['🔵 Игрок 1', '🟣 Игрок 2'];
const PROMPT = { barrier: 'ПРЫГАЙ!', beam: 'ПРИСЯДЬ!', left: '← НАКЛОН ВЛЕВО', right: 'НАКЛОН ВПРАВО →' };
const BONES = [[11, 12], [11, 23], [12, 24], [23, 24], [11, 13], [13, 15], [12, 14], [14, 16], [23, 25], [25, 27], [24, 26], [26, 28]];

export const fmtTime = s => `${s.toFixed(1).replace('.', ',')} с`;

function panel(g, x, y, w, h, r = 12, color = 'rgba(15,23,42,0.6)') {
  g.fillStyle = color;
  g.beginPath();
  g.roundRect(x, y, w, h, r);
  g.fill();
}

function text(g, s, x, y, { size = 20, weight = 700, color = '#fff', align = 'left', base = 'middle', stroke = null } = {}) {
  g.font = `${weight} ${size}px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`;
  g.textAlign = align;
  g.textBaseline = base;
  if (stroke) {
    g.lineJoin = 'round';
    g.lineWidth = size * 0.18;
    g.strokeStyle = stroke;
    g.strokeText(s, x, y);
  }
  g.fillStyle = color;
  g.fillText(s, x, y);
}

// Окно камеры со скелетами игроков. Видео лежит под этим холстом,
// а если камера на другом телефоне (fill), вместо видео тёмная подложка.
export function drawPip(g, rect, tracker, mirror, fill = false) {
  if (!rect) return;
  if (fill) panel(g, rect.x, rect.y, rect.w, rect.h, 10, 'rgba(2,6,23,0.82)');
  g.strokeStyle = 'rgba(255,255,255,0.8)';
  g.lineWidth = 2;
  g.beginPath();
  g.roundRect(rect.x, rect.y, rect.w, rect.h, 10);
  g.stroke();
  tracker.players.forEach((pl, i) => {
    if (!pl.present || !pl.lm) return;
    const L = pl.lm;
    g.strokeStyle = SOLID[i];
    g.lineWidth = Math.max(2, rect.h * 0.012);
    g.lineCap = 'round';
    g.beginPath();
    for (const [a, b] of BONES) {
      if (L[a].v < 0.4 || L[b].v < 0.4) continue;
      g.moveTo(rect.x + L[a].x * rect.w, rect.y + L[a].y * rect.h);
      g.lineTo(rect.x + L[b].x * rect.w, rect.y + L[b].y * rect.h);
    }
    g.stroke();
    if (L[0].v > 0.4) {
      g.fillStyle = SOLID[i];
      g.beginPath();
      g.arc(rect.x + L[0].x * rect.w, rect.y + L[0].y * rect.h, rect.h * 0.03, 0, Math.PI * 2);
      g.fill();
    }
  });
  void mirror;
}

// Во время забега
export function drawRace(g, W, H, race, popups, slots, t) {
  const fs = Math.max(12, W / 58);
  const lead = race.leader();
  for (let i = 0; i < 2; i++) {
    const p = race.players[i];
    const x0 = i * W / 2, w = W / 2;
    const left = i === 0;
    const px = left ? x0 + 14 : x0 + w - 14 - fs * 11.5;
    panel(g, px, 14, fs * 11.5, fs * 4.6, fs * 0.6);
    g.fillStyle = SOLID[i];
    g.fillRect(left ? px : px + fs * 11.5 - 6, 14, 6, fs * 4.6);
    const tx = px + fs * 0.9;
    text(g, slots[i] === 'bot' ? `${NAMES[i]} (бот)` : NAMES[i], tx, 14 + fs * 1.0, { size: fs, weight: 800 });
    const left_m = Math.max(0, Math.ceil(race.track.length - p.dist));
    text(g, p.finished ? `Финиш: ${fmtTime(p.time)}` : `Осталось ${left_m} м`, tx, 14 + fs * 2.2, { size: fs * 0.85, weight: 600, color: '#e2e8f0' });
    text(g, `${p.finished ? p.place : (lead === i ? 1 : 2)} место · ${(p.speed * 3.6).toFixed(0)} км/ч`, tx, 14 + fs * 3.4, { size: fs * 0.85, weight: 600, color: LIGHT[i] });

    // Подсказка, что делать
    const pr = nextPrompt(race, i);
    if (pr) {
      const s = PROMPT[pr.type];
      const size = fs * (pr.rel < 5 ? 2.3 : 2.0);
      const cx = x0 + w / 2, cy = H * 0.24;
      g.save();
      g.globalAlpha = 0.8 + 0.2 * Math.sin(t * 12);
      g.font = `900 ${size}px system-ui, sans-serif`;
      const tw = g.measureText(s).width;
      panel(g, cx - tw / 2 - size * 0.5, cy - size * 0.72, tw + size, size * 1.44, size * 0.3, SOLID[i]);
      text(g, s, cx, cy + size * 0.04, { size, weight: 900, align: 'center' });
      g.restore();
    }
    if (p.turnWarn) {
      const size = fs * 1.5;
      text(g, 'НАКЛОНИСЬ!', x0 + w / 2, H * 0.36, { size, weight: 900, align: 'center', color: '#fecaca', stroke: '#7f1d1d' });
    }

    // Всплывающие надписи: "Отлично!", "Ой!"
    for (const pop of popups[i]) {
      const k = (t - pop.t) / 0.9;
      if (k < 0 || k > 1) continue;
      g.save();
      g.globalAlpha = 1 - k;
      text(g, pop.text, x0 + w / 2, H * 0.48 - k * H * 0.08, { size: fs * 2.2, weight: 900, align: 'center', color: pop.color, stroke: '#0f172a' });
      g.restore();
    }

    if (p.finished) {
      const size = fs * 2.6;
      text(g, `${p.place} МЕСТО!`, x0 + w / 2, H * 0.3, { size, weight: 900, align: 'center', color: '#fde68a', stroke: '#0f172a' });
    }
  }
  g.fillStyle = '#0f172a';
  g.fillRect(W / 2 - 2, 0, 4, H);

  // Общая полоска прогресса по центру сверху
  const bw = W * 0.18, bx = W / 2 - bw / 2, by = 14 + fs * 5.6;
  panel(g, bx - 10, by - fs * 0.9, bw + 20, fs * 1.8, fs * 0.5);
  g.fillStyle = 'rgba(255,255,255,0.35)';
  g.fillRect(bx, by - 2, bw, 4);
  text(g, 'финиш', bx + bw, by - fs * 1.4, { size: fs * 0.7, weight: 700, align: 'right', color: '#e2e8f0' });
  race.players.forEach((p, i) => {
    const k = Math.min(1, p.dist / race.track.length);
    g.fillStyle = SOLID[i];
    g.strokeStyle = '#fff';
    g.lineWidth = 2;
    g.beginPath();
    g.arc(bx + bw * k, by + (i ? fs * 0.35 : -fs * 0.35), fs * 0.45, 0, Math.PI * 2);
    g.fill();
    g.stroke();
  });
}

export function drawCountdown(g, W, H, value) {
  const fs = Math.max(12, W / 58);
  const s = value > 0 ? String(Math.ceil(value)) : 'ВПЕРЁД!';
  const frac = value > 0 ? value - Math.floor(value) : 0;
  const size = fs * (value > 0 ? 7 + 2 * frac : 5);
  text(g, s, W / 2, H * 0.42, { size, weight: 900, align: 'center', color: '#fde68a', stroke: '#0f172a' });
}

export function drawLobby(g, W, H, info) {
  const fs = Math.max(12, W / 58);
  panel(g, W * 0.18, H * 0.04, W * 0.64, fs * 5.2, fs, 'rgba(15,23,42,0.78)');
  text(g, 'Забег вдвоём', W / 2, H * 0.04 + fs * 1.6, { size: fs * 2, weight: 900, align: 'center' });
  text(g, info.hint, W / 2, H * 0.04 + fs * 3.7, { size: fs, weight: 600, align: 'center', color: '#e2e8f0' });
  for (let i = 0; i < 2; i++) {
    const cx = i ? W - fs * 8.5 : fs * 8.5, cy = H * 0.55;
    panel(g, cx - fs * 7.5, cy - fs * 3, fs * 15, fs * 6, fs, 'rgba(15,23,42,0.78)');
    g.strokeStyle = SOLID[i];
    g.lineWidth = 4;
    g.beginPath();
    g.roundRect(cx - fs * 7.5, cy - fs * 3, fs * 15, fs * 6, fs);
    g.stroke();
    text(g, NAMES[i], cx, cy - fs * 1.4, { size: fs * 1.2, weight: 800, align: 'center' });
    const st = info.slots[i];
    text(g, st.text, cx, cy + fs * 0.4, { size: fs, weight: 700, align: 'center', color: st.ok ? '#bfdbfe' : '#fde68a' });
    if (st.sub) text(g, st.sub, cx, cy + fs * 1.8, { size: fs * 0.75, weight: 500, align: 'center', color: '#cbd5e1' });
    if (st.hold > 0) {
      g.fillStyle = SOLID[i];
      g.fillRect(cx - fs * 5, cy + fs * 2.4, fs * 10 * Math.min(1, st.hold), fs * 0.35);
    }
  }
}

export function drawResults(g, W, H, race, slots, hint) {
  const fs = Math.max(12, W / 58);
  const pw = W * 0.56, ph = fs * 15, px = W / 2 - pw / 2, py = H * 0.2;
  panel(g, px, py, pw, ph, fs, 'rgba(15,23,42,0.85)');
  const order = race.standings();
  const win = order[0];
  text(g, `Победил ${NAMES[win.i]}!`, W / 2, py + fs * 2, { size: fs * 2, weight: 900, align: 'center', color: '#fde68a' });
  order.forEach((p, k) => {
    const y = py + fs * (5 + k * 3.6);
    g.fillStyle = SOLID[p.i];
    g.fillRect(px + fs * 1.5, y - fs * 1.1, 6, fs * 2.6);
    const who = `${k + 1} место  ${NAMES[p.i]}${slots[p.i] === 'bot' ? ' (бот)' : ''}`;
    text(g, who, px + fs * 2.4, y, { size: fs * 1.2, weight: 800 });
    text(g, p.finished ? fmtTime(p.time) : `не добежал (${Math.round(p.dist)} м)`, px + pw - fs * 1.5, y, { size: fs * 1.2, weight: 800, align: 'right' });
    const turns = p.turnsOk + p.turnsBad;
    text(g, `препятствий пройдено ${p.clears}, сбито ${p.hits} · повороты ${p.turnsOk} из ${turns}`, px + fs * 2.4, y + fs * 1.3, { size: fs * 0.8, weight: 500, color: '#cbd5e1' });
  });
  text(g, hint, W / 2, py + ph - fs * 1.4, { size: fs, weight: 600, align: 'center', color: '#e2e8f0' });
}
