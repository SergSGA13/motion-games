// Связь телефона-камеры с экраном игры через сервер на компьютере (WebSocket).
// Телефон шлёт точки тела, экран сам распознаёт по ним движения.

export class Link {
  constructor(role, { onMessage = () => {}, onState = () => {} } = {}) {
    this.role = role;
    this.onMessage = onMessage;
    this.onState = onState;
    this.ws = null;
    this.state = 'connecting';   // connecting | open | closed
    this.peers = { cameras: 0, screens: 0 };
    this.closed = false;
    this.retry = 0;
    this.timer = null;
    queueMicrotask(() => this.open());   // чуть позже: пусть создавший успеет сохранить ссылку на связь
  }

  get url() {
    return `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws?role=${this.role}`;
  }

  get ready() { return !!this.ws && this.ws.readyState === 1; }

  open() {
    if (this.closed) return;
    this.setState('connecting');
    let ws;
    try { ws = new WebSocket(this.url); } catch { this.schedule(); return; }
    this.ws = ws;
    ws.onopen = () => { this.retry = 0; this.setState('open'); };
    ws.onmessage = e => {
      let m;
      try { m = JSON.parse(e.data); } catch { return; }
      if (m && m.type === 'peers') {
        this.peers = { cameras: m.cameras | 0, screens: m.screens | 0 };
        this.onState(this.state, this.peers);
      }
      this.onMessage(m);
    };
    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.ws = null;
      this.peers = { cameras: 0, screens: 0 };
      this.setState('closed');
      this.schedule();
    };
    ws.onerror = () => { /* следом придёт onclose */ };
  }

  schedule() {
    clearTimeout(this.timer);
    if (this.closed) return;
    this.timer = setTimeout(() => this.open(), Math.min(5000, 700 * 2 ** this.retry++));
  }

  setState(s) {
    this.state = s;
    this.onState(s, this.peers);
  }

  // Если сеть не успевает, кадр пропускается: старые движения экрану не нужны
  send(obj) {
    const ws = this.ws;
    if (!ws || ws.readyState !== 1 || ws.bufferedAmount > 20000) return false;
    ws.send(JSON.stringify(obj));
    return true;
  }

  close() {
    this.closed = true;
    clearTimeout(this.timer);
    const ws = this.ws;
    this.ws = null;
    try { ws?.close(); } catch { /* уже закрыто */ }
    this.peers = { cameras: 0, screens: 0 };
    this.setState('closed');
  }
}

// Позы MediaPipe в короткий вид: [x, y, видимость, x, y, видимость, ...] на человека
export function packPoses(poses) {
  return (poses || []).map(lms => {
    const a = new Array(lms.length * 3);
    lms.forEach((p, i) => {
      a[i * 3] = Math.round(p.x * 1e4) / 1e4;
      a[i * 3 + 1] = Math.round(p.y * 1e4) / 1e4;
      a[i * 3 + 2] = Math.round((p.visibility ?? 1) * 100) / 100;
    });
    return a;
  });
}

export function unpackPoses(list) {
  return (list || []).map(a => {
    const out = [];
    for (let i = 0; i + 2 < a.length; i += 3) out.push({ x: a[i], y: a[i + 1], visibility: a[i + 2] });
    return out;
  });
}
