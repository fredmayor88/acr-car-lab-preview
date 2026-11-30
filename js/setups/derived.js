// The measurements a setup turns into, worked out from the game's own geometry and data.
//
// What is exact and what is a model:
// - Toe and camber come from the kinematics (kinematics.js): the steering rod is the Toe
//   setting's length change, the rest of the geometry is the game's.
// - The toe is the game's (acr.exe, CustomSuspension::setSteerLengthOffset; FINDINGS.md): the
//   steering rod's length is its design length + Toe x s, s = -sign(z of the rod's outer end on the
//   hub). On the Stratos that makes a positive Toe toe-in at both axles (confirmed in game and in
//   the running game's memory, ACR 0.7).
// - The spring is the game's (acr.exe, CustomSuspension::step; research/game-files/FINDINGS.md):
//   compression = its length at the design position (the hardpoints as stored) + RodLength +
//   the adjuster ring - its length now. So the free length is the design length + RodLength, and
//   the ring is a spring seat: it moves neither the damper nor the stops.
// - Ride height is the game's too: the height above the ground of its ride-height pickup point
//   (from the car's Blueprint, in setups-data `body`), at each axle. The game puts the hubs at
//   y = BaseY in the body's frame, so the point sits (pickup y - BaseY) from the wheel centre.
// - Bump stops are the game's: each suspension names a rubber stop (DA_Bumpstop_NN: length, base
//   area, taper, Mooney-Rivlin constants C1 and C2) and a gap. With the type the Stratos uses,
//   OnDamper, the stop sits on the damper and touches once the damper has shortened by the gap
//   from its design length; the droop stop likewise once it has lengthened by its gap. The stop's
//   force is the textbook Mooney-Rivlin compression of that tapered block (constants in MPa),
//   worked slice by slice: the game's constants and shape, the standard law their names imply.

import { Corner, len, sub } from './kinematics.js';

const G = 9.81;
const MPA = 1e6;

/** Nominal compressive stress (Pa) of Mooney-Rivlin rubber at stretch lam (< 1). */
const stress = (c1, c2, lam) => 2 * (c1 + c2 / lam) * (1 / (lam * lam) - lam);

/**
 * Force (N) of a rubber bump stop compressed by `delta` metres. The block tapers linearly from
 * its base area to (1 - AreaReduction) of it at the tip; its slices carry the same force, each
 * at its own stretch. Unbounded as the block nears zero length.
 */
export function rubberForce(stop, delta) {
  if (!stop || delta <= 0) return 0;
  const L = stop.Length, A0 = stop.BaseArea, red = stop.AreaReduction || 0;
  const c1 = (stop.C1Coeff || 0) * MPA, c2 = (stop.C2Coeff || 0) * MPA;
  if (!L || !A0 || !(c1 + c2)) return 0;
  const N = 24;
  const areas = Array.from({ length: N }, (_, i) => A0 * (1 - red * (i + 0.5) / N));
  // the stretch of a slice of area A under force F: stress(lam) = F / A, stress falls as lam rises
  const stretch = (F, A) => {
    let lo = 1e-4, hi = 1;
    for (let i = 0; i < 50; i++) { const m = (lo + hi) / 2; if (stress(c1, c2, m) > F / A) lo = m; else hi = m; }
    return (lo + hi) / 2;
  };
  const compression = F => L - areas.reduce((s, A) => s + stretch(F, A) * L / N, 0);
  if (delta >= L * 0.999) return Infinity;
  let lo = 0, hi = 1e3;
  while (compression(hi) < delta && hi < 1e9) hi *= 4;
  for (let i = 0; i < 50; i++) { const m = (lo + hi) / 2; if (compression(m) < delta) lo = m; else hi = m; }
  return (lo + hi) / 2;
}

export class Axle {
  /** car: from gameData.loadCar; which: 'front' | 'rear' */
  constructor(car, which) {
    this.which = which;
    const susp = car.suspension[which];
    this.susp = susp;
    this.corner = new Corner(susp);
    this.hub = car.hub[which];
    this.baseY = car.baseY[which];
    // the ride-height point relative to the wheel centre at the design position (m, up +)
    this.rideRef = car.rideRef[which];
    this.track = car.track[which];
    this.spring = {
      carBody: susp.SpringCarAttachmentBody || 'car', carPoint: susp.SpringCarAttachment,
      hubBody: susp.SpringHubAttachmentBody || 'hub', hubPoint: susp.SpringHubAttachment,
    };
    this.damper = {
      carBody: susp.DamperCarAttachmentBody || 'car', carPoint: susp.DamperCarAttachment,
      hubBody: susp.DamperHubAttachmentBody || 'hub', hubPoint: susp.DamperHubAttachment,
    };
    // EBumpstopType: 0 Custom, 1 OnSpring, 2 OnDamper. Custom has its own mounting points,
    // which no car in the game uses yet; it is left out rather than guessed.
    const onLine = type => (type === 1 ? this.spring : type === 2 ? this.damper : null);
    this.stops = {
      up: susp.BpUpDef?.stop && onLine(susp.BpUpType) ? { ...susp.BpUpDef.stop, gap: susp.BpUpDef.Gap || 0, line: onLine(susp.BpUpType) } : null,
      down: susp.BpDnDef?.stop && onLine(susp.BpDnType) ? { ...susp.BpDnDef.stop, gap: susp.BpDnDef.Gap || 0, line: onLine(susp.BpDnType) } : null,
    };
    this.hasToe = susp.Joints.some(j => j.IsSteeringRod);
    // design state; the rod's length change per metre of Toe, as the game sets it
    this.design = this.corner.solve(0, 0);
    const rodJoint = susp.Joints.find(j => j.IsSteeringRod);
    this.rodSign = rodJoint ? (-Math.sign(rodJoint.Attachment_Outside[2]) || 1) : 1;
    for (const s of Object.values(this.stops)) if (s) s.length0 = this.lineLength(this.design, s.line);
    // the car's own default (the physics asset's hub data), the reference for "change from default"
    this.ring0 = this.hub.AdjusterRing ?? 0;
    this.k0 = this.hub.K;
    // as the game sets it: the spring's design length, plus the rod length
    this.freeLength = this.lineLength(this.design, this.spring) + (this.hub.RodLength || 0);
    // What the springs carry. The game runs the car heavier than its data's MassKG: with fuel
    // (46 L) and driver and co-driver aboard (1036.9 kg in the running game, against 822.1), and
    // there, on its own default setup, it rests at the design position (springs within half a
    // millimetre of their design length, read from the running game). So each corner's sprung
    // load is what the default spring and ring push with at the design position.
    this.load = this.forces(0, 0, this.ring0, this.k0).wheel;
    this.sprungMass = this.load / G;
    this.cornerMass = this.sprungMass + (this.hub.Mass || 0);
  }

  lineLength(state, line) {
    return len(sub(Corner.at(state, line.carBody, line.carPoint), Corner.at(state, line.hubBody, line.hubPoint)));
  }

  springLength(state) { return this.lineLength(state, this.spring); }

  /** Length lost along `line` per metre of wheel travel (bump), at this travel. */
  ratio(travel, rod, line) {
    const h = 1e-4;
    const up = this.lineLength(this.corner.solve(travel + h, rod), line);
    const dn = this.lineLength(this.corner.solve(travel - h, rod), line);
    this.corner.solve(travel, rod);
    return (dn - up) / (2 * h);
  }

  motionRatio(travel, rod) { return this.ratio(travel, rod, this.spring); }

  /** How far each stop is compressed (m, along its line) at this state: > 0 when touching. */
  stopCompression(state) {
    const out = {};
    const { up, down } = this.stops;
    if (up) out.up = up.length0 - up.gap - this.lineLength(state, up.line);
    if (down) out.down = this.lineLength(state, down.line) - (down.length0 + down.gap);
    return out;
  }

  /**
   * Wheel travels (m, bump +) where each stop's rubber starts to touch and where it is squashed
   * flat: { bump, bumpEnd, droop, droopEnd } (null where the axle has no such stop). Geometry only:
   * the same for every setup.
   */
  stopTravels() {
    if (this._stopTravels) return this._stopTravels;
    const comp = (t, which) => this.stopCompression(this.corner.solve(t, 0))[which];
    // walk out from the design position in 2 mm steps until the compression passes `target`,
    // then bisect; null if the geometry runs out first
    const find = (which, dir, target) => {
      let a = 0, ca = comp(0, which) - target;
      for (let i = 1; i <= 150; i++) {
        const b = dir * i * 0.002;
        let cb;
        try { cb = comp(b, which) - target; } catch { break; }
        if ((ca < 0) !== (cb < 0)) {
          let lo = a, hi = b, flo = ca;
          for (let k = 0; k < 30; k++) {
            const mid = (lo + hi) / 2, fm = comp(mid, which) - target;
            if ((fm < 0) === (flo < 0)) { lo = mid; flo = fm; } else hi = mid;
          }
          return (lo + hi) / 2;
        }
        a = b; ca = cb;
      }
      return null;
    };
    const { up, down } = this.stops;
    this._stopTravels = {
      bump: up ? find('up', 1, 0) : null, bumpEnd: up ? find('up', 1, up.Length) : null,
      droop: down ? find('down', -1, 0) : null, droopEnd: down ? find('down', -1, down.Length) : null,
    };
    this.corner.solve(0, 0);
    return this._stopTravels;
  }

  /** Forces at this travel: spring and stops along their lines, and what they hold at the wheel. */
  forces(travel, rod, ring, k) {
    const st = this.corner.solve(travel, rod);
    const spring = Math.max(0, k * (this.freeLength + ring - this.springLength(st)));
    const c = this.stopCompression(st);
    const up = rubberForce(this.stops.up, c.up ?? 0);
    const down = rubberForce(this.stops.down, c.down ?? 0);
    const mrS = this.ratio(travel, rod, this.spring);
    const mrUp = this.stops.up ? this.ratio(travel, rod, this.stops.up.line) : 0;
    const mrDn = this.stops.down ? this.ratio(travel, rod, this.stops.down.line) : 0;
    return { spring, up, down, c, mrS, mrUp, mrDn, wheel: spring * mrS + up * mrUp - down * mrDn };
  }

  /** Wheel travel (bump +) where spring and stops hold the load, for this ring and spring rate. */
  staticTravel(ring, k, rod) {
    const f = t => {
      const F = this.forces(t, rod, ring, k);
      // a stop pressed past its length pushes without limit: keep the sign, clip the size
      return Math.max(-1e12, Math.min(1e12, F.wheel)) - this.load;
    };
    let lo = -0.15, hi = 0.15, flo = f(lo);
    for (let i = 0; i < 44; i++) {
      const mid = (lo + hi) / 2, fm = f(mid);
      if ((fm < 0) === (flo < 0)) { lo = mid; flo = fm; } else hi = mid;
    }
    return (lo + hi) / 2;
  }

  /**
   * values: { ring, k, camber (deg, the setting), toe (m, the setting) }, tyreRadius (m)
   * -> every derived measurement of this axle, plus the solved state for the 3D view.
   */
  measure(values, tyreRadius) {
    const rod = this.hasToe ? this.rodSign * (values.toe || 0) : 0;
    const deg = r => r * 180 / Math.PI;
    // the toe the setting alone gives, at the design height: what the Toe value means
    const toeSetting = rod ? -deg(this.corner.solve(0, rod).toeIn - this.design.toeIn) : 0;
    const travel = this.staticTravel(values.ring, values.k, rod);
    const F = this.forces(travel, rod, values.ring, values.k);
    const state = this.corner.solve(travel, rod);
    // the wheel rate: the spring's, plus a touching stop's stiffness, at the wheel
    const dt = 1e-4;
    const stiff = this.forces(travel + dt, rod, values.ring, values.k).wheel;
    const soft = this.forces(travel - dt, rod, values.ring, values.k).wheel;
    this.corner.solve(travel, rod);
    const wheelRate = (stiff - soft) / (2 * dt);
    const springRate = values.k * F.mrS * F.mrS;
    const toeIn = deg(state.toeIn - this.design.toeIn);
    const camberKin = deg(state.camber - this.design.camber);
    const stopInfo = (s, comp, force, mr) => s && {
      asset: s.asset, gap: s.gap, length: s.Length,
      free: -comp, // metres left along the line before it touches; negative = compressed
      freeAtWheel: mr ? -comp / mr : null,
      force, share: force * mr / this.load,
      compression: Math.max(0, comp), compressionShare: Math.max(0, comp) / s.Length,
    };
    return {
      state, travel,
      rideHeight: tyreRadius + this.rideRef - travel,
      rideChange: this.travelAtDefault === undefined ? null : this.travelAtDefault - travel,
      motionRatio: F.mrS,
      wheelRate, springRate,
      frequency: Math.sqrt(wheelRate / this.sprungMass) / (2 * Math.PI),
      camber: (values.camber ?? 0) + camberKin,
      camberGain: camberKin,
      toeOut: -toeIn, // per wheel, degrees, at this ride height; positive = toe-out
      toeSetting,
      springForce: F.spring,
      bump: stopInfo(this.stops.up, F.c.up ?? -Infinity, F.up, F.mrUp),
      droop: stopInfo(this.stops.down, F.c.down ?? -Infinity, F.down, F.mrDn),
    };
  }

  /** The car's own default setup, the reference "change from default" compares against. */
  setDefault(values) {
    this.travelAtDefault = undefined;
    const rod = this.hasToe ? this.rodSign * (values.toe || 0) : 0;
    this.travelAtDefault = this.staticTravel(values.ring, values.k, rod);
  }
}
