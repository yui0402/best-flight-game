// hud.js — everything drawn over the 3D view: heading tape, speed and
// altitude tapes, attitude ball, engine/fuel/airframe bars, minimap,
// target marker, message flashes, and the cockpit dashboard with its
// six lit gauges.
//
// Units are aviation-flavoured (knots, feet) because that is what the
// instruments of a little mail plane would say. The layout keeps the
// centre of the screen clear for the ring you are aiming at.

import { clamp, lerp, DEG } from './render3d.js';
import { RINGS, RUNWAY, heightAt } from './world.js';

const CREAM = '#fff3dd';
const AMBER = '#ffbe78';
const GOLD = '#ffd24d';
const TEAL = '#54d6cd';
const RED = '#ff5a4d';
const GREEN = '#7de08a';
const PANEL = 'rgba(14,20,36,0.58)';
const PANEL_EDGE = 'rgba(255,210,150,0.38)';

const KT = 1.94384;   // m/s -> knots
const FT = 3.28084;   // m -> feet

function panel(ctx, x, y, w, h, r = 8) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  ctx.fillStyle = PANEL;
  ctx.fill();
  ctx.strokeStyle = PANEL_EDGE;
  ctx.lineWidth = 1;
  ctx.stroke();
}

function text(ctx, str, x, y, size, colour, align = 'left', weight = 600) {
  ctx.font = `${weight} ${size}px "Segoe UI", "Helvetica Neue", Arial, sans-serif`;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.fillStyle = 'rgba(8,10,18,0.55)';
  ctx.fillText(str, x + 1, y + 1.5);
  ctx.fillStyle = colour;
  ctx.fillText(str, x, y);
}

export function formatTime(seconds) {
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

// --- minimap (island baked once) ----------------------------------------------

let minimapBase = null;
function bakeMinimap() {
  const S = 220, EXT = 2450;
  const c = document.createElement('canvas');
  c.width = S; c.height = S;
  const g = c.getContext('2d');
  const img = g.createImageData(S, S);
  for (let py = 0; py < S; py++) {
    for (let px = 0; px < S; px++) {
      const x = (px / S * 2 - 1) * EXT;
      const z = (py / S * 2 - 1) * EXT;
      const h = heightAt(x, z);
      let r, gg, b;
      if (h < -4) { r = 24; gg = 62; b = 88; }
      else if (h < 0.5) { r = 52; gg = 116; b = 128; }
      else if (h < 3) { r = 218; gg = 194; b = 146; }
      else if (h < 110) { r = 94; gg = 150; b = 82; }
      else if (h < 195) { r = 126; gg = 152; b = 90; }
      else { r = 166; gg = 150; b = 120; }
      const i = (py * S + px) * 4;
      img.data[i] = r; img.data[i + 1] = gg; img.data[i + 2] = b; img.data[i + 3] = 235;
    }
  }
  g.putImageData(img, 0, 0);
  minimapBase = c;
}

function drawMinimap(ctx, x, y, size, plane, mission, time) {
  if (!minimapBase) bakeMinimap();
  const EXT = 2450;
  const toMap = (wx, wz) => [
    x + ((wx / EXT) * 0.5 + 0.5) * size,
    y + ((wz / EXT) * 0.5 + 0.5) * size,
  ];
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(x, y, size, size, 10);
  ctx.clip();
  ctx.drawImage(minimapBase, x, y, size, size);
  // Runway.
  const [rx1, ry1] = toMap(RUNWAY.cx, RUNWAY.cz - RUNWAY.length / 2);
  const [rx2, ry2] = toMap(RUNWAY.cx, RUNWAY.cz + RUNWAY.length / 2);
  ctx.strokeStyle = '#f2ead8';
  ctx.lineWidth = 3;
  ctx.beginPath(); ctx.moveTo(rx1, ry1); ctx.lineTo(rx2, ry2); ctx.stroke();
  // Rings.
  RINGS.forEach((ring, i) => {
    const [mx, my] = toMap(ring.pos[0], ring.pos[2]);
    const isNext = i === mission.ringIndex;
    const passed = i < mission.ringIndex;
    ctx.beginPath();
    ctx.arc(mx, my, isNext ? 5 + Math.sin(time * 5) * 1.4 : 3.4, 0, Math.PI * 2);
    ctx.fillStyle = passed ? GREEN : isNext ? GOLD : TEAL;
    ctx.fill();
    ctx.strokeStyle = 'rgba(10,14,24,0.8)';
    ctx.lineWidth = 1.2;
    ctx.stroke();
  });
  // The plane, as a heading arrow.
  const [px, py] = toMap(plane.pos[0], plane.pos[2]);
  ctx.translate(px, py);
  ctx.rotate(plane.heading);
  ctx.beginPath();
  ctx.moveTo(0, -8); ctx.lineTo(5.5, 6); ctx.lineTo(0, 3); ctx.lineTo(-5.5, 6);
  ctx.closePath();
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.strokeStyle = 'rgba(10,14,24,0.85)';
  ctx.lineWidth = 1.4;
  ctx.stroke();
  ctx.restore();
  ctx.beginPath();
  ctx.roundRect(x, y, size, size, 10);
  ctx.strokeStyle = PANEL_EDGE;
  ctx.lineWidth = 1;
  ctx.stroke();
  text(ctx, 'N', x + size / 2, y + 11, 12, CREAM, 'center', 800);
}

// --- tapes ----------------------------------------------------------------------

function drawHeadingTape(ctx, cx, y, w, headingDeg, targetBearingDeg) {
  panel(ctx, cx - w / 2, y, w, 34);
  ctx.save();
  ctx.beginPath();
  ctx.rect(cx - w / 2 + 2, y + 2, w - 4, 30);
  ctx.clip();
  const pxPerDeg = w / 130;
  const first = Math.floor((headingDeg - 65) / 10) * 10;
  for (let d = first; d <= headingDeg + 65; d += 10) {
    const x = cx + (d - headingDeg) * pxPerDeg;
    const norm = ((d % 360) + 360) % 360;
    const major = norm % 30 === 0;
    ctx.strokeStyle = 'rgba(255,243,221,0.85)';
    ctx.lineWidth = major ? 2 : 1;
    ctx.beginPath();
    ctx.moveTo(x, y + 26);
    ctx.lineTo(x, y + (major ? 16 : 20));
    ctx.stroke();
    if (major) {
      const label = { 0: 'N', 90: 'E', 180: 'S', 270: 'W' }[norm] || String(norm / 10).padStart(2, '0');
      text(ctx, label, x, y + 10, 12.5, norm % 90 === 0 ? GOLD : CREAM, 'center', 700);
    }
  }
  // Target bearing bug.
  let rel = ((targetBearingDeg - headingDeg + 540) % 360) - 180;
  const bugX = cx + clamp(rel, -63, 63) * pxPerDeg;
  ctx.beginPath();
  ctx.moveTo(bugX, y + 34);
  ctx.lineTo(bugX - 6, y + 25);
  ctx.lineTo(bugX + 6, y + 25);
  ctx.closePath();
  ctx.fillStyle = GOLD;
  ctx.fill();
  ctx.restore();
  // Current heading readout and caret.
  ctx.beginPath();
  ctx.moveTo(cx, y + 34); ctx.lineTo(cx - 7, y + 44); ctx.lineTo(cx + 7, y + 44);
  ctx.closePath();
  ctx.fillStyle = AMBER;
  ctx.fill();
  panel(ctx, cx - 30, y - 24, 60, 22, 5);
  text(ctx, `${String(Math.round(((headingDeg % 360) + 360) % 360)).padStart(3, '0')}°`,
    cx, y - 12.5, 15, CREAM, 'center', 800);
}

function drawTape(ctx, x, cy, h, value, opts) {
  const { label, unit, step, labelEvery, pxPerUnit, bands } = opts;
  panel(ctx, x, cy - h / 2, 74, h);
  ctx.save();
  ctx.beginPath();
  ctx.rect(x + 2, cy - h / 2 + 2, 70, h - 4);
  ctx.clip();
  if (bands) {
    for (const band of bands) {
      const yTop = cy - (band.to - value) * pxPerUnit;
      const yBot = cy - (band.from - value) * pxPerUnit;
      ctx.fillStyle = band.colour;
      ctx.fillRect(x + 64, yTop, 7, yBot - yTop);
    }
  }
  const range = h / 2 / pxPerUnit;
  const first = Math.floor((value - range) / step) * step;
  for (let v = first; v <= value + range; v += step) {
    if (v < 0) continue;
    const yy = cy - (v - value) * pxPerUnit;
    const major = Math.round(v) % labelEvery === 0;
    ctx.strokeStyle = 'rgba(255,243,221,0.8)';
    ctx.lineWidth = major ? 2 : 1;
    ctx.beginPath();
    ctx.moveTo(x + 52, yy);
    ctx.lineTo(x + (major ? 63 : 58), yy);
    ctx.stroke();
    if (major) text(ctx, String(Math.round(v)), x + 48, yy, 12.5, CREAM, 'right', 600);
  }
  ctx.restore();
  // Current value box.
  panel(ctx, x + 4, cy - 15, 66, 30, 5);
  text(ctx, String(Math.round(value)), x + 52, cy + 0.5, 19, '#ffffff', 'right', 800);
  text(ctx, unit, x + 58, cy + 0.5, 10.5, AMBER, 'left', 700);
  text(ctx, label, x + 37, cy - h / 2 - 13, 11.5, AMBER, 'center', 800);
}

// --- attitude ball ----------------------------------------------------------------

function drawAttitude(ctx, cx, cy, r, plane) {
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.clip();
  ctx.translate(cx, cy);
  ctx.rotate(-plane.roll);
  const pitchPx = clamp(plane.pitch / DEG, -40, 40) * (r / 34);
  const sky = ctx.createLinearGradient(0, -r * 1.6 + pitchPx, 0, pitchPx);
  sky.addColorStop(0, '#3d639b');
  sky.addColorStop(1, '#8fb4d8');
  ctx.fillStyle = sky;
  ctx.fillRect(-r * 1.6, -r * 1.6 + pitchPx, r * 3.2, r * 1.6);
  const gnd = ctx.createLinearGradient(0, pitchPx, 0, r * 1.6 + pitchPx);
  gnd.addColorStop(0, '#a9763f');
  gnd.addColorStop(1, '#6e4a26');
  ctx.fillStyle = gnd;
  ctx.fillRect(-r * 1.6, pitchPx, r * 3.2, r * 1.6);
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(-r * 1.6, pitchPx); ctx.lineTo(r * 1.6, pitchPx); ctx.stroke();
  ctx.lineWidth = 1.4;
  for (const deg of [-20, -10, 10, 20]) {
    const yy = pitchPx - deg * (r / 34);
    const half = deg % 20 === 0 ? r * 0.42 : r * 0.26;
    ctx.beginPath(); ctx.moveTo(-half, yy); ctx.lineTo(half, yy); ctx.stroke();
  }
  ctx.restore();
  // Fixed aircraft symbol and bezel.
  ctx.strokeStyle = GOLD;
  ctx.lineWidth = 3.4;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(cx - r * 0.62, cy); ctx.lineTo(cx - r * 0.2, cy); ctx.lineTo(cx - r * 0.2, cy + 5);
  ctx.moveTo(cx + r * 0.62, cy); ctx.lineTo(cx + r * 0.2, cy); ctx.lineTo(cx + r * 0.2, cy + 5);
  ctx.stroke();
  ctx.fillStyle = GOLD;
  ctx.beginPath(); ctx.arc(cx, cy, 3.4, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.strokeStyle = PANEL_EDGE;
  ctx.lineWidth = 2;
  ctx.stroke();
  // Roll pointer.
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(-plane.roll);
  ctx.beginPath();
  ctx.moveTo(0, -r + 2); ctx.lineTo(-5, -r + 11); ctx.lineTo(5, -r + 11);
  ctx.closePath();
  ctx.fillStyle = CREAM;
  ctx.fill();
  ctx.restore();
}

// --- bars ---------------------------------------------------------------------------

function drawBar(ctx, x, y, w, label, frac, colour, warn) {
  text(ctx, label, x, y + 1, 11, AMBER, 'left', 800);
  const bx = x + 52, bw = w - 52;
  ctx.beginPath();
  ctx.roundRect(bx, y - 6, bw, 12, 6);
  ctx.fillStyle = 'rgba(10,14,24,0.62)';
  ctx.fill();
  ctx.strokeStyle = PANEL_EDGE;
  ctx.lineWidth = 1;
  ctx.stroke();
  const fw = Math.max(0, Math.min(1, frac)) * (bw - 4);
  if (fw > 2) {
    ctx.beginPath();
    ctx.roundRect(bx + 2, y - 4, fw, 8, 4);
    ctx.fillStyle = warn ? RED : colour;
    ctx.fill();
  }
}

// --- main HUD ------------------------------------------------------------------------

export function drawHUD(ctx, cam, plane, mission, view) {
  const { w, h } = cam;
  const headingDeg = plane.heading / DEG;
  const targetBearingDeg = view.target.bearing / DEG;

  // Score block, top-left.
  panel(ctx, 16, 16, 196, 86);
  text(ctx, 'SCORE', 30, 34, 11, AMBER, 'left', 800);
  text(ctx, mission.score.toLocaleString('en-GB'), 30, 58, 27, '#ffffff', 'left', 800);
  text(ctx, formatTime(mission.elapsed), 198, 34, 15, CREAM, 'right', 700);
  // Ring pips.
  for (let i = 0; i < RINGS.length; i++) {
    const x = 36 + i * 21, y = 86;
    ctx.beginPath();
    ctx.arc(x, y, 6.5, 0, Math.PI * 2);
    if (i < mission.ringIndex) { ctx.fillStyle = GREEN; ctx.fill(); }
    else if (i === mission.ringIndex) {
      ctx.fillStyle = GOLD; ctx.fill();
      ctx.strokeStyle = '#fff3dd'; ctx.lineWidth = 1.6; ctx.stroke();
    } else {
      ctx.strokeStyle = TEAL; ctx.lineWidth = 2; ctx.stroke();
    }
  }

  drawHeadingTape(ctx, w / 2, 40, Math.min(460, w * 0.42), headingDeg, targetBearingDeg);
  text(ctx, view.objective, w / 2, 98, 16.5, CREAM, 'center', 700);

  const mapSize = view.cockpit ? 132 : 168;
  drawMinimap(ctx, w - mapSize - 16, 16, mapSize, plane, mission, view.time);

  if (!view.cockpit) {
    const tapeH = Math.min(330, h * 0.46);
    drawTape(ctx, 16, h * 0.52, tapeH, plane.speed * KT, {
      label: 'AIRSPEED', unit: 'kt', step: 10, labelEvery: 20, pxPerUnit: 2.1,
      bands: [
        { from: 0, to: 53, colour: 'rgba(255,90,77,0.85)' },
        { from: 58, to: 140, colour: 'rgba(125,224,138,0.8)' },
        { from: 140, to: 175, colour: 'rgba(255,210,77,0.85)' },
      ],
    });
    drawTape(ctx, w - 90, h * 0.52, tapeH, Math.max(0, plane.pos[1] * FT), {
      label: 'ALTITUDE', unit: 'ft', step: 100, labelEvery: 200, pxPerUnit: 0.30,
    });
    // Vertical speed readout under the altitude tape.
    const vsi = Math.round(plane.vy * FT * 60 / 50) * 50;
    panel(ctx, w - 90, h * 0.52 + tapeH / 2 + 8, 74, 26, 6);
    text(ctx, `${vsi > 0 ? '+' : ''}${vsi}`, w - 53, h * 0.52 + tapeH / 2 + 21.5, 13.5,
      Math.abs(vsi) > 900 ? RED : CREAM, 'center', 700);

    drawAttitude(ctx, 118, h - 104, 56, plane);
    panel(ctx, 196, h - 160, 238, 92);
    drawBar(ctx, 212, h - 138, 206, 'THR', plane.throttle, AMBER, false);
    drawBar(ctx, 212, h - 114, 206, 'FUEL', mission.fuel / 100,
      mission.fuel < 18 ? RED : TEAL, mission.fuel < 18);
    drawBar(ctx, 212, h - 90, 206, 'HULL', 1 - mission.damage / 100,
      mission.damage > 55 ? RED : GREEN, mission.damage > 55);
  }

  // Target marker, clamped to the screen edge when off-view.
  drawTargetMarker(ctx, cam, plane, mission, view);

  // Centre message flash.
  if (mission.message && view.time < mission.message.until) {
    const remain = mission.message.until - view.time;
    const alpha = clamp(Math.min(remain / 0.5, 1), 0, 1);
    ctx.save();
    ctx.globalAlpha = alpha;
    text(ctx, mission.message.text, w / 2, h * 0.27, 40, '#ffffff', 'center', 800);
    if (mission.message.sub) {
      text(ctx, mission.message.sub, w / 2, h * 0.27 + 34, 16.5, AMBER, 'center', 600);
    }
    ctx.restore();
  }

  // Stall warning.
  if (plane.stalled && !plane.onGround && Math.sin(view.time * 9) > -0.2) {
    panel(ctx, w / 2 - 74, h * 0.40, 148, 42, 8);
    text(ctx, 'STALL', w / 2, h * 0.40 + 22, 26, RED, 'center', 800);
  }

  // Nose reference marker.
  if (!view.cockpit) {
    ctx.strokeStyle = 'rgba(255,243,221,0.75)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(w / 2 - 16, h / 2); ctx.lineTo(w / 2 - 5, h / 2);
    ctx.moveTo(w / 2 + 5, h / 2); ctx.lineTo(w / 2 + 16, h / 2);
    ctx.moveTo(w / 2, h / 2 - 5); ctx.lineTo(w / 2, h / 2 + 5);
    ctx.stroke();
  }
}

function drawTargetMarker(ctx, cam, plane, mission, view) {
  const target = view.target;
  const p = cam.project(target.pos);
  const margin = 54;
  let x, y, offscreen = false;
  if (p && p.x > margin && p.x < cam.w - margin && p.y > 120 && p.y < cam.h - margin) {
    x = p.x; y = p.y;
  } else {
    // Direction to target in camera space, clamped to an ellipse.
    const c = cam.toCam(target.pos);
    let dx = c[0], dy = -c[1];
    if (c[2] < 0) { dx = -dx; dy = cam.h * 0.4; }
    const ang = Math.atan2(dy, dx);
    x = cam.w / 2 + Math.cos(ang) * (cam.w / 2 - margin - 30);
    y = cam.h / 2 + Math.sin(ang) * (cam.h / 2 - margin - 46);
    y = clamp(y, 130, cam.h - margin);
    offscreen = true;
  }
  const colour = target.isRing ? GOLD : GREEN;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(Math.PI / 4);
  ctx.strokeStyle = colour;
  ctx.lineWidth = 2.6;
  const s = offscreen ? 9 : 12;
  ctx.strokeRect(-s, -s, s * 2, s * 2);
  ctx.restore();
  const distLabel = target.dist >= 1000
    ? `${(target.dist / 1000).toFixed(1)} km`
    : `${Math.round(target.dist)} m`;
  const label = target.isRing ? `RING ${mission.ringIndex + 1}` : 'HOME';
  text(ctx, label, x, y - 30, 12, colour, 'center', 800);
  text(ctx, distLabel, x, y + 30, 13, CREAM, 'center', 700);
}

// --- cockpit dashboard -----------------------------------------------------------------

function gauge(ctx, cx, cy, r, label) {
  const bezel = ctx.createRadialGradient(cx - r * 0.3, cy - r * 0.3, r * 0.2, cx, cy, r * 1.12);
  bezel.addColorStop(0, '#4a505c');
  bezel.addColorStop(0.8, '#262b34');
  bezel.addColorStop(1, '#14181f');
  ctx.beginPath(); ctx.arc(cx, cy, r * 1.1, 0, Math.PI * 2);
  ctx.fillStyle = bezel; ctx.fill();
  ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2);
  const face = ctx.createRadialGradient(cx, cy - r * 0.4, r * 0.1, cx, cy, r);
  face.addColorStop(0, '#232a36');
  face.addColorStop(1, '#10141c');
  ctx.fillStyle = face; ctx.fill();
  ctx.strokeStyle = 'rgba(255,214,150,0.35)';
  ctx.lineWidth = 1.2;
  ctx.stroke();
  if (label) text(ctx, label, cx, cy + r * 0.62, r * 0.24, AMBER, 'center', 800);
}

function needle(ctx, cx, cy, r, angle, colour = '#ffb347', width = 3) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(angle);
  ctx.beginPath();
  ctx.moveTo(0, r * 0.18);
  ctx.lineTo(0, -r * 0.82);
  ctx.strokeStyle = colour;
  ctx.lineWidth = width;
  ctx.lineCap = 'round';
  ctx.stroke();
  ctx.restore();
  ctx.beginPath(); ctx.arc(cx, cy, r * 0.11, 0, Math.PI * 2);
  ctx.fillStyle = '#d8dde6'; ctx.fill();
}

// value in [min,max] -> needle angle (240 degree sweep from -210..30 style)
function sweepAngle(value, min, max) {
  const t = clamp((value - min) / (max - min), 0, 1);
  return (-225 + t * 270) * DEG + Math.PI / 2;
}

function tickRing(ctx, cx, cy, r, min, max, step, labelEvery, format) {
  for (let v = min; v <= max + 0.001; v += step) {
    const a = sweepAngle(v, min, max) - Math.PI / 2;
    const major = Math.abs(v / labelEvery - Math.round(v / labelEvery)) < 0.001;
    const r1 = r * (major ? 0.78 : 0.86);
    ctx.strokeStyle = 'rgba(255,243,221,0.9)';
    ctx.lineWidth = major ? 2.2 : 1.1;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
    ctx.lineTo(cx + Math.cos(a) * r * 0.94, cy + Math.sin(a) * r * 0.94);
    ctx.stroke();
    if (major && format) {
      text(ctx, format(v), cx + Math.cos(a) * r * 0.60, cy + Math.sin(a) * r * 0.60,
        r * 0.26, CREAM, 'center', 700);
    }
  }
}

export function drawCockpit(ctx, cam, plane, mission, view) {
  const { w, h } = cam;
  const panelTop = h * 0.665;

  // A-pillars and glareshield.
  ctx.fillStyle = '#1d222c';
  ctx.beginPath();
  ctx.moveTo(0, 0); ctx.lineTo(w * 0.038, 0); ctx.lineTo(w * 0.092, panelTop + 6); ctx.lineTo(0, panelTop + 40);
  ctx.closePath(); ctx.fill();
  ctx.beginPath();
  ctx.moveTo(w, 0); ctx.lineTo(w * 0.962, 0); ctx.lineTo(w * 0.908, panelTop + 6); ctx.lineTo(w, panelTop + 40);
  ctx.closePath(); ctx.fill();
  ctx.fillRect(0, 0, w, h * 0.028);

  // Main panel with a curved top edge.
  const grad = ctx.createLinearGradient(0, panelTop, 0, h);
  grad.addColorStop(0, '#333a47');
  grad.addColorStop(0.12, '#272e3a');
  grad.addColorStop(1, '#171c25');
  ctx.beginPath();
  ctx.moveTo(0, h);
  ctx.lineTo(0, panelTop + 34);
  ctx.quadraticCurveTo(w * 0.5, panelTop - 26, w, panelTop + 34);
  ctx.lineTo(w, h);
  ctx.closePath();
  ctx.fillStyle = grad;
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,205,140,0.4)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(0, panelTop + 34);
  ctx.quadraticCurveTo(w * 0.5, panelTop - 26, w, panelTop + 34);
  ctx.stroke();

  const gy = panelTop + (h - panelTop) * 0.52;
  const gr = Math.min(74, (h - panelTop) * 0.36);
  const spacing = gr * 2.42;
  const startX = w / 2 - spacing * 2.5;

  // Airspeed.
  let cx = startX;
  gauge(ctx, cx, gy, gr, 'KNOTS');
  // Colour arcs.
  const arc = (from, to, colour) => {
    ctx.beginPath();
    ctx.arc(cx, gy, gr * 0.90, sweepAngle(from, 0, 160) - Math.PI / 2,
      sweepAngle(to, 0, 160) - Math.PI / 2);
    ctx.strokeStyle = colour; ctx.lineWidth = 5; ctx.stroke();
  };
  arc(0, 53, RED); arc(58, 140, GREEN); arc(140, 160, GOLD);
  tickRing(ctx, cx, gy, gr, 0, 160, 10, 20, (v) => String(v));
  needle(ctx, cx, gy, gr, sweepAngle(plane.speed * KT, 0, 160));

  // Attitude.
  cx += spacing;
  gauge(ctx, cx, gy, gr, null);
  ctx.save();
  ctx.beginPath(); ctx.arc(cx, gy, gr * 0.94, 0, Math.PI * 2); ctx.clip();
  ctx.translate(cx, gy);
  ctx.rotate(-plane.roll);
  const pitchPx = clamp(plane.pitch / DEG, -40, 40) * (gr / 30);
  ctx.fillStyle = '#4a7ab0';
  ctx.fillRect(-gr * 1.5, -gr * 1.5 + pitchPx, gr * 3, gr * 1.5);
  ctx.fillStyle = '#8a5c30';
  ctx.fillRect(-gr * 1.5, pitchPx, gr * 3, gr * 1.5);
  ctx.strokeStyle = '#fff';
  ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(-gr * 1.5, pitchPx); ctx.lineTo(gr * 1.5, pitchPx); ctx.stroke();
  ctx.restore();
  ctx.strokeStyle = GOLD;
  ctx.lineWidth = 3.2;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(cx - gr * 0.6, gy); ctx.lineTo(cx - gr * 0.18, gy);
  ctx.moveTo(cx + gr * 0.6, gy); ctx.lineTo(cx + gr * 0.18, gy);
  ctx.stroke();
  ctx.fillStyle = GOLD;
  ctx.beginPath(); ctx.arc(cx, gy, 3.2, 0, Math.PI * 2); ctx.fill();
  text(ctx, 'ATTITUDE', cx, gy + gr * 0.62, gr * 0.24, AMBER, 'center', 800);

  // Altimeter (100 ft needle, 1000 ft needle).
  cx += spacing;
  gauge(ctx, cx, gy, gr, 'ALTITUDE');
  tickRing(ctx, cx, gy, gr, 0, 10, 1, 1, (v) => String(v % 10));
  const altFt = Math.max(0, plane.pos[1] * FT);
  needle(ctx, cx, gy, gr * 0.62, sweepAngle((altFt / 1000) % 10, 0, 10), '#e8edf5', 4.5);
  needle(ctx, cx, gy, gr, sweepAngle((altFt % 1000) / 100, 0, 10));

  // Compass card.
  cx += spacing;
  gauge(ctx, cx, gy, gr, null);
  ctx.save();
  ctx.translate(cx, gy);
  ctx.rotate(-plane.heading);
  for (let d = 0; d < 360; d += 30) {
    const a = d * DEG - Math.PI / 2;
    const label = { 0: 'N', 90: 'E', 180: 'S', 270: 'W' }[d] || String(d / 10);
    text(ctx, label, Math.cos(a) * gr * 0.66, Math.sin(a) * gr * 0.66,
      gr * 0.27, d % 90 === 0 ? GOLD : CREAM, 'center', 800);
    ctx.strokeStyle = 'rgba(255,243,221,0.85)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(Math.cos(a) * gr * 0.84, Math.sin(a) * gr * 0.84);
    ctx.lineTo(Math.cos(a) * gr * 0.94, Math.sin(a) * gr * 0.94);
    ctx.stroke();
  }
  ctx.restore();
  ctx.beginPath();
  ctx.moveTo(cx, gy - gr * 0.98);
  ctx.lineTo(cx - 6, gy - gr * 0.80);
  ctx.lineTo(cx + 6, gy - gr * 0.80);
  ctx.closePath();
  ctx.fillStyle = GOLD;
  ctx.fill();
  // Little aeroplane symbol in the middle.
  ctx.strokeStyle = CREAM;
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  ctx.moveTo(cx, gy - gr * 0.30); ctx.lineTo(cx, gy + gr * 0.30);
  ctx.moveTo(cx - gr * 0.34, gy - gr * 0.02); ctx.lineTo(cx + gr * 0.34, gy - gr * 0.02);
  ctx.moveTo(cx - gr * 0.18, gy + gr * 0.26); ctx.lineTo(cx + gr * 0.18, gy + gr * 0.26);
  ctx.stroke();

  // RPM.
  cx += spacing;
  gauge(ctx, cx, gy, gr, 'RPM x100');
  tickRing(ctx, cx, gy, gr, 0, 30, 5, 10, (v) => String(v));
  needle(ctx, cx, gy, gr, sweepAngle(plane.rpm * 26, 0, 30));

  // Fuel.
  cx += spacing;
  gauge(ctx, cx, gy, gr, 'FUEL');
  tickRing(ctx, cx, gy, gr, 0, 100, 25, 50, (v) => (v === 0 ? 'E' : v === 50 ? '1/2' : 'F'));
  needle(ctx, cx, gy, gr, sweepAngle(mission.fuel, 0, 100),
    mission.fuel < 18 ? RED : '#ffb347');

  // Warning lamps above the gauges.
  const lamps = [
    { label: 'STALL', on: plane.stalled && !plane.onGround, colour: RED },
    { label: 'FUEL', on: mission.fuel < 18, colour: '#ffb347' },
    { label: 'MAIL', on: mission.ringIndex < RINGS.length, colour: '#ffb347' },
    { label: 'GEAR', on: true, colour: GREEN },
  ];
  const lampY = panelTop + 26;
  lamps.forEach((lamp, i) => {
    const lx = w / 2 + (i - 1.5) * 104;
    ctx.beginPath();
    ctx.roundRect(lx - 44, lampY - 13, 88, 26, 6);
    ctx.fillStyle = lamp.on ? lamp.colour : 'rgba(20,26,38,0.9)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,220,170,0.4)';
    ctx.lineWidth = 1;
    ctx.stroke();
    text(ctx, lamp.label, lx, lampY + 1, 13,
      lamp.on ? '#1c1408' : 'rgba(200,190,165,0.5)', 'center', 800);
  });

  // Yoke silhouette, bottom centre, turning with roll input feel.
  ctx.save();
  ctx.translate(w / 2, h + 26);
  ctx.rotate(clamp(plane.roll, -0.7, 0.7) * 0.55);
  ctx.strokeStyle = '#10141c';
  ctx.lineWidth = 17;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.arc(0, 0, 92, Math.PI * 1.12, Math.PI * 1.88);
  ctx.stroke();
  ctx.lineWidth = 15;
  ctx.beginPath();
  ctx.moveTo(-88, -34); ctx.lineTo(-30, 6);
  ctx.moveTo(88, -34); ctx.lineTo(30, 6);
  ctx.stroke();
  ctx.restore();
  ctx.beginPath();
  ctx.arc(w / 2, h + 6, 27, 0, Math.PI * 2);
  ctx.fillStyle = '#1a2029';
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,205,140,0.35)';
  ctx.lineWidth = 1.4;
  ctx.stroke();
  text(ctx, 'SC', w / 2, h + 7, 15, AMBER, 'center', 800);
}

// Soft vignette to seat the image.
export function drawVignette(ctx, w, h) {
  const g = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.52,
    w / 2, h / 2, Math.max(w, h) * 0.78);
  g.addColorStop(0, 'rgba(10,12,24,0)');
  g.addColorStop(1, 'rgba(10,12,24,0.30)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
}
