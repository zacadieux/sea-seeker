// Human figures for crews, pirates and the captain. Each body segment is one merged mesh with vertex
// colours (cloth/skin) plus an optional metal mesh, so a figure costs ~10 draw calls but has faces,
// hands, knees, elbows and layered clothing.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const CLOTH = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82, side: THREE.DoubleSide });
const SKIN = new Set(); // colours used for skin, so cloth detail is not drawn on faces and hands
// Fabric detail without UVs: a woven thread pattern and soft creases, evaluated in the body part's own
// space (so it moves with the limb) and applied as bump + tone + roughness. Skin gets fine pores only.
CLOTH.onBeforeCompile = sh => {
  sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute float fab; varying float vFab; varying vec3 vOP;')
    .replace('#include <begin_vertex>', '#include <begin_vertex>\nvFab = fab; vOP = position;');
  sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
varying float vFab; varying vec3 vOP;
float cH(vec3 p){ return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
float cN(vec3 p){ vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(cH(i), cH(i + vec3(1,0,0)), f.x), mix(cH(i + vec3(0,1,0)), cH(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(cH(i + vec3(0,0,1)), cH(i + vec3(1,0,1)), f.x), mix(cH(i + vec3(0,1,1)), cH(i + vec3(1,1,1)), f.x), f.y), f.z); }
float cCrease, cWeave; // tone terms, 0..1
float clothH(vec3 p, float fab, float fw){ // returns a height in metres
  cCrease = cN(p * vec3(9.0, 3.5, 9.0)) * 0.7 + cN(p * 22.0) * 0.3;          // folds run mostly across the limb
  float K = 1400.0, a = sin(p.x * K + p.z * K * 0.7), b = sin(p.y * K);
  cWeave = (a * 0.5 + 0.5) * (b * 0.5 + 0.5) * (1.0 - smoothstep(0.0012, 0.004, fw));
  float pore = cN(p * 500.0) * (1.0 - smoothstep(0.001, 0.003, fw));
  return mix(pore * 0.00025, cCrease * 0.01 + cWeave * 0.00015, fab);
}`)
    .replace('#include <color_fragment>', `#include <color_fragment>
  float cFw = length(fwidth(vOP));
  float cHv = clothH(vOP, vFab, cFw);
  diffuseColor.rgb *= mix(1.0, 0.86 + cCrease * 0.2 + cWeave * 0.05, vFab);
  diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(1.03, 0.99, 0.95), vFab * cN(vOP * 3.0) * 0.4); // sun-faded and soiled patches`)
    .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n  roughnessFactor = mix(0.6, 0.8 + cCrease * 0.12, vFab);')
    .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
  { vec3 dpx = dFdx(-vViewPosition), dpy = dFdy(-vViewPosition); float hx = dFdx(cHv), hy = dFdy(cHv);
    vec3 r1 = cross(dpy, normal), r2 = cross(normal, dpx); float det = dot(dpx, r1);
    vec3 gr = sign(det) * (hx * r1 + hy * r2) * 2.0;
    normal = normalize(abs(det) * normal - gr); }`);
};
const METAL = new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.85, roughness: 0.32 });
const TAU = Math.PI * 2;
const pick = (R, a) => a[Math.floor(R() * a.length)];

const lathe = (pts, seg = 12, ps = 0, pl = TAU) => new THREE.LatheGeometry(pts.map(([r, y]) => new THREE.Vector2(r, y)), seg, ps, pl);
// soft vertical folds in cloth: push a lathe's vertices in and out around the axis, more toward the hem
function folds(geo, n, amp, yTop, yBot) {
  const p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) { const x = p.getX(i), y = p.getY(i), z = p.getZ(i), r = Math.hypot(x, z); if (r < 1e-3) continue;
    const k = Math.min(1, Math.max(0, (yTop - y) / (yTop - yBot))), a = Math.atan2(x, z), f = 1 + amp * k * (Math.sin(n * a) * 0.7 + Math.sin(n * 2.3 * a + 1.3) * 0.3);
    p.setXYZ(i, x * f, y, z * f); }
  geo.computeVertexNormals(); return geo;
}
const sph = (r, ws = 10, hs = 8, ps = 0, pl = TAU, ts = 0, tl = Math.PI) => new THREE.SphereGeometry(r, ws, hs, ps, pl, ts, tl);
const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);
const cyl = (a, b, h, s = 8) => new THREE.CylinderGeometry(a, b, h, s);
const tor = (r, t, rs = 5, ts = 14) => new THREE.TorusGeometry(r, t, rs, ts);

// a hand hanging along -y from (0,y0,0): rounded palm, four curled fingers, thumb (s = side)
function hand(P, skin, y0, s, k = 1) {
  P.add(sph(1, 10, 8), skin, [0, y0 - 0.045 * k, 0.004 * k], [0, 0, 0], [0.036 * k, 0.05 * k, 0.019 * k]);
  const fing = new THREE.CapsuleGeometry(0.0095 * k, 0.04 * k, 3, 6);
  for (let i = 0; i < 4; i++) { const x = (-0.022 + i * 0.0147) * k, len = i === 0 || i === 3 ? 0.9 : 1; P.add(fing, skin, [x, y0 - (0.1 - (i === 0 || i === 3 ? 0.004 : 0)) * k, 0.018 * k], [0.55, 0, 0], [1, len, 1]); }
  P.add(new THREE.CapsuleGeometry(0.011 * k, 0.035 * k, 3, 6), skin, [-s * 0.03 * k, y0 - 0.055 * k, 0.022 * k], [0.4, 0, s * 0.6]);
}
// a list of coloured, transformed pieces that becomes one geometry
class Part {
  constructor() { this.cloth = []; this.metal = []; }
  add(geo, color, [x, y, z] = [0, 0, 0], [rx, ry, rz] = [0, 0, 0], [sx, sy, sz] = [1, 1, 1], metal = false) {
    const g = geo.index ? geo : geo; const m = new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(sx, sy, sz));
    const c = g.clone().applyMatrix4(m); const n = c.attributes.position.count, col = new Float32Array(n * 3), cc = new THREE.Color(color);
    for (let i = 0; i < n; i++) { col[i * 3] = cc.r; col[i * 3 + 1] = cc.g; col[i * 3 + 2] = cc.b; }
    c.setAttribute('color', new THREE.BufferAttribute(col, 3));
    c.setAttribute('fab', new THREE.BufferAttribute(new Float32Array(n).fill(SKIN.has(color) ? 0 : 1), 1));
    for (const k of Object.keys(c.attributes)) if (!['position', 'normal', 'uv', 'color', 'fab'].includes(k)) c.deleteAttribute(k);
    (metal ? this.metal : this.cloth).push(c); return this;
  }
  build(parent, shadow = true, dy = 0) {
    for (const [list, mat] of [[this.cloth, CLOTH], [this.metal, METAL]]) {
      if (!list.length) continue;
      const geo = mergeGeometries(list); if (dy) geo.translate(0, dy, 0);
      const m = new THREE.Mesh(geo, mat); m.castShadow = shadow; m.receiveShadow = true; parent.add(m);
    }
  }
}

function jitter(hex, R, a = 0.08) { const c = new THREE.Color(hex); const k = 1 + (R() - 0.5) * a * 2; return c.multiplyScalar(k).getHex(); }

// opts: { pirate, captain, town (townsfolk), woman, apron, R (random fn) }
export function buildPerson(opts = {}) {
  const R = opts.R || Math.random, pirate = !!opts.pirate, captain = !!opts.captain, town = !!opts.town, woman = town && (opts.woman ?? R() < 0.45);
  const skin = jitter(pick(R, [0xe8bf9a, 0xd6a27c, 0xb98260, 0x8d5a3c, 0x6e4430, 0xf0cfae]), R, 0.04); SKIN.add(skin);
  const hairC = pick(R, [0x1a120c, 0x2e1d10, 0x4a2e18, 0x6b4a2a, 0x8a5a2a, 0x2a2a2a, 0x8a8a84]);
  let shirt, pants, vest = null, coat = null, sash = null, stock = 0xd8d0bc, shoe = 0x1f150e, boots = false;
  if (captain) { shirt = 0xf2eee4; vest = 0xc9b27a; coat = 0x1a2846; pants = 0xe6dcc4; stock = 0xf0ece2; }
  else if (pirate) {
    shirt = jitter(pick(R, [0xd9cfb8, 0x6b1d1d, 0x3a2a22, 0x2c2c2c, 0x5a4a30, 0x7a6a50]), R);
    pants = jitter(pick(R, [0x2a241c, 0x3c3226, 0x4a3b2a, 0x1e1a16, 0x5a4a38]), R);
    if (R() < 0.5) vest = jitter(pick(R, [0x2a1d14, 0x4a1a14, 0x1c1c1c, 0x3a3020]), R);
    sash = pick(R, [0x8a1a1a, 0x6a1a4a, 0x1a3a6a, 0xa0601a]); boots = R() < 0.55; shoe = 0x18120d;
  } else if (town) {
    shirt = jitter(pick(R, [0xf0ede4, 0xe8e2d0, 0xd9d4c6, 0xe6dcc0]), R, 0.04);
    pants = jitter(pick(R, [0x3a3024, 0x4a4034, 0x2a2a30, 0x6a5a40, 0x8a7a5a, 0x50483e]), R);
    if (R() < 0.6 && !woman) vest = jitter(pick(R, [0x5a2a1e, 0x2a3a2a, 0x6a5a3a, 0x2a2a3a, 0x7a3a2a]), R);
    if (!woman && R() < 0.35) coat = jitter(pick(R, [0x4a3a2a, 0x2a3a30, 0x3a2a3a, 0x5a4a3a, 0x6a5038]), R);
    if (woman) { stock = 0xe8e0d0; pants = stock; }
    boots = !woman && R() < 0.3;
  } else {
    shirt = jitter(pick(R, [0xf0ede4, 0xe8e2d0, 0xd9d4c6, 0x7a2f2a, 0x2d4f7a]), R, 0.05);
    pants = jitter(pick(R, [0xe8e2d4, 0xcfc6b0, 0x2b3550, 0x3a3a44]), R, 0.05);
    if (R() < 0.4) vest = jitter(pick(R, [0x1e2a44, 0x8a7d62, 0x3a2a1e]), R);
  }
  const barefoot = !captain && !town && !boots && R() < 0.35, rolled = !captain && !woman && R() < (town ? 0.3 : 0.5);
  const dress = woman ? jitter(pick(R, [0x6a2a2a, 0x2a3a5a, 0x4a5a3a, 0x8a7a5a, 0x5a3a5a, 0xa08a6a, 0x3a4a5a]), R) : null;
  const apron = opts.apron ?? (woman && R() < 0.55);
  const sleeve = coat || shirt;

  const g = new THREE.Group();
  // ---- torso, hips, head (static) ----
  const T = new Part(), U = new Part(), EP = new Part(); // T: hips and legs-side clothing, U: chest, arms-side clothing, neck
  T.add(lathe([[0.001, 0.82], [0.15, 0.84], [0.172, 0.93], [0.162, 1.04], [0.001, 1.05]]), pants, [0, 0, 0], [0, 0, 0], [1, 1, 0.68]);
  U.add(lathe([[0.001, 1.0], [0.158, 1.0], [0.152, 1.08], [0.168, 1.2], [0.185, 1.32], [0.176, 1.42], [0.125, 1.485], [0.06, 1.515], [0.001, 1.52]], 14), shirt, [0, 0, 0], [0, 0, 0], [1, 1, 0.64]);
  for (const s of [-1, 1]) U.add(sph(0.066, 12, 8), sleeve, [s * 0.188, 1.42, 0], [0, 0, 0], [0.9, 0.85, 0.95]);
  if (vest) U.add(lathe([[0.168, 1.0], [0.162, 1.1], [0.176, 1.22], [0.19, 1.34], [0.17, 1.44]], 14, -1.9, 3.8), vest, [0, 0, 0.004], [0, 0, 0], [1.03, 1, 0.68]);
  if (coat) {
    U.add(folds(lathe([[0.27, 0.56], [0.23, 0.8], [0.19, 1.02], [0.2, 1.2], [0.205, 1.33], [0.19, 1.44], [0.13, 1.5]], 28, 0.45, TAU - 0.9), 7, 0.06, 0.98, 0.56), coat, [0, 0, 0], [0, 0, 0], [0.9, 1, 0.72]);
    const lace = captain ? 0xd8b04a : new THREE.Color(coat).multiplyScalar(0.7).getHex();
    for (const s of [-1, 1]) {
      U.add(box(0.13, 0.035, 0.03), coat, [s * 0.17, 0.86, 0.06], [0.08, s * -0.75, 0]);                          // pocket flap on each skirt
      if (captain) for (let k = 0; k < 3; k++) U.add(sph(0.009, 6, 4), 0xd8b04a, [s * (0.17 - k * 0.025), 0.835, 0.08 - k * 0.022], [0, 0, 0], [1, 1, 1], true);
      U.add(box(0.012, 0.42, 0.012), lace, [s * 0.018, 0.77, -0.178], [0, 0, 0], [1, 1, 1], captain);              // edges of the back vent
      U.add(box(0.06, 0.3, 0.012), captain ? 0xf2eee4 : coat, [s * 0.1, 1.33, 0.112], [-0.12, s * 0.22, s * 0.06]);    // turned-back lapel
      if (captain) U.add(box(0.008, 0.3, 0.014), 0xd8b04a, [s * 0.129, 1.33, 0.108], [-0.12, s * 0.22, s * 0.06], [1, 1, 1], true);
    }
    U.add(tor(0.14, 0.03, 5, 16, ), coat, [0, 1.49, 0], [Math.PI / 2, 0, 0], [1, 0.7, 1]); // collar
    const btn = captain ? 0xd8b04a : 0x8a7a60;
    for (let k = 0; k < 4; k++) for (const s of [-1, 1]) U.add(sph(0.012, 6, 4), btn, [s * 0.065, 1.36 - k * 0.09, 0.128], [0, 0, 0], [1, 1, 1], true);
    if (captain) {
      U.add(box(0.07, 0.02, 0.03), 0xd8b04a, [0, 1.47, 0.07], [0, 0, 0], [1, 1, 1], true); // epaulette hint
      for (const s of [-1, 1]) {
        EP.add(sph(1, 12, 6, 0, TAU, 0, Math.PI / 2), 0xd8b04a, [s * 0.2, 1.465, 0], [0, 0, s * -0.35], [0.075, 0.025, 0.07], true); // epaulette pad
        for (let k = 0; k < 9; k++) { const a = (k / 8 - 0.5) * 2.4; EP.add(cyl(0.006, 0.006, 0.07, 4), 0xc9a040, [s * (0.255 + Math.cos(a) * 0.012), 1.415, Math.sin(a) * 0.06], [0, 0, s * 0.35], [1, 1, 1], true); } // bullion fringe
      }
      for (let k = 0; k < 5; k++) U.add(sph(0.009, 6, 4), 0xd8b04a, [0, 1.06 + k * 0.06, 0.112 + (k > 2 ? 0.005 : 0)], [0, 0, 0], [1, 1, 1], true);
    }
  }
  if (dress) { // full skirt to the ankle, laced bodice
    T.add(folds(lathe([[0.15, 1.06], [0.163, 1.0], [0.215, 0.82], [0.265, 0.55], [0.3, 0.3], [0.315, 0.14], [0.3, 0.12], [0.001, 0.12]], 40), 9, 0.07, 0.95, 0.14), dress, [0, 0, 0], [0, 0, 0], [1, 1, 0.85]);
    U.add(lathe([[0.001, 0.975], [0.18, 0.98], [0.17, 1.04], [0.172, 1.14], [0.182, 1.26], [0.174, 1.335], [0.12, 1.36]], 18), dress, [0, 0, 0], [0, 0, 0], [1.08, 1, 0.8]); // bodice, worn over the skirt's waistband
    for (let k = 0; k < 4; k++) for (const sg of [-1, 1]) U.add(box(0.034, 0.005, 0.005), 0x2a1e16, [0, 1.1 + k * 0.05, 0.139], [0, 0, sg * 0.55]); // criss-cross lacing
    if (R() < 0.5) U.add(lathe([[0.205, 1.47], [0.215, 1.4], [0.205, 1.31]], 18), jitter(pick(R, [0xd8ccb0, 0x8a6a4a, 0x6a2a3a, 0x3a4a5a]), R), [0, 0, -0.01], [0, 0, 0], [1.02, 1, 0.82]); // shawl
  } else T.add(tor(0.162, 0.024, 5, 18), 0x2a1a10, [0, 1.03, 0], [Math.PI / 2, 0, 0], [1, 0.68, 1]); // belt
  if (apron) { const ar = dress ? 1.075 : 1; T.add(folds(lathe([[0.17 * ar, 1.04], [0.2 * ar, 0.8], [0.25 * ar, 0.45], [0.27 * ar, 0.3]], 16, -0.7, 1.4), 5, 0.05, 0.9, 0.3), 0xe8e2d4, [0, 0, 0.015], [0, 0, 0], [1, 1, 0.88]); T.add(tor(0.17 * ar, 0.008, 3, 20), 0xe8e2d4, [0, 1.03, 0.0], [Math.PI / 2, 0, 0], [1, 0.88, 1]); } // apron with its waist tie
  if (!dress) T.add(box(0.06, 0.05, 0.015), 0xc9a24a, [0, 1.03, 0.112], [0, 0, 0], [1, 1, 1], true);
  if (sash) { T.add(tor(0.172, 0.04, 6, 18), sash, [0, 0.99, 0], [Math.PI / 2 + 0.12, 0, 0], [1, 0.7, 1]); T.add(box(0.07, 0.28, 0.02), sash, [0.12, 0.86, 0.08], [0, 0.4, 0.15]); }
  if (pirate && R() < 0.7) { // cutlass on the hip
    T.add(box(0.035, 0.62, 0.008), 0xb8bcc0, [-0.2, 0.68, 0.05], [0.2, 0, 0.12], [1, 1, 1], true);
    T.add(tor(0.05, 0.008, 4, 10, ), 0xc9a24a, [-0.235, 1.0, 0.06], [0, Math.PI / 2, 0], [1, 1, 1], true);
    T.add(cyl(0.015, 0.015, 0.1, 6), 0x2a1a10, [-0.24, 1.04, 0.065], [0.2, 0, 0.12]);
  }
  if (captain) { // a sea officer's hanger: scabbard, brass chape and locket, guard and grip
    T.add(cyl(0.018, 0.014, 0.7, 6), 0x1a120c, [0.2, 0.62, -0.06], [0.25, 0, -0.1], [1, 1, 0.5]);
    T.add(cyl(0.02, 0.02, 0.05, 6), 0xd8b04a, [0.226, 0.94, -0.0], [0.25, 0, -0.1], [1, 1, 0.55], true);
    T.add(cyl(0.016, 0.004, 0.06, 6), 0xd8b04a, [0.17, 0.27, -0.15], [0.25, 0, -0.1], [1, 1, 0.55], true);
    T.add(tor(0.035, 0.006, 4, 10, ), 0xd8b04a, [0.232, 1.0, 0.02], [0.25, Math.PI / 2, 0], [1, 1, 1], true);
    T.add(cyl(0.014, 0.012, 0.1, 6), 0x2a1a10, [0.236, 1.05, 0.035], [0.25, 0, -0.1]);
    T.add(sph(0.02, 6, 4), 0xd8b04a, [0.24, 1.105, 0.05], [0, 0, 0], [1, 1, 1], true);
  }
  // neck & head
  U.add(cyl(0.048, 0.055, 0.12, 10), skin, [0, 1.56, 0.005]);
  if (!coat) U.add(tor(0.06, 0.018, 4, 12), shirt, [0, 1.515, 0.01], [Math.PI / 2, 0, 0]);
  else U.add(cyl(0.06, 0.065, 0.06, 10), 0xf2eee4, [0, 1.535, 0.005]); // stock
  const H = new Part();
  const beard0 = pirate ? R() < 0.7 : captain || woman ? false : R() < 0.35;
  const hy = 1.685, iris = pick(R, [0x3a2a1a, 0x4a6a8a, 0x5a6a3a, 0x2a1a10, 0x6a5a3a]);
  H.add(sph(0.1, 14, 12), skin, [0, hy, 0], [0, 0, 0], [0.9, 1.06, 1.0]);                       // cranium
  H.add(sph(0.084, 12, 8), skin, [0, hy - 0.055, 0.018], [0, 0, 0], [0.92, 0.82, 0.98]);          // jaw
  H.add(sph(1, 8, 6), skin, [0, hy - 0.008, 0.1], [-0.35, 0, 0], [0.016, 0.03, 0.02]);              // nose bridge and tip
  H.add(sph(0.012, 6, 5), skin, [0, hy - 0.03, 0.109]);
  for (const s of [-1, 1]) { H.add(sph(0.008, 6, 4), skin, [s * 0.011, hy - 0.033, 0.103]); H.add(sph(1, 8, 6), skin, [s * 0.044, hy - 0.012, 0.066], [0, 0, 0], [0.022, 0.012, 0.014]); } // nostril wings, cheekbones
  H.add(sph(1, 8, 6), skin, [0, hy - 0.1, 0.065], [0, 0, 0], [0.032, 0.022, 0.024]);              // chin
  for (const s of [-1, 1]) {
    H.add(sph(0.024, 8, 6), skin, [s * 0.09, hy - 0.005, -0.005], [0, 0, 0], [0.45, 1, 0.8]);        // ears
    H.add(sph(0.014, 8, 6), 0xf4f0e8, [s * 0.034, hy + 0.012, 0.083]);                           // eye
    H.add(sph(0.0085, 8, 6), iris, [s * 0.034, hy + 0.012, 0.0905], [0, 0, 0], [1, 1, 0.5]);       // iris
    H.add(sph(0.0045, 6, 4), 0x0a0806, [s * 0.034, hy + 0.012, 0.0955]);                          // pupil
    H.add(sph(0.0158, 8, 6, 0, TAU, 0, Math.PI * 0.42), skin, [s * 0.034, hy + 0.0135, 0.0835], [0.25, 0, 0]); // upper lid
    H.add(box(0.027, 0.007, 0.01), hairC, [s * 0.037, hy + 0.031, 0.0875], [-0.2, s * 0.25, s * -0.15]);  // brow
  }
  const lip = new THREE.Color(skin).lerp(new THREE.Color(0x9a4a40), 0.45).getHex();
  H.add(sph(1, 10, 6), lip, [0, hy - 0.054, 0.088], [0, 0, 0], [0.022, 0.0055, 0.008]);           // upper lip
  H.add(sph(1, 10, 6), lip, [0, hy - 0.064, 0.086], [0, 0, 0], [0.019, 0.0065, 0.009]);           // lower lip
  H.add(box(0.036, 0.0025, 0.004), 0x3a1a14, [0, hy - 0.0585, 0.0905]);
  if (!woman && !captain && !beard0 && R() < 0.5) H.add(sph(0.084 * 1.04, 18, 10, Math.PI / 2 - 1.45, 2.9, Math.PI * 0.53, Math.PI * 0.33), new THREE.Color(hairC).lerp(new THREE.Color(skin), 0.68).getHex(), [0, hy - 0.055, 0.018], [0, 0, 0], [0.92, 0.82, 0.98]); // stubble shadow over the jaw
  const beard = beard0;
  if (beard) { H.add(sph(0.084 * 1.1, 18, 10, Math.PI / 2 - 1.5, 3.0, Math.PI * 0.42, Math.PI * 0.5), hairC, [0, hy - 0.058, 0.016], [0, 0, 0], [0.93, 0.88, 0.99]); H.add(sph(1, 10, 6), hairC, [0, hy - 0.046, 0.092], [0.2, 0, 0], [0.028, 0.008, 0.012]); } // full beard over the jaw, and a moustache
  if (pirate && R() < 0.3) { H.add(cyl(0.022, 0.022, 0.006, 10), 0x0a0a0a, [0.034, hy + 0.012, 0.096], [Math.PI / 2, 0, 0]); H.add(tor(0.1, 0.004, 3, 20), 0x0a0a0a, [0, hy + 0.03, 0], [Math.PI / 2 - 0.25, 0, 0], [0.92, 1.05, 1]); }
  if (pirate && R() < 0.4) H.add(tor(0.012, 0.003, 4, 8), 0xd8b04a, [0.094, hy - 0.035, 0], [0, Math.PI / 2, 0], [1, 1, 1], true);
  // hair and hats
  H.add(sph(0.106, 18, 10, 0, TAU, 0, Math.PI * 0.52), hairC, [0, hy + 0.008, -0.006], [-0.15, 0, 0], [0.93, 1.05, 1.05]);
  if (woman) { H.add(sph(0.05, 10, 8), hairC, [0, hy + 0.02, -0.11]); H.add(sph(0.104, 16, 8, Math.PI / 2 + 0.95, TAU - 1.9, Math.PI * 0.4, Math.PI * 0.35), hairC, [0, hy - 0.01, -0.02], [0, 0, 0], [0.98, 1, 1.05]); } // hair falls at the sides and back, never over the face
  else if (R() < 0.45 || captain) { H.add(cyl(0.022, 0.012, 0.2, 6), hairC, [0, hy - 0.1, -0.095], [0.25, 0, 0]); // queue
    if (captain) { H.add(cyl(0.025, 0.025, 0.03, 8), 0x0a0a0c, [0, hy - 0.04, -0.11], [0.25, 0, 0]); for (const s of [-1, 1]) H.add(sph(1, 6, 4), 0x0a0a0c, [s * 0.025, hy - 0.035, -0.115], [0, 0, s * 0.5], [0.025, 0.012, 0.008]); } } // ribbon bow
  const hatR = R();
  if (woman) {
    if (hatR < 0.4) { H.add(sph(0.118, 16, 8, 0, TAU, 0, Math.PI * 0.55), 0xf0ebe0, [0, hy + 0.025, -0.03], [-0.45, 0, 0], [0.95, 1.0, 1.05]); H.add(tor(0.104, 0.012, 4, 18), 0xf0ebe0, [0, hy + 0.03, -0.005], [-0.45 + Math.PI / 2, 0, 0]); } // linen cap, set back off the brow
    else if (hatR < 0.65) { H.add(cyl(0.2, 0.2, 0.012, 20), 0xd8c08a, [0, hy + 0.08, 0], [-0.12, 0, 0]); H.add(cyl(0.095, 0.1, 0.07, 14), 0xd8c08a, [0, hy + 0.115, -0.008], [-0.12, 0, 0]); H.add(cyl(0.101, 0.101, 0.02, 14), dress, [0, hy + 0.095, -0.006], [-0.12, 0, 0]); } // straw hat
  } else if (captain) { // bicorne with gold trim
    H.add(sph(1, 16, 8, 0, TAU, 0, Math.PI / 2), 0x14141a, [0, hy + 0.07, -0.01], [0, Math.PI / 2, 0], [0.13, 0.13, 0.27]);
    H.add(new THREE.TorusGeometry(1, 0.035, 4, 24, Math.PI), 0xd8b04a, [0, hy + 0.07, -0.01], [0, 0, 0], [0.27, 0.13, 0.07], true); // gold lace along the brim
    H.add(sph(0.025, 8, 6), 0xd8d0c0, [0.11, hy + 0.13, -0.01]); // cockade
  } else if (hatR < 0.3) { // tricorn
    H.add(lathe([[0.08, 0], [0.19, 0.008], [0.205, 0.065]], 3), pirate ? 0x15120f : 0x1e1a17, [0, hy + 0.07, 0], [0, Math.PI / 3, 0]);
    H.add(lathe([[0.096, 0], [0.098, 0.07], [0.08, 0.1], [0.001, 0.105]], 12), pirate ? 0x15120f : 0x1e1a17, [0, hy + 0.07, 0]);
  } else if (hatR < 0.55 && pirate) { // bandana with knot
    const c = pick(R, [0x8a1a1a, 0x1a3a6a, 0xe0d8c8, 0x2a2a2a]);
    H.add(sph(0.11, 14, 8, 0, TAU, 0, Math.PI * 0.55), c, [0, hy + 0.006, -0.01], [-0.1, 0, 0], [0.95, 1.05, 1.05]);
    H.add(sph(0.025, 8, 6), c, [0, hy - 0.01, -0.11]); H.add(box(0.03, 0.12, 0.012), c, [0.02, hy - 0.07, -0.115], [0.2, 0, 0.3]);
  } else if (hatR < 0.6) { // knit cap
    H.add(lathe([[0.108, 0], [0.106, 0.05], [0.075, 0.12], [0.001, 0.14]], 12), pick(R, [0x7a1a1a, 0x2a3a5a, 0x5a5a5a]), [0, hy + 0.02, -0.005], [-0.15, 0, 0]);
  } else if (hatR < 0.72 && !pirate) { // round sailor's hat
    H.add(cyl(0.16, 0.16, 0.012, 16), 0x1a1a1a, [0, hy + 0.075, 0]); H.add(cyl(0.1, 0.105, 0.09, 14), 0x1a1a1a, [0, hy + 0.12, 0]);
    H.add(cyl(0.106, 0.106, 0.02, 14), 0xe0d8c0, [0, hy + 0.09, 0]);
  }
  const pel = new THREE.Group(); g.add(pel); T.build(pel);
  const SP = 0.98, spine = new THREE.Group(); spine.position.set(0, SP, 0); pel.add(spine); U.build(spine, true, -SP);
  const shoulders = new THREE.Group(); spine.add(shoulders); EP.build(shoulders, true, -SP); // epaulettes: hidden in first person, where they'd sit at the edge of the view
  const head = new THREE.Group(); head.position.set(0, 1.56 - SP, 0); spine.add(head); H.build(head, true, -1.56);
  g.scale.setScalar(captain ? 1 : woman ? 0.92 + R() * 0.07 : 0.95 + R() * 0.1);

  // ---- limbs ----
  const legs = [], knees = [], arms = [], elbows = [], ankles = [];
  for (const s of [-1, 1]) {
    const hip = new THREE.Group(); hip.position.set(s * 0.092, 0.92, 0); pel.add(hip);
    const th = new Part();
    th.add(lathe([[0.001, 0.02], [0.088, 0], [0.084, -0.12], [0.072, -0.3], [0.058, -0.44], [0.001, -0.46]]), pants, [0, 0, 0], [0, 0, 0], [1, 1, 0.95]);
    if (coat) { th.add(box(0.012, 0.02, 0.012), 0xd8b04a, [s * 0.05, -0.4, 0.03], [0, 0, 0], [1, 1, 1], true); th.add(tor(0.06, 0.007, 4, 14), pants, [0, -0.42, 0], [Math.PI / 2, 0, 0], [1, 0.95, 1]); } // garter band and knee buckle
    th.build(hip);
    const knee = new THREE.Group(); knee.position.set(0, -0.44, 0); hip.add(knee);
    const sh = new Part();
    const shinC = barefoot ? skin : boots ? shoe : stock;
    sh.add(sph(0.055, 10, 8), barefoot || !boots ? (rolled && !coat ? skin : stock) : shoe, [0, 0, 0.005]);
    sh.add(lathe([[0.001, 0.01], [0.056, -0.01], [0.057, -0.1], [0.045, -0.3], [0.036, -0.38], [0.001, -0.4]]), shinC);
    if (boots) sh.add(lathe([[0.072, 0.0], [0.068, -0.08], [0.058, -0.12], [0.0575, -0.13]], 12), shoe, [0, 0, 0]);
    sh.build(knee);
    // foot on its own ankle joint, so it can roll heel-to-toe and stay flat on the ground when the knee bends
    const ankle = new THREE.Group(); ankle.position.set(0, -0.385, 0.004); knee.add(ankle);
    const ft = new Part(), fc = barefoot ? skin : shoe;
    ft.add(sph(1, 12, 8), fc, [0, -0.03, 0.04], [0, 0, 0], [0.046, 0.033, 0.115]);                   // foot
    ft.add(sph(1, 10, 6), fc, [0, -0.026, -0.03], [0, 0, 0], [0.04, 0.03, 0.045]);                 // heel
    if (!barefoot) ft.add(box(0.075, 0.014, 0.215), 0x120c08, [0, -0.06, 0.038]);                    // sole
    if (!barefoot && !boots) { ft.add(box(0.07, 0.024, 0.05), 0x120c08, [0, -0.055, -0.05]); ft.add(box(0.04, 0.025, 0.01), 0xc9c4b8, [0, -0.004, 0.105], [0.4, 0, 0], [1, 1, 1], true); } // low heel, buckle
    if (barefoot) for (let i = 0; i < 4; i++) ft.add(sph(0.011, 6, 4), skin, [-0.022 + i * 0.015, -0.045, 0.145 - Math.abs(i - 1.2) * 0.008]); // toes
    ft.build(ankle); ankles.push(ankle);
    legs.push(hip); knees.push(knee);

    const shoulder = new THREE.Group(); shoulder.position.set(s * 0.215, 1.42 - SP, 0); spine.add(shoulder);
    const ua = new Part();
    ua.add(lathe([[0.001, 0.03], [0.05, 0.02], [0.062, -0.02], [0.06, -0.1], [0.053, -0.2], [0.049, -0.26], [0.03, -0.29], [0.001, -0.3]], 14), sleeve);
    ua.build(shoulder);
    const elbow = new THREE.Group(); elbow.position.set(0, -0.27, 0); shoulder.add(elbow);
    const fa = new Part(), bare = rolled && !coat;
    fa.add(sph(0.047, 8, 6), bare ? skin : sleeve);
    fa.add(lathe([[0.001, 0.015], [0.048, 0.005], [0.049, -0.06], [0.043, -0.15], [0.036, -0.21], [0.033, -0.225], [0.001, -0.235]], 14), bare ? skin : sleeve);
    if (!bare && !coat) fa.add(cyl(0.038, 0.04, 0.035, 12), shirt, [0, -0.205, 0]); // cuff
    if (bare) fa.add(tor(0.05, 0.016, 4, 12), shirt, [0, -0.02, 0], [Math.PI / 2, 0, 0]);
    if (coat) fa.add(cyl(0.05, 0.055, 0.07, 10), 0xd8b04a, [0, -0.19, 0]);
    // hand: palm, curled fingers, thumb
    hand(fa, skin, -0.232, s);
    fa.build(elbow);
    arms.push(shoulder); elbows.push(elbow);
  }
  return { g, pel, spine, head, shoulders, legs, knees, ankles, arms, elbows, skirt: !!dress, phase: R() * TAU, idleKind: Math.floor(R() * 4), walk: R() < 0.35, z0: 0, z1: 0, x: 0, dir: 1, look: 0, lookT: 0 };
}
