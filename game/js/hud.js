// hud.js — flight instruments over the 3D view: heading tape, speed and
// altitude tapes, attitude ball, throttle/fuel/damage, score, minimap,
// next-ring marker, centre messages, and the cockpit dashboard.

import { headingDeg } from './aircraft.js';
import { heightAt, RINGS, RUNWAY, WORLD_SIZE } from './world.js';

const AMBER = '#ffc46e';
const CREAM = '#f3ead8';
const DIM = 'rgba(243,234,216,0.55)';
const PANEL = 'rgba(16,18,34,0.58)';
const LINE = 'rgba(255,196,110,0.45)';

function panel(ctx, x, y, w, h, r = 10) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  ctx.fillStyle = PANEL;
  ctx.fill();
  ctx.strokeStyle = LINE;
  ctx.lineWidth = 1;
  ctx.stroke();
}

function label(ctx, text, x, y, size = 12, color = DIM, align = 'center') {
  ctx.font = `600 ${size}px "Segoe UI", system-ui, sans-serif`;
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x, y);
}

function readout(ctx, text, x, y, size = 26, color = CREAM, align = 'center') {
  ctx.font = `700 ${size}px "Consolas", "SF Mono", monospace`;
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x, y);
}

function headingTape(ctx, w, heading) {
  const tw = Math.min(460, w * 0.44), x = (w - tw) / 2, y = 16;
  panel(ctx, x, y, tw, 44);
  ctx.save();
  ctx.beginPath(); ctx.roundRect(x + 4, y + 4, tw - 8, 36, 8); ctx.clip();
  const pxPerDeg = tw / 90;
  const names = { 0: 'N', 45: 'NE', 90: 'E', 135: 'SE', 180: 'S', 225: 'SW', 270: 'W', 315: 'NW' };
  for (let d = -60; d <= 60; d += 5) {
    const deg = ((Math.round(heading / 5) * 5 + d) % 360 + 360) % 360;
    const sx = w / 2 + (deg - heading + (deg - heading > 180 ? -360 : deg - heading < -180 ? 360 : 0)) * pxPerDeg;
    if (sx < x + 8 || sx > x + tw - 8) continue;
    const major = deg % 45 === 0;
    ctx.strokeStyle = major ? AMBER : DIM;
    ctx.lineWidth = major ? 2 : 1;
    ctx.beginPath();
    ctx.moveTo(sx, y + 30); ctx.lineTo(sx, y + (major ? 20 : 25));
    ctx.stroke();
    if (major) label(ctx, names[deg], sx, y + 13, 13, AMBER);
    else if (deg % 30 === 0) label(ctx, String(deg / 10).padStart(2, '0'), sx, y + 13, 11, DIM);
  }
  ctx.restore();
  ctx.beginPath();
  ctx.moveTo(w / 2 - 7, y + 44); ctx.lineTo(w / 2 + 7, y + 44); ctx.lineTo(w / 2, y + 35);
  ctx.closePath(); ctx.fillStyle = AMBER; ctx.fill();
  readout(ctx, String(Math.round(heading) % 360).padStart(3, '0') + '°', w / 2, y + 60, 17, AMBER);
}

function tape(ctx, x, y, value, step, format, title, unit) {
  const tw = 96, th = 190;
  panel(ctx, x, y, tw, th);
  label(ctx, title, x + tw / 2, y + 16, 11);
  ctx.save();
  ctx.beginPath(); ctx.roundRect(x + 4, y + 26, tw - 8, th - 58, 8); ctx.clip();
  const pxPer = 44 / step;
  const base = Math.round(value / step) * step;
  for (let d = -3; d <= 3; d++) {
    const v = base + d * step;
    if (v < 0 && title !== 'ALT FT') continue;
    const sy = y + th / 2 - (v - value) * pxPer;
    ctx.strokeStyle = DIM; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(x + 10, sy); ctx.lineTo(x + 26, sy); ctx.stroke();
    label(ctx, format(v), x + 58, sy, 13, DIM);
  }
  ctx.restore();
  panel(ctx, x + 8, y + th / 2 - 17, tw - 16, 34, 7);
  readout(ctx, format(Math.round(value)), x + tw / 2, y + th / 2 + 1, 21, AMBER);
  label(ctx, unit, x + tw / 2, y + th - 14, 11);
}

function attitudeBall(ctx, cx, cy, r, pitch, roll) {
  ctx.save();
  ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.clip();
  ctx.translate(cx, cy);
  ctx.rotate(-roll);
  const pitchPx = Math.max(-r, Math.min(r, pitch * r * 1.5));
  ctx.translate(0, pitchPx);
  ctx.fillStyle = '#5d84b8'; ctx.fillRect(-r * 1.6, -r * 2.2, r * 3.2, r * 2.2);
  ctx.fillStyle = '#8a6a48'; ctx.fillRect(-r * 1.6, 0, r * 3.2, r * 2.2);
  ctx.strokeStyle = CREAM; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(-r * 1.6, 0); ctx.lineTo(r * 1.6, 0); ctx.stroke();
  ctx.lineWidth = 1;
  for (const d of [-20, -10, 10, 20]) {
    const yy = -d * r / 38;
    ctx.beginPath(); ctx.moveTo(-r * 0.32, yy); ctx.lineTo(r * 0.32, yy); ctx.stroke();
  }
  ctx.restore();
  ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.strokeStyle = LINE; ctx.lineWidth = 1.5; ctx.stroke();
  // fixed aircraft symbol
  ctx.strokeStyle = AMBER; ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(cx - r * 0.62, cy); ctx.lineTo(cx - r * 0.2, cy); ctx.lineTo(cx - r * 0.2, cy + 6);
  ctx.moveTo(cx + r * 0.62, cy); ctx.lineTo(cx + r * 0.2, cy); ctx.lineTo(cx + r * 0.2, cy + 6);
  ctx.stroke();
  ctx.fillStyle = AMBER;
  ctx.beginPath(); ctx.arc(cx, cy, 3, 0, Math.PI * 2); ctx.fill();
}

function bar(ctx, x, y, w, frac, color, title, valueText) {
  label(ctx, title, x, y, 11, DIM, 'left');
  readout(ctx, valueText, x + w, y, 13, CREAM, 'right');
  ctx.beginPath(); ctx.roundRect(x, y + 10, w, 9, 4);
  ctx.fillStyle = 'rgba(255,255,255,0.13)'; ctx.fill();
  ctx.beginPath(); ctx.roundRect(x, y + 10, Math.max(0, Math.min(1, frac)) * w, 9, 4);
  ctx.fillStyle = color; ctx.fill();
}

let minimapImg = null;
function buildMinimap() {
  const S = 220;
  const c = document.createElement('canvas');
  c.width = S; c.height = S;
  const g = c.getContext('2d');
  const img = g.createImageData(S, S);
  for (let py = 0; py < S; py++) {
    for (let px = 0; px < S; px++) {
      const x = (px / S - 0.5) * WORLD_SIZE;
      const z = (py / S - 0.5) * WORLD_SIZE;
      const h = heightAt(x, z);
      let col;
      if (h < 0) col = [30, 78, 98];
      else if (h < 4) col = [216, 190, 140];
      else if (h < 90) col = [92, 140, 72];
      else if (h < 230) col = [74, 118, 64];
      else col = [140, 128, 116];
      const i = (py * S + px) * 4;
      img.data[i] = col[0]; img.data[i + 1] = col[1]; img.data[i + 2] = col[2]; img.data[i + 3] = 235;
    }
  }
  g.putImageData(img, 0, 0);
  return c;
}

function minimap(ctx, x, y, size, plane, mission) {
  if (!minimapImg) minimapImg = buildMinimap();
  ctx.save();
  ctx.beginPath(); ctx.arc(x + size / 2, y + size / 2, size / 2, 0, Math.PI * 2); ctx.clip();
  ctx.drawImage(minimapImg, x, y, size, size);
  const toMap = (wx, wz) => [
    x + (wx / WORLD_SIZE + 0.5) * size,
    y + (wz / WORLD_SIZE + 0.5) * size,
  ];
  // runway
  const [rx1, rz1] = toMap(RUNWAY.x, RUNWAY.z - RUNWAY.length / 2);
  const [rx2, rz2] = toMap(RUNWAY.x, RUNWAY.z + RUNWAY.length / 2);
  ctx.strokeStyle = '#f3ead8'; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.moveTo(rx1, rz1); ctx.lineTo(rx2, rz2); ctx.stroke();
  // rings
  RINGS.forEach((ring, i) => {
    const [mx, mz] = toMap(ring.pos[0], ring.pos[2]);
    ctx.beginPath(); ctx.arc(mx, mz, i === mission.nextRing ? 6 : 4, 0, Math.PI * 2);
    ctx.fillStyle = i < mission.nextRing ? '#6fe08c' : i === mission.nextRing ? '#ffb040' : 'rgba(180,230,240,0.8)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(10,10,20,0.6)'; ctx.lineWidth = 1; ctx.stroke();
  });
  // plane
  const [px, pz] = toMap(plane.pos[0], plane.pos[2]);
  ctx.translate(px, pz);
  ctx.rotate(-plane.yaw);
  ctx.beginPath();
  ctx.moveTo(0, -9); ctx.lineTo(6, 7); ctx.lineTo(0, 3.5); ctx.lineTo(-6, 7);
  ctx.closePath();
  ctx.fillStyle = '#fff'; ctx.fill();
  ctx.strokeStyle = '#c6342c'; ctx.lineWidth = 1.6; ctx.stroke();
  ctx.restore();
  ctx.beginPath(); ctx.arc(x + size / 2, y + size / 2, size / 2, 0, Math.PI * 2);
  ctx.strokeStyle = LINE; ctx.lineWidth = 1.5; ctx.stroke();
  label(ctx, 'N', x + size / 2, y + 11, 12, AMBER);
}

function ringMarker(ctx, w, h, renderer, mission, plane) {
  if (mission.nextRing >= RINGS.length) return;
  const ring = RINGS[mission.nextRing];
  const c = renderer.toCam(ring.pos);
  const dist = Math.hypot(ring.pos[0] - plane.pos[0], ring.pos[1] - plane.pos[1], ring.pos[2] - plane.pos[2]);
  let sx, sy, onScreen = false;
  if (c[2] > 1) {
    [sx, sy] = renderer.project(c);
    onScreen = sx > 40 && sx < w - 40 && sy > 40 && sy < h - 40;
  }
  if (!onScreen) {
    // clamp to an edge arrow pointing the way
    let dx = c[0], dy = -c[1];
    if (c[2] <= 1) { dx = -dx; dy = Math.abs(dy) + 0.4; }
    const ang = Math.atan2(dy, dx);
    sx = w / 2 + Math.cos(ang) * (w / 2 - 90);
    sy = h / 2 + Math.sin(ang) * (h / 2 - 90);
    ctx.save();
    ctx.translate(sx, sy); ctx.rotate(ang);
    ctx.beginPath();
    ctx.moveTo(16, 0); ctx.lineTo(-8, -11); ctx.lineTo(-8, 11); ctx.closePath();
    ctx.fillStyle = AMBER; ctx.fill();
    ctx.restore();
  } else {
    ctx.beginPath(); ctx.arc(sx, sy, 17, 0, Math.PI * 2);
    ctx.strokeStyle = AMBER; ctx.lineWidth = 2.5; ctx.stroke();
    ctx.beginPath(); ctx.arc(sx, sy, 3, 0, Math.PI * 2);
    ctx.fillStyle = AMBER; ctx.fill();
  }
  const altDelta = Math.round((ring.pos[1] - plane.pos[1]) * 3.281);
  label(ctx, `RING ${mission.nextRing + 1} · ${Math.round(dist)} m · ${altDelta >= 0 ? '+' : ''}${altDelta} ft`,
    sx, sy + 34, 13, AMBER);
}

export function drawHud(ctx, w, h, renderer, plane, mission, time, opts = {}) {
  const heading = headingDeg(plane);
  const knots = plane.airspeed * 1.944;
  const altFt = Math.max(0, plane.pos[1] - 0) * 3.281;
  const aglFt = Math.max(0, plane.pos[1] - Math.max(0, heightAt(plane.pos[0], plane.pos[2]))) * 3.281;

  headingTape(ctx, w, heading);
  tape(ctx, 18, h / 2 - 95, knots, 20, (v) => String(v), 'AIRSPEED', 'KNOTS');
  tape(ctx, w - 114, h / 2 - 95, altFt, 200, (v) => String(v), 'ALT FT', `AGL ${Math.round(aglFt)}`);
  if (!opts.cockpit) attitudeBall(ctx, w / 2, h - 108, 62, plane.pitch, plane.roll);
  minimap(ctx, w - 196, 16, 178, plane, mission);
  ringMarker(ctx, w, h, renderer, mission, plane);

  // bottom-left: engine and airframe
  const bx = 18, by = h - 148;
  panel(ctx, bx, by, 232, 130);
  bar(ctx, bx + 16, by + 24, 200, plane.throttle, '#ffb040', 'THROTTLE',
    `${Math.round(plane.throttle * 100)}%`);
  bar(ctx, bx + 16, by + 66, 200, mission.fuel, mission.fuel < 0.18 ? '#ff6a55' : '#7fd08a',
    'FUEL', `${Math.round(mission.fuel * 100)}%`);
  bar(ctx, bx + 16, by + 108, 200, 1 - mission.damage,
    mission.damage > 0.6 ? '#ff6a55' : '#8fc7e8', 'AIRFRAME',
    `${Math.round((1 - mission.damage) * 100)}%`);

  // bottom-right: mission
  const mx = w - 250, my = h - 148;
  panel(ctx, mx, my, 232, 130);
  label(ctx, 'SCORE', mx + 16, my + 26, 11, DIM, 'left');
  readout(ctx, String(mission.score), mx + 216, my + 27, 24, AMBER, 'right');
  label(ctx, 'RINGS', mx + 16, my + 62, 11, DIM, 'left');
  readout(ctx, `${Math.min(mission.nextRing, RINGS.length)} / ${RINGS.length}`, mx + 216, my + 63, 20, CREAM, 'right');
  label(ctx, 'TIME', mx + 16, my + 98, 11, DIM, 'left');
  const t = Math.max(0, mission.elapsed);
  readout(ctx, `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`,
    mx + 216, my + 99, 20, CREAM, 'right');

  // stall warning
  if (plane.buffet > 0.3 && Math.sin(time * 9) > -0.2) {
    panel(ctx, w / 2 - 92, h * 0.3, 184, 46, 10);
    readout(ctx, '⚠ STALL', w / 2, h * 0.3 + 24, 24, '#ff7a5c');
  }
  // centre message
  if (mission.message && time < mission.messageUntil) {
    const fade = Math.min(1, (mission.messageUntil - time) / 0.6);
    ctx.globalAlpha = fade;
    panel(ctx, w / 2 - 210, h * 0.2, 420, 54, 12);
    readout(ctx, mission.message, w / 2, h * 0.2 + 28, 23, AMBER);
    ctx.globalAlpha = 1;
  }
  // objective line under the heading tape
  const objective = mission.nextRing < RINGS.length
    ? `Deliver through ring ${mission.nextRing + 1} of ${RINGS.length}`
    : 'All rings delivered — land on the strip and stop';
  label(ctx, objective, w / 2, 96, 15, 'rgba(243,234,216,0.85)');
}

// Cockpit dashboard: glareshield and four round gauges over the 3D nose.
export function drawCockpit(ctx, w, h, plane, mission) {
  const dashY = h * 0.78;
  const grad = ctx.createLinearGradient(0, dashY - 60, 0, h);
  grad.addColorStop(0, 'rgba(24,22,30,0)');
  grad.addColorStop(0.35, 'rgba(24,22,30,0.92)');
  grad.addColorStop(1, '#14121c');
  ctx.fillStyle = grad;
  ctx.fillRect(0, dashY - 60, w, h - dashY + 60);
  // windscreen pillars
  ctx.fillStyle = 'rgba(20,18,26,0.9)';
  ctx.beginPath();
  ctx.moveTo(0, 0); ctx.lineTo(w * 0.055, 0); ctx.lineTo(w * 0.16, dashY); ctx.lineTo(0, dashY);
  ctx.closePath(); ctx.fill();
  ctx.beginPath();
  ctx.moveTo(w, 0); ctx.lineTo(w * 0.945, 0); ctx.lineTo(w * 0.84, dashY); ctx.lineTo(w, dashY);
  ctx.closePath(); ctx.fill();

  const gauges = [
    { title: 'KNOTS', value: plane.airspeed * 1.944, max: 160, fmt: (v) => Math.round(v) },
    { title: 'ALT FT', value: plane.pos[1] * 3.281, max: 5000, fmt: (v) => Math.round(v) },
    { title: 'HDG', value: headingDeg(plane), max: 360, fmt: (v) => String(Math.round(v) % 360).padStart(3, '0') },
    { title: 'RPM', value: plane.rpm * 26, max: 28, fmt: (v) => (v / 10).toFixed(1) },
  ];
  const r = Math.min(64, h * 0.085);
  const totalW = gauges.length * (r * 2 + 26);
  let gx = w / 2 - totalW / 2 + r;
  const gy = dashY + (h - dashY) / 2 + 8;
  for (const g of gauges) {
    ctx.beginPath(); ctx.arc(gx, gy, r, 0, Math.PI * 2);
    ctx.fillStyle = '#1d1b28'; ctx.fill();
    ctx.strokeStyle = 'rgba(255,196,110,0.55)'; ctx.lineWidth = 2; ctx.stroke();
    for (let i = 0; i <= 10; i++) {
      const a = Math.PI * 0.75 + (i / 10) * Math.PI * 1.5;
      ctx.strokeStyle = DIM; ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(gx + Math.cos(a) * r * 0.78, gy + Math.sin(a) * r * 0.78);
      ctx.lineTo(gx + Math.cos(a) * r * 0.9, gy + Math.sin(a) * r * 0.9);
      ctx.stroke();
    }
    const frac = Math.max(0, Math.min(1, g.value / g.max));
    const na = Math.PI * 0.75 + frac * Math.PI * 1.5;
    ctx.strokeStyle = AMBER; ctx.lineWidth = 3.5;
    ctx.beginPath();
    ctx.moveTo(gx, gy);
    ctx.lineTo(gx + Math.cos(na) * r * 0.8, gy + Math.sin(na) * r * 0.8);
    ctx.stroke();
    ctx.fillStyle = CREAM;
    ctx.beginPath(); ctx.arc(gx, gy, 4, 0, Math.PI * 2); ctx.fill();
    label(ctx, g.title, gx, gy + r * 0.52, 11, DIM);
    readout(ctx, String(g.fmt(g.value)), gx, gy - r * 0.42, 16, CREAM);
    gx += r * 2 + 26;
  }
  label(ctx, `FUEL ${Math.round(mission.fuel * 100)}%`, w / 2, h - 16, 13,
    mission.fuel < 0.18 ? '#ff7a5c' : DIM);
}
