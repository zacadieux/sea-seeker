// Procedural textures (no image files). Most materials get a colour map plus a matching
// normal map and roughness map generated from a height field, so surfaces have real relief.
import * as THREE from 'three';

function cv(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return [c, c.getContext('2d', { willReadFrequently: true })]; }
function tex(c, srgb = true, wrap = true) {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.wrapS = t.wrapT = wrap ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  t.anisotropy = 16; t.needsUpdate = true; return t;
}
const cache = {};
const once = (k, f) => cache[k] || (cache[k] = f());

/* ---------- tileable noise ---------- */
function hash(x, y, s) { let h = (x * 374761393 + y * 668265263 + s * 2147483647) | 0; h = (h ^ (h >>> 13)) * 1274126177 | 0; return ((h ^ (h >>> 16)) >>> 0) / 4294967296; }
function tnoise(x, y, P, s) {
  const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy, ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
  const m = v => ((v % P) + P) % P;
  const a = hash(m(ix), m(iy), s), b = hash(m(ix + 1), m(iy), s), c = hash(m(ix), m(iy + 1), s), d = hash(m(ix + 1), m(iy + 1), s);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}
// u,v in 0..1, base = cells across the tile
function tfbm(u, v, base, oct, s) { let t = 0, a = 0.5, n = 0, P = base; for (let i = 0; i < oct; i++) { t += a * tnoise(u * P, v * P, P, s + i * 31); n += a; a *= 0.5; P *= 2; } return t / n; }
function worley(u, v, cells, s) { // distance to nearest feature point (tileable)
  const x = u * cells, y = v * cells, ix = Math.floor(x), iy = Math.floor(y); let d1 = 9, d2 = 9;
  for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
    const cx = ix + i, cy = iy + j, mx = ((cx % cells) + cells) % cells, my = ((cy % cells) + cells) % cells;
    const px = cx + hash(mx, my, s), py = cy + hash(mx, my, s + 7), d = Math.hypot(px - x, py - y);
    if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) d2 = d;
  }
  return [d1, d2];
}

// anisotropic tileable value noise / fbm: periods Px, Py cells across the tile
function tnoise2(x, y, Px, Py, s) {
  const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy, ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
  const mx = v => ((v % Px) + Px) % Px, my = v => ((v % Py) + Py) % Py;
  const a = hash(mx(ix), my(iy), s), b = hash(mx(ix + 1), my(iy), s), c = hash(mx(ix), my(iy + 1), s), d = hash(mx(ix + 1), my(iy + 1), s);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}
function tfbm2(u, v, bx, by, oct, s) { let t = 0, a = 0.5, n = 0, X = bx, Y = by; for (let i = 0; i < oct; i++) { t += a * tnoise2(u * X, v * Y, X, Y, s + i * 31); n += a; a *= 0.5; X *= 2; Y *= 2; } return t / n; }
const ridgeN = (u, v, bx, by, oct, s) => 1 - Math.abs(tfbm2(u, v, bx, by, oct, s) * 2 - 1);
const clamp01 = x => x < 0 ? 0 : x > 1 ? 1 : x;

/* ---------- height -> normal ---------- */
function normalFromHeight(H, W, Hh, strength, wrap = true) {
  const [c, x] = cv(W, Hh), id = x.createImageData(W, Hh), d = id.data;
  const at = (i, j) => { if (wrap) { i = (i + W) % W; j = (j + Hh) % Hh; } else { i = Math.max(0, Math.min(W - 1, i)); j = Math.max(0, Math.min(Hh - 1, j)); } return H[j * W + i]; };
  for (let j = 0; j < Hh; j++) for (let i = 0; i < W; i++) {
    const dx = (at(i + 1, j) - at(i - 1, j)) * strength, dy = (at(i, j + 1) - at(i, j - 1)) * strength;
    const l = Math.hypot(dx, dy, 1), k = (j * W + i) * 4;
    d[k] = (-dx / l * 0.5 + 0.5) * 255; d[k + 1] = (dy / l * 0.5 + 0.5) * 255; d[k + 2] = (1 / l * 0.5 + 0.5) * 255; d[k + 3] = 255;
  }
  x.putImageData(id, 0, 0); return c;
}
// Build a texture set from a per-pixel function returning [r,g,b,height,roughness] (0..1 colour)
// separable box blur of a height field (wraps when the texture tiles)
function blurH(src, W, H, r, wrap) {
  const tmp = new Float32Array(W * H), out = new Float32Array(W * H), n = 2 * r + 1;
  const ix = (i, N) => wrap ? (i + N) % N : Math.max(0, Math.min(N - 1, i));
  for (let j = 0; j < H; j++) { let acc = 0; for (let k = -r; k <= r; k++) acc += src[j * W + ix(k, W)]; for (let i = 0; i < W; i++) { tmp[j * W + i] = acc / n; acc += src[j * W + ix(i + r + 1, W)] - src[j * W + ix(i - r, W)]; } }
  for (let i = 0; i < W; i++) { let acc = 0; for (let k = -r; k <= r; k++) acc += tmp[ix(k, H) * W + i]; for (let j = 0; j < H; j++) { out[j * W + i] = acc / n; acc += tmp[ix(j + r + 1, H) * W + i] - tmp[ix(j - r, H) * W + i]; } }
  return out;
}
// Cavity shading baked from the height field: crevices and seams darken (ambient occlusion),
// raised edges catch a little light (wear). Applied to every generated material.
function genSet(W, H, fn, strength = 4, wrap = true, cav = 0.35) {
  const [cc, cx] = cv(W, H), [rc, rx] = cv(W, H);
  const ci = cx.createImageData(W, H), ri = rx.createImageData(W, H), hgt = new Float32Array(W * H), col = new Float32Array(W * H * 3), rgh = new Float32Array(W * H);
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const o = fn(i / W, j / H, i, j), p = j * W + i;
    col[p * 3] = o[0]; col[p * 3 + 1] = o[1]; col[p * 3 + 2] = o[2]; rgh[p] = o[4]; hgt[p] = o[3];
  }
  const b1 = cav > 0 ? blurH(hgt, W, H, Math.max(2, W >> 8), wrap) : null, b2 = cav > 0 ? blurH(hgt, W, H, Math.max(4, W >> 6), wrap) : null;
  for (let p = 0, N = W * H; p < N; p++) {
    let f = 1, rr = rgh[p];
    if (b1) {
      const d = (b1[p] - hgt[p]) * 0.6 + (b2[p] - hgt[p]) * 0.4, cavity = Math.min(1, Math.max(0, d * 7)), edge = Math.min(1, Math.max(0, -d * 7));
      f = (1 - cav * cavity) * (1 + cav * 0.3 * edge); rr = Math.min(1, rr + cavity * 0.08 - edge * 0.04);
    }
    const k = p * 4;
    ci.data[k] = col[p * 3] * f * 255; ci.data[k + 1] = col[p * 3 + 1] * f * 255; ci.data[k + 2] = col[p * 3 + 2] * f * 255; ci.data[k + 3] = 255;
    const r = rr * 255; ri.data[k] = r; ri.data[k + 1] = r; ri.data[k + 2] = r; ri.data[k + 3] = 255;
  }
  cx.putImageData(ci, 0, 0); rx.putImageData(ri, 0, 0);
  return { map: tex(cc, true, wrap), normalMap: tex(normalFromHeight(hgt, W, H, strength, wrap), false, wrap), roughnessMap: tex(rc, false, wrap) };
}
const mix = (a, b, t) => a + (b - a) * t;
const mix3 = (a, b, t) => [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)];
const sm = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const hex = h => [(h >> 16 & 255) / 255, (h >> 8 & 255) / 255, (h & 255) / 255];

export const GUN_T = [0.42, 0.50, 0.34, 0.58, 0.26, 0.66];
export const GUN_U = 0.945;

/* ---------- wood ---------- */
// Flat-sawn wood: u runs along the grain, v across it. Returns tone 0..1 (low = dark latewood).
function woodGrain(u, v, s, rings = 22, wa = 2.4) {
  const w = tfbm2(u, v, 2, 4, 4, s) * 1.8 + tfbm2(u, v, 6, 16, 3, s + 7) * 0.3;
  const r = v * rings + w * wa, f = r - Math.floor(r);
  const late = sm(0.62, 0.93, f) * (1 - sm(0.93, 1.0, f));
  const fib = tfbm2(u, v, 3, 96, 2, s + 13), pore = hash(Math.floor(u * 900), Math.floor(v * 300), s) > 0.985 ? 0.25 : 0;
  return clamp01(0.66 - late * 0.42 + (fib - 0.5) * 0.4 + (w - 0.9) * 0.12 - pore);
}
export function hullSet(pirate) {
  return once('hull' + pirate, () => {
    const W = 2048, H = 512;
    const C = pirate
      ? { bottom: hex(0x3a2b22), wale: hex(0x0f0d0c), upper: hex(0x2a221b), stripe: hex(0x5b1a17), top: hex(0x17120e) }
      : { bottom: hex(0xa06a3e), wale: hex(0x161210), upper: hex(0x3a2a1c), stripe: hex(0xc49a45), top: hex(0x211810) };
    const rows = 46, woodC = hex(pirate ? 0x4a3a2a : 0x7a5a3a);
    return genSet(W, H, (u, vv, i, j) => {
      const v = 1 - vv; // canvas y down
      let col = v < 0.615 ? C.bottom : v < 0.665 ? C.wale : v < 0.895 ? C.upper : v < 0.985 ? C.stripe : C.top;
      const row = Math.floor(v * rows), fr = v * rows - row;
      const copper = v < 0.615 && !pirate;
      let h = 0.6, rough = 0.62;
      if (copper) { // overlapping copper sheets nailed along their edges, each weathered differently
        const pr = Math.floor(v * 30), pfr = v * 30 - pr, pc = Math.floor(u * 64 + (pr % 2) * 0.5), pfc = u * 64 + (pr % 2) * 0.5 - pc;
        const ph = hash(pc, pr, 5), edge = Math.min(pfr, 1 - pfr, pfc * 2, (1 - pfc) * 2);
        h = 0.6 - sm(0.06, 0, edge) * 0.25 + (pfr < 0.08 ? 0.08 : 0);
        if ((pfr < 0.07 || pfc < 0.035 || pfc > 0.965) && (i + j * 3) % 7 === 0) h += 0.15; // nail heads
        const ox = tfbm(u, v, 24, 5, 9), streak = tfbm2(u, v, 220, 3, 3, 12);
        col = mix3(hex(0xa8683a), hex(0x6b3a22), 0.3 + ph * 0.5);
        col = mix3(col, hex(0x5e9a7e), clamp01(sm(0.5, 0.78, ox) * 0.8 + sm(0.62, 0.5, v) * 0.2 + streak * 0.25) * (0.4 + ph * 0.4));
        rough = 0.35 + ox * 0.3;
      } else {
        // painted planks over wood, with the paint worn through along seams and edges
        const pl = Math.floor((u + hash(row, 1, 3) * 0.3) * 7), g = woodGrain(u * 6 + pl * 0.17, v * 2 + row * 0.13, 4 + row, 8);
        h += (g - 0.5) * 0.06;
        const wear = sm(0.6, 0.82, tfbm(u, v, 48, 5, 33) + sm(0.12, 0, Math.min(fr, 1 - fr)) * 0.35);
        col = mix3(col.map(c => c * (0.92 + g * 0.12)), woodC.map(c => c * (0.7 + g * 0.5)), wear * (v > 0.665 ? 0.85 : 0.6));
        rough = 0.55 + wear * 0.3;
        // grime and rust streaks running down from the gun ports, scuppers and chain plates
        const streak = tfbm2(u, v, 260, 4, 3, 31), src = sm(0.35, 1, tfbm2(u, 0.5, 64, 1, 2, 32));
        col = col.map(c => c * (1 - sm(0.55, 0.9, streak) * src * 0.45 * sm(0.62, 0.95, v)));
        col = mix3(col, hex(0x6a3a1e), sm(0.72, 0.95, streak) * sm(0.6, 0.9, src) * sm(0.7, 0.93, v) * 0.5);
      }
      h -= sm(0.1, 0, Math.min(fr, 1 - fr)) * 0.35;                   // plank seams
      const butt = ((u + hash(row, 7, 9)) * 7) % 1; h -= sm(0.012, 0, Math.min(butt, 1 - butt)) * 0.25;
      for (const t of GUN_T) { // recessed gun ports with a frame
        const dx = Math.abs(u - t) * W, dy = Math.abs(v - GUN_U) * H;
        if (dx < 18 && dy < 17) { const inner = dx < 14 && dy < 13; col = inner ? [0.03, 0.025, 0.02] : col.map(c => c * 0.7); h = inner ? 0.05 : 0.75; }
      }
      const dirt = tfbm(u * 3, v, 24, 4, 21); col = col.map(c => c * (0.88 + dirt * 0.2));
      // salt crust just above the waterline, weed and barnacles just below it
      col = mix3(col, [0.78, 0.76, 0.7], sm(0.55, 0.8, tfbm(u, v, 96, 3, 41)) * sm(0.6, 0.64, v) * sm(0.74, 0.66, v) * 0.45);
      const growth = sm(0.64, 0.58, v) * sm(0.5, 0.57, v);
      col = mix3(col, mix3([0.2, 0.27, 0.16], [0.36, 0.33, 0.24], tfbm(u, v, 128, 2, 44)), sm(0.45, 0.75, tfbm(u * 4, v, 40, 3, 2)) * growth * 0.75);
      if (growth > 0.3 && hash(i, j, 45) > 0.992) { col = [0.75, 0.72, 0.66]; h += 0.2; }
      return [...col, h, rough];
    }, 3, false);
  });
}
export function deckSet() {
  // u along the ship (≈8 m per tile), v across (≈7 m): ~30 planks, caulked seams, trenails, holystoned centre
  return once('deck', () => genSet(1024, 512, (u, v, i, j) => {
    const rows = 30, row = Math.floor(v * rows), fr = v * rows - row, off = hash(row, 0, 5), seg = ((u + off) * 2) % 1, pid = Math.floor((u + off) * 2);
    const g = woodGrain(u * 2 + off, v * 4 + row * 0.31, 9 + row * 7 + pid, 6);
    const tone = 0.84 + hash(row, pid, 11) * 0.24, warm = hash(row, pid, 12);
    let col = mix3(hex(0xb49a7a), hex(0xa8865c), warm).map(c => c * tone * (0.8 + g * 0.32));
    let h = 0.6 + (g - 0.5) * 0.12;
    const seam = sm(0.06, 0, Math.min(fr, 1 - fr)); h -= seam * 0.45; col = mix3(col, [0.07, 0.06, 0.05], seam * 0.95); // pitch
    const butt = sm(0.004, 0, Math.min(seg, 1 - seg)); h -= butt * 0.35; col = mix3(col, [0.08, 0.06, 0.05], butt * 0.9);
    for (const sx of [0.012, 0.988]) for (const sy of [0.3, 0.7]) if (Math.hypot((seg - sx) * 1024 * 0.5, (fr - sy) * 512 / rows) < 2.2) { col = mix3(col, hex(0x6a4a2a), 0.7); h -= 0.05; } // trenails
    const scrub = sm(0.35, 0.05, Math.abs(v - 0.5)) * 0.12;
    const stain = sm(0.62, 0.85, tfbm(u, v, 6, 5, 77));
    col = col.map(c => c * (0.9 + tfbm(u, v, 16, 3, 78) * 0.16 + scrub) * (1 - stain * 0.18));
    return [...col, h, 0.68 + g * 0.2 + stain * 0.1 - scrub];
  }, 3));
}
// All plain-wood colours share one high-resolution grain (relief, roughness), then get their own tint,
// so a dozen wood colours cost one generation instead of twelve.
function woodBase() {
  return once('woodBase', () => {
    const S = 1024; let tone;
    const set = genSet(S, S, (u, v) => {
      const g = woodGrain(u, v, 13, 34, 1.1), n = tfbm(u, v, 8, 4, 14), fib = tfbm2(u, v, 4, 220, 2, 15), knot = worley(u, v, 3, 16)[0];
      const kn = sm(0.09, 0.0, knot) * (hash(Math.floor(u * 3), Math.floor(v * 3), 17) > 0.55 ? 1 : 0); // the odd small knot
      const t = (0.7 + g * 0.45 + (fib - 0.5) * 0.18) * (0.92 + n * 0.14) * (1 - kn * 0.45);
      return [t / 1.3, t / 1.3, t / 1.3, g * 0.35 + n * 0.1 - kn * 0.25, 0.72 + (1 - g) * 0.18 + kn * 0.05];
    }, 2.5, true, 0.3);
    return set;
  });
}
export function woodSet(color = 0x6b4a2c) {
  return once('wood' + color, () => {
    const B = woodBase(), img = B.map.image, S = img.width, [c, x] = cv(S, S), base = hex(color);
    x.drawImage(img, 0, 0); const id = x.getImageData(0, 0, S, S), d = id.data;
    for (let k = 0; k < d.length; k += 4) { const t = d[k] / 255 * 1.3; d[k] = Math.min(255, base[0] * t * 255); d[k + 1] = Math.min(255, base[1] * t * 255); d[k + 2] = Math.min(255, base[2] * t * 255); }
    x.putImageData(id, 0, 0);
    return { map: tex(c), normalMap: B.normalMap, roughnessMap: B.roughnessMap };
  });
}
/* ---------- cloth, flags ---------- */
export function sailSet(pirate) {
  return once('sail' + pirate, () => {
    const holes = [];
    if (pirate) for (let k = 0; k < 7; k++) holes.push([0.15 + Math.random() * 0.7, 0.2 + Math.random() * 0.75, 0.015 + Math.random() * 0.035]);
    const S = 1024, sc = S / 512;
    const set = genSet(S, S, (u, v, i, j) => {
      i = Math.floor(i / sc); j = Math.floor(j / sc);
      const base = pirate ? hex(0x3a3633) : hex(0xeee6d2);
      // vertical cloths of heavy flax canvas, each bolt a slightly different shade
      const cu = u * 16, cid = Math.floor(cu), cloth = cu - cid, ctone = 0.95 + hash(cid, 0, 160) * 0.08;
      let col = base.map((c, k) => c * ctone * (0.95 + (1 - v) * 0.05) * (k === 2 ? 0.98 + hash(cid, 1, 161) * 0.03 : 1));
      const weave = tnoise(u * 1024, v * 1024, 1024, 162) * 0.35 + tnoise(u * 512, v * 512, 512, 165) * 0.3 + tnoise(u * 256, v * 64, 256, 163) * 0.35; // slubby threads
      col = col.map(c => c * (0.96 + weave * 0.07));
      let h = 0.5 + weave * 0.08;
      const seam = sm(0.06, 0, Math.min(cloth, 1 - cloth)), stitch = seam > 0.3 && (j % 6) < 2; h += seam * 0.25; col = col.map(c => c * (1 - seam * 0.1 - (stitch ? 0.06 : 0)));
      const edge = Math.min(u, 1 - u, v, 1 - v); const bolt = sm(0.025, 0, edge); h += bolt * 0.4; col = col.map(c => c * (1 - bolt * 0.12));
      const corner = Math.min(Math.hypot(u, v), Math.hypot(1 - u, v), Math.hypot(u, 1 - v), Math.hypot(1 - u, 1 - v)); if (corner < 0.1) { h += 0.12; col = col.map(c => c * 0.94); } // corner patches
      for (const rv of [0.13, 0.26]) { const d = Math.abs(v - rv); if (d < 0.006) { h += 0.2; col = col.map(c => c * 0.9); } if (d < 0.022 && (i % 24) < 2) { col = col.map(c => c * 0.72); h += 0.1; } }
      // weathering: faint mildew and water marks, darker toward the foot where spray reaches
      const stain = tfbm(u, v, 5, 5, pirate ? 3 : 8), tide = sm(0.55, 0.8, tfbm2(u, v, 6, 2, 3, 164));
      col = mix3(col, pirate ? [0.18, 0.16, 0.14] : [0.7, 0.64, 0.52], sm(0.55, 0.85, stain) * (0.1 + v * 0.18) + tide * 0.06);
      col = col.map(c => c * (1 - sm(0.8, 1, v) * 0.06));
      if (pirate) { const pt = hash(Math.floor(u * 5), Math.floor(v * 4), 4); if (pt > 0.75) { col = col.map(c => c * (0.75 + pt * 0.3)); const pe = Math.min((u * 5) % 1, (v * 4) % 1); if (pe < 0.02) h += 0.3; } }
      return [...col, h, 0.95];
    }, 2.5, false, 0.12);
    if (pirate) { // burn ragged holes into the alpha channel
      const [c, x] = cv(S, S); x.drawImage(set.map.image, 0, 0); const id = x.getImageData(0, 0, S, S);
      for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) {
        const u = i / S, v = j / S; let a = 255;
        for (const [hx, hy, hr] of holes) { const d = Math.hypot(u - hx, v - hy) + (tfbm(u, v, 32, 3, 6) - 0.5) * 0.03; if (d < hr) a = 0; else if (d < hr + 0.008) { const k = (j * S + i) * 4; id.data[k] *= 0.4; id.data[k + 1] *= 0.35; id.data[k + 2] *= 0.3; } }
        if (v > 0.93 && tfbm(u, 0.5, 40, 3, 12) > 0.55) a = 0; // frayed foot
        id.data[(j * S + i) * 4 + 3] = a;
      }
      x.putImageData(id, 0, 0); set.map = tex(c, true, false);
    }
    return set;
  });
}
export function flagTexture(pirate) {
  return once('flag' + pirate, () => {
    const W = 256, H = 170, [c, x] = cv(W * 2, H * 2); x.scale(2, 2);
    if (pirate) {
      x.fillStyle = '#0d0d0d'; x.fillRect(0, 0, W, H);
      x.fillStyle = '#e8e4da';
      x.save(); x.translate(W / 2, H / 2 + 12);
      for (const r of [0.7, -0.7]) { x.save(); x.rotate(r); x.fillRect(-62, -6, 124, 12); for (const e of [-62, 62]) { x.beginPath(); x.arc(e, -7, 8, 0, 7); x.arc(e, 7, 8, 0, 7); x.fill(); } x.restore(); }
      x.restore();
      x.beginPath(); x.arc(W / 2, H / 2 - 10, 34, 0, 7); x.fill(); x.fillRect(W / 2 - 20, H / 2 + 10, 40, 22);
      x.fillStyle = '#0d0d0d'; x.beginPath(); x.arc(W / 2 - 13, H / 2 - 12, 9, 0, 7); x.arc(W / 2 + 13, H / 2 - 12, 9, 0, 7); x.fill();
      x.beginPath(); x.moveTo(W / 2, H / 2); x.lineTo(W / 2 - 5, H / 2 + 8); x.lineTo(W / 2 + 5, H / 2 + 8); x.fill();
      for (let i = -15; i <= 15; i += 10) x.fillRect(W / 2 + i - 1, H / 2 + 20, 2, 12);
    } else {
      x.fillStyle = '#16476b'; x.fillRect(0, 0, W, H);
      x.fillStyle = '#f2efe6'; x.save(); x.translate(W / 2, H / 2); x.rotate(-0.55); x.fillRect(-W, -16, W * 2, 32); x.restore();
      x.fillStyle = '#e8b04a'; x.save(); x.translate(56, 48); x.beginPath();
      for (let i = 0; i < 16; i++) { const r = i % 2 ? 11 : 30, a = i / 16 * Math.PI * 2; x.lineTo(Math.cos(a) * r, Math.sin(a) * r); }
      x.fill(); x.restore();
    }
    // bunting weave, a hemmed hoist edge, and weathering that fades the fly
    const PW = W * 2, PH = H * 2, id = x.getImageData(0, 0, PW, PH);
    for (let j = 0; j < PH; j++) for (let i = 0; i < PW; i++) {
      const k = (j * PW + i) * 4, u = i / PW, v = j / PH, wv = ((i ^ j) & 1) ? 8 : -8, fade = sm(0.6, 1, u) * 0.12 + tfbm(u, v, 6, 3, 201) * 0.08;
      const hem = u < 0.035 ? -22 : 0, edge = Math.min(v, 1 - v) < 0.012 ? -12 : 0;
      for (let ch = 0; ch < 3; ch++) id.data[k + ch] = id.data[k + ch] * (1 - fade) + 200 * fade + wv + hem + edge;
    }
    x.putImageData(id, 0, 0);
    return tex(c, true, false);
  });
}

/* ---------- metal ---------- */
export function ironSet() {
  return once('iron', () => genSet(1024, 1024, (u, v, i, j) => {
    const n = tfbm(u, v, 8, 5, 41), p = tfbm(u, v, 48, 3, 42), [d1] = worley(u, v, 40, 43);
    const pit = sm(0.12, 0.02, d1) * sm(0.45, 0.7, p);
    const rust = clamp01(sm(0.58, 0.8, n) + sm(0.7, 0.95, tfbm2(u, v, 4, 40, 3, 44)) * 0.5);
    const scale = tfbm(u, v, 16, 4, 46), speck = hash(i, j, 47);
    let col = mix3([0.07, 0.07, 0.075], [0.13, 0.125, 0.12], sm(0.3, 0.75, scale * 0.7 + p * 0.3)).map(c => c * (0.92 + speck * 0.16));
    col = mix3(col, mix3(hex(0x3e2416), hex(0x6e3a1c), tfbm(u, v, 32, 2, 45)), sm(0.2, 1, rust) * 0.4 + pit * 0.3);
    col = col.map(c => c * (1 - pit * 0.5));
    return [...col, n * 0.25 + p * 0.15 - pit * 0.35 + rust * 0.1, 0.38 + rust * 0.5 + pit * 0.1];
  }, 3));
}
/* ---------- terrain ---------- */
export function sandSet() {
  return once('sand', () => genSet(1024, 1024, (u, v, i, j) => {
    const warp = tfbm(u, v, 3, 3, 50) * 0.35;
    const rip = Math.pow(Math.sin(((v + warp) * 28 + tfbm(u, v, 6, 3, 51) * 3) * Math.PI) * 0.5 + 0.5, 1.6);
    const gr = hash(i, j, 52), gr2 = hash(i >> 1, j >> 1, 54), n = tfbm(u, v, 12, 5, 53), big = tfbm(u, v, 2, 3, 55);
    let col = mix3(hex(0xe6d3a6), hex(0xcdb27c), sm(0.3, 0.75, n * 0.7 + big * 0.5));
    col = col.map(c => c * (0.9 + (gr - 0.5) * 0.22 + rip * 0.06));
    if (gr2 > 0.97) col = mix3(col, gr > 0.5 ? [0.35, 0.3, 0.26] : [0.95, 0.9, 0.84], 0.6);   // dark mineral / quartz grains
    else if (gr2 < 0.012) col = mix3(col, [0.86, 0.62, 0.55], 0.5);                           // pink shell grit
    const [d1] = worley(u, v, 22, 56), pebble = hash(Math.floor(u * 22), Math.floor(v * 22), 57) > 0.82 ? sm(0.12, 0.06, d1) : 0;
    if (pebble) col = mix3(col, mix3([0.6, 0.55, 0.5], [0.9, 0.86, 0.78], hash(Math.floor(u * 22), Math.floor(v * 22), 58)), pebble * 0.85);
    const debris = sm(0.72, 0.85, tfbm(u, v, 20, 3, 59)) * 0.25; col = mix3(col, [0.42, 0.36, 0.26], debris);
    return [...col, rip * 0.45 + n * 0.25 + gr * 0.12 + pebble * 0.4, 0.9 - pebble * 0.2];
  }, 5));
}
export function grassSet() {
  // grass seen from above: tufts of blades in several directions over patchy soil, dry and lush areas
  return once('grass', () => genSet(1024, 1024, (u, v, i, j) => {
    const [d1, d2] = worley(u, v, 40, 63), cell = hash(Math.floor(u * 40), Math.floor(v * 40), 66);
    const ang = cell * Math.PI, ca = Math.cos(ang), sa = Math.sin(ang);
    const ru = u * ca - v * sa, rv = u * sa + v * ca;
    const blades = tnoise(ru * 900, rv * 60, 1e9, 67) * 0.6 + tnoise(u * 700, v * 700, 700, 68) * 0.4;
    const cover = sm(0.15, 0.55, tfbm(u, v, 10, 4, 60) * 0.6 + (1 - d1) * 0.6);
    const dry = sm(0.55, 0.8, tfbm(u, v, 3, 4, 61)), lush = sm(0.6, 0.3, tfbm(u, v, 5, 3, 62));
    let blade = mix3(hex(0x5d8f34), hex(0x3d6a24), lush);
    blade = mix3(blade, hex(0xa39a55), dry * 0.75);
    blade = blade.map(c => c * (0.6 + blades * 0.65));
    const soil = mix3(hex(0x5a4630), hex(0x7a6448), tfbm(u, v, 32, 3, 64));
    let col = mix3(soil, blade, cover * (0.75 + blades * 0.25));
    if (hash(i, j, 65) > 0.997) col = [0.9, 0.86, 0.5];  // tiny flowers
    return [...col, cover * 0.4 + blades * 0.5, 0.88 - blades * 0.1];
  }, 7));
}
export function rockSet() {
  return once('rock', () => genSet(1024, 1024, (u, v, i, j) => {
    const wu = u + (tfbm(u, v, 4, 4, 73) - 0.5) * 0.12, wv = v + (tfbm(u, v, 4, 4, 74) - 0.5) * 0.12;
    const n = tfbm(wu, wv, 6, 6, 70), [d1, d2] = worley(wu, wv, 8, 71), [e1, e2] = worley(u, v, 26, 75);
    const crack = sm(0.045, 0, d2 - d1) * sm(0.35, 0.6, tfbm(u, v, 12, 3, 76)), fine = sm(0.03, 0, e2 - e1) * 0.5;
    const strata = Math.sin((wv + n * 0.3) * Math.PI * 2 * 7) * 0.5 + 0.5;
    let col = mix3(hex(0x948d80), hex(0x5c564e), sm(0.3, 0.75, n));
    col = mix3(col, hex(0xa39a88), sm(0.6, 0.9, strata) * 0.25);
    const speck = hash(i, j, 79); col = col.map(c => c * (0.82 + strata * 0.12 + (speck - 0.5) * 0.12) * (1 - crack * 0.5 - fine * 0.2));
    const lich = tfbm(u, v, 40, 3, 72), spot = sm(0.68, 0.78, lich) * sm(0.4, 0.6, tfbm(u, v, 6, 2, 71));
    col = mix3(col, hash(Math.floor(u * 40), Math.floor(v * 40), 77) > 0.6 ? hex(0xa89868) : hex(0xb8b6a8), spot * 0.4);
    col = mix3(col, hex(0x55603a), sm(0.62, 0.8, tfbm(u, v, 5, 4, 78)) * 0.3); // moss
    return [...col, n * 0.75 + strata * 0.12 - crack * 0.6 - fine * 0.2 + spot * 0.05, 0.82 + crack * 0.1 - spot * 0.1];
  }, 8));
}
export function barkSet() {
  // u around the trunk, v up it: vertical fissured ridges with horizontal ring scars
  return once('bark', () => genSet(1024, 1024, (u, v) => {
    const r = ridgeN(u, v, 12, 3, 4, 80), n = tfbm(u, v, 16, 4, 81);
    const ring = sm(0.07, 0, 0.5 - Math.abs(((v * 10 + tfbm(u, v, 4, 2, 82) * 0.6) % 1) - 0.5));
    let col = mix3(hex(0x3e3226), hex(0x857058), sm(0.3, 0.85, r));
    col = col.map(c => c * (0.85 + n * 0.25) * (1 - ring * 0.4));
    col = mix3(col, hex(0x8a8f6a), sm(0.7, 0.85, tfbm(u, v, 6, 3, 83)) * 0.25);
    return [...col, r * 0.8 + n * 0.2 - ring * 0.2, 0.92];
  }, 7));
}
/* ---------- buildings ---------- */
export function plasterSet(color = 0xeee4d0) {
  return once('plaster' + color, () => genSet(512, 512, (u, v, i, j) => {
    const n = tfbm(u, v, 8, 6, 90), base = hex(color), brush = tfbm2(u, v, 24, 6, 3, 94);
    const fq = tfbm(u, v, 4, 5, 91), fall = sm(0.7, 0.73, fq), lip = sm(0.66, 0.7, fq) * (1 - fall);
    const rows = 10, r = Math.floor(v * rows), fr = v * rows - r, bc = ((u * 5 + (r % 2) * 0.5) % 1);
    const brick = Math.max(sm(0.07, 0, Math.min(fr, 1 - fr)), sm(0.035, 0, Math.min(bc, 1 - bc)));
    const [c1, c2] = worley(u + (n - 0.5) * 0.05, v, 7, 95), crack = sm(0.008, 0, c2 - c1) * sm(0.55, 0.7, tfbm(u, v, 6, 3, 96));
    let col = base.map(c => c * (0.9 + n * 0.1 + (brush - 0.5) * 0.03) * (1 - lip * 0.18));
    const under = mix3(hex(0x9a6a52), hex(0x7e5844), hash(Math.floor(u * 5 + (r % 2) * 0.5), r, 97)).map(c => c * (0.9 + n * 0.15));
    col = mix3(col, mix3(under, [0.72, 0.68, 0.6], brick * 0.85), fall);
    col = col.map(c => c * (1 - crack * 0.45));
    const damp = sm(0.7, 1, v) * (0.4 + tfbm(u, v, 6, 3, 98) * 0.6) * 0.4;                 // rising damp
    const rain = sm(0.62, 0.85, tfbm2(u, v, 40, 2, 3, 93)) * 0.09;                          // rain streaks
    col = mix3(col, hex(0x7a7560), damp).map(c => c * (1 - rain));
    return [...col, n * 0.25 + brush * 0.1 - fall * (0.25 + brick * 0.2) - crack * 0.3, 0.9];
  }, 3));
}
export function timberFrameSet(color = 0xeee4d0) {
  return once('timber' + color, () => {
    const p = plasterSet(color), pi = p.map.image.getContext('2d').getImageData(0, 0, 512, 512).data;
    return genSet(512, 512, (u, v, i, j) => {
      const k = (j * 512 + i) * 4; let col = [pi[k] / 255, pi[k + 1] / 255, pi[k + 2] / 255], h = 0.4;
      const beamW = 0.035, isBeam = u < beamW || u > 1 - beamW || Math.abs(u - 0.5) < beamW * 0.8 || v < beamW || v > 1 - beamW || Math.abs(v - 0.55) < beamW * 0.7 || Math.abs((u - v * 0.5) - 0.0) < beamW * 0.6 && v < 0.55 && u < 0.5 || Math.abs((1 - u) - v * 0.5) < beamW * 0.6 && v < 0.55 && u > 0.5;
      if (isBeam) { const g = woodGrain(u * 2, v, 95); col = hex(0x3b2a1c).map(c => c * (0.8 + g * 0.35)); h = 0.75 + g * 0.1; }
      return [...col, h, isBeam ? 0.8 : 0.93];
    }, 3);
  });
}
export function roofSet() {
  // barrel clay tiles in overlapping courses, each fired a slightly different colour; lichen and soot
  return once('roof', () => genSet(1024, 1024, (u, v, i, j) => {
    const rows = 16, cols = 18, r = Math.floor(v * rows), fr = v * rows - r, cu = u * cols + (r % 2) * 0.5 + (hash(r, 1, 102) - 0.5) * 0.1, c = Math.floor(cu), fc = cu - c;
    const id = hash(c, r, 100), curve = Math.sin(fc * Math.PI), broken = id > 0.985;
    let col = mix3(hex(0xb5532f), hex(0x8a3a22), hash(c, r, 103)).map(x => x * (0.82 + id * 0.3) * (0.7 + curve * 0.38));
    const lap = sm(0.14, 0, 1 - fr), gap = sm(0.08, 0, Math.min(fc, 1 - fc));
    col = col.map(x => x * (1 - lap * 0.55) * (1 - gap * 0.7));
    const lich = tfbm(u, v, 20, 3, 101), moss = sm(0.6, 0.8, tfbm(u, v, 5, 4, 104));
    col = mix3(col, hex(0x5a6a35), moss * 0.4 * (0.6 + lap));
    col = mix3(col, hash(Math.floor(u * 60), Math.floor(v * 60), 105) > 0.5 ? hex(0x9a8f62) : hex(0xa8a496), sm(0.66, 0.8, tfbm(u, v, 60, 3, 101)) * sm(0.5, 0.7, lich) * 0.35);
    if (broken) col = col.map(x => x * 0.35);
    return [...col, (broken ? 0.1 : curve * 0.7 + fr * 0.25) - lap * 0.35 - gap * 0.3, 0.75 + moss * 0.15];
  }, 6));
}
export function stoneWallSet(color = 0x9a948a) {
  // coursed rubble: rows of varying height, blocks of varying length, chipped edges, recessed mortar
  return once('stone' + color, () => genSet(1024, 1024, (u, v) => {
    const rows = 9, rh = [];
    let acc = 0; for (let k = 0; k < rows; k++) { rh.push(acc); acc += 0.7 + hash(k, 0, 120) * 0.6; }
    const vv = v * acc; let r = 0; while (r < rows - 1 && vv >= rh[r + 1]) r++;
    const fr = (vv - rh[r]) / ((r < rows - 1 ? rh[r + 1] : acc) - rh[r]);
    const blocks = 4 + Math.floor(hash(r, 1, 121) * 4), cu = u * blocks + hash(r, 2, 122), c = Math.floor(cu), fc = cu - c;
    const chip = (tfbm(u, v, 24, 3, 123) - 0.5) * 0.1;
    const edge = Math.min(fr * 1.6, (1 - fr) * 1.6, fc * blocks * 0.25, (1 - fc) * blocks * 0.25) + chip;
    const mortar = sm(0.07, 0.01, edge), ao = sm(0.2, 0.04, edge);
    const n = tfbm(u, v, 20, 5, 111) * 0.7 + tfbm(u, v, 90, 2, 116) * 0.3, id = hash(((c % blocks) + blocks) % blocks, r, 112);
    let col = hex(color).map((x, k) => x * (0.72 + id * 0.4) * (0.85 + n * 0.22) * (k === 0 ? 1 + (hash(c, r, 113) - 0.5) * 0.12 : 1));
    col = col.map(x => x * (1 - ao * 0.25));
    col = mix3(col, [0.42, 0.4, 0.37].map(x => x * (0.8 + n * 0.3)), mortar);
    col = mix3(col, hex(0x4c5a3a), sm(0.65, 0.85, tfbm(u, v, 4, 4, 114)) * sm(0.5, 1, v) * 0.55);  // algae low down
    col = mix3(col, [0.85, 0.84, 0.8], sm(0.7, 0.85, tfbm(u, v, 12, 3, 115)) * 0.2);            // salt bloom
    const bulge = sm(0, 0.25, edge);
    return [...col, bulge * 0.55 + n * 0.35 - mortar * 0.5, 0.88];
  }, 6));
}
/* ---------- foliage cards ---------- */
export function leafTexture() { // palm frond: tapering leaflets off a midrib, sunlit tips, a few torn or browned
  return once('leaf', () => {
    const W = 256, H = 1024, [c, x] = cv(W, H);
    for (let y = 14; y < H - 6; y += 9) {
      const k = y / H, len = (W / 2 - 6) * Math.sin(Math.min(1, k * 1.25) * Math.PI) * 0.95 + 6;
      for (const s of [-1, 1]) {
        if (Math.random() < 0.05) continue; // torn leaflet
        const l = len * (0.82 + Math.random() * 0.18), g = 92 + Math.random() * 46, brown = Math.random() < 0.06;
        const grd = x.createLinearGradient(W / 2, y, W / 2 + s * l, y + 44);
        if (brown) { grd.addColorStop(0, 'rgb(120,104,52)'); grd.addColorStop(1, 'rgb(168,138,74)'); }
        else { grd.addColorStop(0, `rgb(${52 + Math.random() * 18 | 0},${g | 0},${32})`); grd.addColorStop(0.6, `rgb(${80 + Math.random() * 30 | 0},${g + 22 | 0},${38})`); grd.addColorStop(1, `rgb(${120 + Math.random() * 40 | 0},${g + 40 | 0},${46})`); }
        // each leaflet a thin lance: two curves meeting at the tip
        x.fillStyle = grd; x.beginPath(); x.moveTo(W / 2, y - 3); x.quadraticCurveTo(W / 2 + s * l * 0.6, y + 6, W / 2 + s * l, y + 46);
        x.quadraticCurveTo(W / 2 + s * l * 0.55, y + 14, W / 2, y + 4); x.closePath(); x.fill();
        x.strokeStyle = 'rgba(30,50,16,0.35)'; x.lineWidth = 1; x.beginPath(); x.moveTo(W / 2, y); x.quadraticCurveTo(W / 2 + s * l * 0.6, y + 9, W / 2 + s * l, y + 46); x.stroke();
      }
    }
    const rib = x.createLinearGradient(0, 0, 0, H); rib.addColorStop(0, '#8a8440'); rib.addColorStop(1, '#5f6a2c');
    x.strokeStyle = rib; x.lineWidth = 8; x.beginPath(); x.moveTo(W / 2, 0); x.lineTo(W / 2, H); x.stroke();
    x.strokeStyle = 'rgba(255,250,200,0.35)'; x.lineWidth = 2; x.beginPath(); x.moveTo(W / 2 - 2, 0); x.lineTo(W / 2 - 2, H); x.stroke();
    return tex(c, true, false);
  });
}
export function foliageTexture(hue = 0) { // a leafy cluster card with alpha: back leaves darker, sunlit leaves on top, twigs
  return once('fol' + hue, () => {
    const S = 512, [c, x] = cv(S, S), R = S * 0.42;
    for (let k = 0; k < 6; k++) { x.strokeStyle = 'rgba(70,50,30,0.9)'; x.lineWidth = 4; x.beginPath(); x.moveTo(S / 2, S / 2); x.lineTo(S / 2 + (Math.random() - 0.5) * S * 0.6, S / 2 + (Math.random() - 0.5) * S * 0.6); x.stroke(); }
    const leaves = [];
    for (let k = 0; k < 900; k++) { const a = Math.random() * Math.PI * 2, r = Math.pow(Math.random(), 0.7) * R; leaves.push([S / 2 + Math.cos(a) * r, S / 2 + Math.sin(a) * r * 0.9, r]); }
    leaves.sort((p, q) => q[1] - p[1] + (Math.random() - 0.5) * 60); // lower (shaded) leaves first, upper (lit) on top
    for (const [px, py, r] of leaves) {
      const lit = 0.55 + (1 - r / R) * 0.2 + Math.random() * 0.3 - (py / S) * 0.3;
      const g = (112 + hue * 18) * lit, rr = (52 + hue * 30 + Math.random() * 14) * lit, b = (28 + Math.random() * 10) * lit;
      const len = 15 + Math.random() * 11, wid = 6 + Math.random() * 4, rot = Math.random() * 6.3;
      x.save(); x.translate(px, py); x.rotate(rot);
      const gr = x.createLinearGradient(0, -wid, 0, wid); gr.addColorStop(0, `rgb(${rr * 1.15 | 0},${g * 1.15 | 0},${b | 0})`); gr.addColorStop(1, `rgb(${rr * 0.8 | 0},${g * 0.8 | 0},${b * 0.8 | 0})`);
      x.fillStyle = gr; x.beginPath(); x.moveTo(-len, 0); x.quadraticCurveTo(0, -wid * 1.4, len, 0); x.quadraticCurveTo(0, wid * 1.4, -len, 0); x.fill();
      x.strokeStyle = 'rgba(20,30,10,0.25)'; x.lineWidth = 1; x.beginPath(); x.moveTo(-len * 0.9, 0); x.lineTo(len * 0.9, 0); x.stroke(); x.restore();
    }
    return tex(c, true, false);
  });
}
export function grassTuftTexture() { // tapered blades, darker at the root, some seed heads and dry blades
  return once('tuft', () => {
    const W = 256, H = 256, [c, x] = cv(W, H);
    for (let k = 0; k < 120; k++) {
      const bx = 20 + Math.random() * (W - 40), h = 100 + Math.random() * 140, lean = (Math.random() - 0.5) * 90, dry = Math.random() < 0.12, g = 100 + Math.random() * 60;
      const top = dry ? `rgb(178,160,96)` : `rgb(${90 + Math.random() * 60 | 0},${g + 30 | 0},${48})`, base = dry ? 'rgb(120,104,60)' : `rgb(${40 + Math.random() * 20 | 0},${g * 0.6 | 0},${26})`;
      const gr = x.createLinearGradient(0, H, 0, H - h); gr.addColorStop(0, base); gr.addColorStop(1, top);
      const w = 3 + Math.random() * 3, tx = bx + lean, ty = H - h, mx = bx + lean * 0.3, my = H - h * 0.6;
      x.fillStyle = gr; x.beginPath(); x.moveTo(bx - w, H); x.quadraticCurveTo(mx - w * 0.6, my, tx, ty); x.quadraticCurveTo(mx + w * 0.6, my, bx + w, H); x.closePath(); x.fill();
      if (!dry && Math.random() < 0.08) { x.fillStyle = 'rgb(190,170,110)'; for (let s = 0; s < 6; s++) { x.beginPath(); x.ellipse(tx + (Math.random() - 0.5) * 4, ty + s * 5, 2, 4, lean * 0.01, 0, 7); x.fill(); } }
    }
    return tex(c, true, false);
  });
}
export function netTexture() { // knotted fishing net with floats along the head rope, alpha-cut
  return once('net', () => {
    const S = 256, [c, x] = cv(S, S);
    x.strokeStyle = 'rgba(150,128,92,0.95)'; x.lineWidth = 2;
    for (let k = -S; k < S * 2; k += 16) { x.beginPath(); x.moveTo(k, 0); x.lineTo(k + S * 0.55, S); x.stroke(); x.beginPath(); x.moveTo(k, 0); x.lineTo(k - S * 0.55, S); x.stroke(); }
    x.fillStyle = 'rgba(120,98,66,1)'; for (let k = 0; k < 400; k++) { x.fillRect(Math.random() * S, Math.random() * S, 2, 2); }
    x.strokeStyle = 'rgba(110,88,60,1)'; x.lineWidth = 5; x.beginPath(); x.moveTo(0, 3); x.lineTo(S, 3); x.stroke();
    for (let k = 8; k < S; k += 32) { x.fillStyle = '#c8562e'; x.beginPath(); x.ellipse(k, 8, 7, 5, 0, 0, 7); x.fill(); }
    return tex(c, true, true);
  });
}

/* ---------- effects ---------- */
export function softTexture() {
  return once('soft', () => {
    const S = 64, [c, x] = cv(S, S), g = x.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
    g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.4, 'rgba(255,255,255,0.5)'); g.addColorStop(1, 'rgba(255,255,255,0)');
    x.fillStyle = g; x.fillRect(0, 0, S, S); return tex(c, false);
  });
}
export function smokeTexture() {
  return once('smoke', () => {
    const S = 128, [c, x] = cv(S, S);
    for (let i = 0; i < 26; i++) {
      const r = 12 + Math.random() * 26, px = S / 2 + (Math.random() - 0.5) * 50, py = S / 2 + (Math.random() - 0.5) * 50;
      const g = x.createRadialGradient(px, py, 0, px, py, r); g.addColorStop(0, 'rgba(255,255,255,0.32)'); g.addColorStop(1, 'rgba(255,255,255,0)');
      x.fillStyle = g; x.fillRect(0, 0, S, S);
    }
    return tex(c, false);
  });
}
export function foamTexture() {
  return once('foam', () => {
    const S = 128, [c, x] = cv(S, S);
    for (let i = 0; i < 140; i++) {
      const px = S / 2 + (Math.random() - 0.5) * 90, py = S / 2 + (Math.random() - 0.5) * 90, r = 2 + Math.random() * 9;
      const d = Math.hypot(px - S / 2, py - S / 2) / 64;
      const g = x.createRadialGradient(px, py, 0, px, py, r); g.addColorStop(0, `rgba(255,255,255,${0.8 * (1 - d)})`); g.addColorStop(1, 'rgba(255,255,255,0)');
      x.fillStyle = g; x.fillRect(0, 0, S, S);
    }
    return tex(c, false);
  });
}
// legacy single-map helpers
export const deckTexture = () => deckSet().map;
export const detailNoise = () => rockSet().map;

/* ---------- town ---------- */
export function cobbleSet() {
  // rounded setts in loose rows, worn smooth in the middle, dark sandy joints, a few replaced stones
  return once('cobble', () => genSet(1024, 1024, (u, v, i, j) => {
    const wu = u + (tfbm(u, v, 6, 3, 170) - 0.5) * 0.02, wv = v + (tfbm(u, v, 6, 3, 171) - 0.5) * 0.02;
    const rows = 22, r = Math.floor(wv * rows), fr = wv * rows - r, cu = wu * 16 + hash(r, 0, 172) * 0.7, c = Math.floor(cu), fc = cu - c;
    const id = hash(((c % 16) + 16) % 16, r, 173);
    const ex = Math.min(fc, 1 - fc) * 1.6, ey = Math.min(fr, 1 - fr);
    const edge = Math.min(ex, ey) + (tfbm(u, v, 40, 2, 174) - 0.5) * 0.08;
    const dome = Math.sqrt(clamp01(edge * 4.2)), joint = sm(0.07, 0.0, edge);
    const n = tfbm(u, v, 60, 3, 175), speck = hash(i, j, 176);
    let col = mix3(hex(0x8e8678), hex(0x6e675e), id).map((x, k) => x * (0.86 + n * 0.2 + (speck - 0.5) * 0.08) * (k === 0 ? 1 + (hash(c, r, 177) - 0.5) * 0.1 : 1));
    if (id > 0.93) col = col.map(x => x * 0.78);                           // newer, darker stones
    col = col.map(x => x * (0.8 + dome * 0.24));
    col = mix3(col, mix3(hex(0x5a5040), hex(0x6a6a48), tfbm(u, v, 20, 2, 178)), joint);   // sand and moss in the joints
    const grime = sm(0.55, 0.8, tfbm(u, v, 4, 4, 179)); col = col.map(x => x * (1 - grime * 0.15));
    return [...col, dome * 0.8 + n * 0.1 - joint * 0.3, 0.72 - dome * 0.18 + joint * 0.2];
  }, 6));
}
export function plankWallSet(color = 0x7a6448) {
  // weatherboard: overlapping horizontal boards
  return once('boards' + color, () => genSet(512, 512, (u, v) => {
    const rows = 12, r = Math.floor(v * rows), fr = v * rows - r, g = woodGrain(u * 3 + hash(r, 1, 180), fr * 0.3 + r * 0.21, 181 + r, 10);
    const lap = sm(0.0, 0.25, fr), tone = 0.85 + hash(r, 2, 182) * 0.25;
    const col = hex(color).map(x => x * tone * (0.75 + g * 0.35) * (0.7 + lap * 0.3));
    return [...col, lap * 0.6 + g * 0.1, 0.85];
  }, 3));
}
export function signTexture(text, sub = '', bg = '#2a1d14', fg = '#e8c872', icon = '') {
  return once('sign' + text + sub, () => {
    const W = 512, H = 160, [c, x] = cv(W, H);
    const gr = x.createLinearGradient(0, 0, 0, H); gr.addColorStop(0, bg); gr.addColorStop(1, '#120c08'); x.fillStyle = gr; x.fillRect(0, 0, W, H);
    for (let k = 0; k < 700; k++) { x.fillStyle = `rgba(0,0,0,${Math.random() * 0.12})`; x.fillRect(Math.random() * W, Math.random() * H, 40 + Math.random() * 120, 1 + Math.random() * 2); }
    x.strokeStyle = fg; x.lineWidth = 6; x.strokeRect(12, 12, W - 24, H - 24); x.lineWidth = 2; x.strokeRect(22, 22, W - 44, H - 44);
    x.fillStyle = fg; x.textAlign = 'center'; x.textBaseline = 'middle';
    x.font = `700 ${sub ? 50 : 60}px Georgia, 'Times New Roman', serif`; x.fillText((icon ? icon + ' ' : '') + text, W / 2, sub ? H / 2 - 16 : H / 2 + 2);
    if (sub) { x.font = `italic 30px Georgia, serif`; x.fillText(sub, W / 2, H / 2 + 34); }
    const id = x.getImageData(0, 0, W, H); for (let i = 0; i < id.data.length; i += 4) { const n = (Math.random() - 0.5) * 16; id.data[i] += n; id.data[i + 1] += n; id.data[i + 2] += n; } x.putImageData(id, 0, 0);
    return tex(c, true, false);
  });
}
export function awningTexture(a = '#b8322a', b = '#efe6d2') {
  return once('awn' + a + b, () => {
    const W = 256, H = 256, [c, x] = cv(W, H);
    for (let k = 0; k < 8; k++) { x.fillStyle = k % 2 ? b : a; x.fillRect(k * W / 8, 0, W / 8, H); }
    const id = x.getImageData(0, 0, W, H);
    for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) { const k = (j * W + i) * 4, n = ((i + j) % 2 ? 6 : -6) + (tfbm(i / W, j / H, 6, 3, 190) - 0.5) * 50 - j / H * 18; id.data[k] += n; id.data[k + 1] += n; id.data[k + 2] += n; }
    x.putImageData(id, 0, 0); return tex(c);
  });
}

// carved and painted transom panel above the stern lights: gilt acanthus scrolls either side of a star cartouche
const _carv = {};
export function transomCarving(pirate) {
  if (_carv[pirate]) return _carv[pirate];
  const W = 1024, H = 160, c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d');
  const bg = pirate ? '#1c1510' : '#1c2a4a', gold = pirate ? '#5a4a34' : '#e0b454', dk = pirate ? '#0e0a08' : '#8a6a24';
  x.fillStyle = bg; x.fillRect(0, 0, W, H);
  x.strokeStyle = gold; x.lineWidth = 6; x.strokeRect(6, 6, W - 12, H - 12); x.lineWidth = 2; x.strokeRect(16, 16, W - 32, H - 32);
  const scroll = (cx, dir) => { // a running vine of curls
    x.lineCap = 'round';
    for (let k = 0; k < 4; k++) {
      const ox = cx + dir * k * 95, oy = H / 2 + (k % 2 ? 14 : -14);
      x.strokeStyle = dk; x.lineWidth = 12; x.beginPath(); x.arc(ox + 2, oy + 3, 30, 0, Math.PI * 1.6 * (k % 2 ? 1 : -1), k % 2 === 0); x.stroke();
      x.strokeStyle = gold; x.lineWidth = 9; x.beginPath(); x.arc(ox, oy, 30, 0, Math.PI * 1.6 * (k % 2 ? 1 : -1), k % 2 === 0); x.stroke();
      x.fillStyle = gold; for (let l = 0; l < 3; l++) { x.beginPath(); x.ellipse(ox + dir * (34 + l * 9), oy + (k % 2 ? -1 : 1) * (18 + l * 10), 14, 6, dir * (0.6 + l * 0.3), 0, Math.PI * 2); x.fill(); }
    }
    x.strokeStyle = gold; x.lineWidth = 6; x.beginPath(); x.moveTo(cx, H / 2); x.bezierCurveTo(cx + dir * 120, H * 0.15, cx + dir * 240, H * 0.85, cx + dir * 380, H / 2); x.stroke();
  };
  scroll(W / 2 - 110, -1); scroll(W / 2 + 110, 1);
  // cartouche with an eight-pointed star
  x.fillStyle = dk; x.beginPath(); x.ellipse(W / 2 + 3, H / 2 + 3, 82, 62, 0, 0, Math.PI * 2); x.fill();
  x.fillStyle = gold; x.beginPath(); x.ellipse(W / 2, H / 2, 82, 62, 0, 0, Math.PI * 2); x.fill();
  x.fillStyle = bg; x.beginPath(); x.ellipse(W / 2, H / 2, 68, 50, 0, 0, Math.PI * 2); x.fill();
  x.fillStyle = gold; x.beginPath(); for (let k = 0; k < 16; k++) { const r = k % 2 ? 14 : (k % 4 ? 30 : 44), a = k / 16 * Math.PI * 2 - Math.PI / 2; x.lineTo(W / 2 + Math.cos(a) * r * 1.1, H / 2 + Math.sin(a) * r * 0.95); } x.closePath(); x.fill();
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return (_carv[pirate] = t);
}
