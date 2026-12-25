// Three-masted ship model: lofted planked hull, gun deck, rigging, cloth sails, flags and crew.
import * as THREE from 'three';
import * as TX from './textures.js';
import { TAU, clamp, lerp, smooth } from './state.js';
import { buildPerson } from './characters.js';
import { buildBoat } from './boats.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { mergeStatic } from './merge.js';

export const SHIP_L = 30, SHIP_B = 4.4;
export function frame(t) {
  const B = SHIP_B;
  const b = t < 0.45 ? B * (0.74 + 0.26 * Math.sin(t / 0.45 * Math.PI / 2)) : B * Math.pow(Math.max(0, 1 - ((t - 0.45) / 0.55) ** 2), 0.55);
  const sheer = 2.8 + 2.4 * Math.pow(1 - t, 4) + 1.2 * Math.pow(t, 5);
  const keel = 3.0 * (1 - 0.8 * smooth(0.74, 1, t)) * (0.5 + 0.5 * smooth(0, 0.3, t));
  return { b, sheer, keel };
}
export const tz = t => -SHIP_L / 2 + t * SHIP_L;
export const deckY = t => frame(t).sheer - 0.95;
function sectionPt(f, u) {
  if (u < 0.6) { const th = u / 0.6 * Math.PI / 2; return [f.b * Math.pow(Math.sin(th), 0.62), -f.keel * Math.pow(Math.cos(th), 1.3)]; }
  const s = (u - 0.6) / 0.4; return [f.b * (1 - 0.09 * s * s), s * f.sheer];
}
const halfAt = (t, y) => { const f = frame(t), s = clamp(y / f.sheer, 0, 1); return f.b * (1 - 0.09 * s * s); };
// half-breadth of the hull at station t and height y (works below the waterline too)
export function hullHalf(t, y) {
  const f = frame(t); if (y >= 0) return halfAt(t, y);
  let lo = 0, hi = 0.6; for (let i = 0; i < 20; i++) { const m = (lo + hi) / 2; if (sectionPt(f, m)[1] < y) lo = m; else hi = m; }
  return sectionPt(f, (lo + hi) / 2)[0];
}
// companionway (stair hatch) and the lower deck
export const HATCH = { t0: 0.285, t1: 0.355, hw: 0.85 };
export const LOWER = { t0: 0.025, t1: 0.86, h: 2.15, cabin: 0.17 };
export const floorY = t => deckY(t) - LOWER.h;
export const tOfZ = z => (z + SHIP_L / 2) / SHIP_L;

let GEO = null;
function shared() {
  if (GEO) return GEO;
  const NT = 56, NS = 16, cols = 2 * NS - 1, pos = [], uv = [], idx = [];
  for (let i = 0; i <= NT; i++) {
    const t = i / NT, f = frame(t), z = tz(t);
    for (let j = 0; j < cols; j++) { const side = j < NS - 1 ? -1 : 1, u = Math.abs(j - (NS - 1)) / (NS - 1); const [x, y] = sectionPt(f, u); pos.push(side * x, y, z); uv.push(t, u); }
  }
  for (let i = 0; i < NT; i++) for (let j = 0; j < cols - 1; j++) { const a = i * cols + j, b = a + 1, c = a + cols, d = c + 1; idx.push(a, b, c, b, d, c); }
  const hull = new THREE.BufferGeometry(); hull.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); hull.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); hull.setIndex(idx); hull.computeVertexNormals();
  // transom
  const f0 = frame(0), tp = [0, f0.sheer * 0.45, tz(0)], tpos = [...tp], tidx = [];
  for (let j = 0; j < cols; j++) { const side = j < NS - 1 ? -1 : 1, u = Math.abs(j - (NS - 1)) / (NS - 1); const [x, y] = sectionPt(f0, u); tpos.push(side * x, y, tz(0)); }
  for (let j = 1; j < cols; j++) tidx.push(0, j + 1, j);
  const transom = new THREE.BufferGeometry(); transom.setAttribute('position', new THREE.Float32BufferAttribute(tpos, 3)); transom.setIndex(tidx); transom.computeVertexNormals();
  // deck
  // deck with an opening for the companionway: 4 columns per station, the middle cells skipped over the hatch
  const dpos = [], duv = [], didx = [];
  const st = [...new Set([...Array(NT + 1).keys()].map(i => Math.min(i / NT, 0.985)).concat([HATCH.t0, HATCH.t1]))].sort((a, b) => a - b);
  for (const t of st) { const y = deckY(t), hw = halfAt(t, y) * 0.985; for (const x of [-hw, -HATCH.hw, HATCH.hw, hw]) { dpos.push(x, y, tz(t)); duv.push(t * SHIP_L / 8, (x / hw + 1) / 2 * 1.1); } }
  for (let i = 0; i < st.length - 1; i++) {
    const tm = (st[i] + st[i + 1]) / 2, hole = tm > HATCH.t0 && tm < HATCH.t1;
    for (let c = 0; c < 3; c++) { if (c === 1 && hole) continue; const a = i * 4 + c, b = a + 1, cc = a + 4, d = a + 5; didx.push(a, cc, b, b, cc, d); }
  }
  const deck = new THREE.BufferGeometry(); deck.setAttribute('position', new THREE.Float32BufferAttribute(dpos, 3)); deck.setAttribute('uv', new THREE.Float32BufferAttribute(duv, 2)); deck.setIndex(didx); deck.computeVertexNormals();
  // rail caps
  const rails = [];
  for (const s of [-1, 1]) { const pts = []; for (let i = 0; i <= 40; i++) { const t = i / 40 * 0.99, f = frame(t); pts.push(new THREE.Vector3(s * halfAt(t, f.sheer), f.sheer + 0.08, tz(t))); } rails.push(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 80, 0.13, 6)); }
  // cannon barrel
  const prof = [[0, -1.5], [0.3, -1.5], [0.34, -1.35], [0.3, -1.25], [0.27, -0.2], [0.24, 0.8], [0.28, 0.9], [0.28, 1.05], [0.16, 1.05], [0.16, 0.9]].map(([r, y]) => new THREE.Vector2(r, y));
  const barrel = new THREE.LatheGeometry(prof, 14).rotateX(Math.PI / 2);
  GEO = { hull, transom, deck, rails, barrel };
  return GEO;
}

function std(o) { return new THREE.MeshStandardMaterial(Object.assign({ roughness: 0.85 }, o)); }
// material from a texture set (colour + normal + roughness), optionally tiled / rotated
function setMat(set, o = {}, rep = null, rot = 0) {
  let { map, normalMap, roughnessMap } = set;
  if (rep || rot) {
    [map, normalMap, roughnessMap] = [map, normalMap, roughnessMap].map(t => { const c = t.clone(); if (rep) c.repeat.set(rep[0], rep[1]); c.rotation = rot; c.center.set(0.5, 0.5); c.needsUpdate = true; return c; });
  }
  return std(Object.assign({ map, normalMap, roughnessMap, roughness: 1 }, o));
}
function addM(parent, geo, mat, x = 0, y = 0, z = 0, shadow = true) { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = shadow; m.receiveShadow = true; parent.add(m); return m; }
const cylG = (r1, r2, h, s = 10) => new THREE.CylinderGeometry(r1, r2, h, s);

function squareSail(w, h, mat) {
  const g = new THREE.PlaneGeometry(w, h, 12, 8).translate(0, -h / 2, 0);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) { const yy = -p.getY(i) / h; p.setX(i, p.getX(i) * (1 + 0.14 * yy)); }
  const base = Float32Array.from(p.array);
  const m = new THREE.Mesh(g, mat); m.castShadow = true;
  return { mesh: m, geo: g, base, w, h };
}
function triSail(A, B, C, mat, n = 9) {
  const pos = [], idx = [], bary = [], uv = [];
  const row = [];
  let k = 0;
  for (let i = 0; i <= n; i++) { row.push(k); for (let j = 0; j <= n - i; j++) { const a = i / n, b = j / n, c = 1 - a - b; pos.push(A.x * c + B.x * a + C.x * b, A.y * c + B.y * a + C.y * b, A.z * c + B.z * a + C.z * b); bary.push(a, b, c); uv.push(b + a * 0.5, a); k++; } }
  for (let i = 0; i < n; i++) for (let j = 0; j < n - i; j++) { const p0 = row[i] + j, p1 = p0 + 1, p2 = row[i + 1] + j; idx.push(p0, p1, p2); if (j < n - i - 1) { const p3 = row[i + 1] + j + 1; idx.push(p1, p3, p2); } }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals();
  const m = new THREE.Mesh(g, mat); m.castShadow = true;
  return { mesh: m, geo: g, base: Float32Array.from(pos), bary };
}

export function buildShip(pirate, lvl = 2) {
  const S = shared();
  const g = new THREE.Group(), body = new THREE.Group(); body.rotation.order = 'YXZ'; g.add(body);
  const hullMat = setMat(TX.hullSet(pirate), { side: THREE.DoubleSide, normalScale: new THREE.Vector2(1.2, 1.2) });
  if (pirate) hullMat.color.setHex(lvl === 1 ? 0xc0a080 : lvl >= 3 ? 0x9a8f8f : 0xffffff); // weathered sloop .. black-hulled flagship
  addM(body, S.hull, hullMat);
  addM(body, S.transom, setMat(TX.woodSet(pirate ? 0x1a1410 : 0x3a2a1d), { side: THREE.DoubleSide }, [3, 1]));
  const deckMat = setMat(TX.deckSet(), { side: THREE.DoubleSide }); addM(body, S.deck, deckMat);
  const railMat = setMat(TX.woodSet(pirate ? 0x1a1410 : 0x2b1f15), {}, [8, 1], Math.PI / 2);
  for (const r of S.rails) addM(body, r, railMat);
  const ws = TX.woodSet(0x5a3e28);
  const wood = setMat(ws), spar = setMat(ws, {}, [1, 4], Math.PI / 2), dark = setMat(TX.woodSet(0x2a1e15));
  const iron = setMat(TX.ironSet(), { metalness: 0.75 }), brass = std({ color: 0xc9a24a, metalness: 0.9, roughness: 0.3 });
  const gilt = pirate ? std({ color: 0x3a2e22, roughness: 0.6 }) : std({ color: 0xc9a04a, metalness: 0.85, roughness: 0.35 });
  const paint = std({ color: pirate ? 0x2a221b : 0x3e2c1e, roughness: 0.7 });
  const blue = std({ color: pirate ? 0x1a1410 : 0x1c2a4a, roughness: 0.6 }), ivory = std({ color: pirate ? 0x3a3026 : 0xeae2cf, roughness: 0.55 });
  const glassTex = sternGlass(), paneMat = new THREE.MeshStandardMaterial({ map: glassTex, emissiveMap: glassTex, emissive: 0xffa040, emissiveIntensity: pirate ? 0.35 : 1.1, roughness: 0.2, metalness: 0.1 });
  // stern gallery: walkway, balusters and a carved taffrail
  {
    const f0s = frame(0), gy = f0s.sheer * 0.72 - 0.55, gw = f0s.b * 1.7, z0 = tz(0);
    addM(body, new THREE.BoxGeometry(gw, 0.14, 0.9), dark, 0, gy, z0 - 0.45);
    addM(body, new THREE.BoxGeometry(gw, 0.1, 0.12), gilt, 0, gy + 0.85, z0 - 0.88);
    const bal = cylG(0.035, 0.045, 0.75, 6);
    for (let k = 0; k <= 18; k++) addM(body, bal, wood, -gw / 2 + k * gw / 18, gy + 0.45, z0 - 0.88);
    addM(body, new THREE.BoxGeometry(f0s.b * 1.9, 0.35, 0.16), gilt, 0, f0s.sheer + 0.15, z0 - 0.05); // taffrail
    for (const s of [-1, 1]) addM(body, new THREE.BoxGeometry(0.25, f0s.sheer * 0.5, 0.25), gilt, s * f0s.b * 0.92, f0s.sheer * 0.7, z0 - 0.1); // quarter pieces
    if (!pirate) { // carved name board across the transom under the gallery
      const ny = gy - 0.5, nw = Math.min(3.4, 2 * hullHalf(0.002, ny) - 0.5);
      addM(body, new THREE.BoxGeometry(nw + 0.16, 0.56, 0.08), gilt, 0, ny, z0 - 0.03, false);
      const nm = new THREE.Mesh(new THREE.PlaneGeometry(nw, 0.44), new THREE.MeshStandardMaterial({ map: TX.signTexture('SEA SEEKER', '', '#1a2238', '#e8c872'), roughness: 0.5, metalness: 0.2 }));
      nm.position.set(0, ny, z0 - 0.075); nm.rotation.y = Math.PI; body.add(nm);
    }
  }
  // hammock nettings along the waist rails
  {
    const net = setMat(TX.sailSet(false), { color: 0xb9ab8c }, [6, 1]);
    for (const s of [-1, 1]) {
      const pts = []; for (let i = 0; i <= 16; i++) { const t = 0.27 + i / 16 * 0.42, f = frame(t); pts.push(new THREE.Vector3(s * (halfAt(t, f.sheer) - 0.05), f.sheer + 0.38, tz(t))); }
      // rolled hammocks stuffed in the netting: a lumpy, slightly squashed roll rather than a smooth pipe
      const cur = new THREE.CatmullRomCurve3(pts), NS = 96, tg = new THREE.TubeGeometry(cur, NS, 0.24, 8), pa = tg.attributes.position, c = new THREE.Vector3();
      for (let i = 0; i <= NS; i++) { cur.getPointAt(i / NS, c); const f = 0.86 + 0.14 * Math.abs(Math.sin(i / NS * 34)) + 0.03 * Math.sin(i * 1.7);
        for (let j = 0; j <= 8; j++) { const k = i * 9 + j; const dx = pa.getX(k) - c.x, dy = pa.getY(k) - c.y, dz = pa.getZ(k) - c.z; pa.setXYZ(k, c.x + dx * f, c.y + dy * f * (dy < 0 ? 0.7 : 0.95), c.z + dz * f); } }
      tg.computeVertexNormals(); addM(body, tg, net);
      // iron cranes holding the netting, and the netting's top rope
      const tpts = pts.map(p => p.clone().add(new THREE.Vector3(s * 0.02, 0.23, 0)));
      addM(body, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(tpts), 32, 0.025, 4), dark, 0, 0, 0, false);
      for (let i = 0; i <= 16; i += 2) { const p = pts[i]; addM(body, cylG(0.025, 0.025, 0.62, 5), iron, p.x + s * 0.24, p.y - 0.05, p.z, false); addM(body, cylG(0.025, 0.025, 0.62, 5), iron, p.x - s * 0.24, p.y - 0.05, p.z, false); }
    }
  }
  // figurehead and head rails under the bowsprit
  {
    const fb = frame(1), z1 = tz(1), y1 = fb.sheer - 1.2;
    const fig = new THREE.Group(); fig.position.set(0, y1, z1 + 0.2); fig.rotation.x = 0.55; body.add(fig);
    if (pirate) {
      addM(fig, new THREE.CapsuleGeometry(0.28, 1.2, 4, 10), gilt, 0, 0, 0.15);
      const hd = addM(fig, new THREE.SphereGeometry(0.24, 12, 10), gilt, 0, 0.95, 0.25);
      hd.scale.set(1, 1.1, 1.15); addM(fig, new THREE.SphereGeometry(0.06, 6, 5), std({ color: 0x0a0a0a }), 0.09, 1.0, 0.45); addM(fig, new THREE.SphereGeometry(0.06, 6, 5), std({ color: 0x0a0a0a }), -0.09, 1.0, 0.45);
    } else { // a robed sea-maiden leaning out over the cutwater, holding up a gilt compass rose
      const skinF = std({ color: 0xe6c9a8, roughness: 0.5 });
      const robe = new THREE.LatheGeometry([[0.001, -1.0], [0.36, -0.98], [0.33, -0.6], [0.25, -0.1], [0.2, 0.25], [0.24, 0.5], [0.25, 0.7], [0.15, 0.85], [0.001, 0.86]].map(([r, y]) => new THREE.Vector2(r, y)), 16);
      { const p = robe.attributes.position; for (let i = 0; i < p.count; i++) { const x = p.getX(i), y = p.getY(i), z = p.getZ(i), a = Math.atan2(x, z), k = Math.max(0, (0.3 - y) / 1.3); const f = 1 + 0.08 * k * Math.sin(a * 7); p.setXYZ(i, x * f, y, z * f * (z < 0 ? 0.7 : 1)); } robe.computeVertexNormals(); }
      addM(fig, robe, ivory, 0, 0, 0.18);
      addM(fig, new THREE.TorusGeometry(0.2, 0.025, 5, 18), gilt, 0, 0.24, 0.18).rotation.x = Math.PI / 2;      // girdle
      addM(fig, new THREE.TorusGeometry(0.33, 0.03, 5, 20), gilt, 0, -0.95, 0.18).rotation.x = Math.PI / 2;     // hem
      addM(fig, new THREE.BoxGeometry(0.1, 0.9, 0.04), blue, 0.08, 0.35, 0.39).rotation.z = 0.5;                  // sash
      addM(fig, new THREE.CylinderGeometry(0.06, 0.07, 0.14, 8), skinF, 0, 0.9, 0.2);
      const hd = addM(fig, new THREE.SphereGeometry(0.15, 14, 12), skinF, 0, 1.08, 0.24); hd.scale.set(0.9, 1.08, 1);
      addM(fig, new THREE.SphereGeometry(0.165, 14, 10, 0, TAU, 0, Math.PI * 0.55), gilt, 0, 1.1, 0.21).rotation.x = -0.35;  // gilded hair
      addM(fig, new THREE.CapsuleGeometry(0.07, 0.5, 3, 8), gilt, 0, 0.8, 0.04).rotation.x = 0.4;                       // hair falling down the back
      addM(fig, new THREE.TorusGeometry(0.13, 0.02, 4, 14), gilt, 0, 1.2, 0.22).rotation.x = Math.PI / 2 - 0.3;          // diadem
      for (const s2 of [-1, 1]) { // arms: both raised forward, holding the rose up ahead of the ship
        const a = new THREE.Group(); a.position.set(s2 * 0.24, 0.66, 0.2); a.rotation.set(-1.25, 0, s2 * 0.25); fig.add(a);
        addM(a, new THREE.CapsuleGeometry(0.06, 0.32, 3, 8), ivory, 0, -0.2, 0); addM(a, new THREE.CapsuleGeometry(0.045, 0.28, 3, 8), skinF, -s2 * 0.04, -0.52, 0.02);
      }
      const rose = new THREE.Group(); rose.position.set(0, 0.78, 0.82); rose.rotation.x = -0.4; fig.add(rose);
      addM(rose, new THREE.TorusGeometry(0.2, 0.03, 6, 22), gilt);
      for (let k = 0; k < 8; k++) { const sp = addM(rose, new THREE.ConeGeometry(0.05, k % 2 ? 0.22 : 0.36, 4), gilt, 0, 0, 0); sp.rotation.z = k * Math.PI / 4; sp.position.set(-Math.sin(k * Math.PI / 4) * (k % 2 ? 0.11 : 0.18), Math.cos(k * Math.PI / 4) * (k % 2 ? 0.11 : 0.18), 0); }
      addM(rose, new THREE.SphereGeometry(0.05, 8, 6), gilt);
      const scroll = addM(fig, new THREE.TorusGeometry(0.3, 0.09, 6, 14, Math.PI * 1.3), gilt, 0, -1.05, 0.05); scroll.rotation.y = Math.PI / 2; // carved scroll she stands on
    }
    for (const s of [-1, 1]) for (let r = 0; r < 3; r++) { // head rails sweeping down from the bow to the figurehead
      const dy = -r * 0.42, pts = [new THREE.Vector3(s * halfAt(0.93, fb.sheer + dy) * 0.6, fb.sheer - 0.3 + dy * 1.1, tz(0.93)), new THREE.Vector3(s * (0.45 - r * 0.06), fb.sheer - 0.7 + dy, z1 - 0.2), new THREE.Vector3(s * (0.15 + r * 0.02), y1 + 0.3 + dy * 0.6, z1 + 0.5 - r * 0.2)];
      addM(body, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 12, r ? 0.055 : 0.07, 5), r ? paint : gilt);
      if (r === 2) { const tb = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map(p => p.clone().add(new THREE.Vector3(-s * 0.03, -0.32, 0)))), 12, 0.035, 4); addM(body, tb, gilt); }
    }
    for (const s of [-1, 1]) { const y = fb.sheer - 1.35, t = 0.955, x = s * (hullHalf(t, y) + 0.02); // hawse holes with their bolsters
      const hb = addM(body, new THREE.TorusGeometry(0.17, 0.07, 6, 14), dark, x, y, tz(t)); hb.rotation.y = s * 1.2;
      const hh = addM(body, new THREE.CircleGeometry(0.15, 12), std({ color: 0x050403 }), x + s * 0.005, y, tz(t)); hh.rotation.y = s * 1.2; }
    addM(body, new THREE.BoxGeometry(0.22, 2.4, 1.6), paint, 0, y1 - 0.2, z1 - 0.1).rotation.x = 0.4; // cutwater/knee
  }
  // stern windows & lanterns
  const f0 = frame(0);
  { const yw = f0.sheer * 0.72, z0 = tz(0);
    for (let k = -2; k <= 2; k++) {
      addM(body, new THREE.BoxGeometry(0.75, 0.7, 0.1), new THREE.MeshStandardMaterial({ color: 0x302010 }), k * 1.15, yw, z0 - 0.06, false);
      addM(body, new THREE.PlaneGeometry(0.72, 0.68), paneMat, k * 1.15, yw, z0 - 0.115, false).rotation.y = Math.PI;
      for (const [w, h, x, y] of [[0.86, 0.07, 0, 0.38], [0.86, 0.07, 0, -0.38], [0.07, 0.8, 0.4, 0], [0.07, 0.8, -0.4, 0]]) addM(body, new THREE.BoxGeometry(w, h, 0.06), gilt, k * 1.15 + x, yw + y, z0 - 0.12, false);
      addM(body, new THREE.ConeGeometry(0.42, 0.18, 3), gilt, k * 1.15, yw + 0.5, z0 - 0.12, false).rotation.y = Math.PI / 6;  // carved pediment over each light
    }
    for (const x of [-2.3, -1.725, -0.575, 0.575, 1.725, 2.3].filter(x => Math.abs(x) !== 2.3)) { // pilasters between the lights
      addM(body, new THREE.BoxGeometry(0.13, 1.05, 0.08), ivory, x, yw + 0.02, z0 - 0.1, false);
      addM(body, new THREE.BoxGeometry(0.2, 0.08, 0.11), gilt, x, yw + 0.58, z0 - 0.11, false); addM(body, new THREE.BoxGeometry(0.2, 0.08, 0.11), gilt, x, yw - 0.52, z0 - 0.11, false);
    }
    const yc = yw + 0.72, wc = 2 * hullHalf(0.001, yc) - 0.4; addM(body, new THREE.BoxGeometry(wc, 0.1, 0.16), gilt, 0, yc, z0 - 0.1, false);   // cornice
    const yp = (yc + f0.sheer) / 2 + 0.02, wp = 2 * hullHalf(0.001, yp) - 0.5, hp = f0.sheer - yc - 0.12;
    addM(body, new THREE.PlaneGeometry(wp, hp), std({ map: TX.transomCarving(pirate), roughness: 0.5, metalness: 0.2 }), 0, yp, z0 - 0.04, false).rotation.y = Math.PI;
  }
  const lanternAt = (x, y, z, k, mat) => {
    const m = addM(body, new THREE.CylinderGeometry(0.2 * k, 0.15 * k, 0.5 * k, 6), mat, x, y, z, false);
    addM(body, new THREE.CylinderGeometry(0.03 * k, 0.26 * k, 0.24 * k, 6), gilt, x, y + 0.37 * k, z, false); addM(body, new THREE.SphereGeometry(0.06 * k, 6, 5), gilt, x, y + 0.52 * k, z, false);
    addM(body, new THREE.CylinderGeometry(0.17 * k, 0.1 * k, 0.12 * k, 6), gilt, x, y - 0.3 * k, z, false); addM(body, new THREE.ConeGeometry(0.06 * k, 0.2 * k, 6), gilt, x, y - 0.45 * k, z, false).rotation.x = Math.PI;
    for (let i = 0; i < 6; i++) { const a = i / 6 * TAU + Math.PI / 6; addM(body, new THREE.BoxGeometry(0.02 * k, 0.5 * k, 0.02 * k), gilt, x + Math.sin(a) * 0.175 * k, y, z + Math.cos(a) * 0.175 * k, false); }
    return m;
  };
  const lantern = lanternAt(0, f0.sheer + 1.45, tz(0) - 0.3, 1.25, new THREE.MeshBasicMaterial({ color: new THREE.Color(3, 2.2, 1) }));
  addM(body, cylG(0.05, 0.05, 1.3, 6), iron, 0, f0.sheer + 0.7, tz(0) - 0.3);
  // rudder
  const rudder = new THREE.Group(); rudder.position.set(0, 0, tz(0) - 0.1); body.add(rudder);
  addM(rudder, new THREE.BoxGeometry(0.28, 4.4, 1.5), dark, 0, -0.8, -0.75);
  for (let k = 0; k < 4; k++) addM(rudder, new THREE.BoxGeometry(0.34, 0.12, 0.5), iron, 0, -2.6 + k * 1.1, -0.15); // pintles
  { const top = pirate ? 3.2 : frame(0).sheer * 0.72 - 0.55 - 0.5 - 0.36, len = Math.max(0.4, top - 1.2); addM(rudder, cylG(0.12, 0.12, len, 8), dark, 0, 1.2 + len / 2, -0.1); } // rudder head, entering the counter below the name board
  // wheel, capstan, binnacle, hatches, barrels
  const wheel = new THREE.Group(); wheel.position.set(0, deckY(0.12) + 1.25, tz(0.12)); body.add(wheel);
  addM(wheel, new THREE.TorusGeometry(0.6, 0.05, 6, 24), wood);
  addM(wheel, new THREE.TorusGeometry(0.12, 0.06, 6, 12), brass);
  for (let k = 0; k < 8; k++) { const sp = addM(wheel, cylG(0.035, 0.025, 1.55, 6), wood); sp.rotation.z = k * Math.PI / 8; }
  addM(body, cylG(0.2, 0.25, 1.1, 8), wood, 0, deckY(0.155) + 0.55, tz(0.155));              // binnacle
  addM(body, new THREE.SphereGeometry(0.22, 10, 6, 0, TAU, 0, Math.PI / 2), brass, 0, deckY(0.155) + 1.1, tz(0.155));
  // pin rails with belaying pins and coiled lines at each mast
  for (const mt of [0.71, 0.45, 0.2]) for (const s of [-1, 1]) {
    const y = deckY(mt), hw = halfAt(mt, y) - 0.45;
    addM(body, new THREE.BoxGeometry(0.16, 0.12, 2.2), wood, s * hw, y + 0.75, tz(mt));
    for (let k = 0; k < 6; k++) addM(body, cylG(0.025, 0.035, 0.36, 5), wood, s * hw, y + 0.82, tz(mt) - 0.9 + k * 0.36, false);
    for (let k = 0; k < 2; k++) addM(body, new THREE.TorusGeometry(0.2, 0.06, 5, 12), std({ color: 0x8a7350, roughness: 1 }), s * (hw - 0.25), y + 0.06, tz(mt) - 0.5 + k, false).rotation.x = Math.PI / 2;
  }
  // gratings / hatches with coamings
  const grate = setMat(TX.deckSet(), { color: 0x8a6a48 }, [0.6, 3]);
  addM(body, new THREE.BoxGeometry(0.3, 1.2, 0.3), wood, 0, deckY(0.12) + 0.6, tz(0.115));
  addM(body, cylG(0.45, 0.55, 1.0, 12), wood, 0, deckY(0.54) + 0.5, tz(0.54));
  for (const [ht, w, l] of pirate ? [[0.6, 2.6, 2.2], [0.32, 2.2, 1.8], [0.8, 1.6, 1.4]] : [[0.6, 2.6, 2.2], [0.8, 1.6, 1.4]]) {
    addM(body, new THREE.BoxGeometry(w + 0.3, 0.3, l + 0.3), dark, 0, deckY(ht) + 0.15, tz(ht));
    addM(body, new THREE.BoxGeometry(w, 0.06, l), grate, 0, deckY(ht) + 0.32, tz(ht));
  }
  const barrelGeo = new THREE.LatheGeometry([[0.3, -0.45], [0.36, -0.2], [0.38, 0], [0.36, 0.2], [0.3, 0.45], [0, 0.45]].map(([r, y]) => new THREE.Vector2(r, y)), 14);
  const stave = setMat(TX.woodSet(0x6b4a2c), {}, [3, 1], Math.PI / 2);
  for (let k = 0; k < 4; k++) {
    const bx = (k % 2 ? 1 : -1) * 2.4, by = deckY(0.78) + 0.45, bz = tz(0.76 + (k > 1 ? 0.03 : 0));
    addM(body, barrelGeo, stave, bx, by, bz);
    for (const hy of [-0.3, 0.3]) addM(body, new THREE.TorusGeometry(0.36, 0.02, 4, 16), iron, bx, by + hy, bz, false).rotation.x = Math.PI / 2;
  }
  // ship's boat
  const boat = buildBoat(5.6, 2.0, 0.75, setMat(TX.woodSet(pirate ? 0x3a2c20 : 0x8a6a48), { side: THREE.DoubleSide }, [1, 3]), dark, wood);
  boat.position.set(0, deckY(0.6) + 0.33, tz(0.6)); body.add(boat); // stowed on the main hatch, in chocks
  for (const z of [-1.6, 1.6]) for (const s of [-1, 1]) addM(body, new THREE.BoxGeometry(0.3, 0.3, 0.3), dark, s * 0.55, deckY(0.6) + 0.42, tz(0.6) + z, false);
  // anchors stowed against the bow: shank, wooden stock bound with iron, curved arms with palms, ring
  for (const s of [-1, 1]) {
    const an = new THREE.Group(); an.position.set(s * (halfAt(0.9, 2) + 0.2), 2.1, tz(0.9)); an.rotation.set(0, s * 0.35, 0); body.add(an);
    addM(an, cylG(0.07, 0.09, 2.3, 8), iron, 0, 0, 0);
    addM(an, new THREE.TorusGeometry(0.16, 0.035, 6, 14), iron, 0, 1.3, 0).rotation.y = Math.PI / 2;
    addM(an, new THREE.BoxGeometry(1.6, 0.13, 0.13), dark, -s * 0.1, 0.95, 0).scale.set(1, 1, 1);
    for (const x of [-0.5, 0.5]) addM(an, cylG(0.08, 0.08, 0.04, 8), iron, -s * 0.1 + x, 0.95, 0, false).rotation.z = Math.PI / 2;
    const arc = addM(an, new THREE.TorusGeometry(0.62, 0.075, 6, 16, Math.PI * 0.8), iron, 0, -0.55, 0); arc.rotation.set(0, Math.PI / 2, Math.PI * 1.1);
    for (const sz of [-1, 1]) { const palm = addM(an, new THREE.ConeGeometry(0.17, 0.42, 3), iron, 0, -0.42, sz * 0.6); palm.rotation.x = -sz * 0.5; palm.scale.set(0.35, 1, 1); }
    addM(an, new THREE.SphereGeometry(0.1, 8, 6), iron, 0, -1.17, 0);
  }
  // catheads over the anchors
  for (const s of [-1, 1]) { const ch = addM(body, new THREE.BoxGeometry(0.28, 0.28, 1.5), dark, s * (halfAt(0.9, frame(0.9).sheer) + 0.2), frame(0.9).sheer + 0.05, tz(0.9) + 0.2); ch.rotation.y = s * 1.1; addM(body, new THREE.SphereGeometry(0.1, 8, 6), gilt, s * (halfAt(0.9, 2) + 0.75), frame(0.9).sheer + 0.05, tz(0.9) + 0.45, false); }
  // raised wales and strakes following the hull lines
  {
    const strake = (u, r, mat, out) => { for (const s of [-1, 1]) { const pts = []; for (let i = 0; i <= 40; i++) { const t = 0.005 + i / 40 * 0.975, [x, y] = sectionPt(frame(t), u); pts.push(new THREE.Vector3(s * (x + out), y, tz(t))); } addM(body, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 90, r, 6), mat); } };
    strake(0.64, 0.12, std({ color: pirate ? 0x0c0a09 : 0x141110, roughness: 0.6 }), 0.04);
    strake(0.897, 0.05, gilt, 0.02); strake(0.985, 0.06, paint, 0.02);
    strake(0.69, 0.1, std({ color: pirate ? 0x0c0a09 : 0x141110, roughness: 0.6 }), 0.03);   // second main wale
    strake(0.725, 0.025, gilt, 0.02);                                                        // moulding above the wales
    strake(0.835, 0.05, std({ color: pirate ? 0x0c0a09 : 0x141110, roughness: 0.6 }), 0.02); // channel wale
    const scup = cylG(0.05, 0.06, 0.22, 8), lead = std({ color: 0x5a5a5e, roughness: 0.5, metalness: 0.6 });
    for (let t = 0.14; t < 0.86; t += 0.08) { if (TX.GUN_T.some(g => Math.abs(g - t) < 0.025)) continue; for (const s of [-1, 1]) { const y = deckY(t) + 0.04; addM(body, scup, lead, s * (halfAt(t, y) + 0.06), y, tz(t), false).rotation.z = Math.PI / 2; } }
  }
  // quarter galleries: a rounded bay on each quarter with paned lights, gilt mouldings, a domed roof and a carved drop below
  {
    const yq = frame(0).sheer * 0.72, R = 0.5, SZ = 2.3;
    for (const s of [-1, 1]) {
      const qg = new THREE.Group(); qg.position.set(s * (halfAt(0.06, yq) - 0.05), yq, tz(0.065)); body.add(qg);
      const ph0 = s > 0 ? 0 : Math.PI, half = (r, h, mat, y, seg = 12) => { const m = addM(qg, new THREE.CylinderGeometry(r, r, h, seg, 1, false, ph0, Math.PI), mat, 0, y, 0); m.scale.z = SZ; return m; };
      half(R, 1.25, blue, 0); half(R + 0.04, 0.09, gilt, 0.63); half(R + 0.04, 0.09, gilt, -0.63); half(R + 0.02, 0.05, gilt, -0.36);
      for (const th of [0.62, 1.57, 2.52]) { // lights set into the curve, each facing out along the bay's surface
        const x = s * R * Math.sin(th) * 1.01, z = R * SZ * Math.cos(th) * 1.01, nrm = Math.atan2(s * Math.sin(th), Math.cos(th) / SZ);
        const w = addM(qg, new THREE.PlaneGeometry(0.42, 0.5), paneMat, x, 0.08, z, false); w.rotation.y = nrm;
        const fr = addM(qg, new THREE.BoxGeometry(0.5, 0.58, 0.03), gilt, x - Math.sin(nrm) * 0.012, 0.08, z - Math.cos(nrm) * 0.012, false); fr.rotation.y = nrm;
      }
      const dome = addM(qg, new THREE.SphereGeometry(R + 0.04, 14, 6, s > 0 ? Math.PI / 2 : -Math.PI / 2, Math.PI, 0, Math.PI / 2), dark, 0, 0.66, 0); dome.scale.set(1, 0.8, SZ);
      addM(qg, new THREE.SphereGeometry(0.08, 8, 6), gilt, s * 0.25, 1.06, 0); addM(qg, new THREE.ConeGeometry(0.05, 0.25, 6), gilt, s * 0.25, 1.2, 0);
      const drop = addM(qg, new THREE.SphereGeometry(R + 0.04, 14, 6, s > 0 ? Math.PI / 2 : -Math.PI / 2, Math.PI, Math.PI / 2, Math.PI / 2), blue, 0, -0.66, 0); drop.scale.set(1, 1.3, SZ);
      const pend = addM(qg, new THREE.ConeGeometry(0.12, 0.6, 8), gilt, s * 0.18, -1.45, 0); pend.rotation.x = Math.PI;
      addM(qg, new THREE.SphereGeometry(0.1, 8, 6), gilt, s * 0.18, -1.13, 0);
    }
  }
  // extra stern lanterns and the ensign staff
  {
    const f0 = frame(0);
    for (const s of [-1, 1]) { addM(body, cylG(0.05, 0.05, 1.2, 6), iron, s * f0.b * 0.82, f0.sheer + 0.6, tz(0) + 0.05); lanternAt(s * f0.b * 0.82, f0.sheer + 1.35, tz(0) + 0.05, 0.95, lantern.material); addM(body, new THREE.ConeGeometry(0.24, 0.3, 8), gilt, s * f0.b * 0.82, f0.sheer + 1.6, tz(0) + 0.05, false); }
    const staff = addM(body, cylG(0.04, 0.06, 4.2, 6), spar, 0, f0.sheer + 1.9, tz(0) - 0.6); staff.rotation.x = -0.35;
    const eg = new THREE.PlaneGeometry(2.4, 1.6, 8, 4).translate(1.2, 0, 0).rotateY(-Math.PI / 2);
    const ep = eg.attributes.position; for (let i = 0; i < ep.count; i++) { const along = ep.getZ(i); ep.setX(i, Math.sin(along * 2.2) * 0.15 * along / 2.4); ep.setY(i, ep.getY(i) - along * along * 0.08); }
    eg.computeVertexNormals();
    const ens = addM(body, eg, std({ map: TX.flagTexture(pirate), side: THREE.DoubleSide }), 0, f0.sheer + 3.2, tz(0) - 1.25); ens.rotation.y = Math.PI;
  }
  // ship's bell in a small carved belfry at the break of the forecastle
  if (!pirate) {
    const t = 0.875, y = deckY(t), z = tz(t);
    for (const s of [-1, 1]) { addM(body, new THREE.BoxGeometry(0.14, 1.7, 0.14), wood, s * 0.38, y + 0.85, z); addM(body, new THREE.BoxGeometry(0.2, 0.12, 0.2), gilt, s * 0.38, y + 1.72, z, false); }
    addM(body, new THREE.BoxGeometry(0.95, 0.12, 0.2), dark, 0, y + 1.6, z);
    const roof = addM(body, new THREE.CylinderGeometry(0.01, 0.55, 0.35, 4), dark, 0, y + 1.95, z); roof.rotation.y = Math.PI / 4; roof.scale.set(1, 1, 0.45);
    addM(body, new THREE.SphereGeometry(0.06, 8, 6), gilt, 0, y + 2.16, z, false);
    addM(body, new THREE.LatheGeometry([[0.001, 0.2], [0.07, 0.19], [0.1, 0.1], [0.14, -0.06], [0.18, -0.12], [0.17, -0.13], [0.001, -0.13]].map(([r, h]) => new THREE.Vector2(r, h)), 16), brass, 0, y + 1.32, z);
  }
  // boarding steps amidships
  for (const s of [-1, 1]) for (let k = 0; k < 6; k++) { const y = 0.5 + k * 0.42, t = 0.5; addM(body, new THREE.BoxGeometry(0.16, 0.1, 0.5), wood, s * (halfAt(t, y) + 0.06), y, tz(t), false); }
  // cannons with carriages
  const cannons = { port: [], stbd: [] };
  for (const t of TX.GUN_T) {
    for (const [side, key] of [[1, 'port'], [-1, 'stbd']]) {
      const f = frame(t), yy = (TX.GUN_U - 0.6) / 0.4 * f.sheer, hw = halfAt(t, yy);
      const c = new THREE.Group(); c.position.set(side * (hw - 1.1), yy - 0.05, tz(t)); body.add(c);
      const br = addM(c, S.barrel, iron, 0, 0, 0); br.rotation.y = side * Math.PI / 2; br.position.x = side * 0.9;
      // stepped carriage cheeks, bed and axletrees
      for (const zz of [-0.33, 0.33]) addM(c, cheekGeo(side), wood, 0, 0, zz - 0.05);
      addM(c, new THREE.BoxGeometry(1.3, 0.08, 0.6), wood, 0, -0.42, 0, false);
      for (const ax of [-0.45, 0.45]) addM(c, new THREE.BoxGeometry(0.16, 0.12, 0.95), dark, ax, -0.36, 0, false);
      addM(c, new THREE.BoxGeometry(0.3, 0.14, 0.4), dark, -side * 0.45, -0.18, 0, false); // quoin
      for (const wz of [-0.38, 0.38]) for (const wx of [-0.45, 0.45]) addM(c, cylG(0.17, 0.17, 0.1, 10), dark, wx, -0.36, wz, false).rotation.x = Math.PI / 2; // trucks
      for (const wz of [-0.5, 0.5]) addM(c, new THREE.BoxGeometry(1.3, 0.04, 0.04), std({ color: 0x8a7350 }), side * 0.2, -0.2, wz, false); // breeching
      // hinged port lid on the outside of the hull
      const lp = new THREE.Group(); lp.position.set(side * 1.16, 0.34, 0); lp.rotation.z = side * 1.15; c.add(lp);
      addM(lp, new THREE.BoxGeometry(0.07, 0.62, 0.62), paint, 0, -0.31, 0);
      addM(lp, new THREE.BoxGeometry(0.075, 0.5, 0.5), std({ color: pirate ? 0x3a1412 : 0x8a1e18 }), -side * 0.01, -0.31, 0);
      c.userData.lid = lp;
      // port frame: sill, lintel and side timbers framing the opening on the hull
      const pf = (w, h, y, z) => addM(c, new THREE.BoxGeometry(0.1, h, w), dark, side * 1.13, y, z, false);
      pf(0.86, 0.09, 0.38, 0); pf(0.86, 0.09, -0.32, 0); pf(0.09, 0.7, 0.03, -0.39); pf(0.09, 0.7, 0.03, 0.39);
      const muzzle = new THREE.Object3D(); muzzle.position.set(side * 2.1, 0, 0); c.add(muzzle);
      c.userData.muzzle = muzzle; cannons[key].push(c);
    }
  }
  // masts, yards, sails, rigging
  const sailMat = setMat(TX.sailSet(pirate), Object.assign({ side: THREE.DoubleSide, normalScale: new THREE.Vector2(0.8, 0.8) }, pirate ? { alphaTest: 0.5 } : {}));
  const sails = [], lines = [];
  const L = (a, b) => { lines.push(a.x, a.y, a.z, b.x, b.y, b.z); };
  const V = (x, y, z) => new THREE.Vector3(x, y, z);
  const MASTS = [{ t: 0.71, H: 22, W: 13 }, { t: 0.45, H: 25.5, W: 15 }, { t: 0.2, H: 18.5, W: 10, mizzen: true }].filter(m => !(pirate && lvl === 1 && m.mizzen)); // small pirates are two-masted brigs
  const tops = [];
  const ropeM = std({ color: 0x3a2e20, roughness: 1 }), blockG = new THREE.SphereGeometry(0.16, 8, 6).scale(0.7, 1.2, 0.6);
  for (const M of MASTS) {
    const z = tz(M.t), y0 = deckY(M.t), H = M.H;
    addM(body, cylG(0.26, 0.36, H * 0.6 + 1, 14), spar, 0, y0 + H * 0.3 - 0.5, z);
    addM(body, cylG(0.14, 0.22, H * 0.48, 12), spar, 0, y0 + H * 0.74, z);
    for (let k = 0; k < 5; k++) addM(body, cylG(0.33, 0.33, 0.08, 14), iron, 0, y0 + 1.2 + k * H * 0.1, z, false); // mast hoops
    addM(body, new THREE.BoxGeometry(2.6, 0.18, 2.0), wood, 0, y0 + H * 0.55, z);           // top
    addM(body, new THREE.BoxGeometry(0.6, 0.7, 0.9), dark, 0, y0 + H * 0.55 + 0.4, z);       // mast cap
    addM(body, new THREE.BoxGeometry(1.4, 0.12, 0.9), wood, 0, y0 + H * 0.86, z);
    for (const s of [-1, 1]) addM(body, new THREE.BoxGeometry(0.08, 0.5, 2.0), wood, s * 1.3, y0 + H * 0.55 + 0.3, z, false); // top rails
    addM(body, new THREE.SphereGeometry(0.2, 8, 6), wood, 0, y0 + H * 0.98 + 0.15, z);       // truck
    const top = V(0, y0 + H * 0.98, z); tops.push({ top, low: V(0, y0 + H * 0.55, z), z, y0, H });
    const yards = M.mizzen ? [[0.66, 0.85, 1, 0.42], [0.88, 0.62, 3, 0.67]] : [[0.36, 1, 2, 0.1], [0.64, 0.8, 1, 0.37], [0.88, 0.58, 3, 0.65]];
    for (const [fy, fw, lvl, below] of yards) {
      const w = M.W * fw, yy = y0 + H * fy;
      const piv = new THREE.Group(); piv.position.set(0, yy, z); body.add(piv);
      const yd = addM(piv, cylG(0.1, 0.16, w + 1.2, 8), spar); yd.rotation.z = Math.PI / 2;
      // footropes, yardarm blocks and jackstay
      { const fpts = []; for (let k = 0; k <= 8; k++) { const x = -w / 2 + k * w / 8, e = (2 * Math.abs(x) / w) ** 2; fpts.push(new THREE.Vector3(x, -0.75 + 0.68 * e, -0.3 + 0.24 * e)); } addM(piv, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(fpts), 24, 0.03, 4), ropeM, 0, 0, 0, false);
        for (const fx of [-0.3, 0.3]) { const x = fx * w, e = (2 * Math.abs(x) / w) ** 2, yb = -0.75 + 0.68 * e; const zb = -0.3 + 0.24 * e, len = Math.hypot(yb, zb + 0.05); addM(piv, cylG(0.02, 0.02, len, 4), ropeM, x, yb / 2, (zb - 0.05) / 2, false).rotation.x = Math.atan2(zb + 0.05, yb); } } // footrope hung from stirrups, ending at the yardarms
      for (const s2 of [-1, 1]) addM(piv, blockG, dark, s2 * (w / 2 + 0.35), -0.18, 0, false);
      addM(piv, cylG(0.025, 0.025, w, 4), iron, 0, 0.17, 0.02, false).rotation.z = Math.PI / 2;
      const h = (fy - below) * H - 0.4;
      const sq = squareSail(w, h, sailMat); sq.mesh.position.z = 0.25; piv.add(sq.mesh);
      sails.push(Object.assign(sq, { kind: 'square', lvl, piv, f: 1 }));
      L(V(-w / 2 - 0.5, yy, z), V(0, yy + H * 0.12, z)); L(V(w / 2 + 0.5, yy, z), V(0, yy + H * 0.12, z));
    }
    // shrouds with ratlines
    for (const s of [-1, 1]) {
      const feet = [];
      for (let k = 0; k < 4; k++) { const ft = M.t + 0.012 - k * 0.022, fy = frame(ft).sheer - 0.7; feet.push(V(s * (halfAt(ft, fy) + 0.45), fy, tz(ft))); }
      // channel (chain wale) with deadeyes and chainplates
      { const mt = M.t - 0.021, cy = frame(mt).sheer - 0.85; addM(body, new THREE.BoxGeometry(0.6, 0.12, SHIP_L * 0.075), wood, s * (halfAt(mt, cy) + 0.25), cy, tz(mt)); }
      for (const ft of feet) {
        const de = addM(body, cylG(0.13, 0.13, 0.08, 10), dark, ft.x, ft.y + 0.15, ft.z, false); de.rotation.x = Math.PI / 2;
        addM(body, new THREE.BoxGeometry(0.04, 1.3, 0.06), iron, ft.x - s * 0.05, ft.y - 0.6, ft.z, false);
      }
      const head = V(s * 0.9, y0 + H * 0.55, z);
      for (const ft of feet) L(ft, head);
      for (let r = 1; r < 14; r++) { const k = r / 14; const a = feet[0].clone().lerp(head, k), b = feet[3].clone().lerp(head, k); L(a, b); }
      L(V(s * 1.2, y0 + H * 0.55, z), V(s * 0.25, y0 + H * 0.92, z));
      L(V(s * 1.2, y0 + H * 0.55, z - 0.6), V(s * 0.25, y0 + H * 0.92, z));
      const bt = M.t - 0.12; L(V(0, y0 + H * 0.97, z), V(s * halfAt(bt, frame(bt).sheer), frame(bt).sheer, tz(bt)));
    }
    if (M.mizzen) { // spanker
      const piv = new THREE.Group(); piv.position.set(0, y0, z - 0.3); body.add(piv);
      const boom = addM(piv, cylG(0.09, 0.12, 10, 8), spar, 0, 2.6, -5); boom.rotation.x = Math.PI / 2;
      const gaff = addM(piv, cylG(0.08, 0.1, 7.6, 8), spar, 0, H * 0.5 + 1.6, -3.6); gaff.rotation.x = Math.PI / 2 - 0.45;
      const tri = triSail(V(0, H * 0.48, -0.3), V(0, 2.8, -9.6), V(0, H * 0.5 + 3.2, -7.0), sailMat);
      const tri2 = triSail(V(0, H * 0.48, -0.3), V(0, 2.8, -0.3), V(0, 2.8, -9.6), sailMat);
      piv.add(tri.mesh, tri2.mesh);
      sails.push(Object.assign(tri, { kind: 'fore-aft', lvl: 3, piv, f: 1 }), Object.assign(tri2, { kind: 'fore-aft', lvl: 3, piv, f: 1 }));
    }
  }
  // bowsprit, jibs, stays
  const fb = frame(1), bowBase = V(0, fb.sheer - 0.2, tz(0.97)), dirB = V(0, Math.sin(0.32), Math.cos(0.32));
  const sprit = addM(body, cylG(0.12, 0.3, 13, 10), spar, 0, 0, 0);
  sprit.position.copy(bowBase).addScaledVector(dirB, 5.5); sprit.rotation.x = Math.PI / 2 - 0.32;
  const tip = bowBase.clone().addScaledVector(dirB, 12);
  const fore = tops[0];
  for (const [hy, ty, lvl] of [[0.62, 1, 2], [0.86, 0.72, 3]]) {
    const head = V(0, fore.y0 + fore.H * hy, fore.z + 0.2), tack = bowBase.clone().addScaledVector(dirB, 12 * ty), clew = V(0, fb.sheer + 1.4, tz(0.84));
    const tri = triSail(head, tack, clew, sailMat);
    body.add(tri.mesh); sails.push(Object.assign(tri, { kind: 'jib', lvl, piv: null, f: 1, head, tack }));
    L(head, tack);
  }
  L(tops[0].top, tip); L(tops[1].top, tops[0].low); L(tops[1].low, V(0, deckY(0.71) + 1, tops[0].z)); if (tops[2]) { L(tops[2].top, tops[1].low); L(tops[2].low, V(0, deckY(0.45) + 1.5, tops[1].z)); }
  // jib boom beyond the bowsprit, dolphin striker and martingale stays
  {
    const jb = addM(body, cylG(0.07, 0.12, 7, 8), spar, 0, 0, 0); jb.position.copy(tip).addScaledVector(dirB, 2.6).add(V(0, 0.15, 0)); jb.rotation.x = Math.PI / 2 - 0.32;
    const jtip = tip.clone().addScaledVector(dirB, 6.0).add(V(0, 0.15, 0));
    const cap = bowBase.clone().addScaledVector(dirB, 10.5), ds = cap.clone().add(V(0, -2.2, 0));
    addM(body, cylG(0.06, 0.06, 2.2, 6), spar, ds.x, ds.y + 1.1, ds.z, false);
    L(jtip, ds); L(tip, ds); L(ds, V(0, fb.sheer - 2.5, tz(0.99))); L(jtip, tops[0].top.clone().add(V(0, -1.5, 0)));
  }
  L(tip, V(0, -0.5, tz(1)));
  const rig = new THREE.LineSegments(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(lines, 3)), new THREE.LineBasicMaterial({ color: 0x1e1812 }));
  body.add(rig);
  // standing rigging as real tarred rope (thick lines read better than 1px lines at distance)
  {
    const N = lines.length / 6, rope = new THREE.CylinderGeometry(0.035, 0.035, 1, 4, 1, true).translate(0, 0.5, 0).rotateX(Math.PI / 2);
    const im = new THREE.InstancedMesh(rope, std({ color: 0x241b13, roughness: 0.9 }), N), m4 = new THREE.Matrix4(), A = V(0, 0, 0), B = V(0, 0, 0), q = new THREE.Quaternion(), sc = V(1, 1, 1), zAx = V(0, 0, 1);
    for (let i = 0; i < N; i++) {
      A.fromArray(lines, i * 6); B.fromArray(lines, i * 6 + 3);
      const d = B.clone().sub(A), len = d.length(); q.setFromUnitVectors(zAx, d.normalize()); sc.set(1, 1, len);
      im.setMatrixAt(i, m4.compose(A, q, sc));
    }
    im.castShadow = false; body.add(im);
  }
  // flags
  const flagGeo = new THREE.PlaneGeometry(4.2, 2.8, 14, 6).translate(2.1, 0, 0).rotateY(-Math.PI / 2);
  const flagBase = Float32Array.from(flagGeo.attributes.position.array);
  const flagPiv = new THREE.Group(); flagPiv.position.copy(tops[1].top).add(V(0, 0.3, 0)); body.add(flagPiv);
  const flag = addM(flagPiv, flagGeo, std({ map: TX.flagTexture(pirate), side: THREE.DoubleSide }), 0, -1.4, 0);
  // obstacles on the weather deck (ship-local boxes [x0,x1,z0,z1]) shared by crew placement and walking
  const deckBlocks = [];
  const DB = (x, z, w, l) => deckBlocks.push([x - w / 2, x + w / 2, z - l / 2, z + l / 2]);
  for (const M of MASTS) DB(0, tz(M.t), 0.8, 0.8);
  DB(0, tz(0.6), 2.4, 5.8); if (!pirate) DB(0, tz(0.875), 1.0, 0.4); DB(0, tz(0.8), 1.9, 1.7); DB(0, tz(0.54), 1.2, 1.2); DB(0, tz(0.12), 1.4, 0.4); DB(0, tz(0.155), 0.6, 0.6);
  if (pirate) DB(0, tz(0.32), 2.5, 2.1); else { DB(0, (tz(HATCH.t0) + tz(HATCH.t1)) / 2, HATCH.hw * 2 + 0.4, tz(HATCH.t1) - tz(HATCH.t0) + 0.3); deckBlocks.companion = deckBlocks[deckBlocks.length - 1]; }
  for (let k = 0; k < 4; k++) DB((k % 2 ? 1 : -1) * 2.4, tz(0.76 + (k > 1 ? 0.03 : 0)), 0.8, 0.8);
  for (const side of ['port', 'stbd']) for (const c of cannons[side]) DB(c.position.x, c.position.z, 1.6, 1.0);
  for (const mt of [0.71, 0.45, 0.2]) for (const s of [-1, 1]) DB(s * (halfAt(mt, deckY(mt)) - 0.45), tz(mt), 0.5, 2.3); // pin rails & coils
  const freeAt = (x, z, r = 0.35) => !deckBlocks.some(([x0, x1, z0, z1]) => x > x0 - r && x < x1 + r && z > z0 - r && z < z1 + r);
  // crew: walkers pace clear lanes either side of the hatches, the rest stand at free spots (hauling at the rails or idling)
  const crew = [], spots = [];
  for (let k = 0; k < 18; k++) {
    const c = buildPerson({ pirate });
    c.mode = k % 5 === 0 ? 'walk' : Math.random() < 0.55 ? 'haul' : 'idle';
    if (c.mode === 'walk') {
      const lane = (k % 2 ? 1 : -1) * 1.85; let z = tz(0.3 + Math.random() * 0.4); for (let i = 0; i < 40 && !freeAt(lane, z); i++) z = tz(0.25 + Math.random() * 0.55);
      let z0 = z, z1 = z; while (z0 > tz(0.22) && freeAt(lane, z0 - 0.2)) z0 -= 0.2; while (z1 < tz(0.86) && freeAt(lane, z1 + 0.2)) z1 += 0.2;
      if (z1 - z0 < 2.5) c.mode = 'idle'; else { c.x = lane; c.z0 = z0 + 0.3; c.z1 = z1 - 0.3; c.g.position.set(lane, deckY(tOfZ(z)), z); c.heading = 0; }
    }
    if (c.mode !== 'walk') {
      let x = 0, z = 0;
      for (let i = 0; i < 80; i++) {
        const t = 0.2 + Math.random() * 0.65, hw = halfAt(t, deckY(t)) - 0.7; z = tz(t);
        x = c.mode === 'haul' ? (Math.random() < 0.5 ? -1 : 1) * (hw - Math.random() * 0.3) : (Math.random() - 0.5) * 2 * hw;
        if (freeAt(x, z) && spots.every(([a, b]) => Math.hypot(a - x, b - z) > 0.9) && Math.abs(x) > 1.2) break;
      }
      spots.push([x, z]); c.x = x; c.g.position.set(x, deckY(tOfZ(z)), z);
      c.g.rotation.y = c.mode === 'haul' ? (x > 0 ? Math.PI / 2 : -Math.PI / 2) + (Math.random() - 0.5) * 0.6 : Math.random() * TAU;
    }
    c.g.visible = false; body.add(c.g); crew.push(c);
  }
  // the captain (player) at the wheel, or the pirate captain on the quarterdeck
  const captain = buildPerson({ captain: !pirate, pirate });
  captain.g.position.set(0, deckY(0.1), tz(0.12) - 0.62); body.add(captain.g);
  if (!pirate) for (let k = 0; k < 2; k++) { captain.arms[k].rotation.set(-1.05, 0, (k ? 1 : -1) * 0.12); captain.elbows[k].rotation.x = -0.55; }
  captain.legs[0].rotation.x = 0.08; captain.legs[1].rotation.x = -0.12;
  const shipObj = { deckMat, g, body, sails, rudder, wheel, cannons, crew, captain, deckBlocks, flag, flagGeo, flagBase, flagPiv, lantern, pirate, hullMat };
  if (!pirate) shipObj.interior = buildInterior(body, { wood, dark, iron, brass, spar });
  // everything that moves, bends or toggles keeps its own mesh; the rest of the ship merges per material
  for (const sl of sails) (sl.piv || sl.mesh).userData.dyn = true;
  for (const o of [rudder, wheel, flagPiv, flag, captain.g, ...crew.map(c => c.g), ...cannons.port, ...cannons.stbd]) if (o) o.userData.dyn = true;
  if (!globalThis.__noMerge) mergeStatic(body);
  return shipObj;
}

export function setCrew(S, n) { S.crew.forEach((c, i) => { c.g.visible = i < n; }); }
export function setGuns(S, n) { for (const k of ['port', 'stbd']) S.cannons[k].forEach((c, i) => { c.visible = i < n; }); }

// sail level 0..3 ; app = { beta (0 = wind from bow), side (+1 wind from starboard), va (m/s) }
export function animateShip(S, dt, t, level, app, rudder, detail, flagAngle) {
  const pressure = clamp(app.va * app.va / 140, 0.12, 1.2);
  const luff = 1 - smooth(0.62, 1.15, app.beta);
  const aback = app.beta < 0.55;
  const brace = app.side * clamp((Math.PI - app.beta) * 0.55, 0, 0.78);
  const boom = -app.side * clamp(app.beta * 0.42, 0.12, 1.25);
  for (const s of S.sails) {
    const want = s.lvl <= level ? 1 : 0.06;
    s.f = lerp(s.f, want, clamp(dt * 1.3, 0, 1));
    if (s.kind === 'square') {
      s.piv.rotation.y = lerp(s.piv.rotation.y, brace, clamp(dt * 0.8, 0, 1));
      s.mesh.scale.y = s.f; s.mesh.visible = s.f > 0.03;
    } else if (s.kind === 'fore-aft') {
      s.piv.rotation.y = lerp(s.piv.rotation.y, boom, clamp(dt * 0.7, 0, 1));
      s.mesh.visible = s.f > 0.3; s.mesh.scale.setScalar(Math.max(s.f, 0.02));
    } else { s.mesh.visible = s.f > 0.3; }
    if (!detail || !s.mesh.visible) continue;
    const p = s.geo.attributes.position, a = p.array, b = s.base;
    const belly = (aback ? -0.5 : 1) * pressure * s.f * (1 + (S.gust || 0) * 0.035);   // sails breathe with the gusts
    const fl = luff * (0.4 + pressure * 0.4) + (S.rough || 0) * 0.12 * Math.max(0, Math.sin(t * 0.9 + s.lvl));    // and shiver in rough weather
    if (s.kind === 'square') {
      const hw = s.w / 2 * 1.14, h = s.h;
      for (let i = 0; i < p.count; i++) {
        const x = b[i * 3], y = b[i * 3 + 1], xx = x / hw, yy = -y / h;
        const shape = Math.pow(Math.max(0, 1 - xx * xx), 0.7) * (0.3 + 0.7 * Math.sin(Math.PI * Math.min(yy, 1) * 0.88));
        a[i * 3 + 2] = belly * shape * h * 0.16 + fl * Math.sin(t * 14 + xx * 3 + yy * 6) * 0.22 * yy + Math.sin(t * 2.3 + xx * 2) * 0.04 * yy;
      }
    } else {
      const sideSign = app.side;
      for (let i = 0; i < p.count; i++) {
        const ba = s.bary[i * 3], bb = s.bary[i * 3 + 1], bc = s.bary[i * 3 + 2];
        const bul = 27 * ba * bb * bc * 0.9 + (s.kind === 'jib' ? ba * bb * 2.2 : bb * bc * 2.0);
        a[i * 3] = b[i * 3] + sideSign * (bul * belly * 1.6 + fl * Math.sin(t * 13 + ba * 8) * 0.25 * bul);
      }
    }
    p.needsUpdate = true; s.geo.computeVertexNormals();
  }
  S.rudder.rotation.y = lerp(S.rudder.rotation.y, -rudder * 0.6, clamp(dt * 3, 0, 1));
  S.wheel.rotation.z = lerp(S.wheel.rotation.z, rudder * 4, clamp(dt * 3, 0, 1));
  // flag
  S.flagPiv.rotation.y = flagAngle;
  if (detail) {
    const p = S.flagGeo.attributes.position, a = p.array, b = S.flagBase, sp = 6 + app.va * 0.6;
    for (let i = 0; i < p.count; i++) { const along = b[i * 3 + 2], y = b[i * 3 + 1]; const k = along / 4.2; a[i * 3] = Math.sin(along * 1.7 - t * sp) * 0.38 * k + Math.sin(y * 2 + t * sp * 0.7) * 0.08 * k; a[i * 3 + 1] = y - k * k * (1 - clamp(app.va / 10, 0, 1)) * 1.2; }
    p.needsUpdate = true; S.flagGeo.computeVertexNormals();
  }
  // crew
  for (const c of S.crew) {
    if (!c.g.visible || !detail) continue;
    animatePerson(c, dt, t, c.mode);
  }
  if (S.captain && S.pirate && detail) animatePerson(S.captain, dt, t, 'idle');
  if (S.captain && !S.pirate) { S.captain.arms[0].rotation.y = rudder * 0.25; S.captain.arms[1].rotation.y = rudder * 0.25; S.captain.g.rotation.z = Math.sin(t * 0.7) * 0.02; }
  S.lantern.material.color.setScalar(2 + Math.sin(t * 9) * 0.25 + Math.sin(t * 23) * 0.15).multiply({ r: 1.5, g: 1.1, b: 0.5 });
}

/* ---------------- below deck (player ship only) ---------------- */
function buildInterior(body, M) {
  const V = (x, y, z) => new THREE.Vector3(x, y, z);
  const { t0: T0, t1: T1, cabin: TC } = LOWER;
  const plank = setMat(TX.deckSet(), { color: 0x9a8670, side: THREE.DoubleSide, envMapIntensity: 0.05 });
  const floorMat = setMat(TX.deckSet(), { color: 0x8a7a66, envMapIntensity: 0.05, side: THREE.DoubleSide });
  const blocks = { deck: [], below: [] }; // walking obstacles in ship-local coords
  const block = (lvl, x, z, w, l) => blocks[lvl].push([x - w / 2, x + w / 2, z - l / 2, z + l / 2]);
  const lights = [];
  // floor and side linings follow the hull, inset a little
  const N = 48, fp = [], fuv = [], fi = [], lp = [], luv = [], li = [], ROWS = 5;
  for (let i = 0; i <= N; i++) {
    const t = T0 + (T1 - T0) * i / N, z = tz(t), yf = floorY(t), yd = deckY(t);
    const hf = hullHalf(t, yf) - 0.12;
    fp.push(-hf, yf, z, hf, yf, z); fuv.push(t * SHIP_L / 8, 0, t * SHIP_L / 8, hf / 2.2);
    for (const s of [-1, 1]) for (let r = 0; r <= ROWS; r++) { const y = yf + (yd - yf) * r / ROWS; lp.push(s * (hullHalf(t, y) - 0.12), y, z); luv.push(t * SHIP_L / 8, (y - yf) / 2.4); }
  }
  for (let i = 0; i < N; i++) {
    const a = i * 2; fi.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    for (let s = 0; s < 2; s++) for (let r = 0; r < ROWS; r++) { const k = (n, rr) => n * 2 * (ROWS + 1) + s * (ROWS + 1) + rr; li.push(k(i, r), k(i + 1, r), k(i, r + 1), k(i + 1, r), k(i + 1, r + 1), k(i, r + 1)); }
  }
  const mk = (p, u, ix) => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(u, 2)); g.setIndex(ix); g.computeVertexNormals(); return g; };
  addM(body, mk(fp, fuv, fi), floorMat, 0, 0, 0, true);
  addM(body, mk(lp, luv, li), plank, 0, 0, 0, true);
  // end bulkheads (stern wall has the great-cabin windows)
  const wall = (t, holes) => {
    const yf = floorY(t), yd = deckY(t), sh = new THREE.Shape(), n = 10;
    for (let k = 0; k <= n; k++) { const y = yf + (yd - yf) * k / n; sh[k ? 'lineTo' : 'moveTo'](hullHalf(t, y) - 0.1, y - yf); }
    for (let k = n; k >= 0; k--) { const y = yf + (yd - yf) * k / n; sh.lineTo(-(hullHalf(t, y) - 0.1), y - yf); }
    for (const h of holes || []) sh.holes.push(h);
    const m = addM(body, new THREE.ShapeGeometry(sh), plank, 0, yf, tz(t), false); return m;
  };
  wall(T1);
  const sternWin = [], yW = frame(0).sheer * 0.72 - floorY(T0);
  for (let k = -2; k <= 2; k++) { const p = new THREE.Path(); p.moveTo(k * 1.15 - 0.33, yW - 0.32); p.lineTo(k * 1.15 + 0.33, yW - 0.32); p.lineTo(k * 1.15 + 0.33, yW + 0.32); p.lineTo(k * 1.15 - 0.33, yW + 0.32); p.lineTo(k * 1.15 - 0.33, yW - 0.32); sternWin.push(p); }
  wall(T0, sternWin);
  const glass = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.4, 1.6, 1.8) });
  for (let k = -2; k <= 2; k++) {
    addM(body, new THREE.PlaneGeometry(0.66, 0.64), glass, k * 1.15, floorY(T0) + yW, tz(T0) - 0.05, false);
    addM(body, new THREE.BoxGeometry(0.05, 0.64, 0.06), M.dark, k * 1.15, floorY(T0) + yW, tz(T0) + 0.01, false);
    addM(body, new THREE.BoxGeometry(0.66, 0.05, 0.06), M.dark, k * 1.15, floorY(T0) + yW, tz(T0) + 0.01, false);
  }
  // deck beams with hanging knees
  for (let t = T0 + 0.03; t < T1; t += 0.04) {
    if (t > HATCH.t0 - 0.01 && t < HATCH.t1 + 0.01) continue;
    const y = deckY(t) - 0.13, w = 2 * (halfAt(t, y) - 0.1);
    addM(body, new THREE.BoxGeometry(w, 0.22, 0.26), M.dark, 0, y, tz(t), false);
    for (const s of [-1, 1]) { const kn = addM(body, new THREE.BoxGeometry(0.14, 0.7, 0.18), M.dark, s * (w / 2 - 0.25), y - 0.35, tz(t), false); kn.rotation.z = s * 0.5; }
  }
  // mast trunks, pillars and the capstan drum come down through the deck
  for (const mt of [0.71, 0.45, 0.2]) { addM(body, cylG(0.38, 0.4, LOWER.h, 14), M.spar, 0, floorY(mt) + LOWER.h / 2, tz(mt), false); block('below', 0, tz(mt), 0.9, 0.9); }
  addM(body, cylG(0.4, 0.5, LOWER.h, 12), M.wood, 0, floorY(0.54) + LOWER.h / 2, tz(0.54), false); block('below', 0, tz(0.54), 1.0, 1.0);
  // companionway: stair from the open hatch down to the lower deck
  {
    const za = tz(HATCH.t0), zb = tz(HATCH.t1), yA = floorY(HATCH.t0), yB = deckY(HATCH.t1), n = 10;
    for (let k = 1; k < n; k++) { const f = k / n; addM(body, new THREE.BoxGeometry(HATCH.hw * 1.8, 0.06, 0.3), M.wood, 0, yA + (yB - yA) * f - 0.03, za + (zb - za) * f, false); }
    const len = Math.hypot(zb - za, yB - yA), ang = Math.atan2(yB - yA, zb - za);
    for (const s of [-1, 1]) {
      const sg = addM(body, new THREE.BoxGeometry(0.08, 0.3, len), M.dark, s * HATCH.hw * 0.95, (yA + yB) / 2, (za + zb) / 2, false); sg.rotation.x = -ang;
      const hr = addM(body, cylG(0.035, 0.035, len, 6), M.brass, s * HATCH.hw * 0.85, (yA + yB) / 2 + 0.9, (za + zb) / 2, false); hr.rotation.x = Math.PI / 2 - ang;
    }
    // coaming around three sides on deck, open forward
    const yd = deckY(HATCH.t0) + 0.22;
    addM(body, new THREE.BoxGeometry(HATCH.hw * 2 + 0.3, 0.45, 0.15), M.dark, 0, yd, za - 0.07);
    for (const s of [-1, 1]) {
      addM(body, new THREE.BoxGeometry(0.15, 0.45, zb - za), M.dark, s * (HATCH.hw + 0.07), yd, (za + zb) / 2);
      for (const z of [za, zb]) addM(body, cylG(0.04, 0.04, 0.9, 6), M.brass, s * (HATCH.hw + 0.07), yd + 0.65, z, false);
      const rail = addM(body, cylG(0.03, 0.03, zb - za, 6), M.brass, s * (HATCH.hw + 0.07), yd + 1.08, (za + zb) / 2, false); rail.rotation.x = Math.PI / 2;
    }
    block('deck', 0, za - 0.1, HATCH.hw * 2 + 0.4, 0.3);
    for (const s of [-1, 1]) block('deck', s * (HATCH.hw + 0.1), (za + zb) / 2, 0.25, zb - za + 0.2);
    block('below', 0, (za + zb) / 2 + (zb - za) * 0.25, HATCH.hw * 2 + 0.1, (zb - za) / 2 + 0.05); // can't walk under the upper steps
  }
  // captain's cabin partition with a doorway
  {
    const t = TC, z = tz(t), yf = floorY(t), w = halfAt(t, yf + 1) * 2;
    for (const s of [-1, 1]) addM(body, new THREE.BoxGeometry(w / 2 - 0.6, LOWER.h, 0.1), plank, s * (w / 4 + 0.3), yf + LOWER.h / 2, z, false);
    addM(body, new THREE.BoxGeometry(1.2, LOWER.h - 1.95, 0.1), plank, 0, yf + 1.95 + (LOWER.h - 1.95) / 2, z, false);
    for (const s of [-1, 1]) block('below', s * (w / 4 + 0.3), z, w / 2 - 0.6, 0.2);
    const door = addM(body, new THREE.BoxGeometry(0.06, 1.9, 1.0), M.dark, -0.6, yf + 0.95, z - 0.5, false); // door swung open
    addM(body, new THREE.SphereGeometry(0.04, 6, 4), M.brass, -0.55, yf + 1.0, z - 0.9, false);
  }
  // great cabin: table with chart, chairs, bunk, chest, decanter
  {
    const t = 0.085, z = tz(t), yf = floorY(t);
    addM(body, new THREE.BoxGeometry(2.0, 0.08, 1.1), M.wood, 0, yf + 0.78, z, false);
    for (const [x, zz] of [[-0.9, -0.45], [0.9, -0.45], [-0.9, 0.45], [0.9, 0.45]]) addM(body, cylG(0.05, 0.04, 0.78, 6), M.dark, x, yf + 0.39, z + zz, false);
    const chart = addM(body, new THREE.PlaneGeometry(1.0, 0.7), new THREE.MeshStandardMaterial({ map: chartTexture(), roughness: 0.9 }), 0.1, yf + 0.825, z, false); chart.rotation.x = -Math.PI / 2; chart.rotation.z = 0.15;
    addM(body, cylG(0.05, 0.07, 0.25, 8), new THREE.MeshStandardMaterial({ color: 0x3a1018, roughness: 0.1, metalness: 0.2, transparent: true, opacity: 0.8 }), -0.7, yf + 0.95, z + 0.2, false);
    addM(body, cylG(0.12, 0.12, 0.04, 12), M.brass, 0.7, yf + 0.84, z - 0.3, false); // compass
    for (const [x, zz, r] of [[0, 0.85, Math.PI], [0, -0.85, 0], [-1.3, 0, Math.PI / 2]]) {
      const ch = new THREE.Group(); ch.position.set(x, yf, z + zz); ch.rotation.y = r; body.add(ch);
      addM(ch, new THREE.BoxGeometry(0.5, 0.06, 0.5), M.wood, 0, 0.46, 0, false); addM(ch, new THREE.BoxGeometry(0.5, 0.6, 0.06), M.wood, 0, 0.8, 0.24, false);
      for (const [lx, lz] of [[-0.2, -0.2], [0.2, -0.2], [-0.2, 0.2], [0.2, 0.2]]) addM(ch, cylG(0.03, 0.03, 0.46, 5), M.dark, lx, 0.23, lz, false);
    }
    block('below', 0, z, 2.3, 2.3);
    const hb = halfAt(0.11, yf + 0.5);
    addM(body, new THREE.BoxGeometry(0.9, 0.5, 2.0), M.wood, hb - 0.6, yf + 0.3, tz(0.12), false);        // bunk
    addM(body, new THREE.BoxGeometry(0.8, 0.12, 1.9), new THREE.MeshStandardMaterial({ color: 0x7a2a22, roughness: 1 }), hb - 0.6, yf + 0.6, tz(0.12), false);
    block('below', hb - 0.6, tz(0.12), 1.0, 2.1);
    const chest = new THREE.Group(); chest.position.set(-hb + 0.6, yf, tz(0.13)); body.add(chest);
    addM(chest, new THREE.BoxGeometry(0.6, 0.45, 1.0), M.wood, 0, 0.23, 0, false); addM(chest, new THREE.CylinderGeometry(0.3, 0.3, 1.0, 10, 1, false, 0, Math.PI).rotateZ(Math.PI / 2).rotateX(Math.PI / 2), M.wood, 0, 0.45, 0, false);
    for (const zz of [-0.35, 0.35]) addM(chest, new THREE.BoxGeometry(0.62, 0.5, 0.05), M.iron, 0, 0.3, zz, false);
    block('below', -hb + 0.6, tz(0.13), 0.8, 1.2);
  }
  // crew quarters: mess tables with benches, sea chests, hammocks slung from the beams
  for (const t of [0.38, 0.5, 0.62]) for (const s of [-1, 1]) {
    const z = tz(t), yf = floorY(t), x = s * (halfAt(t, yf + 0.8) - 1.0);
    addM(body, new THREE.BoxGeometry(0.8, 0.07, 1.8), M.wood, x, yf + 0.72, z, false);
    addM(body, new THREE.BoxGeometry(0.12, 0.7, 1.4), M.dark, x, yf + 0.36, z, false);
    addM(body, new THREE.BoxGeometry(0.3, 0.05, 1.8), M.wood, x - s * 0.65, yf + 0.44, z, false);
    addM(body, new THREE.BoxGeometry(0.1, 0.42, 1.4), M.dark, x - s * 0.65, yf + 0.22, z, false);
    for (const k of [-0.5, 0.2]) addM(body, cylG(0.06, 0.05, 0.12, 8), new THREE.MeshStandardMaterial({ color: 0x8a8a8a, metalness: 0.6, roughness: 0.5 }), x + 0.1, yf + 0.82, z + k, false);
    block('below', x - s * 0.3, z, 1.5, 2.0);
  }
  const canvas = setMat(TX.sailSet(false), { color: 0xc9bc9a, side: THREE.DoubleSide });
  const ham = new THREE.SphereGeometry(1, 10, 6, 0, TAU, Math.PI * 0.55, Math.PI * 0.45); ham.scale(0.45, 0.35, 1.0);
  for (let t = 0.66; t < 0.84; t += 0.045) for (const s of [-1, 1]) {
    const z = tz(t), yd = deckY(t), x = s * (halfAt(t, yd - 0.6) - 0.9);
    const h = addM(body, ham, canvas, x, yd - 0.5, z, false); h.rotation.z = s * 0.08;
    for (const e of [-1, 1]) L2(body, V(x, yd - 0.35, z + e * 1.0), V(x, yd - 0.15, z + e * 1.3));
  }
  // stores forward: barrels, crates, powder kegs, shot
  const stave = setMat(TX.woodSet(0x6b4a2c), {}, [3, 1], Math.PI / 2);
  const brl = new THREE.LatheGeometry([[0.3, -0.45], [0.36, -0.2], [0.38, 0], [0.36, 0.2], [0.3, 0.45], [0, 0.45]].map(([r, y]) => new THREE.Vector2(r, y)), 12);
  const crate = setMat(TX.woodSet(0x7a5a3a), {}, [1, 1]);
  for (let k = 0; k < 10; k++) {
    const t = 0.8 + (k % 5) * 0.012, s = k < 5 ? -1 : 1, yf = floorY(t), x = s * (halfAt(t, yf + 0.5) - 0.55 - (k % 2) * 0.1);
    if (k % 3 === 2) addM(body, new THREE.BoxGeometry(0.7, 0.6, 0.7), crate, x, yf + 0.3, tz(t), false).rotation.y = k;
    else { addM(body, brl, stave, x, yf + 0.45, tz(t), false); for (const hy of [-0.3, 0.3]) addM(body, new THREE.TorusGeometry(0.36, 0.02, 4, 14), M.iron, x, yf + 0.45 + hy, tz(t), false).rotation.x = Math.PI / 2; }
  }
  for (const s of [-1, 1]) { const t = 0.81, yf = floorY(t); block('below', s * (halfAt(t, yf + 0.5) - 0.6), tz(0.825), 1.0, 2.2); }
  const shot = new THREE.SphereGeometry(0.11, 8, 6);
  for (let k = 0; k < 12; k++) addM(body, shot, M.iron, -0.9 + (k % 4) * 0.22 + (k >= 8 ? 0.11 : 0), floorY(0.75) + 0.11 + (k >= 8 ? 0.17 : 0), tz(0.75) + Math.floor((k % 8) / 4) * 0.22, false);
  // hanging lanterns with real light
  const glow = new THREE.MeshBasicMaterial({ color: new THREE.Color(3, 2, 0.9) });
  for (const t of [0.09, 0.4, 0.6, 0.78]) {
    const z = tz(t) + 0.6, y = deckY(t) - 0.6;
    addM(body, cylG(0.12, 0.14, 0.3, 8, true), M.iron, 0.6, y, z, false);
    addM(body, new THREE.SphereGeometry(0.08, 8, 6), glow, 0.6, y, z, false);
    L2(body, V(0.6, y + 0.15, z), V(0.6, y + 0.45, z));
    if (t !== 0.6) { const L = new THREE.PointLight(0xffb066, 0, 11, 1.6); L.position.set(0.6, y - 0.05, z); body.add(L); lights.push(L); }
  }
  furnishInterior(body, M, block, lights);
  return { blocks, lights, glass };
}
/* ---------------- below-deck furnishing (v1.14): structure, galley, stores, arms, great-cabin comforts ----------------
   Static pieces are merged per material, so all of this adds only a handful of draw calls. */
function furnishInterior(body, M, block, lights) {
  const { t0: T0, t1: T1, cabin: TC } = LOWER;
  const groups = new Map(), _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler();
  const put = (mat, geo, x, y, z, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) => {
    let g = geo.index ? geo.toNonIndexed() : geo.clone();
    for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k);
    if (!g.attributes.uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
    g.applyMatrix4(_m.compose(new THREE.Vector3(x, y, z), _q.setFromEuler(_e.set(rx, ry, rz)), new THREE.Vector3(sx, sy, sz)));
    if (!groups.has(mat)) groups.set(mat, []); groups.get(mat).push(g);
  };
  const BOX = (w, h, d) => new THREE.BoxGeometry(w, h, d);
  const brick = std({ color: 0x8a4632, roughness: 0.95 }), soot = std({ color: 0x1c1a18, roughness: 0.6, metalness: 0.5 });
  const pewter = std({ color: 0x9a9a94, roughness: 0.35, metalness: 0.7 }), rope = std({ color: 0x9a8058, roughness: 1 });
  const leather = std({ color: 0x3a2418, roughness: 0.7 }), cushion = std({ color: 0x7a2228, roughness: 1 }), linen = std({ color: 0xe6dcc6, roughness: 1 });
  const bread = std({ color: 0xb07a3a, roughness: 0.9 }), paper = std({ color: 0xe8dcbc, roughness: 0.9 });
  const books = [0x5a1a14, 0x1e3a2a, 0x2a2a4a, 0x6a4a22, 0x3a1a2a].map(c => std({ color: c, roughness: 0.8 }));

  // --- structure: frames (riders) against the lining, a thick clamp under the beams, a waterway along the floor, carlings fore and aft
  for (let t = T0 + 0.02; t < T1 - 0.005; t += 0.025) {
    const z = tz(t), yf = floorY(t), yd = deckY(t) - 0.24, n = 5;
    if (t < TC + 0.012) continue; // the great cabin is panelled instead
    for (const s of [-1, 1]) for (let k = 0; k < n; k++) {
      const ya = yf + (yd - yf) * k / n, yb = yf + (yd - yf) * (k + 1) / n, xa = hullHalf(t, ya) - 0.17, xb = hullHalf(t, yb) - 0.17;
      const len = Math.hypot(xb - xa, yb - ya), ang = Math.atan2(xb - xa, yb - ya);
      put(M.dark, BOX(0.1, len + 0.02, 0.16), s * (xa + xb) / 2, (ya + yb) / 2, z, 0, 0, -s * ang);
    }
  }
  const NS = 40;
  for (let i = 0; i < NS; i++) {
    const ta = T0 + (T1 - T0) * i / NS, tb = T0 + (T1 - T0) * (i + 1) / NS, za = tz(ta), zb = tz(tb), tm = (ta + tb) / 2, len = Math.hypot(zb - za, deckY(tb) - deckY(ta));
    const slope = Math.atan2(deckY(tb) - deckY(ta), zb - za);
    for (const s of [-1, 1]) {
      const yc = deckY(tm) - 0.36; put(M.dark, BOX(0.16, 0.22, len + 0.01), s * (hullHalf(tm, yc) - 0.2), yc, (za + zb) / 2, -slope);   // clamp
      const yw = floorY(tm) + 0.09; put(M.dark, BOX(0.18, 0.18, len + 0.01), s * (hullHalf(tm, yw) - 0.2), yw, (za + zb) / 2, -slope);  // waterway
      const ys = floorY(tm) + 1.15; put(M.wood, BOX(0.05, 0.07, len + 0.01), s * (hullHalf(tm, ys) - 0.15), ys, (za + zb) / 2, -slope);  // shelf for pegs
      if (tm > HATCH.t0 - 0.01 && tm < HATCH.t1 + 0.01) continue;
      put(M.dark, BOX(0.14, 0.12, len + 0.01), s * 1.25, deckY(tm) - 0.07, (za + zb) / 2, -slope);                                     // carling
    }
  }

  // --- galley stove amidships forward: brick hearth, iron firehearth with pots, chimney up through the deck, a warm glow
  {
    const t = 0.645, z = tz(t), yf = floorY(t), yd = deckY(t);
    put(brick, BOX(1.25, 0.16, 1.3), 0, yf + 0.08, z);
    put(soot, BOX(0.95, 0.78, 0.9), 0, yf + 0.55, z);
    put(soot, BOX(1.05, 0.05, 1.0), 0, yf + 0.96, z);
    for (const [x, zz, r, h] of [[-0.24, -0.2, 0.17, 0.26], [0.22, -0.18, 0.15, 0.22], [0.2, 0.22, 0.12, 0.16]]) { put(soot, cylG(r, r * 0.9, h, 12), x, yf + 0.98 + h / 2, z + zz); put(soot, cylG(r * 1.02, r * 1.02, 0.02, 12), x, yf + 0.99 + h, z + zz); }
    put(soot, cylG(0.04, 0.04, 0.14, 6), 0.2, yf + 1.2, z + 0.36, 0.9);                                 // kettle spout
    put(soot, cylG(0.13, 0.13, yd - yf - 1.0, 10), -0.25, (yf + 1.0 + yd) / 2, z + 0.3);               // chimney pipe
    put(M.brass, cylG(0.2, 0.2, 0.06, 12), -0.25, yd - 0.05, z + 0.3);                                   // deck collar
    put(M.iron, BOX(0.7, 0.03, 0.03), 0, yf + 0.9, z - 0.47);                                           // rail for cloths
    for (let k = 0; k < 4; k++) put(M.iron, BOX(0.02, 0.22, 0.01), -0.3 + k * 0.2, yf + 0.78, z - 0.475); // ladles and forks hang from it
    const fire = new THREE.MeshBasicMaterial({ color: new THREE.Color(3.2, 1.3, 0.35) });
    addM(body, new THREE.PlaneGeometry(0.5, 0.22), fire, 0, yf + 0.36, z - 0.452, false).rotation.y = Math.PI;
    for (let k = 0; k < 5; k++) put(M.iron, BOX(0.02, 0.24, 0.02), -0.2 + k * 0.1, yf + 0.36, z - 0.46);  // firebox grate
    block('below', 0, z, 1.3, 1.35);
    const L = new THREE.PointLight(0xff8a3a, 0, 7, 1.8); L.position.set(0, yf + 0.5, z - 0.8); body.add(L); L.userData.flicker = 1; lights.push(L);
    // water butt with a ladle, and a bread barrel beside the galley
    for (const [x, zz, c] of [[1.05, -0.1, 0], [-1.05, 0.1, 1]]) {
      put(M.wood, cylG(0.3, 0.27, 0.8, 12), x, yf + 0.4, z + zz); for (const hy of [0.15, 0.65]) put(M.iron, cylG(0.31, 0.31, 0.04, 12), x, yf + hy, z + zz);
      if (!c) { put(M.wood, cylG(0.3, 0.3, 0.03, 12), x, yf + 0.81, z + zz); put(M.wood, cylG(0.015, 0.015, 0.5, 5), x + 0.1, yf + 0.95, z + zz, 0, 0, 0.6); }
      else for (let k = 0; k < 3; k++) put(bread, new THREE.SphereGeometry(0.1, 8, 6), x - 0.08 + k * 0.08, yf + 0.78, z + zz + (k % 2) * 0.08, 0, 0, 0, 1, 0.6, 1.2);
      block('below', x, z + zz, 0.65, 0.65);
    }
  }

  // --- mess tables: pewter plates, tankards, a loaf and a candle on each; sea chests against the side between them
  for (const t of [0.38, 0.5, 0.62]) for (const s of [-1, 1]) {
    const z = tz(t), yf = floorY(t), x = s * (halfAt(t, yf + 0.8) - 1.0), ty = yf + 0.755;
    for (const k of [-0.6, -0.1, 0.4]) put(pewter, cylG(0.12, 0.1, 0.02, 14), x - s * 0.15, ty + 0.01, z + k);
    put(bread, new THREE.SphereGeometry(0.1, 8, 6), x + s * 0.15, ty + 0.04, z + 0.65, 0, 0.3, 0, 1.3, 0.6, 0.9);
    put(linen, cylG(0.02, 0.02, 0.12, 6), x + s * 0.2, ty + 0.06, z - 0.75); put(M.brass, cylG(0.05, 0.04, 0.02, 8), x + s * 0.2, ty + 0.01, z - 0.75);
  }
  for (const t of [0.44, 0.56]) for (const s of [-1, 1]) {
    const z = tz(t), yf = floorY(t), x = s * (hullHalf(t, yf + 0.3) - 0.5);
    put(M.wood, BOX(0.5, 0.42, 0.85), x, yf + 0.21, z, 0, s * 0.05); put(M.wood, cylG(0.25, 0.25, 0.85, 10, 1, false, 0, Math.PI).rotateZ(Math.PI / 2).rotateX(Math.PI / 2), x, yf + 0.42, z, 0, s * 0.05, 0, 1, 0.3, 1);
    put(M.iron, BOX(0.52, 0.06, 0.02), x, yf + 0.3, z - 0.3, 0, s * 0.05); put(M.iron, BOX(0.52, 0.06, 0.02), x, yf + 0.3, z + 0.3, 0, s * 0.05);
    put(rope, new THREE.TorusGeometry(0.035, 0.012, 4, 8), x - s * 0.26, yf + 0.3, z, 0, Math.PI / 2);   // becket handle
    block('below', x, z, 0.6, 0.95);
  }

  // --- arms: muskets racked round the mainmast, cutlasses round the mizzen
  for (const [mt, kind] of [[0.45, 'musket'], [0.2, 'cutlass']]) {
    const z = tz(mt), yf = floorY(mt);
    put(M.wood, cylG(0.5, 0.5, 0.06, 16), 0, yf + 0.04, z); put(M.wood, new THREE.TorusGeometry(0.46, 0.03, 4, 18), 0, yf + 1.25, z, Math.PI / 2);
    for (let k = 0; k < 10; k++) {
      const a = k / 10 * TAU + 0.2, x = Math.sin(a) * 0.47, zz = Math.cos(a) * 0.47;
      if (kind === 'musket') { put(M.wood, BOX(0.05, 0.9, 0.08), x * 1.02, yf + 0.5, z + zz * 1.02, 0, a, 0); put(M.iron, cylG(0.012, 0.012, 0.75, 5), x * 0.98, yf + 1.3, z + zz * 0.98); }
      else { put(pewter, BOX(0.03, 0.62, 0.006), x, yf + 0.95, z + zz, 0, a + Math.PI / 2, 0.06); put(M.iron, new THREE.TorusGeometry(0.045, 0.008, 4, 8, Math.PI), x * 1.05, yf + 1.3, z + zz * 1.05, 0, a + Math.PI / 2, 0); put(leather, cylG(0.014, 0.014, 0.1, 5), x * 1.03, yf + 1.33, z + zz * 1.03); }
    }
  }
  // fire buckets hang from the beam forward of the hatch; rope coils on pegs along the side and on the floor by the stores
  { const t = 0.415, z = tz(t), y = deckY(t) - 0.6; for (let k = 0; k < 4; k++) { const x = -1.6 + k * 0.32; put(leather, cylG(0.12, 0.1, 0.26, 10), x, y, z); put(rope, new THREE.TorusGeometry(0.11, 0.008, 3, 10, Math.PI), x, y + 0.13, z); put(rope, cylG(0.006, 0.006, 0.22, 3), x, y + 0.34, z); } }
  for (const t of [0.33, 0.41, 0.53, 0.66]) for (const s of [-1, 1]) {
    const z = tz(t), ys = floorY(t) + 1.12, x = s * (hullHalf(t, ys) - 0.3);
    put(M.wood, cylG(0.02, 0.02, 0.18, 5), x + s * 0.06, ys + 0.03, z, 0, 0, s * 1.2);
    for (let k = 0; k < 4; k++) put(rope, new THREE.TorusGeometry(0.2 - k * 0.012, 0.022, 4, 16), x - s * k * 0.01, ys - 0.17, z, 0, Math.PI / 2 + s * 0.2, 0, 1, 1.4, 1);
  }
  for (const [t, x] of [[0.735, 0.9], [0.77, -1.3]]) { const yf = floorY(t), z = tz(t); for (let k = 0; k < 4; k++) put(rope, new THREE.TorusGeometry(0.32 - k * 0.07, 0.035, 4, 18), x, yf + 0.035 + k * 0.06, z, Math.PI / 2); block('below', x, z, 0.7, 0.7); }
  // water casks lying on chocks
  { const t = 0.77, yf = floorY(t), x = halfAt(t, yf + 0.5) - 0.75;
    for (const dz of [-0.55, 0.55]) { const z = tz(t) + dz; put(M.wood, new THREE.LatheGeometry([[0.36, -0.55], [0.44, -0.25], [0.46, 0], [0.44, 0.25], [0.36, 0.55], [0, 0.55]].map(([r, y]) => new THREE.Vector2(r, y)), 14), x, yf + 0.52, z, 0, 0, Math.PI / 2);
      for (const hx of [-0.42, 0.42]) put(M.iron, new THREE.TorusGeometry(0.405, 0.02, 4, 16), x + hx, yf + 0.52, z, 0, Math.PI / 2); for (const cz of [-0.3, 0.3]) put(M.dark, BOX(1.0, 0.14, 0.14), x, yf + 0.07, z + cz); }
    block('below', x, tz(t), 1.3, 2.2); }

  // --- great cabin: wainscot panelling, chequered floorcloth, window seat, bookcase, candlesticks, painting, quill and ink
  {
    const ta = T0 + 0.004, tb = TC - 0.004;
    for (const s of [-1, 1]) for (let t = ta + 0.006; t < tb - 0.012; t += 0.02) {
      const z = tz(t + 0.01), y0 = floorY(t) + 0.15, y1 = floorY(t) + 0.95, x = s * (hullHalf(t + 0.01, (y0 + y1) / 2) - 0.14);
      put(M.wood, BOX(0.03, y1 - y0, 0.5), x, (y0 + y1) / 2, z);
      put(M.dark, BOX(0.04, 0.05, 0.6), x - s * 0.005, y1 + 0.02, z); put(M.dark, BOX(0.04, 0.12, 0.6), x - s * 0.005, y0 - 0.06, z);
    }
    const zc = tz(TC) - 0.06, w = halfAt(TC, floorY(TC) + 1) * 2;
    for (const s of [-1, 1]) for (let k = 0; k < 2; k++) { const x = s * (0.85 + k * 0.6 + 0.3); if (Math.abs(x) > w / 2 - 0.25) continue; put(M.wood, BOX(0.48, 0.8, 0.03), x, floorY(TC) + 0.55, zc); put(M.dark, BOX(0.58, 0.05, 0.04), x, floorY(TC) + 0.97, zc); }
    // floorcloth
    const cv = document.createElement('canvas'); cv.width = cv.height = 256; const g2 = cv.getContext('2d');
    for (let i = 0; i < 12; i++) for (let j = 0; j < 12; j++) { g2.fillStyle = (i + j) % 2 ? '#34302a' : '#c8bc9e'; g2.fillRect(i * 21.33, j * 21.33, 21.4, 21.4); }
    g2.strokeStyle = '#7a2a22'; g2.lineWidth = 10; g2.strokeRect(5, 5, 246, 246);
    const ctex = new THREE.CanvasTexture(cv); ctex.colorSpace = THREE.SRGBColorSpace;
    const fc = addM(body, new THREE.PlaneGeometry(3.0, 2.6), std({ map: ctex, roughness: 0.55 }), 0, floorY(0.085) + 0.012, tz(0.085), false); fc.rotation.x = -Math.PI / 2;
    // window seat under the stern windows
    const zs = tz(T0) + 0.38, yf = floorY(T0 + 0.01), sw = (hullHalf(T0 + 0.01, yf + 0.45) - 0.2) * 2;
    put(M.wood, BOX(sw, 0.42, 0.55), 0, yf + 0.21, zs); put(M.dark, BOX(sw, 0.05, 0.6), 0, yf + 0.44, zs);
    for (let k = -2; k <= 2; k++) { put(cushion, BOX(0.98, 0.1, 0.5), k * 1.05, yf + 0.51, zs, 0, 0, 0); put(M.brass, new THREE.SphereGeometry(0.015, 5, 4), k * 1.05, yf + 0.565, zs); }
    for (let k = -2; k <= 2; k += 2) put(cushion, BOX(0.5, 0.35, 0.1), k * 1.05, yf + 0.72, zs - 0.22, -0.25);
    block('below', 0, zs, sw, 0.6);
    // bookcase against the bulkhead, starboard of the door
    { const x = 1.45, zb = tz(TC) - 0.25, y0 = floorY(TC);
      put(M.dark, BOX(1.0, 1.7, 0.32), x, y0 + 0.85, zb + 0.02, 0, 0, 0, 1, 1, 1);
      for (let r = 0; r < 4; r++) { const yr = y0 + 0.25 + r * 0.38; put(M.wood, BOX(0.94, 0.03, 0.3), x, yr, zb - 0.01); let bx = x - 0.43;
        while (bx < x + 0.4) { const bw = 0.04 + ((bx * 97 + r * 13) % 1 + 1) % 1 * 0.04, bh = 0.22 + ((bx * 53 + r) % 1 + 1) % 1 * 0.1; put(books[Math.floor(((bx * 31 + r * 7) % 1 + 1) % 1 * 5)], BOX(bw, bh, 0.22), bx + bw / 2, yr + 0.015 + bh / 2, zb - 0.04, 0, 0, 0); bx += bw + 0.005; } }
      put(M.brass, BOX(0.9, 0.02, 0.02), x, y0 + 0.5, zb - 0.16);   // fiddle rails keep the books in at sea
      put(M.brass, BOX(0.9, 0.02, 0.02), x, y0 + 0.88, zb - 0.16); put(M.brass, BOX(0.9, 0.02, 0.02), x, y0 + 1.26, zb - 0.16);
      block('below', x, zb, 1.05, 0.45); }
    // table things: candlesticks, quill and inkwell, dividers, a stack of books
    { const z = tz(0.085), yt = floorY(0.085) + 0.82;
      for (const x of [-0.55, 0.55]) { put(M.brass, cylG(0.06, 0.07, 0.02, 10), x, yt + 0.01, z - 0.35); put(M.brass, cylG(0.015, 0.02, 0.2, 8), x, yt + 0.11, z - 0.35); put(linen, cylG(0.018, 0.018, 0.12, 6), x, yt + 0.27, z - 0.35); }
      put(M.iron, cylG(0.035, 0.04, 0.05, 8), -0.35, yt + 0.025, z + 0.3); put(linen, BOX(0.006, 0.25, 0.02), -0.33, yt + 0.14, z + 0.32, 0.3, 0, -0.35);
      put(M.brass, BOX(0.006, 0.18, 0.006), 0.2, yt + 0.005, z - 0.05, Math.PI / 2, 0, 0.2); put(M.brass, BOX(0.006, 0.18, 0.006), 0.24, yt + 0.005, z - 0.05, Math.PI / 2, 0, -0.1);
      for (let k = 0; k < 3; k++) put(books[k + 1], BOX(0.26, 0.05, 0.2), 0.75, yt + 0.025 + k * 0.05, z + 0.32, 0, k * 0.25, 0);
      put(paper, BOX(0.3, 0.004, 0.22), -0.1, yt + 0.004, z + 0.36, 0, 0.4, 0); }
    // a seascape in a gilt frame on the bulkhead, port side
    { const pc = document.createElement('canvas'); pc.width = 256; pc.height = 160; const p = pc.getContext('2d');
      const sky = p.createLinearGradient(0, 0, 0, 100); sky.addColorStop(0, '#8aa0b0'); sky.addColorStop(1, '#e0d0a8'); p.fillStyle = sky; p.fillRect(0, 0, 256, 100);
      p.fillStyle = '#2e4a5a'; p.fillRect(0, 100, 256, 60); p.fillStyle = 'rgba(255,255,255,0.25)'; for (let i = 0; i < 40; i++) p.fillRect(Math.random() * 256, 104 + Math.random() * 54, 8, 1.5);
      p.fillStyle = '#3a2418'; p.beginPath(); p.moveTo(90, 104); p.lineTo(170, 104); p.lineTo(160, 116); p.lineTo(100, 116); p.fill();
      p.fillStyle = '#efe6d0'; for (const [x, h] of [[105, 50], [130, 62], [152, 46]]) { p.fillRect(x - 12, 100 - h, 24, h * 0.42); p.fillRect(x - 10, 100 - h * 0.55, 20, h * 0.45); }
      p.strokeStyle = '#2a1a10'; p.lineWidth = 2; for (const [x, h] of [[105, 54], [130, 66], [152, 50]]) { p.beginPath(); p.moveTo(x, 104); p.lineTo(x, 100 - h); p.stroke(); }
      const ptex = new THREE.CanvasTexture(pc); ptex.colorSpace = THREE.SRGBColorSpace;
      const y = floorY(TC) + 1.45, zp = tz(TC) - 0.07; addM(body, new THREE.PlaneGeometry(0.8, 0.5), std({ map: ptex, roughness: 0.6 }), -1.45, y, zp - 0.01, false).rotation.y = Math.PI;
      for (const [w2, h2, dy, dx] of [[0.92, 0.06, 0.28, 0], [0.92, 0.06, -0.28, 0], [0.06, 0.6, 0, 0.43], [0.06, 0.6, 0, -0.43]]) put(M.brass, BOX(w2, h2, 0.04), -1.45 + dx, y + dy, zp); }
    // crossed swords and a barometer on the side
    { const t = 0.06, y = floorY(t) + 1.55, x = -(hullHalf(t, y) - 0.2), z = tz(t);
      for (const a of [-0.6, 0.6]) { put(pewter, BOX(0.012, 0.8, 0.035), x, y, z, a, 0, 0); put(M.brass, new THREE.TorusGeometry(0.05, 0.01, 4, 10), x, y - Math.cos(a) * 0.42, z + Math.sin(a) * 0.42, 0, Math.PI / 2, 0); }
      const tb2 = 0.13, yb = floorY(tb2) + 1.5, xb = hullHalf(tb2, yb) - 0.2; put(M.dark, BOX(0.04, 0.9, 0.1), xb, yb, tz(tb2)); put(M.brass, cylG(0.08, 0.08, 0.03, 14), xb - 0.03, yb + 0.3, tz(tb2), 0, 0, Math.PI / 2); }
  }

  for (const [mat, list] of groups) { const m = new THREE.Mesh(mergeGeometries(list), mat); m.receiveShadow = true; body.add(m); }
}

function L2(body, a, b) { const g = new THREE.BufferGeometry().setFromPoints([a, b]); body.add(new THREE.Line(g, new THREE.LineBasicMaterial({ color: 0x2a2018 }))); }
function chartTexture() {
  const c = document.createElement('canvas'); c.width = 512; c.height = 360; const x = c.getContext('2d');
  x.fillStyle = '#d9c79c'; x.fillRect(0, 0, 512, 360);
  for (let i = 0; i < 3000; i++) { x.fillStyle = `rgba(120,90,50,${Math.random() * 0.06})`; x.fillRect(Math.random() * 512, Math.random() * 360, 3, 3); }
  x.strokeStyle = 'rgba(90,60,30,0.35)'; x.lineWidth = 1; for (let i = 0; i < 16; i++) { x.beginPath(); x.moveTo(256, 180); x.lineTo(256 + Math.cos(i / 16 * TAU) * 400, 180 + Math.sin(i / 16 * TAU) * 400); x.stroke(); }
  x.fillStyle = '#9a7a48'; x.strokeStyle = '#5a3a1a'; x.lineWidth = 2;
  for (const [cx, cy, r] of [[120, 110, 40], [330, 90, 28], [400, 250, 50], [190, 270, 22]]) { x.beginPath(); for (let a = 0; a <= 24; a++) { const ang = a / 24 * TAU, rr = r * (1 + 0.25 * Math.sin(ang * 3 + cx)); x.lineTo(cx + Math.cos(ang) * rr, cy + Math.sin(ang) * rr); } x.fill(); x.stroke(); }
  x.strokeStyle = '#8a1a1a'; x.lineWidth = 4; x.beginPath(); x.moveTo(390, 240); x.lineTo(410, 260); x.moveTo(410, 240); x.lineTo(390, 260); x.stroke();
  x.setLineDash([6, 6]); x.lineWidth = 2; x.beginPath(); x.moveTo(130, 120); x.quadraticCurveTo(260, 240, 395, 248); x.stroke();
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

const _cheek = {};
function cheekGeo(side) { // stepped profile, higher toward the gun port
  if (_cheek[side]) return _cheek[side];
  const sh = new THREE.Shape(); const P = [[-0.7, -0.48], [0.7, -0.48], [0.7, 0.02], [0.25, 0.02], [0.25, -0.12], [-0.2, -0.12], [-0.2, -0.26], [-0.7, -0.26]];
  sh.moveTo(P[0][0] * side, P[0][1]); for (const [x, y] of P.slice(1)) sh.lineTo(x * side, y);
  return (_cheek[side] = new THREE.ExtrudeGeometry(sh, { depth: 0.1, bevelEnabled: false }));
}

// shared body animation; mode: 'walk' (patrols c.z0..c.z1), 'stroll' (external movement, c.speed set; runs above ~2.4 m/s),
// 'haul', 'idle', 'talk', 'helm'. Optional per-frame inputs: c.air (height above ground while jumping), c.crouch (0..1).
const _ease = (x, y, k) => x + (y - x) * k;
export function animatePerson(c, dt, t, mode) {
  const ph = t * 2.2 + c.phase, sp0 = c.spine;
  const K = clamp(dt * 10, 0, 1);                       // pose smoothing, so switching modes never snaps
  // turning on the spot is detected from the body's own rotation
  const dr = angWrap(c.g.rotation.y - (c.prevRy ?? c.g.rotation.y)); c.prevRy = c.g.rotation.y;
  c.turnAmt = _ease(c.turnAmt || 0, Math.abs(dr) / Math.max(dt, 1e-3), clamp(dt * 6, 0, 1));
  // look around now and then; the head leads turns
  c.lookT -= dt; if (c.lookT <= 0) { c.lookT = 2 + Math.random() * 5; c.lookTo = (Math.random() - 0.5) * (mode === 'idle' || mode === 'talk' ? 1.6 : 0.6); }
  c.look = lerp(c.look, (c.lookTo || 0) + clamp(dr / Math.max(dt, 1e-3) * 0.12, -0.5, 0.5), clamp(dt * 2.5, 0, 1));
  // targets for every joint
  const Ft = [0, 0], L = [{ x: 0, z: 0 }, { x: 0, z: 0 }], Kn = [0.04, 0.04], A = [{ x: 0.04, y: 0, z: 0.05 }, { x: 0.04, y: 0, z: -0.05 }], E = [-0.15, -0.15];
  let spx = Math.sin(ph * 0.55) * 0.012, spy = 0, spz = 0, bodyZ = 0, lift = 0, hx = Math.sin(ph * 0.3) * 0.04, hz = 0, hipYaw = 0;
  const air = c.air || 0, crouch = c.crouch || 0;
  if (mode === 'walk' || mode === 'stroll') {
    let sp = c.speed ?? 1.1;
    if (mode === 'walk') {
      const target = c.dir > 0 ? c.z1 : c.z0, dist = Math.abs(target - c.g.position.z);
      sp = Math.min(1.15, 0.25 + dist * 0.6);
      if (dist < 0.12) { c.dir = -c.dir; c.turnT = 1; }
      c.heading = c.dir > 0 ? 0 : Math.PI;
      if ((c.turnT || 0) > 0) { c.turnT -= dt; sp = 0.15; }
      else c.g.position.z += c.dir * dt * sp;
      c.g.rotation.y += angWrap(c.heading - c.g.rotation.y) * clamp(dt * 4, 0, 1);
      c.g.position.y = deckY(clamp(tOfZ(c.g.position.z), 0, 1));
    }
    const run = smooth(1.9, 3.4, sp), amp = clamp(sp / 1.1, 0, 1.25) * (1 - run * 0.2);
    // stride frequency rises with speed but less than linearly, as in real gaits
    const hipA = (0.42 + run * 0.4) * amp * (c.skirt ? 0.6 : 1), kneeA = (0.75 + run * 0.55) * amp * (c.skirt ? 0.8 : 1); // shorter steps in a long skirt
    // cadence follows step length (from the hip swing), so planted feet don't skate over the ground
    const stepLen = Math.max(0.25, 2 * 0.86 * Math.sin(Math.max(0.12, hipA)) * 0.92 + run * 0.35);
    // moving backwards plays the stride in reverse; sidesteps turn the hips toward the motion while the chest stays ahead
    const ma = mode === 'stroll' && sp > 0.3 ? (c.moveAng || 0) : 0, back = Math.abs(ma) > 1.95;
    hipYaw = clamp(back ? angWrap(ma - Math.PI) : ma, -1.15, 1.15) * 0.62;
    c.stride = (c.stride || 0) + (back ? -1 : 1) * dt * (sp < 0.05 ? 0 : Math.PI * Math.max(sp, 0.35) / stepLen);
    const w = c.stride, sw = Math.sin(w), cw = Math.cos(w), swA = Math.sin(w - 0.3); // arms follow the legs a moment late
    for (let k = 0; k < 2; k++) {
      const s = k ? -1 : 1, swing = s * cw;                       // swing < 0: this leg is travelling forward
      L[k].x = s * sw * hipA - run * 0.12;
      Kn[k] = (Math.max(0, -swing) * kneeA + 0.08 * amp + run * 0.2 * Math.max(0, swing)) ;
      // arms hang relaxed and swing against the legs: more behind than in front, the elbow only softly bent when walking
      const ar = -s * swA, fwdA = Math.max(0, -ar);
      A[k].x = (ar < 0 ? ar * (0.2 + run * 0.32) : ar * (0.27 + run * 0.38)) * Math.min(amp, 1.1) - run * 0.12; A[k].y = 0; A[k].z = s * (0.035 + run * 0.08);
      E[k] = -0.1 - run * 1.25 - fwdA * (0.22 + run * 0.1) * Math.min(amp, 1.1);   // running: elbows at a right angle, hands pumping chest-high
      // heel strike (toes up) as the leg reaches forward, push-off (heel up) as it trails behind
      Ft[k] = (-Math.max(0, -s * sw) * Math.max(0, -swing) * 0.35 + Math.max(0, s * sw) * Math.max(0, swing) * (0.45 + run * 0.4)) * amp;
    }
    spx = (back ? -0.02 : 0.03 * amp + run * 0.17); spy = sw * (0.06 + run * 0.05) * amp;   // lean into the stride, shoulders counter-rotate the hips
    bodyZ = sw * 0.03 * amp * (1 - run * 0.5) - clamp(dr / Math.max(dt, 1e-3), -3, 3) * 0.035 * (0.4 + run); hz = -bodyZ * 0.8;
    lift = Math.abs(cw) * (0.03 + run * 0.05) * amp - run * 0.03;
  } else if (mode === 'haul') { // hand over hand on a line
    const a = Math.sin(ph), b2 = Math.sin(ph + Math.PI);
    A[0] = { x: -1.6 + a * 0.6, y: 0, z: 0.1 }; A[1] = { x: -1.6 + b2 * 0.6, y: 0, z: -0.1 };
    E[0] = -0.35 - (1 + a) * 0.35; E[1] = -0.35 - (1 + b2) * 0.35;
    L[0].x = -0.35; L[1].x = 0.3; Kn[0] = 0.4; Kn[1] = 0.1;
    bodyZ = Math.sin(ph * 0.5) * 0.04; hx = 0.15; spx = 0.12 + Math.sin(ph) * 0.06;
  } else if (mode === 'helm') {
    c.legs.forEach((l, k) => { L[k].x = l.rotation.x * 0.9; }); Kn[0] = Kn[1] = 0.05;
    A[0] = { x: c.arms[0].rotation.x, y: 0, z: c.arms[0].rotation.z }; A[1] = { x: c.arms[1].rotation.x, y: 0, z: c.arms[1].rotation.z }; E[0] = c.elbows[0].rotation.x; E[1] = c.elbows[1].rotation.x;
  } else { // standing: weight shifts from foot to foot, breathing, a few habitual poses; 'talk' adds gestures
    const ws = Math.sin(ph * 0.25), kind = c.idleKind || 0;
    L[0].z = -0.04 + ws * 0.03; L[1].z = 0.04 + ws * 0.03; Kn[0] = Math.max(0, ws) * 0.14; Kn[1] = Math.max(0, -ws) * 0.14;
    bodyZ = ws * 0.025; spz = -ws * 0.02;
    if (kind === 1) { A[0] = { x: 0.42, y: 0, z: 0.22 }; A[1] = { x: 0.42, y: 0, z: -0.22 }; E[0] = E[1] = -0.95; spx = -0.03; }      // hands behind the back
    else if (kind === 2) { A[0] = { x: -0.05, y: 0, z: 0.5 }; A[1] = { x: -0.05, y: 0, z: -0.5 }; E[0] = E[1] = -1.7; }                // hands on the hips
    else if (kind === 3) { L[0].z = -0.1; Kn[1] = 0.28; L[1].x = -0.08; bodyZ = 0.05; spz = -0.06; }                                    // weight on one leg
    if (mode === 'talk') {
      const g1 = Math.sin(ph * 1.3), g2 = Math.sin(ph * 0.7 + 1);
      A[0] = { x: -0.35 - Math.max(0, g1) * 0.5, y: 0, z: 0.15 }; E[0] = -1.1 - g2 * 0.35; hx = Math.sin(ph * 1.9) * 0.06;
      if (g2 > 0.4) { A[1] = { x: -0.25 - g2 * 0.3, y: 0, z: -0.2 }; E[1] = -1.0; }
    }
    // shuffling the feet while turning on the spot
    if (c.turnAmt > 0.5) { const st = Math.sin(t * 9), k2 = clamp((c.turnAmt - 0.5) * 0.6, 0, 1); L[0].x += st * 0.25 * k2; L[1].x -= st * 0.25 * k2; Kn[0] += Math.max(0, st) * 0.4 * k2; Kn[1] += Math.max(0, -st) * 0.4 * k2; }
  }
  // jumping: knees tuck and arms rise in the air; crouching folds hips and knees
  if (air > 0.02) {
    const k = clamp(air / 0.25, 0, 1);
    for (let i = 0; i < 2; i++) { L[i].x = lerp(L[i].x, -0.55 + i * 0.25, k); Kn[i] = lerp(Kn[i], 1.0 - i * 0.2, k); A[i].x = lerp(A[i].x, -0.7, k); A[i].z = lerp(A[i].z, (i ? -1 : 1) * 0.4, k); E[i] = lerp(E[i], -0.6, k); }
    spx = lerp(spx, 0.12, k);
  }
  const land = c.land || 0; if (land > 0) c.land = Math.max(0, land - dt * 3);
  const fold = Math.max(crouch, land * 0.8);
  if (fold > 0) { for (let i = 0; i < 2; i++) { L[i].x -= fold * 0.75; Kn[i] += fold * 1.35; A[i].x -= fold * 0.25; } spx += fold * 0.3; lift -= fold * 0.2; }
  // apply, eased
  for (let i = 0; i < 2; i++) {
    c.legs[i].rotation.x = _ease(c.legs[i].rotation.x, L[i].x, K); c.legs[i].rotation.z = _ease(c.legs[i].rotation.z, L[i].z, K);
    c.knees[i].rotation.x = _ease(c.knees[i].rotation.x, Kn[i], K);
    c.arms[i].rotation.x = _ease(c.arms[i].rotation.x, A[i].x, K); c.arms[i].rotation.y = _ease(c.arms[i].rotation.y, A[i].y, K); c.arms[i].rotation.z = _ease(c.arms[i].rotation.z, A[i].z, K);
    c.elbows[i].rotation.x = _ease(c.elbows[i].rotation.x, E[i], K);
    // feet: stay level with the ground whatever the hip and knee do, plus the heel-toe roll; toes point in the air
    if (c.ankles) { const fa = -(c.legs[i].rotation.x + c.knees[i].rotation.x) * (air > 0.02 ? 0.4 : 1) + Ft[i] + (air > 0.02 ? 0.35 : 0); c.ankles[i].rotation.x = _ease(c.ankles[i].rotation.x, clamp(fa, -0.6, 1.1), K); c.ankles[i].rotation.z = -c.legs[i].rotation.z; }
  }
  if (sp0) { const br = 1 + Math.sin(t * (mode === 'stroll' && (c.speed || 0) > 2 ? 4.2 : 1.6) + c.phase) * 0.012; sp0.scale.set(br, 1, br); // breathing
    sp0.rotation.x = _ease(sp0.rotation.x, spx, K); sp0.rotation.z = _ease(sp0.rotation.z, spz, K); }
  if (c.pel) { c.pel.rotation.y = _ease(c.pel.rotation.y, hipYaw, clamp(dt * 6, 0, 1)); if (sp0) sp0.rotation.y = _ease(sp0.rotation.y, spy - c.pel.rotation.y * 0.85, K); }
  else if (sp0) sp0.rotation.y = _ease(sp0.rotation.y, spy, K);
  c.g.rotation.z = _ease(c.g.rotation.z, bodyZ, K);
  c.head.rotation.y = c.look - spy - (c.pel ? c.pel.rotation.y * 0.15 : 0); c.head.rotation.x = hx - (sp0 ? sp0.rotation.x * 0.6 : 0); c.head.rotation.z = hz;
  c.lift = lift; if (mode === 'walk') c.g.position.y += lift;   // other callers add c.lift to the height they set
}
const angWrap = a => Math.atan2(Math.sin(a), Math.cos(a));

// stern lights: small panes of crown glass in glazing bars, warmly lit from inside (also the emissive map)
let _glass = null;
function sternGlass() {
  if (_glass) return _glass;
  const c = document.createElement('canvas'); c.width = 128; c.height = 128; const x = c.getContext('2d');
  for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) { const k = 0.75 + Math.random() * 0.25; x.fillStyle = `rgb(${255 * k | 0},${200 * k | 0},${120 * k | 0})`; x.fillRect(i * 32, j * 32, 32, 32);
    const g = x.createRadialGradient(i * 32 + 10, j * 32 + 10, 1, i * 32 + 12, j * 32 + 12, 22); g.addColorStop(0, 'rgba(255,255,230,0.5)'); g.addColorStop(1, 'rgba(255,255,230,0)'); x.fillStyle = g; x.fillRect(i * 32, j * 32, 32, 32); }
  x.fillStyle = '#1a120a'; for (let i = 0; i <= 4; i++) { x.fillRect(i * 32 - 3, 0, 6, 128); x.fillRect(0, i * 32 - 3, 128, 6); }
  _glass = new THREE.CanvasTexture(c); _glass.colorSpace = THREE.SRGBColorSpace; return _glass;
}
