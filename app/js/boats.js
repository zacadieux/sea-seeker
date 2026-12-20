// Small open boats (ship's boats, harbour rowboats): a lofted clinker hull with gunwale, keel, thwarts and oars.
import * as THREE from 'three';

function hullGeo(L, B, D) {
  const NT = 24, NS = 9, pos = [], uv = [], idx = [], cols = NS * 2 - 1;
  const half = t => B / 2 * (t < 0.5 ? 0.62 + 0.38 * Math.sin(t / 0.5 * Math.PI / 2) : Math.pow(Math.max(0, 1 - ((t - 0.5) / 0.5) ** 2), 0.6));
  const sheer = t => D + 0.12 * (1 - t) ** 3 + 0.25 * t ** 4;
  for (let i = 0; i <= NT; i++) {
    const t = i / NT, b = half(t), sh = sheer(t), z = (t - 0.5) * L, keel = D * (1 - 0.6 * Math.max(0, t - 0.8) / 0.2);
    for (let j = 0; j < cols; j++) {
      const s = j < NS - 1 ? -1 : 1, u = Math.abs(j - (NS - 1)) / (NS - 1);
      const x = s * b * Math.pow(Math.sin(u * Math.PI / 2), 0.7), y = -keel * Math.pow(Math.cos(u * Math.PI / 2), 1.3) + (sh - D) * Math.sin(u * Math.PI / 2);
      pos.push(x, y, z); uv.push(t * 4, u * 3);
    }
  }
  for (let i = 0; i < NT; i++) for (let j = 0; j < cols - 1; j++) { const a = i * cols + j, b = a + 1, c = a + cols, d = c + 1; idx.push(a, b, c, b, d, c); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals();
  return { g, half, sheer };
}
const cache = {};
// returns a Group with its bottom (keel) at y = 0
export function buildBoat(L, B, D, hullMat, trimMat, oarMat, oars = true) {
  const key = [L, B, D].join(); const H = cache[key] || (cache[key] = hullGeo(L, B, D));
  const g = new THREE.Group();
  const add = (geo, mat, x, y, z, shadow = true) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = shadow; m.receiveShadow = true; g.add(m); return m; };
  add(H.g, hullMat, 0, D, 0);
  // gunwale rails
  for (const s of [-1, 1]) { const pts = []; for (let i = 0; i <= 16; i++) { const t = i / 16; pts.push(new THREE.Vector3(s * H.half(t) * 0.99, H.sheer(t) + 0.02, (t - 0.5) * L)); } add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 32, 0.045, 5), trimMat, 0, 0, 0); }
  // transom board, keel, thwarts, bottom boards
  const ts = new THREE.Shape(); const hb = H.half(0); ts.moveTo(-hb, D); ts.lineTo(hb, D); ts.lineTo(hb * 0.45, D * 0.35); ts.lineTo(0, 0.02); ts.lineTo(-hb * 0.45, D * 0.35); ts.closePath();
  add(new THREE.ShapeGeometry(ts), trimMat, 0, H.sheer(0) - D, -L / 2 + 0.01).material.side = THREE.DoubleSide;
  add(new THREE.BoxGeometry(0.08, 0.1, L * 0.96), trimMat, 0, 0.0, 0.02);
  for (const t of [0.28, 0.5, 0.7]) add(new THREE.BoxGeometry(H.half(t) * 1.9, 0.05, 0.24), trimMat, 0, D * 0.78, (t - 0.5) * L, false);
  add(new THREE.BoxGeometry(B * 0.45, 0.03, L * 0.6), trimMat, 0, D * 0.25, 0, false);
  if (oars) for (const s of [-1, 1]) { const o = add(new THREE.CylinderGeometry(0.03, 0.03, L * 0.75, 5), oarMat, s * 0.35, D * 0.85, 0.1, false); o.rotation.x = Math.PI / 2; o.rotation.z = s * 0.06; const bl = add(new THREE.BoxGeometry(0.14, 0.02, 0.55), oarMat, s * 0.38, D * 0.85, 0.1 + L * 0.33, false); void bl; }
  return g;
}
