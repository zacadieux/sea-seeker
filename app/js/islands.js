// Island terrain (texture-splatted), vegetation, harbors and treasure sites.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import * as TX from './textures.js';
import { buildBoat } from './boats.js';
import { mergeStatic } from './merge.js';
import { TAU, clamp, lerp, smooth, fbm, wrand, angDiff } from './state.js';

export const WORLD = 1800;
export const islandF = (I, a) => 1 + 0.16 * Math.sin(3 * a + I.s1) + 0.08 * Math.sin(5 * a + I.s2) + 0.05 * Math.sin(11 * a + I.s3);
// The town island has a straight quay frontage facing its harbor (I.dockA); elsewhere the coast is natural.
export const TOWN = { RQ: 0.94 };
export const islandR = (I, a) => {
  const R = I.r * islandF(I, a);
  if (!I.town) return R;
  const d = angDiff(a, I.dockA), w = smooth(0.62, 0.44, Math.abs(d));
  return w > 0 ? lerp(R, I.r * TOWN.RQ / Math.cos(d), w) : R;
};
// town-local coordinates: u along the quay, w inland from the quay edge
export function townUW(I, x, z) { const c = Math.cos(I.dockA), s = Math.sin(I.dockA); return [-x * s + z * c, I.r * TOWN.RQ - (x * c + z * s)]; }
export function townXZ(I, u, w) { const c = Math.cos(I.dockA), s = Math.sin(I.dockA), al = I.r * TOWN.RQ - w; return [al * c - u * s, al * s + u * c]; }
export const townMask = (I, x, z) => { if (!I.town) return 0; const [u, w] = townUW(I, x, z); return smooth(68, 55, Math.abs(u)) * smooth(84, 66, w); };
export const TOWN_Y = 2.35;
export const FOLIAGE = { uTime: { value: 0 }, uWind: { value: 0.3 } };

export function terrainH(I, x, z) {
  const d = Math.hypot(x, z), a = Math.atan2(z, x), R = islandR(I, a), rr = d / R;
  const n = fbm(x * 0.018, z * 0.018, I.seed, 5), n2 = fbm(x * 0.07, z * 0.07, I.seed + 50, 4);
  if (rr >= 1) return -Math.min(26, (rr - 1) * R * 0.35 + (rr - 1) * (rr - 1) * 60) + (n2 - 0.5) * 0.8;
  const e = 1 - rr;
  const beach = 1.8 * smooth(0, 0.09, e);
  let hill = I.hgt * Math.pow(smooth(0.05, 1.0, e + (n - 0.5) * 0.45), 1.35) * (0.45 + 1.0 * n);
  if (I.port) hill *= 1 - 0.85 * Math.exp(-(angDiff(a, I.dockA) ** 2) / 0.35) * (1 - smooth(0.25, 0.6, e));
  const ridges = (1 - Math.abs(fbm(x * 0.035, z * 0.035, I.seed + 99, 4) * 2 - 1)) * I.hgt * 0.18 * smooth(0.15, 0.7, e);
  const h = beach + hill + ridges + (n2 - 0.5) * 1.6 * smooth(0.04, 0.25, e);
  return I.town ? townFlatten(I, x, z, h) : h;
}
function townFlatten(I, x, z, h) {
  const [u, w] = townUW(I, x, z), m = smooth(68, 55, Math.abs(u)) * smooth(84, 66, w);
  if (m <= 0) return h;
  const t = w >= 0 ? TOWN_Y : w > -2 ? lerp(TOWN_Y, -7, -w / 2) : -7;   // flat paved town, quay wall straight down into deep water
  return lerp(h, t, w >= 0 ? m : m * smooth(-70, -45, w) * smooth(64, 52, Math.abs(u)));
}

const PORT_NAMES = ['Saltwind Harbor', 'Coralgate', 'Lanternreach', 'Port Brinemoor'];
const N1 = ['Gull', 'Whisper', 'Skull', 'Mango', 'Coral', 'Fog', 'Turtle', 'Ember', 'Hollow', 'Sable', 'Driftwood', 'Pearl', 'Thistle', 'Bramble', 'Anchor', 'Cinder', 'Mist', 'Silver', 'Parrot', 'Kelp', 'Heron', 'Saffron'];
const N2 = ['Cay', 'Rock', 'Isle', 'Key', 'Atoll', 'Reef'];

const std = (o) => new THREE.MeshStandardMaterial(Object.assign({ roughness: 0.9 }, o));
const setMat = (set, o = {}) => std(Object.assign({ map: set.map, normalMap: set.normalMap, roughnessMap: set.roughnessMap, roughness: 1 }, o));
function repeated(set, rx, ry) { const s = {}; for (const k of ['map', 'normalMap', 'roughnessMap']) { s[k] = set[k].clone(); s[k].repeat.set(rx, ry); s[k].needsUpdate = true; } return s; }
// scale box UVs to world size so textures keep a constant density
function boxUV(geo, w, h, d, s) {
  const uv = geo.attributes.uv, dims = [[d, h], [d, h], [w, d], [w, d], [w, h], [w, h]];
  for (let f = 0; f < 6; f++) for (let k = 0; k < 4; k++) { const i = f * 4 + k; uv.setXY(i, uv.getX(i) * dims[f][0] * s, uv.getY(i) * dims[f][1] * s); }
  return geo;
}

function terrainMaterial() {
  const S = TX.sandSet(), G = TX.grassSet(), K = TX.rockSet();
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 });
  m.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, { tSand: { value: S.map }, tGrass: { value: G.map }, tRock: { value: K.map }, nSand: { value: S.normalMap }, nGrass: { value: G.normalMap }, nRock: { value: K.normalMap } });
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWP; varying vec3 vWN;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWP = (modelMatrix * vec4(position, 1.0)).xyz; vWN = normalize(mat3(modelMatrix) * normal);');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
varying vec3 vWP; varying vec3 vWN; uniform sampler2D tSand, tGrass, tRock, nSand, nGrass, nRock;
float tH(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float tVN(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(tH(i), tH(i + vec2(1, 0)), f.x), mix(tH(i + vec2(0, 1)), tH(i + vec2(1, 1)), f.x), f.y); }
// anti-tiling: each patch of ground samples the texture with its own offset, blended softly between patches
vec2 ntO1, ntO2; float ntF;
void ntSetup(vec2 p){ float k = tVN(p) * 6.0 + tVN(p * 2.7) * 2.0; float i = floor(k); ntF = smoothstep(0.3, 0.7, fract(k)); ntO1 = sin(vec2(3.0, 7.0) * i); ntO2 = sin(vec2(3.0, 7.0) * (i + 1.0)); }
vec4 nt(sampler2D t, vec2 uv){ vec2 dx = dFdx(uv), dy = dFdy(uv); return mix(textureGrad(t, uv + ntO1, dx, dy), textureGrad(t, uv + ntO2, dx, dy), ntF); }
vec3 tri(sampler2D t, vec3 p, vec3 w, float s){ return texture2D(t, p.zy * s).rgb * w.x + nt(t, p.xz * s).rgb * w.y + texture2D(t, p.xy * s).rgb * w.z; }`)
      .replace('#include <color_fragment>', `
  ntSetup(vWP.xz * 0.045);
  vec3 wgt = max(vColor.rgb, 0.0001); wgt /= (wgt.r + wgt.g + wgt.b);
  vec3 bw = pow(abs(vWN), vec3(4.0)); bw /= (bw.x + bw.y + bw.z);
  vec2 uv1 = vWP.xz * 0.12, uv2 = vWP.xz * 0.021;
  float macro = texture2D(tRock, uv2 * 0.5).g;
  vec3 sand = nt(tSand, uv1).rgb * (0.82 + 0.36 * texture2D(tSand, uv2).r);
  vec3 grass = nt(tGrass, uv1 * 0.8).rgb * (0.7 + 0.6 * texture2D(tGrass, uv2 * 0.7).g);
  grass = mix(grass, grass * vec3(0.62, 0.78, 0.55), smoothstep(0.4, 0.6, macro) * smoothstep(4.0, 12.0, vWP.y));
  vec3 rock = tri(tRock, vWP, bw, 0.06);
  // height-aware blending: grass tufts and rock bosses poke through sand instead of a soft cross-fade
  vec3 hh = vec3(dot(sand, vec3(0.33)), dot(grass, vec3(0.33)) * 1.4, dot(rock, vec3(0.33)) * 1.2) * 0.6 + wgt;
  float hm = max(hh.r, max(hh.g, hh.b)) - 0.18;
  vec3 wb = max(hh - hm, 0.0) * step(0.0001, wgt); wb /= max(wb.r + wb.g + wb.b, 1e-4);
  wgt = mix(wgt, wb, 0.85);
  diffuseColor.rgb = sand * wgt.r + grass * wgt.g + rock * wgt.b;
  diffuseColor.rgb *= 0.88 + 0.24 * tVN(vWP.xz * 0.013) * (0.6 + 0.4 * tVN(vWP.xz * 0.05));  // large-scale tonal variation
  float wet = smoothstep(1.0, -0.2, vWP.y);
  diffuseColor.rgb *= mix(1.0, 0.62, wet) * mix(1.0, 0.55, smoothstep(-0.5, -6.0, vWP.y));`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n  roughnessFactor = mix(roughnessFactor, 0.35, wet * wgt.r);')
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
  { vec3 ns = nt(nSand, uv1).xyz * 2.0 - 1.0, ng = nt(nGrass, uv1 * 0.8).xyz * 2.0 - 1.0;
    vec3 nr = (texture2D(nRock, vWP.zy * 0.06).xyz * bw.x + nt(nRock, vWP.xz * 0.06).xyz * bw.y + texture2D(nRock, vWP.xy * 0.06).xyz * bw.z) * 2.0 - 1.0;
    vec3 nm = ns * wgt.r + ng * wgt.g + nr * wgt.b * 1.6;
    vec3 wn = normalize(vWN + vec3(nm.x, 0.0, -nm.y) * 0.8);
    normal = normalize((viewMatrix * vec4(wn, 0.0)).xyz); }`);
  };
  return m;
}

// foliage materials sway in the wind
function swayMat(mat, amount) {
  mat.onBeforeCompile = sh => {
    sh.uniforms.uTime = FOLIAGE.uTime; sh.uniforms.uWind = FOLIAGE.uWind;
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nuniform float uTime, uWind;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
  { vec3 ip = instanceMatrix[3].xyz; float ph = ip.x * 0.07 + ip.z * 0.05;
    float k = max(position.y - 1.0, 0.0) * ${amount.toFixed(3)} * (0.4 + uWind);
    transformed.x += (sin(uTime * 1.6 + ph) * 0.7 + sin(uTime * 3.7 + ph * 2.0) * 0.3) * k;
    transformed.z += cos(uTime * 1.3 + ph) * 0.5 * k; }`);
  };
  return mat;
}

function palmGeos(H = 9, B = 1.5, NF = 15) {
  const trunk = new THREE.CylinderGeometry(0.17, 0.34, H, 9, 14, true).translate(0, H / 2, 0);
  const p = trunk.attributes.position, uv = trunk.attributes.uv;
  for (let i = 0; i < p.count; i++) { const k = p.getY(i) / H; const ring = Math.max(0, Math.sin(p.getY(i) * 7)) * 0.04; p.setX(i, p.getX(i) * (1 + ring) + B * k * k); p.setZ(i, p.getZ(i) * (1 + ring)); uv.setXY(i, uv.getX(i), uv.getY(i) * H * 0.55); }
  trunk.computeVertexNormals();
  const fr = [];
  for (let i = 0; i < NF; i++) {
    const len = 4.6 + Math.random() * 1.6, droop = 0.06 + Math.random() * 0.05, up = 0.25 + Math.random() * 0.35;
    const g = new THREE.PlaneGeometry(1.7, len, 1, 10).translate(0, len / 2, 0).rotateZ(-Math.PI / 2);
    const q = g.attributes.position;
    for (let k = 0; k < q.count; k++) { const x = q.getX(k); q.setY(k, q.getY(k) + up * x - droop * x * x); q.setZ(k, q.getZ(k) + Math.abs(q.getZ(k)) * 0.0 + (q.getZ(k) > 0 ? 0.25 : -0.25) * Math.min(1, x / 2) * 0); }
    // fold the leaflets into a shallow V
    for (let k = 0; k < q.count; k++) { const z = q.getZ(k); q.setY(k, q.getY(k) + Math.abs(z) * 0.35); }
    g.rotateY(i * TAU / NF + Math.random() * 0.3).translate(B, H - 0.1, 0);
    fr.push(g);
  }
  // an older, drooping lower tier hanging below the crown
  for (let i = 0; i < 7; i++) {
    const len = 4.0 + Math.random() * 1.2, droop = 0.2 + Math.random() * 0.08;
    const g = new THREE.PlaneGeometry(1.4, len, 1, 10).translate(0, len / 2, 0).rotateZ(-Math.PI / 2);
    const q = g.attributes.position;
    for (let k = 0; k < q.count; k++) { const x = q.getX(k), z = q.getZ(k); q.setY(k, q.getY(k) + 0.05 * x - droop * x * x + Math.abs(z) * 0.3); }
    g.rotateY(i * TAU / 7 + 0.4 + Math.random() * 0.3).translate(B, H - 0.25, 0);
    fr.push(g);
  }
  const fronds = mergeGeometries(fr); fronds.computeVertexNormals();
  const nuts = mergeGeometries([0, 1, 2, 3].map(k => new THREE.SphereGeometry(0.22, 8, 6).translate(B + Math.cos(k * 1.6) * 0.3, H - 0.45 - (k % 2) * 0.15, Math.sin(k * 1.6) * 0.3)));
  // the crown shaft: frond bases wrapped round the top of the trunk
  const crown = new THREE.CylinderGeometry(0.3, 0.2, 0.9, 9).translate(B, H - 0.25, 0);
  const trunk2 = mergeGeometries([trunk.index ? trunk.toNonIndexed() : trunk, crown.toNonIndexed()]); trunk2.computeVertexNormals();
  return { trunk: trunk2, fronds, nuts };
}
function cardCluster(n, rx, ry, rz, cy, size) {
  const quads = [];
  for (let k = 0; k < n; k++) {
    const g = new THREE.PlaneGeometry(size * (0.8 + Math.random() * 0.4), size * (0.8 + Math.random() * 0.4));
    const u = Math.random() * TAU, v = Math.acos(2 * Math.random() - 1), r = Math.pow(Math.random(), 0.5);
    g.rotateX(Math.random() * Math.PI).rotateY(Math.random() * Math.PI).rotateZ(Math.random() * Math.PI);
    g.translate(Math.sin(v) * Math.cos(u) * rx * r, cy + Math.cos(v) * ry * r, Math.sin(v) * Math.sin(u) * rz * r);
    quads.push(g);
  }
  const m = mergeGeometries(quads);
  const p = m.attributes.position, nrm = m.attributes.normal;
  for (let i = 0; i < p.count; i++) { const v = new THREE.Vector3(p.getX(i) / rx, (p.getY(i) - cy) / ry + 0.35, p.getZ(i) / rz).normalize(); nrm.setXYZ(i, v.x, v.y, v.z); }
  return m;
}
function treeGeos() {
  const parts = [new THREE.CylinderGeometry(0.22, 0.45, 6.5, 8, 4).translate(0, 3.25, 0)];
  for (let k = 0; k < 5; k++) { const b = new THREE.CylinderGeometry(0.07, 0.16, 3, 5).translate(0, 1.5, 0).rotateZ(0.7 + Math.random() * 0.4).rotateY(k * TAU / 5 + Math.random()).translate(0, 4 + Math.random() * 2, 0); parts.push(b); }
  const trunk = mergeGeometries(parts.map(g => g.toNonIndexed())); trunk.computeVertexNormals();
  // a lobed crown: smaller leaf cards gathered in clumps at the branch ends, so the outline breaks up
  const clumps = [cardCluster(26, 2.6, 1.7, 2.6, 7.6, 2.4)];
  for (let k = 0; k < 6; k++) {
    const a = k * TAU / 6 + Math.random() * 0.6, d = 2.0 + Math.random() * 0.9, y = 6.4 + Math.random() * 2.0;
    const c = cardCluster(14, 1.5, 1.1, 1.5, 0, 1.9);
    const n = c.attributes.normal, nv = new THREE.Vector3();
    for (let i = 0; i < n.count; i++) { nv.set(n.getX(i) + Math.cos(a) * 0.6, n.getY(i) + 0.2, n.getZ(i) + Math.sin(a) * 0.6).normalize(); n.setXYZ(i, nv.x, nv.y, nv.z); }
    clumps.push(c.translate(Math.cos(a) * d, y, Math.sin(a) * d));
  }
  const canopy = mergeGeometries(clumps);
  return { trunk, canopy };
}
function rockGeo(seed = 7, sx = 1, sy = 0.7, sz = 1, facet = 0) {
  const g = new THREE.IcosahedronGeometry(1, 4); const q = g.attributes.position;
  for (let k = 0; k < q.count; k++) {
    const x = q.getX(k), y = q.getY(k), z = q.getZ(k);
    let f = 0.7 + fbm(x * 1.4 + 3, z * 1.4 + y * 1.3, seed, 4) * 0.7 + fbm(x * 5 + 11, z * 5 - y * 4, seed - 4, 3) * 0.06;
    if (facet) f = Math.round(f * facet) / facet * 0.6 + f * 0.4; // flattened, fractured faces
    q.setXYZ(k, x * f * sx, Math.max(y * f * sy, -0.35 * sy), z * f * sz);
  }
  g.computeVertexNormals(); return g;
}
// a broad, spreading shade tree: a short leaning trunk forking into limbs that carry a flat, layered crown
function broadleafGeos() {
  const parts = [new THREE.CylinderGeometry(0.32, 0.6, 3.6, 9, 3).translate(0, 1.8, 0)];
  const ends = [];
  for (let k = 0; k < 4; k++) {
    const a = k * TAU / 4 + Math.random() * 0.7, tilt = 0.75 + Math.random() * 0.25, L = 3.6 + Math.random() * 1.4;
    parts.push(new THREE.CylinderGeometry(0.13, 0.3, L, 6).translate(0, L / 2, 0).rotateZ(tilt).rotateY(a).translate(0, 3.3, 0));
    ends.push([-Math.cos(a) * Math.sin(tilt) * L * 1.05, 3.3 + Math.cos(tilt) * L, Math.sin(a) * Math.sin(tilt) * L * 1.05]);
  }
  const trunk = mergeGeometries(parts.map(g => g.toNonIndexed())); trunk.computeVertexNormals();
  const clumps = [cardCluster(22, 3.4, 0.9, 3.4, 6.6, 2.4)];
  for (const [x, y, z] of ends) {
    const c = cardCluster(18, 2.3, 0.9, 2.3, 0, 2.2), n = c.attributes.normal, nv = new THREE.Vector3(), d = Math.hypot(x, z) || 1;
    for (let i = 0; i < n.count; i++) { nv.set(n.getX(i) + x / d * 0.5, n.getY(i) + 0.4, n.getZ(i) + z / d * 0.5).normalize(); n.setXYZ(i, nv.x, nv.y, nv.z); }
    clumps.push(c.translate(x, y + 0.4, z));
  }
  return { trunk, canopy: mergeGeometries(clumps) };
}
// a ground fern: arching fronds from a central crown, drawn with the palm-leaf texture
function fernGeo() {
  const fr = [];
  for (let i = 0; i < 9; i++) {
    const len = 1.0 + Math.random() * 0.5, g = new THREE.PlaneGeometry(0.42, len, 1, 6).translate(0, len / 2, 0).rotateZ(-Math.PI / 2);
    const q = g.attributes.position;
    for (let k = 0; k < q.count; k++) { const x = q.getX(k), z = q.getZ(k); q.setY(k, 0.9 * x - 0.55 * x * x + Math.abs(z) * 0.25); }
    fr.push(g.rotateY(i * TAU / 9 + Math.random() * 0.4).translate(0, 0.05, 0));
  }
  const m = mergeGeometries(fr), n = m.attributes.normal; for (let i = 0; i < n.count; i++) n.setXYZ(i, 0, 1, 0);
  return m;
}
// a low clump of wild flowers: small blossom heads on a few stalks (tinted per instance)
function bloomGeo() {
  const parts = [];
  for (let k = 0; k < 9; k++) { const a = Math.random() * TAU, r = Math.random() * 0.45, h = 0.25 + Math.random() * 0.35; parts.push(new THREE.IcosahedronGeometry(0.07 + Math.random() * 0.04, 0).scale(1, 0.6, 1).translate(Math.cos(a) * r, h, Math.sin(a) * r)); }
  return mergeGeometries(parts);
}
// a bleached driftwood log with a couple of snapped branch stubs and a splayed root end
function driftGeo() {
  const parts = [new THREE.CylinderGeometry(0.16, 0.24, 4.2, 8, 4).rotateZ(Math.PI / 2)];
  const p = parts[0].attributes.position; for (let i = 0; i < p.count; i++) p.setY(i, p.getY(i) + Math.sin(p.getX(i) * 0.9) * 0.08);
  parts.push(new THREE.CylinderGeometry(0.05, 0.09, 0.9, 5).translate(0, 0.45, 0).rotateZ(-0.7).translate(0.6, 0.1, 0));
  parts.push(new THREE.CylinderGeometry(0.04, 0.08, 0.7, 5).translate(0, 0.35, 0).rotateX(0.9).translate(-0.9, 0.05, 0));
  for (let k = 0; k < 5; k++) parts.push(new THREE.CylinderGeometry(0.03, 0.08, 0.8, 4).translate(0, 0.4, 0).rotateZ(Math.PI / 2 + 0.5).rotateX(k * TAU / 5).translate(-2.05, 0, 0));
  const g = mergeGeometries(parts.map(x => x.toNonIndexed())); g.computeVertexNormals(); return g;
}

const LOD_D = [Infinity, 900, 380];
let lodT = 0;
export function updateIslandLOD(islands, cx, cz, dt) {
  if ((lodT -= dt) > 0) return; lodT = 0.25;
  for (const I of islands) { if (!I.veg) continue; const d = Math.hypot(I.x - cx, I.z - cz) - I.r; for (const [m, l] of I.veg) m.visible = d < LOD_D[l]; }
}
export function buildIslands(scene) {
  const islands = [{ x: 0, z: 0, r: 72 }];
  for (let tries = 0; islands.length < 24 && tries < 5000; tries++) {
    const x = (wrand() - 0.5) * 2 * WORLD, z = (wrand() - 0.5) * 2 * WORLD, r = 36 + wrand() * 62;
    if (islands.every(o => Math.hypot(o.x - x, o.z - z) > o.r * 1.3 + r * 1.3 + 190)) islands.push({ x, z, r });
  }
  const portIdx = [0];
  for (const [cx, cz] of [[1300, 1100], [-1300, 900], [200, -1450]]) {
    let best = -1, bd = 1e9;
    islands.forEach((I, i) => { const d = Math.hypot(I.x - cx, I.z - cz); if (d < bd && !portIdx.includes(i)) { bd = d; best = i; } });
    portIdx.push(best);
  }
  // the walkable harbor town: a large island within sight of the first harbor, quay facing it
  let town = null;
  for (let d = 620; d < 1300 && !town; d += 40) for (let k = 0; k < 24 && !town; k++) {
    const a = 0.4 + k * TAU / 24, x = Math.cos(a) * d, z = Math.sin(a) * d;
    if (Math.abs(x) > WORLD - 200 || Math.abs(z) > WORLD - 200) continue;
    if (islands.every(o => Math.hypot(o.x - x, o.z - z) > o.r * 1.3 + 125 * 1.3 + 170)) town = { x, z, r: 125 };
  }
  if (town) islands.push(town);
  let ni = 0;
  islands.forEach((I, i) => {
    I.id = i; I.s1 = wrand() * TAU; I.s2 = wrand() * TAU; I.s3 = wrand() * TAU; I.seed = Math.floor(wrand() * 1000);
    I.port = portIdx.includes(i);
    I.name = I.port ? PORT_NAMES[portIdx.indexOf(i)] : N1[ni++ % N1.length] + ' ' + N2[Math.floor(wrand() * N2.length)];
    if (I.port) I.r = Math.max(I.r, 64);
    I.hgt = I.port ? 16 + wrand() * 10 : 14 + wrand() * 40 * (I.r / 90);
    I.gold = I.port ? 0 : Math.round(140 + wrand() * 280 + I.r * 2.5);
    I.chestA = wrand() * TAU; I.dockA = wrand() * TAU;
    I.chimneys = []; I.boats = [];
  });
  if (town) Object.assign(town, { port: true, town: true, name: 'Kestrel Quay', r: 125, hgt: 30, gold: 0, dockA: Math.atan2(-town.z, -town.x) });

  const terrainMat = terrainMaterial();
  const palm = palmGeos(), palm2 = palmGeos(11.5, 2.6, 13), tree = treeGeos(), broad = broadleafGeos(), rock = rockGeo(), slab = rockGeo(17, 1.3, 0.42, 1.0, 3), stack = rockGeo(23, 0.85, 1.9, 0.8, 4);
  const fern = fernGeo(), bloom = bloomGeo(), drift = driftGeo();
  const bush = cardCluster(12, 1.3, 0.8, 1.3, 0.8, 1.5);
  const tuft = mergeGeometries([0, 1, 2].map(k => new THREE.PlaneGeometry(1.3, 0.9).translate(0, 0.42, 0).rotateY(k * Math.PI / 3)));
  { const n = tuft.attributes.normal; for (let i = 0; i < n.count; i++) n.setXYZ(i, 0, 1, 0); }
  const mtx = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), sc = new THREE.Vector3(), ps = new THREE.Vector3();
  const place = (arr, x, y, z, s, rotY, tilt = 0, sy = s) => { e.set(tilt * (Math.random() - 0.5), rotY, tilt * (Math.random() - 0.5)); q.setFromEuler(e); mtx.compose(ps.set(x, y, z), q, sc.set(s, sy, s)); arr.push(mtx.clone()); };

  // Vegetation is instanced per island, so islands out of view are culled and far ones drop their small
  // details (grass, ferns, flowers, driftwood); updateIslandLOD() switches those layers by distance.
  const bark = repeated(TX.barkSet(), 2, 1);
  const leaf = swayMat(std({ map: TX.leafTexture(), alphaTest: 0.45, side: THREE.DoubleSide, roughness: 1, envMapIntensity: 0.35 }), 0.03);
  const fol = swayMat(std({ map: TX.foliageTexture(0), alphaTest: 0.5, side: THREE.DoubleSide, roughness: 1, envMapIntensity: 0.35 }), 0.012);
  const fol2 = swayMat(std({ map: TX.foliageTexture(1), alphaTest: 0.5, side: THREE.DoubleSide, roughness: 1, envMapIntensity: 0.35 }), 0.02);
  const tuftMat = swayMat(std({ map: TX.grassTuftTexture(), alphaTest: 0.5, side: THREE.DoubleSide, roughness: 1, envMapIntensity: 0.35 }), 0.18);
  const rockSet = TX.rockSet();
  const VM = { nut: std({ color: 0x5a4a22, roughness: 0.6 }), bark: setMat(bark), broadBark: setMat(bark, { color: 0x8a7a6a }), treeBark: setMat(bark, { color: 0x9a8a78 }),
    bloom: std({ color: 0xffffff, roughness: 0.8 }), drift: setMat(bark, { color: 0xd8d0c4 }), rock: setMat(rockSet) };
  const vegetate = (I, M) => {
    I.veg = [];
    const inst = (geo, mat, arr, tint, shadow = true, lod = 0) => {
      if (!arr.length) return null;
      const m = new THREE.InstancedMesh(geo, mat, arr.length);
      arr.forEach((x, i) => m.setMatrixAt(i, x));
      if (tint) { const c = new THREE.Color(); for (let i = 0; i < arr.length; i++) m.setColorAt(i, c.copy(tint).offsetHSL((Math.random() - 0.5) * 0.05, (Math.random() - 0.5) * 0.15, (Math.random() - 0.5) * 0.14)); }
      m.castShadow = shadow; m.receiveShadow = true; m.computeBoundingSphere(); scene.add(m); I.veg.push([m, lod]); return m;
    };
    inst(palm.trunk, VM.bark, M.palm); inst(palm.fronds, leaf, M.palm, new THREE.Color(0xffffff)); inst(palm.nuts, VM.nut, M.palm, null, true, 1);
    inst(palm2.trunk, VM.bark, M.palm2); inst(palm2.fronds, leaf, M.palm2, new THREE.Color(0xf0f4e0)); inst(palm2.nuts, VM.nut, M.palm2, null, true, 1);
    inst(broad.trunk, VM.broadBark, M.broad); inst(broad.canopy, fol, M.broad, new THREE.Color(0xd8e0c8));
    inst(fern, leaf, M.fern, new THREE.Color(0xc8e0b0), false, 2);
    { const bm = inst(bloom, VM.bloom, M.bloom, null, false, 2), c = new THREE.Color(); if (bm) for (let i = 0; i < M.bloom.length; i++) bm.setColorAt(i, c.set(BLOOMS[Math.floor(Math.random() * BLOOMS.length)])); }
    inst(drift, VM.drift, M.drift, null, true, 2);
    inst(slab, VM.rock, M.slab, new THREE.Color(0xc8c2b6), true, 1); inst(stack, VM.rock, M.stack, new THREE.Color(0xb8b0a4));
    inst(tree.trunk, VM.treeBark, M.tree); inst(tree.canopy, fol, M.tree, new THREE.Color(0xffffff));
    inst(rock, VM.rock, M.rock, new THREE.Color(0xd8d2c8), true, 1); inst(bush, fol2, M.bush, new THREE.Color(0xeeeeee), true, 1);
    inst(tuft, tuftMat, M.tuft, new THREE.Color(0xffffff), false, 2);
  };
  for (const I of islands) {
    const M = { palm: [], palm2: [], tree: [], broad: [], rock: [], slab: [], stack: [], bush: [], tuft: [], fern: [], bloom: [], drift: [] };
    const half = I.r * 1.55, seg = Math.round(clamp(I.r * 1.8, 100, 190));
    const geo = new THREE.PlaneGeometry(half * 2, half * 2, seg, seg).rotateX(-Math.PI / 2);
    const p = geo.attributes.position;
    for (let i = 0; i < p.count; i++) { const x = p.getX(i), z = p.getZ(i); p.setY(i, terrainH(I, x, z)); }
    geo.computeVertexNormals();
    const nrm = geo.attributes.normal, col = new Float32Array(p.count * 3);
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i), slope = 1 - nrm.getY(i), n = fbm(x * 0.05, z * 0.05, I.seed + 3, 3);
      let g = smooth(1.9, 3.4, y + (n - 0.5) * 1.8);
      let rk = Math.max(smooth(0.28, 0.48, slope), smooth(I.hgt * 0.95, I.hgt * 1.25, y)) * smooth(1.2, 3, y);
      if (y < 0.3) rk = Math.max(rk, smooth(0.7, 0.95, fbm(x * 0.15, z * 0.15, I.seed + 8, 3)) * 0.8); // tide-pool rocks
      g *= 1 - rk; const s = Math.max(0, 1 - g - rk);
      col.set([s, g, rk], i * 3);
    }
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const mesh = new THREE.Mesh(geo, terrainMat); mesh.receiveShadow = true; mesh.castShadow = true;
    mesh.position.set(I.x, 0, I.z); scene.add(mesh); I.mesh = mesh;
    const grp = new THREE.Group(); grp.position.set(I.x, 0, I.z); scene.add(grp); I.grp = grp;

    const tries = Math.round(I.r * I.r * 0.11);
    for (let k = 0; k < tries; k++) {
      const a = Math.random() * TAU, rr = Math.sqrt(Math.random()) * 0.98, R = islandR(I, a);
      const x = Math.cos(a) * R * rr, z = Math.sin(a) * R * rr, y = terrainH(I, x, z);
      if (y < 1.4) continue;
      const sl = Math.abs(terrainH(I, x + 1.5, z) - y) + Math.abs(terrainH(I, x, z + 1.5) - y);
      if (I.port && Math.abs(angDiff(a, I.dockA)) < 0.6 && rr > 0.45) continue;
      if (townMask(I, x, z) > 0.01) continue;
      if (!I.port && Math.abs(angDiff(a, I.chestA)) < 0.12 && rr > 0.7) continue;
      if (!I.port && Math.abs(angDiff(a, I.chestA + 0.22)) < 0.1 && rr > 0.62) continue; // the castaway camp
      const wx = I.x + x, wz = I.z + z;
      // palms lean out toward the sea they grew facing
      if (y < 5 && rr > 0.7 && sl < 1.2 && Math.random() < 0.5) place(Math.random() < 0.4 ? M.palm2 : M.palm, wx, y - 0.2, wz, 0.8 + Math.random() * 0.45, -a + (Math.random() - 0.5) * 1.2, 0.25);
      else if (y > 3.5 && sl < 1.6 && Math.random() < 0.6) {
        const big = y < I.hgt * 0.6 && Math.random() < 0.3;
        place(big ? M.broad : M.tree, wx, y - 0.3, wz, big ? 0.8 + Math.random() * 0.5 : 0.65 + Math.random() * 0.8, Math.random() * TAU, 0.1);
        for (let f = 0; f < 2; f++) if (Math.random() < 0.45) { const fx = x + (Math.random() - 0.5) * 6, fz = z + (Math.random() - 0.5) * 6, fy = terrainH(I, fx, fz); if (fy > 2.4 && townMask(I, fx, fz) < 0.01) place(M.fern, I.x + fx, fy - 0.05, I.z + fz, 0.8 + Math.random() * 0.9, Math.random() * TAU, 0.2); }
      }
      else if (sl > 1.4 && Math.random() < 0.3) place(Math.random() < 0.4 ? M.slab : M.rock, wx, y - 0.4, wz, 0.8 + Math.random() * 2.6, Math.random() * TAU, 0.6);
      else if (y > 2 && Math.random() < 0.6) {
        place(M.bush, wx, y - 0.2, wz, 0.6 + Math.random() * 1.0, Math.random() * TAU, 0.2);
        if (Math.random() < 0.3) place(M.bloom, wx + (Math.random() - 0.5) * 2, y - 0.05, wz + (Math.random() - 0.5) * 2, 0.8 + Math.random() * 0.8, Math.random() * TAU, 0.1);
      }
    }
    const nt = Math.min(3600, Math.round(I.r * I.r * 0.7)); // denser grass
    for (let k = 0; k < nt; k++) {
      const a = Math.random() * TAU, rr = Math.sqrt(Math.random()) * 0.95, R = islandR(I, a);
      const x = Math.cos(a) * R * rr, z = Math.sin(a) * R * rr, y = terrainH(I, x, z);
      if (y < 2.4) continue;
      const sl = Math.abs(terrainH(I, x + 1, z) - y) + Math.abs(terrainH(I, x, z + 1) - y);
      if (sl > 0.7 || townMask(I, x, z) > 0.01) continue;
      if (!I.port && Math.abs(angDiff(a, I.chestA + 0.22)) < 0.07 && rr > 0.68) continue;
      place(M.tuft, I.x + x, y - 0.05, I.z + z, 0.7 + Math.random() * 0.8, Math.random() * TAU, 0.2);
    }
    for (let k = 0; k < I.r * 0.3; k++) {
      const a = Math.random() * TAU, R = islandR(I, a) * (0.96 + Math.random() * 0.08), x = Math.cos(a) * R, z = Math.sin(a) * R;
      if (I.port && Math.abs(angDiff(a, I.dockA)) < (I.town ? 0.75 : 0.45)) continue;
      place(Math.random() < 0.35 ? M.slab : M.rock, I.x + x, terrainH(I, x, z) - 0.5, I.z + z, 0.7 + Math.random() * 2, Math.random() * TAU, 0.8);
    }
    // driftwood washed up along the wrack line, lying across the slope of the beach
    for (let k = 0, n = 0; k < 60 && n < I.r * 0.07; k++) {
      const a = Math.random() * TAU; if (I.port && Math.abs(angDiff(a, I.dockA)) < (I.town ? 0.8 : 0.5)) continue;
      if (!I.port && Math.abs(angDiff(a, I.chestA)) < 0.15) continue;
      const R = islandR(I, a); let hit = -1;
      for (let t = 0.9; t < 1.0; t += 0.01) { const h = terrainH(I, Math.cos(a) * R * t, Math.sin(a) * R * t); if (h > 0.5 && h < 1.3) { hit = t; break; } }
      if (hit < 0) continue;
      const x = Math.cos(a) * R * hit, z = Math.sin(a) * R * hit;
      place(M.drift, I.x + x, terrainH(I, x, z) + 0.05, I.z + z, 0.7 + Math.random() * 0.6, -a + Math.PI / 2 + (Math.random() - 0.5) * 0.8, 0.12); n++;
    }
    // weathered sea stacks off the rocky headlands of the high, wild islands
    if (!I.port && I.hgt > 24) for (let k = 0; k < 3; k++) {
      const a = I.s1 + k * 2.1 + Math.random() * 0.5; if (Math.abs(angDiff(a, I.chestA)) < 0.5) continue;
      // a weathered pinnacle at the water's edge with tumbled slabs around its foot
      const R = islandR(I, a) - 1.5, x = Math.cos(a) * R, z = Math.sin(a) * R, s = 2.6 + Math.random() * 1.4;
      place(M.stack, I.x + x, terrainH(I, x, z) - 0.6, I.z + z, s * 1.5, Math.random() * TAU, 0.12, s * (0.8 + Math.random() * 0.4));
      for (let j = 0; j < 4; j++) { const t = Math.random() * TAU, d = s * (1.6 + Math.random() * 0.8), px = x + Math.cos(t) * d, pz = z + Math.sin(t) * d; place(M.slab, I.x + px, terrainH(I, px, pz) - 0.4, I.z + pz, 0.8 + Math.random() * 1.4, Math.random() * TAU, 0.7); }
    }
    if (I.town) { /* built by town.js */ } else if (I.port) {
      buildPort(I, grp);
      for (const o of [I.flag, I.beam, I.lamp, ...I.boats.map(b => b.g)]) if (o) o.userData.dyn = true;
      if (!globalThis.__noMerge) mergeStatic(grp);
    } else buildTreasure(I, grp);
    vegetate(I, M);
  }

  const ports = islands.filter(I => I.port), treasureIsles = islands.filter(I => !I.port);
  return { islands, ports, treasureIsles };
}

/* ---------------- harbor ---------------- */
let PM = null;
function portMats() {
  if (PM) return PM;
  PM = {
    plaster: setMat(TX.plasterSet(0xffffff)), timber: setMat(TX.timberFrameSet(0xffffff)), roof: setMat(TX.roofSet()),
    stone: setMat(TX.stoneWallSet()), deck: setMat(TX.deckSet()), wood: setMat(TX.woodSet(0x6b4a2c)), dark: setMat(TX.woodSet(0x3a2a1c)),
    iron: setMat(TX.ironSet(), { metalness: 0.7 }), glass: std({ color: 0x1a2228, roughness: 0.15, metalness: 0.6 }), rope: std({ color: 0x9a8360, roughness: 1 }),
  };
  return PM;
}
function box(parent, w, h, d, mat, x, y, z, ry = 0, uvs = 0.25) { const g = boxUV(new THREE.BoxGeometry(w, h, d), w, h, d, uvs); const m = new THREE.Mesh(g, mat); m.position.set(x, y, z); m.rotation.y = ry; m.castShadow = m.receiveShadow = true; parent.add(m); return m; }
function cyl(parent, r1, r2, h, mat, x, y, z, seg = 12) { const m = new THREE.Mesh(new THREE.CylinderGeometry(r1, r2, h, seg), mat); m.position.set(x, y, z); m.castShadow = m.receiveShadow = true; parent.add(m); return m; }
const FLOWERS = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 }), BLOOMS = [0xc8283a, 0xe86a9a, 0xf2c23a, 0xf4f0e8];
const SHUTTER = [0x2f5d4a, 0x355f86, 0x7a2e24, 0x5a4a32];
function house(I, parent, x, y, z, ry, w, h, d, tint, drop = 0) {
  const P = portMats();
  const g = new THREE.Group(); g.position.set(x, y, z); g.rotation.y = ry; parent.add(g);
  const fh = 1.8 + drop + 0.6; // stone plinth reaches down to the lowest ground under the house
  box(g, w + 0.4, fh, d + 0.4, P.stone, 0, 0.8 - fh / 2, 0, 0, 0.3);
  const wallM = (Math.random() < 0.5 ? P.timber : P.plaster).clone(); wallM.color.set(tint);
  box(g, w, h, d, wallM, 0, h / 2 + 0.8, 0, 0, w > 7 ? 0.12 : 0.16);
  if (Math.random() < 0.35) { box(g, w + 0.2, 0.3, d + 0.2, P.dark, 0, h * 0.55 + 0.8, 0); box(g, w - 0.4, h * 0.9, d - 0.4, wallM, 0, h + 0.8, 0, 0, 0.15); h *= 1.45; }
  const top = h + 0.8;
  const tri = new THREE.Shape(); tri.moveTo(-w / 2 - 0.6, 0); tri.lineTo(w / 2 + 0.6, 0); tri.lineTo(0, w * 0.45); tri.closePath();
  const roofG = new THREE.ExtrudeGeometry(tri, { depth: d + 1.2, bevelEnabled: false }).translate(0, 0, -(d + 1.2) / 2);
  const uvs = roofG.attributes.uv; for (let i = 0; i < uvs.count; i++) uvs.setXY(i, uvs.getX(i) * 0.14, uvs.getY(i) * 0.14);
  roofG.computeVertexNormals();
  const roof = new THREE.Mesh(roofG, P.roof); roof.position.y = top; roof.castShadow = roof.receiveShadow = true; g.add(roof);
  box(g, 0.25, 0.25, d + 1.3, P.dark, 0, top + w * 0.45, 0);
  const sh = std({ color: SHUTTER[Math.floor(Math.random() * 4)], roughness: 0.7 });
  for (const sx of [-w * 0.28, w * 0.28]) for (const sz of [-1, 1]) {
    for (const wy of h > 6 ? [2.6, h - 1.4] : [h * 0.6 + 0.8]) {
      box(g, 1.0, 1.3, 0.12, P.glass, sx, wy, sz * (d / 2 + 0.02));
      box(g, 1.25, 0.14, 0.3, P.dark, sx, wy - 0.72, sz * (d / 2 + 0.08)); box(g, 1.25, 0.12, 0.2, P.dark, sx, wy + 0.71, sz * (d / 2 + 0.06));
      for (const k of [-1, 1]) { const s = box(g, 0.55, 1.35, 0.07, sh, sx + k * 0.82, wy, sz * (d / 2 + 0.12)); s.rotation.y = k * sz * 0.25; }
      if (Math.random() < 0.4) { // window box of flowers
        box(g, 1.1, 0.22, 0.26, P.wood, sx, wy - 0.88, sz * (d / 2 + 0.2));
        const fc = new THREE.Color(BLOOMS[Math.floor(Math.random() * BLOOMS.length)]), lc = new THREE.Color(0x3f6a2a), parts = [];
        for (let f = 0; f < 6; f++) { const sg = new THREE.SphereGeometry(0.07, 6, 4).translate(sx - 0.42 + f * 0.17, wy - 0.72, sz * (d / 2 + 0.2)), c = f % 2 ? lc : fc, n = sg.attributes.position.count, col = new Float32Array(n * 3); for (let i = 0; i < n; i++) col.set([c.r, c.g, c.b], i * 3); sg.setAttribute('color', new THREE.BufferAttribute(col, 3)); parts.push(sg); }
        g.add(new THREE.Mesh(mergeGeometries(parts), FLOWERS));
      }
    }
  }
  box(g, 1.3, 2.3, 0.18, P.dark, 0, 1.95, d / 2 + 0.06); box(g, 1.6, 0.25, 0.4, P.stone, 0, 0.8, d / 2 + 0.3);
  if (Math.random() < 0.75) {
    const cx = (Math.random() < 0.5 ? -1 : 1) * w * 0.28, cz = -d * 0.15;
    box(g, 1.0, 3.2, 1.0, P.stone, cx, top + w * 0.3, cz, 0, 0.3); box(g, 1.2, 0.25, 1.2, P.stone, cx, top + w * 0.3 + 1.7, cz);
    const wp = new THREE.Vector3(cx, top + w * 0.3 + 1.9, cz); g.updateMatrixWorld(true); parent.updateMatrixWorld(true); g.localToWorld(wp); I.chimneys.push(wp);
  }
  return g;
}
function rowboat(I, grp, x, z, ry) {
  const P = portMats();
  const g = new THREE.Group(); g.position.set(x, 0, z); g.rotation.y = ry; grp.add(g);
  const paint = std({ color: [0x7a5332, 0x355f86, 0x8a2e24, 0xe8e0d0, 0x2f5a3a][Math.floor(Math.random() * 5)], side: THREE.DoubleSide, roughness: 0.7 });
  const b = buildBoat(4.4, 1.6, 0.62, paint, P.wood, P.wood); b.position.y = -0.3; g.add(b);
  I.boats.push({ g, x: I.x + x, z: I.z + z, ph: Math.random() * 10 });
}
function buildPort(I, grp) {
  const P = portMats();
  const a = I.dockA, R = islandR(I, a);
  // pier with railings, bollards, rope coils, cargo
  const dock = new THREE.Group(); dock.position.set(Math.cos(a) * (R - 6), 0, Math.sin(a) * (R - 6)); dock.rotation.y = -a + Math.PI / 2; grp.add(dock);
  box(dock, 6, 0.45, 46, P.deck, 0, 1.6, 21, 0, 0.12);
  box(dock, 12, 0.45, 7, P.deck, 0, 1.6, 44, 0, 0.12);
  for (let k = 0; k < 10; k++) for (const s of [-2.8, 2.8]) { cyl(dock, 0.28, 0.32, 9, P.dark, s, -2.6, k * 4.8, 9); }
  for (let k = 0; k < 9; k++) for (const s of [-2.9, 2.9]) cyl(dock, 0.12, 0.12, 1.1, P.wood, s, 2.35, k * 4.8 + 2, 6);
  for (const s of [-2.9, 2.9]) box(dock, 0.12, 0.12, 40, P.wood, s, 2.9, 20);
  for (const [bx, bz] of [[-5, 46], [5, 46], [-5, 42], [5, 42]]) { cyl(dock, 0.28, 0.32, 0.8, P.iron, bx, 2.2, bz, 10); }
  for (let k = 0; k < 3; k++) { const t = new THREE.Mesh(new THREE.TorusGeometry(0.45, 0.12, 6, 16), P.rope); t.rotation.x = Math.PI / 2; t.position.set((Math.random() - 0.5) * 3, 1.95, 8 + k * 12); dock.add(t); }
  for (let k = 0; k < 8; k++) { const b = cyl(dock, 0.55, 0.55, 1.2, P.wood, (Math.random() - 0.5) * 4, 2.4, 4 + Math.random() * 38, 14); if (Math.random() < 0.3) { b.rotation.z = Math.PI / 2; b.position.y = 2.35; } }
  for (let k = 0; k < 7; k++) { const s = 0.9 + Math.random() * 0.5; box(dock, s, s, s, P.wood, (Math.random() - 0.5) * 4, 1.85 + s / 2, 3 + Math.random() * 40, Math.random(), 0.6); }
  // stone quay along the waterfront
  for (let k = -6; k <= 6; k++) {
    if (k === 0) continue;
    const b = a + k * 0.045, rb = islandR(I, b) - 1.5, x = Math.cos(b) * rb, z = Math.sin(b) * rb;
    box(grp, 4.6, 5, 3, P.stone, x, -0.6, z, -b + Math.PI / 2, 0.3);
  }
  // town
  const tints = [0xf4ead8, 0xe8c9a0, 0xdfe6e8, 0xf2d3b8, 0xd8c8b0, 0xf0e8d0, 0xe0b898, 0xcfd8c8];
  for (let k = 0; k < 11; k++) {
    const b = a + (k - 5) * 0.12 + (Math.random() - 0.5) * 0.04, rr = R * (0.64 + (k % 3) * 0.085);
    const x = Math.cos(b) * rr, z = Math.sin(b) * rr;
    const hs = []; for (const [ox, oz] of [[0, 0], [5, 0], [-5, 0], [0, 5], [0, -5], [4, 4], [-4, 4], [4, -4], [-4, -4]]) hs.push(terrainH(I, x + ox, z + oz));
    const yMax = Math.max(...hs), yMin = Math.min(...hs);
    house(I, grp, x, yMax - 0.3, z, -b + Math.PI / 2, 6 + Math.random() * 4, 4 + Math.random() * 2.5, 5 + Math.random() * 3, tints[k % tints.length], yMax - yMin);
  }
  for (let k = 0; k < 3; k++) { const b = a + (Math.random() - 0.5) * 0.3, rb = R + 10 + Math.random() * 14; rowboat(I, grp, Math.cos(b) * rb, Math.sin(b) * rb, Math.random() * TAU); }
  // fishermen's corner of the beach: nets drying on racks, lobster pots, a boat hauled up on the sand
  const netM = std({ map: TX.netTexture(), alphaTest: 0.35, side: THREE.DoubleSide, roughness: 1 }), potM = std({ color: 0x8a6a42, roughness: 1, wireframe: true });
  for (const side of [-1, 1]) {
    const b = a + side * 0.3, rb = R - 4, nx = Math.cos(b) * rb, nz = Math.sin(b) * rb, ny = terrainH(I, nx, nz);
    if (ny < 0.6) continue;
    const r = new THREE.Group(); r.position.set(nx, ny - 0.1, nz); r.rotation.y = -b; grp.add(r);
    for (const s of [-2.2, 0, 2.2]) cyl(r, 0.07, 0.09, 2.4, P.wood, 0, 1.2, s, 6);
    const bar = cyl(r, 0.05, 0.05, 4.8, P.wood, 0, 2.35, 0, 6); bar.rotation.x = Math.PI / 2;
    const ng = new THREE.PlaneGeometry(4.6, 2.2, 12, 6), q = ng.attributes.position;
    for (let i = 0; i < q.count; i++) { const x = q.getX(i), y = q.getY(i); q.setZ(i, Math.sin((x / 4.6 + 0.5) * Math.PI) * 0.25 * (1.1 - y / 2.2)); }
    ng.computeVertexNormals(); const net = new THREE.Mesh(ng, netM); net.rotation.y = Math.PI / 2; net.position.set(0, 1.25, 0); net.castShadow = true; r.add(net);
    for (let k = 0; k < 3; k++) { // lobster pots: a slatted half-barrel cage
      const px = nx + Math.cos(b + 0.03 * k) * 2.4 + (Math.random() - 0.5), pz = nz + Math.sin(b + 0.03 * k) * 2.4 + (Math.random() - 0.5);
      const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.4, 0.9, 8, 2, true, 0, Math.PI), potM); pot.rotation.set(0, Math.random() * 3, Math.PI / 2); pot.position.set(px, terrainH(I, px, pz) + 0.02, pz); grp.add(pot);
    }
  }
  { const b = a - 0.42, rb = R * 0.97, bx = Math.cos(b) * rb, bz = Math.sin(b) * rb, by = terrainH(I, bx, bz);
    if (by > 0.3) { const g = new THREE.Group(); g.position.set(bx, by - 0.1, bz); g.rotation.set(0, -b + 0.4, 0.12); grp.add(g); g.add(buildBoat(4.4, 1.6, 0.62, std({ color: 0x355f86, side: THREE.DoubleSide, roughness: 0.75 }), P.wood, P.wood)); } }
  // lighthouse
  const la = a + 0.75, lr = R * 0.86, lx = Math.cos(la) * lr, lz = Math.sin(la) * lr, ly = terrainH(I, lx, lz);
  const white = setMat(TX.plasterSet(0xffffff)), red = white.clone(); red.color.set(0xb83a2e);
  cyl(grp, 3.4, 3.8, 2.4, P.stone, lx, ly + 0.6, lz, 20);
  for (let k = 0; k < 6; k++) cyl(grp, 2.3 - k * 0.22, 2.5 - k * 0.22, 3.4, k % 2 ? red : white, lx, ly + 2.4 + k * 3.4, lz, 24);
  cyl(grp, 2.0, 2.0, 0.35, P.iron, lx, ly + 21, lz, 20);
  for (let k = 0; k < 16; k++) { const aa = k / 16 * TAU; cyl(grp, 0.04, 0.04, 1.0, P.iron, lx + Math.cos(aa) * 1.9, ly + 21.6, lz + Math.sin(aa) * 1.9, 4); }
  I.lamp = new THREE.Mesh(new THREE.SphereGeometry(1.0, 16, 12), new THREE.MeshBasicMaterial({ color: new THREE.Color(4, 3.4, 2) }));
  I.lamp.position.set(lx, ly + 22.3, lz); grp.add(I.lamp);
  const lantern = new THREE.Mesh(new THREE.CylinderGeometry(1.3, 1.3, 2.2, 12, 1, true), std({ color: 0xaaccdd, roughness: 0.05, metalness: 0.2, transparent: true, opacity: 0.35 }));
  lantern.position.set(lx, ly + 22.4, lz); grp.add(lantern);
  const cap = cyl(grp, 0.2, 1.7, 1.5, red, lx, ly + 24.2, lz, 20); void cap;
  const beamG = new THREE.ConeGeometry(5, 70, 24, 1, true).translate(0, -35, 0).rotateZ(Math.PI / 2);
  I.beam = new THREE.Mesh(beamG, new THREE.MeshBasicMaterial({ color: 0xfff1b0, transparent: true, opacity: 0.08, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
  I.beam.position.copy(I.lamp.position); grp.add(I.beam);
  // fort battery
  const fa = a - 0.55, fr = R * 0.9, fx = Math.cos(fa) * fr, fz = Math.sin(fa) * fr, fy = terrainH(I, fx, fz);
  const fort = new THREE.Group(); fort.position.set(fx, fy, fz); fort.rotation.y = -fa + Math.PI / 2; grp.add(fort);
  box(fort, 24, 5, 3, P.stone, 0, 1, 2, 0, 0.2); box(fort, 3, 5, 13, P.stone, -12, 1, -3.5, 0, 0.2); box(fort, 3, 5, 13, P.stone, 12, 1, -3.5, 0, 0.2);
  for (let k = -10.5; k <= 10.5; k += 3) box(fort, 1.6, 1.3, 3, P.stone, k, 4.1, 2, 0, 0.2);
  for (const k of [-6, 0, 6]) {
    const c = new THREE.Group(); c.position.set(k, 3.2, 1.8); fort.add(c);
    const br = cyl(c, 0.3, 0.42, 3.6, P.iron, 0, 0.3, 0.6, 14); br.rotation.x = Math.PI / 2 - 0.05;
    box(c, 1.4, 0.7, 2.2, P.dark, 0, -0.3, -0.3);
  }
  const pole = cyl(grp, 0.12, 0.16, 14, P.wood, fx, fy + 8, fz, 8); void pole;
  const flag = new THREE.Mesh(new THREE.PlaneGeometry(4, 2.6, 8, 4).translate(2.1, 0, 0), std({ map: TX.flagTexture(false), side: THREE.DoubleSide, roughness: 0.9 }));
  flag.position.set(fx, fy + 13.6, fz); grp.add(flag); I.flag = flag;
  I.dockX = I.x + Math.cos(a) * (R + 75); I.dockZ = I.z + Math.sin(a) * (R + 75);
}

function buildTreasure(I, grp) {
  const P = portMats();
  const a = I.chestA, rr = islandR(I, a) * 0.86, x = Math.cos(a) * rr, z = Math.sin(a) * rr, y = terrainH(I, x, z);
  const cy = Math.min(y, terrainH(I, x + 0.9, z), terrainH(I, x - 0.9, z), terrainH(I, x, z + 0.9), terrainH(I, x, z - 0.9));
  const ch = new THREE.Group(); ch.position.set(x, cy - 0.05, z); ch.rotation.y = -a; grp.add(ch);
  const wood = setMat(TX.woodSet(0x6b4426)), metal = std({ color: 0xc9a24a, metalness: 0.85, roughness: 0.35 });
  box(ch, 1.8, 1.0, 1.2, wood, 0, 0.5, 0, 0, 0.8);
  const lid = new THREE.Mesh(new THREE.CylinderGeometry(0.6, 0.6, 1.8, 20, 1, false, 0, Math.PI), wood); lid.rotation.z = Math.PI / 2; lid.position.y = 1.0; lid.castShadow = true; ch.add(lid);
  for (const s of [-0.65, 0, 0.65]) { box(ch, 0.12, 1.05, 1.25, metal, s, 0.5, 0); const b = new THREE.Mesh(new THREE.TorusGeometry(0.61, 0.05, 6, 20, Math.PI), metal); b.rotation.y = Math.PI / 2; b.position.set(s, 1.0, 0); ch.add(b); }
  box(ch, 0.3, 0.35, 0.12, metal, 0, 0.85, 0.63);
  ch.updateMatrixWorld(true);
  for (let k = 0; k < 6; k++) { // coins spilled on the sand, each resting on the ground under it
    const c = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 0.03, 12), metal); const lp = new THREE.Vector3((Math.random() - 0.5) * 2.4, 0, 0.9 + Math.random() * 0.8).applyAxisAngle(new THREE.Vector3(0, 1, 0), -a);
    c.position.set(x + lp.x, terrainH(I, x + lp.x, z + lp.z) + 0.01, z + lp.z); c.rotation.set(Math.random() * 0.15, 0, Math.random() * 0.15); grp.add(c); }
  const red = std({ color: 0x9e1a1c, roughness: 1 });
  const xm = [];
  const mx = Math.cos(a) * (rr - 4.5), mz = Math.sin(a) * (rr - 4.5), my = terrainH(I, mx, mz) + 0.06;
  for (const r of [0.785, -0.785]) { const m = box(grp, 5.5, 0.06, 0.7, red, mx, my, mz, r - a); m.castShadow = false; xm.push(m); }
  const shx = Math.cos(a + 0.03) * (rr - 1), shz = Math.sin(a + 0.03) * (rr - 1);
  const sh = new THREE.Group(); sh.position.set(shx, terrainH(I, shx, shz) - 0.15, shz); sh.rotation.set(0.3, 0, 0.2); grp.add(sh);
  cyl(sh, 0.05, 0.05, 1.8, P.wood, 0, 1.1, 0, 6); box(sh, 0.45, 0.6, 0.06, P.iron, 0, 0.05, 0);
  const pile = new THREE.Mesh(new THREE.SphereGeometry(1.2, 12, 8, 0, TAU, 0, Math.PI / 2), setMat(TX.sandSet())); pile.scale.set(1, 0.55, 1); pile.position.set(mx + 1.5, Math.min(my, terrainH(I, mx + 2.7, mz), terrainH(I, mx + 0.3, mz)) - 0.25, mz); pile.receiveShadow = true; grp.add(pile);
  I.chest = ch; I.xmarks = [...xm, sh];
  buildCamp(I, grp, a);
}
// a castaway's abandoned camp near the treasure: a fire ring, a palm-thatch lean-to and a warning skull
function buildCamp(I, grp, ca) {
  const P = portMats();
  let a = ca + 0.22, rr = islandR(I, a) * 0.8, x = Math.cos(a) * rr, z = Math.sin(a) * rr;
  for (let t = 0; t < 8 && terrainH(I, x, z) < 1.6; t++) { rr *= 0.95; x = Math.cos(a) * rr; z = Math.sin(a) * rr; }
  const gy = (px, pz) => terrainH(I, px, pz);
  const stoneM = setMat(TX.rockSet(), { color: 0xb8b0a4 }), charM = std({ color: 0x1c1712, roughness: 1 }), boneM = std({ color: 0xe6dcc4, roughness: 0.7 });
  // fire ring of stones with charred logs and ash
  for (let k = 0; k < 9; k++) { const t = k / 9 * TAU, sx = x + Math.cos(t) * 0.95, sz = z + Math.sin(t) * 0.95; const m = new THREE.Mesh(new THREE.DodecahedronGeometry(0.22 + Math.random() * 0.08, 0), stoneM); m.position.set(sx, gy(sx, sz) + 0.08, sz); m.rotation.set(Math.random() * 3, Math.random() * 3, 0); m.scale.y = 0.7; m.castShadow = true; grp.add(m); }
  const ash = new THREE.Mesh(new THREE.CircleGeometry(0.75, 16).rotateX(-Math.PI / 2), std({ color: 0x3a3632, roughness: 1 })); ash.position.set(x, gy(x, z) + 0.04, z); grp.add(ash);
  for (let k = 0; k < 3; k++) { const l = cyl(grp, 0.07, 0.09, 1.1, charM, x, gy(x, z) + 0.12, z, 6); l.rotation.set(Math.PI / 2 - 0.25, k * 2.1, 0); }
  // lean-to: two forked posts, a ridge pole and a sloping roof of dried palm fronds
  const lg = new THREE.Group(), lx = x + Math.cos(a + 1.2) * 3.2, lz = z + Math.sin(a + 1.2) * 3.2; lg.position.set(lx, gy(lx, lz) - 0.1, lz); lg.rotation.y = -a; grp.add(lg);
  for (const s of [-1.3, 1.3]) cyl(lg, 0.06, 0.08, 1.9, P.wood, 0, 0.95, s, 6);
  const ridge = cyl(lg, 0.06, 0.06, 2.9, P.wood, 0, 1.85, 0, 6); ridge.rotation.x = Math.PI / 2;
  const thatch = std({ map: TX.leafTexture(), alphaTest: 0.45, side: THREE.DoubleSide, color: 0xc8a868, roughness: 1 });
  for (let k = 0; k < 7; k++) { const f = new THREE.Mesh(new THREE.PlaneGeometry(0.9, 2.5).rotateX(-Math.PI / 2).rotateY(Math.PI / 2).rotateZ(0.83 + (Math.random() - 0.5) * 0.08), thatch); f.position.set(-0.85, 0.95, -1.3 + k * 0.43); f.castShadow = true; lg.add(f); }
  box(lg, 1.4, 0.1, 2.2, P.wood, -0.6, 0.1, 0, 0, 0.6); // a crude sleeping platform
  // a skull on a stake, facing the beach
  const sx = x + Math.cos(a - 0.9) * 2.4, sz = z + Math.sin(a - 0.9) * 2.4, sy = gy(sx, sz);
  cyl(grp, 0.04, 0.05, 1.7, P.wood, sx, sy + 0.8, sz, 5);
  const sk = new THREE.Group(); sk.position.set(sx, sy + 1.78, sz); sk.rotation.y = -a + Math.PI / 2; grp.add(sk);
  const cr = new THREE.Mesh(new THREE.SphereGeometry(0.16, 12, 10), boneM); cr.scale.set(0.9, 1, 1.1); sk.add(cr);
  const jaw = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.08, 0.14), boneM); jaw.position.set(0, -0.14, 0.05); sk.add(jaw);
  for (const e of [-0.055, 0.055]) { const h = new THREE.Mesh(new THREE.SphereGeometry(0.04, 6, 5), charM); h.position.set(e, 0.0, 0.13); sk.add(h); }
}
