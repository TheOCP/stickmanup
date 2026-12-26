// How a climb feels: dust, sparks and streaks, the camera answering to what the climber does, and the flow streak.
// All of it is only for the eyes and ears. It reads the climb and never changes it: the climber, the aim and what is
// written down for the server are the same with or without it, which is why the camera is put back before every step.
import * as THREE from 'three';
import { PR } from './player.js';
import { store } from './util.js';

const UP = new THREE.Vector3(0, 1, 0), _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _p = new THREE.Vector3(), _s = new THREE.Vector3(), _d = new THREE.Vector3(), _x = new THREE.Vector3(), _z = new THREE.Vector3();
const rnd = (a) => (Math.random() - 0.5) * 2 * a;
const damp = (a, b, k, dt) => a + (b - a) * (1 - Math.exp(-k * dt));

// Small solid pieces that fly and shrink away. No see-through layers, so even many of them cost a phone next to nothing.
class Pool {
  constructor(scene, geo, mat, n) {
    this.n = n;
    this.list = Array.from({ length: n }, () => ({ t: 1, life: 1, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, s: 0, g: 0, drag: 0, long: 0, rx: 0, spin: 0 }));
    this.at = 0;
    mat.userData.live = true;
    this.mat = mat;
    this.mesh = new THREE.InstancedMesh(geo, mat, n);
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = false;
    this.mesh.userData.fastIM = true;
    this.mesh.visible = false;
    _m.makeScale(0, 0, 0);
    for (let i = 0; i < n; i++) this.mesh.setMatrixAt(i, _m);
    scene.add(this.mesh);
    this.on = false;
  }

  add(o) {
    const p = this.list[this.at];
    this.at = (this.at + 1) % this.n;
    p.t = 0; p.g = 0; p.drag = 2; p.long = 0; p.spin = rnd(6); p.rx = Math.random() * 6.3;
    Object.assign(p, o);
    this.on = true;
  }

  update(dt) {
    if (!this.on) return;
    let any = false;
    for (let i = 0; i < this.n; i++) {
      const p = this.list[i];
      if (p.t < p.life) {
        p.t += dt;
        const k = Math.exp(-p.drag * dt);
        p.vx *= k; p.vz *= k; p.vy = p.vy * k - p.g * dt;
        p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      }
      const u = Math.min(1, p.t / p.life);
      if (u >= 1) _m.makeScale(0, 0, 0);
      else {
        any = true;
        const s = p.s * (p.long ? 1 - u : Math.min(1, u * 7) * (1 - u * u));
        _p.set(p.x, p.y, p.z);
        if (p.long) {
          _d.set(p.vx, p.vy, p.vz);
          const v = _d.length() || 1;
          _q.setFromUnitVectors(UP, _d.divideScalar(v));
          _s.set(s, s + p.long * v * (1 - u), s);
        } else { _q.setFromAxisAngle(UP, p.rx + p.spin * p.t); _s.set(s, s, s); }
        _m.compose(_p, _q, _s);
      }
      this.mesh.setMatrixAt(i, _m);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    this.mesh.visible = any;
    this.on = any;
  }

  clear() {
    for (const p of this.list) p.t = p.life;
    this.on = false;
    this.mesh.visible = false;
  }
}

// Flow: climb without a fall or a stop and it builds, step by step.
export const FLOW_AT = [0, 8, 20, 38, 62];
const FLOW_HOLD = 6;

const DUST = { storm: 0x8d9ab5, sunny: 0xf2e6c8, forest: 0xb9c98f, volcano: 0x9a6a52, city: 0x9fb4ff, waterfall: 0xe6fbff };

export class Juice {
  constructor(app, settings) {
    this.app = app;
    this.settings = settings;
    const scene = app.renderer.scene, puff = new THREE.IcosahedronGeometry(1, 1);
    this.dust = new Pool(scene, puff, new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, metalness: 0 }), 36);
    this.spark = new Pool(scene, new THREE.OctahedronGeometry(1, 0), new THREE.MeshBasicMaterial({ color: new THREE.Color(0xffc23a).multiplyScalar(1.9) }), 40);
    this.streak = new Pool(scene, new THREE.CylinderGeometry(1, 1, 1, 5), new THREE.MeshBasicMaterial({ color: new THREE.Color(0xffffff) }), 28);
    this.cam = { fov: 0, had: false, p: new THREE.Vector3(), q: new THREE.Quaternion() };
    this.reset(null);
  }

  reset(g) {
    this.g = g;
    this.dip = 0; this.dipV = 0; this.punch = 0; this.shake = 0; this.roll = 0; this.runK = 0; this.t = 0;
    this.flow = 0; this.flowT = 0; this.level = 0; this.best = 0; this.top = 0; this.stun = 0; this.coins = 0; this.step = 0; this.won = false;
    this.wasDash = false; this.nextM = 0;
    this.cam.had = false;
    for (const p of [this.dust, this.spark, this.streak]) p.clear();
    this.hud(true);
    if (!g) return;
    this.dust.mat.color.setHex(DUST[g.L.mapKey] ?? 0xdde2ea);
    this.top = g.me.y;
    this.nextM = Math.floor(Math.max(0, g.me.y) / 100) * 100 + 100;
    // Listens in on what the climber does. The climb handles it first, as always.
    const own = g.bodyEvent;
    g.bodyEvent = (e) => { own.call(g, e); this.event(e, g.me); };
  }

  // Everything the camera was given goes away again before the climb runs on.
  before() {
    const c = this.cam;
    if (!c.had) return;
    c.had = false;
    const cam = this.app.renderer.camera;
    cam.position.copy(c.p);
    cam.quaternion.copy(c.q);
    if (cam.fov !== c.fov) { cam.fov = c.fov; cam.updateProjectionMatrix(); }
  }

  ring(me, n, sp, size, up = 0.6) {
    if (this.thin()) n = Math.ceil(n / 2);
    const a0 = Math.random() * 6.3;
    for (let i = 0; i < n; i++) {
      const a = a0 + (i / n) * 6.283, k = 0.75 + Math.random() * 0.5;
      this.dust.add({ x: me.x + Math.cos(a) * 0.2, y: me.y - PR + 0.08, z: me.z + Math.sin(a) * 0.2, vx: Math.cos(a) * sp * k, vy: up * k, vz: Math.sin(a) * sp * k, s: size * k, life: 0.42 + Math.random() * 0.2, drag: 4.5 });
    }
  }

  thin() { return !!(this.app.sound && this.app.sound.thin); }

  event(e, me) {
    switch (e.k) {
      case 'jump': this.ring(me, 5, 1.9, 0.11); this.dipV += 0.5; break;
      case 'land': {
        const v = Math.min(1, e.v / 20);
        if (e.v > 3) this.ring(me, 5 + Math.round(v * 8), 2 + v * 3.6, 0.11 + v * 0.1);
        this.dipV -= 0.5 + v * 3.4;
        if (e.v > 17) this.shake = Math.max(this.shake, (e.v - 17) * 0.018);
        if (e.drop > 6) this.breakFlow();
        else if (me.y > this.top + 0.35) { this.top = me.y; this.gain(1.5); }
        break;
      }
      case 'walljump':
        for (let i = 0; i < 5; i++) this.dust.add({ x: me.x - me.kickNx * PR, y: me.y - 0.1 + rnd(0.2), z: me.z - me.kickNz * PR, vx: me.kickNx * 1.6 + rnd(1.2), vy: -0.6 + rnd(0.9), vz: me.kickNz * 1.6 + rnd(1.2), s: 0.12, life: 0.4, drag: 4 });
        this.punch += 2.4; this.roll += this.side(me.kickNx, me.kickNz) * 0.035; this.gain(1);
        break;
      case 'dash':
        this.punch += 9; this.gain(0.6);
        break;
      case 'pad': this.punch += 7; this.ring(me, 10, 3.4, 0.14, 1.4); this.dipV -= 2; break;
      case 'launch': case 'flung': this.punch += 9; this.ring(me, 8, 3, 0.13); this.gain(1); break;
      case 'grapple': this.punch += 5; this.gain(1); break;
      case 'grab':
        for (let i = 0; i < 4; i++) this.spark.add({ x: me.x, y: me.y + 0.35, z: me.z, vx: rnd(2.4), vy: 1 + Math.random() * 1.6, vz: rnd(2.4), g: 9, s: 0.035, life: 0.32, drag: 1 });
        break;
      case 'blocked': this.shake = Math.max(this.shake, 0.1); break;
    }
  }

  // Which side of the screen a direction in the world points to.
  side(x, z) {
    const y = this.g.cam.yaw;
    return x * Math.cos(y) - z * Math.sin(y);
  }

  gain(n) {
    this.flow = Math.min(90, this.flow + n);
    this.flowT = FLOW_HOLD;
    this.setLevel();
  }

  breakFlow() {
    if (this.level >= 2) this.app.sound.flowLost();
    this.flow = 0;
    this.setLevel();
  }

  setLevel() {
    let l = 0;
    while (l < FLOW_AT.length - 1 && this.flow >= FLOW_AT[l + 1]) l++;
    if (l > this.level) {
      this.app.sound.flowUp(l);
      if (l >= 2) { this.app.ui.haptic('tick'); this.punch += 3; }
      this.best = Math.max(this.best, l + 1);
      if (this.best > store.get('flowBest', 0)) store.set('flowBest', this.best);
    }
    if (l !== this.level) { this.level = l; this.popped = true; }
    if (l && this.g) this.streak.mat.color.setHex(this.g.colorOf ? this.g.colorOf(this.g.slot) : 0xffffff).multiplyScalar(1.7);
  }

  hud(off) {
    const el = this.el || (this.el = document.getElementById('hFlow'));
    if (!el) return;
    const show = !off && this.level > 0;
    if (el.hidden === show) el.hidden = !show;
    if (!show) return;
    const v = Math.round((this.flowT / FLOW_HOLD) * 40) / 40;
    if (this.barV !== v) { this.barV = v; el.style.setProperty('--v', v); }
    if (el.__l !== this.level) { el.__l = this.level; el.querySelector('b').textContent = 'x' + (this.level + 1); el.dataset.l = this.level; }
    if (this.popped) {
      this.popped = false;
      if (el.animate) el.animate([{ transform: 'translateX(-50%) scale(1.35)' }, { transform: 'translateX(-50%) scale(1)' }], { duration: 260, easing: 'cubic-bezier(.2,1.5,.4,1)' });
    }
  }

  // After the climb has drawn itself: what flies about, then the camera on top of where the climb put it.
  after(dt, paused) {
    const g = this.g, me = g.me, app = this.app, cam = app.renderer.camera;
    this.t += dt;
    const sp = Math.hypot(me.vx, me.vz), dash = me.dashT > 0;
    if (!paused && !g.flying) {
      // Hit by something.
      if (me.stun > this.stun + 0.05) { this.shake = Math.max(this.shake, 0.32); this.punch -= 4; this.breakFlow(); }
      this.stun = me.stun;
      const c = g.run ? g.run.coins : 0;
      if (c > this.coins && c - this.coins < 100) { this.coinBurst(me); this.gain(0.5); }
      this.coins = c;
      if (this.level > 0 || this.flow > 0) {
        this.flowT -= dt * (me.anchored ? 0.6 : 1);
        if (this.flowT <= 0) { this.flow = 0; this.setLevel(); }
      }
      // Back at a checkpoint: the climb up from there counts again.
      if (me.y < this.top - 8) { this.top = me.y; this.breakFlow(); }
      // Feet on the ground at speed kick up dust.
      if (me.grounded && sp > 4.5 && (this.step += dt * sp) > 2.1) {
        this.step = 0;
        this.dust.add({ x: me.x - me.vx * 0.03, y: me.y - PR + 0.05, z: me.z - me.vz * 0.03, vx: -me.vx * 0.12 + rnd(0.4), vy: 0.7, vz: -me.vz * 0.12 + rnd(0.4), s: 0.085, life: 0.38, drag: 3 });
      }
      if (dash && !this.thin()) this.trail(me, 2, 0.022);
      else if (this.level >= 2 && sp > 4 && !me.anchored && (this.trailT = (this.trailT || 0) + dt) > 0.075 - this.level * 0.012) { this.trailT = 0; this.trail(me, 1, 0.012 + this.level * 0.003); }
      if (me.grounded && !g.won && !g.tped && me.y - 2 >= this.nextM && this.nextM < 1000) {
        app.ui.height(this.nextM);
        app.sound.height();
        this.burst(me, 14);
        this.nextM = Math.floor((me.y - 2) / 100) * 100 + 100;
      }
      if (g.won && !this.won) { this.won = true; for (let i = 0; i < 3; i++) setTimeout(() => { if (this.g === g) this.burst(me, 14); }, i * 350); }
    }
    this.dust.update(dt); this.spark.update(dt); this.streak.update(dt);
    this.hud(g.won || app.screen !== 'game');

    // The camera. None of it while aiming (the crosshair has to hold still) or through the climber's own eyes.
    const amount = (this.settings.shake ?? 1) * (1 - (g.aimK || 0)) * (1 - (g.fpK || 0));
    this.dipV += (-this.dip * 190 - this.dipV * 17) * Math.min(dt, 0.03);
    this.dip += this.dipV * Math.min(dt, 0.03);
    this.punch = damp(this.punch, 0, 5.5, dt);
    this.shake = damp(this.shake, 0, 7, dt);
    this.runK = damp(this.runK, Math.min(1, sp / 6.2) * 2.2 + this.level * 0.9, 3, dt);
    this.roll = damp(this.roll, me.sliding ? -this.side(me.wallNx, me.wallNz) * 0.03 : 0, 6, dt);
    const c = this.cam;
    c.p.copy(cam.position); c.q.copy(cam.quaternion); c.fov = cam.fov; c.had = true;
    if (amount < 0.01) return;
    cam.matrix.compose(cam.position, cam.quaternion, _s.set(1, 1, 1));
    cam.matrix.extractBasis(_x, _d, _z);
    const s = this.shake * amount, T = this.t * 31;
    cam.position.y += this.dip * 0.5 * amount;
    if (s > 0.002) cam.position.addScaledVector(_x, Math.sin(T * 1.3) * s).addScaledVector(_d, Math.sin(T * 1.7 + 2) * s);
    if (Math.abs(this.roll) > 1e-4) cam.quaternion.multiply(_q.setFromAxisAngle(_z.set(0, 0, 1), this.roll * amount));
    const f = Math.min(98, c.fov + (this.punch + this.runK) * amount);
    if (Math.abs(f - cam.fov) > 0.02) { cam.fov = f; cam.updateProjectionMatrix(); }
  }

  trail(me, n, s) {
    for (let i = 0; i < n; i++) this.streak.add({ x: me.x + rnd(0.3), y: me.y + 0.35 + rnd(0.6), z: me.z + rnd(0.3), vx: me.vx * 0.25, vy: me.vy * 0.25, vz: me.vz * 0.25, s, long: 0.22, life: 0.26, drag: 1 });
  }

  coinBurst(me) {
    for (let i = 0; i < 5; i++) this.spark.add({ x: me.x + rnd(0.3), y: me.y + 0.5, z: me.z + rnd(0.3), vx: rnd(2.6), vy: 1.6 + Math.random() * 2.2, vz: rnd(2.6), g: 8, s: 0.045, life: 0.45, drag: 1.5 });
  }

  burst(me, n) {
    for (let i = 0; i < n; i++) { const a = (i / n) * 6.283; this.spark.add({ x: me.x, y: me.y + 0.4, z: me.z, vx: Math.cos(a) * 3.4, vy: 3.2 + Math.random() * 2, vz: Math.sin(a) * 3.4, g: 7, s: 0.075, life: 0.85, drag: 1.2 }); }
  }
}
