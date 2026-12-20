// GPU Gerstner ocean with a matching CPU height sampler for buoyancy.
import * as THREE from 'three';
import { WX, clockT, wrand, TAU, GLSL_NOISE, clamp } from './state.js';

const G = 9.81;
export const PREVAILING = wrand() * TAU;           // direction the swell travels toward
// The sea is swell plus wind-sea. The long swell runs along the prevailing wind, builds slowly and lingers after a blow.
// The short wind-sea follows today's wind: it lives in two families of waves, and only a family that has faded to nothing is
// turned to a new heading, so the waves never jump. fam: -1 swell, 0/1 wind-sea family; off: spread around the family heading.
const SWELL = [[124, 1, 0], [79, 0.6, 0.42], [53, 0.42, -0.36]];
const WINDSEA = [[35, 0.27, 0.15], [23, 0.17, -0.5], [15.5, 0.1, 0.45], [10.2, 0.06, -0.2], [6.8, 0.035, 0.7]];
const mk = (L, a, o, fam) => { const k = TAU / L; return { L, k, a, w: Math.sqrt(G * k), off: o, fam, m: fam < 0 ? 1 : fam === 0 ? 1 : 0, dx: Math.sin(PREVAILING + o), dz: Math.cos(PREVAILING + o), p: wrand() * TAU }; };
export const WAVES = [...SWELL.map(([L, a, o]) => mk(L, a, o, -1)), ...WINDSEA.map(([L, a, o]) => mk(L, a, o, 0)), ...WINDSEA.map(([L, a, o]) => mk(L * 1.07, a, o, 1))];
export const SEA = { fam: [{ dir: PREVAILING, wt: 1 }, { dir: PREVAILING, wt: 0 }], sea: 0.15, swell: 0.15, hs: 0, swellH: 0 };
export const OC = { Q: 0.4, isl: [] };
// waves lose height in the lee of land: within ~140 m of a shore the sea calms, down to a third right at the beach
export function shelter(x, z) {
  let shore = 1e4;
  for (const I of OC.isl) { const dx = x - I.x, dz = z - I.z, dl = Math.hypot(dx, dz); if (dl > I.r * 1.45 + 160) continue;
    const a = Math.atan2(dz, dx), fr = 1 + 0.16 * Math.sin(3 * a + I.s1) + 0.08 * Math.sin(5 * a + I.s2) + 0.05 * Math.sin(11 * a + I.s3); shore = Math.min(shore, dl - I.r * fr); }
  const k = Math.min(1, Math.max(0, shore / 140)); return 0.35 + 0.65 * k * k * (3 - 2 * k);
}
const NW = WAVES.length;

// Height of the displaced surface at world (x,z): invert the horizontal Gerstner shift by fixed-point iteration.
export function waveH(x, z) {
  const t = clockT.t, A = WX.amp * shelter(x, z), Q = OC.Q;
  let px = x, pz = z;
  for (let it = 0; it < 3; it++) {
    let sx = 0, sz = 0;
    for (let i = 0; i < NW; i++) { const w = WAVES[i]; const c = Q * w.a * w.m * A * Math.cos(w.k * (w.dx * px + w.dz * pz) - w.w * t + w.p); sx += w.dx * c; sz += w.dz * c; }
    px = x - sx; pz = z - sz;
  }
  let h = 0;
  for (let i = 0; i < NW; i++) { const w = WAVES[i]; h += w.a * w.m * A * Math.sin(w.k * (w.dx * px + w.dz * pz) - w.w * t + w.p); }
  return h;
}
// Orbital surface velocity (horizontal) at a point, used to drift floating debris.
export function waveVel(x, z) {
  const t = clockT.t, A = WX.amp * shelter(x, z); let vx = 0, vz = 0;
  for (let i = 0; i < 3; i++) { const w = WAVES[i]; const s = Math.sin(w.k * (w.dx * x + w.dz * z) - w.w * t + w.p) * w.a * w.m * A * w.w * OC.Q; vx += w.dx * s; vz += w.dz * s; }
  return [vx, vz];
}

const VERT = `
uniform float uTime, uAmp, uQ;
uniform vec4 uW[${NW}];
uniform vec2 uWP[${NW}];
varying vec3 vWorld; varying vec2 vP0; varying float vH; varying float vShore;

uniform vec4 uIsl[32]; uniform vec3 uIslS[32]; uniform int uIslN;
float shoreDist(vec2 p, float reach){
  float shore = 1e4;
  for (int i = 0; i < 32; i++) {
    if (i >= uIslN) break;
    vec4 I = uIsl[i]; vec2 d = p - I.xy; float dl = length(d);
    if (dl > I.z * 1.45 + reach) continue;
    float a = atan(d.y, d.x); vec3 S = uIslS[i];
    float fr = 1.0 + 0.16 * sin(3.0 * a + S.x) + 0.08 * sin(5.0 * a + S.y) + 0.05 * sin(11.0 * a + S.z);
    shore = min(shore, dl - I.z * fr);
  }
  return shore;
}
float shelterK(float shore){ float k = clamp(shore / 140.0, 0.0, 1.0); return 0.35 + 0.65 * k * k * (3.0 - 2.0 * k); }

void main(){
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vec2 p0 = wp.xz;
  float dist = length(p0 - cameraPosition.xz);
  float sh0 = shoreDist(p0, 160.0); vShore = sh0; float shel = shelterK(sh0);
  vec3 disp = vec3(0.0);
  for (int i = 0; i < ${NW}; i++) {
    vec4 w = uW[i]; float L = 6.2831853 / w.z;
    float fade = 1.0 - smoothstep(L * 12.0, L * 40.0, dist);
    float A = w.w * uAmp * fade * shel;
    float f = w.z * dot(w.xy, p0) - uWP[i].x * uTime + uWP[i].y;
    float c = cos(f), s = sin(f);
    disp.x += uQ * A * w.x * c; disp.z += uQ * A * w.y * c; disp.y += A * s;
  }
  wp.xyz += disp;
  vWorld = wp.xyz; vP0 = p0; vH = disp.y;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

const FRAG = `
uniform float uTime, uAmp, uQ, uFogDensity, uStorm, uFlash, uFoamAmt;
uniform vec4 uW[${NW}];
uniform vec2 uWP[${NW}];
uniform samplerCube uEnv;
uniform vec3 uSunDir, uSunColor, uDeep, uScatter, uLagoon, uAmbient, uFogColor;
uniform mat4 uShipInv;
uniform vec4 uVes[6]; uniform int uVesN; uniform vec2 uWind; uniform float uRain, uWindK, uGust, uFog;
varying vec3 vWorld; varying vec2 vP0; varying float vH; varying float vShore;
${GLSL_NOISE}

uniform vec4 uIsl[32]; uniform vec3 uIslS[32]; uniform int uIslN;
float shoreDist(vec2 p, float reach){
  float shore = 1e4;
  for (int i = 0; i < 32; i++) {
    if (i >= uIslN) break;
    vec4 I = uIsl[i]; vec2 d = p - I.xy; float dl = length(d);
    if (dl > I.z * 1.45 + reach) continue;
    float a = atan(d.y, d.x); vec3 S = uIslS[i];
    float fr = 1.0 + 0.16 * sin(3.0 * a + S.x) + 0.08 * sin(5.0 * a + S.y) + 0.05 * sin(11.0 * a + S.z);
    shore = min(shore, dl - I.z * fr);
  }
  return shore;
}
float shelterK(float shore){ float k = clamp(shore / 140.0, 0.0, 1.0); return 0.35 + 0.65 * k * k * (3.0 - 2.0 * k); }

float hullB(float t){ return t < 0.45 ? 4.4 * (0.74 + 0.26 * sin(t / 0.45 * 1.5708)) : 4.4 * pow(max(0.0, 1.0 - pow((t - 0.45) / 0.55, 2.0)), 0.55); }
// foam and wave relief made by ships: a churned ring hugging the hull (piled up at the bow), the turbulent track astern
// and the two diverging Kelvin arms that spread from the bow at about 19.5 degrees. Returns (foam, ripple strength, ripple phase, unused).
vec3 shipWake(vec2 p, out vec2 grad){
  float foam = 0.0, rip = 0.0; grad = vec2(0.0);
  for (int i = 0; i < 6; i++) {
    if (i >= uVesN) break;
    vec4 S = uVes[i]; vec2 f = vec2(sin(S.z), cos(S.z)), r = vec2(-f.y, f.x), d = p - S.xy;
    float al = dot(d, f), cr = dot(d, r), acr = abs(cr), spd = S.w, k = smoothstep(0.4, 5.0, spd);
    if (al > 30.0 || al < -40.0 - spd * 45.0 || acr > 12.0 + max(0.0, 15.0 - al) * 0.42) continue;
    float t = (al + 15.0) / 30.0, b = hullB(clamp(t, 0.0, 1.0));
    float dh = t > 1.0 ? length(vec2(al - 15.0, cr)) : t < 0.0 ? length(vec2(al + 15.0, max(acr - b, 0.0))) : acr - b;
    float bow = smoothstep(0.55, 1.0, t);
    foam += (1.0 - smoothstep(0.0, 0.6 + spd * (0.12 + bow * 0.25), dh)) * (0.25 + k * (0.6 + bow * 0.6));
    float ab = 15.0 - al;                                           // distance aft of the bow
    if (ab > 0.0) {
      float armX = b * 0.6 + ab * 0.354, armD = acr - armX, wdt = 0.35 + ab * 0.018;
      float arm = exp(-armD * armD / (wdt * wdt)) * exp(-ab / (30.0 + spd * 14.0)) * k;
      foam += arm * 0.32; rip += arm;
      grad += r * sign(cr) * arm * sin(ab * 0.9 - spd * uTime * 0.6) * 0.35;  // the arms are ridges of short waves
      float aft = -(al + 15.0);
      if (aft > -20.0) { float tw = 2.6 + max(aft, 0.0) * 0.05;
        float turb = (1.0 - smoothstep(tw * 0.5, tw * 1.3, acr)) * exp(-max(aft, 0.0) / (22.0 + spd * 10.0)) * smoothstep(-8.0, 0.0, aft) * k * 1.2;
        foam += turb; rip += turb * 0.6; }
    }
  }
  return vec3(foam, rip, 0.0);
}
void main(){
  { // keep the sea out of the player's hull (seen from the deck and below decks)
    vec3 l = (uShipInv * vec4(vWorld, 1.0)).xyz; float t = (l.z + 15.0) / 30.0;
    if (t > 0.0 && t < 1.0 && l.y < 6.0) {
      float b = t < 0.45 ? 4.4 * (0.74 + 0.26 * sin(t / 0.45 * 1.5708)) : 4.4 * pow(max(0.0, 1.0 - pow((t - 0.45) / 0.55, 2.0)), 0.55);
      if (abs(l.x) < b * 1.0) discard;
    }
  }
  vec2 p0 = vP0;
  vec3 toCam = cameraPosition - vWorld; float dist = length(toCam); vec3 V = toCam / dist;
  vec3 N = vec3(0.0, 1.0, 0.0); float jac = 1.0; float shel = shelterK(vShore);
  for (int i = 0; i < ${NW}; i++) {
    vec4 w = uW[i]; float L = 6.2831853 / w.z;
    float fade = 1.0 - smoothstep(L * 12.0, L * 40.0, dist);
    float A = w.w * uAmp * fade * shel;
    float f = w.z * dot(w.xy, p0) - uWP[i].x * uTime + uWP[i].y;
    float c = cos(f), s = sin(f);
    N.x -= w.x * w.z * A * c; N.z -= w.y * w.z * A * c; N.y -= uQ * w.z * A * s;
    jac -= uQ * w.z * A * s;
  }
  N = normalize(N);
  // capillary ripples
  float df = 1.0 - smoothstep(20.0, 320.0, dist);
  float e = 0.12;
  vec2 q = vWorld.xz * 0.32 + vec2(uTime * 0.21, uTime * 0.13);
  float n0 = fbm4(q), nx = fbm4(q + vec2(e, 0.0)), nz = fbm4(q + vec2(0.0, e));
  vec2 q2 = vWorld.xz * 1.1 + vec2(-uTime * 0.37, uTime * 0.29);
  float m0 = vnoise(q2), mx = vnoise(q2 + vec2(e, 0.0)), mz = vnoise(q2 + vec2(0.0, e));
  // cat's paws: gust patches darken and roughen the water as they run downwind (same field the ship feels)
  float gustP = smoothstep(0.56, 0.74, fbm4(vWorld.xz * 0.006 - uWind * uTime * 0.05)) * uGust;
  float rs = (0.5 + uStorm * 0.9) * df * uWindK * (1.0 + gustP * 1.6);
  N = normalize(N + vec3(((n0 - nx) * 1.6 + (m0 - mx) * 0.7) * rs * 0.6, 0.0, ((n0 - nz) * 1.6 + (m0 - mz) * 0.7) * rs * 0.6));
  { // short wind waves: a fan of small crests running downwind, which catch the sun as glitter
    vec2 g = vec2(0.0); float wa = atan(uWind.y, uWind.x);
    for (int i = 0; i < 9; i++) {
      float fi = float(i), L = 0.7 + fi * 0.45, ang = wa + (fract(fi * 0.618 + 0.31) - 0.5) * 2.4, kk = 6.2831853 / L;
      vec2 dir = vec2(cos(ang), sin(ang)); float ph = kk * dot(dir, vWorld.xz) - sqrt(9.81 * kk) * uTime + fi * 1.7;
      float amp = (0.008 + 0.002 * fi) * (0.7 + uStorm * 0.8) * (1.0 - smoothstep(L * 12.0, L * 45.0, dist)) * uWindK * (1.0 + gustP * 1.5);
      g += dir * kk * amp * cos(ph);
    }
    N = normalize(N - vec3(g.x, 0.0, g.y) * shel);
  }
  vec2 wg; vec3 wk = shipWake(vWorld.xz, wg);
  N = normalize(N - vec3(wg.x, 0.0, wg.y) * (1.0 - smoothstep(60.0, 400.0, dist)));
  if (uRain > 0.01) { // raindrops: expanding rings in a jittered grid
    vec2 rc = vWorld.xz * 1.4; vec2 cell = floor(rc), fp = fract(rc) - 0.5; vec2 rg = vec2(0.0);
    for (int i = 0; i < 2; i++) { float h = hash12(cell + float(i) * 7.3), tt = fract(uTime * (0.9 + h * 0.6) + h * 3.0);
      vec2 o = fp - (vec2(hash12(cell + 3.1 + float(i)), hash12(cell + 5.7 + float(i))) - 0.5) * 0.6; float rr = length(o);
      float ring = sin((rr - tt * 0.5) * 60.0) * smoothstep(0.08, 0.0, abs(rr - tt * 0.5)) * (1.0 - tt);
      rg += o / max(rr, 1e-3) * ring; }
    N = normalize(N + vec3(rg.x, 0.0, rg.y) * 0.25 * uRain * (1.0 - smoothstep(15.0, 90.0, dist)));
  }
  float ndv = dot(N, V);
  if (ndv < 0.02) { N = normalize(N + V * (0.02 - ndv)); ndv = 0.02; }

  vec3 Rf = reflect(-V, N); Rf.y = abs(Rf.y) + 0.01;
  vec3 sky = textureCube(uEnv, Rf).rgb;
  float fres = 0.02 + 0.98 * pow(1.0 - ndv, 5.0);

  // body colour: deep water plus light scattered through wave crests
  float crest = clamp(vH / (uAmp * 1.8 + 0.2), -1.0, 1.0);
  vec3 water = uDeep * (uAmbient * 0.9 + uSunColor * max(uSunDir.y, 0.0) * 0.25);
  float sss = pow(max(dot(V, -uSunDir) * 0.5 + 0.5, 0.0), 4.0) * max(crest, 0.0);
  water += uScatter * (uAmbient * 0.35 + uSunColor * 0.4) * (max(crest, 0.0) * 0.6 + sss * 1.4);

  // shorelines: lagoon colour and surf
  float shore = vShore < 200.0 ? shoreDist(vWorld.xz, 80.0) : vShore;
  float lag = 1.0 - smoothstep(-2.0, 55.0, shore);
  water = mix(water, uLagoon * (uAmbient * 0.9 + uSunColor * 0.35), lag * 0.85);
  water += uScatter * min(wk.y, 1.0) * 0.35 * (uAmbient * 0.5 + uSunColor * 0.4);                     // aerated, paler water in the wake
  float surfBand = 1.0 - smoothstep(0.0, 7.0 + 3.0 * sin(uTime * 0.9 + shore * 0.35), shore);
  float surf = surfBand * smoothstep(0.35, 0.7, fbm4(vWorld.xz * 0.25 + vec2(uTime * 0.25, -uTime * 0.18)) + surfBand * 0.3);

  water = mix(water, uFogColor * 0.55, uFog * 0.5); water *= 1.0 - gustP * 0.18;
  vec3 col = mix(water, sky, fres * (1.0 - uFog * 0.35));
  float sd = max(dot(Rf, uSunDir), 0.0);
  col += uSunColor * (pow(sd, 900.0) * 90.0 + pow(sd, 90.0) * 1.2) * (1.0 - uStorm * 0.92);

  // whitecaps from horizontal compression
  float fn = fbm4(vWorld.xz * 0.09 + vec2(uTime * 0.03, 0.0));
  float thr = mix(0.6, 0.55, uStorm);
  float foam = smoothstep(thr - 0.04, thr + 0.22, 1.0 - jac + fn * 0.35) * uFoamAmt;
  foam += smoothstep(0.8, 1.1, crest + fn * 0.3) * uStorm * 0.5;
  { vec2 wd = normalize(uWind + vec2(1e-4)); vec2 sp = vec2(dot(vWorld.xz, wd) * 0.03, dot(vWorld.xz, vec2(-wd.y, wd.x)) * 0.55) + vec2(-uTime * 0.05, 0.0);
    foam += smoothstep(0.7, 0.9, fbm4(sp)) * smoothstep(0.45, 0.9, uStorm) * 0.3; }          // long foam streaks blown downwind
  foam += smoothstep(0.0, 0.4, 0.5 - jac) * smoothstep(0.5, 0.8, fn) * 0.18 * uFoamAmt;        // older, lacy foam lingering behind crests
  foam += wk.x * smoothstep(0.3, 0.75, fbm4(vWorld.xz * 0.55 + vec2(uTime * 0.1, -uTime * 0.07)) + wk.x * 0.12) * 1.1;
  foam = clamp(foam * 0.8 + surf, 0.0, 1.0) * smoothstep(0.3, 0.65, fbm4(vWorld.xz * 0.6 + uTime * 0.05) + foam * 0.35);
  foam *= 1.0 - 0.85 * smoothstep(250.0, 1400.0, dist);
  vec3 foamCol = uAmbient * 0.95 + uSunColor * max(dot(N, uSunDir), 0.0) * 0.55;
  col = mix(col, foamCol, clamp(foam, 0.0, 1.0));
  col += uFlash * 0.5 * (fres + 0.05);

  float fog = 1.0 - exp(-pow(uFogDensity * dist, 2.0));
  vec3 fogC = textureCube(uEnv, normalize(vec3(-V.x, 0.015, -V.z))).rgb;
  col = mix(col, mix(uFogColor, fogC, 0.6), fog);
  gl_FragColor = vec4(min(col, vec3(30.0)), 1.0);
}`;

export function createOcean(scene, envTex, islands) {
  const uW = WAVES.map(w => new THREE.Vector4(w.dx, w.dz, w.k, w.a * w.m));
  const uWP = WAVES.map(w => new THREE.Vector2(w.w, w.p));
  const isl = [], islS = []; OC.isl = islands.slice(0, 32);
  for (let i = 0; i < 32; i++) { const I = islands[i]; isl.push(I ? new THREE.Vector4(I.x, I.z, I.r, 0) : new THREE.Vector4()); islS.push(I ? new THREE.Vector3(I.s1, I.s2, I.s3) : new THREE.Vector3()); }
  const uniforms = {
    uTime: { value: 0 }, uAmp: { value: 1 }, uQ: { value: 0.4 }, uW: { value: uW }, uWP: { value: uWP },
    uEnv: { value: envTex }, uSunDir: { value: new THREE.Vector3(0, 1, 0) }, uSunColor: { value: new THREE.Color(1, 1, 1) },
    uDeep: { value: new THREE.Color(0x03222e) }, uScatter: { value: new THREE.Color(0x0f8f8a) }, uLagoon: { value: new THREE.Color(0x2fb3a8) },
    uAmbient: { value: new THREE.Color(0.5, 0.6, 0.7) }, uFogColor: { value: new THREE.Color() }, uFogDensity: { value: 0.0005 },
    uStorm: { value: 0 }, uFlash: { value: 0 }, uFoamAmt: { value: 1 },
    uShipInv: { value: new THREE.Matrix4().makeTranslation(0, -1e6, 0) },
    uIsl: { value: isl }, uIslS: { value: islS }, uIslN: { value: Math.min(32, islands.length) },
    uVes: { value: [...Array(6)].map(() => new THREE.Vector4()) }, uVesN: { value: 0 }, uWind: { value: new THREE.Vector2(1, 0) }, uRain: { value: 0 },
    uWindK: { value: 1 }, uGust: { value: 0 }, uFog: { value: 0 },
  };
  const mat = new THREE.ShaderMaterial({ uniforms, vertexShader: VERT, fragmentShader: FRAG });
  // inner high-res patch + coarse outer ring
  const IN = 1400, INSEG = 420;
  const inner = new THREE.Mesh(new THREE.PlaneGeometry(IN, IN, INSEG, INSEG).rotateX(-Math.PI / 2), mat);
  inner.frustumCulled = false; scene.add(inner);
  const OUT = 16000, OSEG = 160, cellO = OUT / OSEG;
  const og = new THREE.PlaneGeometry(OUT, OUT, OSEG, OSEG).rotateX(-Math.PI / 2);
  const p = og.attributes.position, idx = og.index.array, keep = [];
  const lim = IN / 2 - cellO * 0.5;
  for (let i = 0; i < idx.length; i += 3) {
    const a = idx[i], b = idx[i + 1], c = idx[i + 2];
    const cx = (p.getX(a) + p.getX(b) + p.getX(c)) / 3, cz = (p.getZ(a) + p.getZ(b) + p.getZ(c)) / 3;
    if (Math.abs(cx) > lim || Math.abs(cz) > lim) keep.push(a, b, c);
  }
  og.setIndex(keep);
  const outer = new THREE.Mesh(og, mat); outer.frustumCulled = false; outer.position.y = -0.05; scene.add(outer);
  const cellI = IN / INSEG;
  return {
    mat, uniforms,
    // ships that leave wakes: [{pos, h, u}] (the nearest few), wind direction the sea runs toward, rain 0..1
    setVessels(list, windDir, rain) {
      const n = Math.min(6, list.length); uniforms.uVesN.value = n;
      for (let i = 0; i < n; i++) { const V = list[i]; uniforms.uVes.value[i].set(V.pos.x, V.pos.z, V.h, Math.max(0, V.u)); }
      uniforms.uWind.value.set(Math.sin(windDir), Math.cos(windDir)); uniforms.uRain.value = rain;
    },
    setShipMask(body) { body.updateMatrixWorld(); uniforms.uShipInv.value.copy(body.matrixWorld).invert(); },
    update(cam, sunDir, sunColor, ambient, fogColor, fogDensity, storm, flash) {
      const sx = Math.round(cam.x / cellO) * cellO, sz = Math.round(cam.z / cellO) * cellO;
      inner.position.set(sx, 0, sz); outer.position.set(sx, -0.05, sz);
      uniforms.uTime.value = clockT.t; uniforms.uAmp.value = WX.amp; uniforms.uQ.value = OC.Q;
      for (let i = 0; i < NW; i++) { const w = WAVES[i]; uW[i].set(w.dx, w.dz, w.k, w.a * w.m); }
      uniforms.uWindK.value = clamp((WX.speed - 1.5) / 14, 0.06, 1.25); uniforms.uGust.value = WX.gusty || 0; uniforms.uFog.value = WX.fog || 0;
      uniforms.uSunDir.value.copy(sunDir); uniforms.uSunColor.value.copy(sunColor); uniforms.uAmbient.value.copy(ambient);
      uniforms.uFogColor.value.copy(fogColor); uniforms.uFogDensity.value = fogDensity; uniforms.uStorm.value = storm; uniforms.uFlash.value = flash;
      uniforms.uDeep.value.setRGB(0.012, 0.09 - storm * 0.04, 0.13 - storm * 0.06);
      uniforms.uScatter.value.setRGB(0.03, 0.4 - storm * 0.2, 0.38 - storm * 0.17);
      uniforms.uFoamAmt.value = 0.5 + storm * 0.35;
      void cellI;
    },
  };
}

const ampFor = l => 0.22 + 3.3 * Math.pow(Math.max(0, l), 1.6);
export function updateSeaState(dt = 0.016) {
  // the wind-sea answers the wind within seconds; the swell takes minutes to build and to die away
  const windLvl = clamp((WX.speed - 3) / 38, 0, 1);
  SEA.sea += (windLvl - SEA.sea) * clamp(dt / 12, 0, 1);
  SEA.swell += (Math.max(WX.s, 0.04) - SEA.swell) * clamp(dt / (WX.s > SEA.swell ? 70 : 140), 0, 1);
  // aim the wind-sea families: the nearer one to the wind grows, the other fades and, once gone, swings to the new wind
  const F = SEA.fam, d = F.map(f => Math.abs(Math.atan2(Math.sin(WX.dir - f.dir), Math.cos(WX.dir - f.dir))));
  if (d[0] > 0.35 && d[1] > 0.35) { const lo = F[0].wt < F[1].wt ? 0 : 1; if (F[lo].wt < 0.02) { F[lo].dir = WX.dir; d[lo] = 0; } }
  const act = d[0] <= d[1] ? 0 : 1; F[act].wt = Math.min(1, F[act].wt + dt / 20); F[1 - act].wt = Math.max(0, F[1 - act].wt - dt / 20);
  const aSea = ampFor(SEA.sea), aSwell = ampFor(SEA.swell);
  WX.amp = Math.max(aSea, aSwell);
  let sumKA = 0, e = 0, es = 0;
  for (const w of WAVES) {
    if (w.fam >= 0) { const f = F[w.fam]; if (f.wt < 0.02 || Math.abs(Math.atan2(Math.sin(f.dir + w.off - Math.atan2(w.dx, w.dz)), Math.cos(f.dir + w.off - Math.atan2(w.dx, w.dz)))) > 1e-4) { if (f.wt < 0.02) { w.dx = Math.sin(f.dir + w.off); w.dz = Math.cos(f.dir + w.off); } }
      w.m = aSea / WX.amp * Math.sqrt(f.wt); }
    else w.m = aSwell / WX.amp;
    const A = w.a * w.m * WX.amp; sumKA += w.k * A; e += A * A / 2; if (w.fam < 0) es += A * A / 2;
  }
  SEA.hs = 4 * Math.sqrt(e); SEA.swellH = 4 * Math.sqrt(es);
  const steep = 0.45 + 0.4 * WX.s;
  OC.Q = Math.min(steep, 0.9 / Math.max(sumKA, 1e-3));
}
// gust patches (cat's paws) at a point: same field the water shader draws, 0..1
const fr = x => x - Math.floor(x);
function h12(x, y) { let a = fr(x * 0.1031), b = fr(y * 0.1031), c = fr(x * 0.1031); const d = a * (b + 33.33) + b * (c + 33.33) + c * (a + 33.33); a += d; b += d; c += d; return fr((a + b) * c); }
function vn(x, y) { const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy, ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
  const a = h12(ix, iy), b = h12(ix + 1, iy), c = h12(ix, iy + 1), d = h12(ix + 1, iy + 1); return (a + (b - a) * ux) + ((c + (d - c) * ux) - (a + (b - a) * ux)) * uy; }
function fbm4(x, y) { let v = 0, a = 0.5; for (let i = 0; i < 4; i++) { v += a * vn(x, y); x = x * 2.03 + 1.7; y = y * 2.03 + 9.2; a *= 0.5; } return v / 0.9375; }
export function gustAt(x, z) { const t = clockT.t, wx = Math.sin(WX.dir), wz = Math.cos(WX.dir), v = fbm4(x * 0.006 - wx * t * 0.05, z * 0.006 - wz * t * 0.05); const k = Math.min(1, Math.max(0, (v - 0.56) / 0.18)); return k * k * (3 - 2 * k) * (WX.gusty || 0); }
export { clamp };
