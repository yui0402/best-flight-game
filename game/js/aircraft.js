// aircraft.js — the courier plane: an arcade flight model with throttle,
// lift, stall and ground handling, plus its low-poly model (fuselage, high
// wing, struts, spinning prop) drawn into the software renderer.

import { add, cross, dot, norm, scale, shade } from './render3d.js';
import { heightAt, onRunway, RUNWAY } from './world.js';

const G = 9.81;
export const GEAR_Y = 1.55; // fuselage centre height above ground on gear

export function createPlane() {
  return {
    pos: [RUNWAY.start[0], RUNWAY.y + GEAR_Y, RUNWAY.start[2]],
    vel: [0, 0, 0],
    yaw: 0, pitch: 0, roll: 0,
    throttle: 0, rpm: 0.12,
    onGround: true, crashed: false, ditched: false,
    propAngle: 0, buffet: 0, sinkRate: 0, airspeed: 0,
    touchdown: null, // {sink, speed, onStrip} set on the frame of contact
  };
}

export function planeBasis(p) {
  const cy = Math.cos(p.yaw), sy = Math.sin(p.yaw);
  const cp = Math.cos(p.pitch), sp = Math.sin(p.pitch);
  const cr = Math.cos(p.roll), sr = Math.sin(p.roll);
  const fwd = [-sy * cp, sp, -cy * cp];
  const r0 = [cy, 0, -sy];
  const u0 = cross(r0, fwd);
  const right = add(scale(r0, cr), scale(u0, sr));
  const up = add(scale(u0, cr), scale(r0, -sr));
  return { fwd, right, up };
}

export function headingDeg(p) {
  return ((-p.yaw * 180) / Math.PI % 360 + 360) % 360;
}

// input: {pitch -1..1 (up positive), roll -1..1 (right positive), rudder,
//         throttleDelta, brake}  env: {wind: [x,y,z]}
export function stepPlane(p, input, dt, env) {
  if (p.crashed) return;
  p.touchdown = null;
  p.throttle = Math.max(0, Math.min(1, p.throttle + input.throttleDelta * dt));
  p.rpm += ((0.12 + p.throttle * 0.88) - p.rpm) * Math.min(1, dt * 1.6);
  p.propAngle += dt * (6 + p.rpm * 95);

  const { fwd, right, up } = planeBasis(p);
  const airVel = [p.vel[0] - env.wind[0], p.vel[1] - env.wind[1], p.vel[2] - env.wind[2]];
  const speed = Math.hypot(...airVel);
  p.airspeed = speed;
  const groundY = Math.max(heightAt(p.pos[0], p.pos[2]), -2);
  const wasGround = p.onGround;

  // --- attitude control ---
  const authority = Math.min(1, speed / 30) * (p.onGround ? 0.25 : 1);
  const stallFactor = speed < 24 && !p.onGround ? Math.max(0.15, speed / 24) : 1;
  p.buffet = (!p.onGround && speed < 26) ? (26 - speed) / 26 : 0;
  if (!p.onGround || speed > 26) {
    p.pitch += input.pitch * 0.85 * authority * stallFactor * dt;
  }
  if (p.buffet > 0.25) p.pitch -= p.buffet * 0.5 * dt; // nose drops in the stall
  p.pitch = Math.max(-1.15, Math.min(1.05, p.pitch));
  if (!p.onGround) {
    p.roll += input.roll * 1.9 * authority * dt;
    p.roll += (-p.roll * 0.35 + input.rudder * 0.12) * dt; // gentle spiral stability
    p.roll = Math.max(-2.4, Math.min(2.4, p.roll));
    // Coordinated turn from bank, plus rudder.
    const turn = (G * Math.tan(Math.max(-1.2, Math.min(1.2, p.roll)))) / Math.max(18, speed);
    p.yaw -= (turn + input.rudder * 0.22 * authority) * dt;
  } else {
    p.roll += (0 - p.roll) * Math.min(1, dt * 6);
    if (speed < 27) p.pitch += (0.02 - p.pitch) * Math.min(1, dt * 5);
    // Nosewheel steering fades as the rudder takes over.
    const steer = input.rudder * 0.55 * Math.min(1, speed / 9) * Math.max(0, 1 - speed / 42);
    p.yaw -= steer * dt;
    p.yaw -= input.rudder * 0.1 * authority * dt;
  }

  // --- forces ---
  const accel = [0, -G, 0];
  const thrust = p.throttle * 5.6;
  for (let i = 0; i < 3; i++) accel[i] += fwd[i] * thrust;
  const dragK = 0.00105 + (p.onGround ? 0 : 0.00035 * Math.abs(Math.sin(p.roll)));
  for (let i = 0; i < 3; i++) accel[i] -= airVel[i] * speed * dragK;
  // Lift along the wing's up axis; fades with angle of attack past the stall.
  if (speed > 1) {
    const cosAoa = Math.max(-1, Math.min(1, dot(airVel, fwd) / speed));
    const aoa = Math.acos(cosAoa);
    const liftCurve = aoa < 0.28 ? 1 : Math.max(0.25, 1 - (aoa - 0.28) * 2.4);
    const lift = Math.min(G * 2.1, 0.0086 * speed * speed) * liftCurve;
    for (let i = 0; i < 3; i++) accel[i] += up[i] * lift;
    // Weathercock: bleed off sideways slip so the nose follows the path.
    const slip = dot(airVel, right);
    for (let i = 0; i < 3; i++) accel[i] -= right[i] * slip * Math.min(2.2, speed * 0.05);
  }
  for (let i = 0; i < 3; i++) p.vel[i] += accel[i] * dt;
  for (let i = 0; i < 3; i++) p.pos[i] += p.vel[i] * dt;
  p.sinkRate = -p.vel[1];

  // --- ground contact ---
  const floorY = groundY + GEAR_Y;
  if (p.pos[1] <= floorY) {
    const sink = -p.vel[1];
    const overWater = heightAt(p.pos[0], p.pos[2]) < 0.4;
    if (!wasGround) {
      p.touchdown = {
        sink, speed, onStrip: onRunway(p.pos[0], p.pos[2], 4),
        bank: Math.abs(p.roll), pitch: p.pitch, overWater,
      };
    }
    p.pos[1] = floorY;
    if (p.vel[1] < 0) p.vel[1] = 0;
    p.onGround = true;
    // Rolling resistance and brakes; keep her straight on the strip.
    const roll = Math.hypot(p.vel[0], p.vel[2]);
    if (roll > 0) {
      const decel = (input.brake ? 4.4 : 0.55) + roll * 0.012;
      const k = Math.max(0, roll - decel * dt) / roll;
      p.vel[0] *= k; p.vel[2] *= k;
    }
    // Align velocity with the nose while rolling (tyres grip).
    const fwdGround = norm([fwd[0], 0, fwd[2]]);
    const along = p.vel[0] * fwdGround[0] + p.vel[2] * fwdGround[2];
    const grip = Math.min(1, dt * 3.2);
    p.vel[0] += (fwdGround[0] * along - p.vel[0]) * grip;
    p.vel[2] += (fwdGround[2] * along - p.vel[2]) * grip;
    if (overWater && roll > 6) { p.crashed = true; p.ditched = true; }
  } else if (p.pos[1] > floorY + 0.4) {
    p.onGround = false;
  }
  // Soft ceiling so nobody leaves the island's sky.
  if (p.pos[1] > 1500) { p.pos[1] = 1500; if (p.vel[1] > 0) p.vel[1] = 0; }
}

// ---------- model ----------
// Local space: x right, y up, z aft (nose at -z). Span 11 m, length 8.4 m.
const CREAM = [242, 232, 210];
const RED = [198, 52, 44];
const DARK = [44, 46, 54];
const GLASS = [70, 120, 150];

function prism(r, toWorld, sections, color) {
  // sections: [{z, w (half width), top, bot}] lofted quads
  for (let s = 0; s < sections.length - 1; s++) {
    const a = sections[s], b = sections[s + 1];
    const ring = (sec) => [
      [-sec.w, sec.bot, sec.z], [sec.w, sec.bot, sec.z],
      [sec.w, sec.top, sec.z], [-sec.w, sec.top, sec.z],
    ];
    const ra = ring(a), rb = ring(b);
    for (let f = 0; f < 4; f++) {
      const p1 = ra[f], p2 = ra[(f + 1) % 4], p3 = rb[(f + 1) % 4], p4 = rb[f];
      const n = norm(cross(
        [p2[0] - p1[0], p2[1] - p1[1], p2[2] - p1[2]],
        [p4[0] - p1[0], p4[1] - p1[1], p4[2] - p1[2]]));
      r.poly([toWorld(p1), toWorld(p2), toWorld(p3), toWorld(p4)],
        shade(color, toWorld.n(n)));
    }
  }
  // nose cap
  const first = sections[0];
  r.poly([[-first.w, first.bot, first.z], [first.w, first.bot, first.z],
          [first.w, first.top, first.z], [-first.w, first.top, first.z]].map(toWorld),
    shade(color, toWorld.n([0, 0, -1])));
}

export function drawPlane(r, p, time, opts = {}) {
  const cockpit = !!opts.cockpit; // pilot's view: nose, prop and wingtips only
  const { fwd, right, up } = planeBasis(p);
  const toWorld = (v) => [
    p.pos[0] + right[0] * v[0] + up[0] * v[1] - fwd[0] * v[2],
    p.pos[1] + right[1] * v[0] + up[1] * v[1] - fwd[1] * v[2],
    p.pos[2] + right[2] * v[0] + up[2] * v[1] - fwd[2] * v[2],
  ];
  toWorld.n = (v) => norm([
    right[0] * v[0] + up[0] * v[1] - fwd[0] * v[2],
    right[1] * v[0] + up[1] * v[1] - fwd[1] * v[2],
    right[2] * v[0] + up[2] * v[1] - fwd[2] * v[2],
  ]);
  const quad = (pts, color, opts) => {
    const n = norm(cross(
      [pts[1][0] - pts[0][0], pts[1][1] - pts[0][1], pts[1][2] - pts[0][2]],
      [pts[3][0] - pts[0][0], pts[3][1] - pts[0][1], pts[3][2] - pts[0][2]]));
    r.poly(pts.map(toWorld), shade(color, toWorld.n(n)), opts);
  };

  // Fuselage loft, nose to tail (just the cowling from the pilot's seat).
  const sections = [
    { z: -4.0, w: 0.52, top: 0.42, bot: -0.5 },
    { z: -3.2, w: 0.66, top: 0.62, bot: -0.62 },
    { z: -1.6, w: 0.72, top: 0.78, bot: -0.66 },
    { z: 0.4, w: 0.68, top: 0.72, bot: -0.6 },
    { z: 2.2, w: 0.44, top: 0.5, bot: -0.4 },
    { z: 3.9, w: 0.16, top: 0.34, bot: -0.1 },
  ];
  prism(r, toWorld, cockpit ? sections.slice(0, 3) : sections, CREAM);
  if (!cockpit) {
    // Red cheatline along the cabin
    for (const s of [-1, 1]) {
      quad([[s * 0.73, -0.05, -2.6], [s * 0.73, -0.05, 1.6],
            [s * 0.5, 0.12, 2.6], [s * 0.67, 0.16, -2.6]], RED);
    }
    // Canopy glass
    prism(r, toWorld, [
      { z: -2.5, w: 0.5, top: 0.98, bot: 0.55 },
      { z: -1.2, w: 0.58, top: 1.12, bot: 0.55 },
      { z: 0.2, w: 0.5, top: 0.95, bot: 0.55 },
    ], GLASS);
  }
  // High wing with slight dihedral, red tips
  const wingY = 1.02, halfSpan = 5.5, chordF = -1.95, chordB = -0.35;
  for (const s of [-1, 1]) {
    const tipY = wingY + 0.42;
    const rootX = cockpit ? s * 0.95 : 0; // centre section is over the pilot's head
    const rootY = wingY + (cockpit ? 0.07 : 0);
    quad([[rootX, rootY, chordF], [s * halfSpan, tipY, chordF + 0.25],
          [s * halfSpan, tipY, chordB - 0.1], [rootX, rootY, chordB]], CREAM);
    quad([[rootX, rootY - 0.09, chordB], [s * halfSpan, tipY - 0.09, chordB - 0.1],
          [s * halfSpan, tipY - 0.09, chordF + 0.25], [rootX, rootY - 0.09, chordF]], [214, 200, 176]);
    quad([[s * (halfSpan - 1.15), wingY + 0.34, chordF + 0.2], [s * halfSpan, tipY, chordF + 0.25],
          [s * halfSpan, tipY, chordB - 0.1], [s * (halfSpan - 1.15), wingY + 0.34, chordB - 0.05]], RED);
    // strut
    r.line(toWorld([s * 0.55, -0.45, -1.5]), toWorld([s * 2.5, wingY + 0.16, -1.45]),
      shade(DARK, [0, 1, 0]), 2.5);
  }
  // Tailplane and fin
  quad([[-1.9, 0.42, 3.15], [1.9, 0.42, 3.15], [1.7, 0.42, 4.15], [-1.7, 0.42, 4.15]], RED);
  quad([[0, 0.3, 2.7], [0, 1.85, 3.55], [0, 1.8, 4.2], [0, 0.35, 4.2]], RED);
  quad([[0.06, 0.3, 2.7], [0.06, 0.35, 4.2], [0.06, 1.8, 4.2], [0.06, 1.85, 3.55]], [176, 44, 38]);
  // Landing gear: legs, spats, wheels
  for (const s of [-1, 1]) {
    r.line(toWorld([s * 0.5, -0.55, -1.7]), toWorld([s * 1.05, -1.5, -1.55]),
      shade(DARK, [0, 1, 0]), 3);
    const wheel = [s * 1.05, -1.55, -1.55];
    quad([[wheel[0] - 0.14, wheel[1] + 0.42, wheel[2] - 0.42],
          [wheel[0] + 0.14, wheel[1] + 0.42, wheel[2] - 0.42],
          [wheel[0] + 0.14, wheel[1] - 0.42, wheel[2] + 0.42],
          [wheel[0] - 0.14, wheel[1] - 0.42, wheel[2] + 0.42]], DARK);
  }
  r.line(toWorld([0, -0.5, -3.3]), toWorld([0, -1.5, -3.45]), shade(DARK, [0, 1, 0]), 2.5);
  // Propeller: blurred disc plus two blades and spinner
  const propC = [0, 0.05, -4.18];
  const disc = [];
  for (let i = 0; i < 18; i++) {
    const a = (i / 18) * Math.PI * 2;
    disc.push(toWorld([Math.cos(a) * 1.55, 0.05 + Math.sin(a) * 1.55, -4.18]));
  }
  r.poly(disc, [52, 50, 56], { alpha: 0.32, noFog: true });
  for (const k of [0, Math.PI]) {
    const a = p.propAngle + k;
    const tip = [Math.cos(a) * 1.5, 0.05 + Math.sin(a) * 1.5, -4.2];
    const root = [Math.cos(a) * 0.18, 0.05 + Math.sin(a) * 0.18, -4.2];
    const side = [-Math.sin(a) * 0.09, Math.cos(a) * 0.09, 0];
    quad([
      [root[0] + side[0], root[1] + side[1], root[2]],
      [tip[0] + side[0] * 0.5, tip[1] + side[1] * 0.5, tip[2]],
      [tip[0] - side[0] * 0.5, tip[1] - side[1] * 0.5, tip[2]],
      [root[0] - side[0], root[1] - side[1], root[2]],
    ], DARK, { alpha: 0.85 });
  }
  r.glow(toWorld(propC), 0.34, [200, 60, 50], 0.9);
  // Nav lights: red left, green right, strobe on the tail
  r.glow(toWorld([-halfSpan, wingY + 0.42, -1.2]), 0.5, [255, 60, 50], 0.95);
  r.glow(toWorld([halfSpan, wingY + 0.42, -1.2]), 0.5, [70, 255, 120], 0.95);
  if (Math.sin(time * 5.2) > 0.86) r.glow(toWorld([0, 1.85, 4.2]), 0.85, [255, 255, 255], 0.95);
}
