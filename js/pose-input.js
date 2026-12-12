// Камера и нейросеть MediaPipe Pose: общий вход для теста движений и всех игр.
import { Tracker } from './motion.js';

const MP_VER = '1.3.0';
const MP_BASE = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MP_VER}`;
export const MODELS = {
  lite: 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/latest/pose_landmarker_lite.task',
  full: 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/latest/pose_landmarker_full.task',
};
export const MODEL_NAMES = { lite: 'лёгкая', full: 'точная' };

const DEFAULT_SETTINGS = {
  facing: 'user', model: 'lite', sens: 1, mirror: true, showVideo: true, sound: true,
  quality: 1, raceLen: 600,
};

export function loadSettings() {
  return Object.assign({}, DEFAULT_SETTINGS, JSON.parse(localStorage.getItem('motion-settings') || '{}'));
}

export function saveSettings(s) {
  localStorage.setItem('motion-settings', JSON.stringify(s));
}

export class PoseInput {
  constructor(video, { onStatus } = {}) {
    this.video = video;
    this.onStatus = onStatus || (() => {});
    this.tracker = new Tracker();
    this.mirror = true;
    this.landmarker = null;
    this.delegate = '';
    this.model = '';
    this.kind = null;
    this.promise = null;
    this.vision = null;
    this.PoseLandmarker = null;
    this.stream = null;
    this.lastVideoTime = -1;
    this.gpuFailed = false;
    this.detMs = 0;
    this.fps = 0;
    this.frames = 0;
    this.fpsT = performance.now();
  }

  get active() { return !!this.stream; }

  ensureModel(kind, forceCpu = false) {
    if (!this.promise || this.kind !== kind || forceCpu) {
      this.kind = kind;
      this.promise = this.load(kind, forceCpu).catch(e => {
        this.promise = null;
        this.onStatus('Нейросеть не загрузилась');
        throw e;
      });
    }
    return this.promise;
  }

  async load(kind, forceCpu) {
    this.onStatus('Загружаю нейросеть... (первый раз около 20 МБ)');
    if (!this.vision) {
      const mp = await import(`${MP_BASE}/vision_bundle.mjs`);
      this.PoseLandmarker = mp.PoseLandmarker;
      this.vision = await mp.FilesetResolver.forVisionTasks(`${MP_BASE}/wasm`);
    }
    if (this.landmarker) { try { this.landmarker.close(); } catch { /* уже закрыт */ } }
    this.landmarker = null;
    const opts = d => ({
      baseOptions: { modelAssetPath: MODELS[kind], delegate: d },
      runningMode: 'VIDEO',
      numPoses: 2,
      minPoseDetectionConfidence: 0.5,
      minPosePresenceConfidence: 0.5,
      minTrackingConfidence: 0.5,
    });
    let lm = null;
    if (!forceCpu) {
      try {
        lm = await this.PoseLandmarker.createFromOptions(this.vision, opts('GPU'));
        await this.warmUp(lm);
        this.delegate = 'GPU';
      } catch (e) {
        console.warn('GPU недоступен, перехожу на CPU', e);
        try { lm?.close(); } catch { /* уже закрыт */ }
        lm = null;
      }
    }
    if (!lm) {
      lm = await this.PoseLandmarker.createFromOptions(this.vision, opts('CPU'));
      await this.warmUp(lm);
      this.delegate = 'CPU';
    }
    this.landmarker = lm;
    this.model = kind;
    this.onStatus(`Нейросеть готова (${MODEL_NAMES[kind]}, ${this.delegate})`);
  }

  // Первый кадр нейросети самый долгий (готовится видеокарта): делаем его заранее на пустой картинке
  async warmUp(lm) {
    this.onStatus('Разогреваю нейросеть... (на телефоне это может занять до минуты)');
    await new Promise(r => setTimeout(r, 50));
    const c = document.createElement('canvas');
    c.width = 640;
    c.height = 360;
    c.getContext('2d').fillRect(0, 0, c.width, c.height);
    lm.detectForVideo(c, performance.now());
  }

  async startCamera(facing) {
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
      throw new Error('Камера работает только по https или на localhost. Откройте страницу по ссылке, которую показывает сервер.');
    }
    this.stopCamera();
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: { ideal: facing }, width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } },
      });
    } catch (e) {
      if (e.name === 'NotAllowedError') throw new Error('Нет доступа к камере. Разрешите камеру для этого сайта в настройках браузера.');
      if (e.name === 'NotFoundError' || e.name === 'OverconstrainedError') throw new Error('Камера не найдена.');
      throw e;
    }
    this.video.srcObject = this.stream;
    await this.video.play();
  }

  stopCamera() {
    if (this.stream) this.stream.getTracks().forEach(t => t.stop());
    this.stream = null;
    this.video.srcObject = null;
  }

  // Если с камеры пришёл новый кадр: распознаёт позы и возвращает события трекера, иначе null
  poll() {
    const v = this.video;
    if (!this.landmarker || !this.stream || v.readyState < 2 || v.currentTime === this.lastVideoTime) return null;
    this.lastVideoTime = v.currentTime;
    const t0 = performance.now();
    let res;
    try {
      res = this.landmarker.detectForVideo(v, t0);
    } catch (e) {
      console.error(e);
      if (this.delegate === 'GPU' && !this.gpuFailed) {
        this.gpuFailed = true;
        this.landmarker = null;
        this.ensureModel(this.kind, true).catch(() => {});
      }
      return null;
    }
    const took = performance.now() - t0;
    this.lastPoses = res.landmarks;   // сырые точки: их телефон-камера отправляет на экран
    this.lastT = t0;
    this.detMs = this.detMs ? this.detMs * 0.9 + took * 0.1 : took;
    this.frames++;
    if (t0 - this.fpsT >= 1000) {
      this.fps = this.frames * 1000 / (t0 - this.fpsT);
      this.frames = 0;
      this.fpsT = t0;
    }
    return this.tracker.update(res.landmarks, t0, { aspect: v.videoWidth / v.videoHeight, mirror: this.mirror });
  }
}
