// aircraft.js — the little mail plane: its low-poly model and the arcade
// flight model that flies it.
//
// The model is built from flat-shaded facets in local space (x right,
// y up, z toward the tail, nose at -z) and transformed by the plane's
// attitude each frame. The flight model is deliberately forgiving but
// keeps the disciplines that make flying feel like flying: throttle
// against drag and gravity, lift that fades into a stall, turns that
// come from bank, and arrivals judged by sink rate.

import { attitudeBasis, clamp, lerp, DEG } from './render3d.js';
import { groundInfo, START } from './world.js';

export const GEAR_DROP = 1.38;      // fuselage centre height above ground
export const STALL_SPEED = 25;      // m/s
export const ROTATE_SPEED = 30.5;   // m/s

const CREAM = [246, 236, 214];
const RED = [196, 52, 44];
const DARK = [44, 46, 52];
const GLASS = [70, 128, 152];
const TYRE = [30, 30, 34];

export function createPlane() {
  return {
    pos: [START.x, START.y + GEAR_DROP, START.z],
    heading: START.heading,
    pitch: 0,
    roll: 0,
    speed: 0,              // m/s along the flight path
    throttle: 0,
    rpm: 0,                // lagged throttle, for prop and audio
    onGround: true,
    groundKind: 'runway',
    vy: 0,
    stalled: false,
    propAngle: 0,
    airborneTime: 0,
    hasFlown: false,
  };
}

export function planeBasis(plane) {
  return attitudeBasis(plane.heading, plane.pitch, plane.roll);
}

// --- flight model -------------------------------------------------------------
//
// input: { pitch, roll, rudder } each -1..1 (pitch + = nose up command,
// roll + = roll right), throttleRate -1..1, brake bool.
// env:   { power } 0..1 engine health/fuel factor, { wind: [wx, wz] }
// Returns a list of events: liftoff, touchdown {sink, kind, speed},
// crash {reason}, stopped.

export function stepPlane(plane, input, dt, env) {
  const events = [];
  const power = env.power;
  plane.throttle = clamp(plane.throttle + input.throttleRate * 0.7 * dt, 0, 1);
  plane.rpm = lerp(plane.rpm, plane.throttle * power, 1 - Math.exp(-dt * 2.6));
  plane.propAngle += plane.rpm * 95 * dt;

  const thrust = power * plane.throttle * 11.3 * Math.max(0, 1 - plane.speed / 98);
  const drag = 0.00132 * plane.speed * plane.speed + 0.011 * plane.speed;
  const authority = clamp(plane.speed / 40, 0.3, 1);

  if (!plane.onGround) {
    plane.airborneTime += dt;
    // Attitude control.
    plane.pitch += input.pitch * 0.82 * authority * dt;
    if (Math.abs(input.pitch) < 0.05) {
      plane.pitch = lerp(plane.pitch, 0.015, 1 - Math.exp(-dt * 0.35));
    }
    plane.pitch = clamp(plane.pitch, -0.66, 0.52);
    plane.roll += input.roll * 1.85 * authority * dt;
    if (Math.abs(input.roll) < 0.05) {
      plane.roll = lerp(plane.roll, 0, 1 - Math.exp(-dt * 0.5));
    }
    plane.roll = clamp(plane.roll, -1.18, 1.18);
    // Bank makes the turn; rudder trims it.
    const turnRate = (9.81 * Math.tan(plane.roll)) / Math.max(plane.speed, 21);
    plane.heading += (turnRate + input.rudder * 0.055) * dt;

    // Speed: thrust against drag, gravity along the flight path, and the
    // extra drag of a steep turn.
    const turnDrag = (1 / Math.max(0.45, Math.cos(plane.roll)) - 1) * 1.35;
    plane.speed += (thrust - drag - turnDrag - 9.81 * Math.sin(plane.pitch)) * dt;
    plane.speed = clamp(plane.speed, 6, 86);

    // Flight path sits a little below the nose; the gap widens as lift
    // fades, and below stall speed the wing gives up and she sinks.
    const alpha = clamp((36 - plane.speed) * 0.0055, 0, 0.17);
    const pathAngle = plane.pitch - alpha;
    let vy = plane.speed * Math.sin(pathAngle);
    if (plane.speed < 30) vy -= (30 - plane.speed) * 0.14; // lift fading
    plane.stalled = plane.speed < STALL_SPEED + 2.5;
    if (plane.speed < STALL_SPEED) {
      vy -= (STALL_SPEED - plane.speed) * 0.5;
      plane.pitch = Math.max(-0.34, plane.pitch - dt * 0.55); // nose drops
    }
    plane.vy = vy;

    const horiz = plane.speed * Math.cos(pathAngle);
    plane.pos[0] += (Math.sin(plane.heading) * horiz + env.wind[0]) * dt;
    plane.pos[2] += (-Math.cos(plane.heading) * horiz + env.wind[1]) * dt;
    plane.pos[1] += vy * dt;

    // Ground contact.
    const ground = groundInfo(plane.pos[0], plane.pos[2]);
    const gearY = plane.pos[1] - GEAR_DROP;
    if (gearY <= ground.y) {
      const penetration = ground.y - gearY;
      const sink = -vy;
      plane.pos[1] = ground.y + GEAR_DROP;
      if (ground.kind === 'sea') {
        events.push({
          type: 'crash',
          reason: plane.speed > 15 || sink > 3.2 ? 'Ditched hard in the sea' : 'Ditched in the sea',
          ditched: true,
        });
        plane.onGround = true;
        plane.groundKind = 'sea';
      } else if (sink > 7.6 || penetration > 2.6) {
        events.push({
          type: 'crash',
          reason: penetration > 2.6 ? 'Flew into the hillside' : 'Arrived far too hard',
        });
        plane.onGround = true;
        plane.groundKind = ground.kind;
      } else {
        plane.onGround = true;
        plane.groundKind = ground.kind;
        plane.vy = 0;
        events.push({ type: 'touchdown', sink, kind: ground.kind, speed: plane.speed });
      }
    }
  } else {
    // Rolling on the ground.
    plane.stalled = false;
    plane.vy = 0;
    plane.pitch = lerp(plane.pitch, 0, 1 - Math.exp(-dt * 3.2));
    plane.roll = lerp(plane.roll, 0, 1 - Math.exp(-dt * 3.2));
    const rolling = plane.groundKind === 'runway' ? 0.5 : 2.3;
    let accel = thrust * 0.94 - drag - rolling;
    if (input.brake) accel -= 4.6;
    plane.speed = Math.max(0, plane.speed + accel * dt);
    if (plane.speed < 0.12 && plane.throttle < 0.08) {
      if (plane.speed !== 0) events.push({ type: 'stopped' });
      plane.speed = 0;
    }
    // Nose-wheel steering, stronger with speed.
    const steer = clamp(plane.speed / 10, 0, 1);
    plane.heading += (input.rudder * 0.52 + input.roll * 0.20) * steer * dt;
    plane.pos[0] += Math.sin(plane.heading) * plane.speed * dt;
    plane.pos[2] += -Math.cos(plane.heading) * plane.speed * dt;

    const ground = groundInfo(plane.pos[0], plane.pos[2]);
    plane.groundKind = ground.kind;
    const targetY = ground.y + GEAR_DROP;
    if (ground.kind === 'sea') {
      events.push({ type: 'crash', reason: 'Rolled into the sea', ditched: true });
    } else if (targetY < plane.pos[1] - 2.2 && plane.speed > 12) {
      // Rolled off the bench edge fast enough to be flying (or falling).
      plane.onGround = false;
      plane.pitch = Math.max(plane.pitch, -0.04);
      events.push({ type: 'liftoff' });
    } else {
      // Follow bumps, but a fast arrival into rising rough ground hurts.
      if (targetY - plane.pos[1] > 1.1 && plane.speed > 26 && ground.kind !== 'runway') {
        events.push({ type: 'crash', reason: 'Hit rising ground at speed' });
      }
      plane.pos[1] = lerp(plane.pos[1], targetY, 1 - Math.exp(-dt * 14));
      if (Math.abs(targetY - plane.pos[1]) < 0.02) plane.pos[1] = targetY;
    }

    // Rotate and lift off.
    if (plane.onGround && plane.speed >= ROTATE_SPEED && input.pitch > 0.18) {
      plane.onGround = false;
      plane.hasFlown = true;
      plane.pitch = 0.145;
      plane.vy = plane.speed * Math.sin(0.10);
      events.push({ type: 'liftoff' });
    }
  }
  return events;
}

// --- model ---------------------------------------------------------------------
//
// Facets are defined once in local space as { pts, colour } and transformed
// per frame. Dynamic bits (prop blades, beacon) are added at emit time.

const facets = [];
function facet(pts, colour) { facets.push({ pts, colour }); }
function quad(a, b, c, d, colour) { facet([a, b, c, d], colour); }
function tri(a, b, c, colour) { facet([a, b, c], colour); }

// Tapered 8-sided tube between two stations: z, half-width, half-height,
// centre height. Colour may be a function of the facet's average angle.
function tube(z1, w1, h1, cy1, z2, w2, h2, cy2, colourFn) {
  const ring = (z, w, h, cy) => {
    const pts = [];
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
      pts.push([Math.cos(a) * w, cy + Math.sin(a) * h, z]);
    }
    return pts;
  };
  const r1 = ring(z1, w1, h1, cy1), r2 = ring(z2, w2, h2, cy2);
  for (let i = 0; i < 8; i++) {
    const j = (i + 1) % 8;
    const midAngle = ((i + 0.5) / 8) * Math.PI * 2 + Math.PI / 8;
    quad(r1[i], r1[j], r2[j], r2[i], colourFn(midAngle));
  }
  return { r1, r2 };
}

function cap(ringPts, centre, colour) {
  for (let i = 0; i < ringPts.length; i++) {
    tri(ringPts[i], ringPts[(i + 1) % ringPts.length], centre, colour);
  }
}

// Fuselage: red cowling, cream cabin with a red cheatline, tapered tail.
const cheatline = (a) => (Math.sin(a) > -0.45 && Math.sin(a) < 0.05 && Math.abs(Math.cos(a)) > 0.55 ? RED : CREAM);
const nose = tube(-4.35, 0.30, 0.34, 0.12, -3.55, 0.72, 0.78, 0.10, () => RED);
cap(nose.r1, [0, 0.12, -4.42], RED);
tube(-3.55, 0.72, 0.78, 0.10, -1.55, 0.86, 0.92, 0.16, cheatline);
tube(-1.55, 0.86, 0.92, 0.16, 0.95, 0.82, 0.88, 0.18, cheatline);
tube(0.95, 0.82, 0.88, 0.18, 2.9, 0.46, 0.55, 0.34, cheatline);
const tailCone = tube(2.9, 0.46, 0.55, 0.34, 4.35, 0.16, 0.26, 0.48, () => CREAM);
cap(tailCone.r2, [0, 0.48, 4.42], CREAM);

// Cabin glazing: a glasshouse band around the upper cabin.
tube(-1.95, 0.80, 0.86, 0.34, -0.15, 0.84, 0.90, 0.36,
  (a) => (Math.sin(a) > 0.18 ? GLASS : CREAM));

// High wing with dihedral and red tips, plus lift struts.
function wingHalf(sign) {
  const rootX = 0.55 * sign, tipX = 5.55 * sign, tipStart = 4.35 * sign;
  const yRoot = 1.12, yTip = 1.12 + Math.tan(4.5 * DEG) * 5.0;
  const yMid = yRoot + (yTip - yRoot) * ((tipStart - rootX) / (tipX - rootX));
  const zF = -1.62, zB = 0.08, th = 0.085;
  const panel = (x1, y1, x2, y2, colour) => {
    quad([x1, y1 + th, zF], [x2, y2 + th, zF], [x2, y2 + th, zB], [x1, y1 + th, zB], colour); // top
    quad([x1, y1 - th, zB], [x2, y2 - th, zB], [x2, y2 - th, zF], [x1, y1 - th, zF], colour); // underside
    quad([x1, y1 - th, zF], [x2, y2 - th, zF], [x2, y2 + th, zF], [x1, y1 + th, zF], colour); // leading edge
    quad([x2, y2 - th, zB], [x1, y1 - th, zB], [x1, y1 + th, zB], [x2, y2 + th, zB], colour); // trailing edge
  };
  panel(rootX, yRoot, tipStart, yMid, CREAM);
  panel(tipStart, yMid, tipX, yTip, RED);
  // Tip cap.
  quad([tipX, yTip - th, zF], [tipX, yTip - th, zB], [tipX, yTip + th, zB], [tipX, yTip + th, zF], RED);
  // Struts from lower fuselage to mid-wing.
  const sx = 2.7 * sign, sy = yRoot + (yTip - yRoot) * 0.43;
  quad([0.62 * sign, -0.55, -1.15], [0.62 * sign, -0.55, -0.95], [sx, sy - 0.1, -0.95], [sx, sy - 0.1, -1.15], CREAM);
  quad([0.62 * sign, -0.55, -0.35], [0.62 * sign, -0.55, -0.15], [sx, sy - 0.1, -0.15], [sx, sy - 0.1, -0.35], CREAM);
}
wingHalf(1);
wingHalf(-1);
// Wing centre section over the cabin.
quad([-0.6, 1.21, -1.62], [0.6, 1.21, -1.62], [0.6, 1.21, 0.08], [-0.6, 1.21, 0.08], CREAM);

// Tailplane and fin (red, with a cream rudder flash).
quad([-1.95, 0.62, 3.55], [1.95, 0.62, 3.55], [1.80, 0.62, 4.55], [-1.80, 0.62, 4.55], CREAM);
quad([-1.95, 0.54, 4.55], [1.80, 0.54, 4.55], [1.95, 0.54, 3.55], [-1.80, 0.54, 3.55], CREAM);
const finShape = [[0, 0.55, 2.95], [0, 2.05, 3.85], [0, 2.12, 4.42], [0, 0.55, 4.55]];
for (const s of [-1, 1]) {
  const off = 0.07 * s;
  const pts = finShape.map(([x, y, z]) => [x + off, y, z]);
  if (s < 0) pts.reverse();
  facet(pts, RED);
}
quad([-0.07, 2.05, 3.85], [0.07, 2.05, 3.85], [0.07, 2.12, 4.42], [-0.07, 2.12, 4.42], RED);

// Fixed gear: legs, wheel pants and tyres; small tail wheel.
function mainGear(sign) {
  const x = 1.18 * sign;
  quad([0.55 * sign, -0.62, -1.30], [0.55 * sign, -0.62, -1.05], [x, -1.28, -1.05], [x, -1.28, -1.30], CREAM);
  quad([0.55 * sign, -0.62, -0.55], [0.55 * sign, -0.62, -0.32], [x, -1.28, -0.32], [x, -1.28, -0.55], CREAM);
  // Wheel pant (cream teardrop box) and tyre below it.
  const pant = [
    [x - 0.17, -0.92, -1.52], [x + 0.17, -0.92, -1.52],
    [x + 0.17, -0.92, -0.18], [x - 0.17, -0.92, -0.18],
    [x - 0.17, -1.30, -1.38], [x + 0.17, -1.30, -1.38],
    [x + 0.17, -1.30, -0.30], [x - 0.17, -1.30, -0.30],
  ];
  quad(pant[0], pant[1], pant[2], pant[3], RED);
  quad(pant[4], pant[7], pant[6], pant[5], RED);
  quad(pant[0], pant[4], pant[5], pant[1], RED);
  quad(pant[1], pant[5], pant[6], pant[2], RED);
  quad(pant[2], pant[6], pant[7], pant[3], RED);
  quad(pant[3], pant[7], pant[4], pant[0], RED);
  quad([x - 0.13, -1.38, -1.18], [x + 0.13, -1.38, -1.18],
    [x + 0.13, -1.38, -0.52], [x - 0.13, -1.38, -0.52], TYRE);
}
mainGear(1);
mainGear(-1);
quad([-0.09, -0.28, 4.05], [0.09, -0.28, 4.05], [0.09, -0.28, 4.38], [-0.09, -0.28, 4.38], TYRE);

// Exhaust stub and aerial mast.
quad([0.55, -0.72, -3.3], [0.72, -0.78, -3.3], [0.72, -0.78, -2.9], [0.55, -0.72, -2.9], DARK);
tri([-0.03, 1.28, 0.55], [0.03, 1.28, 0.55], [0, 1.78, 0.72], DARK);

export function emitPlane(batch, plane, time) {
  const { fwd, right, up } = planeBasis(plane);
  const back = [-fwd[0], -fwd[1], -fwd[2]];
  const toWorld = ([lx, ly, lz]) => [
    plane.pos[0] + right[0] * lx + up[0] * ly + back[0] * lz,
    plane.pos[1] + right[1] * lx + up[1] * ly + back[1] * lz,
    plane.pos[2] + right[2] * lx + up[2] * ly + back[2] * lz,
  ];
  for (const f of facets) {
    batch.pushLit(f.pts.map(toWorld), f.colour);
  }

  // Propeller: spinner, two blades, and a translucent disc that takes
  // over visually as the revs rise.
  const hub = [0, 0.12, -4.48];
  const bladeLen = 1.28;
  for (const s of [0, Math.PI]) {
    const a = plane.propAngle + s;
    const dx = Math.cos(a), dy = Math.sin(a);
    const px = -dy * 0.085, py = dx * 0.085;
    batch.pushLit([
      toWorld([hub[0] + px, hub[1] + py, hub[2]]),
      toWorld([hub[0] - px, hub[1] - py, hub[2]]),
      toWorld([hub[0] + dx * bladeLen - px * 0.6, hub[1] + dy * bladeLen - py * 0.6, hub[2]]),
      toWorld([hub[0] + dx * bladeLen + px * 0.6, hub[1] + dy * bladeLen + py * 0.6, hub[2]]),
    ], DARK);
  }
  const discAlpha = 0.04 + plane.rpm * 0.13;
  const discPts = [];
  for (let i = 0; i < 22; i++) {
    const a = (i / 22) * Math.PI * 2;
    discPts.push(toWorld([Math.cos(a) * bladeLen, 0.12 + Math.sin(a) * bladeLen, -4.50]));
  }
  batch.push(discPts, [52, 48, 46], { alpha: discAlpha });
  // Spinner cone.
  const spinnerBase = [];
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2;
    spinnerBase.push(toWorld([Math.cos(a) * 0.30, 0.12 + Math.sin(a) * 0.30, -4.42]));
  }
  const spinnerTip = toWorld([0, 0.12, -4.95]);
  for (let i = 0; i < 10; i++) {
    batch.pushLit([spinnerBase[i], spinnerBase[(i + 1) % 10], spinnerTip], RED);
  }

  // Navigation lights and the fin beacon.
  const nav = (lx, colour) => {
    const c = toWorld([lx, 1.52, -0.8]);
    batch.pushBox(c[0], c[1], c[2], 0.14, 0.14, 0.3, plane.heading,
      { top: colour, side: colour, end: colour });
  };
  nav(-5.55, [255, 60, 50]);
  nav(5.55, [60, 255, 130]);
  if (Math.sin(time * 4.4) > 0.35) {
    const c = toWorld([0, 2.22, 4.15]);
    batch.pushBox(c[0], c[1], c[2], 0.16, 0.16, 0.16, 0,
      { top: [255, 70, 55], side: [255, 70, 55], end: [255, 70, 55] });
  }
}

// Soft blob shadow on the ground below — the single best landing cue.
export function emitShadow(batch, plane) {
  const ground = groundInfo(plane.pos[0], plane.pos[2]);
  const heightAbove = plane.pos[1] - ground.y;
  if (heightAbove > 130) return;
  const alpha = clamp(0.42 - heightAbove * 0.0028, 0.05, 0.42);
  const spread = 1 + heightAbove * 0.012;
  const { fwd, right } = attitudeBasis(plane.heading, 0, 0);
  const cx = plane.pos[0] + 2.2, cz = plane.pos[2] + 0.6; // sun from WNW
  const y = ground.y + 0.22;
  const pt = (along, across) => [
    cx + fwd[0] * along * spread + right[0] * across * spread,
    y,
    cz + fwd[2] * along * spread + right[2] * across * spread,
  ];
  // Fuselage streak plus wing bar, like a real aeroplane shadow.
  batch.push([pt(4.6, -0.8), pt(4.6, 0.8), pt(-4.6, 0.8), pt(-4.6, -0.8)],
    [18, 26, 34], { alpha });
  batch.push([pt(1.6, -5.6), pt(1.6, 5.6), pt(-0.2, 5.6), pt(-0.2, -5.6)],
    [18, 26, 34], { alpha });
}
