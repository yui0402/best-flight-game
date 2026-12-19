// render3d.js — a small flat-shaded software 3D renderer on Canvas 2D.
//
// World axes: x east, y up, z south. Heading 0 faces north (-z) and grows
// clockwise seen from above, like a compass. Pitch is positive nose-up,
// roll is positive with the right wing down.
//
// The renderer collects world-space polygons into a batch, transforms them
// into camera space, clips them against the near plane, sorts far-to-near
// (painter's algorithm), applies distance fog and fills them. At this
// scene's scale (a few thousand low-poly facets) that is plenty fast and
// gives the crisp low-poly look the game is styled around.

export const DEG = Math.PI / 180;

// --- tiny vector helpers (plain [x, y, z] arrays) ---------------------------

export function v3(x, y, z) { return [x, y, z]; }
export function vadd(a, b) { return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]; }
export function vsub(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
export function vscale(a, s) { return [a[0] * s, a[1] * s, a[2] * s]; }
export function vdot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
export function vcross(a, b) {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}
export function vlen(a) { return Math.hypot(a[0], a[1], a[2]); }
export function vnorm(a) {
  const l = vlen(a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
}
export function vlerp(a, b, t) {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}
export function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
export function lerp(a, b, t) { return a + (b - a) * t; }

// Orthonormal basis for a heading/pitch/roll attitude.
// Returns { fwd, right, up } in world space.
export function attitudeBasis(heading, pitch, roll) {
  const sh = Math.sin(heading), ch = Math.cos(heading);
  const sp = Math.sin(pitch), cp = Math.cos(pitch);
  const sr = Math.sin(roll), cr = Math.cos(roll);
  const fwdH = [sh, 0, -ch];          // horizontal forward
  const rightH = [ch, 0, sh];         // horizontal right
  const fwd = [fwdH[0] * cp, sp, fwdH[2] * cp];
  const upPre = [-fwdH[0] * sp, cp, -fwdH[2] * sp]; // up before roll
  const right = [
    rightH[0] * cr - upPre[0] * sr,
    rightH[1] * cr - upPre[1] * sr,
    rightH[2] * cr - upPre[2] * sr,
  ];
  const up = [
    rightH[0] * sr + upPre[0] * cr,
    rightH[1] * sr + upPre[1] * cr,
    rightH[2] * sr + upPre[2] * cr,
  ];
  return { fwd, right, up };
}

// --- golden-hour light and atmosphere ---------------------------------------

// Sun low in the west-northwest: azimuth 286 deg, elevation 13 deg.
export const SUN_DIR = (() => {
  const az = 286 * DEG, el = 13 * DEG;
  return [Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el)];
})();

const AMBIENT = [0.44, 0.46, 0.54];        // cool sky fill
const SUN_TINT = [1.12, 0.84, 0.56];       // warm direct light
export const FOG_COLOR = [236, 182, 146];  // warm horizon haze
const FOG_DENSITY = 1 / 3400;

// Shade a base colour [r,g,b] (0-255) by a surface normal. A little
// wrap-around diffuse keeps upward faces warm instead of slate grey.
export function shade(base, normal) {
  const d = 0.22 + 0.78 * Math.max(0, vdot(normal, SUN_DIR));
  return [
    Math.min(255, base[0] * (AMBIENT[0] + d * SUN_TINT[0])),
    Math.min(255, base[1] * (AMBIENT[1] + d * SUN_TINT[1])),
    Math.min(255, base[2] * (AMBIENT[2] + d * SUN_TINT[2])),
  ];
}

// Face normal of a polygon (first three points), oriented by winding.
export function faceNormal(pts) {
  return vnorm(vcross(vsub(pts[1], pts[0]), vsub(pts[2], pts[0])));
}

function fogged(color, dist) {
  const f = Math.min(0.90, 1 - Math.exp(-dist * FOG_DENSITY));
  return [
    color[0] + (FOG_COLOR[0] - color[0]) * f,
    color[1] + (FOG_COLOR[1] - color[1]) * f,
    color[2] + (FOG_COLOR[2] - color[2]) * f,
  ];
}

function css(c, alpha) {
  return alpha === undefined || alpha >= 1
    ? `rgb(${c[0] | 0},${c[1] | 0},${c[2] | 0})`
    : `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${alpha})`;
}

// --- camera ------------------------------------------------------------------

export class Camera {
  constructor() {
    this.pos = [0, 0, 0];
    this.heading = 0;
    this.pitch = 0;
    this.roll = 0;
    this.fovY = 62 * DEG;
    this.basis = attitudeBasis(0, 0, 0);
    this.w = 1280;
    this.h = 720;
    this.focal = 600;
  }

  setViewport(w, h) {
    this.w = w;
    this.h = h;
    this.focal = (h / 2) / Math.tan(this.fovY / 2);
  }

  update() {
    this.basis = attitudeBasis(this.heading, this.pitch, this.roll);
  }

  // World point -> camera space [right, up, forward].
  toCam(p) {
    const dx = p[0] - this.pos[0], dy = p[1] - this.pos[1], dz = p[2] - this.pos[2];
    const b = this.basis;
    return [
      dx * b.right[0] + dy * b.right[1] + dz * b.right[2],
      dx * b.up[0] + dy * b.up[1] + dz * b.up[2],
      dx * b.fwd[0] + dy * b.fwd[1] + dz * b.fwd[2],
    ];
  }

  // Camera-space point -> screen [x, y]. Caller ensures z > 0.
  toScreen(c) {
    return [
      this.w / 2 + (c[0] / c[2]) * this.focal,
      this.h / 2 - (c[1] / c[2]) * this.focal,
    ];
  }

  // World point -> { x, y, dist } or null when behind the camera.
  project(p) {
    const c = this.toCam(p);
    if (c[2] < 0.5) return null;
    const s = this.toScreen(c);
    return { x: s[0], y: s[1], dist: Math.hypot(c[0], c[1], c[2]), depth: c[2] };
  }
}

// --- polygon batch -------------------------------------------------------------

const NEAR = 0.9;

export class PolyBatch {
  constructor() {
    this.items = [];
  }

  clear() { this.items.length = 0; }

  // pts: world-space points (3+). color: shaded [r,g,b]. opts: {alpha, fog}
  push(pts, color, opts) {
    this.items.push({ pts, color, alpha: opts && opts.alpha, noFog: opts && opts.noFog });
  }

  // Convenience: push a quad/triangle shaded from its own normal.
  pushLit(pts, baseColor, opts) {
    this.push(pts, shade(baseColor, faceNormal(pts)), opts);
  }

  // Axis-aligned-ish box: centre, half extents, yaw, per-face base colours.
  // colours: { top, side, end } — sides get sun shading from their normals.
  pushBox(cx, cy, cz, hx, hy, hz, yaw, colours) {
    const c = Math.cos(yaw), s = Math.sin(yaw);
    const corner = (lx, ly, lz) => [
      cx + lx * c + lz * s,
      cy + ly,
      cz - lx * s + lz * c,
    ];
    const A = corner(-hx, -hy, -hz), B = corner(hx, -hy, -hz);
    const C = corner(hx, -hy, hz), D = corner(-hx, -hy, hz);
    const E = corner(-hx, hy, -hz), F = corner(hx, hy, -hz);
    const G = corner(hx, hy, hz), H = corner(-hx, hy, hz);
    this.pushLit([E, F, G, H], colours.top);
    this.pushLit([A, B, F, E], colours.end);
    this.pushLit([C, D, H, G], colours.end);
    this.pushLit([B, C, G, F], colours.side);
    this.pushLit([D, A, E, H], colours.side);
  }

  flush(ctx, cam) {
    const draw = [];
    for (const item of this.items) {
      // Transform to camera space and clip against the near plane.
      let poly = item.pts.map((p) => cam.toCam(p));
      poly = clipNear(poly);
      if (poly.length < 3) continue;
      let depth = 0;
      for (const c of poly) depth += c[2];
      depth /= poly.length;
      draw.push({ poly, depth, color: item.color, alpha: item.alpha, noFog: item.noFog });
    }
    draw.sort((a, b) => b.depth - a.depth);
    for (const d of draw) {
      const col = d.noFog ? d.color : fogged(d.color, d.depth);
      ctx.fillStyle = css(col, d.alpha);
      ctx.beginPath();
      for (let i = 0; i < d.poly.length; i++) {
        const s = cam.toScreen(d.poly[i]);
        if (i === 0) ctx.moveTo(s[0], s[1]);
        else ctx.lineTo(s[0], s[1]);
      }
      ctx.closePath();
      ctx.fill();
    }
    this.clear();
  }
}

// Sutherland-Hodgman clip of a camera-space polygon to z >= NEAR.
function clipNear(poly) {
  const out = [];
  for (let i = 0; i < poly.length; i++) {
    const cur = poly[i];
    const prev = poly[(i + poly.length - 1) % poly.length];
    const curIn = cur[2] >= NEAR;
    const prevIn = prev[2] >= NEAR;
    if (curIn !== prevIn) {
      const t = (NEAR - prev[2]) / (cur[2] - prev[2]);
      out.push([
        prev[0] + (cur[0] - prev[0]) * t,
        prev[1] + (cur[1] - prev[1]) * t,
        NEAR,
      ]);
    }
    if (curIn) out.push(cur);
  }
  return out;
}

// --- sky, sun and clouds -------------------------------------------------------

export function drawSky(ctx, cam) {
  const { w, h } = cam;
  ctx.save();
  ctx.translate(w / 2, h / 2);
  ctx.rotate(-cam.roll);
  const diag = Math.hypot(w, h);
  // Horizon sits below centre when pitching up, and vice versa.
  const horizonY = Math.tan(cam.pitch) * cam.focal;
  const grad = ctx.createLinearGradient(0, horizonY - diag * 0.62, 0, horizonY + diag * 0.30);
  grad.addColorStop(0.00, '#2c4470');
  grad.addColorStop(0.38, '#5d7ba6');
  grad.addColorStop(0.62, '#c9a184');
  grad.addColorStop(0.78, '#f7c489');
  grad.addColorStop(0.855, '#ecb692');
  grad.addColorStop(0.90, '#b98d7d');
  grad.addColorStop(1.00, '#5f7d96');
  ctx.fillStyle = grad;
  ctx.fillRect(-diag, -diag, diag * 2, diag * 2);
  ctx.restore();

  // Sun disc and glow, projected from its direction.
  const sunPoint = vadd(cam.pos, vscale(SUN_DIR, 8000));
  const sp = cam.project(sunPoint);
  if (sp) {
    const glowR = h * 0.55;
    const glow = ctx.createRadialGradient(sp.x, sp.y, 0, sp.x, sp.y, glowR);
    glow.addColorStop(0, 'rgba(255,214,150,0.85)');
    glow.addColorStop(0.18, 'rgba(255,178,102,0.42)');
    glow.addColorStop(0.55, 'rgba(250,150,90,0.14)');
    glow.addColorStop(1, 'rgba(250,150,90,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(sp.x - glowR, sp.y - glowR, glowR * 2, glowR * 2);
    const discR = h * 0.035;
    const disc = ctx.createRadialGradient(sp.x, sp.y, 0, sp.x, sp.y, discR);
    disc.addColorStop(0, 'rgba(255,248,225,1)');
    disc.addColorStop(0.75, 'rgba(255,226,170,0.95)');
    disc.addColorStop(1, 'rgba(255,205,140,0)');
    ctx.fillStyle = disc;
    ctx.beginPath();
    ctx.arc(sp.x, sp.y, discR, 0, Math.PI * 2);
    ctx.fill();
  }
}

// Puffball clouds: precomputed clusters drawn as soft billboard ellipses.
// Each cloud: { pos:[x,y,z], puffs: [{dx,dy,dz,r}], shade }
export function drawClouds(ctx, cam, clouds, time) {
  const visible = [];
  for (const cloud of clouds) {
    const drift = (time * 2.2) % 5200;
    const cx = cloud.pos[0] + drift - 2600;
    const centre = [cx, cloud.pos[1], cloud.pos[2]];
    const p = cam.project(centre);
    if (!p || p.dist > 5200) continue;
    if (p.x < -500 || p.x > cam.w + 500 || p.y < -400 || p.y > cam.h + 400) continue;
    visible.push({ cloud, centre, dist: p.dist });
  }
  visible.sort((a, b) => b.dist - a.dist);
  for (const { cloud, centre, dist } of visible) {
    const fogF = Math.min(0.85, 1 - Math.exp(-dist * FOG_DENSITY));
    for (const puff of cloud.puffs) {
      const wp = [centre[0] + puff.dx, centre[1] + puff.dy, centre[2] + puff.dz];
      const p = cam.project(wp);
      if (!p) continue;
      const r = (puff.r / p.depth) * cam.focal;
      if (r < 2) continue;
      // Warm lit tops over dusky bellies, drawn soft so they sit in the sky.
      const belly = [206, 170, 166];
      const top = [255, 232, 206];
      const mixFog = (base) => [
        base[0] + (FOG_COLOR[0] - base[0]) * fogF,
        base[1] + (FOG_COLOR[1] - base[1]) * fogF,
        base[2] + (FOG_COLOR[2] - base[2]) * fogF,
      ];
      ctx.fillStyle = css(mixFog(belly), 0.50);
      ctx.beginPath();
      ctx.ellipse(p.x, p.y + r * 0.16, r * 0.94, r * 0.46, -cam.roll, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = css(mixFog(top), 0.58);
      ctx.beginPath();
      ctx.ellipse(p.x, p.y - r * 0.10, r * 0.88, r * 0.50, -cam.roll, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}
