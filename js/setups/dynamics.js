// Press and lift: the car's body on its four suspensions, with the wheels welded to the ground.
//
// The body is rigid and moves in heave, pitch and roll. Its mass is the sprung mass (the car's
// mass less the four hubs); its pitch and roll inertia are the game's (car Inertia: x pitch, z
// roll, in the suspension's own axes). Each corner pushes on the body with what the setup gives
// it, all through the geometry's motion ratios at that travel:
//   spring (rate, adjuster ring), bump and droop stops (the rubber), the damper (the setup's slow
//   and fast bump and rebound, the game's knee speeds), and the anti-roll bar of its axle.
// Not modelled: tyres (the wheels are welded), the body's own flex, aerodynamics.
//
// The geometry is tabulated once per axle, per millimetre of travel, so a step is table lookups.

import { Corner } from './kinematics.js';
import { rubberForce } from './derived.js';

const G = 9.81;
const T0 = -0.12, STEP = 0.001, N = 241;

/** A function of x from a table: linear between the points, the end slope beyond them. */
function table(x0, dx, ys) {
  const n = ys.length;
  return x => {
    const f = (x - x0) / dx;
    if (f <= 0) return ys[0] + (ys[1] - ys[0]) * f;
    if (f >= n - 1) return ys[n - 1] + (ys[n - 1] - ys[n - 2]) * (f - (n - 1));
    const i = Math.floor(f), w = f - i;
    return ys[i] * (1 - w) + ys[i + 1] * w;
  };
}

/** A rubber stop's force against compression, as a table; beyond 95% of its length it turns hard. */
function rubberTable(stop) {
  if (!stop) return () => 0;
  const max = stop.Length * 0.95, n = 240;
  const ys = Array.from({ length: n + 1 }, (_, i) => rubberForce(stop, (i / n) * max));
  const f = table(0, max / n, ys);
  return c => (c <= 0 ? 0 : f(c));
}

/** The piecewise-linear damper of the game: slow below the knee speed, fast above it. */
export function damperForce(v, d) {
  if (v >= 0) return v <= d.kneeBump ? d.slowBump * v : d.slowBump * d.kneeBump + d.fastBump * (v - d.kneeBump);
  const s = -v;
  return -(s <= d.kneeRebound ? d.slowRebound * s : d.slowRebound * d.kneeRebound + d.fastRebound * (s - d.kneeRebound));
}

/** One axle: wheel force against travel (bump +) and travel speed, for this setup. */
export class AxleSim {
  /** axle: derived.Axle; v: { ring, k, toe, slowBump, slowRebound, fastBump, fastRebound, arb } */
  constructor(axle, v, staticTravel) {
    this.axle = axle;
    this.rod = axle.hasToe ? axle.rodSign * (v.toe || 0) : 0;
    this.ring = v.ring; this.k = v.k; this.arb = v.arb || 0;
    const hub = axle.hub.Damper || {};
    this.damper = {
      slowBump: v.slowBump, slowRebound: v.slowRebound, fastBump: v.fastBump, fastRebound: v.fastRebound,
      kneeBump: hub.FastThresholdBump || 0.1, kneeRebound: hub.FastThresholdRebound || 0.1,
    };
    // geometry against travel: each line's length, and its motion ratio (length lost per metre)
    const corner = new Corner(axle.susp);
    const lines = { spring: axle.spring, damper: axle.damper, up: axle.stops.up?.line, down: axle.stops.down?.line };
    const L = Object.fromEntries(Object.keys(lines).map(k => [k, []]));
    for (let i = 0; i < N; i++) {
      const st = corner.solve(T0 + i * STEP, this.rod);
      for (const k in lines) if (lines[k]) L[k].push(axle.lineLength(st, lines[k]));
    }
    const ratio = ys => ys.map((_, i) => -(ys[Math.min(i + 1, N - 1)] - ys[Math.max(i - 1, 0)]) / (STEP * (Math.min(i + 1, N - 1) - Math.max(i - 1, 0))));
    this.len = {}; this.mr = {};
    for (const k in lines) if (lines[k]) { this.len[k] = table(T0, STEP, L[k]); this.mr[k] = table(T0, STEP, ratio(L[k])); }
    this.stopUp = rubberTable(axle.stops.up);
    this.stopDown = rubberTable(axle.stops.down);
    this.staticTravel = staticTravel;
  }

  /** What the rubber stops carry at travel t, at the wheel (N, both positive): { bump, droop }. */
  stopForces(t) {
    const a = this.axle;
    return {
      bump: this.len.up ? this.stopUp(a.stops.up.length0 - a.stops.up.gap - this.len.up(t)) * this.mr.up(t) : 0,
      droop: this.len.down ? this.stopDown(this.len.down(t) - (a.stops.down.length0 + a.stops.down.gap)) * this.mr.down(t) : 0,
    };
  }

  /** Force at the wheel pushing the body up (N), at travel t (bump +) moving at speed v (bump +). */
  force(t, v, dampers = true) {
    const a = this.axle;
    const spring = Math.max(0, this.k * (a.freeLength + this.ring - this.len.spring(t)));
    let F = spring * this.mr.spring(t);
    if (this.len.up) F += this.stopUp(a.stops.up.length0 - a.stops.up.gap - this.len.up(t)) * this.mr.up(t);
    if (this.len.down) F -= this.stopDown(this.len.down(t) - (a.stops.down.length0 + a.stops.down.gap)) * this.mr.down(t);
    if (!dampers) return F;
    const mrD = this.mr.damper(t);
    return F + damperForce(v * mrD, this.damper) * mrD;
  }
}

export class BodySim {
  /**
   * car: gameData.loadCar; axles: { front: AxleSim, rear: AxleSim }; pos: { zf, zr } (axle z, CG
   * at the origin); opts: { welded, tyres: { front: { stiffness, damping }, rear } }.
   * Starts at rest, where the static travels balance the weight.
   *
   * Each wheel is its hub's mass on its tyre: a spring (the game's vertical stiffness at the
   * setup's pressure) with the tyre's own damping, so the tyres squash under load. Welded: the
   * tyre also pulls, so the wheels never leave the ground. Not welded: it only pushes, so the car
   * can be lifted off the ground and dropped.
   */
  constructor(car, axles, pos, opts = {}) {
    this.axles = axles;
    this.welded = opts.welded !== false;
    this.mass = 2 * (axles.front.axle.sprungMass + axles.rear.axle.sprungMass);
    this.Ip = car.inertia?.[0] || 900;
    this.Ir = car.inertia?.[2] || 250;
    this.corners = [];
    for (const [w, z] of [['front', pos.zf], ['rear', pos.zr]]) {
      const ax = axles[w];
      const tyre = opts.tyres?.[w] ?? { stiffness: 2e5, damping: 450 };
      const m = ax.axle.hub.Mass || 30;
      for (const side of [1, -1]) {
        this.corners.push({ w, side, x: side * car.track[w] / 2, z, ax, m, tyre,
          // tyre squash at rest: it carries the corner's sprung load and the wheel's own weight
          squash0: (ax.axle.load + m * G) / tyre.stiffness, u: 0, v: 0 });
      }
    }
    this.s = { y: 0, p: 0, r: 0, vy: 0, vp: 0, vr: 0 };
    this.push = null; // { x, z, target } : the grabbed point is pulled towards `target` (body up +)
    this.weight = this.mass * G;
    this.dampers = true; // false: the suspension dampers left out (the tyres keep their own damping)
    // the floor: the bottom corners of the game's collision boxes, { x, z, h0 } with h0 their height
    // over the ground with the body at this frame's origin; they push back once they reach it
    this.floor = opts.floor ?? [];
    this.floorK = 2e6; this.floorC = 3e4;
    this.floorForce = 0;
    this.grabK = (this.mass + this.corners.reduce((a, c) => a + c.m, 0)) * G / 0.08; // full weight at 8 cm
    this.grabC = 2 * Math.sqrt(this.grabK * this.mass / 3);
    this.grabMax = 3 * (this.mass + this.corners.reduce((a, c) => a + c.m, 0)) * G;
    this.arbForce = { front: 0, rear: 0 };
    // the tables are a millimetre apart: let the car find its own rest on them, and measure from there
    for (let i = 0; i < 15; i++) this.advance(0.2);
    for (const c of this.corners) { c.rest = this.travel(c); c.restU = c.u; }
    const s = this.s; s.vy = s.vp = s.vr = 0;
    this.restPose = { y: s.y, p: s.p, r: s.r };
    for (const c of this.corners) c.v = 0;
  }

  bodyAt(x, z) { return this.s.y + this.s.p * z + this.s.r * x; }
  bodySpeedAt(x, z) { return this.s.vy + this.s.vp * z + this.s.vr * x; }
  travel(c) { return c.ax.staticTravel - (this.bodyAt(c.x, c.z) - c.u); }
  speed(c) { return -(this.bodySpeedAt(c.x, c.z) - c.v); }
  /** Tyre force on the wheel (N, up). Not welded: zero once the wheel is off the ground. */
  tyreForce(c) {
    const f = c.tyre.stiffness * (c.squash0 - c.u) - c.tyre.damping * c.v;
    return this.welded ? f : (c.squash0 - c.u <= 0 ? 0 : Math.max(0, f));
  }

  forces() {
    const F = this.corners.map(c => c.ax.force(this.travel(c), this.speed(c), this.dampers));
    // anti-roll bars: the more compressed side gets pushed up, the other pulled down
    for (const w of ['front', 'rear']) {
      const [i, j] = this.corners.map((c, k) => (c.w === w ? k : -1)).filter(k => k >= 0);
      const d = this.travel(this.corners[i]) - this.travel(this.corners[j]);
      const f = this.axles[w].arb * d;
      F[i] += f; F[j] -= f;
      this.arbForce[w] = f;
    }
    return F;
  }

  /** The hand's force on the body (N, up), from the grabbed point's distance to the target. */
  grabForce() {
    const p = this.push;
    if (!p) return 0;
    const f = this.grabK * (p.target - this.bodyAt(p.x, p.z)) - this.grabC * this.bodySpeedAt(p.x, p.z);
    return Math.max(-this.grabMax, Math.min(this.grabMax, f));
  }

  step(dt) {
    const F = this.forces();
    const p = this.push;
    let fy = -this.weight, mp = 0, mr = 0;
    this.corners.forEach((c, i) => { fy += F[i]; mp += F[i] * c.z; mr += F[i] * c.x; });
    if (p) { const f = this.grabForce(); fy += f; mp += f * p.z; mr += f * p.x; }
    this.floorForce = 0;
    for (const q of this.floor) {
      const h = q.h0 + this.bodyAt(q.x, q.z);
      if (h >= 0) continue;
      const f = Math.max(0, -this.floorK * h - this.floorC * this.bodySpeedAt(q.x, q.z));
      fy += f; mp += f * q.z; mr += f * q.x;
      this.floorForce += f;
    }
    this.corners.forEach((c, i) => {
      c.v += ((this.tyreForce(c) - F[i]) / c.m - G) * dt;
      c.u += c.v * dt;
    });
    const s = this.s;
    s.vy += (fy / this.mass) * dt; s.vp += (mp / this.Ip) * dt; s.vr += (mr / this.Ir) * dt;
    s.y += s.vy * dt; s.p += s.vp * dt; s.r += s.vr * dt;
  }

  /** Run `seconds` of time in 0.25 ms steps (stable on the tyres and deep into the rubber). */
  advance(seconds) {
    const n = Math.min(800, Math.ceil(seconds / 0.00025));
    const dt = seconds / n;
    for (let i = 0; i < n; i++) this.step(dt);
  }

  /** Grab the body at (x, z): from now on that point is pulled towards its height + `lift`. */
  grab(x, z) { this.push = { x, z, target: this.bodyAt(x, z), base: this.bodyAt(x, z) }; }
  pull(lift) { if (this.push) this.push.target = this.push.base + lift; }
  /**
   * Slide the hand to (x, z), keeping how far it has pressed or lifted: the target moves by the
   * difference of the body's rest height between the two points, so nothing jumps.
   */
  moveGrab(x, z) {
    const p = this.push;
    if (!p) return;
    const r = this.restPose;
    const d = (r.p * z + r.r * x) - (r.p * p.z + r.r * p.x);
    p.base += d; p.target += d; p.x = x; p.z = z;
  }
  release() { this.push = null; }

  atRest() {
    const s = this.s;
    return !this.push && Math.abs(s.vy) < 2e-4 && Math.abs(s.vp) < 2e-4 && Math.abs(s.vr) < 2e-4
      // still is not enough: a car held still and let go is still, but not where it rests
      && this.corners.every(c => Math.abs(c.v) < 2e-4
        && Math.abs(this.travel(c) - c.rest) < 5e-5 && Math.abs(c.u - c.restU) < 5e-5);
  }

  /**
   * Per corner: travel and its change from rest (compression +), the wheel's lift, the force the
   * suspension holds, the tyre's load and squash, whether it is off the ground.
   */
  snapshot() {
    const F = this.forces();
    return this.corners.map((c, i) => ({ w: c.w, side: c.side, travel: this.travel(c),
      fromRest: this.travel(c) - c.rest, force: F[i], wheel: c.u, wheelFromRest: c.u - c.restU,
      stops: c.ax.stopForces(this.travel(c)),
      tyre: this.tyreForce(c), squash: Math.max(0, c.squash0 - c.u),
      airborne: !this.welded && c.u >= c.squash0 }));
  }
}
