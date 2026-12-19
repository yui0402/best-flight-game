// world.js — the island: seeded terrain, sea, runway, delivery rings,
// trees, airfield buildings and clouds. Everything is generated in code;
// the same seed builds the same island every flight.

import { box, css, mix, norm, shade, SUN_DIR } from './render3d.js';

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const rand = mulberry32(20261219);
const perm = new Uint8Array(512);
{
  const p = [...Array(256).keys()];
  for (let i = 255; i > 0; i--) { const j = (rand() * (i + 1)) | 0; [p[i], p[j]] = [p[j], p[i]]; }
  for (let i = 0; i < 512; i++) perm[i] = p[i & 255];
}
function lattice(ix, iz) { return perm[(perm[ix & 255] + iz) & 255] / 255; }
function smooth(t) { return t * t * (3 - 2 * t); }
function valueNoise(x, z) {
  const ix = Math.floor(x), iz = Math.floor(z);
  const fx = smooth(x - ix), fz = smooth(z - iz);
  const a = lattice(ix, iz), b = lattice(ix + 1, iz);
  const c = lattice(ix, iz + 1), d = lattice(ix + 1, iz + 1);
  return a + (b - a) * fx + (c - a) * fz + (a - b - c + d) * fx * fz;
}
function fbm(x, z, octaves) {
  let sum = 0, amp = 0.5, freq = 1;
  for (let i = 0; i < octaves; i++) {
    sum += amp * valueNoise(x * freq, z * freq);
    amp *= 0.5; freq *= 2.03;
  }
  return sum;
}

export const WORLD_SIZE = 5400;
const N = 109; // grid points per side (50 m cells)
const CELL = WORLD_SIZE / (N - 1);

export const RUNWAY = {
  x: 140, z: 860, y: 26, yaw: 0, // strip runs north-south, land heading north
  length: 760, width: 46,
};
RUNWAY.start = [RUNWAY.x, RUNWAY.y, RUNWAY.z + RUNWAY.length / 2 - 60];

function rawHeight(x, z) {
  // Main island, peak to the north-west; a smaller sister island north-east.
  const dMain = Math.hypot(x + 250, z + 350) / 2050;
  const fallMain = Math.max(0, 1 - dMain * dMain);
  const hills = fbm(x / 620 + 7.3, z / 620 + 2.9, 5);
  const ridge = Math.pow(fbm(x / 1500 + 1.7, z / 1500 + 8.4, 3), 2.2);
  let h = -14 + fallMain * (46 + hills * 150 + ridge * 560);
  const dSis = Math.hypot(x - 1750, z + 1250) / 780;
  const fallSis = Math.max(0, 1 - dSis * dSis);
  h = Math.max(h, -14 + fallSis * (30 + fbm(x / 420 + 4.1, z / 420 + 6.6, 4) * 190));
  const dIslet = Math.hypot(x + 1650, z - 1150) / 430;
  const fallIslet = Math.max(0, 1 - dIslet * dIslet);
  h = Math.max(h, -14 + fallIslet * (16 + fbm(x / 300 + 9.2, z / 300 + 3.3, 3) * 70));
  return h;
}

function shapedHeight(x, z) {
  let h = rawHeight(x, z);
  // Flatten a capsule around the runway and apron.
  const dx = Math.abs(x - RUNWAY.x);
  const dz = Math.max(0, Math.abs(z - RUNWAY.z) - RUNWAY.length / 2);
  const dStrip = Math.hypot(Math.max(0, dx - 70), dz);
  const t = smooth(Math.min(1, Math.max(0, (dStrip - 40) / 300)));
  h = RUNWAY.y + (h - RUNWAY.y) * t;
  return h;
}

const heights = new Float32Array(N * N);
for (let iz = 0; iz < N; iz++) {
  for (let ix = 0; ix < N; ix++) {
    heights[iz * N + ix] = shapedHeight(-WORLD_SIZE / 2 + ix * CELL, -WORLD_SIZE / 2 + iz * CELL);
  }
}

export function heightAt(x, z) {
  const gx = (x + WORLD_SIZE / 2) / CELL;
  const gz = (z + WORLD_SIZE / 2) / CELL;
  if (gx < 0 || gz < 0 || gx > N - 1 || gz > N - 1) return -12;
  const ix = Math.min(N - 2, Math.floor(gx)), iz = Math.min(N - 2, Math.floor(gz));
  const fx = gx - ix, fz = gz - iz;
  const a = heights[iz * N + ix], b = heights[iz * N + ix + 1];
  const c = heights[(iz + 1) * N + ix], d = heights[(iz + 1) * N + ix + 1];
  return a + (b - a) * fx + (c - a) * fz + (a - b - c + d) * fx * fz;
}

export function onRunway(x, z, margin = 0) {
  return Math.abs(x - RUNWAY.x) <= RUNWAY.width / 2 + margin &&
    Math.abs(z - RUNWAY.z) <= RUNWAY.length / 2 + margin;
}

// Eight delivery rings around the island, in course order.
export const RINGS = [
  { pos: [140, 150, -60], yaw: 0 },
  { pos: [-420, 210, -760], yaw: -0.6 },
  { pos: [-1150, 300, -1150], yaw: -1.5 },
  { pos: [-1550, 190, -250], yaw: -2.6 },
  { pos: [-980, 130, 620], yaw: -3.6 },
  { pos: [-60, 110, 1280], yaw: -4.4 },
  { pos: [880, 170, 980], yaw: -5.3 },
  { pos: [760, 230, 60], yaw: -6.0 },
].map((r) => ({ ...r, radius: 27 }));

const trees = [];
{
  const tr = mulberry32(777);
  for (let i = 0; i < 2600 && trees.length < 1500; i++) {
    const x = (tr() - 0.5) * WORLD_SIZE * 0.92;
    const z = (tr() - 0.5) * WORLD_SIZE * 0.92;
    const h = heightAt(x, z);
    if (h < 5 || h > 210) continue;
    const slope = Math.abs(heightAt(x + 26, z) - h) + Math.abs(heightAt(x, z + 26) - h);
    if (slope > 15) continue;
    if (onRunway(x, z, 130)) continue;
    trees.push({ x, z, y: h, s: 0.8 + tr() * 0.9, tone: tr() });
  }
}

const clouds = [];
{
  const cr = mulberry32(4242);
  for (let i = 0; i < 46; i++) {
    const ang = cr() * Math.PI * 2;
    const dist = 700 + cr() * 2600;
    clouds.push({
      x: Math.cos(ang) * dist, z: Math.sin(ang) * dist,
      y: 640 + cr() * 360, size: 210 + cr() * 380, speed: 2 + cr() * 3,
    });
  }
}

function cloudSprite() {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 128;
  const g = c.getContext('2d');
  const cr = mulberry32(99);
  for (let i = 0; i < 26; i++) {
    const x = 34 + cr() * 188, y = 52 + cr() * 34, r = 20 + cr() * 34;
    const grad = g.createRadialGradient(x, y, 0, x, y, r);
    grad.addColorStop(0, 'rgba(255,244,230,0.55)');
    grad.addColorStop(0.7, 'rgba(255,232,214,0.28)');
    grad.addColorStop(1, 'rgba(255,232,214,0)');
    g.fillStyle = grad;
    g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
  }
  return c;
}
let cloudImg = null;

const LAND = {
  seabed: [38, 84, 96], shallow: [86, 150, 148], sand: [226, 198, 146],
  grass: [74, 136, 62], grassDry: [138, 148, 74], forest: [44, 94, 52],
  rock: [128, 116, 108], snow: [240, 242, 246],
};

function landColor(h, slope, x, z) {
  const n = valueNoise(x / 190 + 3.1, z / 190 + 8.8);
  if (h < -3) return LAND.seabed;
  if (h < 1.2) return mix(LAND.shallow, LAND.sand, (h + 3) / 4.2);
  if (h < 4) return LAND.sand;
  let base = mix(LAND.grass, LAND.grassDry, n);
  if (h > 60 && n > 0.42) base = mix(base, LAND.forest, 0.55);
  if (h > 210) base = mix(base, LAND.rock, Math.min(1, (h - 210) / 130));
  if (h > 380) base = mix(base, LAND.snow, Math.min(1, (h - 380) / 90));
  if (slope > 0.62) base = mix(base, LAND.rock, Math.min(0.85, (slope - 0.62) * 1.6));
  return base;
}

function drawTerrain(r) {
  const cam = r.cam.pos;
  const passes = [
    { step: 1, maxDist: 980 },
    { step: 2, maxDist: 2750 },
  ];
  for (const { step, maxDist } of passes) {
    const cell = CELL * step;
    const minIx = Math.max(0, Math.floor((cam[0] - maxDist + WORLD_SIZE / 2) / CELL));
    const maxIx = Math.min(N - 1 - step, Math.ceil((cam[0] + maxDist + WORLD_SIZE / 2) / CELL));
    const minIz = Math.max(0, Math.floor((cam[2] - maxDist + WORLD_SIZE / 2) / CELL));
    const maxIz = Math.min(N - 1 - step, Math.ceil((cam[2] + maxDist + WORLD_SIZE / 2) / CELL));
    for (let iz = minIz; iz <= maxIz; iz += step) {
      for (let ix = minIx; ix <= maxIx; ix += step) {
        const x0 = -WORLD_SIZE / 2 + ix * CELL;
        const z0 = -WORLD_SIZE / 2 + iz * CELL;
        const cx = x0 + cell / 2, cz = z0 + cell / 2;
        const dist = Math.hypot(cx - cam[0], cz - cam[2]);
        if (dist > maxDist) continue;
        if (step === 2 && dist < 900) continue; // fine pass covers the middle
        const h00 = heights[iz * N + ix], h10 = heights[iz * N + ix + step];
        const h01 = heights[(iz + step) * N + ix], h11 = heights[(iz + step) * N + ix + step];
        const hAvg = (h00 + h10 + h01 + h11) / 4;
        if (hAvg < -9) continue; // deep seabed hides under the sea plane
        const slope = Math.max(Math.abs(h10 - h00), Math.abs(h01 - h00)) / cell;
        const nrm = norm([-(h10 - h00) / cell, 1, -(h01 - h00) / cell]);
        const col = shade(landColor(hAvg, slope, cx, cz), nrm);
        const p00 = [x0, h00, z0], p10 = [x0 + cell, h10, z0];
        const p01 = [x0, h01, z0 + cell], p11 = [x0 + cell, h11, z0 + cell];
        r.poly([p00, p10, p11], col);
        r.poly([p00, p11, p01], col);
      }
    }
  }
}

function drawSea(r, time) {
  const S = 9000;
  const seaCol = shade([26, 92, 114], [0, 1, 0]);
  r.poly([[-S, 0, -S], [S, 0, -S], [S, 0, S], [-S, 0, S]], seaCol);
  // Sun glitter: twinkling points on the water toward the sun azimuth.
  const cam = r.cam.pos;
  const az = Math.atan2(-SUN_DIR[0], -SUN_DIR[2]);
  const gr = mulberry32(31337);
  for (let i = 0; i < 130; i++) {
    const dist = 260 + gr() * 2400;
    const spread = (gr() - 0.5) * 0.5;
    const a = az + spread;
    const x = cam[0] + Math.sin(a) * dist;
    const z = cam[2] - Math.cos(a) * dist;
    if (heightAt(x, z) > -1) continue;
    const tw = 0.5 + 0.5 * Math.sin(time * 2.6 + i * 1.7);
    r.glow([x, 0.6, z], 5 + gr() * 9, [255, 206, 140], 0.16 + 0.3 * tw);
  }
}

function drawRunway(r, time) {
  const { x, z, y, length: L, width: W } = RUNWAY;
  const top = y + 0.35;
  const asphalt = shade([52, 54, 60], [0, 1, 0]);
  r.poly([[x - W / 2, top, z - L / 2], [x + W / 2, top, z - L / 2],
          [x + W / 2, top, z + L / 2], [x - W / 2, top, z + L / 2]], asphalt);
  const paint = [238, 236, 228];
  // Centreline dashes
  for (let d = -L / 2 + 40; d < L / 2 - 40; d += 64) {
    r.poly([[x - 0.9, top + 0.06, z + d], [x + 0.9, top + 0.06, z + d],
            [x + 0.9, top + 0.06, z + d + 34], [x - 0.9, top + 0.06, z + d + 34]],
      shade(paint, [0, 1, 0]));
  }
  // Threshold bars at both ends
  for (const end of [-1, 1]) {
    for (let i = -3; i <= 3; i++) {
      if (i === 0) continue;
      const bx = x + i * 5.6;
      const bz = z + end * (L / 2 - 26);
      r.poly([[bx - 1.6, top + 0.06, bz - 15], [bx + 1.6, top + 0.06, bz - 15],
              [bx + 1.6, top + 0.06, bz + 15], [bx - 1.6, top + 0.06, bz + 15]],
        shade(paint, [0, 1, 0]));
    }
  }
  // Edge lights and threshold greens
  for (let d = -L / 2; d <= L / 2; d += 63) {
    for (const side of [-1, 1]) {
      r.glow([x + side * (W / 2 + 2.5), top + 1, z + d], 2.6, [255, 214, 130], 0.85);
    }
  }
  for (let i = -4; i <= 4; i++) {
    r.glow([x + i * 5.2, top + 1, z + L / 2 + 3], 2.8, [90, 255, 150], 0.9);
    r.glow([x + i * 5.2, top + 1, z - L / 2 - 3], 2.8, [255, 90, 80], 0.9);
  }
  // Apron + hangar + tower
  const apron = shade([96, 94, 90], [0, 1, 0]);
  r.poly([[x + W / 2, top, z + 120], [x + W / 2 + 130, top, z + 120],
          [x + W / 2 + 130, top, z + 330], [x + W / 2, top, z + 330]], apron);
  const hangarC = [x + W / 2 + 88, y, z + 190];
  box(r, [hangarC[0], y + 9, hangarC[2]], [34, 9, 24], 0,
    { top: [150, 84, 62], side: [196, 178, 158] });
  box(r, [hangarC[0], y + 20.5, hangarC[2]], [36, 2.6, 26], 0,
    { top: [120, 64, 48], side: [150, 84, 62] });
  const towerC = [x + W / 2 + 60, y, z + 300];
  box(r, [towerC[0], y + 13, towerC[2]], [7, 13, 7], 0,
    { top: [210, 204, 192], side: [188, 180, 166] });
  box(r, [towerC[0], y + 29, towerC[2]], [9.5, 3.4, 9.5], 0,
    { top: [70, 60, 54], side: [64, 96, 118] });
  const blink = (Math.sin(time * 2.4) > 0.4) ? 0.95 : 0.12;
  r.glow([towerC[0], y + 34.5, towerC[2]], 5, [255, 80, 70], blink);
  // Windsock
  const sock = [x - W / 2 - 26, y, z + 260];
  r.line(sock, [sock[0], y + 11, sock[2]], [230, 230, 230], 2);
  const wag = Math.sin(time * 3.1) * 0.16;
  r.poly([[sock[0], y + 11, sock[2]], [sock[0] + 7.5, y + 10.2 + wag, sock[2] + 1.6],
          [sock[0], y + 9.4, sock[2]]], shade([240, 120, 50], [0, 0, 1]));
}

function drawRing(r, ring, state, time) {
  const seg = 22;
  const tube = 1.15;
  const cy = Math.cos(ring.yaw), sy = Math.sin(ring.yaw);
  // Ring plane faces the course direction; local axes: right and up.
  const right = [cy, 0, -sy];
  const fwd = [-sy, 0, -cy];
  const pulse = state === 'next' ? 0.82 + 0.18 * Math.sin(time * 4.2) : 1;
  const base = state === 'next' ? [255, 176, 64]
    : state === 'done' ? [96, 220, 140] : [150, 216, 226];
  const pts = [];
  for (let i = 0; i < seg; i++) {
    const a = (i / seg) * Math.PI * 2;
    pts.push([
      ring.pos[0] + right[0] * Math.cos(a) * ring.radius,
      ring.pos[1] + Math.sin(a) * ring.radius,
      ring.pos[2] + right[2] * Math.cos(a) * ring.radius,
    ]);
  }
  for (let i = 0; i < seg; i++) {
    const a = pts[i], b = pts[(i + 1) % seg];
    const aF = [a[0] + fwd[0] * tube, a[1], a[2] + fwd[2] * tube];
    const bF = [b[0] + fwd[0] * tube, b[1], b[2] + fwd[2] * tube];
    const aB = [a[0] - fwd[0] * tube, a[1], a[2] - fwd[2] * tube];
    const bB = [b[0] - fwd[0] * tube, b[1], b[2] - fwd[2] * tube];
    const glowCol = base.map((v) => Math.min(255, v * pulse * 1.25));
    r.poly([aF, bF, bB, aB], glowCol, { alpha: state === 'done' ? 0.55 : 0.95 });
    // inner rim highlight
    const mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
    const inward = [ring.pos[0] - mid[0], ring.pos[1] - mid[1], ring.pos[2] - mid[2]];
    const il = Math.hypot(...inward) || 1;
    const aI = [a[0] + (inward[0] / il) * tube * 1.7, a[1] + (inward[1] / il) * tube * 1.7, a[2] + (inward[2] / il) * tube * 1.7];
    const bI = [b[0] + (inward[0] / il) * tube * 1.7, b[1] + (inward[1] / il) * tube * 1.7, b[2] + (inward[2] / il) * tube * 1.7];
    r.poly([a, b, bI, aI], glowCol, { alpha: state === 'done' ? 0.4 : 0.8 });
  }
  if (state === 'next') {
    // Light pillar so the target reads from across the island.
    const [px, py, pz] = ring.pos;
    const groundY = Math.max(0, heightAt(px, pz));
    r.poly([[px - 3, groundY, pz], [px + 3, groundY, pz], [px + 3, py + ring.radius, pz], [px - 3, py + ring.radius, pz]],
      [255, 190, 90], { alpha: 0.13, noFog: true });
    r.glow(ring.pos, ring.radius * 1.5, [255, 180, 80], 0.16 * pulse);
  }
}

function drawTrees(r) {
  const cam = r.cam.pos;
  for (const t of trees) {
    const dist = Math.hypot(t.x - cam[0], t.z - cam[2]);
    if (dist > 1450) continue;
    const hgt = 13 * t.s, rad = 4.6 * t.s;
    const green = mix([44, 96, 52], [86, 138, 66], t.tone);
    const apex = [t.x, t.y + hgt, t.z];
    const base = [[t.x - rad, t.y, t.z - rad], [t.x + rad, t.y, t.z - rad],
                  [t.x + rad, t.y, t.z + rad], [t.x - rad, t.y, t.z + rad]];
    for (let i = 0; i < 4; i++) {
      const a = base[i], b = base[(i + 1) % 4];
      const nrm = norm([(a[0] + b[0]) / 2 - t.x, rad * 0.55, (a[2] + b[2]) / 2 - t.z]);
      r.poly([a, b, apex], shade(green, nrm));
    }
  }
}

export function drawWorld(r, time, ringStates) {
  if (!cloudImg) cloudImg = cloudSprite();
  drawSea(r, time);
  drawTerrain(r);
  drawRunway(r, time);
  drawTrees(r);
  RINGS.forEach((ring, i) => drawRing(r, ring, ringStates[i], time));
  for (const c of clouds) {
    const x = c.x + ((time * c.speed) % 5600);
    const wrapped = x > 2800 ? x - 5600 : x;
    r.sprite([wrapped, c.y, c.z], c.size, cloudImg, 0.62);
  }
}
