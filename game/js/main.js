// main.js — Skybound Courier: bootstrap, input, cameras and the game loop.
// States: title (orbiting the parked plane), flying, paused, ended.
// ?shot=1..4 stages composed scenes for screenshots of the real render.

import { Renderer } from './render3d.js';
import { drawWorld, RINGS, RUNWAY } from './world.js';
import { createPlane, drawPlane, planeBasis, stepPlane } from './aircraft.js';
import { createMission, missionSummary, stepMission } from './missions.js';
import { drawCockpit, drawHud } from './hud.js';
import { GameAudio } from './audio.js';

const canvas = document.getElementById('game');
const renderer = new Renderer(canvas);
const audio = new GameAudio();

let plane = createPlane();
let mission = createMission();
let state = 'title'; // title | flying | paused | ended
let cameraMode = 'chase'; // chase | cockpit
let time = 0;
let endShownAt = 0;

const keys = new Set();
const mouse = { down: false, x: 0, y: 0 };
const shotParam = new URLSearchParams(location.search).get('shot');

function resize() { renderer.resize(); }
window.addEventListener('resize', resize);
resize();

window.addEventListener('keydown', (e) => {
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) e.preventDefault();
  keys.add(e.code);
  if (e.code === 'KeyC' && state === 'flying') {
    cameraMode = cameraMode === 'chase' ? 'cockpit' : 'chase';
  }
  if (e.code === 'KeyP') {
    if (state === 'flying') { state = 'paused'; show('paused', true); }
    else if (state === 'paused') { state = 'flying'; show('paused', false); }
  }
  if (e.code === 'KeyM') audio.setMuted(!audio.muted);
  if (e.code === 'KeyR' && (state === 'flying' || state === 'ended')) restart();
  if (e.code === 'Enter' && state === 'title') startFlight();
});
window.addEventListener('keyup', (e) => keys.delete(e.code));
canvas.addEventListener('mousedown', (e) => { mouse.down = true; mouse.x = e.clientX; mouse.y = e.clientY; });
window.addEventListener('mouseup', () => { mouse.down = false; });
window.addEventListener('mousemove', (e) => { mouse.x = e.clientX; mouse.y = e.clientY; });
window.addEventListener('wheel', (e) => {
  if (state === 'flying') plane.throttle = Math.max(0, Math.min(1, plane.throttle - Math.sign(e.deltaY) * 0.06));
}, { passive: true });

function show(id, on) {
  document.getElementById(id).classList.toggle('hidden', !on);
}

function startFlight() {
  audio.start();
  state = 'flying';
  show('title', false);
  show('endcard', false);
}

function restart() {
  plane = createPlane();
  mission = createMission();
  cameraMode = 'chase';
  camSnap = true;
  startFlight();
}

document.getElementById('startBtn').addEventListener('click', startFlight);
document.getElementById('againBtn').addEventListener('click', restart);

function readInput(dt) {
  const input = { pitch: 0, roll: 0, rudder: 0, throttleDelta: 0, brake: false };
  if (keys.has('ArrowUp')) input.pitch += 1;
  if (keys.has('ArrowDown')) input.pitch -= 1;
  if (keys.has('ArrowLeft')) input.roll -= 1;
  if (keys.has('ArrowRight')) input.roll += 1;
  if (keys.has('KeyA')) input.rudder -= 1;
  if (keys.has('KeyD')) input.rudder += 1;
  if (keys.has('KeyW')) input.pitch += 1;
  if (keys.has('KeyS')) input.pitch -= 1;
  if (keys.has('ShiftLeft') || keys.has('ShiftRight')) input.throttleDelta += 0.55;
  if (keys.has('ControlLeft') || keys.has('ControlRight')) input.throttleDelta -= 0.7;
  if (keys.has('KeyB') || keys.has('Space')) input.brake = true;
  if (mouse.down && state === 'flying') {
    const dx = (mouse.x / window.innerWidth - 0.5) * 2;
    const dy = (mouse.y / window.innerHeight - 0.5) * 2;
    input.roll += Math.max(-1, Math.min(1, dx * 1.6));
    input.pitch += Math.max(-1, Math.min(1, -dy * 1.4));
  }
  input.pitch = Math.max(-1, Math.min(1, input.pitch));
  input.roll = Math.max(-1, Math.min(1, input.roll));
  if (mission.fuel <= 0) input.throttleDelta = -2; // dead engine
  return input;
}

function windAt(t) {
  return [
    2.6 + Math.sin(t * 0.35) * 1.1 + Math.sin(t * 1.7) * 0.4,
    Math.sin(t * 0.9) * 0.35,
    1.0 + Math.cos(t * 0.27) * 0.9,
  ];
}

// --- cameras ---
let camSnap = true;
const camPos = [0, 120, 400];

function updateCamera(dt) {
  const cam = renderer.cam;
  if (state === 'title') {
    const a = time * 0.11;
    cam.pos = [
      plane.pos[0] + Math.sin(a) * 34,
      plane.pos[1] + 7 + Math.sin(time * 0.23) * 2,
      plane.pos[2] + Math.cos(a) * 34,
    ];
    lookAt(cam, [plane.pos[0], plane.pos[1] + 1.2, plane.pos[2]]);
    cam.roll = 0;
    cam.fov = 1.05;
    cam.update();
    return;
  }
  if (cameraMode === 'cockpit') {
    const { fwd, up } = planeBasis(plane);
    // Pilot's eye: ahead of the wing, above the cowling line.
    cam.pos = [
      plane.pos[0] + up[0] * 1.3 + fwd[0] * 1.25,
      plane.pos[1] + up[1] * 1.3 + fwd[1] * 1.25,
      plane.pos[2] + up[2] * 1.3 + fwd[2] * 1.25,
    ];
    cam.yaw = plane.yaw;
    cam.pitch = plane.pitch + 0.02;
    cam.roll = plane.roll;
    cam.fov = 1.18;
    cam.update();
    return;
  }
  // Chase: behind and above, lagging the turn, FOV widening with speed.
  const { fwd } = planeBasis(plane);
  const back = shotParam ? 23 : 22;
  const desired = [
    plane.pos[0] - fwd[0] * back,
    plane.pos[1] - fwd[1] * back * 0.55 + 5.2,
    plane.pos[2] - fwd[2] * back,
  ];
  if (camSnap) {
    camPos[0] = desired[0]; camPos[1] = desired[1]; camPos[2] = desired[2];
    camSnap = false;
  } else {
    const k = 1 - Math.exp(-dt * 3.4);
    for (let i = 0; i < 3; i++) camPos[i] += (desired[i] - camPos[i]) * k;
  }
  cam.pos = [...camPos];
  lookAt(cam, [
    plane.pos[0] + fwd[0] * 34,
    plane.pos[1] + fwd[1] * 34 + 1.5,
    plane.pos[2] + fwd[2] * 34,
  ]);
  cam.roll = plane.roll * 0.52;
  cam.fov = 1.16 + Math.min(0.22, Math.max(0, plane.airspeed - 45) * 0.006);
  cam.update();
}

function lookAt(cam, target) {
  const dx = target[0] - cam.pos[0];
  const dy = target[1] - cam.pos[1];
  const dz = target[2] - cam.pos[2];
  cam.yaw = Math.atan2(-dx, -dz);
  cam.pitch = Math.atan2(dy, Math.hypot(dx, dz));
}

// --- screenshot staging: real flight state, composed for the camera ---
function stageShot(n) {
  state = 'flying';
  show('title', false);
  mission.started = true;
  const place = (pos, yawDeg, pitch, roll, speed, throttle) => {
    plane.pos = [...pos];
    plane.yaw = (-yawDeg * Math.PI) / 180;
    plane.pitch = pitch;
    plane.roll = roll;
    const { fwd } = planeBasis(plane);
    plane.vel = [fwd[0] * speed, fwd[1] * speed, fwd[2] * speed];
    plane.throttle = throttle;
    plane.rpm = 0.12 + throttle * 0.88;
    plane.onGround = false;
    plane.airspeed = speed;
  };
  if (n === 1) { // cover: banking over the coast toward the gold ring
    place([-720, 330, -720], 315, 0.0, -0.34, 54, 0.82);
    mission.nextRing = 2; mission.score = 1180; mission.fuel = 0.76; mission.elapsed = 214;
  } else if (n === 2) { // cockpit on final for a ring over the bay
    place([880, 184, 1340], 4, -0.03, 0.06, 47, 0.64);
    mission.nextRing = 6; mission.score = 3140; mission.fuel = 0.52; mission.elapsed = 402;
    cameraMode = 'cockpit';
  } else if (n === 3) { // low pass down the strip, hangar and tower abeam
    place([96, 74, 1330], 2, -0.05, 0.1, 58, 0.7);
    mission.nextRing = RINGS.length; mission.score = 4520; mission.fuel = 0.3; mission.elapsed = 536;
  } else { // high over the archipelago
    place([1520, 640, 1560], 318, -0.04, -0.22, 61, 0.88);
    mission.nextRing = 4; mission.score = 2210; mission.fuel = 0.63; mission.elapsed = 318;
  }
  camSnap = true;
}

function showEnd() {
  const s = missionSummary(mission);
  document.getElementById('endTitle').textContent =
    mission.finished ? 'Delivered!' : mission.failReason;
  document.getElementById('endStats').innerHTML =
    `${s.rings} &nbsp;·&nbsp; ${s.time} &nbsp;·&nbsp; ${s.fuelLeft} &nbsp;·&nbsp; ${s.airframe}` +
    `<br><span class="total">${s.score} points</span>`;
  show('endcard', true);
}

let lastTs = performance.now();
let stallBeepTimer = 0;

function frame(ts) {
  requestAnimationFrame(frame);
  let dt = Math.min(0.05, (ts - lastTs) / 1000);
  lastTs = ts;
  if (state === 'paused') dt = 0;
  time += dt;

  if (state === 'flying' && shotParam) {
    plane.propAngle += dt * 40; // staged scene: prop and clouds live, flight frozen
  } else if (state === 'flying') {
    const input = readInput(dt);
    const env = { wind: windAt(time) };
    const steps = Math.max(1, Math.round(dt / (1 / 120)));
    const h = dt / steps;
    for (let i = 0; i < steps; i++) stepPlane(plane, input, h, env);
    const events = stepMission(mission, plane, dt, time);
    for (const ev of events) {
      if (ev === 'ring') audio.ringChime();
      else if (ev === 'thump') audio.thump(0.22);
      else if (ev === 'thump-hard') audio.thump(0.45);
      else if (ev === 'crash') { audio.thump(0.6); endShownAt = time + 1.4; }
      else if (ev === 'finished') { audio.fanfare(); endShownAt = time + 1.2; }
    }
    if ((mission.finished || mission.failed) && endShownAt && time >= endShownAt) {
      state = 'ended';
      endShownAt = 0;
      showEnd();
    }
    if (plane.buffet > 0.45 && time > stallBeepTimer) {
      audio.stallBeep();
      stallBeepTimer = time + 0.55;
    }
  } else if (state === 'title') {
    plane.propAngle += dt * 2.2; // idle tick-over on the apron
  }

  audio.update(plane.rpm, plane.airspeed, state === 'flying' && mission.fuel > 0);

  updateCamera(dt);
  const ctx = renderer.ctx;
  renderer.drawSky();
  const ringStates = RINGS.map((_, i) =>
    i < mission.nextRing ? 'done' : i === mission.nextRing ? 'next' : 'todo');
  drawWorld(renderer, time, ringStates);
  if (!(state === 'flying' && cameraMode === 'cockpit')) {
    drawPlane(renderer, plane, time);
  } else {
    drawPlane(renderer, plane, time, { cockpit: true });
  }
  renderer.flush();

  if (state === 'flying' || state === 'ended') {
    if (cameraMode === 'cockpit' && state === 'flying') {
      drawCockpit(ctx, renderer.w, renderer.h, plane, mission);
    }
    drawHud(ctx, renderer.w, renderer.h, renderer, plane, mission, time,
      { cockpit: cameraMode === 'cockpit' });
  }
  if (shotParam) window.__shotReady = true;
}

if (shotParam) stageShot(Number(shotParam));
requestAnimationFrame(frame);
