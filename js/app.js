// Страница теста движений: камера, нейросеть MediaPipe Pose, два игрока, распознавание действий.
import { PoseInput, MODEL_NAMES, loadSettings, saveSettings as storeSettings } from './pose-input.js';
import { makePose, choreo, CHOREO_NAMES } from './synth.js';
import './app-shell.js';

const COLORS = ['#3b82f6', '#a855f7'];

const $ = id => document.getElementById(id);
const video = $('video');
const canvas = $('overlay');
const ctx = canvas.getContext('2d');

// ---------- Настройки, камера, нейросеть ----------
const settings = loadSettings();
const saveSettings = () => storeSettings(settings);

function setLoad(text) { $('loadState').textContent = text; }

const input = new PoseInput(video, { onStatus: setLoad });
const tracker = input.tracker;
tracker.sens = settings.sens;
input.mirror = settings.mirror;
const ensureModel = () => input.ensureModel(settings.model);

// ---------- Режимы ----------
let mode = null;        // 'camera' или 'demo'
let demoT0 = 0;
let lastDemo = 0;

async function startCameraMode() {
  showError('');
  $('btnStart').disabled = true;
  unlockAudio();
  await goFullscreen();
  try {
    await Promise.all([ensureModel(), input.startCamera(settings.facing)]);
    mode = 'camera';
    tracker.reset();
    applyVideoClasses();
    $('start').hidden = true;
    keepAwake();
  } catch (e) {
    showError(e.message || String(e));
  } finally {
    $('btnStart').disabled = false;
  }
}

function startDemo() {
  showError('');
  unlockAudio();
  input.stopCamera();
  mode = 'demo';
  demoT0 = performance.now();
  tracker.reset();
  tracker.resetCounts();
  applyVideoClasses();
  $('start').hidden = true;
}

function applyVideoClasses() {
  video.classList.toggle('mirror', settings.mirror);
  video.classList.toggle('off', !settings.showVideo || mode === 'demo');
}

// ---------- Главный цикл ----------
let fpsFrames = 0;
let fpsT = performance.now();
let fps = 0;

function frame() {
  requestAnimationFrame(frame);
  if (!mode) return;
  const now = performance.now();

  if (mode === 'camera') {
    const events = input.poll();
    if (!events) return;
    for (const e of events) onEvent(e, now);
    draw();
    updatePanels(now);
  } else {
    if (now - lastDemo < 33) return;
    lastDemo = now;
    const ts = (now - demoT0) / 1000;
    const aspect = 16 / 9;
    const poses = [
      makePose({ cx: 0.3 * aspect, aspect, noise: 0.002, ...choreo(ts) }),
      makePose({ cx: 0.7 * aspect, aspect, noise: 0.002, scale: 0.92, ...choreo(ts - 10) }),
    ].map(p => (settings.mirror ? p.map(q => ({ ...q, x: 1 - q.x })) : p));
    process(poses, now, aspect);
  }

  fpsFrames++;
  if (now - fpsT >= 1000) {
    fps = fpsFrames * 1000 / (now - fpsT);
    fpsFrames = 0;
    fpsT = now;
    updateTopbar();
  }
}

function updateTopbar() {
  $('fps').textContent = `${fps.toFixed(0)} к/с`;
  if (mode === 'camera') {
    $('info').textContent = `${input.delegate} · ${MODEL_NAMES[input.model]} · ${video.videoWidth}×${video.videoHeight} · ${input.detMs.toFixed(0)} мс`;
  } else {
    const t = ((performance.now() - demoT0) / 1000) % 20;
    const name = CHOREO_NAMES.filter(([s]) => s <= t).pop()[1];
    $('info').textContent = `Демо · игрок 1: ${name}`;
  }
}

function process(poses, t, aspect) {
  const events = tracker.update(poses, t, { aspect, mirror: settings.mirror });
  for (const e of events) onEvent(e, t);
  draw();
  updatePanels(t);
}

// ---------- События ----------
const EVENT_TEXT = {
  jump: 'ПРЫЖОК!', squat: 'ПРИСЕД!', leanLeft: '← НАКЛОН', leanRight: 'НАКЛОН →',
  handsUp: 'РУКИ ВВЕРХ!', runStart: 'БЕГ!',
};
const EVENT_SOUND = { jump: 880, squat: 300, leanLeft: 520, leanRight: 620, handsUp: 990, runStart: 700 };
const EVENT_CHIP = { jump: 'jump', squat: 'squat', leanLeft: 'leanL', leanRight: 'leanR', handsUp: 'hands', runStart: 'run' };
const chipUntil = [{}, {}];

function onEvent(e, t) {
  if (EVENT_CHIP[e.type]) chipUntil[e.player][EVENT_CHIP[e.type]] = t + 400;
  if (EVENT_TEXT[e.type]) flash(e.player, EVENT_TEXT[e.type]);
  if (EVENT_SOUND[e.type]) beep(EVENT_SOUND[e.type] * (e.player ? 1.25 : 1), e.player ? 'triangle' : 'sine');
}

function flash(i, text) {
  const el = $('flash' + i);
  const pl = tracker.players[i];
  const r = contentRect();
  let x = i === 0 ? r.x + r.w * 0.3 : r.x + r.w * 0.7;
  let y = r.y + r.h * 0.2;
  if (pl.lm && pl.lm[0].v > 0.5) {
    x = r.x + pl.lm[0].x * r.w;
    y = r.y + pl.lm[0].y * r.h - r.h * 0.12;
  }
  el.style.left = `${Math.max(r.w * 0.12, Math.min(canvas.clientWidth - r.w * 0.12, x))}px`;
  el.style.top = `${Math.max(r.h * 0.1, y)}px`;
  el.textContent = text;
  el.classList.remove('show');
  void el.offsetWidth;
  el.classList.add('show');
}

// ---------- Звук ----------
let actx = null;
function unlockAudio() {
  try {
    actx ??= new (window.AudioContext || window.webkitAudioContext)();
    if (actx.state === 'suspended') actx.resume();
  } catch { /* без звука */ }
}
function beep(freq, type = 'sine', dur = 0.14, vol = 0.18) {
  if (!settings.sound || !actx) return;
  const o = actx.createOscillator();
  const g = actx.createGain();
  o.type = type;
  o.frequency.value = freq;
  g.gain.setValueAtTime(vol, actx.currentTime);
  g.gain.exponentialRampToValueAtTime(0.001, actx.currentTime + dur);
  o.connect(g).connect(actx.destination);
  o.start();
  o.stop(actx.currentTime + dur);
}

// ---------- Рисование ----------
const BONES = [
  [11, 12], [11, 23], [12, 24], [23, 24],
  [11, 13], [13, 15], [12, 14], [14, 16],
  [23, 25], [25, 27], [24, 26], [26, 28],
  [27, 29], [29, 31], [27, 31], [28, 30], [30, 32], [28, 32],
];
const JOINTS = [11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28];

function resizeCanvas() {
  const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
  canvas.width = Math.round(canvas.clientWidth * dpr);
  canvas.height = Math.round(canvas.clientHeight * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}

function contentRect() {
  const W = canvas.clientWidth, H = canvas.clientHeight;
  const vw = mode === 'camera' && video.videoWidth ? video.videoWidth : 16;
  const vh = mode === 'camera' && video.videoHeight ? video.videoHeight : 9;
  const sc = Math.min(W / vw, H / vh);
  const w = vw * sc, h = vh * sc;
  return { x: (W - w) / 2, y: (H - h) / 2, w, h };
}

function draw() {
  const W = canvas.clientWidth, H = canvas.clientHeight;
  ctx.clearRect(0, 0, W, H);
  const r = contentRect();
  if (mode === 'demo' || !settings.showVideo) {
    ctx.fillStyle = '#111827';
    ctx.fillRect(r.x, r.y, r.w, r.h);
    ctx.strokeStyle = '#1f2937';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(r.x, r.y + r.h * 0.9);
    ctx.lineTo(r.x + r.w, r.y + r.h * 0.9);
    ctx.stroke();
  }
  tracker.players.forEach((pl, i) => drawPlayer(pl, i, r));
}

function drawPlayer(pl, i, r) {
  const L = pl.lm;
  if (!L || !pl.present) return;
  const color = COLORS[i];
  const P = k => [r.x + L[k].x * r.w, r.y + L[k].y * r.h];
  const lw = Math.max(3, r.h * 0.009);
  ctx.lineCap = 'round';
  ctx.lineWidth = lw;
  ctx.strokeStyle = color;

  for (const [a, b] of BONES) {
    if (L[a].v < 0.3 || L[b].v < 0.3) continue;
    ctx.globalAlpha = Math.min(L[a].v, L[b].v) < 0.5 ? 0.35 : 1;
    const [x1, y1] = P(a), [x2, y2] = P(b);
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
  }
  ctx.fillStyle = '#fff';
  for (const k of JOINTS) {
    if (L[k].v < 0.3) continue;
    ctx.globalAlpha = L[k].v < 0.5 ? 0.35 : 1;
    const [x, y] = P(k);
    ctx.beginPath();
    ctx.arc(x, y, lw * 0.75, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }
  ctx.globalAlpha = 1;

  // Голова и номер игрока
  const T = pl.base ? pl.base.torso : 0.2;
  if (L[0].v > 0.3) {
    const [x, y] = P(0);
    const rad = T * r.h * 0.22;
    ctx.beginPath();
    ctx.arc(x, y, rad, 0, Math.PI * 2);
    ctx.stroke();
    const by = y - rad - lw * 4;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(x, by, lw * 3, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.font = `800 ${Math.round(lw * 3.6)}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(i + 1), x, by + lw * 0.2);
  }

  // Линии: обычная высота таза, порог прыжка (выше) и приседа (ниже)
  if (pl.base && pl.ready) {
    const hx = r.x + ((L[23].x + L[24].x) / 2) * r.w;
    const half = T * r.h * 0.6;
    const cfg = tracker.cfg, s = tracker.sens;
    const line = (yNorm, alpha, dash) => {
      const y = r.y + yNorm * r.h;
      ctx.globalAlpha = alpha;
      ctx.setLineDash(dash);
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(hx - half, y);
      ctx.lineTo(hx + half, y);
      ctx.stroke();
    };
    ctx.strokeStyle = '#fff';
    line(pl.base.hipY, 0.5, []);
    ctx.strokeStyle = color;
    line(pl.base.hipY - (cfg.jumpHip / s) * T, 0.8, [6, 6]);
    line(pl.base.hipY + (cfg.squatHip / s) * T, 0.8, [2, 6]);
    ctx.setLineDash([]);
    ctx.globalAlpha = 1;
  }
}

// ---------- Панели игроков ----------
const CHIPS = [['jump', 'ПРЫЖОК'], ['squat', 'ПРИСЕД'], ['leanL', '← НАКЛОН'], ['leanR', 'НАКЛОН →'], ['run', 'БЕГ'], ['hands', 'РУКИ ВВЕРХ']];
const COUNTS = [['jumps', 'Прыжки'], ['squats', 'Приседания'], ['steps', 'Шаги'], ['leans', 'Наклоны'], ['handsUp', 'Руки вверх']];

const panels = [0, 1].map(i => {
  const el = $('panel' + i);
  el.innerHTML = `
    <h2>${i === 0 ? '🔵' : '🟣'} Игрок ${i + 1}</h2>
    <div class="status">нет в кадре</div>
    <div class="chips">${CHIPS.map(([k, l]) => `<div class="chip" data-k="${k}">${l}</div>`).join('')}</div>
    <div class="row"><span>Темп бега</span><span data-v="rate">0</span></div>
    <div class="bar"><i data-b="rate"></i></div>
    <div class="row"><span>Наклон</span></div>
    <div class="lean"><i data-b="lean"></i></div>
    <div class="counts">${COUNTS.map(([k, l]) => `<span>${l}</span><b data-c="${k}">0</b>`).join('')}</div>
    <div class="hint"></div>`;
  const q = s => el.querySelector(s);
  return {
    el,
    status: q('.status'),
    chips: Object.fromEntries(CHIPS.map(([k]) => [k, q(`[data-k="${k}"]`)])),
    rate: q('[data-v="rate"]'),
    rateBar: q('[data-b="rate"]'),
    lean: q('[data-b="lean"]'),
    counts: Object.fromEntries(COUNTS.map(([k]) => [k, q(`[data-c="${k}"]`)])),
    hint: q('.hint'),
  };
});

function setText(el, text) { if (el.textContent !== text) el.textContent = text; }

function updatePanels(t) {
  tracker.players.forEach((pl, i) => {
    const p = panels[i];
    p.el.classList.toggle('away', !pl.present);
    setText(p.status, !pl.present ? 'нет в кадре' : pl.ready ? 'в кадре' : 'калибровка...');
    const on = {
      jump: pl.air, squat: pl.squat, leanL: pl.lean === -1, leanR: pl.lean === 1,
      run: pl.running, hands: pl.handsUp,
    };
    for (const [k] of CHIPS) {
      p.chips[k].classList.toggle('on', pl.present && (on[k] || (chipUntil[i][k] || 0) > t));
    }
    setText(p.rate, `${pl.rate.toFixed(1)} шаг/с`);
    p.rateBar.style.width = `${Math.min(1, pl.rate / 4) * 100}%`;
    const lv = pl.m.leanVal ?? 0;
    p.lean.style.left = `${50 + Math.max(-1, Math.min(1, lv / 0.5)) * 50}%`;
    const c = pl.counts;
    setText(p.counts.jumps, String(c.jumps));
    setText(p.counts.squats, String(c.squats));
    setText(p.counts.steps, String(c.steps));
    setText(p.counts.leans, `${c.leansL} ← / ${c.leansR} →`);
    setText(p.counts.handsUp, String(c.handsUp));
    setText(p.hint, pl.present ? pl.hints.join('\n') : '');
  });
}

// ---------- Экран, полный экран, сон ----------
let wakeLock = null;
async function keepAwake() {
  try { wakeLock = await navigator.wakeLock?.request('screen'); } catch { /* не поддерживается */ }
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && mode) keepAwake();
});

async function goFullscreen() {
  if (!matchMedia('(pointer: coarse)').matches) return;   // на компьютере не разворачиваем
  try {
    if (!document.fullscreenElement) await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
    await screen.orientation?.lock?.('landscape');
  } catch { /* не страшно */ }
}

function showError(text) { $('err').textContent = text; }
window.addEventListener('error', e => showError(String(e.message || e)));
window.addEventListener('unhandledrejection', e => showError(String(e.reason?.message || e.reason)));

// ---------- QR-код для телефона (только при открытии на этом компьютере) ----------
async function showPhoneLink() {
  if (!['localhost', '127.0.0.1'].includes(location.hostname)) return;
  try {
    const info = await (await fetch('/api/info')).json();
    const url = info.urls?.[0];
    if (!url) return;
    $('phoneUrl').textContent = url;
    $('phone').hidden = false;
    await new Promise((ok, fail) => {
      const s = document.createElement('script');
      s.src = 'https://cdn.jsdelivr.net/npm/qrcode-generator@1.4.4/qrcode.js';
      s.onload = ok;
      s.onerror = fail;
      document.head.appendChild(s);
    });
    const qr = window.qrcode(0, 'M');
    qr.addData(url);
    qr.make();
    $('qr').innerHTML = qr.createSvgTag(5, 0);
  } catch { /* без QR, ссылка уже показана */ }
}

// ---------- Кнопки и настройки ----------
$('btnStart').onclick = startCameraMode;
$('btnDemo').onclick = startDemo;
$('btnReset').onclick = () => { tracker.resetCounts(); tracker.reset(); };
$('btnMenu').onclick = () => { $('start').hidden = false; };
$('btnSettings').onclick = () => { $('settings').hidden = false; };
$('btnClose').onclick = () => { $('settings').hidden = true; };

const setFacing = $('setFacing'), setModel = $('setModel'), setSens = $('setSens');
const setMirror = $('setMirror'), setVideo = $('setVideo'), setSound = $('setSound');
setFacing.value = settings.facing;
setModel.value = settings.model;
setSens.value = settings.sens;
$('sensOut').textContent = Number(settings.sens).toFixed(1);
setMirror.checked = settings.mirror;
setVideo.checked = settings.showVideo;
setSound.checked = settings.sound;

setFacing.onchange = async () => {
  settings.facing = setFacing.value;
  saveSettings();
  if (mode === 'camera') {
    try { await input.startCamera(settings.facing); tracker.reset(); } catch (e) { showError(e.message); }
  }
};
setModel.onchange = async () => {
  settings.model = setModel.value;
  saveSettings();
  try { await ensureModel(); tracker.reset(); } catch (e) { showError(String(e)); }
};
setSens.oninput = () => {
  settings.sens = Number(setSens.value);
  tracker.sens = settings.sens;
  $('sensOut').textContent = settings.sens.toFixed(1);
  saveSettings();
};
setMirror.onchange = () => { settings.mirror = setMirror.checked; input.mirror = settings.mirror; saveSettings(); applyVideoClasses(); tracker.reset(); };
setVideo.onchange = () => { settings.showVideo = setVideo.checked; saveSettings(); applyVideoClasses(); };
setSound.onchange = () => { settings.sound = setSound.checked; saveSettings(); };

window.addEventListener('resize', resizeCanvas);
resizeCanvas();
requestAnimationFrame(frame);
ensureModel().catch(e => showError(`Не удалось загрузить нейросеть: ${e.message || e}`));
showPhoneLink();
if (new URLSearchParams(location.search).has('demo')) startDemo();
