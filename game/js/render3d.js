// render3d.js — a small software 3D renderer on Canvas 2D.
// Flat-shaded polygons, painter's sort, distance fog, billboards and glow
// sprites. World axes: x east, y up, z south. Heading 0 faces north (-z).

export const SUN_DIR = norm([-0.55, 0.38, -0.74]); // low golden-hour sun, WNW
export const PALETTE = {
  skyTop: [58, 84, 148],
  skyMid: [122, 156, 196],
  skyLow: [250, 196, 138],
  fog: [228, 198, 166],
  sun: [255, 226, 170],
};

export function norm(v) {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
}
export function sub(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
export function add(a, b) { return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]; }
export function scale(a, s) { return [a[0] * s, a[1] * s, a[2] * s]; }
export function dot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
export function cross(a, b) {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}
export function mix(a, b, t) {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}
export function css(c, alpha = 1) {
  return `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${alpha})`;
}

// Directional flat shading with a warm hemisphere ambient.
export function shade(base, normal) {
  const diff = Math.max(0, dot(normal, SUN_DIR));
  const hemi = 0.5 + 0.5 * normal[1];
  const k = 0.34 + 0.52 * diff + 0.22 * hemi;
  return [
    Math.min(255, base[0] * k * 1.04),
    Math.min(255, base[1] * k),
    Math.min(255, base[2] * k * 0.94),
  ];
}

export class Camera {
  constructor() {
    this.pos = [0, 100, 0];
    this.yaw = 0; this.pitch = 0; this.roll = 0;
    this.fov = 1.22; // radians, vertical
    this.right = [1, 0, 0]; this.up = [0, 1, 0]; this.fwd = [0, 0, -1];
  }
  update() {
    const cy = Math.cos(this.yaw), sy = Math.sin(this.yaw);
    const cp = Math.cos(this.pitch), sp = Math.sin(this.pitch);
    const cr = Math.cos(this.roll), sr = Math.sin(this.roll);
    // forward, then right/up rolled around it
    this.fwd = [-sy * cp, sp, -cy * cp];
    const r0 = [cy, 0, -sy];
    const u0 = cross(r0, this.fwd);
    this.right = add(scale(r0, cr), scale(u0, sr));
    this.up = add(scale(u0, cr), scale(r0, -sr));
  }
}

const NEAR = 0.6;

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.cam = new Camera();
    this.queue = [];
    this.w = 0; this.h = 0; this.focal = 1;
  }
  resize() {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    this.w = window.innerWidth; this.h = window.innerHeight;
    this.canvas.width = Math.round(this.w * dpr);
    this.canvas.height = Math.round(this.h * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.focal = (this.h / 2) / Math.tan(this.cam.fov / 2);
  }
  // World point -> camera space [right, up, forward]
  toCam(p) {
    const d = sub(p, this.cam.pos);
    return [dot(d, this.cam.right), dot(d, this.cam.up), dot(d, this.cam.fwd)];
  }
  project(c) {
    return [
      this.w / 2 + (c[0] / c[2]) * this.focal,
      this.h / 2 - (c[1] / c[2]) * this.focal,
    ];
  }
  fogged(color, dist) {
    const t = 1 - Math.exp(-dist / 2750);
    return mix(color, PALETTE.fog, Math.min(0.85, t));
  }
  // Queue a flat polygon. opts: {emissive, alpha, noFog}
  poly(pts, color, opts = {}) {
    let cam = pts.map((p) => this.toCam(p));
    cam = clipNear(cam);
    if (cam.length < 3) return;
    let depth = 0;
    for (const c of cam) depth += c[2];
    depth /= cam.length;
    if (depth > 5200) return;
    const col = opts.noFog ? color : this.fogged(color, depth);
    this.queue.push({ kind: 'poly', cam, depth, color: col, alpha: opts.alpha ?? 1 });
  }
  line(a, b, color, width = 2, opts = {}) {
    const ca = this.toCam(a), cb = this.toCam(b);
    if (ca[2] < NEAR && cb[2] < NEAR) return;
    const depth = Math.max(NEAR, (ca[2] + cb[2]) / 2);
    const col = opts.noFog ? color : this.fogged(color, depth);
    this.queue.push({ kind: 'line', cam: [ca, cb], depth, color: col, width, alpha: opts.alpha ?? 1 });
  }
  // Camera-facing sprite (clouds). size is world height in metres.
  sprite(pos, size, img, alpha = 1) {
    const c = this.toCam(pos);
    if (c[2] < NEAR || c[2] > 6000) return;
    this.queue.push({ kind: 'sprite', cam: [c], depth: c[2], size, img, alpha });
  }
  // Soft radial glow dot (lights, beacons). radius in metres.
  glow(pos, radius, color, alpha = 1) {
    const c = this.toCam(pos);
    if (c[2] < NEAR || c[2] > 6000) return;
    this.queue.push({ kind: 'glow', cam: [c], depth: c[2], size: radius, color, alpha });
  }

  drawSky() {
    const { ctx, w, h } = this;
    const pitchShift = Math.max(-0.6, Math.min(0.6, this.cam.pitch)) * h * 0.55;
    const g = ctx.createLinearGradient(0, -pitchShift, 0, h - pitchShift);
    g.addColorStop(0, css(PALETTE.skyTop));
    g.addColorStop(0.5, css(PALETTE.skyMid));
    g.addColorStop(0.8, css(PALETTE.skyLow));
    g.addColorStop(1, css(PALETTE.fog));
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
    // Sun disc and halo, placed by projecting the sun direction far away.
    const sunPos = add(this.cam.pos, scale(SUN_DIR, 4000));
    const c = this.toCam(sunPos);
    if (c[2] > 0) {
      const [sx, sy] = this.project(c);
      const halo = ctx.createRadialGradient(sx, sy, 0, sx, sy, h * 0.55);
      halo.addColorStop(0, 'rgba(255,214,150,0.85)');
      halo.addColorStop(0.25, 'rgba(255,190,120,0.38)');
      halo.addColorStop(1, 'rgba(255,180,110,0)');
      ctx.fillStyle = halo;
      ctx.fillRect(0, 0, w, h);
      ctx.beginPath();
      ctx.arc(sx, sy, h * 0.035, 0, Math.PI * 2);
      ctx.fillStyle = css(PALETTE.sun);
      ctx.fill();
    }
  }

  flush() {
    const { ctx } = this;
    this.queue.sort((a, b) => b.depth - a.depth);
    for (const item of this.queue) {
      if (item.kind === 'poly') {
        ctx.beginPath();
        item.cam.forEach((c, i) => {
          const [x, y] = this.project(c);
          if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
        });
        ctx.closePath();
        ctx.globalAlpha = item.alpha;
        ctx.fillStyle = css(item.color);
        ctx.fill();
        if (item.alpha >= 1) { ctx.strokeStyle = css(item.color); ctx.lineWidth = 1; ctx.stroke(); }
      } else if (item.kind === 'line') {
        const [a, b] = item.cam.map((c) => this.project([c[0], c[1], Math.max(NEAR, c[2])]));
        ctx.beginPath();
        ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]);
        ctx.globalAlpha = item.alpha;
        ctx.strokeStyle = css(item.color);
        ctx.lineWidth = item.width;
        ctx.stroke();
      } else if (item.kind === 'sprite') {
        const c = item.cam[0];
        const [x, y] = this.project(c);
        const px = (item.size / c[2]) * this.focal;
        ctx.globalAlpha = item.alpha;
        ctx.drawImage(item.img, x - px, y - px * 0.5, px * 2, px);
      } else if (item.kind === 'glow') {
        const c = item.cam[0];
        const [x, y] = this.project(c);
        const px = Math.max(2, (item.size / c[2]) * this.focal);
        const g = ctx.createRadialGradient(x, y, 0, x, y, px);
        g.addColorStop(0, css(item.color, 0.95));
        g.addColorStop(0.4, css(item.color, 0.45));
        g.addColorStop(1, css(item.color, 0));
        ctx.globalAlpha = item.alpha;
        ctx.fillStyle = g;
        ctx.beginPath(); ctx.arc(x, y, px, 0, Math.PI * 2); ctx.fill();
      }
    }
    ctx.globalAlpha = 1;
    this.queue.length = 0;
  }
}

// Sutherland–Hodgman clip against the near plane (camera z >= NEAR).
function clipNear(pts) {
  const out = [];
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    const ain = a[2] >= NEAR, bin = b[2] >= NEAR;
    if (ain) out.push(a);
    if (ain !== bin) {
      const t = (NEAR - a[2]) / (b[2] - a[2]);
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, NEAR]);
    }
  }
  return out;
}

// Build a shaded box (centre, half-extents, yaw) as 6 quads into the queue.
export function box(r, centre, half, yaw, colors) {
  const cy = Math.cos(yaw), sy = Math.sin(yaw);
  const corner = (x, y, z) => [
    centre[0] + x * cy + z * sy,
    centre[1] + y,
    centre[2] - x * sy + z * cy,
  ];
  const [hx, hy, hz] = half;
  const faces = [
    { n: [0, 1, 0], pts: [[-hx, hy, -hz], [hx, hy, -hz], [hx, hy, hz], [-hx, hy, hz]], c: colors.top },
    { n: [0, -1, 0], pts: [[-hx, -hy, hz], [hx, -hy, hz], [hx, -hy, -hz], [-hx, -hy, -hz]], c: colors.side },
    { n: [0, 0, -1], pts: [[-hx, -hy, -hz], [hx, -hy, -hz], [hx, hy, -hz], [-hx, hy, -hz]], c: colors.side },
    { n: [0, 0, 1], pts: [[hx, -hy, hz], [-hx, -hy, hz], [-hx, hy, hz], [hx, hy, hz]], c: colors.side },
    { n: [-1, 0, 0], pts: [[-hx, -hy, hz], [-hx, -hy, -hz], [-hx, hy, -hz], [-hx, hy, hz]], c: colors.side },
    { n: [1, 0, 0], pts: [[hx, -hy, -hz], [hx, -hy, hz], [hx, hy, hz], [hx, hy, -hz]], c: colors.side },
  ];
  for (const f of faces) {
    const nWorld = [f.n[0] * cy + f.n[2] * sy, f.n[1], -f.n[0] * sy + f.n[2] * cy];
    r.poly(f.pts.map((p) => corner(p[0], p[1], p[2])), shade(f.c, nWorld));
  }
}
