// 3D-сцена забега в низкополигональном стиле (Three.js): трасса, деревья, препятствия,
// финиш, два бегуна и разделённый экран с камерой за каждым игроком.

const THREE_URL = 'https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.js';
export const COLORS = ['#3b82f6', '#a855f7'];
const SKY = '#a7dcff';

export async function createScene(canvas, opts = {}) {
  const THREE = await import(THREE_URL);
  return new Scene3D(THREE, canvas, opts);
}

class Scene3D {
  constructor(THREE, canvas, { pixelRatio = 1 } = {}) {
    this.THREE = THREE;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: pixelRatio >= 1, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(pixelRatio);
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(SKY);
    this.scene.fog = new THREE.Fog(SKY, 35, 115);
    this.scene.add(new THREE.HemisphereLight('#ffffff', '#6a8f4e', 1.3));
    const sun = new THREE.DirectionalLight('#fff1d6', 1.6);
    sun.position.set(-30, 60, 25);
    this.scene.add(sun);
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(4000, 4000), this.mat('#7cc35a'));
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -0.03;
    this.scene.add(ground);
    this.runners = COLORS.map(c => this.makeRunner(c));
    this.cams = [0, 1].map(() => new THREE.PerspectiveCamera(62, 1, 0.3, 200));
    this.world = null;
    this.track = null;
    this.w = 1;
    this.h = 1;
  }

  mat(color) { return new this.THREE.MeshLambertMaterial({ color, flatShading: true }); }

  setPixelRatio(pr) { this.renderer.setPixelRatio(pr); this.renderer.setSize(this.w, this.h, false); }

  resize(w, h) { this.w = w; this.h = h; this.renderer.setSize(w, h, false); }

  // ---------- Мир трассы ----------
  setTrack(track) {
    const THREE = this.THREE;
    if (this.world) {
      this.scene.remove(this.world);
      this.world.traverse(o => {
        o.geometry?.dispose();
        for (const m of [].concat(o.material || [])) { m.map?.dispose(); m.dispose(); }
      });
    }
    this.track = track;
    const W = this.world = new THREE.Group();
    const M = c => this.mat(c);
    const place = (obj, d, lateral, y = 0) => {
      const p = track.pos(d);
      obj.position.set(p.x + Math.cos(p.h) * lateral, y, p.z + Math.sin(p.h) * lateral);
      obj.rotation.y = -p.h;
      W.add(obj);
      return obj;
    };
    const box = (w, h, d, m, x, y, z, parent) => {
      const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
      b.position.set(x, y, z);
      parent.add(b);
      return b;
    };

    // Дорожка: бортик, покрытие, разметка
    const ribbon = (hw, y, colorAt, step, from, to) => {
      const pos = [], col = [], c = new THREE.Color();
      for (let d = from; d < to; d += step) {
        const cs = colorAt(d);
        if (!cs) continue;
        const a = track.pos(d), b = track.pos(d + step);
        const ca = Math.cos(a.h), sa = Math.sin(a.h), cb = Math.cos(b.h), sb = Math.sin(b.h);
        const La = [a.x - ca * hw, a.z - sa * hw], Ra = [a.x + ca * hw, a.z + sa * hw];
        const Lb = [b.x - cb * hw, b.z - sb * hw], Rb = [b.x + cb * hw, b.z + sb * hw];
        for (const q of [La, Ra, Rb, La, Rb, Lb]) pos.push(q[0], y, q[1]);
        c.set(cs);
        for (let k = 0; k < 6; k++) col.push(c.r, c.g, c.b);
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
      geo.computeVertexNormals();
      W.add(new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide })));
    };
    const end = track.total - 5;
    ribbon(2.9, 0.02, d => (Math.floor(d / 1.5) & 1 ? '#ffffff' : '#e2463d'), 0.75, -30, end);
    ribbon(2.5, 0.05, d => (Math.floor(d / 2) & 1 ? '#e39b62' : '#d98c52'), 1, -30, end);
    ribbon(0.07, 0.08, d => (Math.floor(d / 1.5) & 1 ? '#fff7ed' : null), 0.75, 0, track.length);
    ribbon(2.5, 0.09, () => '#ffffff', 0.4, 0, 0.4);

    // Деревья, камни и цветы: по одному набору на вид, чтобы телефону было легко
    const counts = { trunk: 0, cone: 0, ball: 0, rock: 0 };
    for (const tr of track.trees) {
      if (tr.k < 0.12) counts.rock++;
      else { counts.trunk++; counts[tr.k > 0.55 ? 'cone' : 'ball']++; }
    }
    const inst = (geo, m, n) => { const im = new THREE.InstancedMesh(geo, m, Math.max(1, n)); im.count = 0; W.add(im); return im; };
    const trunks = inst(new THREE.CylinderGeometry(0.18, 0.24, 1.2, 5), M('#8a5a33'), counts.trunk);
    const cones = inst(new THREE.ConeGeometry(1.2, 2.8, 6), M('#ffffff'), counts.cone);
    const balls = inst(new THREE.IcosahedronGeometry(1.2, 0), M('#ffffff'), counts.ball);
    const rocks = inst(new THREE.DodecahedronGeometry(0.6, 0), M('#ffffff'), counts.rock);
    const leafColors = ['#3f9b4b', '#4fae57', '#2f8a4f', '#63c06b'].map(c => new THREE.Color(c));
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), v = new THREE.Vector3(), s = new THREE.Vector3();
    const put = (im, x, y, z, sc, color) => {
      m4.compose(v.set(x, y, z), q, s.set(sc, sc, sc));
      im.setMatrixAt(im.count, m4);
      if (color) im.setColorAt(im.count, color);
      im.count++;
    };
    for (const tr of track.trees) {
      const p = track.pos(tr.d), lat = tr.side * (2.9 + tr.off + 1);
      const x = p.x + Math.cos(p.h) * lat, z = p.z + Math.sin(p.h) * lat;
      if (tr.k < 0.12) {
        put(rocks, x, 0.3, z, 0.7 + tr.k * 3, new THREE.Color(tr.k < 0.05 ? '#ffd34d' : '#9aa3ad'));
      } else {
        const sc = 0.8 + tr.k * 0.6;
        put(trunks, x, 0.6, z, 1);
        if (tr.k > 0.55) put(cones, x, 2.4, z, sc, leafColors[Math.floor(tr.k * 40) % 4]);
        else put(balls, x, 2.0, z, sc, leafColors[Math.floor(tr.k * 40) % 4]);
      }
    }

    // Облака
    const clouds = inst(new THREE.IcosahedronGeometry(3, 0), new THREE.MeshBasicMaterial({ color: '#ffffff', fog: false }), 40);
    for (let k = 0; k < 40; k++) {
      const p = track.pos((k / 40) * track.total), side = k % 2 ? 1 : -1;
      const lat = side * (45 + ((k * 37) % 40));
      m4.compose(v.set(p.x + Math.cos(p.h) * lat, 40 + (k % 5) * 4, p.z + Math.sin(p.h) * lat), q, s.set(2.5 + (k % 3), 0.6, 1.5 + (k % 2)));
      clouds.setMatrixAt(clouds.count++, m4);
    }

    // Барьеры, балки и знаки поворотов
    const white = M('#f8fafc'), red = M('#e2463d'), wood = M('#9a6b3f'), yellow = M('#ffcc33'), dark = M('#1f2937');
    for (const o of track.obstacles) {
      const grp = new THREE.Group();
      if (o.type === 'barrier') {
        for (const sd of [-1, 1]) box(0.12, 0.62, 0.12, white, sd * 2.35, 0.31, 0, grp);
        for (let k = 0; k < 8; k++) box(0.6, 0.16, 0.1, k & 1 ? white : red, -2.1 + k * 0.6, 0.58, 0, grp);
      } else {
        for (const sd of [-1, 1]) box(0.25, 1.7, 0.25, wood, sd * 2.75, 0.85, 0, grp);
        for (let k = 0; k < 8; k++) box(0.7, 0.32, 0.32, k & 1 ? dark : yellow, -2.45 + k * 0.7, 1.45, 0, grp);
      }
      place(grp, o.d, 0);
    }
    for (const t of track.turns) {
      const grp = new THREE.Group(), sd = t.dir;
      box(0.12, 2, 0.12, dark, sd * 3.4, 1, 0, grp);
      box(1.3, 0.8, 0.08, yellow, sd * 3.4, 2.1, 0, grp);
      const arrow = new THREE.Mesh(new THREE.ConeGeometry(0.28, 0.55, 3), dark);
      arrow.rotation.z = sd < 0 ? Math.PI / 2 : -Math.PI / 2;
      arrow.position.set(sd * 3.4, 2.1, 0.07);
      grp.add(arrow);
      place(grp, t.at - 10, 0);
    }

    // Табло с дистанцией каждые 100 м
    for (let d = 100; d < track.length; d += 100) {
      const grp = new THREE.Group();
      box(0.12, 1.8, 0.12, dark, -3.5, 0.9, 0, grp);
      const board = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.7, 0.08),
        new THREE.MeshLambertMaterial({ map: this.textTexture(`${d} м`, { w: 256, h: 128, font: '800 64px system-ui, sans-serif' }) }));
      board.position.set(-3.5, 2.0, 0);
      grp.add(board);
      place(grp, d, 0);
    }

    // Финиш: клетчатая линия и арка
    const fin = new THREE.Group();
    const line = new THREE.Mesh(new THREE.PlaneGeometry(5, 0.9), new THREE.MeshLambertMaterial({ map: this.checkerTexture() }));
    line.rotation.x = -Math.PI / 2;
    line.position.y = 0.1;
    fin.add(line);
    for (const sd of [-1, 1]) box(0.3, 4, 0.3, white, sd * 3.3, 2, 0, fin);
    const banner = new THREE.Mesh(new THREE.BoxGeometry(6.9, 1, 0.12),
      new THREE.MeshLambertMaterial({ map: this.textTexture('ФИНИШ', { w: 1024, h: 148, checker: true, font: '900 84px system-ui, sans-serif' }) }));
    banner.position.y = 3.7;
    fin.add(banner);
    place(fin, track.length, 0);

    this.scene.add(W);
  }

  textTexture(text, { w = 512, h = 128, bg = '#ffffff', fg = '#111827', checker = false, font = '800 72px system-ui, sans-serif' } = {}) {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const x = c.getContext('2d');
    x.fillStyle = bg;
    x.fillRect(0, 0, w, h);
    if (checker) {
      const sq = h / 6;
      x.fillStyle = '#111827';
      for (let i = 0; i < w / sq; i++) {
        for (const j of [0, 1, 4, 5]) if ((i + j) % 2 === 0) x.fillRect(i * sq, j * sq, sq, sq);
      }
    }
    x.fillStyle = fg;
    x.font = font;
    x.textAlign = 'center';
    x.textBaseline = 'middle';
    x.fillText(text, w / 2, h / 2 + 4);
    const tex = new this.THREE.CanvasTexture(c);
    tex.colorSpace = this.THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    return tex;
  }

  checkerTexture() {
    const c = document.createElement('canvas');
    c.width = 320;
    c.height = 64;
    const x = c.getContext('2d');
    for (let i = 0; i < 10; i++) {
      for (let j = 0; j < 2; j++) {
        x.fillStyle = (i + j) % 2 ? '#111827' : '#ffffff';
        x.fillRect(i * 32, j * 32, 32, 32);
      }
    }
    const tex = new this.THREE.CanvasTexture(c);
    tex.colorSpace = this.THREE.SRGBColorSpace;
    return tex;
  }

  // ---------- Бегун ----------
  makeRunner(color) {
    const THREE = this.THREE;
    const M = c => this.mat(c);
    const root = new THREE.Group(), body = new THREE.Group();
    root.add(body);
    const shirt = M(color), pants = M('#334155'), skin = M('#f1c27d'), hair = M('#4b2e1a'), shoe = M('#ffffff');
    const box = (w, h, d, m, x, y, z, parent) => {
      const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
      b.position.set(x, y, z);
      parent.add(b);
      return b;
    };
    const hips = new THREE.Group();
    hips.position.y = 0.95;
    body.add(hips);
    box(0.52, 0.62, 0.3, shirt, 0, 0.34, 0, hips);
    const head = new THREE.Mesh(new THREE.IcosahedronGeometry(0.21, 0), skin);
    head.position.y = 0.86;
    hips.add(head);
    const hr = new THREE.Mesh(new THREE.IcosahedronGeometry(0.22, 0), hair);
    hr.position.set(0, 0.92, 0.05);
    hr.scale.set(1, 0.8, 1);
    hips.add(hr);
    const limb = (x, y, l1, l2, m1, m2, wdt) => {
      const up = new THREE.Group();
      up.position.set(x, y, 0);
      hips.add(up);
      box(wdt, l1, wdt, m1, 0, -l1 / 2, 0, up);
      const lo = new THREE.Group();
      lo.position.y = -l1;
      up.add(lo);
      box(wdt * 0.9, l2, wdt * 0.9, m2, 0, -l2 / 2, 0, lo);
      return { up, lo };
    };
    const legL = limb(-0.14, 0, 0.47, 0.45, pants, pants, 0.18);
    const legR = limb(0.14, 0, 0.47, 0.45, pants, pants, 0.18);
    for (const L of [legL, legR]) box(0.2, 0.12, 0.3, shoe, 0, -0.45, -0.05, L.lo);
    const armL = limb(-0.34, 0.6, 0.3, 0.28, shirt, skin, 0.13);
    const armR = limb(0.34, 0.6, 0.3, 0.28, shirt, skin, 0.13);
    const shadow = new THREE.Mesh(new THREE.CircleGeometry(0.45, 12),
      new THREE.MeshBasicMaterial({ color: '#000000', transparent: true, opacity: 0.22, depthWrite: false }));
    shadow.rotation.x = -Math.PI / 2;
    this.scene.add(root, shadow);
    return { root, body, hips, legL, legR, armL, armR, shadow, sq: 0, ln: 0 };
  }

  // p: игрок из Race; mode: 'idle' (ждём старта) или 'race'
  poseRunner(R, p, t, dt, mode) {
    const pos = this.track.pos(p.dist);
    const ch = Math.cos(pos.h), sh = Math.sin(pos.h);
    const x = pos.x + ch * p.lane, z = pos.z + sh * p.lane;
    let hop = 0;
    const celebrate = mode === 'race' && p.finished;
    if (celebrate) hop = Math.max(0, Math.sin(t * 6 + p.i)) * 0.25;
    R.root.position.set(x, p.y + hop, z);
    R.root.rotation.y = -pos.h;
    R.shadow.position.set(x, 0.1, z);
    const sc = 1 / (1 + (p.y + hop) * 0.8);
    R.shadow.scale.set(sc, sc, sc);

    R.sq += ((p.squat ? 1 : 0) - R.sq) * Math.min(1, dt * 12);
    R.ln += ((p.lean || 0) * 0.32 - R.ln) * Math.min(1, dt * 8);
    R.body.rotation.z = -R.ln;
    const st = p.stumble > 0 ? p.stumble / 0.9 : 0;
    R.body.rotation.x = -0.7 * Math.sin(st * Math.PI);
    const q = R.sq;
    R.hips.position.y = 0.95 - q * 0.42;
    R.hips.rotation.x = -q * 0.35;

    if (mode === 'idle' || celebrate) {
      const b = Math.sin(t * 4 + p.i * 2);
      R.hips.position.y = 0.95 - 0.03 * (1 + b);
      for (const L of [R.legL, R.legR]) { L.up.rotation.x = 0.08 * (1 + b); L.lo.rotation.x = -0.16 * (1 + b); }
      if (celebrate) {
        R.armL.up.rotation.x = 2.8 + 0.3 * Math.sin(t * 9);
        R.armR.up.rotation.x = 2.8 + 0.3 * Math.sin(t * 9 + 1.5);
        R.armL.lo.rotation.x = R.armR.lo.rotation.x = 0.2;
      } else {
        R.armL.up.rotation.x = R.armR.up.rotation.x = 0.1 * b;
        R.armL.lo.rotation.x = R.armR.lo.rotation.x = 0.4;
      }
      return;
    }

    const s = Math.sin(p.phase), air = p.y > 0.05;
    const amp = Math.min(1, p.speed / 4);
    const leg = (L, ph) => {
      if (air) { L.up.rotation.x = 1.0; L.lo.rotation.x = -1.7; return; }
      L.up.rotation.x = ph * 0.75 * amp + q * 1.4;
      L.lo.rotation.x = -Math.max(0, -ph) * 1.3 * amp - q * 2.1 - 0.15;
    };
    leg(R.legL, s);
    leg(R.legR, -s);
    const arm = (A, ph) => {
      if (st > 0) { A.up.rotation.x = 2.2; A.lo.rotation.x = 0.3; return; }
      A.up.rotation.x = air ? 2.6 : -ph * 0.7 * amp + q * 0.9;
      A.lo.rotation.x = air ? 0.2 : 1.2;
    };
    arm(R.armL, s);
    arm(R.armR, -s);
  }

  // ---------- Кадр ----------
  frame(players, t, dt, mode) {
    if (!this.track) return;
    players.forEach((p, i) => this.poseRunner(this.runners[i], p, t, dt, mode));
    const r = this.renderer, w = this.w, h = this.h;
    r.setScissorTest(true);
    for (let i = 0; i < 2; i++) {
      const p = players[i], cam = this.cams[i];
      if (mode === 'race' && p.finished) {
        const c = this.runners[i].root.position, a = t * 0.5 + i * Math.PI;
        cam.position.set(c.x + Math.sin(a) * 4.5, 2.2, c.z + Math.cos(a) * 4.5);
        cam.lookAt(c.x, 1.1, c.z);
      } else {
        const a = this.track.pos(p.dist - 5.5), b = this.track.pos(p.dist + 6), lat = p.lane * 0.7;
        cam.position.set(a.x + Math.cos(a.h) * lat, 2.7, a.z + Math.sin(a.h) * lat);
        cam.lookAt(b.x + Math.cos(b.h) * lat, 1.0, b.z + Math.sin(b.h) * lat);
      }
      cam.aspect = (w / 2) / h;
      cam.updateProjectionMatrix();
      r.setViewport(i * w / 2, 0, w / 2, h);
      r.setScissor(i * w / 2, 0, w / 2, h);
      r.render(this.scene, cam);
    }
  }
}
