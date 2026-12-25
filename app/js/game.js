import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { TAU, clamp, lerp, smooth, angDiff, wrand, WX, clockT } from './state.js';
import { createOcean, waveH, updateSeaState, PREVAILING, SEA, gustAt } from './ocean.js';
import { createSky } from './sky.js';
import { buildIslands, islandR, WORLD, FOLIAGE, updateIslandLOD } from './islands.js';
import { buildShip, animateShip, animatePerson, setCrew, setGuns, SHIP_L, SHIP_B, hullHalf, deckY, tz } from './ship.js';
import { buildTown, createWalker, MOOR } from './town.js';
import * as TX from './textures.js';
import { createFP } from './fp.js';

const $ = id => document.getElementById(id);
const R = Math.random, V3 = THREE.Vector3;

/* ---------------- settings ---------------- */
const SET = { quality: 'auto', vol: 0.55, sens: 1, fps: false };
try { Object.assign(SET, JSON.parse(localStorage.getItem('seaseeker_settings') || '{}')); } catch (e) { }
const saveSettings = () => { try { localStorage.setItem('seaseeker_settings', JSON.stringify(SET)); } catch (e) { } };

/* ---------------- renderer ---------------- */
const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 0.55;
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
$('game').appendChild(renderer.domElement);
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(55, innerWidth / innerHeight, 0.5, 9000);
scene.fog = new THREE.FogExp2(0x9ab8cc, 0.0004);
const sun = new THREE.DirectionalLight(0xfff0dc, 3);
sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -75, right: 75, top: 75, bottom: -75, near: 10, far: 900 });
sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.04;
scene.add(sun, sun.target);
const hemi = new THREE.HemisphereLight(0xbfd8ff, 0x1d3540, 0.35); scene.add(hemi);

const rt = new THREE.WebGLRenderTarget(innerWidth, innerHeight, { type: THREE.HalfFloatType, samples: 4 });
const composer = new EffectComposer(renderer, rt);
composer.addPass(new RenderPass(scene, camera));
const bloom = new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), 0.17, 0.3, 2.8);
// ambient occlusion (High quality): creases, corners, the ground under people and props, the deck under guns and boats darken softly
const gtao = new GTAOPass(scene, camera, innerWidth, innerHeight);
gtao.updateGtaoMaterial({ radius: 0.7, distanceExponent: 1.5, thickness: 1.2, scale: 1.0, samples: 12, distanceFallOff: 1.0 });
gtao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 6, rings: 2, samples: 12 });
gtao.blendIntensity = 0.85;
// water, alpha-cut foliage cards, glowing and transparent things don't take part (they would cast false shadows)
gtao.overrideVisibility = function () { const cache = this._visibilityCache; this.scene.traverse(o => { cache.set(o, o.visible); const m = o.material;
  if (o.isPoints || o.isLine || o.isSprite || (m && !Array.isArray(m) && (m.isShaderMaterial || m.isMeshBasicMaterial || m.transparent || m.alphaTest > 0 || m.isPointsMaterial))) o.visible = false; }); };
composer.insertPass(gtao, 1);
composer.addPass(bloom);
// sun shafts: bright sky pixels are smeared toward the sun on screen, so light streams past masts, sails and trees
const shafts = new ShaderPass({
  uniforms: { tDiffuse: { value: null }, uSun: { value: new THREE.Vector2(0.5, 0.5) }, uStr: { value: 0 }, uAsp: { value: 1 } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: `uniform sampler2D tDiffuse; uniform vec2 uSun; uniform float uStr, uAsp; varying vec2 vUv;
    void main(){ vec4 c = texture2D(tDiffuse, vUv); if (uStr < 0.001) { gl_FragColor = c; return; }
      vec2 d = (uSun - vUv) / 28.0; vec2 p = vUv; float w = 1.0, acc = 0.0; vec3 sum = vec3(0.0);
      float j = fract(sin(dot(vUv, vec2(12.9898, 78.233))) * 43758.5453); p += d * j;
      for (int i = 0; i < 28; i++) { p += d; vec3 s = texture2D(tDiffuse, clamp(p, 0.001, 0.999)).rgb; float l = dot(s, vec3(0.3, 0.55, 0.15));
        sum += s * smoothstep(3.5, 7.0, l) * w; acc += w; w *= 0.95; }
      vec2 q = (vUv - uSun) * vec2(uAsp, 1.0); float fall = exp(-dot(q, q) * 5.0);
      gl_FragColor = vec4(c.rgb + sum / acc * uStr * fall * vec3(1.0, 0.9, 0.75), c.a); }`,
});
composer.addPass(shafts);
composer.addPass(new OutputPass());
// final grade in display space: gentle S-curve contrast, a touch more colour, warm highlights / cool shadows, soft vignette
const grade = new ShaderPass({
  uniforms: { tDiffuse: { value: null }, uVig: { value: 0.32 }, uSat: { value: 1.08 }, uCon: { value: 0.12 } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: `uniform sampler2D tDiffuse; uniform float uVig, uSat, uCon; varying vec2 vUv;
    void main(){ vec4 c = texture2D(tDiffuse, vUv); vec3 x = c.rgb;
      vec2 px = 1.0 / vec2(textureSize(tDiffuse, 0)); vec3 nb = texture2D(tDiffuse, vUv + vec2(px.x, 0.0)).rgb + texture2D(tDiffuse, vUv - vec2(px.x, 0.0)).rgb + texture2D(tDiffuse, vUv + vec2(0.0, px.y)).rgb + texture2D(tDiffuse, vUv - vec2(0.0, px.y)).rgb;
      x = clamp(x + (x - nb * 0.25) * 0.35, 0.0, 1.0); // light sharpening, so fine detail (ropes, cobbles, faces) reads clearly
      x = mix(x, x * x * (3.0 - 2.0 * x), uCon);
      float l = dot(x, vec3(0.2126, 0.7152, 0.0722)); x = mix(vec3(l), x, uSat);
      x += vec3(0.012, 0.004, -0.01) * smoothstep(0.5, 1.0, l) + vec3(-0.006, 0.0, 0.01) * (1.0 - smoothstep(0.0, 0.35, l));
      vec2 d = vUv - 0.5; x *= 1.0 - uVig * smoothstep(0.25, 0.85, dot(d, d) * 2.2);
      gl_FragColor = vec4(clamp(x, 0.0, 1.0), c.a); }`,
});
composer.addPass(grade);
let autoQ = 'high';
function applyQuality() {
  const q = SET.quality === 'auto' ? autoQ : SET.quality, pr = q === 'high' ? Math.min(devicePixelRatio, 2) : q === 'medium' ? 1 : 0.75;
  renderer.setPixelRatio(pr); composer.setPixelRatio(pr);
  renderer.setSize(innerWidth, innerHeight); composer.setSize(innerWidth, innerHeight);
  sun.castShadow = q !== 'low'; bloom.enabled = q !== 'low'; grade.enabled = q !== 'low'; shafts.enabled = q === 'high'; gtao.enabled = q === 'high';
  const ms = q === 'high' ? 4096 : q === 'medium' ? 2048 : 1024;
  if (sun.shadow.mapSize.x !== ms) { sun.shadow.mapSize.set(ms, ms); if (sun.shadow.map) { sun.shadow.map.dispose(); sun.shadow.map = null; } }
}
applyQuality();
addEventListener('resize', () => { camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); applyQuality(); });

/* ---------------- world ---------------- */
WX.dir = PREVAILING + (wrand() - 0.5) * 0.6;
updateSeaState();
const sky = createSky(scene, renderer);
const world = buildIslands(scene);
const { islands, ports, treasureIsles } = world;
const townIsle = islands.find(I => I.town), TOWNS = townIsle ? buildTown(townIsle, scene) : null;
const ocean = createOcean(scene, sky.envTexture, islands);

/* ---------------- audio ---------------- */
const sfx = (() => {
  let ac = null, master, windG, windF, washG, washF, rainG, nbuf, whG = null, whO = null;
  function loopNoise(type, f, g) { const s = ac.createBufferSource(); s.buffer = nbuf; s.loop = true; const fl = ac.createBiquadFilter(); fl.type = type; fl.frequency.value = f; const gn = ac.createGain(); gn.gain.value = g; s.connect(fl).connect(gn).connect(master); s.start(0, Math.random() * 2); return [fl, gn]; }
  function init() {
    if (ac) return; try {
      ac = new (window.AudioContext || window.webkitAudioContext)(); master = ac.createGain(); master.gain.value = SET.vol; master.connect(ac.destination);
      nbuf = ac.createBuffer(1, ac.sampleRate * 3, ac.sampleRate); const d = nbuf.getChannelData(0); let b = 0; for (let i = 0; i < d.length; i++) { const w = Math.random() * 2 - 1; b = 0.97 * b + 0.03 * w; d[i] = w * 0.6 + b * 2.5; }
      [windF, windG] = loopNoise('bandpass', 500, 0.04); [washF, washG] = loopNoise('lowpass', 300, 0.1); [, rainG] = loopNoise('highpass', 3000, 0);
    } catch (e) { ac = null; }
  }
  function noise(dur, freq, vol, type = 'lowpass', delay = 0) {
    if (!ac) return; const t = ac.currentTime + delay; const s = ac.createBufferSource(); s.buffer = nbuf; const f = ac.createBiquadFilter(); f.type = type; f.frequency.setValueAtTime(freq, t); f.frequency.exponentialRampToValueAtTime(Math.max(30, freq * 0.25), t + dur);
    const g = ac.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + 0.012); g.gain.exponentialRampToValueAtTime(0.0001, t + dur); s.connect(f).connect(g).connect(master); s.start(t, Math.random() * 2); s.stop(t + dur + 0.05);
  }
  function tone(f1, f2, dur, vol, delay = 0) { if (!ac) return; const t = ac.currentTime + delay; const o = ac.createOscillator(); o.type = 'triangle'; o.frequency.setValueAtTime(f1, t); o.frequency.exponentialRampToValueAtTime(f2, t + dur); const g = ac.createGain(); g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur); o.connect(g).connect(master); o.start(t); o.stop(t + dur); }
  const att = d => clamp(1 - d / 900, 0.03, 1);
  return {
    init, volume: v => { if (master) master.gain.value = v; },
    boom: (d = 0) => { noise(1.6, 900, 1.0 * att(d), 'lowpass', d / 340); noise(0.25, 3000, 0.35 * att(d), 'bandpass', d / 340); },
    splash: (d = 0) => noise(0.6, 1800, 0.35 * att(d * 2), 'bandpass'),
    hit: (d = 0) => { noise(0.5, 1400, 0.8 * att(d)); noise(0.9, 300, 0.5 * att(d)); },
    thunder: () => { noise(4.5, 260, 1.3); noise(2, 120, 1.0, 'lowpass', 0.3); },
    coin: () => { tone(900, 1400, 0.15, 0.25); tone(1300, 1800, 0.2, 0.2, 0.1); },
    bell: () => { tone(660, 650, 1.6, 0.3); tone(1320, 1300, 1.2, 0.08); },
    step: (below, run) => { noise(0.09, below ? 380 : 520 + Math.random() * 120, (run ? 0.22 : 0.14) * (0.8 + Math.random() * 0.4)); noise(0.05, 2400, 0.03); },
    crash: () => { noise(1.2, 500, 0.9); noise(0.6, 2200, 0.3); },
    // timber creak: a slow sawtooth scraped through a narrow resonant filter, pitch sliding as the hull works
    creak: (vol = 0.2) => { if (!ac) return; const t = ac.currentTime, o = ac.createOscillator(), f = ac.createBiquadFilter(), g = ac.createGain(), d = 0.35 + Math.random() * 0.6, f0 = 70 + Math.random() * 90;
      o.type = 'sawtooth'; o.frequency.setValueAtTime(f0, t); o.frequency.linearRampToValueAtTime(f0 * (0.7 + Math.random() * 0.6), t + d);
      f.type = 'bandpass'; f.Q.value = 9; f.frequency.setValueAtTime(400 + Math.random() * 500, t); f.frequency.linearRampToValueAtTime(300 + Math.random() * 700, t + d);
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + 0.08); g.gain.exponentialRampToValueAtTime(0.0001, t + d);
      o.connect(f).connect(g).connect(master); o.start(t); o.stop(t + d + 0.05); },
    whistle: k => { if (!ac) return; if (!whG) { const o = ac.createOscillator(), f = ac.createBiquadFilter(); o.type = 'sine'; o.frequency.value = 900; whO = o; whG = ac.createGain(); whG.gain.value = 0; f.type = 'bandpass'; f.frequency.value = 1000; o.connect(f).connect(whG).connect(master); o.start(); }
      whG.gain.value = 0.025 * k; whO.frequency.value = 700 + k * 500 + Math.sin(ac.currentTime * 1.7) * 60 * k; },
    sea: k => { if (!ac) return; rainG.gain.value = Math.max(rainG.gain.value, 0); },
    ambient: (s, wind, speed, rain = 0, below = 0) => { if (!ac) return; const t = ac.currentTime, k = 0.25;
      windG.gain.setTargetAtTime(0.02 + s * 0.16, t, k); windF.frequency.setTargetAtTime(250 + wind * 22, t, k);
      washG.gain.setTargetAtTime(0.06 + s * 0.25 + speed * 0.012, t, k); washF.frequency.setTargetAtTime((220 + speed * 35 + s * 300) * (1 - below * 0.5), t, k);
      rainG.gain.setTargetAtTime(rain * (0.13 - below * 0.09), t, 0.6); },
    // a wave slapping the hull: a short low thud with a hiss of spray
    slap: (vol = 0.3) => { noise(0.35, 260 + Math.random() * 120, vol); noise(0.5, 1800 + Math.random() * 600, vol * 0.25, 'bandpass', 0.04); },
    // a distant gull: two or three falling cries
    gull: (vol = 0.06) => { if (!ac) return; const n = 2 + Math.floor(Math.random() * 2), f0 = 1500 + Math.random() * 500;
      for (let i = 0; i < n; i++) { const t = ac.currentTime + i * (0.28 + Math.random() * 0.1), o = ac.createOscillator(), g = ac.createGain(), f = ac.createBiquadFilter();
        o.type = 'sawtooth'; o.frequency.setValueAtTime(f0 * 1.15, t); o.frequency.exponentialRampToValueAtTime(f0 * 0.62, t + 0.22); f.type = 'bandpass'; f.frequency.value = f0; f.Q.value = 4;
        g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + 0.03); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.24);
        o.connect(f).connect(g).connect(master); o.start(t); o.stop(t + 0.3); } },
  };
})();

/* ---------------- effects ---------------- */
const softTex = TX.softTexture(), smokeTex = TX.smokeTexture(), foamTex = TX.foamTexture();
const sprites = [];
function fx(o) {
  let p = sprites.find(q => !q.alive);
  if (!p) { if (sprites.length > 500) return; const m = new THREE.Sprite(new THREE.SpriteMaterial({ transparent: true, depthWrite: false })); scene.add(m); p = { m }; sprites.push(p); }
  const mat = p.m.material;
  mat.map = o.tex === 'smoke' ? smokeTex : softTex; mat.blending = o.add ? THREE.AdditiveBlending : THREE.NormalBlending; mat.color.copy(o.color instanceof THREE.Color ? o.color : new THREE.Color(o.color)); mat.rotation = R() * TAU; mat.needsUpdate = true;
  Object.assign(p, { alive: true, t: 0, life: o.life, size: o.size, grow: o.grow ?? 2, op: o.op ?? 0.8, g: o.g ?? 0, drag: o.drag ?? 0.5, wind: o.wind ?? 0, v: o.vel ? o.vel.clone() : new V3() });
  p.m.position.copy(o.pos); p.m.scale.setScalar(o.size); p.m.visible = true; mat.opacity = p.op;
}
function updateFx(dt) {
  const wx = Math.sin(WX.dir) * WX.speed * 0.51, wz = Math.cos(WX.dir) * WX.speed * 0.51;
  for (const p of sprites) {
    if (!p.alive) continue; p.t += dt; const k = p.t / p.life;
    if (k >= 1) { p.alive = false; p.m.visible = false; continue; }
    p.v.y -= p.g * dt; p.v.multiplyScalar(1 - p.drag * dt);
    p.v.x += (wx - p.v.x) * p.wind * dt; p.v.z += (wz - p.v.z) * p.wind * dt;
    p.m.position.addScaledVector(p.v, dt);
    p.m.scale.setScalar(p.size * (1 + k * p.grow)); p.m.material.opacity = p.op * (1 - k) * smooth(0, 0.08, k + 0.02);
  }
}
const SMOKE = new THREE.Color(0.55, 0.55, 0.55), DSMOKE = new THREE.Color(0.08, 0.08, 0.08), FIRE = new THREE.Color(3, 1.3, 0.35), SPRAY = new THREE.Color(0.85, 0.92, 0.95);
function splash(x, z, big = 1) {
  const y = waveH(x, z);
  for (let i = 0; i < 10 * big; i++) fx({ pos: new V3(x, y, z), vel: new V3((R() - 0.5) * 5, 8 + R() * 12 * big, (R() - 0.5) * 5), size: 0.9 * big, life: 1.6, g: 14, drag: 0.4, op: 0.85, color: SPRAY, grow: 1.2 });
  fx({ pos: new V3(x, y + 1, z), size: 3 * big, life: 2.2, op: 0.4, color: SPRAY, grow: 2, tex: 'smoke', wind: 0.3 });
  wakeAt(x, z, 4 * big, 0.9, 7);
}
// wake / foam decals
const wakes = [];
const wakeGeo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
// foam decals are hidden inside the player's hull, like the sea itself
function hullMask(sh) {
  sh.uniforms.uShipInv = ocean.uniforms.uShipInv;
  sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWp;').replace('#include <project_vertex>', '#include <project_vertex>\nvWp = (modelMatrix * vec4(transformed, 1.0)).xyz;');
  sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vWp; uniform mat4 uShipInv;').replace('void main() {', `void main() {
  { vec3 l = (uShipInv * vec4(vWp, 1.0)).xyz; float t = (l.z + 15.0) / 30.0;
    if (t > 0.0 && t < 1.0 && l.y < 6.0) { float b = t < 0.45 ? 4.4 * (0.74 + 0.26 * sin(t / 0.45 * 1.5708)) : 4.4 * pow(max(0.0, 1.0 - pow((t - 0.45) / 0.55, 2.0)), 0.55); if (abs(l.x) < b * 1.04) discard; } }`);
}
function wakeAt(x, z, size, op, life, vx = 0, vz = 0, grow = 1.2) {
  let w = wakes.find(q => !q.alive);
  if (!w) { if (wakes.length > 400) return; const m = new THREE.Mesh(wakeGeo, new THREE.MeshBasicMaterial({ map: foamTex, transparent: true, depthWrite: false, color: 0xffffff, polygonOffset: true, polygonOffsetFactor: -2 })); m.material.onBeforeCompile = hullMask; m.renderOrder = 1; scene.add(m); w = { m }; wakes.push(w); }
  Object.assign(w, { alive: true, t: 0, life, size, op, x, z, vx, vz, grow }); w.m.visible = true; w.m.rotation.y = R() * TAU;
}
function updateWakes(dt, light) {
  for (const w of wakes) {
    if (!w.alive) continue; w.t += dt; const k = w.t / w.life;
    if (k >= 1) { w.alive = false; w.m.visible = false; continue; }
    w.x += w.vx * dt; w.z += w.vz * dt; w.vx *= 1 - dt * 0.6; w.vz *= 1 - dt * 0.6;
    w.m.position.set(w.x, waveH(w.x, w.z) + 0.12, w.z);
    w.m.scale.setScalar(w.size * (1 + k * w.grow * 3));
    w.m.material.opacity = w.op * (1 - k) * (1 - k);
    w.m.material.color.setScalar(light);
  }
}
// rain + lightning
const RAIN_N = 3000, rainPos = new Float32Array(RAIN_N * 6), rainD = [];
const rainGeo = new THREE.BufferGeometry(); rainGeo.setAttribute('position', new THREE.BufferAttribute(rainPos, 3));
const rain = new THREE.LineSegments(rainGeo, new THREE.LineBasicMaterial({ color: 0x9aa7b0, transparent: true, opacity: 0 })); rain.frustumCulled = false; scene.add(rain);
for (let i = 0; i < RAIN_N; i++) rainD.push([(R() - 0.5) * 220, R() * 90, (R() - 0.5) * 220]);
const bolt = new THREE.Line(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: new THREE.Color(8, 8, 10) })); bolt.visible = false; bolt.frustumCulled = false; scene.add(bolt);
let boltT = 0;
function lightning() {
  WX.flash = 1; boltT = 0.22;
  const a = R() * TAU, d = 600 + R() * 900, x = camera.position.x + Math.sin(a) * d, z = camera.position.z + Math.cos(a) * d;
  const pts = []; let px = x, pz = z;
  for (let y = 520; y > 0; y -= 25 + R() * 30) { pts.push(new V3(px, y, pz)); px += (R() - 0.5) * 40; pz += (R() - 0.5) * 40; }
  pts.push(new V3(px, 0, pz)); bolt.geometry.setFromPoints(pts); bolt.visible = true;
  setTimeout(() => sfx.thunder(), d / 340 * 1000 * 0.6);
}
function updateRain(dt) {
  const ro = WX.rainK;
  rain.material.opacity = ro * 0.55; rain.visible = ro > 0.01;
  if (!rain.visible) return;
  const cx = camera.position.x, cy = camera.position.y, cz = camera.position.z;
  const dx = Math.sin(WX.dir) * WX.speed * 0.4, dz = Math.cos(WX.dir) * WX.speed * 0.4;
  for (let i = 0; i < RAIN_N; i++) {
    const d = rainD[i]; d[1] -= 60 * dt; d[0] += dx * dt; d[2] += dz * dt;
    if (d[1] < -cy - 2 || Math.abs(d[0]) > 110 || Math.abs(d[2]) > 110) { d[1] = 40 + R() * 50; d[0] = (R() - 0.5) * 220; d[2] = (R() - 0.5) * 220; }
    const x = cx + d[0], y = cy + d[1] - 30, z = cz + d[2];
    rainPos.set([x, y, z, x - dx * 0.06, y + 2.6, z - dz * 0.06], i * 6);
  }
  rainGeo.attributes.position.needsUpdate = true;
}

/* ---------------- weather ---------------- */
// weather kinds: intensity s drives wind and sea; some kinds add fog, gusty squalls or rain of their own
const WXK = {
  becalmed: { s: 0.02, w: 0.9, name: 'Becalmed', msg: 'The wind has died away. The sea goes glassy and the sails hang slack.' },
  clear: { s: 0.1, w: 2.4, name: 'Calm seas' },
  fog: { s: 0.13, w: 1.0, fog: 1, name: 'Fog bank', msg: 'A fog bank rolls in over the water. Keep a sharp lookout.' },
  breeze: { s: 0.3, w: 2.4, name: 'Fresh breeze' },
  squalls: { s: 0.48, w: 1.5, gusty: 1, rain: 0.55, name: 'Squalls', msg: 'Squalls about: watch for dark patches on the water racing down on you.', col: '#ffd27a' },
  rough: { s: 0.62, w: 1.2, gusty: 0.5, name: 'Rough seas' },
  storm: { s: 0.9, w: 1.4, gusty: 0.6, rain: 1, name: 'Storm', msg: 'Dark clouds are gathering on the horizon. A storm is coming!', col: '#ff8c61' },
};
WX.kind = 'clear'; WX.fog = 0; WX.gusty = 0; WX.rainK = 0; WX.wet = 0;
function msgWeather(k) { const K = WXK[k]; if (K.msg) msg(K.msg, K.col); else if (WX.s > 0.5) msg('The weather is clearing.'); }
function updateWeather(dt) {
  WX.timer -= dt;
  if (WX.timer <= 0) {
    const ks = Object.keys(WXK).filter(k => k !== WX.kind);
    let r = R() * ks.reduce((a, k) => a + WXK[k].w, 0);
    for (const k of ks) if ((r -= WXK[k].w) <= 0) { WX.kind = k; break; }
    WX.target = WXK[WX.kind].s; WX.timer = 70 + R() * 90; msgWeather(WX.kind);
  }
  const K = WXK[WX.kind];
  WX.s += clamp(WX.target - WX.s, -0.012 * dt, 0.012 * dt);
  WX.fog += clamp((K.fog || 0) - WX.fog, -dt / 25, dt / 25);
  WX.gusty += clamp((K.gusty || 0) - WX.gusty, -dt / 20, dt / 20);
  WX.rainK += clamp(Math.max(K.rain || 0, smooth(0.6, 0.85, WX.s)) - WX.rainK, -dt / 15, dt / 15);
  WX.dirVel += (R() - 0.5) * dt * 0.012 * (1 + WX.s * 3); WX.dirVel *= 1 - dt * 0.15;
  WX.dir += WX.dirVel * dt + angDiff(PREVAILING, WX.dir) * 0.002 * dt;
  // gusts: random puffs, plus the cat's-paw patches you can see coming across the water
  if (R() < dt * WX.s * 0.4) WX.gust = Math.max(WX.gust, R() * 12 * WX.s);
  WX.gust = Math.max(WX.gust * Math.pow(0.7, dt), gustAt(PV.pos.x, PV.pos.z) * (8 + 16 * WX.s));
  WX.speed = 1.5 + 41 * Math.pow(WX.s, 0.95) + WX.gust + Math.sin(clockT.t * 0.3) * (0.4 + WX.s);
  updateSeaState(dt);
  // decks get wet in rain and spray, and dry slowly in the sun
  WX.wet = clamp(WX.wet + (WX.rainK > 0.2 ? dt / 20 * WX.rainK : -dt / 150), 0, 1);
  if (WX.s > 0.8 && R() < dt * 0.12) lightning();
  WX.flash = Math.max(0, WX.flash - dt * 3.5);
  boltT -= dt; if (boltT <= 0) bolt.visible = false;
}
const wxName = () => WXK[WX.kind].name;
const seaName = h => h < 0.1 ? 'glassy' : h < 0.5 ? 'rippled' : h < 1.25 ? 'slight' : h < 2.5 ? 'moderate' : h < 4 ? 'rough' : h < 6 ? 'very rough' : 'high';
const compassPt = a => ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][((Math.round(((a % TAU) + TAU) % TAU / (TAU / 8))) % 8)];

/* ---------------- vessel physics ---------------- */
const COEF = [[0, -0.15, 0.05], [20, -0.1, 0.25], [35, 0.05, 0.7], [50, 0.45, 1.05], [70, 0.85, 1.0], [90, 1.0, 0.8], [120, 1.05, 0.5], [150, 1.0, 0.25], [180, 0.95, 0]];
function sailCoef(beta) {
  const d = beta * 180 / Math.PI;
  for (let i = 1; i < COEF.length; i++) if (d <= COEF[i][0]) { const a = COEF[i - 1], b = COEF[i], k = (d - a[0]) / (b[0] - a[0]); return [lerp(a[1], b[1], k), lerp(a[2], b[2], k)]; }
  return [0.95, 0];
}
const SAIL_AREA = [0, 0.55, 1.15, 1.7];
class Vessel {
  constructor(S, x, z, h) {
    Object.assign(this, { S, pos: new V3(x, 0, z), vel: new V3(), h, yawRate: 0, rudder: 0, sail: 1, heave: 0, heaveV: 0, pitch: 0, pitchV: 0, roll: 0, rollV: 0, heelT: 0, u: 0, leeway: 0, speedMult: 1, turnMult: 1, mass: 100, sinkT: 0, sinking: false, seed: R() * 100, list: (R() - 0.5) * 0.6 });
    this.app = { beta: Math.PI, side: 1, va: 1, ax: 0, az: 0 };
  }
  get fwd() { return [Math.sin(this.h), Math.cos(this.h)]; }
  get stbd() { return [-Math.cos(this.h), Math.sin(this.h)]; }
  step(dt, rudderIn) {
    const h = this.h, fx = Math.sin(h), fz = Math.cos(h), rx = -Math.cos(h), rz = Math.sin(h);
    const ws = WX.speed * 0.5144, wx = Math.sin(WX.dir) * ws, wz = Math.cos(WX.dir) * ws;
    const ax = wx - this.vel.x, az = wz - this.vel.z, va = Math.hypot(ax, az) + 1e-4;
    const frX = -ax / va, frZ = -az / va;
    const beta = Math.acos(clamp(fx * frX + fz * frZ, -1, 1)), side = (rx * frX + rz * frZ) >= 0 ? 1 : -1;
    Object.assign(this.app, { beta, side, va, ax, az });
    const [cx, cy] = sailCoef(beta);
    const area = SAIL_AREA[this.sail] * this.speedMult * (this.sinking ? 0.15 : 1);
    const q = 0.6 * va * va, hc = Math.max(0.25, Math.cos(this.roll));
    const Fd = q * area * cx * hc, Fs = q * area * cy * hc;
    const u = this.vel.x * fx + this.vel.z * fz, v = this.vel.x * rx + this.vel.z * rz;
    const Du = -1.3 * u * Math.abs(u) - 1.5 * u - 3 * Math.pow(Math.max(0, Math.abs(u) - 6), 2.5) * Math.sign(u) - (this.sinking ? 8 * u : 0);
    const Dv = -120 * v * Math.abs(v) - 20 * v;
    const L2 = SHIP_L * 0.42, B2 = SHIP_B * 0.85, px = this.pos.x, pz = this.pos.z;
    const hb = waveH(px + fx * L2, pz + fz * L2), hs = waveH(px - fx * L2, pz - fz * L2);
    const hpt = waveH(px - rx * B2, pz - rz * B2), hst = waveH(px + rx * B2, pz + rz * B2), hc0 = waveH(px, pz);
    const grade = (hb - hs) / (2 * L2);
    const Fsurf = -this.mass * 9.81 * grade * 0.45;
    // steerage way: a slow, steady creep ahead even with the sails furled (sweeps / drift)
    const Fcreep = this.sinking ? 0 : 12 * clamp(1 - u / 1.8, 0, 1);
    const Ff = Fd + Du + Fsurf + Fcreep, Fr = -side * Fs + Dv;
    this.vel.x += (fx * Ff + rx * Fr) / this.mass * dt; this.vel.z += (fz * Ff + rz * Fr) / this.mass * dt;
    this.pos.addScaledVector(this.vel, dt);
    this.u = u; this.leeway = Math.atan2(v, Math.abs(u) + 0.5); this.Fs = Fs;
    // helm
    this.rudder += clamp(rudderIn - this.rudder, -1.5 * dt, 1.5 * dt);
    const steer = this.rudder * (clamp(0.05 * u, -0.3, 0.3) + 0.018) * this.turnMult;
    this.yawRate += (steer - this.yawRate) * clamp(dt * 0.8, 0, 1);
    this.yawRate += Math.sin(clockT.t * 0.55 + this.seed) * Math.sin(clockT.t * 1.37 + this.seed * 2) * WX.s * WX.s * 0.06 * dt;
    this.h += this.yawRate * dt;
    // seakeeping: heave, pitch and roll as damped oscillators driven by the sea surface
    const mean = (hb + hs + hpt + hst + 2 * hc0) / 6;
    const wp = Math.atan2(hb - hs, 2 * L2), wr = Math.atan2(hpt - hst, 2 * B2);
    this.heelT = -side * clamp(Fs * 0.0011, 0, 1.2) + this.yawRate * u * 0.035;
    let sy = 0, sp = 0, sr = 0;
    if (this.sinking) { this.sinkT += dt; sy = this.sinkT * this.sinkT * 0.12; sp = -Math.min(0.5, this.sinkT * 0.05); sr = this.list * Math.min(1, this.sinkT * 0.15); }
    this.heaveV += ((mean - sy) - this.heave) * 2.6 * dt - this.heaveV * 1.6 * dt; this.heave += this.heaveV * dt;
    this.pitchV += (wp + sp - this.pitch) * 2.0 * dt - this.pitchV * 1.4 * dt; this.pitch += this.pitchV * dt;
    this.rollV += (wr * 0.85 + this.heelT + sr - this.roll) * 1.2 * dt - this.rollV * 0.9 * dt; this.roll += this.rollV * dt;
    this.hb = hb;
  }
  place() {
    this.S.g.position.set(this.pos.x, this.heave, this.pos.z);
    const b = this.S.body; b.rotation.y = this.h; b.rotation.x = -this.pitch; b.rotation.z = this.roll;
  }
  hullPoints() { const [fx, fz] = this.fwd, k = SHIP_L * 0.44; return [[this.pos.x + fx * k, this.pos.z + fz * k], [this.pos.x, this.pos.z], [this.pos.x - fx * k, this.pos.z - fz * k]]; }
}

function collideIslands(V, isPlayer) {
  for (const [x, z] of V.hullPoints()) {
    for (const I of islands) {
      const dx = x - I.x, dz = z - I.z, d = Math.hypot(dx, dz);
      if (d > I.r * 1.45 + 10) continue;
      const lim = islandR(I, Math.atan2(dz, dx)) + 3;
      if (d < lim) {
        const nx = dx / d, nz = dz / d, push = lim - d;
        V.pos.x += nx * push; V.pos.z += nz * push;
        const vn = V.vel.x * nx + V.vel.z * nz;
        if (vn < 0) {
          V.vel.x -= nx * vn * 1.2; V.vel.z -= nz * vn * 1.2; V.vel.multiplyScalar(0.8);
          if (isPlayer && -vn > 1.7 && clockT.t - (V.groundT || 0) > 1.2) { V.groundT = clockT.t; damage(V, Math.round((-vn - 1) * 7)); sfx.crash(); msg('Ran aground! The hull grinds over the reef.', '#ff8c61'); }
        }
      }
    }
  }
}
function collideShips(A, B) {
  let best = 1e9, pa, pb;
  const ha = A.hullPoints(), hb = B.hullPoints();
  for (const a of ha) for (const b of hb) { const d = Math.hypot(a[0] - b[0], a[1] - b[1]); if (d < best) { best = d; pa = a; pb = b; } }
  if (best < 8.5) {
    const nx = (pa[0] - pb[0]) / (best || 1), nz = (pa[1] - pb[1]) / (best || 1), push = (8.5 - best) * 0.5;
    A.pos.x += nx * push; A.pos.z += nz * push; B.pos.x -= nx * push; B.pos.z -= nz * push;
    const rv = (A.vel.x - B.vel.x) * nx + (A.vel.z - B.vel.z) * nz;
    if (rv < 0) {
      A.vel.x -= nx * rv * 0.6; A.vel.z -= nz * rv * 0.6; B.vel.x += nx * rv * 0.6; B.vel.z += nz * rv * 0.6;
      if (-rv > 1.5) { damage(A, Math.round(-rv * 4)); damage(B, Math.round(-rv * 4)); sfx.crash(); }
    }
  }
}

/* ---------------- player ---------------- */
const HULL = [{ hp: 100, berths: 10, name: 'Brig' }, { hp: 150, berths: 13, name: 'Corvette' }, { hp: 220, berths: 16, name: 'Frigate' }, { hp: 310, berths: 20, name: 'Ship of the line' }];
const UP = {
  hull: { name: 'Hull', cost: [350, 800, 1600], fx: l => `${HULL[l].name}: ${HULL[l].hp} hull, ${HULL[l].berths} berths` },
  sails: { name: 'Sails', cost: [250, 600, 1300], fx: l => `+${l * 12}% sail area` },
  cannons: { name: 'Cannons', cost: [300, 700, 1500], fx: l => `${3 + l} guns per side, ${12 + l * 4} damage each` },
  rudder: { name: 'Rudder', cost: [200, 450, 900], fx: l => `+${l * 25}% turning` },
};
const CREW = {
  sailor: { name: 'Sailor', cost: 40, fx: 'Each adds 3% speed. 3 sailors set two tiers of sail, 6 set full sail.' },
  gunner: { name: 'Gunner', cost: 60, fx: 'Each reloads broadsides 8% faster.' },
  carpenter: { name: 'Carpenter', cost: 90, fx: 'Each patches the hull at sea, out of combat.' },
  navigator: { name: 'Navigator', cost: 220, fx: 'Doubles your sighting range and forecasts storms. One per ship.', max: 1 },
};
const P = {
  gold: 200, hp: 100, up: { hull: 0, sails: 0, cannons: 0, rudder: 0 }, crew: { sailor: 3, gunner: 2, carpenter: 0, navigator: 0 },
  reload: [0, 0], lastHit: -99, sunk: false, strain: 0, looted: [], found: ports.map(I => I.id), sunkCount: 0,
  food: 10, shot: 60, starveT: 0, gangSide: 1,
};
const PS = buildShip(false);
scene.add(PS.g);
const FP = createFP(PS);
scene.add(camera);
FP.onStep = (below, run) => sfx.step(below, run);
const LAND = TOWNS ? createWalker(TOWNS) : { st: { on: false } };
if (TOWNS) LAND.onStep = (below, run) => sfx.step(false, run);
let jumpReq = false;
for (const W of [FP, LAND]) if (W.update) { W.onJump = () => sfx.step(false, true); W.onLand = imp => { sfx.step(FP.st.below > 0.5, true); if (imp > 0.5) setTimeout(() => sfx.step(false, false), 60); }; }
const onFoot = () => FP.st.on || LAND.st.on;
const capHome = { pos: PS.captain.g.position.clone() };
function captainAtHelm() { // pose the captain with both hands on the wheel
  const c = PS.captain; c.g.position.copy(capHome.pos); c.g.rotation.set(0, 0, 0); c.head.rotation.set(0, 0, 0);
  for (let k = 0; k < 2; k++) { c.arms[k].rotation.set(-1.05, 0, (k ? 1 : -1) * 0.12); c.elbows[k].rotation.x = -0.55; c.knees[k].rotation.x = 0.05; c.legs[k].rotation.set(k ? -0.12 : 0.08, 0, 0); }
}
const PV = new Vessel(PS, ports[0].dockX, ports[0].dockZ, Math.atan2(ports[0].dockX - ports[0].x, ports[0].dockZ - ports[0].z));
PV.isPlayer = true;
const maxHp = () => HULL[P.up.hull].hp;
const crewCount = () => Object.values(P.crew).reduce((a, b) => a + b, 0);
const maxSail = () => P.crew.sailor >= 6 ? 3 : P.crew.sailor >= 3 ? 2 : 1;
const reloadTime = () => P.crew.gunner === 0 ? 12 : 7 * Math.max(0.45, 1 - 0.08 * P.crew.gunner);
const gunsPerSide = () => 3 + P.up.cannons;
const maxFood = () => 12 + P.up.hull * 4, maxShot = () => 60 + P.up.hull * 30 + P.up.cannons * 12;
const dayCost = () => Math.max(6, Math.ceil(crewCount() * 1.6));
function refreshPlayerShip() {
  PV.speedMult = (1 + P.up.sails * 0.12) * (1 + 0.03 * Math.min(P.crew.sailor, 10)) * (P.food <= 0 ? 0.85 : 1);
  PV.turnMult = 1 + P.up.rudder * 0.25;
  setCrew(PS, Math.min(18, crewCount())); setGuns(PS, gunsPerSide());
  if (PV.sail > maxSail()) PV.sail = maxSail();
}
refreshPlayerShip();

const SAVE = 'seaseeker_v2';
function save() {
  if (P.sunk) return;
  try { localStorage.setItem(SAVE, JSON.stringify({ gold: P.gold, hp: P.hp, up: P.up, crew: P.crew, looted: P.looted, found: P.found, sunkCount: P.sunkCount, food: P.food, shot: P.shot, x: PV.pos.x, z: PV.pos.z, h: PV.h })); } catch (e) { }
}
function load() {
  try { const d = JSON.parse(localStorage.getItem(SAVE)); if (!d) return false; Object.assign(P, { gold: d.gold, hp: d.hp, up: d.up, crew: d.crew, looted: d.looted, found: d.found, sunkCount: d.sunkCount, food: d.food ?? maxFood(), shot: d.shot ?? maxShot() }); if (townIsle && !P.found.includes(townIsle.id)) P.found.push(townIsle.id); PV.pos.set(d.x, 0, d.z); PV.h = d.h; return true; } catch (e) { return false; }
}
function applyLooted() { for (const id of P.looted) { const I = islands[id]; if (I.chest) { I.chest.visible = false; I.xmarks.forEach(m => m.visible = false); } } }
try { if (localStorage.getItem(SAVE)) $('btnCont').classList.remove('hidden'); } catch (e) { }

/* ---------------- cannon fire ---------------- */
const balls = [];
const ballGeo = new THREE.SphereGeometry(0.28, 10, 8), ballMat = new THREE.MeshStandardMaterial({ color: 0x151515, metalness: 0.6, roughness: 0.4 });
const V0 = 58, G = 9.81;
const elevFor = d => 0.5 * Math.asin(clamp(G * d / (V0 * V0), 0, 1));
const tmpV = new V3();
function fireBroadside(src, fireSide, n, dmg, target, spread) {
  // fireSide: +1 starboard, -1 port
  const key = fireSide > 0 ? 'stbd' : 'port';
  const [rx, rz] = src.stbd, sx = rx * fireSide, sz = rz * fireSide;
  let dir = new V3(sx, 0, sz), d = 120;
  if (target) {
    const d0 = Math.hypot(target.pos.x - src.pos.x, target.pos.z - src.pos.z);
    const tof = 2 * V0 * Math.sin(elevFor(d0)) / G;
    const aim = target.pos.clone().addScaledVector(target.vel, tof).sub(src.pos).addScaledVector(src.vel, -tof); aim.y = 0;
    d = aim.length(); aim.normalize();
    if (aim.x * sx + aim.z * sz > 0.55) dir = aim;
  }
  const guns = src.S.cannons[key].slice(0, n);
  guns.forEach((c, i) => {
    setTimeout(() => {
      if (src.sinking || src.dead) return;
      c.userData.muzzle.getWorldPosition(tmpV); const o = tmpV.clone();
      const el = elevFor(d) - fireSide * src.roll * 0.7 + (R() - 0.5) * spread * 0.4;
      const yaw = (R() - 0.5) * spread, cs = Math.cos(yaw), sn = Math.sin(yaw);
      const dx = dir.x * cs - dir.z * sn, dz = dir.x * sn + dir.z * cs, sp = V0 * (1 + (R() - 0.5) * spread * 0.5);
      const v = new V3(dx * sp * Math.cos(el), sp * Math.sin(el), dz * sp * Math.cos(el)).add(src.vel);
      const m = new THREE.Mesh(ballGeo, ballMat); m.position.copy(o); m.castShadow = true; scene.add(m);
      balls.push({ m, v, owner: src, dmg });
      for (let k = 0; k < 6; k++) fx({ pos: o, vel: new V3(sx * (6 + R() * 8) + (R() - 0.5) * 2, 0.5 + R() * 2, sz * (6 + R() * 8) + (R() - 0.5) * 2), size: 1.6 + R(), life: 5 + R() * 3, op: 0.55, color: SMOKE, grow: 4, tex: 'smoke', drag: 0.8, wind: 0.35 });
      fx({ pos: o, vel: new V3(sx * 10, 0, sz * 10), size: 1.6, life: 0.12, op: 1, color: FIRE, grow: 1.5, add: true });
      src.rollV += fireSide * 0.025; src.vel.x -= sx * 0.08; src.vel.z -= sz * 0.08;
      sfx.boom(o.distanceTo(PV.pos));
      if (src === PV) shake = Math.max(shake, 0.25);
    }, i * 140 + R() * 60);
  });
}
function hitTest(V, p) {
  const dx = p.x - V.pos.x, dz = p.z - V.pos.z, [fx, fz] = V.fwd;
  const lz = dx * fx + dz * fz, lx = dx * Math.cos(V.h) - dz * Math.sin(V.h), y = p.y - V.heave;
  const hw = SHIP_B * (lz > 2 ? Math.sqrt(Math.max(0, 1 - ((lz - 2) / 13.5) ** 2)) : 1) + 0.3;
  return Math.abs(lz) < 15.5 && Math.abs(lx) < hw && y > -3 && y < 5.5;
}
function updateBalls(dt) {
  for (let i = balls.length - 1; i >= 0; i--) {
    const b = balls[i]; b.v.y -= G * dt; b.v.multiplyScalar(1 - 0.012 * dt); b.m.position.addScaledVector(b.v, dt);
    let gone = false;
    const targets = b.owner === PV ? pirates.filter(p => !p.V.sinking) .map(p => p.V) : [PV];
    for (const t of targets) {
      if (t === PV && P.sunk) continue;
      if (hitTest(t, b.m.position)) {
        gone = true; damage(t, b.dmg);
        const p = b.m.position;
        for (let k = 0; k < 8; k++) fx({ pos: p, vel: new V3((R() - 0.5) * 10, 3 + R() * 8, (R() - 0.5) * 10), size: 0.35, life: 1.4, op: 1, color: new THREE.Color(0.35, 0.22, 0.12), grow: 0, g: 12, drag: 0.2 });
        fx({ pos: p, size: 2.2, life: 0.25, op: 1, color: FIRE, add: true, grow: 1 });
        fx({ pos: p, vel: new V3(0, 2, 0), size: 2.5, life: 4, op: 0.5, color: DSMOKE, tex: 'smoke', grow: 3, wind: 0.3 });
        sfx.hit(p.distanceTo(PV.pos));
        break;
      }
    }
    if (!gone) for (const I of islands) { const dx = b.m.position.x - I.x, dz = b.m.position.z - I.z; if (dx * dx + dz * dz < (I.r * 0.95) ** 2 && b.m.position.y < 6) { gone = true; fx({ pos: b.m.position, vel: new V3(0, 3, 0), size: 2.5, life: 2.5, op: 0.6, color: new THREE.Color(0.7, 0.62, 0.45), tex: 'smoke', grow: 2 }); break; } }
    if (!gone && b.m.position.y < waveH(b.m.position.x, b.m.position.z)) { gone = true; splash(b.m.position.x, b.m.position.z, 1); sfx.splash(b.m.position.distanceTo(PV.pos)); }
    if (gone) { scene.remove(b.m); balls.splice(i, 1); }
  }
}
let shake = 0;
function damage(V, d) {
  if (d <= 0) return;
  if (V === PV) {
    if (P.sunk) return;
    P.hp -= d; P.lastHit = clockT.t; shake = Math.max(shake, 0.8);
    if (P.hp <= 0) sinkPlayer();
  } else {
    const p = pirates.find(q => q.V === V); if (!p || V.sinking) return;
    p.hp -= d; p.aggro = true;
    if (p.hp <= 0) {
      V.sinking = true; P.sunkCount++;
      msg(`${p.name} is going down! Sail through the wreckage for loot.`, '#5ee0a0');
      spawnLoot(V.pos.x, V.pos.z, Math.round((80 + R() * 100) * p.lvl));
      for (let k = 0; k < 14; k++) debris(V.pos.x + (R() - 0.5) * 20, V.pos.z + (R() - 0.5) * 20);
    }
  }
}

/* ---------------- pirates ---------------- */
const PN1 = ['Black', 'Rusty', 'Howling', 'Grim', 'Salt-Rot', 'Bloody', 'Crooked', 'Iron', 'Hungry', 'Shadow'];
const PN2 = ['Gannet', 'Eel', 'Widow', 'Barnacle', 'Shark', 'Lantern', 'Jackal', 'Moray', 'Vulture', 'Cutlass'];
const pirates = [];
let spawnTimer = 35;
function spawnPirate(x, z, lvl) {
  const S = buildShip(true, lvl); scene.add(S.g);
  const V = new Vessel(S, x, z, R() * TAU); V.sail = 2; V.speedMult = 0.9 + lvl * 0.05; V.turnMult = 1 + lvl * 0.06;
  setCrew(S, 8 + lvl * 2); setGuns(S, Math.min(6, 2 + lvl));
  const p = { V, S, lvl, hp: 60 + lvl * 40, maxHp: 60 + lvl * 40, guns: Math.min(6, 2 + lvl), dmg: 7 + lvl * 2, reload: [3 + R() * 3, 3 + R() * 3], aggro: false, wander: new V3(x + (R() - 0.5) * 800, 0, z + (R() - 0.5) * 800), name: `The ${PN1[Math.floor(R() * PN1.length)]} ${PN2[Math.floor(R() * PN2.length)]}`, smokeT: 0 };
  p.label = document.createElement('div'); $('labels').appendChild(p.label);
  pirates.push(p); return p;
}
const nearPort = (x, z, extra) => ports.some(I => Math.hypot(I.x - x, I.z - z) < I.r + extra);
const freeSpot = (x, z) => islands.every(I => Math.hypot(I.x - x, I.z - z) > I.r * 1.5 + 40) && !nearPort(x, z, 350);
function managePirates(dt) {
  spawnTimer -= dt;
  const alive = pirates.filter(p => !p.V.sinking).length, cap = Math.min(4, 2 + Math.floor(P.sunkCount / 3));
  if (spawnTimer <= 0 && alive < cap) {
    spawnTimer = 25 + R() * 25;
    for (let k = 0; k < 12; k++) {
      const a = R() * TAU, d = 650 + R() * 250, x = PV.pos.x + Math.sin(a) * d, z = PV.pos.z + Math.cos(a) * d;
      if (Math.abs(x) < WORLD + 200 && Math.abs(z) < WORLD + 200 && freeSpot(x, z)) { spawnPirate(x, z, clamp(1 + Math.floor(R() * (1.5 + P.sunkCount / 3)), 1, 5)); break; }
    }
  }
}
function updatePirate(p, dt, T) {
  const V = p.V;
  if (V.sinking) {
    V.step(dt, 0); V.place(); animateShip(p.S, dt, T, 0, V.app, 0, false, 0);
    if (R() < dt * 6) fx({ pos: new V3(V.pos.x, V.heave + 4, V.pos.z), vel: new V3(0, 3, 0), size: 3, life: 6, op: 0.5, color: DSMOKE, tex: 'smoke', grow: 3, wind: 0.4 });
    if (R() < dt * 8) wakeAt(V.pos.x + (R() - 0.5) * 20, V.pos.z + (R() - 0.5) * 20, 3, 0.9, 5);
    if (V.sinkT > 16) removePirate(p);
    p.label.style.display = 'none'; return;
  }
  const to = PV.pos.clone().sub(V.pos), dist = to.length();
  if (dist > 1500) { removePirate(p); return; }
  const safe = nearPort(PV.pos.x, PV.pos.z, 260) || P.sunk;
  if (!safe && dist < 520) p.aggro = true;
  if (safe || dist > 900) p.aggro = false;
  let want;
  if (p.aggro) {
    const toA = Math.atan2(to.x, to.z);
    if (dist > 170) want = Math.atan2(to.x + PV.vel.x * 8, to.z + PV.vel.z * 8);
    else { const a1 = toA + Math.PI / 2, a2 = toA - Math.PI / 2; want = Math.abs(angDiff(a1, V.h)) < Math.abs(angDiff(a2, V.h)) ? a1 : a2; if (dist < 70) want += angDiff(want, toA) > 0 ? 0.45 : -0.45; }
  } else {
    if (V.pos.distanceTo(p.wander) < 80) p.wander.set(V.pos.x + (R() - 0.5) * 900, 0, V.pos.z + (R() - 0.5) * 900);
    want = Math.atan2(p.wander.x - V.pos.x, p.wander.z - V.pos.z);
  }
  for (const I of islands) {
    const dx = V.pos.x - I.x, dz = V.pos.z - I.z, d = Math.hypot(dx, dz), lim = I.r * 1.35 + (I.port ? 300 : 80);
    if (d < lim) { const away = Math.atan2(dx, dz); want += angDiff(away, want) * clamp(1 - (d - I.r * 1.2) / (lim - I.r * 1.2), 0, 1); if (I.port) p.aggro = false; }
  }
  // cannot sail into the wind: tack
  const from = WX.dir + Math.PI;
  if (Math.abs(angDiff(want, from)) < 0.95) { const t1 = from + 1.0, t2 = from - 1.0; want = Math.abs(angDiff(t1, V.h)) < Math.abs(angDiff(t2, V.h)) ? t1 : t2; }
  const rudderIn = clamp(angDiff(want, V.h) * 1.8 - V.yawRate * 3, -1, 1);
  V.sail = p.aggro ? (WX.s > 0.72 ? 2 : 3) : (WX.s > 0.72 ? 1 : 2);
  V.step(dt, rudderIn); collideIslands(V, false); V.place();
  const near = dist < 700;
  animateShip(p.S, dt, T, V.sail, V.app, V.rudder, near, Math.atan2(V.app.ax, V.app.az) - V.h);
  for (let si = 0; si < 2; si++) {
    p.reload[si] -= dt;
    const side = si ? 1 : -1, [rx, rz] = V.stbd, sx = rx * side, sz = rz * side;
    const dot = (to.x * sx + to.z * sz) / dist;
    if (p.aggro && !P.sunk && p.reload[si] <= 0 && dot > 0.88 && dist < 240) { fireBroadside(V, side, p.guns, p.dmg, PV, 0.1 - p.lvl * 0.01); p.reload[si] = 9 - p.lvl * 0.6 + R() * 2; }
  }
  if (!P.sunk) collideShips(PV, V);
  // damage smoke and fire
  const frac = p.hp / p.maxHp;
  if (frac < 0.55 && R() < dt * (frac < 0.3 ? 10 : 4)) fx({ pos: new V3(V.pos.x + (R() - 0.5) * 6, V.heave + 4, V.pos.z + (R() - 0.5) * 6), vel: new V3(0, 3, 0), size: 2, life: 6, op: 0.45, color: DSMOKE, tex: 'smoke', grow: 3.5, wind: 0.4 });
  if (frac < 0.3 && R() < dt * 12) fx({ pos: new V3(V.pos.x + (R() - 0.5) * 6, V.heave + 3, V.pos.z + (R() - 0.5) * 6), vel: new V3(0, 3, 0), size: 1.2, life: 0.8, op: 1, color: FIRE, add: true, grow: 0.5 });
  // label
  const lp = new V3(V.pos.x, V.heave + 32, V.pos.z).project(camera);
  if (dist < 450 && lp.z < 1) {
    p.label.style.display = 'block'; p.label.style.left = (lp.x * 0.5 + 0.5) * innerWidth + 'px'; p.label.style.top = (-lp.y * 0.5 + 0.5) * innerHeight + 'px';
    p.label.innerHTML = `<span style="color:#ff8c61"></span><div class="hb"><i style="width:${Math.max(0, frac * 100)}%"></i></div>`;
    p.label.firstChild.textContent = `${p.name} · level ${p.lvl}`;
  } else p.label.style.display = 'none';
}
function removePirate(p) { p.V.dead = true; scene.remove(p.S.g); p.label.remove(); pirates.splice(pirates.indexOf(p), 1); }

/* ---------------- loot & debris ---------------- */
const loots = [], debrisList = [];
const barrelMat = new THREE.MeshStandardMaterial({ color: 0x6b4a2c, roughness: 0.8 }), bandMat = new THREE.MeshStandardMaterial({ color: 0x333333, metalness: 0.6 });
function spawnLoot(x, z, gold) {
  const g = new THREE.Group();
  const b = new THREE.Mesh(new THREE.CylinderGeometry(0.7, 0.7, 1.6, 12), barrelMat); b.castShadow = true; g.add(b);
  for (const y of [-0.5, 0.5]) { const r = new THREE.Mesh(new THREE.TorusGeometry(0.72, 0.05, 6, 16), bandMat); r.rotation.x = Math.PI / 2; r.position.y = y; g.add(r); }
  scene.add(g); loots.push({ g, x: x + (R() - 0.5) * 10, z: z + (R() - 0.5) * 10, gold, t: 0, ph: R() * 10 });
}
function debris(x, z) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(0.4 + R() * 0.6, 0.15, 2 + R() * 3), new THREE.MeshStandardMaterial({ color: 0x5a3e28, ...(({ map, normalMap }) => ({ map, normalMap }))(TX.deckSet()) }));
  m.castShadow = true; scene.add(m); debrisList.push({ m, x, z, t: 0, r: R() * TAU });
}
function updateLoot(dt, T) {
  for (let i = loots.length - 1; i >= 0; i--) {
    const L = loots[i]; L.t += dt; L.g.position.set(L.x, waveH(L.x, L.z) + 0.1, L.z); L.g.rotation.set(Math.PI / 2 + Math.sin(T * 1.3 + L.ph) * 0.3, L.ph, Math.cos(T * 1.1 + L.ph) * 0.3);
    if (Math.hypot(PV.pos.x - L.x, PV.pos.z - L.z) < 16 && !P.sunk) { P.gold += L.gold; sfx.coin(); msg(`Hauled aboard ${L.gold} gold from the wreckage.`, '#ffd166'); scene.remove(L.g); loots.splice(i, 1); }
    else if (L.t > 240) { scene.remove(L.g); loots.splice(i, 1); }
  }
  for (let i = debrisList.length - 1; i >= 0; i--) {
    const D = debrisList[i]; D.t += dt; D.m.position.set(D.x, waveH(D.x, D.z) + 0.05, D.z); D.m.rotation.set(Math.sin(T + D.r) * 0.2, D.r + D.t * 0.02, Math.cos(T * 1.3 + D.r) * 0.2);
    if (D.t > 90) { scene.remove(D.m); debrisList.splice(i, 1); }
  }
}

/* ---------------- UI / input ---------------- */
function msg(text, color) {
  const d = document.createElement('div'); d.textContent = text; if (color) d.style.color = color;
  const box = $('msgs'); box.appendChild(d); while (box.children.length > 4) box.firstChild.remove();
  setTimeout(() => { d.style.opacity = 0; setTimeout(() => d.remove(), 700); }, 5000);
}
const keys = {};
function lockMouse() { try { const r = cv.requestPointerLock?.(); r?.catch?.(() => {}); } catch (e) {} }
let paused = true, started = false;
function press(code) {
  if (!started) return;
  if (code === 'KeyM') { toggleMap(); return; }
  if (code === 'Escape' || code === 'KeyP') {
    if (!$('mapov').classList.contains('hidden')) toggleMap();
    else if (!$('menu').classList.contains('hidden')) closeMenu();
    else if (!$('pause').classList.contains('hidden')) setPause(false);
    else if (!P.sunk && $('dead').classList.contains('hidden')) setPause(true);
    return;
  }
  if (paused) return;
  if (LAND.st.on) {
    if (code === 'KeyV') { LAND.st.on = false; LAND.avatar.g.visible = false; setFP(false); msg('Back at the helm. W casts off.'); return; }
    if (code === 'KeyT') { LAND.st.tp = !LAND.st.tp; return; }
    if (code === 'Space') { jumpReq = true; return; }
    if (code === 'KeyF') { const sh = LAND.near(); if (sh) openMenu(townIsle, sh.tab, sh); else if (LAND.nearGangway()) reboard(); return; }
    if (code === 'KeyM') toggleMap();
    return;
  }
  if (code === 'KeyV' && !P.sunk) { setFP(!FP.st.on); return; }
  if (FP.st.on) {
    if (code === 'KeyT') { FP.st.tp = !FP.st.tp; return; }
    if (code === 'Space') { jumpReq = true; return; }
    if (code === 'KeyF' && FP.nearWheel()) { setFP(false); msg('You take the helm.'); return; }
    if (code === 'KeyF' && PV.moored && nearShipGangway()) { goAshore(); return; }
    if (['KeyW', 'KeyS', 'KeyA', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(code)) return;
    if (code === 'KeyR') { if (PV.moored) castOff(); if (PV.sail < maxSail()) PV.sail++; return; }
    if (code === 'KeyC') { PV.sail = Math.max(0, PV.sail - 1); return; }
  }
  if ((code === 'KeyW' || code === 'ArrowUp') && PV.moored) castOff();
  if (code === 'KeyW' || code === 'ArrowUp') { if (PV.sail < maxSail()) PV.sail++; else if (PV.sail < 3) msg(`Hire more sailors to set more canvas (${PV.sail >= 2 ? 6 : 3} needed).`); }
  if (code === 'KeyS' || code === 'ArrowDown') PV.sail = Math.max(0, PV.sail - 1);
  if (code === 'KeyQ') playerFire(-1);
  if (code === 'KeyE') playerFire(1);
  if (code === 'Space') { const s = Math.sin(cam.yaw); if (Math.abs(s) > 0.3) playerFire(s > 0 ? -1 : 1); else { playerFire(-1); playerFire(1); } }
  if (code === 'KeyF') interact();
}
addEventListener('keydown', e => { if (['Space', 'Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault(); keys[e.code] = true; if (!e.repeat) press(e.code); });
addEventListener('keyup', e => { keys[e.code] = false; });
const cam = { yaw: 0, pitch: 0.2, dist: 75, drag: false, lx: 0, ly: 0, idle: 0 };
const cv = renderer.domElement;
const HINT_SHIP = $('keyhint').innerHTML;
const HINT_FP = '<kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> walk · <kbd>←</kbd><kbd>→</kbd> or mouse turn · <kbd>Shift</kbd> run · <kbd>Space</kbd> jump · <kbd>Ctrl</kbd> crouch · <kbd>T</kbd> 1st/3rd person · <kbd>R</kbd><kbd>C</kbd> sails · <kbd>F</kbd> at the wheel: take the helm · <kbd>V</kbd> ship view · <kbd>Esc</kbd> pause';
function setFP(on) {
  if (on) { FP.enter(); camera.near = 0.05; msg('On foot. Walk the deck, or take the companionway stair aft of the mainmast to go below.'); lockMouse(); }
  else { FP.st.on = false; FP.st.tp = false; PS.captain.head.visible = true; PS.captain.shoulders.visible = true; PS.captain.arms.forEach(a => { a.visible = true; }); captainAtHelm(); camera.near = 0.5; if (document.pointerLockElement) document.exitPointerLock(); }
  camera.updateProjectionMatrix(); $('keyhint').innerHTML = on ? HINT_FP : HINT_SHIP;
}
cv.addEventListener('click', () => { if (onFoot() && !paused && !document.pointerLockElement) lockMouse(); });
// any click on the game while on foot captures the mouse again (HUD panels sit over the canvas, so listen on the whole page)
document.addEventListener('pointerdown', e => { if (onFoot() && started && !paused && !document.pointerLockElement && $('menu').classList.contains('hidden') && $('mapov').classList.contains('hidden') && !e.target.closest('button, input, select, a')) { lockMouse(); cam.drag = true; cam.lx = e.clientX; cam.ly = e.clientY; } }, true);
document.addEventListener('pointerlockerror', () => { if (onFoot() && !paused) msg('Click the game to capture the mouse for looking around (or turn with the arrow keys).'); });
// if the mouse can't be captured, dragging still works, and holding the cursor at a screen edge keeps turning
const edgeLook = { x: -1 };
addEventListener('pointermove', e => { edgeLook.x = e.clientX; });
addEventListener('mousemove', e => { if (onFoot() && document.pointerLockElement === cv) { const mx = e.movementX, my = e.movementY; if (Math.abs(mx) > 400 || Math.abs(my) > 400) return; (LAND.st.on ? LAND : FP).look(mx * 0.0022 * SET.sens, my * 0.0022 * SET.sens); } });
document.addEventListener('pointerlockchange', () => { if (document.pointerLockElement) cam.drag = false; else if (onFoot() && started && !paused) setPause(true); });
cv.addEventListener('pointerdown', e => { cam.drag = true; cam.lx = e.clientX; cam.ly = e.clientY; try { cv.setPointerCapture(e.pointerId); } catch (err) { } });
addEventListener('pointermove', e => { if (!cam.drag) return; if (onFoot()) { if (document.pointerLockElement !== cv) (LAND.st.on ? LAND : FP).look((e.clientX - cam.lx) * 0.004 * SET.sens, (e.clientY - cam.ly) * 0.004 * SET.sens); cam.lx = e.clientX; cam.ly = e.clientY; return; } cam.yaw -= (e.clientX - cam.lx) * 0.005 * SET.sens; cam.pitch = clamp(cam.pitch + (e.clientY - cam.ly) * 0.0035 * SET.sens, 0.02, 1.25); cam.lx = e.clientX; cam.ly = e.clientY; cam.idle = 0; });
addEventListener('pointerup', () => { cam.drag = false; });
cv.addEventListener('contextmenu', e => e.preventDefault());
cv.addEventListener('wheel', e => { cam.dist = clamp(cam.dist * (1 + e.deltaY * 0.001), 28, 260); e.preventDefault(); }, { passive: false });
addEventListener('blur', () => { for (const k in keys) keys[k] = false; if (started && !paused) setPause(true); });
const HINT_LAND = '<kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> walk · <kbd>←</kbd><kbd>→</kbd> or mouse turn · <kbd>Shift</kbd> run · <kbd>Space</kbd> jump · <kbd>Ctrl</kbd> crouch · <kbd>T</kbd> 1st/3rd person · <kbd>F</kbd> trade, or go aboard at the gangway · <kbd>V</kbd> back to the helm · <kbd>Esc</kbd> pause';
const railLocal = side => new V3(side * (hullHalf(0.5, deckY(0.5)) - 0.05), deckY(0.5) + 0.95, 0);
function nearShipGangway() { const hw = hullHalf(0.5, deckY(0.5)); return FP.st.upper && Math.hypot(FP.st.x - P.gangSide * (hw - 0.7), FP.st.z) < 2.4; }
function moorAtTown() {
  if (Math.abs(PV.u) > 3.2) { msg('Too fast to come alongside. Reef the sails (S) first.'); return; }
  const M = TOWNS.moor; PV.pos.set(M.x, 0, M.z); PV.h = M.h; PV.vel.set(0, 0, 0); PV.yawRate = 0; PV.sail = 0; PV.moored = true; dig = null;
  if (!P.found.includes(townIsle.id)) P.found.push(townIsle.id);
  PV.place(); PS.body.updateMatrixWorld(true);
  const pier = TOWNS.gangPier.clone(); TOWNS.root.localToWorld(pier);
  P.gangSide = PS.body.localToWorld(railLocal(1)).distanceTo(pier) < PS.body.localToWorld(railLocal(-1)).distanceTo(pier) ? 1 : -1;
  sfx.bell(); msg(`Lines ashore! Moored alongside the pier at ${townIsle.name}.`, '#5ee0a0'); save();
  goAshore();
}
function castOff() { PV.moored = false; msg('Lines cast off. Under way!'); }
function goAshore() {
  FP.st.on = false; FP.st.tp = false; captainAtHelm();
  LAND.enter(2.0, MOOR.w, 0); camera.near = 0.05; camera.updateProjectionMatrix(); $('keyhint').innerHTML = HINT_LAND; lockMouse();
  msg(`Ashore at ${townIsle.name}. Chandler, tavern and shipwright line the quay; the market is up the main street.`);
}
function reboard() {
  LAND.st.on = false; LAND.avatar.g.visible = false; setFP(true);
  const hw = hullHalf(0.5, deckY(0.5)), st = FP.st; st.x = P.gangSide * (hw - 0.9); st.z = 0; st.upper = true; st.y = deckY(0.5); st.yaw = -P.gangSide * Math.PI / 2;
  msg('Back aboard. Take the helm at the wheel (F), or press V.');
}
function setPause(on) { $('pause').classList.toggle('hidden', !on); paused = on; if (!on) { clock.getDelta(); if (onFoot()) lockMouse(); } else save(); }
$('btnResume').addEventListener('click', () => setPause(false));
$('btnFull').addEventListener('click', () => { if (document.fullscreenElement) document.exitFullscreen(); else document.documentElement.requestFullscreen().catch(() => { }); });
$('btnTitle').addEventListener('click', () => { save(); location.reload(); });
$('vol').value = SET.vol * 100; $('sens').value = SET.sens * 100; $('quality').value = SET.quality; $('showfps').checked = !!SET.fps; $('fps').classList.toggle('hidden', !SET.fps);
$('showfps').addEventListener('change', e => { SET.fps = e.target.checked; $('fps').classList.toggle('hidden', !SET.fps); saveSettings(); });
$('vol').addEventListener('input', e => { SET.vol = e.target.value / 100; sfx.volume(SET.vol); saveSettings(); });
$('sens').addEventListener('input', e => { SET.sens = e.target.value / 100; saveSettings(); });
$('quality').addEventListener('change', e => { SET.quality = e.target.value; applyQuality(); saveSettings(); });

function playerFire(side) {
  const si = side > 0 ? 1 : 0;
  if (P.reload[si] > 0 || P.sunk) return;
  const [rx, rz] = PV.stbd, sx = rx * side, sz = rz * side;
  let best = null, bd = 300;
  for (const p of pirates) { if (p.V.sinking) continue; const dx = p.V.pos.x - PV.pos.x, dz = p.V.pos.z - PV.pos.z, d = Math.hypot(dx, dz); if (d < bd && (dx * sx + dz * sz) / d > 0.55) { bd = d; best = p.V; } }
  const n = Math.min(gunsPerSide(), P.shot);
  if (n <= 0) { if (clockT.t - (P.shotMsgT || -9) > 4) { P.shotMsgT = clockT.t; msg('Out of round shot! A chandler sells powder and shot.', '#ff8c61'); } return; }
  P.shot -= n; if (P.shot > 0 && P.shot < gunsPerSide() * 3 && clockT.t - (P.shotMsgT || -9) > 20) { P.shotMsgT = clockT.t; msg(`Running low on shot: ${P.shot} rounds left.`, '#ffd166'); }
  fireBroadside(PV, side, n, 12 + P.up.cannons * 4, best, 0.05);
  P.reload[si] = reloadTime();
}
let dig = null;
function shoreDist(I) { return Math.hypot(I.x - PV.pos.x, I.z - PV.pos.z) - islandR(I, Math.atan2(PV.pos.z - I.z, PV.pos.x - I.x)); }
function nearest(list) { let b = null, bd = 1e9; for (const I of list) { const d = shoreDist(I); if (d < bd) { bd = d; b = I; } } return [b, bd]; }
function interact() {
  const [port, pd] = nearest(ports);
  if (port && port.town && (pd < 110 || PV.moored)) { if (!PV.moored) moorAtTown(); else goAshore(); return; }
  if (pd < 110) { openMenu(port); return; }
  const [ti, td] = nearest(treasureIsles.filter(I => !P.looted.includes(I.id)));
  if (ti && td < 80) {
    if (Math.abs(PV.u) > 1.6) { msg('Heave to first: reef the sails (S) and let her slow below 3 knots.'); return; }
    if (!dig) { dig = { I: ti, t: 0, need: 7 / (1 + crewCount() * 0.07) }; msg(`The longboat rows ashore to ${ti.name}...`); }
  }
}
function updateDig(dt) {
  const bar = $('dig');
  if (!dig) { bar.classList.add('hidden'); return; }
  const I = dig.I;
  if (shoreDist(I) > 95 || Math.abs(PV.u) > 2.5) { msg('You drifted off and the landing party gave up.'); dig = null; return; }
  dig.t += dt; bar.classList.remove('hidden'); bar.firstChild.style.width = (dig.t / dig.need * 100) + '%';
  if (dig.t >= dig.need) {
    P.gold += I.gold; P.looted.push(I.id); I.chest.visible = false; I.xmarks.forEach(m => m.visible = false);
    sfx.coin(); msg(`Treasure! Your crew dug up ${I.gold} gold on ${I.name}.`, '#ffd166'); dig = null; save();
    if (R() < 0.4) { const a = R() * TAU; const p = spawnPirate(PV.pos.x + Math.sin(a) * 480, PV.pos.z + Math.cos(a) * 480, clamp(1 + Math.floor(R() * 3 + P.sunkCount / 4), 1, 5)); p.aggro = true; msg(`Ambush! ${p.name} saw your crew digging.`, '#ff8c61'); }
    if (P.looted.length === treasureIsles.length) msg('Every chest in the archipelago is yours. A legend of the sea!', '#ffd166');
  }
}

let menuPort = null, menuTab = 'yard', menuLand = null;
function openMenu(port, tab, shop) {
  menuPort = port; paused = true; menuLand = shop || null; if (tab) menuTab = tab;
  if (!shop) { PV.vel.multiplyScalar(0.1); PV.sail = 0; dig = null; sfx.bell(); }
  if (document.pointerLockElement) document.exitPointerLock();
  if (!P.found.includes(port.id)) P.found.push(port.id);
  save(); renderMenu(); $('menu').classList.remove('hidden');
}
function closeMenu() { $('menu').classList.add('hidden'); paused = false; menuPort = null; clock.getDelta(); save(); if (onFoot()) lockMouse(); menuLand = null; }
function renderMenu() {
  const missing = maxHp() - P.hp, rcost = Math.ceil(missing * 1.5);
  const pips = l => '●'.repeat(l) + '○'.repeat(3 - l);
  let body = '';
  if (menuTab === 'yard') {
    body = `<div class="row"><span><b>Repair the hull</b><span class="small">${Math.floor(P.hp)} of ${maxHp()} hull</span></span><button data-a="repair" ${missing < 1 || P.gold < 1 ? 'disabled' : ''}>${missing < 1 ? 'Ship-shape' : 'Repair · ' + Math.min(rcost, P.gold) + 'g'}</button></div>` +
      Object.entries(UP).map(([k, u]) => { const l = P.up[k], c = u.cost[l]; return `<div class="row"><span><b>${u.name} <span class="pips">${pips(l)}</span></b><span class="small">Now: ${u.fx(l)}${l < 3 ? '<br>Next: ' + u.fx(l + 1) : ''}</span></span><button data-a="up" data-k="${k}" ${l >= 3 || P.gold < c ? 'disabled' : ''}>${l >= 3 ? 'Maxed' : 'Upgrade · ' + c + 'g'}</button></div>`; }).join('');
  } else if (menuTab === 'supplies') {
    const dc = dayCost(), room = Math.floor(maxFood() - P.food), sroom = maxShot() - P.shot;
    const fillF = Math.min(room, Math.floor(P.gold / dc)), fillS = Math.min(sroom, Math.floor(P.gold));
    body = `<p class="small">Your crew of ${crewCount()} eats one day of provisions every few minutes at sea. Run out and they weaken, and some will desert. Every broadside uses one round per gun.</p>` +
      `<div class="row"><span><b>Provisions · ${Math.floor(P.food)} of ${maxFood()} days</b><span class="small">Ship's biscuit, salt pork, fruit and fresh water · ${dc}g a day for your crew</span></span><span class="btns" style="margin:0"><button class="ghost" data-a="food1" ${room < 1 || P.gold < dc ? 'disabled' : ''}>+1 day · ${dc}g</button><button data-a="foodF" ${fillF < 1 ? 'disabled' : ''}>${room < 1 ? 'Hold full' : 'Fill · ' + fillF * dc + 'g'}</button></span></div>` +
      `<div class="row"><span><b>Round shot · ${P.shot} of ${maxShot()}</b><span class="small">Iron shot and powder, 1g a round · ${gunsPerSide() * 2} rounds per double broadside</span></span><span class="btns" style="margin:0"><button class="ghost" data-a="shot20" ${sroom < 1 || P.gold < 20 ? 'disabled' : ''}>+20 · 20g</button><button data-a="shotF" ${fillS < 1 ? 'disabled' : ''}>${sroom < 1 ? 'Magazine full' : 'Fill · ' + fillS + 'g'}</button></span></div>`;
  } else {
    const full = crewCount() >= HULL[P.up.hull].berths;
    body = `<p class="small">Berths used: ${crewCount()} of ${HULL[P.up.hull].berths}. A bigger hull holds more crew.</p>` +
      Object.entries(CREW).map(([k, c]) => `<div class="row"><span><b>${c.name} · ${P.crew[k]} aboard</b><span class="small">${c.fx}</span></span><span class="btns" style="margin:0"><button class="ghost" data-a="fire" data-k="${k}" ${P.crew[k] < 1 ? 'disabled' : ''}>Dismiss</button><button data-a="hire" data-k="${k}" ${full || P.gold < c.cost || (c.max && P.crew[k] >= c.max) ? 'disabled' : ''}>Hire · ${c.cost}g</button></span></div>`).join('') +
      `<div class="row"><span><b>Treasure map</b><span class="small">An old salt sells a map marking an undiscovered treasure island on your chart.</span></span><button data-a="map" ${P.gold < 80 || !treasureIsles.some(I => !P.found.includes(I.id)) ? 'disabled' : ''}>Buy · 80g</button></div>`;
  }
  $('menuCard').innerHTML = `<h2></h2><div class="small"><b style="color:var(--gold)">${P.gold} gold</b> · ${HULL[P.up.hull].name} · Treasures ${P.looted.length} of ${treasureIsles.length} · Pirates sunk ${P.sunkCount}</div>
    <div class="tabs"><button data-tab="yard" class="${menuTab === 'yard' ? 'on' : ''}">Shipyard</button><button data-tab="supplies" class="${menuTab === 'supplies' ? 'on' : ''}">Chandler</button><button data-tab="tavern" class="${menuTab === 'tavern' ? 'on' : ''}">Tavern</button></div>${menuLand ? '<p class="small greet"></p>' : ''}${body}
    <div class="btns"><button data-a="leave">${menuLand ? 'Back to town' : 'Set sail'}</button></div>`;
  $('menuCard').querySelector('h2').textContent = menuLand ? `${menuPort.name} · ${menuLand.name.replace(/^the /, '').replace(/^./, c => c.toUpperCase())}` : menuPort.name;
  if (menuLand) $('menuCard').querySelector('.greet').textContent = `"${menuLand.greet}"`;
}
$('menuCard').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.tab) { menuTab = b.dataset.tab; renderMenu(); return; }
  const a = b.dataset.a, k = b.dataset.k;
  if (a === 'leave') { closeMenu(); return; }
  if (a === 'repair') { const fix = Math.min(maxHp() - P.hp, P.gold / 1.5); P.hp += fix; P.gold = Math.max(0, P.gold - Math.ceil(fix * 1.5)); if (maxHp() - P.hp < 1) P.hp = maxHp(); }
  if (a === 'up') { const c = UP[k].cost[P.up[k]]; if (P.gold >= c) { P.gold -= c; P.up[k]++; if (k === 'hull') P.hp += HULL[P.up.hull].hp - HULL[P.up.hull - 1].hp; sfx.coin(); } }
  if (a === 'hire') { P.gold -= CREW[k].cost; P.crew[k]++; sfx.coin(); }
  if (a === 'fire') P.crew[k]--;
  if (a === 'food1' || a === 'foodF') { const n = a === 'food1' ? 1 : Math.min(Math.floor(maxFood() - P.food), Math.floor(P.gold / dayCost())); if (n > 0) { P.food += n; P.gold -= n * dayCost(); sfx.coin(); } }
  if (a === 'shot20' || a === 'shotF') { const n = a === 'shot20' ? Math.min(20, maxShot() - P.shot) : Math.min(maxShot() - P.shot, Math.floor(P.gold)); if (n > 0) { P.shot += n; P.gold -= n; sfx.coin(); } }
  if (a === 'map') { const cand = treasureIsles.filter(I => !P.found.includes(I.id)); const I = cand[Math.floor(R() * cand.length)]; P.found.push(I.id); P.gold -= 80; msg(`The map shows a chest buried on ${I.name}. Check your chart (M).`, '#ffd166'); }
  refreshPlayerShip(); renderMenu(); save();
});

function toggleMap() { const m = $('mapov'); m.classList.toggle('hidden'); if (!m.classList.contains('hidden')) drawBigMap(); paused = !m.classList.contains('hidden') || !$('menu').classList.contains('hidden') || !$('pause').classList.contains('hidden'); clock.getDelta(); if (!paused && onFoot()) lockMouse(); }
$('mapov').addEventListener('click', toggleMap);
function drawChart(ctx, W, cx, cz, scale, big) {
  ctx.clearRect(0, 0, W, W); ctx.fillStyle = '#0e4a55'; ctx.fillRect(0, 0, W, W);
  const X = x => W / 2 + (x - cx) * scale, Z = z => W / 2 + (z - cz) * scale;
  if (big) { ctx.strokeStyle = 'rgba(255,255,255,.07)'; ctx.lineWidth = 1; for (let g = -WORLD; g <= WORLD; g += 300) { ctx.beginPath(); ctx.moveTo(X(g), Z(-WORLD)); ctx.lineTo(X(g), Z(WORLD)); ctx.moveTo(X(-WORLD), Z(g)); ctx.lineTo(X(WORLD), Z(g)); ctx.stroke(); } }
  for (const I of islands) {
    if (!P.found.includes(I.id)) continue;
    ctx.fillStyle = I.port ? '#7fc46a' : '#e6d29a'; ctx.beginPath();
    for (let k = 0; k <= 36; k++) { const a = k / 36 * TAU, rr = islandR(I, a); ctx.lineTo(X(I.x + Math.cos(a) * rr), Z(I.z + Math.sin(a) * rr)); }
    ctx.fill();
    if (!I.port && !P.looted.includes(I.id)) { ctx.strokeStyle = '#ff3b3b'; ctx.lineWidth = big ? 4 : 3; const s = big ? 9 : 6, x = X(I.x), z = Z(I.z); ctx.beginPath(); ctx.moveTo(x - s, z - s); ctx.lineTo(x + s, z + s); ctx.moveTo(x + s, z - s); ctx.lineTo(x - s, z + s); ctx.stroke(); }
    if (big || I.port) { ctx.fillStyle = '#fff'; ctx.font = `700 ${big ? 20 : 18}px Nunito, sans-serif`; ctx.textAlign = 'center'; ctx.fillText(I.name, X(I.x), Z(I.z) - Math.max(8, I.r * 1.2 * scale) - 6); }
  }
  for (const p of pirates) { if (p.V.sinking) continue; ctx.fillStyle = '#ff4d4d'; ctx.beginPath(); ctx.arc(X(p.V.pos.x), Z(p.V.pos.z), 6, 0, TAU); ctx.fill(); }
  ctx.save(); ctx.translate(X(PV.pos.x), Z(PV.pos.z)); ctx.rotate(-PV.h + Math.PI); ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.moveTo(0, -12); ctx.lineTo(8, 10); ctx.lineTo(-8, 10); ctx.closePath(); ctx.fill(); ctx.restore();
  ctx.save(); ctx.translate(big ? 60 : W / 2, big ? 60 : 34); ctx.rotate(-WX.dir + Math.PI); ctx.strokeStyle = '#ff6b4a'; ctx.lineWidth = 4; ctx.beginPath(); ctx.moveTo(0, -20); ctx.lineTo(0, 20); ctx.moveTo(-8, -10); ctx.lineTo(0, -20); ctx.lineTo(8, -10); ctx.stroke(); ctx.restore();
}
function drawBigMap() { const c = $('bigmap'), ctx = c.getContext('2d'); drawChart(ctx, 1000, 0, 0, 1000 / (WORLD * 2 + 400), true); ctx.fillStyle = 'rgba(255,255,255,.85)'; ctx.font = '700 22px Nunito, sans-serif'; ctx.textAlign = 'right'; ctx.fillText('Sea chart · red X = buried treasure · red dot = pirate · click or M to close', 980, 975); ctx.textAlign = 'left'; ctx.fillText('Wind', 100, 68); }

function sinkPlayer() { P.sunk = true; P.hp = 0; PV.sinking = true; dig = null; msg('The hull is breached! She is going down!', '#ff4d4d'); setTimeout(() => { $('dead').classList.remove('hidden'); paused = true; }, 6000); }
$('btnRespawn').addEventListener('click', () => {
  const opts = ports.filter(I => P.found.includes(I.id)); let best = opts[0], bd = 1e9;
  for (const I of opts) { const d = Math.hypot(I.x - PV.pos.x, I.z - PV.pos.z); if (d < bd) { bd = d; best = I; } }
  P.gold = Math.floor(P.gold / 2); for (const k in P.crew) P.crew[k] = Math.floor(P.crew[k] / 2); P.crew.sailor = Math.max(2, P.crew.sailor);
  P.hp = maxHp(); P.sunk = false; P.food = Math.max(P.food, 6); P.shot = Math.max(P.shot, 30); PV.moored = false; Object.assign(PV, { sinking: false, sinkT: 0, heave: 0, heaveV: 0, pitch: 0, pitchV: 0, roll: 0, rollV: 0, yawRate: 0 });
  PV.pos.set(best.dockX, 0, best.dockZ); PV.h = Math.atan2(best.dockX - best.x, best.dockZ - best.z); PV.vel.set(0, 0, 0); PV.sail = 1;
  for (const p of [...pirates]) removePirate(p); spawnTimer = 40; refreshPlayerShip();
  $('dead').classList.add('hidden'); paused = false; clock.getDelta(); save();
});

/* ---------------- player update ---------------- */
function updatePlayer(dt, T) {
  const steer = onFoot() ? 0 : (keys.KeyA || keys.ArrowLeft ? 1 : 0) - (keys.KeyD || keys.ArrowRight ? 1 : 0);
  if (onFoot() && !paused) { let turn = (keys.ArrowRight ? 1 : 0) - (keys.ArrowLeft ? 1 : 0);
    if (!document.pointerLockElement && cam.drag && edgeLook.x >= 0) { const W = innerWidth, m = W * 0.06; if (edgeLook.x < m) turn -= clamp(1 - edgeLook.x / m, 0, 1.5); else if (edgeLook.x > W - m) turn += clamp((edgeLook.x - (W - m)) / m, 0, 1.5); }
    if (turn) (LAND.st.on ? LAND : FP).look(turn * 2.6 * dt * (keys.ArrowRight || keys.ArrowLeft ? 1 : SET.sens), 0); } // arrow keys turn on foot, all the way round
  if (FP.st.on && !P.sunk) FP.update(dt, (keys.KeyW || keys.ArrowUp ? 1 : 0) - (keys.KeyS || keys.ArrowDown ? 1 : 0), (keys.KeyD ? 1 : 0) - (keys.KeyA ? 1 : 0), keys.ShiftLeft || keys.ShiftRight, PV.roll, jumpReq, keys.ControlLeft || keys.ControlRight);
  if (FP.st.on && P.sunk) setFP(false);
  if (LAND.st.on) LAND.update(dt, (keys.KeyW || keys.ArrowUp ? 1 : 0) - (keys.KeyS || keys.ArrowDown ? 1 : 0), (keys.KeyD ? 1 : 0) - (keys.KeyA ? 1 : 0), keys.ShiftLeft || keys.ShiftRight, jumpReq, keys.ControlLeft || keys.ControlRight);
  jumpReq = false;
  PV.step(dt, P.sunk ? 0 : steer);
  if (PV.moored) { const M = TOWNS.moor; PV.pos.x = M.x; PV.pos.z = M.z; PV.h = M.h; PV.vel.set(0, 0, 0); PV.yawRate = 0; PV.sail = 0; }
  else if (!P.sunk) collideIslands(PV, true);
  const edge = WORLD + 450;
  if (Math.abs(PV.pos.x) > edge || Math.abs(PV.pos.z) > edge) { PV.pos.x = clamp(PV.pos.x, -edge, edge); PV.pos.z = clamp(PV.pos.z, -edge, edge); PV.vel.multiplyScalar(0.9); if (T - (P.edgeT || 0) > 6) { P.edgeT = T; msg('Uncharted waters. The crew refuses to sail further.'); } }
  PV.place();
  animateShip(PS, dt, T, PV.sail, PV.app, PV.rudder, true, Math.atan2(PV.app.ax, PV.app.az) - PV.h);
  if (P.sunk) return;
  // dangerous heel in strong winds
  const heelDeg = Math.abs(PV.roll) * 57.3;
  if (Math.abs(PV.heelT) > 0.42) {
    P.strain += dt;
    if (P.strain > 2.5) { P.strain = 0; damage(PV, Math.round(4 + (Math.abs(PV.heelT) - 0.4) * 30)); sfx.crash(); msg('She is heeling dangerously and the rigging is parting! Reef the sails (S).', '#ff8c61'); }
  } else P.strain = Math.max(0, P.strain - dt);
  P.heelDeg = heelDeg;
  // provisions: eaten at sea, not while tied up in port
  if (!PV.moored) {
    const was = P.food; P.food = Math.max(0, P.food - dt * crewCount() / 8 / 240);
    if (was > 2 && P.food <= 2) msg('The purser warns: two days of provisions left.', '#ffd166');
    if (was > 0 && P.food <= 0) { msg('The provisions are gone! The crew is weakening. Make for port.', '#ff8c61'); refreshPlayerShip(); }
  }
  if (P.food <= 0 && !PV.moored) {
    P.starveT += dt;
    if (P.starveT > 120) { P.starveT = 0; const k = ['gunner', 'carpenter', 'sailor'].find(k => P.crew[k] > (k === 'sailor' ? 2 : 0)); if (k) { P.crew[k]--; refreshPlayerShip(); msg(`A hungry ${k} deserted in the night.`, '#ff8c61'); } }
  } else if (P.starveT) { P.starveT = 0; refreshPlayerShip(); }
  if (P.crew.carpenter && P.food > 0 && T - P.lastHit > 10 && P.hp < maxHp()) P.hp = Math.min(maxHp(), P.hp + P.crew.carpenter * 0.3 * dt);
  P.reload[0] = Math.max(0, P.reload[0] - dt); P.reload[1] = Math.max(0, P.reload[1] - dt);
  // wake & spray
  const u = PV.u, [fx, fz] = PV.fwd, [rx, rz] = PV.stbd;
  wakeEmit(PV, dt);
  shipEffects(dt, u, fx, fz, rx, rz);
  if (PV.pitchV < -0.12 && u > 2.5 && R() < dt * 20) {
    const bx = PV.pos.x + fx * 14, bz = PV.pos.z + fz * 14, y = waveH(bx, bz);
    for (let k = 0; k < 6; k++) { const s = R() < 0.5 ? 1 : -1; fx_spray(bx + rx * s * 2, y + 0.5, bz + rz * s * 2, rx * s * (3 + R() * 4) + fx * u * 0.6, 4 + R() * 6 + u, rz * s * (3 + R() * 4) + fz * u * 0.6); }
  }
  const sight = P.crew.navigator ? 1100 : 600;
  for (const I of islands) if (!P.found.includes(I.id) && Math.hypot(I.x - PV.pos.x, I.z - PV.pos.z) < sight + I.r) { P.found.push(I.id); msg(`Land ho! ${I.name} sighted.`); }
}
// effects you see and hear on board: green water and spray over the bow in a seaway, water streaming from the scuppers,
// wet decks, the hull creaking as she rolls, the rigging singing in a gale
let creakT = 2, lastRollV = 0, scupT = 0, slapT = 0;
const _sp = new V3();
function shipEffects(dt, u, fwx, fwz, rx, rz) {
  const sea = SEA.hs, bowDip = -PV.pitchV;
  if (bowDip > 0.06 && sea > 1.0 && R() < dt * (6 + sea * 4)) { // the bow buries into a sea: a sheet of spray bursts up and blows aft over the forecastle
    PS.body.updateMatrixWorld(); const n = 6 + Math.floor(sea * 3);
    for (let k = 0; k < n; k++) { _sp.set((R() - 0.5) * 3.2, deckY(0.93) + 0.3, tz(0.95)); PS.body.localToWorld(_sp);
      const up = 4 + R() * 4 + sea * 1.2, aft = 2 + u * 0.6 + R() * 3, ww = WX.speed * 0.12;
      fx({ pos: _sp.clone(), vel: new V3(PV.vel.x - fwx * aft + rx * (R() - 0.5) * 4 + Math.sin(WX.dir) * ww, up, PV.vel.z - fwz * aft + rz * (R() - 0.5) * 4 + Math.cos(WX.dir) * ww), size: 0.6 + R() * 0.6, life: 1.6, g: 9.8, drag: 0.6, op: 0.75, color: SPRAY, grow: 2.2 }); }
    WX.wet = Math.min(1, WX.wet + 0.03 * sea);
    if (slapT <= 0) { slapT = 0.7; sfx.slap(clamp(0.12 + sea * 0.08, 0.1, 0.5)); }
  }
  slapT -= dt;
  // water sloshing out of the lee scuppers when the deck is awash
  scupT -= dt;
  if (WX.wet > 0.25 && scupT <= 0) { scupT = 0.12; const low = PV.roll > 0 ? -1 : 1; PS.body.updateMatrixWorld();
    for (let t = 0.14; t < 0.86; t += 0.08) { if (R() > WX.wet * 0.5 + Math.abs(PV.roll) * 2) continue; const y = deckY(t) + 0.04; _sp.set(low * (hullHalf(t, y) + 0.18), y, tz(t)); PS.body.localToWorld(_sp);
      fx({ pos: _sp.clone(), vel: new V3(PV.vel.x + rx * low * 1.2, -0.5, PV.vel.z + rz * low * 1.2), size: 0.22, life: 0.8, g: 9.8, drag: 0.1, op: 0.55, color: SPRAY, grow: 1.6 }); } }
  // creaks as the roll reverses, louder in a big sea; the rigging whistles in a gale
  creakT -= dt;
  if ((Math.sign(PV.rollV) !== Math.sign(lastRollV) && Math.abs(PV.roll) > 0.03 && creakT < 0) || creakT < -6 + sea) { sfx.creak(clamp(0.05 + sea * 0.05 + Math.abs(PV.roll) * 0.6, 0.05, 0.4)); creakT = 1.2 + R() * 2; }
  lastRollV = PV.rollV;
  sfx.whistle(smooth(22, 42, WX.speed));
  // wet decks: darker, glossier planks
  if (PS.deckMat) { PS.deckMat.roughness = 1 - WX.wet * 0.6; PS.deckMat.color.setScalar(1 - WX.wet * 0.32); PS.deckMat.envMapIntensity = 1 + WX.wet * 1.5; }
  PS.gust = WX.gust; PS.rough = WX.s;
}
function fx_spray(x, y, z, vx, vy, vz) { fx({ pos: new V3(x, y, z), vel: new V3(vx, vy, vz), size: 0.8, life: 1.4, g: 12, drag: 0.5, op: 0.8, color: SPRAY, grow: 2 }); }
function wakeEmit(V, dt) {
  V.wakeT = (V.wakeT || 0) - dt;
  const u = V.u;
  if (V.wakeT > 0 || Math.abs(u) < 0.6) return;
  V.wakeT = 0.09;
  const [fx, fz] = V.fwd, [rx, rz] = V.stbd, k = clamp(u / 6, 0, 1);
  const sx = V.pos.x - fx * 15, sz = V.pos.z - fz * 15;
  wakeAt(sx + (R() - 0.5) * 2, sz + (R() - 0.5) * 2, 3.5, 0.3 * k + 0.1, 12, -fx * 0.5, -fz * 0.5, 1.1);
  for (const s of [-1, 1]) {
    const bx = V.pos.x + fx * 12 + rx * s * 2.6, bz = V.pos.z + fz * 12 + rz * s * 2.6;
    wakeAt(bx, bz, 2.2, 0.7 * k, 9, rx * s * u * 0.35, rz * s * u * 0.35, 1.3);
    const mx = V.pos.x + rx * s * 4.3, mz = V.pos.z + rz * s * 4.3;
    if (R() < 0.5) wakeAt(mx, mz, 1.8, 0.4 * k, 6, rx * s * 0.6, rz * s * 0.6, 1);
  }
}

/* ---------------- HUD ---------------- */
let hudT = 0;
function updateHUD() {
  $('gold').textContent = Math.floor(P.gold);
  $('hpbar').style.width = clamp(P.hp / maxHp() * 100, 0, 100) + '%';
  $('hptxt').textContent = `Hull ${Math.max(0, Math.ceil(P.hp))} / ${maxHp()}`;
  $('crewtxt').textContent = `${HULL[P.up.hull].name} · crew ${crewCount()}/${HULL[P.up.hull].berths}: ${P.crew.sailor} sailors, ${P.crew.gunner} gunners, ${P.crew.carpenter} carpenters${P.crew.navigator ? ', navigator' : ''}`;
  $('progress').textContent = `Provisions ${Math.ceil(P.food)} days · Shot ${P.shot} · Treasures ${P.looted.length}/${treasureIsles.length} · Pirates sunk ${P.sunkCount}`;
  $('progress').style.color = P.food < 2 || P.shot < gunsPerSide() * 2 ? '#ff8c61' : '';
  $('wxname').textContent = wxName(); $('wxname').style.color = WXK[WX.kind].col || '#fff';
  $('seatxt').textContent = `Sea ${seaName(SEA.hs)} · waves ${SEA.hs.toFixed(1)} m · swell ${SEA.swellH.toFixed(1)} m from ${compassPt(PREVAILING + Math.PI)}${WX.gust > 4 ? ' · gusting' : ''}`;
  $('windarrow').style.transform = `rotate(${(-angDiff(WX.dir, PV.h)) * 180 / Math.PI}deg)`;
  $('windtxt').textContent = `True wind ${Math.round(WX.speed)} kn · apparent ${Math.round(PV.app.va * 1.944)} kn`;
  const d = PV.app.beta * 57.3;
  $('pos').textContent = d < 40 ? 'In irons: sails aback' : d < 60 ? 'Close-hauled' : d < 110 ? 'Beam reach' : d < 150 ? 'Broad reach' : 'Running before the wind';
  $('pos').style.color = d < 45 ? '#ff8c61' : '#5ee0a0';
  $('spd').textContent = (PV.u * 1.944).toFixed(1);
  $('sails').textContent = ['steerage way', 'topsails', 'courses', 'all plain sail'][PV.sail];
  const heel = Math.abs(PV.roll) * 57.3;
  $('heel').textContent = `Heel ${heel.toFixed(0)}° · leeway ${Math.abs(PV.leeway * 57.3).toFixed(0)}° · rudder ${PV.rudder > 0.05 ? 'port' : PV.rudder < -0.05 ? 'starboard' : 'amidships'}`;
  $('heel').style.color = Math.abs(PV.heelT) > 0.42 ? '#ff8c61' : '';
  $('forecast').textContent = P.crew.navigator ? `Navigator: ${WX.target > 0.8 && WX.s < 0.7 ? 'storm within the hour' : WX.target > WX.s + 0.1 ? 'weather worsening' : WX.target < WX.s - 0.1 ? 'weather easing' : 'steady weather'}` : '';
  const rtm = reloadTime();
  $('rlP').style.width = (100 - P.reload[0] / rtm * 100) + '%'; $('rlS').style.width = (100 - P.reload[1] / rtm * 100) + '%';
  $('rlP').style.background = P.reload[0] > 0 ? '#ffd166' : '#5ee0a0'; $('rlS').style.background = P.reload[1] > 0 ? '#ffd166' : '#5ee0a0';
  let pr = '';
  if (!P.sunk && !paused) {
    const [port, pd] = nearest(ports);
    const [ti, td] = nearest(treasureIsles.filter(I => !P.looted.includes(I.id)));
    if (LAND.st.on) { const sh = LAND.near(); pr = sh ? `Press F to trade with ${sh.name}` : LAND.nearGangway() ? 'Press F to go back aboard' : ''; }
    else if (PV.moored) pr = FP.st.on ? (nearShipGangway() ? 'Press F to cross the gangway ashore' : '') : `Moored at ${townIsle.name} · F go ashore · W cast off`;
    else if (port.town && pd < 110) pr = `Press F to moor at ${port.name} and go ashore`;
    else if (pd < 110) pr = `Press F to dock at ${port.name}`;
    else if (ti && td < 80 && !dig) pr = Math.abs(PV.u) > 1.6 ? `Treasure on ${ti.name}! Reef sails and slow down, then press F` : `Press F to send the longboat ashore to dig on ${ti.name}`;
    else if (dig) pr = `Digging on ${dig.I.name}... hold position`;
    else if (pd < 300) pr = port.town ? `${port.name}: a harbor town you can walk around` : `${port.name}: under the fort's guns, pirates keep away`;
  }
  $('prompt').textContent = pr;
  hudT -= 1; if (hudT <= 0) { hudT = 4; drawChart($('mini').getContext('2d'), 360, PV.pos.x, PV.pos.z, 360 / 1500, false); }
}

/* ---------------- start ---------------- */
function begin(cont) {
  sfx.init();
  if (cont && load()) applyLooted(); else { try { localStorage.removeItem(SAVE); } catch (e) { } }
  refreshPlayerShip();
  $('start').classList.add('hidden'); $('hud').classList.remove('hidden');
  started = true; paused = false; clock.getDelta();
  msg('Welcome aboard, captain. Set sail with W, steer with A and D.');
  if (!cont) msg('Harbors sell upgrades and crew. Islands with a red X hide treasure.');
  if (townIsle) msg(`${townIsle.name} lies nearby: moor at its pier to go ashore and buy supplies.`, '#5ee0a0');
}
$('btnNew').addEventListener('click', () => begin(false));
$('btnCont').addEventListener('click', () => begin(true));

/* ---------------- main loop ---------------- */
const clock = new THREE.Clock();
let saveT = 30;
const _fogGrey = new THREE.Color(0xaab4b8);
const shV = new V3(), shV2 = new V3(), camPos = new V3(), look = new V3(), sunCol = new THREE.Color(), amb = new THREE.Color(), fogC = new THREE.Color();
camera.position.set(PV.pos.x + 60, 25, PV.pos.z + 60);
let envT = 0, gullT = 5;
const focusV = new V3();
// frame-rate meter and Auto quality: if the game runs below ~32 fps for a few seconds, drop one quality step
const perf = { n: 0, t: 0, low: 0 };
function trackFps(raw) {
  perf.n++; perf.t += raw; if (perf.t < 1) return;
  const fps = perf.n / perf.t; perf.n = 0; perf.t = 0;
  if (SET.fps) $('fps').textContent = `${Math.round(fps)} fps · ${SET.quality === 'auto' ? 'auto ' + autoQ : SET.quality}`;
  if (SET.quality !== 'auto' || paused || !started) { perf.low = 0; return; }
  perf.low = fps < 32 ? perf.low + 1 : 0;
  if (perf.low >= 4 && autoQ !== 'low') { autoQ = autoQ === 'high' ? 'medium' : 'low'; perf.low = -6; applyQuality(); msg(`Graphics set to ${autoQ} to keep the game smooth (change it in the pause menu).`); }
}
function frame() {
  const rawDt = clock.getDelta(), dt = Math.min(rawDt, 0.05);
  trackFps(rawDt);
  if (!paused || !started) {
    clockT.t += dt; const T = clockT.t;
    updateWeather(dt);
    if (started) {
      updatePlayer(dt, T);
      managePirates(dt);
      for (const p of [...pirates]) updatePirate(p, dt, T);
      updateBalls(dt); updateLoot(dt, T); updateDig(dt);
      saveT -= dt; if (saveT <= 0) { saveT = 30; save(); }
    } else {
      PV.step(dt, 0); PV.place(); animateShip(PS, dt, T, 2, PV.app, 0, true, Math.atan2(PV.app.ax, PV.app.az) - PV.h);
    }
    updateFx(dt);
  }
  const storm = smooth(0.5, 0.92, WX.s);
  // camera
  if (!cam.drag) { cam.idle += dt; if (cam.idle > 5) cam.yaw = lerp(cam.yaw, 0, dt * 0.4); }
  const ya = PV.h + Math.PI + cam.yaw + (started ? 0 : clockT.t * 0.04);
  const cd = started ? cam.dist : 90, cp = started ? cam.pitch : 0.12;
  camPos.set(PV.pos.x + Math.sin(ya) * cd * Math.cos(cp), PV.heave + 8 + cd * Math.sin(cp), PV.pos.z + Math.cos(ya) * cd * Math.cos(cp));
  camera.position.lerp(camPos, camera.position.distanceTo(camPos) > 250 ? 1 : clamp(dt * 3, 0, 1));
  camera.position.y = Math.max(camera.position.y, waveH(camera.position.x, camera.position.z) + 3);
  if (shake > 0) { camera.position.x += (R() - 0.5) * shake; camera.position.y += (R() - 0.5) * shake; shake = Math.max(0, shake - dt * 1.5); }
  look.set(PV.pos.x, PV.heave + 10, PV.pos.z); camera.lookAt(look);

  // sky, lighting, ocean
  if (FP.st.on) FP.placeCamera(camera);
  if (LAND.st.on) LAND.placeCamera(camera);
  if (window.__camO) { camera.position.copy(window.__camO.p); camera.lookAt(window.__camO.t); }
  const WS = LAND.st.on ? LAND.st : FP.st;
  { const fov = WS.on && !WS.tp ? 72 + smooth(3, 4.6, WS.speed) * 6 : 55; if (Math.abs(camera.fov - fov) > 0.05) { camera.fov = lerp(camera.fov, fov, clamp(dt * 6, 0, 1)); camera.updateProjectionMatrix(); } }
  PS.captain.g.visible = !LAND.st.on;
  if (FP.st.on) { // your captain walks the deck (in first person you see your own body and legs when you look down, and cast a shadow)
    const c = PS.captain, st = FP.st, fp = !st.tp; c.head.visible = !fp; c.shoulders.visible = !fp; c.arms.forEach(a => { a.visible = true; }); // in first person your arms hang and swing at your sides, seen only when you look down
    c.g.position.set(st.x - (fp ? Math.sin(st.yaw) * (0.15 + st.crouch * 0.2) : 0), st.y, st.z - (fp ? Math.cos(st.yaw) * (0.15 + st.crouch * 0.2) : 0));
    const want = fp ? st.yaw : st.speed > 0.15 ? Math.atan2(st.vx, st.vz) : st.yaw;
    c.g.rotation.y += Math.atan2(Math.sin(want - c.g.rotation.y), Math.cos(want - c.g.rotation.y)) * clamp(dt * 8, 0, 1);
    c.speed = st.air > 0.01 ? 0 : st.speed; c.moveAng = Math.atan2(Math.sin(Math.atan2(st.vx, st.vz) - c.g.rotation.y), Math.cos(Math.atan2(st.vx, st.vz) - c.g.rotation.y)); c.air = st.air; c.crouch = st.crouch; if (st.dipV < -0.4 && !c.landT) { c.land = clamp(-st.dipV / 1.6, 0, 1); } c.landT = st.dipV < -0.4;
    animatePerson(c, dt, clockT.t, c.speed > 0.15 ? 'stroll' : 'idle');
    c.g.position.y = st.y + st.air + c.lift;
  }
  const below = FP.st.on ? FP.st.below : 0;
  { const tt = clockT.t; for (const L of PS.interior.lights) L.intensity = 6 * smooth(0, 1, below + (FP.st.on ? 0.15 : 0)) * (L.userData.flicker ? 0.75 + Math.sin(tt * 13) * 0.08 + Math.sin(tt * 7.3 + 1) * 0.1 : 1); }
  sky.update(dt, camera, PV.pos, false);
  const focus = LAND.st.on ? LAND.worldPos(focusV) : PV.pos;
  sun.position.copy(focus).addScaledVector(sky.sunDir, 400); sun.target.position.copy(focus);
  { // on foot the shadow map covers a tight area around you, so shadows of rigging, people and props are crisp
    const half = onFoot() ? 30 : 75, sc = sun.shadow.camera;
    if (sc.right !== half) { sc.left = sc.bottom = -half; sc.right = sc.top = half; sc.updateProjectionMatrix(); sun.shadow.normalBias = onFoot() ? 0.02 : 0.04; } }
  if (TOWNS) {
    if (!paused) TOWNS.update(dt, clockT.t, camera.position);
    if (PV.moored) { PS.body.updateMatrixWorld(true); TOWNS.placeGangway(PS.body.localToWorld(railLocal(P.gangSide)), true); } else TOWNS.placeGangway(null, false);
  }
  sun.intensity = lerp(3.4, 0.15, storm) * (1 - WX.fog * 0.55) * (1 + WX.flash * 2) * (1 - below * 0.9); // below decks only lantern light counts (avoids shadow-map leaks)
  sun.color.setRGB(1, 0.93, 0.83);
  hemi.intensity = (lerp(0.35, 0.6, storm) + WX.flash * 3) * (1 - below * 0.8);
  scene.environmentIntensity = (lerp(1, 0.55, storm) + WX.flash * 2) * (1 - below * 0.85);
  fogC.copy(sky.fogColor).multiplyScalar(lerp(1, 0.6, storm)).lerp(_fogGrey, WX.fog * 0.75);
  scene.fog.color.copy(fogC); scene.fog.density = lerp(0.00028, 0.0021, storm) + smooth(0.3, 0.6, WX.s) * 0.0002 + WX.fog * 0.0062;
  sunCol.setRGB(1, 0.93, 0.83).multiplyScalar(sun.intensity * 0.9);
  amb.copy(sky.ambient).multiplyScalar(1 + WX.flash * 3);
  { const ves = [PV, ...pirates.map(p => p.V)].filter(V => V && V.pos).sort((a, b) => a.pos.distanceToSquared(camera.position) - b.pos.distanceToSquared(camera.position));
    ocean.setVessels(ves, WX.dir, rain.visible === false ? 0 : clamp(rain.material.opacity / 0.5, 0, 1)); }
  ocean.update(camera.position, sky.sunDir, sunCol, amb, fogC, scene.fog.density, storm, WX.flash);
  updateWakes(dt, lerp(1, 0.35, storm));
  updateRain(dt);
  // island life: foliage sway, chimney smoke, moored boats riding the swell, storm spray
  FOLIAGE.uTime.value = clockT.t; FOLIAGE.uWind.value = 0.15 + WX.s * 1.1 + WX.gust * 0.03;
  updateIslandLOD(islands, camera.position.x, camera.position.z, dt || 0.25);
  envT -= dt;
  if (envT <= 0 && !paused) {
    envT = 0.25;
    for (const I of ports) {
      const d = Math.hypot(I.x - PV.pos.x, I.z - PV.pos.z); if (d > 900) continue;
      for (const c of I.chimneys) if (R() < 0.5) fx({ pos: c, vel: new V3(0, 1.4, 0), size: 1.2, life: 7, op: lerp(0.32, 0.12, storm), color: SMOKE, tex: 'smoke', grow: 3, drag: 0.2, wind: 0.12 });
    }
    if (storm > 0.25) for (let k = 0; k < 3 * storm; k++) {
      const a = R() * TAU, r = 25 + R() * 90, x = camera.position.x + Math.sin(a) * r, z = camera.position.z + Math.cos(a) * r;
      fx({ pos: new V3(x, waveH(x, z) + 0.5, z), vel: new V3(0, 2 + R() * 2, 0), size: 2.5 + R() * 2, life: 2.2, op: 0.35 * storm, color: SPRAY, tex: 'smoke', grow: 2.5, drag: 0.3, wind: 0.9 });
    }
  }
  for (const I of ports) for (const b of I.boats) {
    const y = waveH(b.x, b.z); b.g.position.y = y - 0.15;
    b.g.rotation.x = Math.sin(clockT.t * 1.1 + b.ph) * (0.04 + storm * 0.12); b.g.rotation.z = Math.sin(clockT.t * 0.9 + b.ph * 2) * (0.05 + storm * 0.15);
  }
  for (const I of ports) { if (I.beam) { I.beam.rotation.y = clockT.t * 0.8; I.beam.material.opacity = 0.03 + storm * 0.12; } if (I.flag) I.flag.rotation.y = Math.sin(clockT.t * 3) * 0.15 + WX.dir - Math.PI / 2; }
  renderer.toneMappingExposure = lerp(0.55, 0.75, storm) * (1 + below * 0.9);
  { const sp = shV.copy(camera.position).addScaledVector(sky.sunDir, 1000).project(camera), fwd = camera.getWorldDirection(shV2).dot(sky.sunDir);
    shafts.uniforms.uSun.value.set(sp.x * 0.5 + 0.5, sp.y * 0.5 + 0.5); shafts.uniforms.uAsp.value = camera.aspect;
    shafts.uniforms.uStr.value = 0.3 * smooth(0.05, 0.45, fwd) * smooth(-0.02, 0.12, sky.sunDir.y) * (1 - storm) * (1 - below); }
  if (below > 0.5) rain.visible = false;
  ocean.setShipMask(PS.body);
  sfx.ambient(WX.s * (1 - below * 0.6), WX.speed * (1 - below * 0.5), Math.abs(PV.u) * (1 - below * 0.5), WX.rainK, below);
  // gulls cry within earshot of land in fair weather
  if (started && !paused && (gullT -= dt) < 0) { gullT = 4 + R() * 9; const d = Math.min(...islands.map(I => Math.hypot(I.x - camera.position.x, I.z - camera.position.z) - I.r)); if (d < 260 && WX.rainK < 0.3) sfx.gull(0.07 * (1 - d / 260) * (1 - below)); }
  if (started) updateHUD();
  composer.render();
  requestAnimationFrame(frame);
}
window.__game = { gtao, shafts, bloom, grade, LAND, TOWNS, townIsle, goAshore, moorAtTown, reboard, openMenu, FP, setFP, PS, THREE, scene, camera, renderer, P, PV, WX, pirates, islands, ports, spawnPirate, press, keys, damage, begin, cam, sky, clockT };
sky.update(0, camera, PV.pos, true);
frame();
