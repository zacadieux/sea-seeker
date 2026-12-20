// Kestrel Quay: a harbor town you can walk around. Built in "town-local" coordinates: u runs along the
// quay, w runs inland from the quay edge (w < 0 is the harbor water), y is height above sea level.
// Static meshes are merged per material at the end, so the whole town costs a few dozen draw calls.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import * as TX from './textures.js';
import { buildBoat } from './boats.js';
import { buildPerson } from './characters.js';
import { animatePerson } from './ship.js';
import { TAU, clamp, lerp } from './state.js';
import { terrainH, townXZ, TOWN_Y } from './islands.js';

const std = o => new THREE.MeshStandardMaterial(Object.assign({ roughness: 0.9 }, o));
const setMat = (set, o = {}) => std(Object.assign({ map: set.map, normalMap: set.normalMap, roughnessMap: set.roughnessMap, roughness: 1 }, o));
function boxGeo(w, h, d, s) {
  const g = new THREE.BoxGeometry(w, h, d), uv = g.attributes.uv, dims = [[d, h], [d, h], [w, d], [w, d], [w, h], [w, h]];
  for (let f = 0; f < 6; f++) for (let k = 0; k < 4; k++) { const i = f * 4 + k; uv.setXY(i, uv.getX(i) * dims[f][0] * s, uv.getY(i) * dims[f][1] * s); }
  return g;
}
const PIER_Y = 2.2, EYE = 1.62, RAD = 0.32, JUMP_V = 4.1;
export const MOOR = { u: 8.6, w: -27 };

let MAT = null;
let FLOWER = null;
function flowerMats() { if (!FLOWER) FLOWER = { leaf: std({ color: 0x3f6a2a, roughness: 0.9 }), bloom: [0xc8283a, 0xe86a9a, 0xf2c23a, 0xf4f0e8, 0x9a4ac8].map(c => std({ color: c, roughness: 0.8 })) }; return FLOWER; }
function mats() {
  if (MAT) return MAT;
  const cob = TX.cobbleSet();
  MAT = {
    plaster: setMat(TX.plasterSet(0xffffff)), timber: setMat(TX.timberFrameSet(0xffffff)), boards: setMat(TX.plankWallSet(0x8a7458)),
    stone: setMat(TX.stoneWallSet()), ashlar: setMat(TX.stoneWallSet(0xb8ae9a)), roof: setMat(TX.roofSet()), deck: setMat(TX.deckSet()),
    wood: setMat(TX.woodSet(0x6b4a2c)), dark: setMat(TX.woodSet(0x3a2a1c)), paint: setMat(TX.woodSet(0x2f5d4a)),
    iron: setMat(TX.ironSet(), { metalness: 0.7 }), glass: std({ color: 0x1c262c, roughness: 0.08, metalness: 0.7, envMapIntensity: 1.4 }),
    rope: std({ color: 0x9a8360, roughness: 1 }), canvas: setMat(TX.sailSet(false), { color: 0xd8ccb0, side: THREE.DoubleSide }),
    cobble: setMat(cob, { polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }),
    water: std({ color: 0x2a5a66, roughness: 0.05, metalness: 0.3 }), lamp: new THREE.MeshBasicMaterial({ color: new THREE.Color(2.4, 1.7, 0.8) }),
    brass: std({ color: 0xc9a24a, metalness: 0.9, roughness: 0.3 }),
  };
  return MAT;
}

export function buildTown(I, scene) {
  const M = mats(); flowerMats();
  const a = I.dockA, c = Math.cos(a), s = Math.sin(a);
  const root = new THREE.Group(); // town-local frame
  const [qx, qz] = townXZ(I, 0, 0); root.position.set(I.x + qx, 0, I.z + qz); root.rotation.y = Math.atan2(-c, -s); scene.add(root);
  const gh = (u, w) => { const [x, z] = townXZ(I, u, w); return terrainH(I, x, z); };
  const cols = [], circ = [], dyn = [];
  const T = { I, root, cols, circ, shops: [], folk: [], gh, chimneys: I.chimneys };

  const addM = (geo, mat, x, y, z, parent = root, shadow = true) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = shadow; m.receiveShadow = true; parent.add(m); return m; };
  const box = (w, h, d, mat, x, y, z, parent = root, ry = 0, sc = 0.25) => { const m = addM(boxGeo(w, h, d, sc), mat, x, y, z, parent); m.rotation.y = ry; return m; };
  const cyl = (r1, r2, h, mat, x, y, z, parent = root, seg = 10) => addM(new THREE.CylinderGeometry(r1, r2, h, seg), mat, x, y, z, parent);
  const col = (u0, u1, w0, w1) => cols.push([Math.min(u0, u1), Math.max(u0, u1), Math.min(w0, w1), Math.max(w0, w1)]);

  /* ---------- quay, paving, pier ---------- */
  const QL = 108;
  box(QL, 9.4, 2.2, M.ashlar, 0, TOWN_Y - 4.6, -0.6, root, 0, 0.3);                          // quay wall
  box(QL, 0.32, 2.5, M.ashlar, 0, TOWN_Y + 0.12, -0.7, root, 0, 0.5);                       // coping stones
  { const g = new THREE.PlaneGeometry(QL, 66).rotateX(-Math.PI / 2); const uv = g.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * QL * 0.24, uv.getY(i) * 66 * 0.24);
    const m = addM(g, M.cobble, 0, TOWN_Y + 0.05, 32.4, root, false); void m; }
  for (let u = -50; u <= 50; u += 8) if (Math.abs(u) > 6) { cyl(0.28, 0.34, 0.75, M.iron, u, TOWN_Y + 0.6, -1.0, root, 12); cyl(0.4, 0.4, 0.1, M.iron, u, TOWN_Y + 1.0, -1.0, root, 12); circ.push([u, -1.0, 0.45]); }
  for (const u of [-34, 34]) for (let k = 0; k < 8; k++) { const top = TOWN_Y - 0.15 - k * 0.32, bot = -3.5; box(1.6, top - bot, 0.5, M.ashlar, u, (top + bot) / 2, -2.0 - k * 0.45, root, 0, 0.5); } // water steps, solid masonry down to the seabed
  for (let k = 0; k < 5; k++) { const t = new THREE.Mesh(new THREE.TorusGeometry(0.22, 0.05, 6, 14), M.iron); t.position.set(-40 + k * 20, TOWN_Y - 1.2, -1.75); root.add(t); }
  // pier: plank deck on piles, T-head, fenders along the berth side, lamp at the end
  const PL = 48;
  addM(boxGeo(6, 0.36, PL, 0.12), M.deck, 0, PIER_Y - 0.18, -PL / 2 - 0.6);
  { const d = addM(boxGeo(16, 0.36, 8, 0.12), M.deck, 0, PIER_Y - 0.18, -PL - 0.6 + 2); void d; }
  for (let k = 0; k <= 12; k++) for (const x of [-2.8, 2.8]) cyl(0.26, 0.3, 10, M.dark, x, PIER_Y - 5.4, -2 - k * 4, root, 8);
  for (const x of [-7.6, -3, 3, 7.6]) for (const w of [-PL + 1.8, -PL - 1.2]) cyl(0.26, 0.3, 10, M.dark, x, PIER_Y - 5.4, w, root, 8);
  // X cross-bracing bolted to the face of each pair of piles, and a cap beam across their heads
  for (let k = 0; k <= 12; k++) { const zb = -2 - k * 4; for (const r of [-0.42, 0.42]) { const m = box(6.25, 0.16, 0.16, M.dark, 0, PIER_Y - 1.65, zb + 0.36, root); m.rotation.z = r; } box(6.4, 0.3, 0.34, M.dark, 0, PIER_Y - 0.5, zb, root); }
  for (let k = 0; k < 11; k++) { const f = cyl(0.17, 0.17, 5.6, M.wood, 3.1, PIER_Y + 0.25 - 2.8, -8 - k * 3.6, root, 8); void f; } // fender piles, driven into the seabed
  for (let k = 0; k <= 11; k++) cyl(0.09, 0.09, 1.05, M.wood, -2.85, PIER_Y + 0.52, -2 - k * 4, root, 6);
  box(0.12, 0.12, 44, M.wood, -2.85, PIER_Y + 1.02, -24);
  for (const [x, w] of [[2.4, -14], [2.4, -40], [-6.8, -PL + 1], [6.8, -PL + 1]]) { cyl(0.24, 0.3, 0.6, M.iron, x, PIER_Y + 0.3, w, root, 10); circ.push([x, w, 0.35]); }
  for (let k = 0; k < 3; k++) { const t = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.11, 6, 16), M.rope); t.rotation.x = Math.PI / 2; t.position.set(-1.6 + k * 0.4, PIER_Y + 0.07, -10 - k * 9); root.add(t); }
  lampPost(-2.4, -PL + 2.4, PIER_Y);
  T.platforms = [[-3.05, 3.05, -PL - 0.6, 0.6, PIER_Y], [-8, 8, -PL - 2.6, -PL + 5.4, PIER_Y]];
  col(-3.2, -2.75, -46, -1.5); // pier railing on the open-water side

  /* ---------- helpers for props ---------- */
  function lampPost(u, w, y = TOWN_Y + 0.05) {
    cyl(0.07, 0.1, 3.4, M.iron, u, y + 1.7, w, root, 8); cyl(0.18, 0.18, 0.25, M.iron, u, y + 0.12, w, root, 8);
    box(0.36, 0.48, 0.36, M.glass, u, y + 3.55, w); addM(new THREE.SphereGeometry(0.11, 8, 6), M.lamp, u, y + 3.52, w, root, false);
    addM(new THREE.ConeGeometry(0.3, 0.25, 4), M.iron, u, y + 3.92, w).rotation.y = Math.PI / 4;
    circ.push([u, w, 0.25]);
  }
  function barrel(u, w, y = TOWN_Y + 0.05, lie = false) {
    const m = addM(new THREE.CylinderGeometry(0.42, 0.42, 1.05, 14), M.wood, u, y + (lie ? 0.42 : 0.52), w);
    const hoops = [-0.36, 0.36].map(k => { const h = new THREE.Mesh(new THREE.TorusGeometry(0.43, 0.025, 4, 16), M.iron); h.rotation.x = Math.PI / 2; h.position.y = k; m.add(h); return h; });
    void hoops; if (lie) { m.rotation.z = Math.PI / 2; m.rotation.y = Math.random() * TAU; }
    circ.push([u, w, 0.5]); return m;
  }
  function crate(u, w, sz = 0.9, y = TOWN_Y + 0.05) { const m = box(sz, sz, sz, M.wood, u, y + sz / 2, w, root, Math.random() * 0.4, 0.9); for (const k of [-1, 1]) box(sz + 0.02, 0.08, sz + 0.02, M.dark, 0, k * sz * 0.35, 0, m, 0, 0.9); col(u - sz * 0.6, u + sz * 0.6, w - sz * 0.6, w + sz * 0.6); return m; }
  function bench(u, w, ry) { const g = new THREE.Group(); g.position.set(u, TOWN_Y + 0.05, w); g.rotation.y = ry; root.add(g); box(2, 0.08, 0.45, M.wood, 0, 0.48, 0, g); for (const k of [-0.8, 0.8]) box(0.08, 0.48, 0.4, M.dark, k, 0.24, 0, g); box(2, 0.4, 0.06, M.wood, 0, 0.75, -0.22, g); circ.push([u, w, 0.9]); }

  /* ---------- buildings ---------- */
  // face: direction the front points, as rotation of the sub-group (front is the sub-group's +z)
  const FACE = { quay: Math.PI, east: Math.PI / 2, west: -Math.PI / 2, inland: 0 };
  function building(o) {
    const { u, w, width: W, depth: D, floors = 2, face = 'quay', style = 'plaster', tint = 0xf2e8d6, shop = null, balcony = false, sign = null, awning = null, church = false } = o;
    const ry = FACE[face], g = new THREE.Group(); root.add(g);
    // ground under the footprint
    const hs = []; for (const du of [-1, 0, 1]) for (const dw of [-1, 0, 1]) hs.push(gh(u + du * W * 0.5, w + dw * D * 0.5));
    const y0 = Math.max(TOWN_Y + 0.05, Math.max(...hs) - 0.2), drop = y0 - Math.min(...hs) + 0.3;
    g.position.set(u, y0, w); g.rotation.y = ry;
    const along = Math.abs(Math.sin(ry)) > 0.5; // footprint in town axes
    const fu = along ? D : W, fw = along ? W : D; col(u - fu / 2 - 0.2, u + fu / 2 + 0.2, w - fw / 2 - 0.2, w + fw / 2 + 0.2);
    const wallBase = style === 'boards' ? M.boards : style === 'stone' ? M.ashlar : style === 'timber' ? M.timber : M.plaster;
    const wall = wallBase.clone(); if (style !== 'stone') wall.color.set(tint);
    box(W + 0.3, 0.55 + drop, D + 0.3, M.stone, 0, 0.25 - drop / 2, 0, g, 0, 0.3);          // plinth
    const gf = 3.5, uf = 3.0, H = gf + uf * (floors - 1);
    box(W, H, D, wall, 0, H / 2 + 0.5, 0, g, 0, style === 'stone' ? 0.25 : 0.16);
    const ft = D / 2 + 0.02, top = H + 0.5;
    // string courses and corner quoins
    for (let f = 1; f < (church ? 1 : floors); f++) box(W + 0.16, 0.18, D + 0.16, style === 'stone' ? M.stone : M.ashlar, 0, 0.5 + gf + uf * (f - 1), 0, g, 0, 0.5);
    box(W + 0.24, 0.26, D + 0.24, M.dark, 0, top - 0.05, 0, g);                                // eaves board
    if (style === 'plaster') for (const sx of [-1, 1]) for (const sz of [-1, 1]) for (let k = 0; k < H / 0.5 - 1; k++) {
      const big = k % 2 === 0; box(big ? 0.55 : 0.36, 0.44, 0.08, M.ashlar, sx * (W / 2 - (big ? 0.24 : 0.15)), 0.78 + k * 0.5, sz * (D / 2 + 0.03), g, 0, 0.5);
      box(0.08, 0.44, big ? 0.36 : 0.55, M.ashlar, sx * (W / 2 + 0.03), 0.78 + k * 0.5, sz * (D / 2 - (big ? 0.15 : 0.24)), g, 0, 0.5);
    }
    // ground floor: door with frame, fanlight and step; shop windows or plain windows
    const doorX = shop ? 0 : (W > 7 ? -W * 0.22 : 0);
    if (!church) {
    box(1.5, 2.75, 0.16, M.ashlar, doorX, 1.88, ft, g, 0, 0.5); box(1.15, 2.3, 0.1, shop ? M.paint : M.dark, doorX, 1.66, ft + 0.06, g);
    box(1.15, 0.36, 0.06, M.glass, doorX, 3.05, ft + 0.06, g); box(1.7, 0.18, 0.6, M.ashlar, doorX, 0.42, ft + 0.3, g, 0, 0.5);
    addM(new THREE.SphereGeometry(0.05, 6, 4), M.brass, doorX + 0.42, 1.65, ft + 0.13, g, false);
    }
    const winRow = (y, n, hgt, shut) => {
      const span = W - 1.4, xs = []; for (let k = 0; k < n; k++) xs.push(-span / 2 + span * (k + 0.5) / n);
      for (const x of xs) {
        if (Math.abs(x - doorX) < 1.4 && y < 3) continue;
        box(1.0, hgt, 0.08, M.glass, x, y, ft, g);
        box(1.16, 0.08, 0.1, M.dark, x, y + hgt / 2, ft + 0.03, g); box(1.16, 0.08, 0.1, M.dark, x, y - hgt / 2, ft + 0.03, g);
        box(0.06, hgt, 0.1, M.dark, x, y, ft + 0.04, g); box(1.0, 0.05, 0.1, M.dark, x, y + hgt * 0.12, ft + 0.04, g);
        box(1.3, 0.12, 0.3, M.ashlar, x, y - hgt / 2 - 0.08, ft + 0.12, g, 0, 0.5);           // sill
        box(1.3, 0.2, 0.12, M.ashlar, x, y + hgt / 2 + 0.12, ft + 0.04, g, 0, 0.5);           // lintel
        if (shut) for (const k of [-1, 1]) { const sh = box(0.52, hgt + 0.06, 0.05, shut, x + k * 0.8, y, ft + 0.15, g); sh.rotation.y = k * 0.3; }
        if (y > 3 && Math.random() < 0.4) { // window box of flowers on the sill
          const sy = y - hgt / 2 - 0.02; box(1.1, 0.22, 0.24, M.wood, x, sy + 0.11, ft + 0.24, g);
          addM(new THREE.BoxGeometry(1.0, 0.1, 0.2), FLOWER.leaf, x, sy + 0.26, ft + 0.24, g, false);
          const fc = FLOWER.bloom[Math.floor(Math.random() * FLOWER.bloom.length)];
          for (let f = 0; f < 7; f++) addM(new THREE.SphereGeometry(0.05 + Math.random() * 0.03, 6, 4), fc, x - 0.45 + f * 0.15, sy + 0.32 + Math.random() * 0.06, ft + 0.2 + Math.random() * 0.1, g, false);
        }
      }
    };
    const shutM = std({ color: [0x2f5d4a, 0x355f86, 0x7a2e24, 0x5a4a32, 0x4a6a6a][Math.floor(Math.random() * 5)], roughness: 0.75, map: TX.woodSet(0x9a9a9a).map });
    if (shop) { // two big shop windows with small panes and a stall board
      for (const k of [-1, 1]) {
        const x = k * (W * 0.28 + 0.5), ww = Math.min(2.4, W * 0.3);
        box(ww, 1.9, 0.08, M.glass, x, 2.0, ft, g);
        box(ww + 0.2, 0.12, 0.14, M.paint, x, 2.98, ft + 0.04, g); box(ww + 0.3, 0.16, 0.45, M.paint, x, 0.98, ft + 0.2, g);
        for (let m = 1; m < 4; m++) box(0.04, 1.9, 0.1, M.paint, x - ww / 2 + ww * m / 4, 2.0, ft + 0.04, g);
        box(ww, 0.04, 0.1, M.paint, x, 2.3, ft + 0.04, g);
      }
    } else if (!church) winRow(2.15, Math.max(2, Math.floor(W / 2.6)), 1.45, shutM);
    if (church) { // tall round-headed windows down the nave, a big west door
      for (const sx of [-1, 1]) for (let k = 0; k < 4; k++) { const zz = -D / 2 + 2.2 + k * (D - 4.4) / 3; box(0.1, 4.2, 1.2, M.glass, sx * (W / 2 + 0.02), 4.2, zz, g); addM(new THREE.CylinderGeometry(0.6, 0.6, 0.1, 12, 1, false, 0, Math.PI), M.glass, sx * (W / 2 + 0.02), 6.3, zz, g, false).rotation.set(0, 0, Math.PI / 2); box(0.2, 0.18, 1.5, M.stone, sx * (W / 2 + 0.1), 2.0, zz, g, 0, 0.5); }
      box(2.6, 4.2, 0.2, M.stone, 0, 2.6, ft + 0.02, g, 0, 0.4); box(2.0, 3.6, 0.12, M.dark, 0, 2.3, ft + 0.1, g);
    }
    for (let f = 1; f < (church ? 1 : floors); f++) winRow(0.5 + gf + uf * (f - 1) + 1.45, Math.max(2, Math.floor(W / 2.4)), 1.5, shutM);
    // sides get a couple of windows too
    if (!church) for (const sx of [-1, 1]) for (let f = 1; f < floors; f++) { const yy = 0.5 + gf + uf * (f - 1) + 1.45; const sw = box(0.08, 1.4, 0.95, M.glass, sx * (W / 2 + 0.02), yy, 0, g); void sw; box(0.3, 0.12, 1.2, M.ashlar, sx * (W / 2 + 0.12), yy - 0.78, 0, g, 0, 0.5); }
    if (balcony && floors > 1) {
      const by = 0.5 + gf + 0.05, bw = Math.min(W - 1, 5);
      box(bw, 0.14, 1.0, M.ashlar, 0, by, ft + 0.5, g, 0, 0.5);
      for (const k of [-1, 1]) { const br = box(0.12, 0.5, 0.7, M.iron, k * (bw / 2 - 0.3), by - 0.3, ft + 0.35, g); void br; }
      box(bw, 0.05, 0.05, M.iron, 0, by + 1.0, ft + 0.97, g); box(bw, 0.04, 0.04, M.iron, 0, by + 0.18, ft + 0.97, g);
      for (let x = -bw / 2 + 0.1; x <= bw / 2 - 0.1; x += 0.16) box(0.025, 0.82, 0.025, M.iron, x, by + 0.6, ft + 0.97, g);
      for (const k of [-1, 1]) for (let z = 0.1; z < 1.0; z += 0.16) box(0.025, 0.82, 0.025, M.iron, k * bw / 2, by + 0.6, ft + z, g);
      for (const k of [-1, 1]) { box(0.05, 0.05, 0.97, M.iron, k * bw / 2, by + 1.0, ft + 0.49, g); box(0.04, 0.04, 0.97, M.iron, k * bw / 2, by + 0.18, ft + 0.49, g); } // side rails
      box(1.0, 2.2, 0.1, M.dark, 0, by + 1.15, ft + 0.02, g); // balcony door
      for (let k = 0; k < 3; k++) addM(new THREE.CylinderGeometry(0.16, 0.12, 0.3, 8), std({ color: 0xa0522d, roughness: 0.9 }), -bw / 2 + 0.6 + k * 0.5, by + 0.22, ft + 0.75, g);
    }
    // roof: two tiled slopes, plastered gables, ridge, gutters, chimneys
    const p = 0.62, rise = (D / 2) * Math.tan(p), hr = D / 2 + 0.55, L = hr / Math.cos(p);
    for (const k of [-1, 1]) {
      const sl = box(W + 0.9, 0.2, L, M.roof, 0, top + rise - (hr * Math.tan(p)) / 2 + 0.1, k * hr / 2, g, 0, 0.14); sl.rotation.x = k * p;
      cyl(0.08, 0.08, W + 0.9, M.iron, 0, top + rise - hr * Math.tan(p) + 0.05, k * (hr - 0.05), g, 6).rotation.z = Math.PI / 2;
    }
    const gs = new THREE.Shape(); gs.moveTo(-D / 2, 0); gs.lineTo(D / 2, 0); gs.lineTo(0, rise); gs.closePath();
    for (const k of [-1, 1]) { const gg = new THREE.ShapeGeometry(gs); const uv = gg.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 0.16, uv.getY(i) * 0.16); gg.rotateY(k * Math.PI / 2); const m = addM(gg, wall, k * (W / 2 + 0.005), top, 0, g); m.material = wall; m.material.side = THREE.DoubleSide; }
    cyl(0.16, 0.16, W + 1.0, M.roof, 0, top + rise + 0.12, 0, g, 8).rotation.z = Math.PI / 2;
    const nCh = W > 8 ? 2 : 1;
    for (let k = 0; k < nCh; k++) {
      const cx = nCh === 2 ? (k ? 1 : -1) * W * 0.32 : W * 0.25, cz = -D * 0.12;
      box(0.9, rise + 1.6, 0.9, M.stone, cx, top + rise * 0.5 + 0.6, cz, g, 0, 0.3); box(1.1, 0.2, 1.1, M.ashlar, cx, top + rise + 1.45, cz, g, 0, 0.5);
      for (const px of [-0.2, 0.2]) cyl(0.12, 0.14, 0.4, std({ color: 0x9a4a32, roughness: 0.9 }), cx + px, top + rise + 1.75, cz, g, 8);
      const wp = new THREE.Vector3(cx, top + rise + 2.0, cz); g.updateMatrixWorld(true); root.updateMatrixWorld(true); g.localToWorld(wp); I.chimneys.push(wp);
    }
    if (sign) { // painted fascia board over the shop front, and a hanging bracket sign
      const sm = std({ map: TX.signTexture(sign.text, sign.sub || '', sign.bg, sign.fg), roughness: 0.6 });
      const sw = Math.min(W - 0.8, 6.4), sh = sw * 160 / 512;
      const pl = addM(new THREE.PlaneGeometry(sw, sh), sm, 0, gf + 0.2 + sh / 2 - 0.1, ft + 0.1, g, false); void pl;
      box(sw + 0.2, sh + 0.2, 0.08, M.dark, 0, gf + 0.2 + sh / 2 - 0.1, ft + 0.05, g);
      const bx = W / 2 - 0.4, hs2 = 1.3;
      box(0.06, 0.06, 1.2, M.iron, bx, gf + 0.05, ft + 0.6, g);
      void hs2; box(0.05, 0.85, 1.1, M.dark, bx, gf - 0.45, ft + 0.8, g);
      for (const k of [-1, 1]) { const pp = addM(new THREE.PlaneGeometry(1.1, 0.85 * 0.8), sm, bx + k * 0.03, gf - 0.45, ft + 0.8, g, false); pp.rotation.y = k * Math.PI / 2; }
    }
    if (awning) {
      const am = std({ map: TX.awningTexture(awning[0], awning[1]), side: THREE.DoubleSide, roughness: 0.95 });
      const aw = W - 1.0, ag = new THREE.PlaneGeometry(aw, 1.7, 8, 2); const m = addM(ag, am, 0, gf - 0.15, ft + 0.75, g); m.rotation.x = -Math.PI / 2 + 0.5;
      const vg = new THREE.PlaneGeometry(aw, 0.3); const v = addM(vg, am, 0, gf - 0.62, ft + 1.48, g); void v;
      for (const k of [-1, 1]) box(0.04, 0.04, 1.5, M.iron, k * aw / 2, gf - 0.3, ft + 0.75, g).rotation.x = 0.5;
    }
    return { g, y0, top, ft };
  }

  /* ---------- the waterfront ---------- */
  const tints = [0xf4ead8, 0xe8c9a0, 0xdfe6e8, 0xf2d3b8, 0xd8c8b0, 0xf0e8d0, 0xe0b898, 0xcfd8c8, 0xe8d8b8, 0xd6c2a0];
  const FRONT = 12;
  // shipwright's yard (west end): open shed with a boat on the stocks
  {
    const u0 = -40, w0 = FRONT + 6, g = new THREE.Group(); g.position.set(u0, TOWN_Y + 0.05, w0); root.add(g);
    for (const x of [-7, 0, 7]) for (const z of [-5, 5]) { box(0.35, 5.2, 0.35, M.dark, x, 2.6, z, g); circ.push([u0 + x, w0 + z, 0.35]); }
    for (const z of [-5, 5]) box(14.6, 0.3, 0.3, M.dark, 0, 5.2, z, g);
    const p = 0.4, hr = 6.2, rise = 5 * Math.tan(p);
    for (const k of [-1, 1]) { const sl = box(15.4, 0.18, hr / Math.cos(p), M.roof, 0, 5.3 + rise - hr * Math.tan(p) / 2, k * hr / 2, g, 0, 0.14); sl.rotation.x = k * p; }
    box(14.6, 5.2, 0.3, M.boards, 0, 2.6, 5.4, g, 0, 0.25); box(0.3, 5.2, 10.6, M.boards, -7.3, 2.6, 0, g, 0, 0.25);
    col(u0 - 7.5, u0 + 7.4, w0 + 5.0, w0 + 5.7); col(u0 - 7.6, u0 - 7.0, w0 - 5, w0 + 5.5);
    const bt = buildBoat(8.5, 2.6, 1.1, setMat(TX.woodSet(0x9a7a52), { side: THREE.DoubleSide }), M.dark, M.wood, false); bt.position.set(-1, 0.75, 0.5); bt.rotation.y = Math.PI / 2; g.add(bt);
    for (const x of [-4, -1, 2]) box(0.4, 0.7, 1.6, M.dark, x, 0.35, 0.5, g);
    col(u0 - 5.6, u0 + 3.6, w0 - 1.0, w0 + 2.0);
    for (let k = 0; k < 6; k++) box(5, 0.22, 0.3, M.wood, 4.2, 0.12 + k * 0.23, -3 + (k % 3) * 0.32, g, 0.05 * k);      // timber stack
    col(u0 + 1.6, u0 + 6.8, w0 - 3.5, w0 - 2.0);
    box(1.8, 0.9, 0.8, M.wood, 5.5, 0.45, 2.5, g); col(u0 + 4.5, u0 + 6.5, w0 + 2, w0 + 3);   // workbench
    const sm = std({ map: TX.signTexture('SHIPWRIGHT', 'Repairs · Refits'), roughness: 0.6 });
    addM(new THREE.PlaneGeometry(4.4, 1.38), sm, 0, 6.0, -5.25, g, false).rotation.y = Math.PI;
    T.shops.push({ name: 'the shipwright', tab: 'yard', u: u0 + 2, w: w0 - 4.2, greet: 'Need her patched up, captain?' });
  }
  const ware = building({ u: -21, w: FRONT + 5, width: 11, depth: 10, floors: 2, style: 'boards', tint: 0xb8a888 });
  { box(3.2, 3.2, 0.12, M.dark, 0, 2.1, ware.ft + 0.05, ware.g); box(0.25, 0.25, 2.2, M.dark, 0, ware.top - 1.0, ware.ft + 1.0, ware.g); const r = cyl(0.02, 0.02, 3.4, M.rope, 0, ware.top - 2.8, ware.ft + 2.0, ware.g, 4); void r; }
  const chand = building({ u: 11, w: FRONT + 5, width: 10, depth: 10, floors: 2, tint: 0xe8d8b8, shop: true, sign: { text: 'CHANDLER', sub: 'Provisions · Powder & Shot' }, awning: ['#2a5a8a', '#efe6d2'] });
  void chand; T.shops.push({ name: 'the chandler', tab: 'supplies', u: 11, w: FRONT - 2.4, greet: 'Biscuit, salt pork, fresh water, round shot. What will it be?' });
  const tav = building({ u: 26, w: FRONT + 6, width: 12, depth: 12, floors: 3, style: 'timber', tint: 0xf0e4cc, shop: true, balcony: true, sign: { text: 'THE SALTED ANCHOR', sub: 'Tavern · Rooms', bg: '#3a1a14' } });
  void tav; T.shops.push({ name: 'the tavern keeper', tab: 'tavern', u: 26, w: FRONT - 2.4, greet: 'Plenty of hands here looking for a berth.' });
  building({ u: 41, w: FRONT + 5, width: 9, depth: 10, floors: 2, tint: tints[3] });
  building({ u: -8, w: FRONT + 5, width: 7, depth: 9, floors: 3, tint: tints[2], balcony: true });
  building({ u: 50, w: FRONT + 5, width: 6, depth: 9, floors: 2, tint: tints[6] });
  // tables and benches outside the tavern, a cart, barrels and crates on the quay
  for (const [u, w] of [[21, 9.4], [30, 9.4]]) { const t = cyl(0.6, 0.6, 0.08, M.wood, u, TOWN_Y + 0.85, w); void t; cyl(0.08, 0.1, 0.8, M.dark, u, TOWN_Y + 0.45, w); circ.push([u, w, 0.8]); bench(u, w - 1.3, 0); bench(u, w + 1.3, Math.PI); }
  for (const [u, w] of [[-14, 3], [-13, 4.2], [-15.2, 4], [15, 9.6], [16.2, 10.4], [6, 9.8]]) barrel(u, w);
  barrel(-12.4, 2.6, TOWN_Y + 0.05, true);
  for (const [u, w, s2] of [[-17, 2.6, 1.0], [-17, 2.6, 0.8], [18, 3, 1.1], [19.2, 3.2, 0.8], [-27, 3, 1.0], [44, 3.6, 0.9]]) crate(u, w, s2, TOWN_Y + 0.05 + (s2 < 0.85 && u === -17 ? 1.0 : 0));
  { // cart
    const g = new THREE.Group(); g.position.set(-29.5, TOWN_Y + 0.05, 9.2); g.rotation.y = 0.3; root.add(g);
    box(1.6, 0.12, 2.6, M.wood, 0, 0.75, 0, g, 0, 0.6); for (const k of [-1, 1]) box(0.08, 0.4, 2.6, M.wood, k * 0.8, 0.95, 0, g);
    for (const k of [-1, 1]) { const wh = new THREE.Mesh(new THREE.TorusGeometry(0.5, 0.06, 6, 18), M.dark); wh.position.set(k * 0.9, 0.55, 0.2); wh.rotation.y = Math.PI / 2; g.add(wh); for (let sp = 0; sp < 4; sp++) { const s2 = box(0.04, 0.95, 0.04, M.dark, k * 0.9, 0.55, 0.2, g); s2.rotation.x = sp * Math.PI / 4; } }
    for (const k of [-0.3, 0.3]) box(0.06, 0.06, 2.0, M.wood, k, 0.6, 2.2, g);
    for (let k = 0; k < 3; k++) cyl(0.25, 0.25, 0.5, M.canvas, -0.3 + k * 0.3, 1.05, -0.5 + k * 0.4, g, 10);
    circ.push([-29.5, 9.2, 1.5]);
  }
  { // dockside crane
    const g = new THREE.Group(); g.position.set(-11, TOWN_Y + 0.05, 1.6); root.add(g);
    box(1.6, 0.5, 1.6, M.ashlar, 0, 0.25, 0, g, 0, 0.5); cyl(0.22, 0.28, 6.5, M.dark, 0, 3.5, 0, g, 10);
    const jib = box(0.22, 0.22, 6.5, M.dark, 0, 6.3, -2.4, g); jib.rotation.x = -0.35;
    const strut = box(0.16, 0.16, 3.6, M.dark, 0, 4.6, -1.4, g); strut.rotation.x = 0.75;
    cyl(0.02, 0.02, 3.4, M.rope, 0, 6.0, -5.3, g, 4); box(0.9, 0.9, 0.9, M.wood, 0, 3.9, -5.3, g, 0.3, 0.9);
    circ.push([-11, 1.6, 1.0]);
  }
  // nets drying on poles, an anchor and a pair of old guns on the quay
  for (const u of [36, 40]) { cyl(0.06, 0.06, 2.4, M.wood, u, TOWN_Y + 1.25, 2.5, root, 6); circ.push([u, 2.5, 0.2]); }
  { const ng = new THREE.PlaneGeometry(4, 2.0, 10, 5); const p = ng.attributes.position; for (let i = 0; i < p.count; i++) p.setZ(i, Math.sin(p.getX(i) * 1.2) * 0.12 - (1 - Math.abs(p.getX(i)) / 2) * 0.3);
    ng.computeVertexNormals(); const nm = std({ map: (() => { const cvs = document.createElement('canvas'); cvs.width = cvs.height = 128; const x = cvs.getContext('2d'); x.strokeStyle = '#8a7656'; x.lineWidth = 2; for (let k = 0; k < 128; k += 8) { x.beginPath(); x.moveTo(k, 0); x.lineTo(k + 64, 128); x.stroke(); x.beginPath(); x.moveTo(k + 64, 0); x.lineTo(k, 128); x.stroke(); } const t = new THREE.CanvasTexture(cvs); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(3, 2); return t; })(), alphaTest: 0.3, transparent: false, side: THREE.DoubleSide, roughness: 1 });
    nm.map.image.getContext('2d'); const net = addM(ng, nm, 38, TOWN_Y + 1.4, 2.5, root, false); net.userData.dyn = true; }
  for (const u of [-46, 47]) { const gun = cyl(0.22, 0.3, 2.4, M.iron, u, TOWN_Y + 0.6, 1.0, root, 12); gun.rotation.x = Math.PI / 2 - 0.1; box(0.9, 0.4, 1.4, M.dark, u, TOWN_Y + 0.25, 1.5); circ.push([u, 1.3, 0.9]); }
  for (const u of [-30, -6, 6, 18, 34, 48]) lampPost(u, 9.6);

  /* ---------- main street and market square ---------- */
  const SQ = { w0: 30, w1: 56, u: 20 };
  building({ u: -12.5, w: 27, width: 9, depth: 8, floors: 2, face: 'east', tint: tints[5] });
  building({ u: 12.5, w: 27, width: 9, depth: 8, floors: 2, face: 'west', tint: tints[7], balcony: true });
  building({ u: -26, w: 34, width: 10, depth: 9, floors: 3, face: 'east', tint: tints[1], balcony: true });
  building({ u: -26, w: 46, width: 9, depth: 9, floors: 2, face: 'east', style: 'timber', tint: 0xf0e8d8 });
  building({ u: -26, w: 56, width: 9, depth: 9, floors: 2, face: 'east', tint: tints[8] });
  building({ u: 26, w: 34, width: 10, depth: 9, floors: 2, face: 'west', tint: tints[0] });
  building({ u: 26, w: 45, width: 9, depth: 9, floors: 3, face: 'west', tint: tints[4], balcony: true });
  building({ u: 26, w: 56, width: 9, depth: 9, floors: 2, face: 'west', style: 'stone' });
  // church closing the square, with a bell tower
  {
    const ch = building({ u: 0, w: 70, width: 14, depth: 18, floors: 3, face: 'quay', style: 'stone', church: true });
    const g = ch.g, tw = 4.6, th = ch.top + 9;
    const tx = 14 / 2 + tw / 2 - 0.4, tzz = ch.ft - tw / 2 - 0.4;
    box(tw, th + 1, tw, M.ashlar, tx, (th + 1) / 2 - 1, tzz, g, 0, 0.25);
    for (const k of [-1, 1]) { box(0.3, 2.6, 1.6, M.dark, tx + k * (tw / 2 + 0.01), th - 1.6, tzz, g); box(1.6, 2.6, 0.3, M.dark, tx, th - 1.6, tzz + k * (tw / 2 + 0.01), g); }
    box(tw + 0.3, 0.3, tw + 0.3, M.stone, tx, th + 0.1, tzz, g, 0, 0.3);
    const sp = addM(new THREE.ConeGeometry(tw * 0.78, 7, 4), M.roof, tx, th + 0.22 + 3.5, tzz, g); sp.rotation.y = Math.PI / 4;
    cyl(0.05, 0.05, 1.6, M.iron, tx, th + 7.8, tzz, g, 6); box(0.8, 0.06, 0.06, M.iron, tx, th + 8.1, tzz, g);
    const cg = new THREE.CircleGeometry(1.0, 20); addM(cg, std({ color: 0xf0ead8, roughness: 0.6 }), tx, th - 4.5, tzz + tw / 2 + 0.03, g, false);
    col(-tx - tw / 2 - 0.2, -tx + tw / 2 + 0.2, 70 - tzz - tw / 2 - 0.2, 70 - tzz + tw / 2 + 0.2);
    const rose = new THREE.CircleGeometry(1.3, 24); addM(rose, M.glass, 0, ch.top - 2.2, ch.ft + 0.02, g, false);
  }
  // market stalls
  const stall = (u, w, ry, cols2, goods, keeperName, greet) => {
    const g = new THREE.Group(); g.position.set(u, TOWN_Y + 0.05, w); g.rotation.y = ry; root.add(g);
    for (const x of [-1.4, 1.4]) for (const z of [-0.9, 0.9]) box(0.1, 2.5, 0.1, M.wood, x, 1.25, z, g);
    box(3.0, 0.9, 1.1, M.wood, 0, 0.45, 0.35, g, 0, 0.6); box(3.1, 0.06, 1.25, M.dark, 0, 0.92, 0.35, g);
    const am = std({ map: TX.awningTexture(cols2[0], cols2[1]), side: THREE.DoubleSide, roughness: 0.95 });
    const aw = addM(new THREE.PlaneGeometry(3.4, 2.4, 6, 2), am, 0, 2.6, 0, g, true); aw.rotation.x = -Math.PI / 2 + 0.25;
    for (const k of [-1, 1]) { const fr = addM(new THREE.PlaneGeometry(3.4, 0.3), am, 0, 2.18, k * 1.18, g); fr.rotation.y = k > 0 ? 0 : Math.PI; fr.position.y = k > 0 ? 2.15 : 2.75; }
    goods(g);
    const keeper = buildPerson({ town: true, apron: true }); keeper.g.position.set(0, 0, -0.75); g.add(keeper.g); dyn.push(keeper.g);
    const kp = new THREE.Vector3(0, 0, 1.4).applyAxisAngle(new THREE.Vector3(0, 1, 0), ry);
    T.folk.push({ c: keeper, mode: 'idle', still: true });
    const ex = Math.abs(Math.sin(ry)) > 0.5 ? [1.25, 1.65] : [1.65, 1.25];
    col(u - ex[0], u + ex[0], w - ex[1], w + ex[1]);
    T.shops.push({ name: keeperName, tab: 'supplies', u: u + kp.x, w: w + kp.z, greet });
  };
  const pile = (g, colors, r, n, x0 = 0) => { for (let k = 0; k < n; k++) { const m = addM(new THREE.SphereGeometry(r, 8, 6), std({ color: colors[k % colors.length], roughness: 0.55 }), x0 - 0.5 + (k % 5) * 0.24 + Math.random() * 0.05, 1.0 + r + Math.floor(k / 10) * r * 1.2, 0.15 + (Math.floor(k / 5) % 2) * 0.3, g, false); void m; } };
  stall(-9, 37, Math.PI / 2, ['#b8322a', '#efe6d2'], g => { pile(g, [0xd8a020, 0xc84a1a, 0x7aa030], 0.1, 20, -0.4); pile(g, [0x6a8a2a, 0x3a6a1a], 0.17, 10, 0.7); }, 'the fruit seller', 'Limes and oranges keep the scurvy away, captain.');
  stall(9, 37, -Math.PI / 2, ['#2a6a4a', '#efe6d2'], g => { for (let k = 0; k < 9; k++) { const f = addM(new THREE.SphereGeometry(0.1, 8, 6), std({ color: 0xa8b4b8, metalness: 0.4, roughness: 0.35 }), -1.1 + k * 0.27, 1.0, 0.25 + (k % 2) * 0.2, g, false); f.scale.set(3.4, 0.6, 1); f.rotation.y = 0.2; } }, 'the fishwife', 'Salted cod, packed in barrels. Keeps for weeks.');
  stall(-9, 47, Math.PI / 2, ['#c88a2a', '#efe6d2'], g => { for (let k = 0; k < 10; k++) { const b = addM(new THREE.CapsuleGeometry(0.09, 0.22, 3, 8), std({ color: 0xb47a3a, roughness: 0.85 }), -1.1 + (k % 5) * 0.4, 1.06, 0.15 + Math.floor(k / 5) * 0.35, g, false); b.rotation.z = Math.PI / 2; } for (let k = 0; k < 2; k++) barrelOn(g, 0.9 + k * 0.0, 0.35); }, 'the baker', 'Ship\'s biscuit, twice baked. It will outlast us both.');
  stall(9, 47, -Math.PI / 2, ['#5a3a7a', '#efe6d2'], g => { for (let k = 0; k < 6; k++) { const b = addM(new THREE.CylinderGeometry(0.12, 0.12, 0.9, 10), std({ color: [0x8a2a2a, 0x2a4a7a, 0xd8c8a0, 0x4a6a3a, 0x7a5a2a, 0xe8e0d0][k], roughness: 0.95 }), -1.0 + k * 0.4, 1.08, 0.35, g, false); b.rotation.x = Math.PI / 2; } }, 'the cloth merchant', 'Sailcloth and twine. Your crew will want these.');
  function barrelOn(g, x, z) { const b = addM(new THREE.CylinderGeometry(0.22, 0.22, 0.4, 10), M.wood, x, 1.15, z, g, false); void b; }
  // fountain in the middle of the square
  {
    const fu = 0, fw = 42, y = TOWN_Y + 0.05;
    const basin = cyl(3.2, 3.4, 0.8, M.ashlar, fu, y + 0.4, fw, root, 8); basin.rotation.y = Math.PI / 8;
    const inner = cyl(2.85, 2.85, 0.05, M.water, fu, y + 0.62, fw, root, 24); void inner;
    cyl(0.45, 0.6, 2.2, M.ashlar, fu, y + 1.3, fw, root, 8); cyl(1.2, 0.35, 0.4, M.ashlar, fu, y + 2.5, fw, root, 12);
    cyl(0.25, 0.35, 0.9, M.ashlar, fu, y + 3.1, fw, root, 8); addM(new THREE.SphereGeometry(0.32, 10, 8), M.ashlar, fu, y + 3.7, fw);
    circ.push([fu, fw, 3.6]);
    T.fountain = new THREE.Vector3(fu, y + 2.7, fw);
  }
  for (const [u, w] of [[-17, 33.5], [17, 33.5], [-17, 54], [17, 54], [-4, 20], [4, 26]]) lampPost(u, w);
  for (const [u, w, r] of [[-4, 42, Math.PI / 2], [4, 42, -Math.PI / 2]]) void [u, w, r];
  bench(-4.4, 37.8, 0.6); bench(4.4, 46.2, Math.PI + 0.6);
  // harbor flag on the quay
  {
    cyl(0.1, 0.14, 12, M.wood, -6, TOWN_Y + 6, 3.5, root, 8); cyl(0.4, 0.5, 0.6, M.ashlar, -6, TOWN_Y + 0.3, 3.5, root, 8); circ.push([-6, 3.5, 0.5]);
    const flag = new THREE.Mesh(new THREE.PlaneGeometry(3.4, 2.2, 8, 4).translate(1.75, 0, 0), std({ map: TX.flagTexture(false), side: THREE.DoubleSide, roughness: 0.9 }));
    const fp = new THREE.Vector3(-6, TOWN_Y + 11.0, 3.5); root.updateMatrixWorld(true); root.localToWorld(fp); flag.position.copy(fp); scene.add(flag); I.flag = flag;
  }
  // moored merchant boats in the harbor
  const boatMat = std({ color: 0x355f86, side: THREE.DoubleSide, roughness: 0.7 });
  for (const [u, w, r] of [[-22, -6, 0.3], [-26, -9, -0.2], [28, -7, 1.4], [-40, -5, 0.1]]) { const b = buildBoat(4.4, 1.6, 0.62, boatMat, M.wood, M.wood); const g = new THREE.Group(); g.add(b); b.position.y = -0.3; g.position.set(u, 0, w); g.rotation.y = r; root.add(g); g.updateMatrixWorld(true); const wp = new THREE.Vector3(); g.getWorldPosition(wp); I.boats.push({ g: wrapWorld(g), x: wp.x, z: wp.z, ph: Math.random() * 10 }); }
  function wrapWorld(g) { g.userData.dyn = true; return g; }

  /* ---------- townsfolk ---------- */
  // walking network (town-local): quay promenade, main street, square ring, pier
  const N = {
    q0: [-46, 6], q1: [-34, 6.5], q2: [-22, 6.5], q3: [-11, 6.5], q4: [0, 6], q5: [11, 6.5], q6: [22, 6.5], q7: [34, 6.5], q8: [46, 6],
    s0: [0, 14], s1: [0, 30], a: [-15, 34], b: [15, 34], cc: [15, 53], d: [-15, 53], e: [0, 57], p0: [0, -3], p1: [0.5, -24], p2: [0, -44],
  };
  const E = [['q0', 'q1'], ['q1', 'q2'], ['q2', 'q3'], ['q3', 'q4'], ['q4', 'q5'], ['q5', 'q6'], ['q6', 'q7'], ['q7', 'q8'], ['q4', 's0'], ['s0', 's1'], ['s1', 'a'], ['s1', 'b'], ['a', 'd'], ['b', 'cc'], ['cc', 'e'], ['d', 'e'], ['q4', 'p0'], ['p0', 'p1'], ['p1', 'p2']];
  const nb = {}; for (const [x, y] of E) { (nb[x] = nb[x] || []).push(y); (nb[y] = nb[y] || []).push(x); }
  const keys = Object.keys(N).filter(k => !k.startsWith('p'));
  for (let k = 0; k < 18; k++) {
    const c = buildPerson({ town: true }); root.add(c.g); dyn.push(c.g);
    const at = keys[Math.floor(Math.random() * keys.length)];
    const f = { c, at, to: nb[at][0], prev: null, off: (Math.random() - 0.5) * 1.6, wait: Math.random() * 4, speed: 0.9 + Math.random() * 0.4, mode: 'stroll' };
    c.g.position.set(N[at][0] + f.off, 0, N[at][1]); f.c.speed = f.speed;
    T.folk.push(f);
  }
  // a few people standing about chatting
  for (const [u, w, ry] of [[-6, 50, 0.8], [-4.9, 51.2, -2.3], [24, 9.0, 3.0], [37, 7.5, 1.5], [-30, 8, -1.2]]) { const c = buildPerson({ town: true }); c.g.position.set(u, gh(u, w), w); c.g.rotation.y = ry; root.add(c.g); dyn.push(c.g); T.folk.push({ c, mode: 'talk', still: true }); circ.push([u, w, 0.4]); }
  // shopkeepers at their doors (stall keepers were added with the stalls)
  for (const sh of T.shops) if (sh.tab !== 'supplies' || sh.name === 'the chandler') {
    const c = buildPerson({ town: true, woman: false, apron: sh.name !== 'the tavern keeper' }); const u = sh.u, w = sh.w + 1.2;
    c.g.position.set(u, Math.max(TOWN_Y + 0.05, gh(u, w)), w); c.g.rotation.y = Math.PI; root.add(c.g); dyn.push(c.g); T.folk.push({ c, mode: 'idle', still: true }); circ.push([u, w, 0.4]); sh.keeper = c;
  }

  const groundY = (u, w) => {
    let y = Math.max(gh(u, w), u > -QL / 2 && u < QL / 2 && w > -0.2 && w < 65 ? TOWN_Y + 0.05 : -99);
    for (const [u0, u1, w0, w1, py] of T.platforms) if (u > u0 && u < u1 && w > w0 && w < w1) y = Math.max(y, py);
    return y;
  };
  T.groundY = groundY;

  T.update = (dt, t, camW) => {
    const lp = root.worldToLocal(camW.clone());
    if (Math.hypot(lp.x, lp.z) > 420) return;
    for (const f of T.folk) {
      if (f.still) { animatePerson(f.c, dt, t, f.mode || 'idle'); continue; }
      const g = f.c.g;
      if (f.wait > 0) { f.wait -= dt; animatePerson(f.c, dt, t, 'idle'); g.position.y = groundY(g.position.x, g.position.z); continue; }
      const [tx, tw] = N[f.to], ox = tx + f.off, dx = ox - g.position.x, dz = tw - g.position.z, d = Math.hypot(dx, dz);
      if (d < 0.4) {
        f.prev = f.at; f.at = f.to; const opts = nb[f.at].filter(n => n !== f.prev); f.to = (opts.length ? opts : nb[f.at])[Math.floor(Math.random() * (opts.length || nb[f.at].length))];
        if (Math.random() < 0.35) f.wait = 2 + Math.random() * 5;
        continue;
      }
      const sp = f.speed; g.position.x += dx / d * sp * dt; g.position.z += dz / d * sp * dt;
      const want = Math.atan2(dx, dz); g.rotation.y += Math.atan2(Math.sin(want - g.rotation.y), Math.cos(want - g.rotation.y)) * clamp(dt * 5, 0, 1);
      f.c.speed = sp; animatePerson(f.c, dt, t, 'stroll');
      g.position.y = groundY(g.position.x, g.position.z) + f.c.lift;
    }
  };
  T.dynCircles = () => T.folk.filter(f => !f.still).map(f => [f.c.g.position.x, f.c.g.position.z, 0.35]);

  // ship's berth alongside the pier, bow pointing out to sea
  const mp = new THREE.Vector3(MOOR.u, 0, MOOR.w); root.updateMatrixWorld(true); root.localToWorld(mp);
  T.moor = { x: mp.x, z: mp.z, h: Math.atan2(c, s) };
  I.dockX = mp.x; I.dockZ = mp.z;
  T.gangPier = new THREE.Vector3(3.05, PIER_Y + 0.02, MOOR.w);
  // gangway plank with rope hand-lines, re-posed every frame between the pier and the ship's rail
  T.gangway = new THREE.Group(); scene.add(T.gangway);
  { const gw = new THREE.Mesh(boxGeo(1.0, 0.1, 1, 0.4), M.deck); gw.castShadow = gw.receiveShadow = true; T.gangway.add(gw); T.gangwayPlank = gw;
    for (const k of [-0.5, 0.5]) { const r = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 1, 4), M.rope); r.rotation.x = Math.PI / 2; r.position.set(k, 0.8, 0); T.gangway.add(r); } }
  T.placeGangway = (shipPoint, visible) => {
    T.gangway.visible = visible; if (!visible) return;
    const a2 = T.gangPier.clone(); root.localToWorld(a2);
    const d = shipPoint.clone().sub(a2), L = d.length();
    T.gangway.position.copy(a2).addScaledVector(d, 0.5); T.gangway.lookAt(shipPoint); T.gangway.scale.set(1, 1, L);
  };

  for (const g of dyn) g.userData.dyn = true;
  if (!globalThis.__noMerge) mergeStatic(root);
  return T;
}

// merge every static mesh under root into one mesh per material
function mergeStatic(root) {
  root.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(root.matrixWorld).invert(), byMat = new Map(), kill = [];
  root.traverse(o => {
    if (o.userData.dyn) return 'skip';
    if (!o.isMesh || Array.isArray(o.material)) return;
    let p = o.parent, dynP = false; while (p && p !== root) { if (p.userData.dyn) dynP = true; p = p.parent; }
    if (dynP) return;
    const g = (o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone());
    for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k);
    if (!g.attributes.uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
    if (!g.attributes.normal) g.computeVertexNormals();
    g.clearGroups(); g.applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, o.matrixWorld));
    const key = o.material.uuid + (o.castShadow ? 's' : 'n');
    if (!byMat.has(key)) byMat.set(key, { mat: o.material, shadow: o.castShadow, list: [] });
    byMat.get(key).list.push(g); kill.push(o);
  });
  const dynKeep = new Set();
  // dyn groups hold people/boats: protect their subtrees from removal
  root.traverse(o => { if (o.userData.dyn) o.traverse(c => dynKeep.add(c)); });
  for (const o of kill) if (!dynKeep.has(o)) o.parent.remove(o);
  for (const { mat, shadow, list } of byMat.values()) {
    const m = new THREE.Mesh(mergeGeometries(list), mat); m.castShadow = shadow; m.receiveShadow = true; root.add(m);
  }
  // drop empty groups left behind
  const empties = []; root.traverse(o => { if (o !== root && o.type === 'Group' && !o.userData.dyn && o.children.length === 0) empties.push(o); });
  for (const o of empties) o.parent && o.parent.remove(o);
}

/* ---------- walking ashore ---------- */
export function createWalker(T) {
  const st = { on: false, tp: false, x: 0, z: -20, y: PIER_Y, yaw: 0, pitch: -0.05, vx: 0, vz: 0, speed: 0, bob: 0, air: 0, vy: 0, crouch: 0, dip: 0, dipV: 0, roll: 0, jumpBuf: 0 };
  let onJump = null, onLand = null;
  const avatar = buildPerson({ captain: true }); avatar.g.visible = false; T.root.add(avatar.g);
  let onStep = null, lastStep = 0;
  const push = (x, z) => {
    for (const [x0, x1, z0, z1] of T.cols) {
      const ex0 = x0 - RAD, ex1 = x1 + RAD, ez0 = z0 - RAD, ez1 = z1 + RAD;
      if (x > ex0 && x < ex1 && z > ez0 && z < ez1) { const d0 = x - ex0, d1 = ex1 - x, d2 = z - ez0, d3 = ez1 - z, m = Math.min(d0, d1, d2, d3); if (m === d0) x = ex0; else if (m === d1) x = ex1; else if (m === d2) z = ez0; else z = ez1; }
    }
    for (const [cx, cz, r] of [...T.circ, ...T.dynCircles()]) { const dx = x - cx, dz = z - cz, d = Math.hypot(dx, dz), m = r + RAD; if (d < m && d > 1e-4) { x = cx + dx / d * m; z = cz + dz / d * m; } }
    return [x, z];
  };
  function enter(u, w, yaw) { st.air = st.vy = st.dip = st.dipV = 0; st.on = true; st.x = u; st.z = w; st.y = T.groundY(u, w); st.yaw = yaw; st.pitch = -0.05; st.vx = st.vz = 0; }
  function update(dt, fwd, strafe, run, jump = false, crouch = false) {
    st.crouch = lerp(st.crouch, crouch ? 1 : 0, clamp(dt * 9, 0, 1));
    const sp = (run && !crouch ? 4.8 : 1.9) * (1 - st.crouch * 0.45), len = Math.hypot(fwd, strafe) || 1, sy = Math.sin(st.yaw), cy = Math.cos(st.yaw);
    const tvx = (sy * fwd - cy * strafe) / len * sp, tvz = (cy * fwd + sy * strafe) / len * sp;
    const grounded = st.air <= 0.001 && st.vy <= 0;
    const k = clamp(dt * (grounded ? (fwd || strafe ? 8 : 10) : 1.5), 0, 1); st.vx = lerp(st.vx, tvx, k); st.vz = lerp(st.vz, tvz, k);
    let nx = st.x + st.vx * dt, nz = st.z + st.vz * dt;
    [nx, nz] = push(nx, nz);
    const g0 = T.groundY(st.x, st.z), g1 = T.groundY(nx, nz), mv = Math.hypot(nx - st.x, nz - st.z);
    const climb = 0.35 + mv * 0.9 + st.air; if (g1 < 0.9 || (g1 - g0) > climb) { // the sea, or too steep to climb: try sliding along one axis
      const ga = T.groundY(nx, st.z), gb = T.groundY(st.x, nz);
      if (ga >= 0.9 && ga - g0 <= climb) nz = st.z; else if (gb >= 0.9 && gb - g0 <= climb) nx = st.x; else { nx = st.x; nz = st.z; }
    }
    const moved = Math.hypot(nx - st.x, nz - st.z); st.x = nx; st.z = nz;
    const gy = T.groundY(st.x, st.z), prevY = st.y;
    st.y = lerp(st.y, gy, clamp(dt * 12, 0, 1));
    if (grounded && prevY - gy > 0.6) { st.air = prevY - gy; st.y = gy; }     // stepping off an edge: fall instead of gliding down
    st.speed = moved / Math.max(dt, 1e-4); if (moved < Math.hypot(st.vx, st.vz) * dt * 0.3) { st.vx *= 0.5; st.vz *= 0.5; }
    if (jump) st.jumpBuf = 0.15; else st.jumpBuf = Math.max(0, st.jumpBuf - dt);
    if (st.jumpBuf > 0 && grounded && st.crouch < 0.5) { st.vy = JUMP_V; st.jumpBuf = 0; onJump && onJump(); }
    if (st.air > 0 || st.vy > 0) {
      st.vy -= 9.8 * dt; st.air += st.vy * dt;
      if (st.air <= 0) { const imp = clamp(-st.vy / 6, 0, 1); st.air = 0; st.vy = 0; st.dipV -= imp * 1.6; onLand && onLand(imp); avatar.land = imp; }
    }
    st.dipV += (-60 * st.dip - 11 * st.dipV) * dt; st.dip += st.dipV * dt;
    st.roll = lerp(st.roll, -strafe * 0.02 * Math.min(1, st.speed / 2), clamp(dt * 5, 0, 1));
    if (grounded) st.bob += moved * 3.2;
    const n = Math.floor(st.bob / Math.PI); if (n !== lastStep) { lastStep = n; onStep && onStep(false, run); }
    // your captain, seen in third person
    const fp = !st.tp; avatar.g.visible = true; avatar.head.visible = !fp; avatar.shoulders.visible = !fp; avatar.arms.forEach(a => { a.visible = true; }); // first person: your own body and legs below you
    avatar.g.position.set(st.x - (fp ? Math.sin(st.yaw) * (0.15 + st.crouch * 0.2) : 0), st.y, st.z - (fp ? Math.cos(st.yaw) * (0.15 + st.crouch * 0.2) : 0));
    const want = fp ? st.yaw : st.speed > 0.15 ? Math.atan2(st.vx, st.vz) : st.yaw;
    avatar.g.rotation.y += Math.atan2(Math.sin(want - avatar.g.rotation.y), Math.cos(want - avatar.g.rotation.y)) * clamp(dt * 8, 0, 1);
    avatar.speed = st.air > 0.01 ? 0 : st.speed; { const va = Math.atan2(st.vx, st.vz) - avatar.g.rotation.y; avatar.moveAng = Math.atan2(Math.sin(va), Math.cos(va)); } avatar.air = st.air; avatar.crouch = st.crouch;
    animatePerson(avatar, dt, performance.now() / 1000, avatar.speed > 0.15 ? 'stroll' : 'idle');
    avatar.g.position.y = st.y + st.air + avatar.lift;
  }
  const q = new THREE.Quaternion(), e = new THREE.Euler(0, 0, 0, 'YXZ'), v = new THREE.Vector3(), hv = new THREE.Vector3();
  function placeCamera(camera) {
    T.root.updateMatrixWorld(true);
    if (st.tp) {
      const dist = 3.6, cp = Math.cos(st.pitch);
      let bx = st.x - Math.sin(st.yaw) * dist * cp, bz = st.z - Math.cos(st.yaw) * dist * cp, by = st.y + st.air * 0.6 + 1.8 + Math.sin(-st.pitch) * dist * 0.6 + 0.3;
      // keep the camera out of walls: pull it in until it is clear
      for (let k = 0; k < 6; k++) { if (!T.cols.some(([x0, x1, z0, z1]) => bx > x0 - 0.2 && bx < x1 + 0.2 && bz > z0 - 0.2 && bz < z1 + 0.2)) break; bx = lerp(bx, st.x, 0.3); bz = lerp(bz, st.z, 0.3); }
      by = Math.max(by, T.groundY(bx, bz) + 0.6);
      v.set(bx, by, bz); T.root.localToWorld(v); camera.position.copy(v);
      hv.set(st.x, st.y + st.air * 0.8 + 1.6 - st.crouch * 0.45, st.z); T.root.localToWorld(hv); camera.up.set(0, 1, 0); camera.lookAt(hv); return;
    }
    const a = clamp(st.speed / 2.2, 0, 1.8) * (st.air > 0.01 ? 0 : 1), sb = Math.sin(st.bob);
    const eye = lerp(EYE, 1.08, st.crouch) + st.air + st.dip * 0.12 - (1 - Math.abs(Math.cos(st.bob))) * 0.045 * a;
    v.set(st.x + Math.cos(st.yaw) * sb * 0.025 * a, st.y + eye, st.z - Math.sin(st.yaw) * sb * 0.025 * a); T.root.localToWorld(v); camera.position.copy(v);
    T.root.getWorldQuaternion(q); e.set(st.pitch + st.dip * 0.05, st.yaw + Math.PI, st.roll + sb * 0.006 * a); camera.quaternion.copy(q).multiply(new THREE.Quaternion().setFromEuler(e));
  }
  const near = () => {
    let best = null, bd = 3.0;
    for (const s of T.shops) { const d = Math.hypot(s.u - st.x, s.w - st.z); if (d < bd) { bd = d; best = s; } }
    return best;
  };
  const nearGangway = () => Math.hypot(T.gangPier.x - st.x, T.gangPier.z - st.z) < 3.2;
  return { st, avatar, enter, update, placeCamera, near, nearGangway, set onStep(f) { onStep = f; }, set onJump(f) { onJump = f; }, set onLand(f) { onLand = f; }, look(dx, dy) { st.yaw -= dx; st.yaw -= Math.round(st.yaw / (Math.PI * 2)) * Math.PI * 2; st.pitch = clamp(st.pitch - dy, -1.4, 1.4); }, worldPos(out) { out.set(st.x, st.y, st.z); T.root.localToWorld(out); return out; } };
}
