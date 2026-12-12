// Забег вдвоём: меню, ожидание игроков, отсчёт, забег, итоги.
// Управление: камера (движения тела), клавиатура (для проверки на компьютере) или бот.
// Камера может быть на этом устройстве или на другом телефоне (режим remote: игра на проекторе).
import { PoseInput, loadSettings, saveSettings } from '../pose-input.js';
import { RemoteInput } from '../remote-input.js';
import { qrSvg, phoneBase } from '../qr.js';
import { onLocalServer } from '../app-shell.js';
import { makeTrack } from './track.js';
import { Race, botInput } from './logic.js';
import { createScene } from './scene3d.js';
import { drawRace, drawCountdown, drawLobby, drawResults, drawPip } from './hud.js';

const $ = id => document.getElementById(id);
const S = loadSettings();
const stage = $('stage'), c3d = $('c3d'), hud = $('hud'), video = $('video');
const hg = hud.getContext('2d');
const setStatus = s => { $('loadState').textContent = s; };
const showError = s => { $('err').textContent = s; };

const local = new PoseInput(video, { onStatus: setStatus });   // камера этого устройства
local.mirror = S.mirror;
local.tracker.sens = S.sens;
const remote = new RemoteInput();                                // камера на другом телефоне
remote.tracker.sens = S.sens;
let input = local;
video.classList.toggle('mirror', S.mirror);

let W = 1, H = 1;
let scene = null, track = null, race = null;
let state = 'menu';          // menu | lobby | countdown | race | results
let mode = null;             // camera | remote | keys | demo
let slots = ['bot', 'bot'];  // кто управляет: camera | keys | bot
let countdown = 0, lastCount = 4, goT = -9, resultsAt = 0, tGame = 0;
const popups = [null, null];
const camJump = [false, false];
const holdUp = [0, 0];
const camMode = () => mode === 'camera' || mode === 'remote';

// ---------- Клавиатура (для проверки без камеры) ----------
const KEYMAP = [
  { a: 'KeyA', b: 'KeyD', jump: 'KeyW', squat: 'KeyS', left: 'KeyQ', right: 'KeyE' },
  { a: 'KeyJ', b: 'KeyL', jump: 'KeyI', squat: 'KeyK', left: 'KeyU', right: 'KeyO' },
];
class Keys {
  constructor(map) {
    this.map = map;
    this.codes = new Set(Object.values(map));
    this.down = new Set();
    this.steps = [];
    this.lastKey = null;
    this.jumpQ = false;
  }
  key(code, isDown, t) {
    if (!this.codes.has(code)) return false;
    const m = this.map;
    if (!isDown) { this.down.delete(code); return true; }
    this.down.add(code);
    if ((code === m.a || code === m.b) && code !== this.lastKey) {   // шаг засчитывается, только если клавиши чередуются
      this.lastKey = code;
      this.steps.push(t);
      if (this.steps.length > 5) this.steps.shift();
    }
    if (code === m.jump) this.jumpQ = true;
    return true;
  }
  read(t) {
    const st = this.steps;
    let rate = 0;
    if (st.length >= 2 && t - st[st.length - 1] < 2000) {
      const avg = (st[st.length - 1] - st[0]) / (st.length - 1);
      rate = 1000 / Math.max(avg, t - st[st.length - 1], 150);
    }
    const jump = this.jumpQ;
    this.jumpQ = false;
    const m = this.map;
    return { rate, jump, squat: this.down.has(m.squat), lean: (this.down.has(m.right) ? 1 : 0) - (this.down.has(m.left) ? 1 : 0) };
  }
}
const keys = KEYMAP.map(m => new Keys(m));
addEventListener('keydown', e => {
  if (e.repeat) return;
  unlockAudio();
  if (state === 'menu') { menuNav(e); return; }
  const t = performance.now();
  let used = false;
  for (const k of keys) used = k.key(e.code, true, t) || used;
  if (e.code === 'Enter' || e.code === 'Space') { onConfirm(); used = true; }
  if (e.code === 'Escape') toMenu();
  if (used && state !== 'menu') e.preventDefault();
});
addEventListener('keyup', e => { for (const k of keys) k.key(e.code, false, performance.now()); });

// Меню стрелками: так им удобно пользоваться с пульта проектора
function menuNav(e) {
  const dir = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.code];
  if (!dir) return;
  const a = document.activeElement;
  if (a && a.tagName === 'SELECT' && (e.code === 'ArrowUp' || e.code === 'ArrowDown')) return;
  const items = [...$('menu').querySelectorAll('button, select, input, a')].filter(el => !el.disabled && el.offsetParent !== null);   // скрытые пропускаем
  const k = items.indexOf(a);
  const next = items[k < 0 ? 0 : (k + dir + items.length) % items.length];
  next?.focus();
  e.preventDefault();
}

// ---------- Звуки ----------
let actx = null;
function unlockAudio() {
  try {
    if (!actx) actx = new (window.AudioContext || window.webkitAudioContext)();
    if (actx.state === 'suspended') actx.resume();
  } catch { /* без звука */ }
}
function tone(freq, dur = 0.15, type = 'sine', vol = 0.2, slide = 0) {
  if (!S.sound || !actx) return;
  const t0 = actx.currentTime;
  const o = actx.createOscillator(), g = actx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t0);
  if (slide) o.frequency.exponentialRampToValueAtTime(freq * slide, t0 + dur);
  g.gain.setValueAtTime(vol, t0);
  g.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
  o.connect(g).connect(actx.destination);
  o.start(t0);
  o.stop(t0 + dur);
}
const SFX = {
  count: () => tone(523, 0.15, 'square', 0.1),
  go: () => tone(1046, 0.45, 'square', 0.12),
  jump: i => tone(i ? 380 : 300, 0.2, 'sine', 0.15, 2.2),
  clear: i => { tone(i ? 990 : 880, 0.1, 'triangle', 0.15); setTimeout(() => tone(i ? 1480 : 1320, 0.12, 'triangle', 0.15), 80); },
  hit: () => tone(140, 0.3, 'sawtooth', 0.16, 0.5),
  finish: () => [523, 659, 784, 1046].forEach((f, k) => setTimeout(() => tone(f, 0.2, 'triangle', 0.16), k * 110)),
};

// ---------- Экран ----------
function resize() {
  W = stage.clientWidth;
  H = stage.clientHeight;
  const dpr = Math.min(devicePixelRatio || 1, 2);
  hud.width = Math.round(W * dpr);
  hud.height = Math.round(H * dpr);
  hg.setTransform(dpr, 0, 0, dpr, 0, 0);
  scene?.resize(W, H);
}
function videoRect() {
  if (!local.active) return null;
  const r = video.getBoundingClientRect(), s = stage.getBoundingClientRect();
  return { x: r.left - s.left, y: r.top - s.top, w: r.width, h: r.height };
}
// Окно со скелетами, когда камера на другом телефоне: там же, где было бы видео
function remoteRect() {
  const big = state === 'lobby';
  const w = W * (big ? 0.4 : 0.19), h = w / remote.aspect;
  return { x: (W - w) / 2, y: H - h - (big ? H * 0.06 : 12), w, h };
}
let wakeLock = null;
async function keepAwake() { try { wakeLock = await navigator.wakeLock?.request('screen'); } catch { /* нет */ } }
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && state !== 'menu') keepAwake(); });
async function goFullscreen() {
  if (!matchMedia('(pointer: coarse)').matches) return;
  try {
    if (!document.fullscreenElement) await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
    await screen.orientation?.lock?.('landscape');
  } catch { /* не страшно */ }
}

// ---------- Ход игры ----------
async function ensureScene() {
  if (scene) return;
  setStatus('Загружаю 3D...');
  scene = await createScene(c3d, { pixelRatio: S.quality });
  scene.resize(W, H);
}

async function startMode(m) {
  showError('');
  unlockAudio();
  mode = m;
  if (m === 'camera') {
    remote.stop();
    input = local;
    $('btnCam').disabled = true;
    goFullscreen();   // не ждём: на некоторых устройствах ответ не приходит никогда
    try {
      await Promise.all([local.ensureModel(S.model), local.startCamera(S.facing), ensureScene()]);
    } catch (e) {
      showError(e.message || String(e));
      return;
    } finally {
      $('btnCam').disabled = false;
    }
    local.tracker.reset();
    video.classList.add('on');
  } else if (m === 'remote') {
    local.stopCamera();
    video.classList.remove('on');
    input = remote;
    remote.start();
    showPhoneLink();
    goFullscreen();   // не ждём: на некоторых устройствах ответ не приходит никогда
    try { await ensureScene(); } catch (e) { showError(e.message || String(e)); remote.stop(); return; }
  } else {
    local.stopCamera();
    remote.stop();
    input = local;
    video.classList.remove('on');
    goFullscreen();   // не ждём: на некоторых устройствах ответ не приходит никогда
    try { await ensureScene(); } catch (e) { showError(e.message || String(e)); return; }
  }
  keepAwake();
  $('menu').hidden = true;
  if (m === 'demo') { newRace(); startCountdown(); } else toLobby();
}

function newRace() {
  track = makeTrack({ length: S.raceLen, seed: 1 + Math.floor(Math.random() * 1e6) });
  scene.setTrack(track);
  race = new Race(track);
  popups[0] = popups[1] = null;
}

function toLobby() {
  newRace();
  state = 'lobby';
  holdUp.fill(0);
  video.classList.add('big');
}

function startCountdown() {
  if (camMode()) slots = input.tracker.players.map(p => (p.present ? 'camera' : 'bot'));
  else if (mode === 'keys') slots = ['keys', 'keys'];
  else slots = ['bot', 'bot'];
  state = 'countdown';
  countdown = 3.999;
  lastCount = 4;
  video.classList.remove('big');
}

function onConfirm() {
  if (state === 'lobby') startCountdown();
  else if (state === 'results' && tGame - resultsAt > 1.5) toLobby();
}

function toMenu() {
  state = 'menu';
  $('menu').hidden = false;
  local.stopCamera();
  remote.stop();
  input = local;
  video.classList.remove('on', 'big');
  $('phonePanel').hidden = true;
  focusMenu();
}

function checkHandsUp(dt, action) {
  let fire = false;
  input.tracker.players.forEach((p, i) => {
    holdUp[i] = p.present && p.handsUp ? holdUp[i] + dt : 0;
    if (holdUp[i] >= 0.7) fire = true;
  });
  if (fire) { holdUp.fill(0); action(); }
}

function readInput(i) {
  const k = keys[i].read(performance.now());
  if (slots[i] === 'bot') return botInput(race, i);
  let c = { rate: 0, jump: false, squat: false, lean: 0 };
  const pl = input.tracker.players[i];
  if (slots[i] === 'camera' && pl.present) c = { rate: pl.rate, jump: camJump[i], squat: pl.squat, lean: pl.lean };
  camJump[i] = false;
  return { rate: Math.max(c.rate, k.rate), jump: c.jump || k.jump, squat: c.squat || k.squat, lean: c.lean || k.lean };
}

const LIGHT = ['#bfdbfe', '#e9d5ff'];
function onRaceEvent(e) {
  const i = e.player;
  const pop = (text, color) => { popups[i] = { text, color, t: tGame }; };
  if (e.type === 'jump') SFX.jump(i);
  else if (e.type === 'clear') { SFX.clear(i); pop(e.obstacle.type === 'barrier' ? 'ОТЛИЧНЫЙ ПРЫЖОК!' : 'ПРОСКОЧИЛ!', LIGHT[i]); }
  else if (e.type === 'hit') { SFX.hit(); pop('ОЙ!', '#fecaca'); }
  else if (e.type === 'turnOk') pop('ЧИСТЫЙ ПОВОРОТ!', LIGHT[i]);
  else if (e.type === 'turnBad') pop('ЗАНЕСЛО!', '#fde68a');
  else if (e.type === 'finish') SFX.finish();
}

// ---------- Подсказки в ожидании ----------
const KEY_HELP = [
  ['A и D по очереди: бег', 'W прыжок, S присед, Q и E наклон'],
  ['J и L по очереди: бег', 'I прыжок, K присед, U и O наклон'],
];
function slotInfo(i) {
  if (mode === 'keys') return { ok: true, text: KEY_HELP[i][0], sub: KEY_HELP[i][1], hold: 0 };
  const p = input.tracker.players[i];
  if (p.present && p.ready && !p.rebasing) return { ok: true, text: 'Готов!', sub: 'Поднимите обе руки, чтобы начать', hold: holdUp[i] / 0.7 };
  if (p.present) return { ok: false, text: 'Калибровка...', sub: 'Постойте ровно', hold: 0 };
  return { ok: false, text: 'Не видно', sub: 'Встаньте в кадр, иначе побежит бот', hold: 0 };
}

// ---------- Главный цикл ----------
let last = performance.now();
let fpsN = 0, fpsT = last, fps = 0;
function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  tGame += dt;
  fpsN++;
  if (now - fpsT >= 1000) { fps = fpsN * 1000 / (now - fpsT); fpsN = 0; fpsT = now; }
  if (state === 'menu' || !scene || !race) return;

  if (input.active) {
    const ev = input.poll();
    if (ev) for (const e of ev) if (e.type === 'jump') camJump[e.player] = true;
  }

  if (state === 'lobby') {
    if (camMode()) checkHandsUp(dt, startCountdown);
  } else if (state === 'countdown') {
    countdown -= dt;
    const c = Math.ceil(countdown);
    if (c < lastCount && c > 0) { SFX.count(); lastCount = c; }
    if (countdown <= 0) {
      state = 'race';
      goT = tGame;
      camJump.fill(false);
      for (const k of keys) k.read(now);
      SFX.go();
    }
  } else {
    const ev = race.step(dt, [0, 1].map(readInput));
    for (const e of ev) onRaceEvent(e);
    if (state === 'race' && race.done) { state = 'results'; resultsAt = tGame; }
    if (state === 'results') {
      if (mode === 'demo' && tGame - resultsAt > 6) { newRace(); startCountdown(); }
      if (camMode() && tGame - resultsAt > 3) checkHandsUp(dt, toLobby);
    }
  }

  scene.frame(race.players, tGame, dt, state === 'race' || state === 'results' ? 'race' : 'idle');
  drawHud();
}

function remoteHint() {
  if (!remote.connected) return 'Нет связи с компьютером. Проверьте, что сервер запущен.';
  if (remote.cameras > 1) return 'Подключено два телефона-камеры. Оставьте один.';
  if (!remote.cameras) return 'Откройте на телефоне страницу камеры: адрес и QR-код внизу.';
  if (!remote.receiving) return 'Телефон на связи. Нажмите на нём «Включить камеру».';
  return 'Встаньте перед телефоном во весь рост. Чтобы начать, поднимите обе руки.';
}

function drawHud() {
  hg.clearRect(0, 0, W, H);
  const showPhone = mode === 'remote' && state === 'lobby' && !remote.receiving;
  if ($('phonePanel').hidden === showPhone) $('phonePanel').hidden = !showPhone;
  if (state === 'lobby') {
    const hint = mode === 'camera'
      ? 'Встаньте перед камерой во весь рост. Чтобы начать, поднимите обе руки.'
      : mode === 'remote' ? remoteHint()
        : 'Нажмите Enter или коснитесь экрана, чтобы начать.';
    drawLobby(hg, W, H, { hint, slots: [slotInfo(0), slotInfo(1)] });
  } else {
    drawRace(hg, W, H, race, popups.map(p => (p ? [p] : [])), slots, tGame);
    if (state === 'countdown') drawCountdown(hg, W, H, countdown);
    if (state === 'race' && tGame - goT < 0.8) drawCountdown(hg, W, H, 0);
    if (state === 'results' && tGame - resultsAt > 1.2) {
      const hint = camMode() ? 'Поднимите обе руки, чтобы бежать ещё'
        : mode === 'keys' ? 'Enter: бежать ещё, Esc: меню' : 'Новый забег через несколько секунд';
      drawResults(hg, W, H, race, slots, hint);
    }
  }
  let cam = '';
  if (mode === 'remote') {
    if (remote.receiving) drawPip(hg, remoteRect(), remote.tracker, true, true);
    else if (state === 'countdown' || state === 'race') lostSignal();
    cam = remote.receiving ? ` · телефон ${remote.fps.toFixed(0)} к/с, ${remote.detMs.toFixed(0)} мс` : ' · телефон молчит';
  } else if (local.active) {
    drawPip(hg, videoRect(), local.tracker, S.mirror);
    cam = ` · камера ${local.fps.toFixed(0)} к/с, ${local.detMs.toFixed(0)} мс`;
  }
  hg.font = '600 12px system-ui, sans-serif';
  hg.textAlign = 'left';
  hg.textBaseline = 'bottom';
  hg.fillStyle = 'rgba(255,255,255,0.75)';
  hg.fillText(`${fps.toFixed(0)} к/с${cam}`, 8, H - 6);
}

function lostSignal() {
  const fs = Math.max(14, W / 50);
  hg.font = `800 ${fs}px system-ui, sans-serif`;
  hg.textAlign = 'center';
  hg.textBaseline = 'middle';
  const msg = 'Нет сигнала с телефона-камеры';
  const w = hg.measureText(msg).width + fs * 2;
  hg.fillStyle = 'rgba(185,28,28,0.9)';
  hg.beginPath();
  hg.roundRect(W / 2 - w / 2, H - fs * 3.2, w, fs * 2, fs * 0.5);
  hg.fill();
  hg.fillStyle = '#fff';
  hg.fillText(msg, W / 2, H - fs * 2.2);
}

// Адрес и QR-код страницы камеры для телефона
let phoneLinkDone = false;
async function showPhoneLink() {
  if (phoneLinkDone) return;
  phoneLinkDone = true;
  const base = await phoneBase();
  const url = `${base}/camera.html`;
  $('phoneUrl').textContent = base;
  $('phoneUrl').append(document.createElement('wbr'), '/camera.html');   // переносить строку только перед /camera.html
  try { $('phoneQr').innerHTML = await qrSvg(url, 4); } catch { $('phoneQr').hidden = true; }
}

function focusMenu() {
  const b = noCamera && !$('btnRemote').hidden ? $('btnRemote') : $('btnCam');
  try { b.focus({ preventScroll: true }); } catch { /* не важно */ }
}

// ---------- Меню и настройки ----------
$('btnCam').onclick = () => startMode('camera');
$('btnRemote').onclick = () => startMode('remote');
$('btnKeys').onclick = () => startMode('keys');
$('btnDemo').onclick = () => startMode('demo');
$('btnMenu').onclick = e => { e.stopPropagation(); toMenu(); };
stage.addEventListener('click', () => { unlockAudio(); onConfirm(); });

const bind = (id, key, conv = v => v, after = () => {}) => {
  const el = $(id);
  if (el.type === 'checkbox') el.checked = !!S[key]; else el.value = String(S[key]);
  el.onchange = () => {
    S[key] = el.type === 'checkbox' ? el.checked : conv(el.value);
    saveSettings(S);
    after();
  };
};
bind('setLen', 'raceLen', Number);
bind('setFacing', 'facing');
bind('setQuality', 'quality', Number, () => scene?.setPixelRatio(S.quality));
bind('setSound', 'sound');

addEventListener('resize', resize);
resize();
requestAnimationFrame(frame);

// Нейросеть заранее грузим, только если у устройства есть своя камера (у проектора её нет)
let noCamera = false;
async function hasCamera() {
  try { return (await navigator.mediaDevices.enumerateDevices()).some(d => d.kind === 'videoinput'); } catch { return false; }
}
const q = new URLSearchParams(location.search);
if (q.has('screen')) startMode('remote');
else if (q.has('demo')) startMode('demo');
else if (q.has('keys')) startMode('keys');
// С сайта (без компьютера) режим «Телефон как камера» недоступен: ему нужен сервер на компьютере
onLocalServer.then(local => {
  if (local) return;
  for (const id of ['btnRemote', 'remoteNote', 'camLink']) $(id).hidden = true;
  if (mode === 'remote') toMenu();
});
hasCamera().then(ok => {
  noCamera = !ok;
  if (ok && !q.has('screen')) local.ensureModel(S.model).catch(e => showError(`Не удалось загрузить нейросеть: ${e.message || e}`));
  if (!ok) setStatus('Своей камеры у этого устройства нет: выберите «Телефон как камера».');
  if (state === 'menu') focusMenu();
});

// Для проверок из консоли браузера
window.runnerDebug = {
  get state() { return state; }, get mode() { return mode; }, get slots() { return slots; }, get race() { return race; },
  remote, local, startCountdown: () => startCountdown(),
};
