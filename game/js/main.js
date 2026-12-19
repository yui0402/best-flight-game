// main.js — Skybound Courier entry point.
//
// Wires the pieces together: input (keys, mouse, wheel), the fixed-step
// flight loop, chase/cockpit/title cameras, scene assembly in painter
// order, and the DOM overlay cards. Also carries the ?shot=1..4 staging
// used to photograph the game for the entry screenshots: composed scenes
// rendered by exactly the same code path as play, with physics frozen.

import {
  Camera, PolyBatch, drawSky, drawClouds, attitudeBasis,
  clamp, lerp, DEG,
} from './render3d.js';
import {
  emitTerrain, emitSea, emitRunway, emitBuildings, emitTrees,
  emitRing, RINGS, CLOUDS, RUNWAY,
} from './world.js';
import { createPlane, stepPlane, emitPlane, emitShadow } from './aircraft.js';
import {
  createMission, updateMission, handleEvent, objectiveText, targetInfo,
} from './missions.js';
import { drawHUD, drawCockpit, drawVignette, formatTime } from './hud.js';
import { GameAudio } from './audio.js';

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const titleEl = document.getElementById('title');
const pauseEl = document.getElementById('pause');
const endEl = document.getElementById('endcard');

const cam = new Camera();
const batch = new PolyBatch();
const audio = new GameAudio();

let plane = createPlane();
let mission = createMission();
let state = 'title';            // title | playing | paused | done
let cockpit = false;
let endCardAt = null;           // time to reveal the end card
let simTime = 0;

// Chase camera smoothing state.
const chase = { heading: 0, pos: [0, 0, 0], snapped: false };

function resetRun() {
  plane = createPlane();
  mission = createMission();
  endCardAt = null;
  chase.snapped = false;
  chase.heading = plane.heading;
}

// --- input ----------------------------------------------------------------------

const keys = new Set();
let mouseSteer = null;          // {x, y} in -1..1 while pointer held

window.addEventListener('keydown', (e) => {
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) {
    e.preventDefault();
  }
  if (e.repeat) return;
  keys.add(e.code);
  audio.ensureStarted();
  if (state === 'title' && (e.code === 'Enter' || e.code === 'Space')) startRun();
  else if (e.code === 'KeyC' && (state === 'playing' || state === 'done')) {
    cockpit = !cockpit;
    chase.snapped = false;
  } else if (e.code === 'KeyP') {
    if (state === 'playing') { state = 'paused'; pauseEl.classList.remove('hidden'); }
    else if (state === 'paused') { state = 'playing'; pauseEl.classList.add('hidden'); }
  } else if (e.code === 'KeyR' && state !== 'title') {
    pauseEl.classList.add('hidden');
    endEl.classList.add('hidden');
    resetRun();
    state = 'playing';
  } else if (e.code === 'KeyM') {
    audio.toggleMute();
  }
});
window.addEventListener('keyup', (e) => keys.delete(e.code));
window.addEventListener('blur', () => keys.clear());

canvas.addEventListener('pointerdown', (e) => {
  audio.ensureStarted();
  mouseSteer = steerFromEvent(e);
  canvas.setPointerCapture(e.pointerId);
});
canvas.addEventListener('pointermove', (e) => {
  if (mouseSteer) mouseSteer = steerFromEvent(e);
});
canvas.addEventListener('pointerup', () => { mouseSteer = null; });
canvas.addEventListener('pointercancel', () => { mouseSteer = null; });
canvas.addEventListener('contextmenu', (e) => e.preventDefault());
window.addEventListener('wheel', (e) => {
  if (state !== 'playing') return;
  plane.throttle = clamp(plane.throttle - Math.sign(e.deltaY) * 0.07, 0, 1);
}, { passive: true });

function steerFromEvent(e) {
  return {
    x: clamp((e.clientX / window.innerWidth) * 2 - 1, -1, 1),
    y: clamp((e.clientY / window.innerHeight) * 2 - 1, -1, 1),
  };
}

function readInput() {
  const input = { pitch: 0, roll: 0, rudder: 0, throttleRate: 0, brake: false };
  // Stick convention: pull (Down) climbs, push (Up) descends.
  if (keys.has('ArrowDown')) input.pitch += 1;
  if (keys.has('ArrowUp')) input.pitch -= 1;
  if (keys.has('ArrowRight')) input.roll += 1;
  if (keys.has('ArrowLeft')) input.roll -= 1;
  if (keys.has('KeyD')) input.rudder += 1;
  if (keys.has('KeyA')) input.rudder -= 1;
  if (keys.has('ShiftLeft') || keys.has('ShiftRight')) input.throttleRate += 1;
  if (keys.has('ControlLeft') || keys.has('ControlRight')) input.throttleRate -= 1;
  if (keys.has('KeyB')) input.brake = true;
  if (mouseSteer) {
    input.roll += clamp(mouseSteer.x * 1.6, -1, 1);
    input.pitch += clamp(mouseSteer.y * 1.6, -1, 1);
  }
  input.pitch = clamp(input.pitch, -1, 1);
  input.roll = clamp(input.roll, -1, 1);
  return input;
}

// --- overlay flow -----------------------------------------------------------------

function startRun() {
  audio.ensureStarted();
  titleEl.classList.add('hidden');
  endEl.classList.add('hidden');
  resetRun();
  state = 'playing';
}

document.getElementById('startBtn').addEventListener('click', startRun);
document.getElementById('againBtn').addEventListener('click', startRun);
document.getElementById('resumeBtn').addEventListener('click', () => {
  if (state === 'paused') { state = 'playing'; pauseEl.classList.add('hidden'); }
});

function showEndCard() {
  const o = mission.outcome;
  document.getElementById('endKicker').textContent =
    o.success ? 'RUN COMPLETE' : 'RUN OVER';
  document.getElementById('endTitle').textContent = o.title;
  const rows = mission.log
    .map((line) => `<tr><td>${line.label}</td><td>${line.points.toLocaleString('en-GB')}</td></tr>`)
    .join('');
  document.getElementById('endStats').innerHTML = `
    <div class="grade">${o.grade}</div>
    <p style="margin-bottom:12px">${o.detail}</p>
    <table>${rows}
      <tr><td>Rings delivered</td><td>${mission.ringsPassed} / ${RINGS.length}</td></tr>
      <tr><td>Flight time</td><td>${formatTime(mission.elapsed)}</td></tr>
      <tr class="total"><td>Total</td><td>${mission.score.toLocaleString('en-GB')}</td></tr>
    </table>`;
  endEl.classList.remove('hidden');
  state = 'done';
  if (o.success) audio.fanfare();
}

// --- screenshot staging -------------------------------------------------------------
//
// ?shot=1..4 places the aeroplane in a composed scene with the HUD live
// and physics frozen (prop, clouds, lights and water still animate).
// These are the entry screenshots: real renders of the shipped game.

const shotParam = new URLSearchParams(window.location.search).get('shot');
const shotMode = shotParam !== null;

function stageShot(n) {
  const presets = {
    // Cover: banking toward the gold ring over the north coast at sunset.
    1: {
      pos: [562, 158, -698], heading: 333, pitch: 2, roll: 26,
      speed: 52, throttle: 0.74, ringIndex: 1, score: 1475,
      fuel: 83, elapsed: 74, cockpit: false,
    },
    // Cockpit: lit gauges, ring dead ahead over the hills.
    2: {
      pos: [-138, 232, -698], heading: 309, pitch: 1, roll: -6,
      speed: 55, throttle: 0.78, ringIndex: 2, score: 2980,
      fuel: 74, elapsed: 129, cockpit: true,
    },
    // Short final: strip, hangar and PAPI lights ahead, all mail delivered.
    3: {
      pos: [883, 44, 878], heading: 359, pitch: -3, roll: 2,
      speed: 33, throttle: 0.34, ringIndex: 8, score: 9875,
      fuel: 39, elapsed: 254, cockpit: false,
    },
    // High over the archipelago, islets and sunset beyond the island.
    4: {
      pos: [1275, 648, 1275], heading: 300, pitch: -2, roll: -16,
      speed: 58, throttle: 0.82, ringIndex: 5, score: 7125,
      fuel: 56, elapsed: 197, cockpit: false,
    },
  };
  const p = presets[n] || presets[1];
  plane.pos = [...p.pos];
  plane.heading = p.heading * DEG;
  plane.pitch = p.pitch * DEG;
  plane.roll = p.roll * DEG;
  plane.speed = p.speed;
  plane.throttle = p.throttle;
  plane.rpm = p.throttle;
  plane.onGround = false;
  plane.hasFlown = true;
  plane.vy = plane.speed * Math.sin(plane.pitch);
  mission.phase = 'flying';
  mission.started = true;
  mission.ringIndex = p.ringIndex;
  mission.ringsPassed = p.ringIndex;
  mission.score = p.score;
  mission.fuel = p.fuel;
  mission.elapsed = p.elapsed;
  cockpit = p.cockpit;
  titleEl.classList.add('hidden');
  state = 'playing';
  chase.snapped = false;
}

if (shotMode) stageShot(Number(shotParam));

// --- simulation ---------------------------------------------------------------------

function angleLerp(a, b, t) {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}

function simulate(dt) {
  const input = mission.phase === 'done'
    ? { pitch: 0, roll: 0, rudder: 0, throttleRate: -1, brake: true }
    : readInput();
  const power = mission.fuel > 0 ? (mission.damage > 70 ? 0.72 : 1) : 0;
  const gust = Math.sin(simTime * 0.7) * 0.7 + Math.sin(simTime * 1.9) * 0.35;
  const env = { power, wind: [1.8 + gust, 0.8 + gust * 0.4] };

  const steps = Math.max(1, Math.round(dt / (1 / 120)));
  const sub = dt / steps;
  for (let i = 0; i < steps; i++) {
    const prevPos = [...plane.pos];
    const events = stepPlane(plane, input, sub, env);
    const ringResult = updateMission(mission, plane, prevPos, sub, simTime);
    if (ringResult === 'ring') {
      const last = mission.log[mission.log.length - 1];
      audio.chime(last && last.points > 1330);
    }
    for (const event of events) {
      const sound = handleEvent(mission, plane, event, simTime);
      if (sound === 'thud') audio.thud(event.sink > 3.4);
      if (sound === 'crash') audio.thud(true);
      if (mission.phase === 'done' && endCardAt === null) {
        endCardAt = simTime + (mission.outcome.success ? 1.0 : 1.6);
      }
    }
  }
  if (endCardAt !== null && simTime >= endCardAt && state === 'playing') {
    showEndCard();
  }
}

// --- cameras --------------------------------------------------------------------------

function updateCamera(dt) {
  if (state === 'title') {
    // Slow orbit around the parked courier for the title backdrop.
    const a = simTime * 0.09 + 2.2;
    const r = 30;
    cam.pos = [
      plane.pos[0] + Math.sin(a) * r,
      plane.pos[1] + 6.5 + Math.sin(simTime * 0.23) * 1.6,
      plane.pos[2] + Math.cos(a) * r,
    ];
    const dx = plane.pos[0] - cam.pos[0];
    const dz = plane.pos[2] - cam.pos[2];
    cam.heading = Math.atan2(dx, -dz);
    cam.pitch = -0.13;
    cam.roll = 0;
    cam.fovY = 55 * DEG;
  } else if (cockpit) {
    const { fwd, right, up } = attitudeBasis(plane.heading, plane.pitch, plane.roll);
    const shake = plane.rpm * 0.012;
    cam.pos = [
      plane.pos[0] + up[0] * 0.72 + fwd[0] * 0.30 + right[0] * Math.sin(simTime * 47) * shake,
      plane.pos[1] + up[1] * 0.72 + fwd[1] * 0.30 + Math.sin(simTime * 53) * shake,
      plane.pos[2] + up[2] * 0.72 + fwd[2] * 0.30 + right[2] * Math.sin(simTime * 47) * shake,
    ];
    cam.heading = plane.heading;
    cam.pitch = plane.pitch - 0.05;
    cam.roll = plane.roll;
    cam.fovY = 66 * DEG;
  } else {
    // Chase: heading follows with lag so turns swing the world around the
    // aeroplane instead of locking to it.
    const follow = shotMode ? 1 : 1 - Math.exp(-dt * 2.6);
    chase.heading = chase.snapped
      ? angleLerp(chase.heading, plane.heading, follow)
      : plane.heading;
    const dist = plane.onGround ? 19 : 16.5 + plane.speed * 0.075;
    const height = plane.onGround ? 4.6 : 4.9 + Math.max(0, plane.pitch) * 3;
    const back = [
      -Math.sin(chase.heading) * dist,
      height,
      Math.cos(chase.heading) * dist,
    ];
    const desired = [
      plane.pos[0] + back[0],
      plane.pos[1] + back[1],
      plane.pos[2] + back[2],
    ];
    if (!chase.snapped || shotMode) {
      chase.pos = desired;
      chase.snapped = true;
    } else {
      const k = 1 - Math.exp(-dt * 5.2);
      chase.pos = [
        lerp(chase.pos[0], desired[0], k),
        lerp(chase.pos[1], desired[1], k),
        lerp(chase.pos[2], desired[2], k),
      ];
    }
    cam.pos = chase.pos;
    cam.heading = chase.heading;
    cam.pitch = -0.048 + plane.pitch * 0.36;
    cam.roll = plane.roll * 0.42;
    cam.fovY = 62 * DEG;
  }
  cam.setViewport(viewW, viewH);
  cam.update();
}

// Prop disc + cowling top, seen from the pilot's seat.
function emitCockpitNose() {
  const { fwd, right, up } = attitudeBasis(plane.heading, plane.pitch, plane.roll);
  const back = [-fwd[0], -fwd[1], -fwd[2]];
  const toWorld = ([lx, ly, lz]) => [
    plane.pos[0] + right[0] * lx + up[0] * ly + back[0] * lz,
    plane.pos[1] + right[1] * lx + up[1] * ly + back[1] * lz,
    plane.pos[2] + right[2] * lx + up[2] * ly + back[2] * lz,
  ];
  // Cowling top surface, sloping away below the pilot's eye line.
  batch.pushLit([
    toWorld([-0.50, 0.38, -2.2]), toWorld([0.50, 0.38, -2.2]),
    toWorld([0.30, 0.24, -4.35]), toWorld([-0.30, 0.24, -4.35]),
  ], [172, 44, 38]);
  // Spinning prop disc, faint enough to see the ring through it.
  const discPts = [];
  for (let i = 0; i < 22; i++) {
    const a = (i / 22) * Math.PI * 2;
    discPts.push(toWorld([Math.cos(a) * 1.18, 0.12 + Math.sin(a) * 1.18, -4.50]));
  }
  batch.push(discPts, [40, 38, 36], { alpha: 0.02 + plane.rpm * 0.06 });
}

// --- render ------------------------------------------------------------------------------

function render() {
  drawSky(ctx, cam);
  batch.clear();
  emitSea(batch, cam, simTime);
  emitTerrain(batch, cam);
  emitRunway(batch, simTime);
  emitBuildings(batch, simTime);
  emitTrees(batch, cam);
  RINGS.forEach((ring, i) => {
    const ringState = i < mission.ringIndex ? 'passed'
      : i === mission.ringIndex ? 'next' : 'upcoming';
    emitRing(batch, ring, ringState, simTime);
  });
  if (!cockpit || state === 'title') {
    emitShadow(batch, plane);
    emitPlane(batch, plane, simTime);
  } else {
    emitCockpitNose();
  }
  batch.flush(ctx, cam);
  drawClouds(ctx, cam, CLOUDS, simTime);
  drawVignette(ctx, viewW, viewH);

  if (state !== 'title') {
    const view = {
      cockpit,
      time: simTime,
      objective: objectiveText(mission, plane),
      target: targetInfo(mission, plane),
    };
    if (cockpit) drawCockpit(ctx, cam, plane, mission, view);
    drawHUD(ctx, cam, plane, mission, view);
  }
}

// --- main loop ------------------------------------------------------------------------------

let viewW = 1280, viewH = 720;
function resize() {
  const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
  viewW = window.innerWidth;
  viewH = window.innerHeight;
  canvas.width = Math.round(viewW * dpr);
  canvas.height = Math.round(viewH * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}
window.addEventListener('resize', resize);
resize();

let lastNow = performance.now();
function frame(nowMs) {
  requestAnimationFrame(frame);
  const dt = clamp((nowMs - lastNow) / 1000, 0, 0.05);
  lastNow = nowMs;
  if (state !== 'paused') {
    simTime += dt;
    if (shotMode) {
      // Frozen scene, living details: prop turns, lights pulse.
      plane.propAngle += plane.rpm * 95 * dt;
    } else if (state === 'playing' || state === 'done') {
      simulate(dt);
    }
    audio.update(plane, simTime);
  }
  updateCamera(dt);
  render();
}
requestAnimationFrame(frame);
