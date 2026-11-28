// A rotatable wireframe of the car's running gear, drawn on a canvas. No library: every part
// is a set of 3D line segments projected by a perspective camera that orbits the car.
//
// World: metres, ground at y = 0, x to the car's right, y up, z forward; origin under the
// centre of gravity. Each corner is built from its solved kinematic state (kinematics.js) in
// the suspension's own frame (x inboard), mirrored for the left side.

import { Corner } from './kinematics.js';

const TAU = Math.PI * 2;
const VIEWS = {
  three: { yaw: -0.75, pitch: 0.32 },
  front: { yaw: Math.PI, pitch: 0.06 }, // yaw 0 looks at the car from behind
  side: { yaw: -Math.PI / 2, pitch: 0.04 },
  top: { yaw: Math.PI, pitch: Math.PI / 2 - 0.001 }, // front of the car at the top
  rear: { yaw: 0, pitch: 0.06 },
};

function rotY(a) { const c = Math.cos(a), s = Math.sin(a); return p => [c * p[0] + s * p[2], p[1], -s * p[0] + c * p[2]]; }
function rotZ(a) { const c = Math.cos(a), s = Math.sin(a); return p => [c * p[0] - s * p[1], s * p[0] + c * p[1], p[2]]; }

export class View3D {
  constructor(canvas, { onChange } = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.cam = { ...VIEWS.three, dist: 4.3 };
    this.scene = null;
    this.exaggerate = 1;
    this.onChange = onChange;
    this.pointers = new Map();
    canvas.addEventListener('pointerdown', e => this.down(e));
    canvas.addEventListener('pointermove', e => this.move(e));
    for (const t of ['pointerup', 'pointercancel', 'pointerleave']) canvas.addEventListener(t, e => this.up(e));
    canvas.addEventListener('wheel', e => { e.preventDefault(); this.zoom(Math.exp(e.deltaY * 0.0012)); }, { passive: false });
    canvas.addEventListener('dblclick', () => this.setView('three'));
    new ResizeObserver(() => this.draw()).observe(canvas);
  }

  setView(name) { Object.assign(this.cam, VIEWS[name]); this.cam.dist = name === 'top' ? 5.4 : 4.3; this.draw(); }
  zoom(f) { this.cam.dist = Math.max(1.4, Math.min(14, this.cam.dist * f)); this.draw(); }

  down(e) { this.canvas.setPointerCapture(e.pointerId); this.pointers.set(e.pointerId, [e.clientX, e.clientY]); }
  up(e) { this.pointers.delete(e.pointerId); }
  move(e) {
    const prev = this.pointers.get(e.pointerId);
    if (!prev) return;
    const cur = [e.clientX, e.clientY];
    if (this.pointers.size === 2) {
      const [a, b] = [...this.pointers.values()];
      const other = a === prev ? b : a;
      const d0 = Math.hypot(prev[0] - other[0], prev[1] - other[1]);
      const d1 = Math.hypot(cur[0] - other[0], cur[1] - other[1]);
      if (d0 > 0 && d1 > 0) this.zoom(d0 / d1);
    } else {
      this.cam.yaw -= (cur[0] - prev[0]) * 0.008;
      this.cam.pitch = Math.max(-0.2, Math.min(Math.PI / 2 - 0.001, this.cam.pitch + (cur[1] - prev[1]) * 0.008));
      this.draw();
    }
    this.pointers.set(e.pointerId, cur);
  }

  /** scene: { car, axles: { front: {axle, m, tyre, disc, camberSet}, rear: {...} } } */
  set(scene) {
    this.scene = scene;
    if (scene) { const L = layout(scene); this.target = [0, 0.3, (L.zf + L.zr) / 2]; }
    this.draw();
  }

  project(p, W, H) {
    const { yaw, pitch, dist } = this.cam;
    const c = this.target || [0, 0.3, 0];
    const t = [p[0] - c[0], p[1] - c[1], p[2] - c[2]];
    const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
    // camera looks at the origin from yaw (around y) and pitch (above the ground)
    const x1 = cy * t[0] - sy * t[2];
    const z1 = sy * t[0] + cy * t[2];
    const y2 = cp * t[1] - sp * z1;
    const z2 = sp * t[1] + cp * z1;
    const depth = dist - z2;
    if (depth < 0.05) return null;
    const f = Math.min(W, H * 1.6) * 1.15 / depth;
    return [W / 2 + x1 * f, H * 0.52 - y2 * f, depth];
  }

  draw() {
    const c = this.canvas, ctx = this.ctx;
    const dpr = window.devicePixelRatio || 1;
    const W = c.clientWidth, H = c.clientHeight;
    if (!W || !H) return;
    if (c.width !== Math.round(W * dpr) || c.height !== Math.round(H * dpr)) {
      c.width = Math.round(W * dpr); c.height = Math.round(H * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    const css = getComputedStyle(c);
    const col = name => css.getPropertyValue(name).trim();
    const colours = { grid: col('--line'), chassis: col('--muted'), link: col('--data'), stop: col('--fg-strong'),
      tyre: col('--fg'), disc: col('--warn'), spring: col('--accent'), text: col('--muted-text'),
      mark: col('--accent-text') };
    if (!this.scene) return;
    const segs = buildScene(this.scene, this.exaggerate);
    const lines = [];
    for (const s of segs) {
      const a = this.project(s.a, W, H), b = this.project(s.b, W, H);
      if (a && b) lines.push({ a, b, colour: colours[s.kind], width: s.width ?? 1, depth: (a[2] + b[2]) / 2, dash: s.dash });
    }
    lines.sort((x, y) => y.depth - x.depth);
    ctx.lineCap = 'round';
    for (const l of lines) {
      ctx.strokeStyle = l.colour;
      ctx.lineWidth = l.width;
      ctx.setLineDash(l.dash || []);
      ctx.beginPath();
      ctx.moveTo(l.a[0], l.a[1]);
      ctx.lineTo(l.b[0], l.b[1]);
      ctx.stroke();
    }
    ctx.setLineDash([]);
    ctx.font = '11px "SF Mono",Menlo,Consolas,monospace';
    ctx.fillStyle = colours.mark;
    for (const lab of labels(this.scene)) {
      const p = this.project(lab.at, W, H);
      if (p) ctx.fillText(lab.text, p[0] + 6, p[1] - 4);
    }
  }
}

const circle = (centre, u, v, r, n = 28) => {
  const pts = [];
  for (let i = 0; i <= n; i++) {
    const a = (i / n) * TAU;
    pts.push([centre[0] + r * (Math.cos(a) * u[0] + Math.sin(a) * v[0]),
      centre[1] + r * (Math.cos(a) * u[1] + Math.sin(a) * v[1]),
      centre[2] + r * (Math.cos(a) * u[2] + Math.sin(a) * v[2])]);
  }
  return pts;
};
const polyline = (pts, kind, width) => pts.slice(1).map((b, i) => ({ a: pts[i], b, kind, width }));

/** World layout: axle z positions and the body height at each axle. */
export function layout(scene) {
  const { car, axles } = scene;
  const wb = car.wheelbase;
  const zf = wb * (1 - car.frontWeight), zr = -wb * car.frontWeight;
  const yf = axles.front.tyre.radius - axles.front.m.travel;
  const yr = axles.rear.tyre.radius - axles.rear.m.travel;
  // the body is rigid: its frame height varies linearly from the rear axle to the front
  const bodyY = z => yr + (yf - yr) * (z - zr) / (zf - zr);
  return { zf, zr, bodyY };
}

export function buildScene(scene, k = 1) {
  const { car, axles } = scene;
  const L = layout(scene);
  const segs = [];
  const carPoints = { front: [], rear: [] };
  for (const which of ['front', 'rear']) {
    const ax = axles[which];
    const z0 = which === 'front' ? L.zf : L.zr;
    const half = car.track[which] / 2;
    const st = ax.m.state;
    for (const side of [1, -1]) {
      // suspension frame -> world. Body-fixed points ride on the body's frame height.
      const W = p => {
        const z = z0 + p[2];
        return [side * (half - p[0]), L.bodyY(z) + p[1], z];
      };
      const at = (body, p) => W(Corner.at(st, body, p));
      const susp = ax.axle.susp;
      // links
      for (const j of susp.Joints) {
        const a = at(j.Body_1 || 'car', j.Attachment_Inside);
        const b = at(j.Body_2 || 'hub', j.Attachment_Outside);
        if (j.Type === 1) segs.push({ a, b, kind: 'link', width: j.IsSteeringRod ? 1.4 : 1.8 });
        if (j.Type === 2) {
          const out = at(j.Body_2, j.Attachment_Outside);
          const inn = at(j.Body_2, j.Attachment_Inside);
          segs.push({ a: inn, b: out, kind: 'chassis', width: 1 });
          const ball = susp.Joints.find(x => x.Body_1 === j.Body_2 && x.Type === 5);
          if (ball) {
            const p = at(j.Body_2, ball.Attachment_Inside);
            segs.push({ a: inn, b: p, kind: 'link', width: 1.8 }, { a: out, b: p, kind: 'link', width: 1.8 });
          }
        }
        if (j.Type === 4) segs.push({ a: at(j.Body_1, j.Attachment_Inside), b: at('hub', j.Attachment_Outside), kind: 'link', width: 2.2 });
        if (j.Body_1 === '' || j.Body_1 === undefined) carPoints[which].push(W(j.Attachment_Inside));
      }
      // bump stop: the rubber block on the damper and the cap it closes on
      const stop = ax.axle.stops?.up;
      if (stop) segs.push(...bumpStop(at(stop.line.carBody, stop.line.carPoint), at(stop.line.hubBody, stop.line.hubPoint), stop, ax.m.bump));
      // spring: a helix between its two points
      const s1 = at(ax.axle.spring.carBody, ax.axle.spring.carPoint);
      const s2 = at(ax.axle.spring.hubBody, ax.axle.spring.hubPoint);
      segs.push(...helix(s1, s2, 0.034, 7));
      // the upright: hub attachment points to the wheel centre
      const centre = at('hub', [0, 0, 0]);
      for (const j of susp.Joints) {
        if ((j.Body_2 || 'hub') === 'hub' && j.Type !== 2) segs.push({ a: centre, b: at('hub', j.Attachment_Outside), kind: 'chassis', width: 1.2 });
      }
      // wheel frame: spin axis and the wheel plane, from toe and camber (exaggerated by k)
      const toeOut = (ax.m.toeOut + ax.toeStatic) * Math.PI / 180 * k;
      const camber = ax.m.camber * Math.PI / 180 * k;
      // in the suspension frame: axis points inboard (+x); toe-out turns the front outboard
      let axis = [1, 0, 0], fwd = [0, 0, 1], up = [0, 1, 0];
      // toe-out turns the front of the wheel outboard: towards -x in this frame
      const rz = rotZ(camber), ry = rotY(-toeOut);
      axis = ry(rz(axis)); up = ry(rz(up)); fwd = ry(fwd);
      const mirror = p => [side * -p[0], p[1], p[2]];
      const A = mirror(axis), F = mirror(fwd), U = mirror(up);
      const { width, radius, rimDiameter } = ax.tyre;
      const off = (c, d) => [c[0] + A[0] * d, c[1] + A[1] * d, c[2] + A[2] * d];
      const outer = circle(off(centre, -width / 2), F, U, radius);
      const inner = circle(off(centre, width / 2), F, U, radius);
      segs.push(...polyline(outer, 'tyre', 1.4), ...polyline(inner, 'tyre', 1.4));
      for (let i = 0; i < 28; i += 2) segs.push({ a: outer[i], b: inner[i], kind: 'tyre', width: 0.6 });
      if (rimDiameter) segs.push(...polyline(circle(off(centre, -width / 2), F, U, rimDiameter / 2, 24), 'chassis', 1));
      if (ax.disc) {
        const dz = Math.min(width / 2, 0.07);
        for (const d of [dz, dz + ax.disc.thickness]) segs.push(...polyline(circle(off(centre, d), F, U, ax.disc.diameter / 2, 24), 'disc', 1.6));
      }
      // ride-height marker: ground to the body datum under the wheel centre
      const datum = [side * (half - 0.25), L.bodyY(z0) + car.baseY[which], z0];
      segs.push({ a: [datum[0], 0, z0], b: datum, kind: 'mark', width: 1, dash: [3, 3] });
    }
  }
  // chassis: join the car-side points across the car and along each side
  for (const which of ['front', 'rear']) {
    const pts = carPoints[which];
    const n = pts.length / 2;
    for (let i = 0; i < n; i++) segs.push({ a: pts[i], b: pts[i + n], kind: 'chassis', width: 0.8 });
  }
  const lowest = which => carPoints[which].reduce((m, p) => (p[1] < m[1] ? p : m), carPoints[which][0]);
  for (const side of [1, -1]) {
    const f = carPoints.front.filter(p => Math.sign(p[0]) === side).sort((a, b) => a[1] - b[1])[0] ?? lowest('front');
    const r = carPoints.rear.filter(p => Math.sign(p[0]) === side).sort((a, b) => a[1] - b[1])[0] ?? lowest('rear');
    segs.push({ a: f, b: r, kind: 'chassis', width: 0.8 });
  }
  // ground grid
  for (let x = -1.5; x <= 1.5001; x += 0.5) segs.push({ a: [x, 0, -2.4], b: [x, 0, 2.4], kind: 'grid', width: 0.6 });
  for (let z = -2.4; z <= 2.4001; z += 0.4) segs.push({ a: [-1.5, 0, z], b: [1.5, 0, z], kind: 'grid', width: 0.6 });
  return segs;
}

/** Two unit vectors at right angles to n (a unit vector). */
function across(n) {
  const t = Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  let u = [n[1] * t[2] - n[2] * t[1], n[2] * t[0] - n[0] * t[2], n[0] * t[1] - n[1] * t[0]];
  const ul = Math.hypot(...u); u = u.map(x => x / ul);
  const v = [n[1] * u[2] - n[2] * u[1], n[2] * u[0] - n[0] * u[2], n[0] * u[1] - n[1] * u[0]];
  return [u, v];
}

/**
 * A bump stop on the damper line from car end C to hub end H: the rubber block hangs from the
 * car end (a frustum, base and tip at their real areas) and the cap it closes on is fixed to the
 * hub end, placed so they meet when the damper has shortened by the gap. Pressed in, the block
 * is drawn shortened by its compression and in the warning colour.
 */
function bumpStop(C, H, stop, m) {
  const d = [C[0] - H[0], C[1] - H[1], C[2] - H[2]];
  const Ld = Math.hypot(...d);
  const n = d.map(x => x / Ld); // hub end -> car end
  const [u, v] = across(n);
  const Lc = stop.length0 - stop.gap; // damper length at first touch
  const Lr = stop.Length;
  const hang = Math.max(0.005, Math.min(0.035, Lc - Lr - 0.02)); // base below the car end
  const capAt = Lc - hang - Lr; // from the hub end
  const pressed = m?.compression > 0;
  const rubber = Math.max(0.002, Lr - (m?.compression ?? 0));
  const at = dist => [0, 1, 2].map(k => H[k] + n[k] * dist); // a point on the line, from the hub end
  const rBase = Math.sqrt(stop.BaseArea / Math.PI);
  const rTip = Math.sqrt(stop.BaseArea * (1 - (stop.AreaReduction || 0)) / Math.PI);
  const base = at(Ld - hang), tip = at(Ld - hang - rubber), cap = at(capAt);
  const kind = pressed ? 'disc' : 'stop';
  const segs = [];
  const ring = (c, r, k, w) => segs.push(...polyline(circle(c, u, v, r, 16), k, w));
  ring(base, rBase, kind, 1.3);
  ring(tip, rTip, kind, 1.3);
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * TAU, cu = Math.cos(a), sv = Math.sin(a);
    segs.push({ a: [0, 1, 2].map(k => base[k] + rBase * (cu * u[k] + sv * v[k])),
      b: [0, 1, 2].map(k => tip[k] + rTip * (cu * u[k] + sv * v[k])), kind, width: 1 });
  }
  ring(cap, rBase * 1.3, 'chassis', 1.4);
  segs.push({ a: H, b: cap, kind: 'chassis', width: 2.4 }); // the damper body up to its cap
  return segs;
}

function helix(a, b, r, turns) {
  const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const L = Math.hypot(...d);
  const n = d.map(v => v / L);
  const t = Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  let u = [n[1] * t[2] - n[2] * t[1], n[2] * t[0] - n[0] * t[2], n[0] * t[1] - n[1] * t[0]];
  const ul = Math.hypot(...u); u = u.map(v => v / ul);
  const v = [n[1] * u[2] - n[2] * u[1], n[2] * u[0] - n[0] * u[2], n[0] * u[1] - n[1] * u[0]];
  const pts = [];
  const steps = turns * 14;
  for (let i = 0; i <= steps; i++) {
    const s = 0.1 + 0.8 * i / steps, a2 = (i / 14) * TAU;
    pts.push([0, 1, 2].map(k => a[k] + d[k] * s + r * (Math.cos(a2) * u[k] + Math.sin(a2) * v[k])));
  }
  return [{ a, b: pts[0], kind: 'spring', width: 1.2 }, ...polyline(pts, 'spring', 1.2),
    { a: pts[pts.length - 1], b, kind: 'spring', width: 1.2 }];
}

function labels(scene) {
  const L = layout(scene);
  const out = [];
  for (const which of ['front', 'rear']) {
    const z0 = which === 'front' ? L.zf : L.zr;
    const half = scene.car.track[which] / 2;
    const y = L.bodyY(z0) + scene.car.baseY[which];
    out.push({ at: [half - 0.25, y / 2, z0], text: `${Math.round(scene.axles[which].m.rideHeight * 1000)} mm` });
  }
  return out;
}
