// Merge a subtree's static meshes into one mesh per material, to cut draw calls.
// Anything marked userData.dyn (and everything under it) is left alone: it moves, animates or toggles.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export function mergeStatic(root) {
  let nMerged = 0;
  root.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(root.matrixWorld).invert(), byMat = new Map(), kill = [];
  root.traverse(o => {
    if (o.userData.dyn) return 'skip';
    if (!o.isMesh || o.isInstancedMesh || o.isSkinnedMesh || Array.isArray(o.material)) return;
    let p = o.parent, dynP = !o.visible; while (p && p !== root) { if (p.userData.dyn || !p.visible) dynP = true; p = p.parent; }
    if (dynP) return;
    const g = (o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone());
    const keep = o.material.vertexColors ? ['position', 'normal', 'uv', 'color'] : ['position', 'normal', 'uv'];
    for (const k of Object.keys(g.attributes)) if (!keep.includes(k)) g.deleteAttribute(k);
    if (!g.attributes.uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
    if (!g.attributes.normal) g.computeVertexNormals();
    g.clearGroups(); g.applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, o.matrixWorld));
    const key = o.material.uuid + (o.castShadow ? 's' : 'n') + (o.receiveShadow ? 'r' : '') + (g.attributes.color ? 'c' : '');
    if (!byMat.has(key)) byMat.set(key, { mat: o.material, shadow: o.castShadow, list: [] });
    byMat.get(key).list.push(g); kill.push(o);
  });
  const dynKeep = new Set();
  // dyn groups hold people/boats: protect their subtrees from removal
  root.traverse(o => { if (o.userData.dyn) o.traverse(c => dynKeep.add(c)); });
  for (const o of kill) if (!dynKeep.has(o)) o.parent.remove(o);
  for (const { mat, shadow, list } of byMat.values()) {
    const m = new THREE.Mesh(mergeGeometries(list), mat); m.castShadow = shadow; m.receiveShadow = true; root.add(m); nMerged++;
  }
  // drop empty groups left behind
  const empties = []; root.traverse(o => { if (o !== root && o.type === 'Group' && !o.userData.dyn && o.children.length === 0) empties.push(o); });
  for (const o of empties) o.parent && o.parent.remove(o);
  return { removed: kill.length, merged: nMerged };
}
