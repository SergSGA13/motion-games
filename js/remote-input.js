// Движения с телефона-камеры: экран игры получает точки тела по сети и сам распознаёт движения.
// Снаружи выглядит так же, как PoseInput: tracker, active, poll(), fps, detMs.
import { Tracker } from './motion.js';
import { Link, unpackPoses } from './link.js';

export class RemoteInput {
  constructor() {
    this.tracker = new Tracker();
    this.link = null;
    this.queue = [];
    this.aspect = 16 / 9;
    this.mirror = true;
    this.fps = 0;
    this.detMs = 0;
    this.lastT = null;          // время последнего кадра по часам телефона
    this.lastRecv = -Infinity;  // когда он пришёл, по нашим часам
  }

  get active() { return !!this.link; }
  get connected() { return !!this.link && this.link.ready; }
  get cameras() { return this.link ? this.link.peers.cameras : 0; }
  get receiving() { return performance.now() - this.lastRecv < 1500; }

  start() {
    if (this.link) return;
    this.link = new Link('screen', { onMessage: m => this.onMessage(m) });
  }

  stop() {
    this.link?.close();
    this.link = null;
    this.queue.length = 0;
    this.lastT = null;
    this.lastRecv = -Infinity;
    this.tracker.reset();
  }

  onMessage(m) {
    if (!m || m.type !== 'pose' || typeof m.t !== 'number') return;
    this.queue.push(m);
    if (this.queue.length > 90) this.queue.shift();
    this.lastRecv = performance.now();
  }

  // Разбирает всё, что пришло с прошлого раза, и возвращает события трекера
  poll() {
    const events = [];
    for (const m of this.queue) {
      if (this.lastT !== null && m.t < this.lastT) this.tracker.reset();   // страницу на телефоне открыли заново
      this.lastT = m.t;
      if (m.aspect > 0) this.aspect = m.aspect;
      this.mirror = m.mirror !== false;
      this.fps = m.fps || 0;
      this.detMs = m.ms || 0;
      for (const e of this.tracker.update(unpackPoses(m.poses), m.t, { aspect: this.aspect, mirror: this.mirror })) events.push(e);
    }
    this.queue.length = 0;
    // Телефон замолчал: игроки должны пропасть, а не застыть на месте
    const silent = performance.now() - this.lastRecv;
    if (this.lastT !== null && silent > 500) this.tracker.update([], this.lastT + silent, { aspect: this.aspect, mirror: this.mirror });
    return events;
  }
}
