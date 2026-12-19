// missions.js — the mail run itself: ring sequence, scoring, fuel and
// airframe bookkeeping, and the win/lose conditions.
//
// A run: take off, thread the eight rings in order, land on the strip and
// stop. The score rewards centre hits, a gentle arrival, and bringing
// home spare fuel and an unbent aeroplane. Fuel burn makes the throttle
// a real decision: flat out is fast but thirsty, and an empty tank turns
// the courier into a glider whether she likes it or not.

import { RINGS, RING_RADIUS, RUNWAY } from './world.js';
import { clamp } from './render3d.js';

export const FUEL_CAPACITY = 100;
const FUEL_BURN_FULL = 100 / 210;   // ~3.5 minutes flat out, longer throttled back

export function createMission() {
  return {
    phase: 'ready',          // ready | flying | done
    ringIndex: 0,            // next ring to thread
    ringsPassed: 0,
    centreHits: 0,
    score: 0,
    fuel: FUEL_CAPACITY,
    damage: 0,               // 0 pristine .. 100 wrecked
    elapsed: 0,
    started: false,          // timer running (first liftoff)
    landedKind: null,
    bestLandingSink: null,
    outcome: null,           // { title, detail, grade } when done
    message: null,           // { text, sub, until } centre-screen flash
    log: [],                 // scoring lines for the end card
  };
}

function flash(mission, text, sub, now, seconds = 2.6) {
  mission.message = { text, sub: sub || '', until: now + seconds };
}

function addScore(mission, label, points) {
  mission.score += points;
  mission.log.push({ label, points });
}

// Called every physics step with the plane's previous and new positions.
export function updateMission(mission, plane, prevPos, dt, now) {
  if (mission.phase === 'done') return;
  if (mission.started) mission.elapsed += dt;

  // Fuel burn follows the throttle (and a little idle sip).
  if (plane.throttle > 0.02 && mission.fuel > 0) {
    const burn = FUEL_BURN_FULL * (0.16 + 0.84 * plane.throttle * plane.throttle) * dt;
    const wasDry = mission.fuel <= 0;
    mission.fuel = Math.max(0, mission.fuel - burn);
    if (!wasDry && mission.fuel <= 0 && !plane.onGround) {
      flash(mission, 'TANK DRY', 'You are a glider now — pick a field', now, 3.4);
    } else if (mission.fuel < 18 && mission.fuel + burn >= 18) {
      flash(mission, 'FUEL LOW', 'Head for home', now, 3);
    }
  }

  // Ring threading: did the segment prevPos -> pos cross the ring plane
  // inside the hoop?
  if (mission.ringIndex < RINGS.length && !plane.onGround) {
    const ring = RINGS[mission.ringIndex];
    const n = ring.normal;
    const dPrev = (prevPos[0] - ring.pos[0]) * n[0]
      + (prevPos[1] - ring.pos[1]) * n[1]
      + (prevPos[2] - ring.pos[2]) * n[2];
    const dNow = (plane.pos[0] - ring.pos[0]) * n[0]
      + (plane.pos[1] - ring.pos[1]) * n[1]
      + (plane.pos[2] - ring.pos[2]) * n[2];
    if (dPrev < 0 && dNow >= 0) {
      const t = dPrev / (dPrev - dNow);
      const cx = prevPos[0] + (plane.pos[0] - prevPos[0]) * t;
      const cy = prevPos[1] + (plane.pos[1] - prevPos[1]) * t;
      const cz = prevPos[2] + (plane.pos[2] - prevPos[2]) * t;
      const offCentre = Math.hypot(cx - ring.pos[0], cy - ring.pos[1], cz - ring.pos[2]);
      if (offCentre <= RING_RADIUS) {
        const centreBonus = Math.round(500 * Math.max(0, 1 - offCentre / RING_RADIUS));
        const points = 1000 + centreBonus;
        mission.ringsPassed++;
        if (offCentre < RING_RADIUS * 0.34) mission.centreHits++;
        addScore(mission, `Ring ${mission.ringIndex + 1} delivered`, points);
        mission.ringIndex++;
        if (mission.ringIndex >= RINGS.length) {
          flash(mission, 'ALL MAIL DELIVERED', 'Bring her home — land on the strip and stop', now, 3.6);
        } else {
          flash(mission,
            centreBonus > 330 ? 'CENTRE HIT' : 'DELIVERED',
            `+${points} · ring ${mission.ringIndex + 1} of ${RINGS.length} is lit`,
            now, 2.2);
        }
        return 'ring';
      }
    }
  }
  return null;
}

// React to flight-model events; returns 'chime' | 'thud' | 'crash' | null
// so main can play the right sound.
export function handleEvent(mission, plane, event, now) {
  if (mission.phase === 'done') return null;
  switch (event.type) {
    case 'liftoff':
      if (!mission.started) {
        mission.started = true;
        mission.phase = 'flying';
        flash(mission, 'AIRBORNE', 'Follow the gold ring', now, 2.4);
      }
      return null;
    case 'touchdown': {
      mission.landedKind = event.kind;
      if (mission.bestLandingSink === null || event.sink < mission.bestLandingSink) {
        mission.bestLandingSink = event.sink;
      }
      // Damage from firm arrivals; the strip is kinder than a field.
      let hurt = 0;
      if (event.sink > 3.4) hurt = (event.sink - 3.4) * 9;
      if (event.kind === 'land' && event.speed > 26) hurt += (event.speed - 26) * 0.9;
      if (hurt > 0) {
        mission.damage = clamp(mission.damage + hurt, 0, 100);
        flash(mission, 'HEAVY ARRIVAL',
          `Airframe ${Math.round(100 - mission.damage)}% — be gentle`, now, 2.6);
      } else if (mission.started && event.sink < 1.6 && event.kind === 'runway') {
        flash(mission, 'GREASED IT', 'Barely a whisper', now, 2.2);
      }
      if (mission.damage >= 100) {
        finish(mission, false, 'Wrecked', 'The airframe gave up. The mail is damp but readable.');
        return 'crash';
      }
      return 'thud';
    }
    case 'crash':
      mission.damage = 100;
      finish(mission, false,
        event.ditched ? 'Ditched' : 'Crashed',
        `${event.reason}. ${mission.ringsPassed} of ${RINGS.length} rings delivered.`);
      return 'crash';
    case 'stopped': {
      if (!mission.started) return null;
      const allRings = mission.ringIndex >= RINGS.length;
      const onStrip = mission.landedKind === 'runway'
        && Math.abs(plane.pos[0] - RUNWAY.cx) <= RUNWAY.width / 2 + 4
        && Math.abs(plane.pos[2] - RUNWAY.cz) <= RUNWAY.length / 2 + 6;
      if (allRings && onStrip) {
        const sink = mission.bestLandingSink ?? 3;
        const landingBonus = Math.round(clamp(1200 - sink * 190, 150, 1200));
        const timeBonus = Math.round(clamp(1500 - mission.elapsed * 4.2, 0, 1500));
        const fuelBonus = Math.round(mission.fuel * 9);
        const airframeBonus = Math.round((100 - mission.damage) * 8);
        addScore(mission, 'Landing quality', landingBonus);
        addScore(mission, 'Time bonus', timeBonus);
        addScore(mission, 'Fuel remaining', fuelBonus);
        addScore(mission, 'Airframe condition', airframeBonus);
        finish(mission, true, 'Delivered',
          'Eight rings threaded and the courier home before dark.');
      } else if (onStrip) {
        finish(mission, false, 'Home early',
          `${mission.ringsPassed} of ${RINGS.length} rings delivered — the rest of the mail is still aboard.`);
      } else {
        finish(mission, false, 'Down in a field',
          mission.fuel <= 0
            ? 'Out of fuel and out of options, but down in one piece.'
            : 'Down safely, just not on the strip.');
      }
      return null;
    }
    default:
      return null;
  }
}

function finish(mission, success, title, detail) {
  mission.phase = 'done';
  const s = mission.score;
  const grade = !success ? '—'
    : s >= 12500 ? 'S'
    : s >= 10800 ? 'A'
    : s >= 9200 ? 'B'
    : s >= 7600 ? 'C' : 'D';
  mission.outcome = { success, title, detail, grade };
}

// What the HUD should tell the pilot to do next.
export function objectiveText(mission, plane) {
  if (mission.phase === 'done') return '';
  if (!mission.started) {
    return plane.speed > 4
      ? 'Keep her straight — rotate at 60 knots'
      : 'Throttle up with Shift, roll down the strip';
  }
  if (mission.ringIndex < RINGS.length) {
    return `Deliver ring ${mission.ringIndex + 1} of ${RINGS.length}`;
  }
  return plane.onGround ? 'Roll to a stop on the strip' : 'Land on the strip and stop';
}

// Bearing/distance to the current target (next ring, else the runway).
export function targetInfo(mission, plane) {
  const target = mission.ringIndex < RINGS.length
    ? RINGS[mission.ringIndex].pos
    : [RUNWAY.cx, RUNWAY.elev + 6, RUNWAY.cz];
  const dx = target[0] - plane.pos[0];
  const dy = target[1] - plane.pos[1];
  const dz = target[2] - plane.pos[2];
  return {
    pos: target,
    dist: Math.hypot(dx, dy, dz),
    bearing: Math.atan2(dx, -dz),
    isRing: mission.ringIndex < RINGS.length,
  };
}
