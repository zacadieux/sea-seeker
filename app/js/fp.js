// First-person walking on the player's ship: deck and lower deck, linked by the companionway stair.
import * as THREE from 'three';
import { clamp, lerp } from './state.js';
import { SHIP_L, tz, deckY, floorY, tOfZ, hullHalf, HATCH, LOWER } from './ship.js';

const EYE = 1.62, EYE_CROUCH = 1.08, RAD = 0.3, G = 9.8, JUMP_V = 4.1;
export function createFP(S) {
  const za = tz(HATCH.t0), zb = tz(HATCH.t1);
  const ramp = z => { const k = clamp((z - za) / (zb - za), 0, 1), t = tOfZ(z); return floorY(t) + (deckY(t) - floorY(t)) * k; };
  const inHatch = (x, z) => Math.abs(x) < HATCH.hw && z > za && z < zb;
  // deck obstacles: masts, hatches, capstan, wheel, guns, barrels
  const deckBlocks = [...S.interior.blocks.deck, ...S.deckBlocks.filter(b => b !== S.deckBlocks.companion)];
  const st = { on: false, tp: false, x: 0, z: tz(0.085), y: deckY(0.085), upper: true, yaw: 0, pitch: -0.05, bob: 0, below: 0, vx: 0, vz: 0, speed: 0, air: 0, vy: 0, crouch: 0, dip: 0, dipV: 0, roll: 0, jumpBuf: 0 };
  let onJump = null, onLand = null;
  let onStep = null, lastStep = 0;

  function enter() { st.air = st.vy = st.dip = st.dipV = 0; st.on = true; st.x = 0; st.z = tz(0.085); st.upper = true; st.y = deckY(0.085); st.yaw = 0; st.pitch = -0.05; }
  function push(x, z, list) {
    for (const [x0, x1, z0, z1] of list) {
      const ex0 = x0 - RAD, ex1 = x1 + RAD, ez0 = z0 - RAD, ez1 = z1 + RAD;
      if (x > ex0 && x < ex1 && z > ez0 && z < ez1) {
        const dx0 = x - ex0, dx1 = ex1 - x, dz0 = z - ez0, dz1 = ez1 - z, m = Math.min(dx0, dx1, dz0, dz1);
        if (m === dx0) x = ex0; else if (m === dx1) x = ex1; else if (m === dz0) z = ez0; else z = ez1;
      }
    }
    return [x, z];
  }
  function bounds(x, z, upper) {
    if (upper) { z = clamp(z, tz(0.03), tz(0.95)); const t = tOfZ(z); x = clamp(x, -(hullHalf(t, deckY(t)) - 0.45), hullHalf(t, deckY(t)) - 0.45); }
    else { z = clamp(z, tz(LOWER.t0 + 0.012), tz(LOWER.t1 - 0.012)); const t = tOfZ(z), y = floorY(t) + 0.4; x = clamp(x, -(hullHalf(t, y) - 0.45), hullHalf(t, y) - 0.45); }
    return [x, z];
  }
  // move with input (fwd, strafe in -1..1), returns nothing; keeps st.x/z/y consistent
  function update(dt, fwd, strafe, run, roll = 0, jump = false, crouch = false) {
    // velocity eases toward the input (no instant starts/stops); a heeling deck pushes you downhill a little
    st.crouch = lerp(st.crouch, crouch ? 1 : 0, clamp(dt * 9, 0, 1));
    const sp = (run && !crouch ? 4.6 : 1.9) * (1 - st.crouch * 0.45), len = Math.hypot(fwd, strafe) || 1;
    const sy = Math.sin(st.yaw), cy = Math.cos(st.yaw);
    let tvx = (sy * fwd - cy * strafe) / len * sp, tvz = (cy * fwd + sy * strafe) / len * sp;
    if (st.upper && Math.abs(roll) > 0.06) tvx -= Math.sin(roll) * 2.2 * (fwd || strafe ? 0.4 : 1);
    const grounded = st.air <= 0.001 && st.vy <= 0;
    const k = clamp(dt * (grounded ? (fwd || strafe ? 8 : 10) : 1.5), 0, 1); st.vx = lerp(st.vx, tvx, k); st.vz = lerp(st.vz, tvz, k);
    let nx = st.x + st.vx * dt, nz = st.z + st.vz * dt;
    const wasIn = inHatch(st.x, st.z);
    if (inHatch(nx, nz)) {
      // on the stair: walls left and right, the deck opening only forward, the lower deck only aft and to the sides
      const yr = ramp(nz), mid = (ramp(za) + ramp(zb)) / 2;
      if (!wasIn && st.upper && st.z < zb) { nx = st.x; nz = st.z; }          // stepped in over the coaming
      else if (!wasIn && !st.upper && (yr > ramp(za) + 0.7 || st.z >= zb)) { nx = st.x; nz = st.z; } // under the high steps
      else { st.upper = yr > mid; }
    } else if (wasIn) {
      const yr = ramp(st.z), mid = (ramp(za) + ramp(zb)) / 2;
      if (yr > mid && nz < zb) { nx = clamp(nx, -HATCH.hw + 0.01, HATCH.hw - 0.01); nz = Math.max(nz, za + 0.01); if (!inHatch(nx, nz)) { nx = st.x; nz = st.z; } }
      else st.upper = yr > mid;
    }
    if (!inHatch(nx, nz)) {
      [nx, nz] = push(nx, nz, st.upper ? deckBlocks : S.interior.blocks.below);
      [nx, nz] = bounds(nx, nz, st.upper);
      if (inHatch(nx, nz)) { nx = st.x; nz = st.z; }
    }
    const moved = Math.hypot(nx - st.x, nz - st.z);
    st.x = nx; st.z = nz;
    let t = tOfZ(st.z); const ty = inHatch(st.x, st.z) ? ramp(st.z) : st.upper ? deckY(t) : floorY(t);
    st.y = lerp(st.y, ty, clamp(dt * 14, 0, 1));
    st.speed = moved / Math.max(dt, 1e-4); if (moved < Math.hypot(st.vx, st.vz) * dt * 0.3) { st.vx *= 0.5; st.vz *= 0.5; }
    // jump (buffered a moment so an early press still counts), gravity, a low ceiling below decks, landing
    if (jump) st.jumpBuf = 0.15; else st.jumpBuf = Math.max(0, st.jumpBuf - dt);
    if (st.jumpBuf > 0 && grounded && st.crouch < 0.5) { st.vy = JUMP_V * (st.below > 0.5 ? 0.6 : 1); st.jumpBuf = 0; onJump && onJump(); }
    if (st.air > 0 || st.vy > 0) {
      st.vy -= G * dt; st.air += st.vy * dt;
      const cap = st.y < deckY(t) - 1.0 ? 0.28 : 3; if (st.air > cap) { st.air = cap; st.vy = Math.min(st.vy, 0); }
      if (st.air <= 0) { const imp = clamp(-st.vy / 6, 0, 1); st.air = 0; st.vy = 0; st.dipV -= imp * 1.6; onLand && onLand(imp); }
    }
    // the eye dips and springs back after landing
    st.dipV += (-60 * st.dip - 11 * st.dipV) * dt; st.dip += st.dipV * dt;
    if (grounded) st.bob += moved * 3.2;
    const stepN = Math.floor(st.bob / Math.PI); if (stepN !== lastStep) { lastStep = stepN; onStep && onStep(st.below > 0.5, run); }
    st.roll = lerp(st.roll, -strafe * 0.02 * Math.min(1, st.speed / 2), clamp(dt * 5, 0, 1));
    t = tOfZ(st.z); st.below = lerp(st.below, st.y < deckY(t) - 1.0 ? 1 : 0, clamp(dt * 2.5, 0, 1));
  }
  const qL = new THREE.Quaternion(), eL = new THREE.Euler(0, 0, 0, 'YXZ'), qB = new THREE.Quaternion(), v = new THREE.Vector3();
  const hv = new THREE.Vector3(), cl = new THREE.Vector3(), eL2 = new THREE.Euler(), qY = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
  function placeCamera(camera) {
    S.body.updateMatrixWorld(true);
    if (st.tp) { // over-the-shoulder view of your captain
      const below = st.below > 0.5, dist = below ? 1.9 : 3.4;
      const cyw = Math.cos(st.pitch), bx = st.x - Math.sin(st.yaw) * dist * cyw, bz = st.z - Math.cos(st.yaw) * dist * cyw;
      let by = st.y + st.air * 0.6 + 1.75 + Math.sin(-st.pitch) * dist * 0.6 + 0.3;
      const tz2 = tOfZ(clamp(bz, tz(0.01), tz(0.99)));
      const lim = (below ? hullHalf(tz2, st.y + 1.2) : hullHalf(tz2, deckY(tz2)) + 3) - 0.25;
      cl.set(clamp(bx, -lim, lim), by, below ? clamp(bz, tz(LOWER.t0 + 0.01), tz(LOWER.t1 - 0.01)) : bz);
      if (below) cl.y = Math.min(cl.y, deckY(tOfZ(cl.z)) - 0.35);
      S.body.localToWorld(cl); camera.position.copy(cl);
      hv.set(st.x, st.y + st.air * 0.8 + 1.6 - st.crouch * 0.45, st.z); S.body.localToWorld(hv); camera.up.set(0, 1, 0); camera.lookAt(hv);
      return;
    }
    // head motion: a dip at each footfall, side-to-side sway over a stride pair, gentle roll; larger when running
    const a = clamp(st.speed / 2.2, 0, 1.8) * (st.air > 0.01 ? 0 : 1), sb = Math.sin(st.bob);
    const eye = lerp(EYE, EYE_CROUCH, st.crouch) + st.air + st.dip * 0.12 - (1 - Math.abs(Math.cos(st.bob))) * 0.045 * a;
    v.set(st.x + Math.cos(st.yaw) * sb * 0.025 * a, st.y + eye, st.z - Math.sin(st.yaw) * sb * 0.025 * a); S.body.localToWorld(v); camera.position.copy(v);
    // the inner ear steadies the horizon: only part of the ship's roll and pitch reaches your view
    S.body.getWorldQuaternion(qB); eL2.setFromQuaternion(qB, 'YXZ'); qY.setFromAxisAngle(up, eL2.y); qB.slerp(qY, 0.45);
    eL.set(st.pitch + st.dip * 0.05, st.yaw + Math.PI, st.roll + sb * 0.006 * a); qL.setFromEuler(eL); camera.quaternion.copy(qB).multiply(qL);
  }
  const nearWheel = () => st.upper && Math.hypot(st.x, st.z - tz(0.1)) < 2.0;
  return { st, enter, update, placeCamera, nearWheel, set onStep(f) { onStep = f; }, set onJump(f) { onJump = f; }, set onLand(f) { onLand = f; }, look(dx, dy) { st.yaw -= dx; st.yaw -= Math.round(st.yaw / (Math.PI * 2)) * Math.PI * 2; st.pitch = clamp(st.pitch - dy, -1.4, 1.4); } };
}
