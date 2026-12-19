// missions.js — the mail run itself: ring order and pass detection, fuel
// burn, airframe damage, landing judgement and the score.

import { heightAt, onRunway, RINGS } from './world.js';

export function createMission() {
  return {
    nextRing: 0,
    score: 0,
    fuel: 1,
    damage: 0,
    elapsed: 0,
    started: false,     // wheels left the ground at least once
    finished: false,
    failed: false,
    failReason: '',
    message: '',
    messageUntil: 0,
    ringScores: [],
    landingScore: 0,
    prevSide: null,     // signed distance to the next ring's plane, last frame
    stallBeepAt: 0,
  };
}

function say(m, text, time, hold = 2.6) {
  m.message = text;
  m.messageUntil = time + hold;
}

// Returns event strings for the caller to sound: 'ring', 'crash', 'landed',
// 'finished', 'fuel-empty'...
export function stepMission(m, plane, dt, time) {
  const events = [];
  if (m.finished || m.failed) return events;
  if (!plane.onGround) m.started = true;
  if (m.started) m.elapsed += dt;

  // Fuel burn follows the throttle; an empty tank stops the engine.
  if (m.fuel > 0) {
    m.fuel = Math.max(0, m.fuel - dt * (0.0006 + plane.throttle * 0.0038));
    if (m.fuel === 0) {
      say(m, 'Tank dry — glide her home', time, 3.4);
      events.push('fuel-empty');
    }
  }

  // Ring pass: crossing the ring's plane inside its radius, either way.
  if (m.nextRing < RINGS.length) {
    const ring = RINGS[m.nextRing];
    const fwd = [-Math.sin(ring.yaw), 0, -Math.cos(ring.yaw)];
    const rel = [
      plane.pos[0] - ring.pos[0],
      plane.pos[1] - ring.pos[1],
      plane.pos[2] - ring.pos[2],
    ];
    const side = rel[0] * fwd[0] + rel[2] * fwd[2];
    if (m.prevSide !== null && Math.sign(side) !== Math.sign(m.prevSide) && side !== 0) {
      const radial = Math.hypot(rel[0] - fwd[0] * side, rel[1], rel[2] - fwd[2] * side);
      if (radial < ring.radius) {
        const centreBonus = Math.round(200 * Math.max(0, 1 - radial / ring.radius));
        const gained = 300 + centreBonus;
        m.score += gained;
        m.ringScores.push(gained);
        m.nextRing += 1;
        m.prevSide = null;
        say(m, m.nextRing >= RINGS.length
          ? `Last ring +${gained} — bring her home`
          : `Ring ${m.nextRing} delivered +${gained}`, time);
        events.push('ring');
      }
    }
    if (m.nextRing < RINGS.length && RINGS[m.nextRing] === ring) m.prevSide = side;
  }

  // Touchdown judgement.
  const td = plane.touchdown;
  if (td && m.started) {
    const hard = td.sink > 4.6 || td.bank > 0.5 || td.pitch < -0.32;
    const rough = td.sink > 2.6 || td.bank > 0.3;
    if (td.overWater) {
      m.failed = true;
      m.failReason = 'Ditched in the sea';
      events.push('crash');
    } else if (hard && !td.onStrip) {
      m.failed = true;
      m.failReason = 'Came down hard off the strip';
      events.push('crash');
    } else if (td.sink > 6.5) {
      m.failed = true;
      m.failReason = 'Arrived too fast, straight down';
      events.push('crash');
    } else {
      if (rough) {
        m.damage = Math.min(1, m.damage + 0.34);
        say(m, 'Heavy arrival — airframe bent', time);
        events.push('thump-hard');
      } else if (td.onStrip && m.nextRing >= RINGS.length) {
        say(m, 'Touchdown — roll her to a stop', time);
        events.push('thump');
      } else {
        events.push('thump');
      }
      if (m.damage >= 1) {
        m.failed = true;
        m.failReason = 'The airframe gave up';
        events.push('crash');
      }
    }
  }
  if (plane.crashed && !m.failed) {
    m.failed = true;
    m.failReason = plane.ditched ? 'Ditched in the sea' : 'Crashed';
    events.push('crash');
  }

  // Scraping terrain at speed chews the airframe.
  if (!plane.onGround && m.started) {
    const agl = plane.pos[1] - heightAt(plane.pos[0], plane.pos[2]);
    if (agl < 2.2 && plane.airspeed > 30) {
      m.damage = Math.min(1, m.damage + dt * 0.5);
      if (m.damage >= 1) {
        m.failed = true;
        m.failReason = 'Tore her apart on the hillside';
        events.push('crash');
      }
    }
  }

  // Finished: all rings, stopped on the strip.
  if (m.nextRing >= RINGS.length && plane.onGround && m.started &&
      onRunway(plane.pos[0], plane.pos[2], 6) &&
      Math.hypot(plane.vel[0], plane.vel[2]) < 1.2) {
    const timeBonus = Math.max(0, Math.round(900 - m.elapsed * 1.6));
    const fuelBonus = Math.round(m.fuel * 600);
    const careBonus = Math.round((1 - m.damage) * 400);
    m.landingScore = 500 + timeBonus + fuelBonus + careBonus;
    m.score += m.landingScore;
    m.finished = true;
    events.push('finished');
  }
  return events;
}

export function missionSummary(m) {
  const mins = Math.floor(m.elapsed / 60);
  const secs = Math.floor(m.elapsed % 60);
  return {
    rings: `${Math.min(m.nextRing, RINGS.length)} of ${RINGS.length} rings`,
    time: `${mins}:${String(secs).padStart(2, '0')}`,
    fuelLeft: `${Math.round(m.fuel * 100)}% fuel left`,
    airframe: `${Math.round((1 - m.damage) * 100)}% airframe`,
    score: m.score,
  };
}
