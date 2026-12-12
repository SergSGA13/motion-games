// Телефон как камера: распознаёт игроков и шлёт точки тела на экран игры (проектор или компьютер).
import './compat.js';
import { PoseInput, loadSettings, saveSettings } from './pose-input.js';
import { Link, packPoses } from './link.js';
import { makePose, choreo } from './synth.js';
import { drawPip } from './runner/hud.js';

const $ = id => document.getElementById(id);
const S = loadSettings();
S.camFacing ??= 'environment';
const video = $('video'), cv = $('overlay'), g = cv.getContext('2d');
const input = new PoseInput(video, { onStatus: s => { $('loadState').textContent = s; } });
input.mirror = S.mirror;
input.tracker.sens = S.sens;
video.classList.toggle('mirror', S.mirror);

let mode = null;                 // null | camera | demo
let demoT0 = 0, lastDemo = 0;
let sendN = 0, sendT = performance.now(), sendFps = 0;
let dark = false;

// ---------- Связь с экраном ----------
const link = new Link('camera', { onState: updateNet });

function netInfo() {
  if (!link.ready) return { cls: 'bad', short: 'Нет связи', long: 'Нет связи с компьютером. Проверьте, что сервер запущен и телефон в той же сети Wi-Fi.' };
  if (link.peers.cameras > 1) return { cls: 'warn', short: 'Два телефона-камеры', long: 'К экрану подключено два телефона-камеры. Оставьте один, иначе движения перепутаются.' };
  if (!link.peers.screens) return { cls: 'warn', short: 'Экран не открыт', long: 'Экран игры не открыт. На проекторе или компьютере откройте игру и выберите «Телефон как камера».' };
  return { cls: 'ok', short: 'Экран подключён', long: 'Экран игры подключён.' };
}

function updateNet() {
  const n = netInfo();
  $('netState').textContent = n.long;
  $('netState').className = `pill ${n.cls}`;
  $('netPill').textContent = n.short;
  $('netPill').className = `pill ${n.cls}`;
}

function send(poses, t, aspect, mirror, fps, ms) {
  if (!link.peers.screens) return;   // экрана нет: слать некому
  link.send({
    type: 'pose',
    t: Math.round(t * 10) / 10,
    aspect: Math.round(aspect * 1e4) / 1e4,
    mirror,
    fps: Math.round(fps * 10) / 10,
    ms: Math.round(ms * 10) / 10,
    poses: packPoses(poses),
  });
}

// ---------- Экран телефона ----------
function resize() {
  const dpr = Math.min(devicePixelRatio || 1, 2);
  cv.width = Math.round(cv.clientWidth * dpr);
  cv.height = Math.round(cv.clientHeight * dpr);
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
}

function contentRect() {
  const W = cv.clientWidth, H = cv.clientHeight;
  const ar = mode === 'demo' ? 16 / 9 : (video.videoWidth / video.videoHeight) || 16 / 9;
  let w = W, h = W / ar;
  if (h > H) { h = H; w = H * ar; }
  return { x: (W - w) / 2, y: (H - h) / 2, w, h };
}

function draw() {
  if (dark) return;
  g.clearRect(0, 0, cv.clientWidth, cv.clientHeight);
  drawPip(g, contentRect(), input.tracker, S.mirror);
}

let barT = 0;
function updateBar(now) {
  if (now - barT < 400) return;
  barT = now;
  const pl = input.tracker.players;
  const seen = [pl[0].present ? '🔵' : '', pl[1].present ? '🟣' : ''].filter(Boolean);
  $('seePill').textContent = seen.length ? `Вижу: ${seen.join(' ')}` : 'Никого не вижу';
  $('seePill').className = `pill ${seen.length ? 'ok' : 'warn'}`;
  const camFps = mode === 'demo' ? sendFps : input.fps;
  $('fps').textContent = mode === 'demo' ? `проверка · ${camFps.toFixed(0)} к/с` : `${camFps.toFixed(0)} к/с · ${input.detMs.toFixed(0)} мс`;
  $('darkText').textContent = `Камера работает · ${netInfo().short.toLowerCase()} · ${camFps.toFixed(0)} к/с`;
  const portrait = mode === 'camera' && video.videoHeight > video.videoWidth;
  $('rotate').hidden = !portrait;
}

// ---------- Включение ----------
let wakeLock = null;
async function keepAwake() { try { wakeLock = await navigator.wakeLock?.request('screen'); } catch { /* нет */ } }
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && mode) keepAwake(); });

async function goFullscreen() {
  if (!matchMedia('(pointer: coarse)').matches) return;
  try {
    if (!document.fullscreenElement) await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
    await screen.orientation?.lock?.('landscape');
  } catch { /* не страшно */ }
}

async function startCamera() {
  $('err').textContent = '';
  $('btnStart').disabled = true;
  try {
    goFullscreen();   // не ждём: на некоторых устройствах ответ не приходит никогда
    await Promise.all([input.ensureModel(S.model), input.startCamera(S.camFacing)]);
  } catch (e) {
    $('err').textContent = e.message || String(e);
    return;
  } finally {
    $('btnStart').disabled = false;
  }
  input.tracker.reset();
  mode = 'camera';
  $('start').hidden = true;
  keepAwake();
}

function startDemo() {
  input.stopCamera();
  input.tracker.reset();
  mode = 'demo';
  demoT0 = performance.now();
  $('start').hidden = true;
  goFullscreen();
  keepAwake();
}

function stop() {
  mode = null;
  input.stopCamera();
  setDark(false);
  $('start').hidden = false;
  g.clearRect(0, 0, cv.clientWidth, cv.clientHeight);
  wakeLock?.release?.().catch(() => {});
  wakeLock = null;
  input.ensureModel(S.model).catch(() => {});   // после проверки без камеры нейросеть ещё не загружена
}

// Чёрный экран экономит батарею, а камера и связь продолжают работать
function setDark(on) {
  dark = on;
  $('dark').hidden = !on;
  if (on) g.clearRect(0, 0, cv.clientWidth, cv.clientHeight);
}

// ---------- Главный цикл ----------
function loop(now) {
  requestAnimationFrame(loop);
  if (mode === 'camera') {
    const ev = input.poll();
    if (ev) {
      send(input.lastPoses, input.lastT, video.videoWidth / video.videoHeight, S.mirror, input.fps, input.detMs);
      draw();
    }
  } else if (mode === 'demo' && now - lastDemo >= 40) {
    lastDemo = now;
    const ts = (now - demoT0) / 1000, aspect = 16 / 9;
    const poses = [
      makePose({ cx: 0.3 * aspect, aspect, noise: 0.002, ...choreo(ts) }),
      makePose({ cx: 0.7 * aspect, aspect, noise: 0.002, scale: 0.92, ...choreo(ts - 10) }),
    ];
    input.tracker.update(poses, now, { aspect, mirror: false });
    sendN++;   // кадры проверки в секунду
    send(poses, now, aspect, false, sendFps, 0);
    draw();
  }
  if (now - sendT >= 1000) {
    sendFps = sendN * 1000 / (now - sendT);
    sendN = 0;
    sendT = now;
  }
  if (mode) updateBar(now);
}

// ---------- Кнопки и настройки ----------
$('btnStart').onclick = startCamera;
$('btnDemo').onclick = startDemo;
$('btnStop').onclick = stop;
$('btnDark').onclick = e => { e.stopPropagation(); setDark(true); };
$('dark').onclick = () => setDark(false);

const bind = (id, key) => {
  const el = $(id);
  el.value = String(S[key]);
  el.onchange = () => { S[key] = el.value; saveSettings(S); };
};
bind('setFacing', 'camFacing');
bind('setModel', 'model');

addEventListener('resize', resize);
resize();
updateNet();
requestAnimationFrame(loop);
if (new URLSearchParams(location.search).has('demo')) startDemo();
else input.ensureModel(S.model).catch(e => { $('err').textContent = `Не удалось загрузить нейросеть: ${e.message || e}`; });
