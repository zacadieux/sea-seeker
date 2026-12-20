// Physical sky (Preetham), procedural cloud dome, environment capture for reflections and PBR lighting.
import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';
import { WX, clockT, GLSL_NOISE, lerp, smooth } from './state.js';

const CLOUD_FRAG = `
uniform float uTime, uCover, uStorm, uFlash;
uniform vec3 uSunDir, uLight, uDark; uniform vec2 uWind;
varying vec3 vW;
${GLSL_NOISE}
float dens(vec2 uv){ return fbm6(uv * 1.2) * 0.72 + fbm6(uv * 3.3 + 7.3) * 0.28; }
void main(){
  vec3 d = normalize(vW - cameraPosition);
  float y = d.y;
  float persp = 1.0 / (max(y, 0.0) + 0.1);
  vec2 uv = d.xz * persp * 0.75 + uWind * uTime;
  float n = dens(uv);
  float cov = uCover;
  float a = smoothstep(1.0 - cov - 0.08, 1.0 - cov + 0.22, n);
  float thick = smoothstep(1.0 - cov, 1.0 - cov + 0.45, n);
  // self shadowing: sample density a little toward the sun; denser there = this side is in shadow
  vec2 sdir = normalize(uSunDir.xz + 1e-4) * 0.18;
  float ns = dens(uv + sdir), ns2 = dens(uv + sdir * 2.2);
  float shade = clamp((ns - n) * 3.2 + (ns2 - n) * 1.6 + 0.5, 0.0, 1.0);
  float sunAmt = pow(max(dot(d, uSunDir), 0.0), 5.0);
  float base = smoothstep(0.2, 0.9, thick);          // darker undersides of thick clouds
  vec3 lit = uLight * (1.05 - 0.55 * shade);
  vec3 col = mix(lit, uDark * (0.85 - 0.25 * uStorm), base * (0.55 + 0.4 * shade));
  col += uLight * sunAmt * 1.4 * (1.0 - thick) * (0.4 + 0.6 * (1.0 - shade));   // silver lining
  col += uLight * pow(max(dot(d, uSunDir), 0.0), 40.0) * 2.0 * a * (1.0 - thick);
  // high cirrus, streaked along the wind, only in fair weather
  vec2 cuv = d.xz * persp * 0.18 + uWind * uTime * 0.5;
  float ci = fbm4(vec2(cuv.x * 4.0, cuv.y * 0.9) + fbm4(cuv * 2.0) * 0.8);
  float ca = smoothstep(0.55, 0.85, ci) * 0.45 * (1.0 - uStorm) * (1.0 - a);
  col = mix(col, uLight * 1.1 + uLight * sunAmt, ca / max(a + ca, 1e-3) * step(0.001, ca));
  a = a + ca * (1.0 - a);
  col *= 1.0 + uFlash * 5.0;
  a *= smoothstep(-0.01, 0.16, y);
  float haze = uStorm * smoothstep(0.32, -0.04, y);
  col = mix(col, uDark * 1.15 * (1.0 + uFlash * 3.0), haze * (1.0 - a));
  a = max(a, haze * 0.95);
  a = max(a, uStorm * 0.85 * step(0.0, y));
  gl_FragColor = vec4(min(col, vec3(30.0)), a);
}`;

export function createSky(scene, renderer) {
  const sky = new Sky(); sky.scale.setScalar(20000); sky.layers.enable(1); sky.renderOrder = -2; scene.add(sky);
  const su = sky.material.uniforms;
  su.mieCoefficient.value = 0.004; su.mieDirectionalG.value = 0.86;
  const sunDir = new THREE.Vector3().setFromSphericalCoords(1, THREE.MathUtils.degToRad(90 - 24), THREE.MathUtils.degToRad(205));
  su.sunPosition.value.copy(sunDir);

  const cu = {
    uTime: { value: 0 }, uCover: { value: 0.35 }, uStorm: { value: 0 }, uFlash: { value: 0 },
    uSunDir: { value: sunDir }, uLight: { value: new THREE.Color(1, 1, 1) }, uDark: { value: new THREE.Color(0.5, 0.5, 0.55) }, uWind: { value: new THREE.Vector2() },
  };
  const cloudMat = new THREE.ShaderMaterial({
    uniforms: cu, transparent: true, depthWrite: false, side: THREE.BackSide,
    vertexShader: `varying vec3 vW; void main(){ vec4 w = modelMatrix * vec4(position,1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; gl_Position.z = gl_Position.w; }`,
    fragmentShader: CLOUD_FRAG,
  });
  const dome = new THREE.Mesh(new THREE.SphereGeometry(1500, 48, 24), cloudMat);
  dome.layers.enable(1); dome.renderOrder = -1; dome.frustumCulled = false; scene.add(dome);

  const cubeRT = new THREE.WebGLCubeRenderTarget(128, { type: THREE.FloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
  const cubeCam = new THREE.CubeCamera(1, 40000, cubeRT);
  cubeCam.layers.set(1); for (const c of cubeCam.children) c.layers.set(1);
  scene.add(cubeCam);
  const pmrem = new THREE.PMREMGenerator(renderer);
  let envRT = null, envTimer = 0;
  const fogColor = new THREE.Color(0.6, 0.7, 0.8), ambient = new THREE.Color();
  const px = new Float32Array(128 * 4);
  const windOff = new THREE.Vector2();

  function capture(pos) {
    cubeCam.position.set(pos.x, 2, pos.z);
    dome.position.copy(cubeCam.position);
    cubeCam.update(renderer, scene);
    if (envRT) envRT.dispose();
    envRT = pmrem.fromCubemap(cubeRT.texture);
    scene.environment = envRT.texture;
    // horizon colour for fog, sampled from the four side faces
    let r = 0, g = 0, b = 0, n = 0;
    for (const face of [0, 1, 4, 5]) {
      renderer.readRenderTargetPixels(cubeRT, 0, 66, 128, 1, px, face);
      for (let i = 0; i < 128; i += 4) { r += px[i * 4]; g += px[i * 4 + 1]; b += px[i * 4 + 2]; n++; }
    }
    if (n && isFinite(r)) fogColor.setRGB(r / n, g / n, b / n);
    // ambient ~ zenith-ish sky average
    let ar = 0, ag = 0, ab = 0, an = 0;
    renderer.readRenderTargetPixels(cubeRT, 0, 64, 128, 1, px, 2);
    for (let i = 0; i < 128; i += 4) { ar += px[i * 4]; ag += px[i * 4 + 1]; ab += px[i * 4 + 2]; an++; }
    if (an && isFinite(ar)) ambient.setRGB(ar / an, ag / an, ab / an).lerp(fogColor, 0.5);
  }

  return {
    sky, dome, sunDir, cubeRT, fogColor, ambient,
    envTexture: cubeRT.texture,
    update(dt, camera, focus, force) {
      const s = WX.s;
      su.turbidity.value = lerp(3.5, 14, s);
      su.rayleigh.value = lerp(1.4, 0.6, s);
      const storm = smooth(0.5, 0.92, s);
      cu.uTime.value = clockT.t; cu.uStorm.value = storm; cu.uFlash.value = WX.flash;
      cu.uCover.value = lerp(0.3, 1.0, smooth(0.12, 0.85, s));
      const lit = lerp(1.0, 0.16, storm);
      cu.uLight.value.setRGB(1.05 * lit, 1.02 * lit, 1.0 * lit);
      cu.uDark.value.setRGB(lerp(0.55, 0.045, storm), lerp(0.58, 0.05, storm), lerp(0.66, 0.06, storm));
      windOff.set(Math.sin(WX.dir), Math.cos(WX.dir)).multiplyScalar(0.0006 * (1 + WX.speed * 0.05));
      cu.uWind.value.copy(windOff);
      dome.position.copy(camera.position);
      envTimer -= dt;
      if (envTimer <= 0 || force) { envTimer = 1.5; capture(focus); dome.position.copy(camera.position); }
    },
  };
}
