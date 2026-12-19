// world.js — the archipelago: seeded terrain, sea, runway, buildings,
// trees, delivery rings and clouds.
//
// Everything is generated from one seed, so the island is identical on
// every load and in every screenshot. Terrain colours and sun shading are
// baked once at startup; per frame we only cull and hand polygons to the
// batch. heightAt() is the single source of truth shared by the visuals
// and the flight physics, including the flattened runway bench.

import {
  vadd, vsub, vscale, vcross, vnorm, clamp, lerp, shade, faceNormal, SUN_DIR,
} from './render3d.js';

// --- deterministic random + value noise -------------------------------------

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const rng = mulberry32(20261219);

function hash2(ix, iz) {
  let h = Math.imul(ix, 374761393) + Math.imul(iz, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

function smooth(t) { return t * t * (3 - 2 * t); }

function valueNoise(x, z) {
  const ix = Math.floor(x), iz = Math.floor(z);
  const fx = x - ix, fz = z - iz;
  const a = hash2(ix, iz), b = hash2(ix + 1, iz);
  const c = hash2(ix, iz + 1), d = hash2(ix + 1, iz + 1);
  const ux = smooth(fx), uz = smooth(fz);
  return lerp(lerp(a, b, ux), lerp(c, d, ux), uz);
}

function fbm(x, z, octaves) {
  let sum = 0, amp = 0.5, freq = 1, norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += amp * valueNoise(x * freq, z * freq);
    norm += amp;
    amp *= 0.5;
    freq *= 2.03;
  }
  return sum / norm;
}

// --- island height field ------------------------------------------------------

// Main island plus three islets. cx/cz centre, r radius, h height scale.
const ISLANDS = [
  { cx: 0, cz: 0, r: 1260, h: 1.0 },
  { cx: -1780, cz: -980, r: 430, h: 0.34 },
  { cx: 1520, cz: -1420, r: 540, h: 0.46 },
  { cx: 1900, cz: 980, r: 400, h: 0.30 },
  { cx: -1560, cz: 1380, r: 480, h: 0.38 },
];

function rawHeight(x, z) {
  let h = -14; // sea floor
  for (const isl of ISLANDS) {
    const dx = x - isl.cx, dz = z - isl.cz;
    const dist = Math.hypot(dx, dz);
    // Wobble the shoreline with low-frequency noise.
    const wobble = (fbm(x * 0.0009 + isl.cx * 0.01, z * 0.0009, 3) - 0.5) * 0.34;
    const d = dist / isl.r + wobble;
    if (d >= 1.15) continue;
    const profile = Math.pow(Math.max(0, 1 - d * d), 1.32);
    const ridge = 1 - Math.abs(2 * fbm(x * 0.0019 + 7.3, z * 0.0019 - 2.1, 4) - 1);
    const detail = fbm(x * 0.006, z * 0.006, 3);
    // Push the high ground toward the north-east of the main island.
    const peakBias = isl.h === 1
      ? 1 + 0.38 * Math.exp(-(((x - 280) ** 2) + ((z + 380) ** 2)) / (2 * 620 * 620))
      : 1;
    const islandH = profile * (88 + 128 * ridge * ridge + 30 * detail) * isl.h * peakBias - 6;
    h = Math.max(h, islandH);
  }
  return h;
}

// --- runway -------------------------------------------------------------------

export const RUNWAY = {
  cx: 880, cz: 420,          // centre
  length: 460, width: 30,
  elev: 14,
  heading: 0,                // north
};
const RW_HALF_L = RUNWAY.length / 2;
const RW_HALF_W = RUNWAY.width / 2;

function runwayBlend(x, z) {
  // 1 on the strip, easing to 0 across a generous bench so the airfield
  // sits in the hillside instead of floating on a cliff.
  const dx = Math.max(0, Math.abs(x - RUNWAY.cx) - RW_HALF_W);
  const dz = Math.max(0, Math.abs(z - RUNWAY.cz) - RW_HALF_L);
  const outside = Math.hypot(dx, dz);
  const t = clamp(1 - outside / 175, 0, 1);
  return smooth(t);
}

export function heightAt(x, z) {
  const raw = rawHeight(x, z);
  const b = runwayBlend(x, z);
  return b > 0 ? lerp(raw, RUNWAY.elev, b) : raw;
}

export function groundInfo(x, z) {
  const onStrip =
    Math.abs(x - RUNWAY.cx) <= RW_HALF_W + 4 &&
    Math.abs(z - RUNWAY.cz) <= RW_HALF_L + 6;
  const y = heightAt(x, z);
  if (onStrip) return { y: RUNWAY.elev, kind: 'runway' };
  if (y <= 0.4) return { y: 0, kind: 'sea' };
  return { y, kind: 'land' };
}

// Where a run begins: south end of the strip, facing north.
export const START = {
  x: RUNWAY.cx, y: RUNWAY.elev, z: RUNWAY.cz + RW_HALF_L - 55, heading: 0,
};

// --- terrain mesh (baked colours) ----------------------------------------------

const GRID_EXTENT = 2340;
const GRID_STEP = 52;
const GRID_N = Math.round((GRID_EXTENT * 2) / GRID_STEP); // cells per side

function terrainColour(h, slope, jitter) {
  // Height-and-slope palette, warm in the evening light.
  let c;
  if (h < -3) c = [30, 84, 104];            // deep shallows
  else if (h < 0.5) c = [88, 142, 138];     // lagoon sand
  else if (h < 3) c = [228, 204, 154];      // beach
  else if (h < 34) c = [114, 170, 88];      // low meadow
  else if (h < 110) c = [92, 150, 80];      // green slopes
  else if (h < 195) c = [126, 152, 88];     // dry high grass
  else if (h < 260) c = [148, 134, 104];    // scrub and stone
  else c = [174, 164, 152];                 // bare summit
  if (slope > 0.55 && h > 4) c = [134, 120, 106];       // cliffs
  else if (slope > 0.38 && h > 42) c = [140, 132, 106];
  const j = 0.965 + jitter * 0.07;
  return [c[0] * j, c[1] * j, c[2] * j];
}

const terrainCells = [];
{
  const verts = [];
  for (let iz = 0; iz <= GRID_N; iz++) {
    for (let ix = 0; ix <= GRID_N; ix++) {
      const x = -GRID_EXTENT + ix * GRID_STEP;
      const z = -GRID_EXTENT + iz * GRID_STEP;
      verts.push([x, heightAt(x, z), z]);
    }
  }
  const at = (ix, iz) => verts[iz * (GRID_N + 1) + ix];
  for (let iz = 0; iz < GRID_N; iz++) {
    for (let ix = 0; ix < GRID_N; ix++) {
      const a = at(ix, iz), b = at(ix + 1, iz), c = at(ix + 1, iz + 1), d = at(ix, iz + 1);
      if (Math.max(a[1], b[1], c[1], d[1]) < -5.5) continue; // sea quad covers it
      const cx = (a[0] + c[0]) / 2, cz = (a[2] + c[2]) / 2;
      const mkTri = (p, q, r) => {
        const n = faceNormal([p, q, r]);
        const h = (p[1] + q[1] + r[1]) / 3;
        const slope = 1 - Math.abs(n[1]);
        const col = shade(terrainColour(h, slope, hash2(ix * 3 + (p === a ? 0 : 1), iz * 3)), n);
        return { pts: [p, q, r], color: col };
      };
      terrainCells.push({ cx, cz, tris: [mkTri(a, b, c), mkTri(a, c, d)] });
    }
  }
}

export function emitTerrain(batch, cam) {
  const fwd = cam.basis.fwd;
  for (const cell of terrainCells) {
    const dx = cell.cx - cam.pos[0], dz = cell.cz - cam.pos[2];
    const distSq = dx * dx + dz * dz;
    if (distSq > 2750 * 2750) continue;
    // Skip cells well behind the camera (keep nearby ones for banking views).
    if (distSq > 260 * 260 && dx * fwd[0] + dz * fwd[2] < -140) continue;
    for (const tri of cell.tris) batch.push(tri.pts, tri.color);
  }
}

// --- sea ------------------------------------------------------------------------

export function emitSea(batch, cam, time) {
  const deep = shade([22, 76, 106], [0, 1, 0]);
  // A grid of quads centred on the camera, so distance fog grades across
  // the water instead of flattening one giant polygon to haze colour.
  const CELL = 450, HALF = 13;
  const cx = Math.round(cam.pos[0] / CELL) * CELL;
  const cz = Math.round(cam.pos[2] / CELL) * CELL;
  for (let i = -HALF; i < HALF; i++) {
    for (let j = -HALF; j < HALF; j++) {
      const x0 = cx + i * CELL, z0 = cz + j * CELL;
      batch.push([
        [x0, 0, z0], [x0 + CELL, 0, z0],
        [x0 + CELL, 0, z0 + CELL], [x0, 0, z0 + CELL],
      ], deep);
    }
  }
  // Sun glitter path: a warm translucent streak toward the sun azimuth,
  // gently shimmering. It sells the golden hour on the water.
  const az = Math.atan2(SUN_DIR[0], -SUN_DIR[2]);
  const dir = [Math.sin(az), 0, -Math.cos(az)];
  const side = [dir[2], 0, -dir[0]];
  const shimmer = 0.095 + 0.028 * Math.sin(time * 1.7);
  for (let i = 0; i < 3; i++) {
    const near = 260 + i * 950, far = near + 1150;
    const wNear = 190 + i * 260, wFar = wNear + 340;
    const cN = vadd([cam.pos[0], 0.25, cam.pos[2]], vscale(dir, near));
    const cF = vadd([cam.pos[0], 0.25, cam.pos[2]], vscale(dir, far));
    batch.push([
      vadd(cN, vscale(side, -wNear)), vadd(cN, vscale(side, wNear)),
      vadd(cF, vscale(side, wFar)), vadd(cF, vscale(side, -wFar)),
    ], [255, 186, 116], { alpha: shimmer * (1 - i * 0.24), noFog: true });
  }
}

// --- runway, apron, lights -------------------------------------------------------

const ASPHALT = [62, 64, 70];
const CONCRETE = [148, 146, 140];
const PAINT = [240, 238, 230];

function flatQuad(batch, cx, cy, cz, hx, hz, colour, opts) {
  batch.pushLit([
    [cx - hx, cy, cz - hz], [cx + hx, cy, cz - hz],
    [cx + hx, cy, cz + hz], [cx - hx, cy, cz + hz],
  ], colour, opts);
}

export function emitRunway(batch, time) {
  const { cx, cz, elev } = RUNWAY;
  const y = elev + 0.14;
  // Shoulder and strip.
  flatQuad(batch, cx, y - 0.05, cz, RW_HALF_W + 7, RW_HALF_L + 10, [128, 124, 112]);
  flatQuad(batch, cx, y, cz, RW_HALF_W, RW_HALF_L, ASPHALT);
  // Apron and taxiway toward the hangar (east side).
  flatQuad(batch, cx + 78, y - 0.04, cz + 96, 52, 44, CONCRETE);
  flatQuad(batch, cx + 40, y - 0.03, cz + 96, 26, 7, CONCRETE);
  // Edge lines.
  flatQuad(batch, cx - RW_HALF_W + 1.1, y + 0.03, cz, 0.55, RW_HALF_L - 4, PAINT);
  flatQuad(batch, cx + RW_HALF_W - 1.1, y + 0.03, cz, 0.55, RW_HALF_L - 4, PAINT);
  // Centreline dashes.
  for (let z = cz - RW_HALF_L + 26; z < cz + RW_HALF_L - 20; z += 34) {
    flatQuad(batch, cx, y + 0.03, z, 0.7, 8.5, PAINT);
  }
  // Threshold piano keys at both ends.
  for (const endSign of [-1, 1]) {
    const z0 = cz + endSign * (RW_HALF_L - 13);
    for (let i = -3; i <= 3; i++) {
      if (i === 0) continue;
      flatQuad(batch, cx + i * 3.6, y + 0.03, z0, 1.15, 9, PAINT);
    }
    // Touchdown-zone bars.
    const z1 = cz + endSign * (RW_HALF_L - 62);
    flatQuad(batch, cx - 6.5, y + 0.03, z1, 1.6, 11, PAINT);
    flatQuad(batch, cx + 6.5, y + 0.03, z1, 1.6, 11, PAINT);
  }
  // Edge lights, gently pulsing amber.
  const glow = 0.75 + 0.25 * Math.sin(time * 2.4);
  const lamp = [255 * glow + 40, 190 * glow + 30, 90];
  for (let z = cz - RW_HALF_L; z <= cz + RW_HALF_L; z += 46) {
    for (const s of [-1, 1]) {
      const lx = cx + s * (RW_HALF_W + 3.2);
      batch.pushBox(lx, elev + 0.55, z, 0.45, 0.55, 0.45, 0,
        { top: lamp, side: lamp, end: lamp });
    }
  }
  // PAPI lights beside the south threshold: two white, two red = on glidepath.
  const papiZ = cz + RW_HALF_L - 74;
  const papiCols = [[255, 244, 220], [255, 244, 220], [255, 70, 55], [255, 70, 55]];
  for (let i = 0; i < 4; i++) {
    const col = papiCols[i];
    batch.pushBox(cx - RW_HALF_W - 9 - i * 4.4, elev + 0.7, papiZ, 1.1, 0.7, 0.8, 0,
      { top: col, side: col, end: col });
  }
}

// --- buildings -------------------------------------------------------------------

function prismRoof(batch, cx, cy, cz, hx, hz, rise, colour) {
  // Gabled roof, ridge along z.
  const a = [cx - hx, cy, cz - hz], b = [cx + hx, cy, cz - hz];
  const c = [cx + hx, cy, cz + hz], d = [cx - hx, cy, cz + hz];
  const r1 = [cx, cy + rise, cz - hz], r2 = [cx, cy + rise, cz + hz];
  batch.pushLit([a, r1, r2, d], colour);
  batch.pushLit([r1, b, c, r2], colour);
  batch.pushLit([a, b, r1], colour);
  batch.pushLit([c, d, r2], colour);
}

export function emitBuildings(batch, time) {
  const { cx, cz, elev } = RUNWAY;
  // Hangar east of the apron, big door facing the strip.
  const hx = cx + 118, hz = cz + 96;
  batch.pushBox(hx, elev + 7, hz, 21, 7, 27, 0,
    { top: [150, 92, 66], side: [196, 178, 152], end: [186, 166, 140] });
  prismRoof(batch, hx, elev + 14, hz, 22.5, 28.5, 6.5, [138, 76, 58]);
  batch.pushLit([
    [hx - 21.2, elev + 0.2, hz - 17], [hx - 21.2, elev + 0.2, hz + 17],
    [hx - 21.2, elev + 11.5, hz + 17], [hx - 21.2, elev + 11.5, hz - 17],
  ], [74, 82, 92]);
  // Mail crates and barrels on the apron.
  const crateCols = [[176, 132, 84], [150, 110, 70], [196, 152, 96]];
  for (let i = 0; i < 7; i++) {
    const px = cx + 52 + (i % 3) * 6.5, pz = cz + 66 + Math.floor(i / 3) * 7;
    batch.pushBox(px, elev + 1.5, pz, 2.4, 1.5, 2.4, i * 0.4,
      { top: crateCols[i % 3], side: crateCols[(i + 1) % 3], end: crateCols[i % 3] });
  }
  // Control tower with a glass cab and a blinking beacon.
  const tx = cx + 92, tz = cz - 128;
  batch.pushBox(tx, elev + 11, tz, 4.6, 11, 4.6, 0,
    { top: [210, 198, 178], side: [202, 188, 166], end: [192, 178, 156] });
  batch.pushBox(tx, elev + 24.5, tz, 6.4, 2.6, 6.4, 0,
    { top: [70, 84, 96], side: [96, 150, 172], end: [84, 136, 160] });
  batch.pushBox(tx, elev + 28, tz, 7.2, 0.8, 7.2, 0,
    { top: [120, 66, 52], side: [110, 60, 48], end: [110, 60, 48] });
  const beaconOn = Math.sin(time * 2.6) > 0.25;
  const beacon = beaconOn ? [255, 80, 60] : [120, 44, 36];
  batch.pushBox(tx, elev + 30.4, tz, 0.9, 1.1, 0.9, 0,
    { top: beacon, side: beacon, end: beacon });
  // Fuel shed and a windsock that streams with the evening breeze.
  batch.pushBox(cx + 66, elev + 3.2, cz - 60, 8, 3.2, 6, 0.2,
    { top: [110, 116, 120], side: [168, 160, 144], end: [158, 150, 134] });
  const wx = cx - RW_HALF_W - 16, wz = cz + 40;
  batch.pushBox(wx, elev + 5, wz, 0.28, 5, 0.28, 0,
    { top: [220, 220, 220], side: [200, 200, 200], end: [200, 200, 200] });
  const sockDir = [0.82, -0.10 + 0.05 * Math.sin(time * 3.1), 0.45];
  const sockBase = [wx, elev + 9.6, wz];
  const sockTip = vadd(sockBase, vscale(vnorm(sockDir), 7.5));
  const sockSide = vscale(vnorm(vcross(sockDir, [0, 1, 0])), 1.15);
  batch.pushLit([
    vadd(sockBase, sockSide), vsub(sockBase, sockSide), sockTip,
  ], [244, 122, 44]);

  // Village on the south coast: whitewashed houses, terracotta roofs.
  const houses = [
    [-330, 1010], [-268, 1052], [-205, 1006], [-150, 1064], [-96, 1018],
    [-372, 1088], [-232, 1120], [-120, 1112], [-300, 950], [-176, 946],
  ];
  houses.forEach(([px, pz], i) => {
    const gy = Math.max(2, heightAt(px, pz));
    const w = 9 + (i % 3) * 2.5, d = 8 + (i % 4) * 1.6, hgt = 4.5 + (i % 3);
    const yaw = (i * 0.37) % 1.2 - 0.6;
    batch.pushBox(px, gy + hgt / 2, pz, w / 2, hgt / 2, d / 2, yaw,
      { top: [236, 228, 210], side: [240, 232, 214], end: [228, 218, 198] });
    // Roof as a shallow pyramid cap (rotated with the house).
    const c = Math.cos(yaw), s = Math.sin(yaw);
    const corner = (lx, lz) => [px + lx * c + lz * s, gy + hgt, pz - lx * s + lz * c];
    const apex = [px, gy + hgt + 3.4, pz];
    const cs = [corner(-w / 2 - 0.8, -d / 2 - 0.8), corner(w / 2 + 0.8, -d / 2 - 0.8),
      corner(w / 2 + 0.8, d / 2 + 0.8), corner(-w / 2 - 0.8, d / 2 + 0.8)];
    for (let k = 0; k < 4; k++) {
      batch.pushLit([cs[k], cs[(k + 1) % 4], apex], [178, 92, 64]);
    }
  });

  // Lighthouse on the west point, red and white bands.
  const lx = -1135, lz = -318;
  const baseY = Math.max(3, heightAt(lx, lz));
  const bands = [[240, 238, 232], [206, 64, 52], [240, 238, 232], [206, 64, 52]];
  for (let i = 0; i < 4; i++) {
    const r = 6.4 - i * 0.75;
    batch.pushBox(lx, baseY + 5 + i * 9.5, lz, r * 0.72, 4.9, r * 0.72, Math.PI / 4,
      { top: bands[i], side: bands[i], end: bands[i] });
  }
  batch.pushBox(lx, baseY + 45.5, lz, 3.4, 2.6, 3.4, 0,
    { top: [60, 64, 72], side: [255, 226, 150], end: [255, 214, 130] });
  batch.pushBox(lx, baseY + 49.6, lz, 4.1, 1.2, 4.1, 0,
    { top: [52, 56, 64], side: [52, 56, 64], end: [52, 56, 64] });
}

// --- trees ------------------------------------------------------------------------

const trees = [];
{
  let placed = 0, guard = 0;
  while (placed < 1100 && guard++ < 14000) {
    const x = (rng() * 2 - 1) * 2100;
    const z = (rng() * 2 - 1) * 2100;
    const h = heightAt(x, z);
    if (h < 3.5 || h > 118) continue;
    const slope = Math.abs(heightAt(x + 14, z) - h) + Math.abs(heightAt(x, z + 14) - h);
    if (slope > 13) continue;
    if (runwayBlend(x, z) > 0.02) continue;
    trees.push({
      x, y: h, z,
      scale: 0.8 + rng() * 0.9,
      tint: rng(),
      lean: (rng() - 0.5) * 0.14,
    });
    placed++;
  }
}

const TREE_GREENS = [[52, 104, 58], [66, 122, 62], [44, 92, 62], [84, 132, 66]];

export function emitTrees(batch, cam) {
  for (const t of trees) {
    const dx = t.x - cam.pos[0], dz = t.z - cam.pos[2];
    const distSq = dx * dx + dz * dz;
    if (distSq > 1150 * 1150) continue;
    const s = t.scale;
    const trunkH = 3.2 * s, canopyH = 11.5 * s, r = 3.6 * s;
    const apex = [t.x + t.lean * canopyH, t.y + trunkH + canopyH, t.z];
    const baseY = t.y + trunkH;
    const green = TREE_GREENS[(t.tint * 4) | 0];
    // Three-sided cone canopy; winding gives each face its own shading.
    for (let k = 0; k < 3; k++) {
      const a1 = (k / 3) * Math.PI * 2 + t.tint * 2.1;
      const a2 = ((k + 1) / 3) * Math.PI * 2 + t.tint * 2.1;
      batch.pushLit([
        [t.x + Math.cos(a1) * r, baseY, t.z + Math.sin(a1) * r],
        [t.x + Math.cos(a2) * r, baseY, t.z + Math.sin(a2) * r],
        apex,
      ], green);
    }
    batch.pushLit([
      [t.x - 0.5 * s, t.y, t.z], [t.x + 0.5 * s, t.y, t.z],
      [t.x + 0.35 * s, baseY + 1, t.z], [t.x - 0.35 * s, baseY + 1, t.z],
    ], [96, 72, 52]);
  }
}

// --- delivery rings -----------------------------------------------------------------

export const RING_RADIUS = 17;

// The evening circuit: north up the coast, around the island, home from
// the east. Heights vary so the run mixes climbs, descents and low passes.
export const RINGS = [
  { pos: [880, 122, -430] },
  { pos: [430, 168, -985] },
  { pos: [-380, 238, -885] },
  { pos: [-1090, 142, -295] },
  { pos: [-825, 188, 525] },
  { pos: [-185, 132, 1085] },
  { pos: [565, 208, 1025] },
  { pos: [1185, 126, 255] },
];

// Ring facing: normal along the circuit direction through the ring.
for (let i = 0; i < RINGS.length; i++) {
  const prev = i === 0 ? [START.x, 90, START.z] : RINGS[i - 1].pos;
  const next = i === RINGS.length - 1
    ? [RUNWAY.cx, RUNWAY.elev + 40, RUNWAY.cz + 320]
    : RINGS[i + 1].pos;
  RINGS[i].normal = vnorm(vsub(next, prev));
  RINGS[i].u = vnorm(vcross([0, 1, 0], RINGS[i].normal));
  RINGS[i].v = vcross(RINGS[i].normal, RINGS[i].u);
}

// state: 'next' | 'upcoming' | 'passed'
export function emitRing(batch, ring, state, time) {
  const pulse = 0.5 + 0.5 * Math.sin(time * 3.2);
  let colour, alpha;
  if (state === 'next') { colour = [255, 196 + pulse * 40, 64]; alpha = 1; }
  else if (state === 'passed') { colour = [110, 220, 150]; alpha = 0.30; }
  else { colour = [84, 214, 205]; alpha = 0.55; }
  const SEG = 20, TUBE = 5, tubeR = state === 'next' ? 1.35 : 1.05;
  const ringPoint = (a, b) => {
    const centre = vadd(ring.pos,
      vadd(vscale(ring.u, Math.cos(a) * RING_RADIUS),
        vscale(ring.v, Math.sin(a) * RING_RADIUS)));
    const radial = vadd(vscale(ring.u, Math.cos(a)), vscale(ring.v, Math.sin(a)));
    return vadd(centre,
      vadd(vscale(radial, Math.cos(b) * tubeR), vscale(ring.normal, Math.sin(b) * tubeR)));
  };
  for (let i = 0; i < SEG; i++) {
    const a1 = (i / SEG) * Math.PI * 2, a2 = ((i + 1) / SEG) * Math.PI * 2;
    for (let j = 0; j < TUBE; j++) {
      const b1 = (j / TUBE) * Math.PI * 2, b2 = ((j + 1) / TUBE) * Math.PI * 2;
      const quad = [ringPoint(a1, b1), ringPoint(a2, b1), ringPoint(a2, b2), ringPoint(a1, b2)];
      // Emissive: shade lightly so the tube still reads as round.
      const n = faceNormal(quad);
      const lit = 0.78 + 0.34 * Math.max(0, n[0] * SUN_DIR[0] + n[1] * SUN_DIR[1] + n[2] * SUN_DIR[2]);
      batch.push(quad,
        [Math.min(255, colour[0] * lit), Math.min(255, colour[1] * lit), Math.min(255, colour[2] * lit)],
        { alpha });
    }
  }
  if (state === 'next') {
    // Light pillar so the target reads from across the island.
    const groundY = Math.max(0, heightAt(ring.pos[0], ring.pos[2]));
    const top = ring.pos[1] + RING_RADIUS + 26;
    for (let i = 0; i < 8; i++) {
      const a1 = (i / 8) * Math.PI * 2, a2 = ((i + 1) / 8) * Math.PI * 2;
      const r = 2.6;
      batch.push([
        [ring.pos[0] + Math.cos(a1) * r, groundY, ring.pos[2] + Math.sin(a1) * r],
        [ring.pos[0] + Math.cos(a2) * r, groundY, ring.pos[2] + Math.sin(a2) * r],
        [ring.pos[0] + Math.cos(a2) * r, top, ring.pos[2] + Math.sin(a2) * r],
        [ring.pos[0] + Math.cos(a1) * r, top, ring.pos[2] + Math.sin(a1) * r],
      ], [255, 205, 92], { alpha: 0.13 + 0.05 * pulse, noFog: true });
    }
  }
}

// --- clouds ---------------------------------------------------------------------------

export const CLOUDS = [];
{
  for (let i = 0; i < 34; i++) {
    const puffs = [];
    const n = 5 + ((rng() * 5) | 0);
    for (let j = 0; j < n; j++) {
      puffs.push({
        dx: (rng() - 0.5) * 380,
        dy: (rng() - 0.5) * 56,
        dz: (rng() - 0.5) * 170,
        r: 44 + rng() * 88,
      });
    }
    CLOUDS.push({
      pos: [(rng() * 2 - 1) * 2600, 430 + rng() * 330, (rng() * 2 - 1) * 2600],
      puffs,
    });
  }
}
