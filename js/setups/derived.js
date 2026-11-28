// The measurements a setup turns into, worked out from the game's own geometry and data.
//
// What is exact and what is a model:
// - Toe and camber come from the kinematics (kinematics.js): the steering rod is the Toe
//   setting's length change, the rest of the geometry is the game's.
// - The toe sign follows the acr-setup-engineer skill's rule: a positive Toe value points the
//   wheels outwards (toe-out). The rod direction is chosen so that holds.
// - Ride height is a model. The adjuster ring is the spring seat: raising it lengthens the
//   coilover by the same amount. The spring holds the corner's sprung weight through the motion
//   ratio of the geometry. The one unknown, the spring's free length, is fixed by assuming the
//   car sits at the design position (the hardpoints as stored) with the car's own default
//   adjuster ring and spring. So *changes* follow from the geometry; the absolute height rests
//   on that assumption, and the page says "estimated".

import { Corner, len, sub } from './kinematics.js';

const G = 9.81;

export class Axle {
  /** car: from gameData.loadCar; which: 'front' | 'rear' */
  constructor(car, which) {
    this.which = which;
    const susp = car.suspension[which];
    this.susp = susp;
    this.corner = new Corner(susp);
    this.hub = car.hub[which];
    const share = which === 'front' ? car.frontWeight : 1 - car.frontWeight;
    this.cornerMass = car.mass * share / 2;
    this.sprungMass = this.cornerMass - (this.hub.Mass || 0);
    this.load = this.sprungMass * G;
    this.baseY = car.baseY[which];
    this.track = car.track[which];
    this.spring = {
      carBody: susp.SpringCarAttachmentBody || 'car', carPoint: susp.SpringCarAttachment,
      hubBody: susp.SpringHubAttachmentBody || 'hub', hubPoint: susp.SpringHubAttachment,
    };
    this.bumpGap = { up: susp.BpUpDef?.Gap, down: susp.BpDnDef?.Gap };
    this.hasToe = susp.Joints.some(j => j.IsSteeringRod);
    // design state, then the rod direction that makes a positive Toe value toe-out
    this.design = this.corner.solve(0, 0);
    this.rodSign = 1;
    if (this.hasToe) {
      const longer = this.corner.solve(0, 0.0005);
      this.rodSign = longer.toeIn < this.design.toeIn ? 1 : -1;
      this.corner.solve(0, 0);
    }
    // calibrate the free length on the car's own default (the physics asset's hub data)
    this.ring0 = this.hub.AdjusterRing ?? 0;
    this.k0 = this.hub.K;
    const mr0 = this.motionRatio(0, 0);
    this.freeLength = this.springLength(this.design) - this.ring0 + this.load / (this.k0 * mr0);
  }

  springLength(state) {
    const a = Corner.at(state, this.spring.carBody === 'car' ? 'car' : this.spring.carBody, this.spring.carPoint);
    const b = Corner.at(state, this.spring.hubBody === 'hub' ? 'hub' : this.spring.hubBody, this.spring.hubPoint);
    return len(sub(a, b));
  }

  /** Spring length lost per metre of wheel travel (bump), at this travel. */
  motionRatio(travel, rod) {
    const h = 1e-4;
    const up = this.springLength(this.corner.solve(travel + h, rod));
    const dn = this.springLength(this.corner.solve(travel - h, rod));
    this.corner.solve(travel, rod);
    return (dn - up) / (2 * h);
  }

  /** Wheel travel (bump +) where the spring holds the load, for this ring and spring rate. */
  staticTravel(ring, k, rod) {
    const f = t => {
      const st = this.corner.solve(t, rod);
      const mr = this.motionRatio(t, rod);
      return k * (this.freeLength + ring - this.springLength(st)) * mr - this.load;
    };
    let lo = -0.12, hi = 0.12, flo = f(lo);
    for (let i = 0; i < 40; i++) {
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
    const state = this.corner.solve(travel, rod);
    const mr = this.motionRatio(travel, rod);
    const wheelRate = values.k * mr * mr;
    const toeIn = deg(state.toeIn - this.design.toeIn);
    const camberKin = deg(state.camber - this.design.camber);
    return {
      state, travel,
      rideHeight: tyreRadius + this.baseY - travel,
      rideChange: this.travelAtDefault === undefined ? null : this.travelAtDefault - travel,
      motionRatio: mr,
      wheelRate,
      frequency: Math.sqrt(wheelRate / this.sprungMass) / (2 * Math.PI),
      camber: (values.camber ?? 0) + camberKin,
      camberGain: camberKin,
      toeOut: -toeIn, // per wheel, degrees, at this ride height; positive = toe-out
      toeSetting,
      bump: this.bumpGap.up != null && travel > this.bumpGap.up ? 'bump' :
        this.bumpGap.down != null && -travel > this.bumpGap.down ? 'droop' : null,
    };
  }

  /** The car's own default setup, the reference "change from default" compares against. */
  setDefault(values) {
    this.travelAtDefault = undefined;
    const rod = this.hasToe ? this.rodSign * (values.toe || 0) : 0;
    this.travelAtDefault = this.staticTravel(values.ring, values.k, rod);
  }
}
