import * as THREE from 'three';
import { QUALITY_PRESETS, LIGHT_POLES, ARENA } from './config.js';

function makeSeededRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function createFallbackTexture() {
  const data = new Uint8Array([255, 255, 255, 255]);
  const tex = new THREE.DataTexture(data, 1, 1, THREE.RGBAFormat);
  tex.needsUpdate = true;
  return tex;
}

function initIdentityInstances(mesh, maxCount) {
  const identity = new THREE.Matrix4();
  for (let i = 0; i < maxCount; i++) {
    mesh.setMatrixAt(i, identity);
  }
  mesh.instanceMatrix.needsUpdate = true;
}

/**
 * Creates the full GPU-driven harbor rain, ground puddle splashes + micro crown sprays,
 * and drifting low harbor mist system with zero per-frame allocations.
 *
 * @param {THREE.Scene} scene
 * @param {object} texturePack
 * @param {'high'|'medium'|'low'} [initialQuality='high']
 */
export function createRainSystem(scene, texturePack, initialQuality = 'high') {
  const group = new THREE.Group();
  group.name = 'HarborRainSystem';
  scene.add(group);

  const maxRain = QUALITY_PRESETS.high.rainCount;
  const maxSplash = QUALITY_PRESETS.high.splashCount;
  const maxMist = QUALITY_PRESETS.high.mistCount;

  const ownedTextures = [];
  const getTex = (tex) => {
    if (tex) return tex;
    const fb = createFallbackTexture();
    ownedTextures.push(fb);
    return fb;
  };

  const rainTex = getTex(texturePack && texturePack.rainStreakTex);
  const splashTex = getTex(texturePack && texturePack.splashTex);
  const mistTex = getTex(texturePack && texturePack.mistTex);
  const hasRainTex = Boolean(texturePack && texturePack.rainStreakTex);
  const hasSplashTex = Boolean(texturePack && texturePack.splashTex);
  const hasMistTex = Boolean(texturePack && texturePack.mistTex);

  // Shared harbor floodlight uniforms derived from config.js LIGHT_POLES
  const lightCount = Math.max(1, LIGHT_POLES.length);
  const lightPositions = [];
  const lightColors = [];
  for (let i = 0; i < lightCount; i++) {
    const p = LIGHT_POLES[i] || { x: 0, z: 0, height: 11.5, color: 0x9bd0ff };
    lightPositions.push(new THREE.Vector3(p.x, (p.height || 11.5) * 0.62, p.z));
    lightColors.push(new THREE.Color(p.color));
  }

  // Shared live uniforms (mutated in-place, zero per-frame allocations)
  const sharedTime = { value: 0 };
  const sharedPlayerPos = { value: new THREE.Vector3(ARENA.spawnPos.x, ARENA.spawnPos.y, ARENA.spawnPos.z) };
  const sharedCameraDir = { value: new THREE.Vector3(0, 0, -1) };
  const sharedLightning = { value: 0 };
  const sharedMistDrift = { value: new THREE.Vector2(0, 0) };

  // Pier surface bounds so splashes do not float over the east ocean quay drop-off
  const pierBounds = new THREE.Vector4(
    ARENA.minX - 3.5,
    ARENA.quayX - 0.8,
    ARENA.minZ - 3.5,
    ARENA.maxZ + 3.5
  );

  // =========================================================================
  // 1. DENSE SLANTED RAIN STREAKS (GPU-wrapped 36m x 22m x 36m InstancedMesh)
  // =========================================================================
  const rainGeo = new THREE.PlaneGeometry(1, 1);
  const rainSeeds = new Float32Array(maxRain * 4);
  const rainExtra = new Float32Array(maxRain * 2);
  const rainRng = makeSeededRng(7331);

  for (let i = 0; i < maxRain; i++) {
    // Low-discrepancy stratified jitter for uniform volumetric coverage
    const i4 = i * 4;
    const i2 = i * 2;
    rainSeeds[i4 + 0] = rainRng();
    rainSeeds[i4 + 1] = rainRng();
    rainSeeds[i4 + 2] = rainRng();
    rainSeeds[i4 + 3] = rainRng(); // speed / length / thickness variation

    rainExtra[i2 + 0] = rainRng() * Math.PI * 2.0; // gust phase
    rainExtra[i2 + 1] = rainRng(); // brightness / glint variation
  }
  rainGeo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(rainSeeds, 4));
  rainGeo.setAttribute('aExtra', new THREE.InstancedBufferAttribute(rainExtra, 2));

  const rainMat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: sharedTime,
      uPlayerPos: sharedPlayerPos,
      uCameraDir: sharedCameraDir,
      uLightning: sharedLightning,
      uRainTex: { value: rainTex },
      uHasRainTex: { value: hasRainTex ? 1.0 : 0.0 },
      uBoxSize: { value: new THREE.Vector3(36.0, 22.0, 36.0) },
      uLightPos: { value: lightPositions },
      uLightCol: { value: lightColors },
    },
    vertexShader: /* glsl */ `
      #define LIGHT_COUNT ${lightCount}

      attribute vec4 aSeed;
      attribute vec2 aExtra;

      uniform float uTime;
      uniform vec3 uPlayerPos;
      uniform vec3 uCameraDir;
      uniform float uLightning;
      uniform vec3 uBoxSize;
      uniform vec3 uLightPos[LIGHT_COUNT];
      uniform vec3 uLightCol[LIGHT_COUNT];

      varying vec2 vUv;
      varying vec3 vColor;
      varying float vAlpha;
      varying float vWorldY;

      void main() {
        vUv = uv;

        // Harbor storm gust: coherent slanted downpour with bounded periodic gust displacement
        // Exact analytical integral so instantaneous velocity == d(displacement)/dt at all uTime
        float gustPhaseX = uTime * 0.38 + aExtra.x * 0.15;
        float gustPhaseZ = uTime * 0.29;
        float fallSpeed = mix(20.5, 27.5, aSeed.w);
        vec3 vel = vec3(
          -3.85 - 0.75 * sin(gustPhaseX),
          -fallSpeed,
          2.55 + 0.45 * cos(gustPhaseZ)
        );
        vec3 travel = vec3(
          -3.85 * uTime + 1.9737 * cos(gustPhaseX),
          -fallSpeed * uTime,
          2.55 * uTime + 1.5517 * sin(gustPhaseZ)
        );

        // Continuous world-space travel wrapped into 36m x 22m x 36m volume around uPlayerPos
        vec3 basePos = (aSeed.xyz - vec3(0.5, 0.0, 0.5)) * uBoxSize + travel;
        vec3 rel;
        rel.x = mod(basePos.x - uPlayerPos.x + uBoxSize.x * 0.5, uBoxSize.x) - uBoxSize.x * 0.5;
        rel.z = mod(basePos.z - uPlayerPos.z + uBoxSize.z * 0.5, uBoxSize.z) - uBoxSize.z * 0.5;
        rel.y = mod(basePos.y, uBoxSize.y);

        vec3 worldCenter = vec3(uPlayerPos.x + rel.x, rel.y, uPlayerPos.z + rel.z);

        // Cylindrical velocity-aligned billboarding facing camera
        vec3 axis = normalize(-vel);
        vec3 toCam = cameraPosition - worldCenter;
        float camDist = length(toCam);
        vec3 viewDir = camDist > 0.001 ? (toCam / camDist) : vec3(0.0, 0.0, 1.0);

        vec3 rawRight = cross(axis, viewDir);
        float rightLen = length(rawRight);
        vec3 right = rightLen > 0.001 ? (rawRight / rightLen) : vec3(1.0, 0.0, 0.0);

        // Slender cinematic rain streaks (~0.028m x 1.25m) with mild subpixel anti-alias growth at distance
        float width = mix(0.022, 0.034, aSeed.w) + camDist * 0.0011;
        float streakLen = mix(1.02, 1.48, aSeed.w);

        vec3 worldPos = worldCenter
          + right * (position.x * width)
          + axis * (position.y * streakLen);

        vWorldY = worldPos.y;

        // Smooth distance, near-lens, and volume-edge fades
        float nearFade = smoothstep(0.75, 2.1, camDist);
        float edgeDist = max(abs(rel.x) / (uBoxSize.x * 0.5), abs(rel.z) / (uBoxSize.z * 0.5));
        float edgeFade = 1.0 - smoothstep(0.68, 1.0, edgeDist);
        float topFade = 1.0 - smoothstep(uBoxSize.y - 3.5, uBoxSize.y, rel.y);
        float farFade = 1.0 - smoothstep(14.5, 22.5, camDist);

        // Moonlight silver-blue base + harbor floodlight cone highlights
        vec3 col = vec3(0.46, 0.64, 0.86) * mix(0.78, 1.18, aExtra.y);
        float lightBoost = 0.0;
        for (int i = 0; i < LIGHT_COUNT; i++) {
          vec3 d = worldCenter - uLightPos[i];
          d.y *= 0.65;
          float atten = 1.0 / (1.0 + dot(d, d) * 0.019);
          col += uLightCol[i] * atten * 0.68;
          lightBoost += atten;
        }

        // Subtle sheen when looking toward moonlight / horizon + distant lightning flash
        float lookGlint = 0.92 + 0.14 * max(0.0, dot(-viewDir, normalize(vec3(0.25, 0.35, -0.9))));
        col *= lookGlint;
        col += vec3(0.78, 0.88, 1.0) * uLightning * 0.85;

        float baseAlpha = mix(0.16, 0.34, aExtra.y);
        baseAlpha *= (1.0 + min(lightBoost, 1.2) * 0.52 + uLightning * 0.55);
        vAlpha = baseAlpha * nearFade * edgeFade * topFade * farFade;
        vColor = col;

        gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uRainTex;
      uniform float uHasRainTex;

      varying vec2 vUv;
      varying vec3 vColor;
      varying float vAlpha;
      varying float vWorldY;

      void main() {
        // Clip cleanly at wet pier ground level
        float groundFade = smoothstep(0.0, 0.28, vWorldY);
        if (groundFade <= 0.001 || vAlpha <= 0.002) discard;

        // Analytic crisp slender streak core + tapered tail (head at bottom vUv.y ~ 0.18)
        float dx = abs(vUv.x - 0.5) * 2.0;
        float horizProfile = exp(-dx * dx * 4.8) * smoothstep(1.0, 0.2, dx);
        float vertProfile = smoothstep(0.0, 0.16, vUv.y) * smoothstep(1.0, 0.18, vUv.y);
        float headHighlight = 0.68 + 0.55 * exp(-pow((vUv.y - 0.22) * 3.8, 2.0));
        float analyticMask = horizProfile * vertProfile * headHighlight;

        // Remap rainStreakTex center ellipse band (rx ~ 3.2/16 = 0.2 of width) so it matches quad width
        float mask = analyticMask;
        if (uHasRainTex > 0.5) {
          vec2 texUv = vec2(0.5 + (vUv.x - 0.5) * 0.22, vUv.y);
          float texAlpha = texture2D(uRainTex, texUv).a;
          mask = mix(analyticMask, analyticMask * 0.55 + texAlpha * horizProfile * 0.65, 0.65);
        }

        float alpha = mask * vAlpha * groundFade;
        if (alpha < 0.004) discard;

        gl_FragColor = vec4(vColor, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });

  const rainMesh = new THREE.InstancedMesh(rainGeo, rainMat, maxRain);
  rainMesh.name = 'RainStreaks';
  rainMesh.frustumCulled = false;
  rainMesh.renderOrder = 12;
  initIdentityInstances(rainMesh, maxRain);
  group.add(rainMesh);

  // =========================================================================
  // 2. GROUND PUDDLE RAINDROP SPLASHES & MICRO CROWN SPRAYS (GPU-driven)
  // =========================================================================
  const splashOffsets = new Float32Array(maxSplash * 3);
  const splashPhases = new Float32Array(maxSplash);
  const splashRng = makeSeededRng(4099);

  // Stratified 2D grid with random jitter over 52m x 52m (radius ~26m around player)
  const splashSpan = 52.0;
  const gridSide = Math.ceil(Math.sqrt(maxSplash));
  const cellSize = splashSpan / gridSide;

  for (let i = 0; i < maxSplash; i++) {
    const gx = i % gridSide;
    const gz = Math.floor(i / gridSide);
    const ox = -splashSpan * 0.5 + (gx + splashRng()) * cellSize;
    const oz = -splashSpan * 0.5 + (gz + splashRng()) * cellSize;
    const scaleVar = 0.65 + splashRng() * 0.75; // stored in aOffset.y

    const i3 = i * 3;
    splashOffsets[i3 + 0] = ox;
    splashOffsets[i3 + 1] = scaleVar;
    splashOffsets[i3 + 2] = oz;
    splashPhases[i] = splashRng();
  }

  const sharedOffsetAttr = new THREE.InstancedBufferAttribute(splashOffsets, 3);
  const sharedPhaseAttr = new THREE.InstancedBufferAttribute(splashPhases, 1);

  // 2A. Expanding flat water ripple rings at y = 0.025
  const splashGeo = new THREE.PlaneGeometry(1, 1);
  splashGeo.setAttribute('aOffset', sharedOffsetAttr);
  splashGeo.setAttribute('aPhase', sharedPhaseAttr);

  const splashMat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: sharedTime,
      uPlayerPos: sharedPlayerPos,
      uLightning: sharedLightning,
      uSplashTex: { value: splashTex },
      uHasSplashTex: { value: hasSplashTex ? 1.0 : 0.0 },
      uSpan: { value: splashSpan },
      uPierBounds: { value: pierBounds },
      uLightPos: { value: lightPositions },
      uLightCol: { value: lightColors },
    },
    vertexShader: /* glsl */ `
      #define LIGHT_COUNT ${lightCount}

      attribute vec3 aOffset;
      attribute float aPhase;

      uniform float uTime;
      uniform vec3 uPlayerPos;
      uniform float uLightning;
      uniform float uSpan;
      uniform vec4 uPierBounds;
      uniform vec3 uLightPos[LIGHT_COUNT];
      uniform vec3 uLightCol[LIGHT_COUNT];

      varying vec2 vUv;
      varying float vLife;
      varying float vAlpha;
      varying vec3 vColor;

      void main() {
        vUv = uv;

        float period = 0.52 + fract(aPhase * 13.37) * 0.46;
        float rawT = uTime / period + aPhase * 19.0;
        float cycle = floor(rawT);
        float life = fract(rawT);
        vLife = life;

        // Per-cycle deterministic jitter so ripples continually strike fresh puddle spots
        vec2 cycleJitter = vec2(
          fract(sin(cycle * 127.1 + aPhase * 311.7) * 43758.5453) - 0.5,
          fract(sin(cycle * 269.5 + aPhase * 183.3) * 43758.5453) - 0.5
        ) * 5.5;

        float halfSpan = uSpan * 0.5;
        vec2 rel = (aOffset.xz + cycleJitter) - uPlayerPos.xz;
        rel = mod(rel + halfSpan, uSpan) - halfSpan;
        vec2 finalXZ = uPlayerPos.xz + rel;

        float dist = length(rel);
        float radialFade = 1.0 - smoothstep(16.0, halfSpan, dist);

        // Mask out ripples beyond the pier deck (especially east ocean drop-off)
        float pierMask =
          smoothstep(uPierBounds.x, uPierBounds.x + 1.5, finalXZ.x) *
          (1.0 - smoothstep(uPierBounds.y - 1.2, uPierBounds.y, finalXZ.x)) *
          smoothstep(uPierBounds.z, uPierBounds.z + 1.5, finalXZ.y) *
          (1.0 - smoothstep(uPierBounds.w - 1.5, uPierBounds.w, finalXZ.y));

        // Expanding ripple diameter (ease-out)
        float expand = pow(life, 0.52);
        float diameter = mix(0.11, 0.72, expand) * aOffset.y;

        // Flat on y = 0.025 (facing +Y)
        vec3 worldPos = vec3(
          finalXZ.x + position.x * diameter,
          0.025,
          finalXZ.y - position.y * diameter
        );

        // Harbor floodlight + moonlight tint on puddle ripples
        vec3 col = vec3(0.52, 0.72, 0.94);
        float lightBoost = 0.0;
        for (int i = 0; i < LIGHT_COUNT; i++) {
          vec2 d = finalXZ - uLightPos[i].xz;
          float atten = 1.0 / (1.0 + dot(d, d) * 0.011);
          col += uLightCol[i] * atten * 0.65;
          lightBoost += atten;
        }
        col += vec3(0.75, 0.88, 1.0) * uLightning * 0.7;

        float lifeFade = smoothstep(0.0, 0.09, life) * pow(1.0 - life, 1.35);
        vAlpha = lifeFade * radialFade * pierMask * (0.46 + min(lightBoost, 1.1) * 0.34 + uLightning * 0.32);
        vColor = col;

        gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uSplashTex;
      uniform float uHasSplashTex;

      varying vec2 vUv;
      varying float vLife;
      varying float vAlpha;
      varying vec3 vColor;

      void main() {
        if (vAlpha <= 0.003) discard;

        vec2 p = vUv * 2.0 - 1.0;
        float r = length(p);
        if (r > 1.0) discard;

        // Crisp concentric dual water ripple rings + initial droplet impact flash
        float ring1 = exp(-pow((r - 0.80) * 14.0, 2.0));
        float ring2 = exp(-pow((r - 0.50) * 15.0, 2.0)) * 0.58 * (1.0 - vLife * 0.35);
        float impactDot = exp(-r * r * 26.0) * (1.0 - smoothstep(0.0, 0.26, vLife)) * 0.95;
        float analytic = (ring1 + ring2 + impactDot) * smoothstep(1.0, 0.86, r);

        float mask = analytic;
        if (uHasSplashTex > 0.5) {
          float texA = texture2D(uSplashTex, vUv).a;
          mask = analytic * 0.72 + texA * 0.35 * smoothstep(1.0, 0.85, r);
        }

        float alpha = mask * vAlpha;
        if (alpha < 0.005) discard;

        gl_FragColor = vec4(vColor, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });

  const splashMesh = new THREE.InstancedMesh(splashGeo, splashMat, maxSplash);
  splashMesh.name = 'RainPuddleRipples';
  splashMesh.frustumCulled = false;
  splashMesh.renderOrder = 10;
  initIdentityInstances(splashMesh, maxSplash);
  group.add(splashMesh);

  // 2B. Upward micro crown spray glints synced to the exact same splash impact coordinates
  const crownGeo = new THREE.PlaneGeometry(1, 1);
  crownGeo.setAttribute('aOffset', sharedOffsetAttr);
  crownGeo.setAttribute('aPhase', sharedPhaseAttr);

  const crownMat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: sharedTime,
      uPlayerPos: sharedPlayerPos,
      uLightning: sharedLightning,
      uSpan: { value: splashSpan },
      uPierBounds: { value: pierBounds },
      uLightPos: { value: lightPositions },
      uLightCol: { value: lightColors },
    },
    vertexShader: /* glsl */ `
      #define LIGHT_COUNT ${lightCount}

      attribute vec3 aOffset;
      attribute float aPhase;

      uniform float uTime;
      uniform vec3 uPlayerPos;
      uniform float uLightning;
      uniform float uSpan;
      uniform vec4 uPierBounds;
      uniform vec3 uLightPos[LIGHT_COUNT];
      uniform vec3 uLightCol[LIGHT_COUNT];

      varying vec2 vUv;
      varying float vCrownLife;
      varying float vAlpha;
      varying vec3 vColor;

      void main() {
        vUv = uv;

        float period = 0.52 + fract(aPhase * 13.37) * 0.46;
        float rawT = uTime / period + aPhase * 19.0;
        float cycle = floor(rawT);
        float life = fract(rawT);

        // Crown spray pops quickly during the first 34% of the ripple cycle
        float crownDuration = 0.34;
        if (life >= crownDuration) {
          vCrownLife = 1.0;
          vAlpha = 0.0;
          vColor = vec3(0.0);
          gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
          return;
        }

        float cLife = life / crownDuration;
        vCrownLife = cLife;

        vec2 cycleJitter = vec2(
          fract(sin(cycle * 127.1 + aPhase * 311.7) * 43758.5453) - 0.5,
          fract(sin(cycle * 269.5 + aPhase * 183.3) * 43758.5453) - 0.5
        ) * 5.5;

        float halfSpan = uSpan * 0.5;
        vec2 rel = (aOffset.xz + cycleJitter) - uPlayerPos.xz;
        rel = mod(rel + halfSpan, uSpan) - halfSpan;
        vec2 finalXZ = uPlayerPos.xz + rel;

        float dist = length(rel);
        float radialFade = 1.0 - smoothstep(12.0, 21.0, dist);
        float pierMask =
          smoothstep(uPierBounds.x, uPierBounds.x + 1.5, finalXZ.x) *
          (1.0 - smoothstep(uPierBounds.y - 1.2, uPierBounds.y, finalXZ.x)) *
          smoothstep(uPierBounds.z, uPierBounds.z + 1.5, finalXZ.y) *
          (1.0 - smoothstep(uPierBounds.w - 1.5, uPierBounds.w, finalXZ.y));

        // Vertical Y-axis billboard facing camera horizontally
        vec2 toCamXZ = cameraPosition.xz - finalXZ;
        float dCam = length(toCamXZ);
        vec2 fwdXZ = dCam > 0.001 ? (toCamXZ / dCam) : vec2(0.0, 1.0);
        vec2 rightXZ = vec2(fwdXZ.y, -fwdXZ.x);

        float crownW = mix(0.07, 0.22, pow(cLife, 0.65)) * aOffset.y;
        float crownH = (0.04 + 0.16 * sin(cLife * 3.14159)) * aOffset.y;
        float vH = position.y + 0.5; // 0 at ground, 1 at crest

        vec3 worldPos = vec3(
          finalXZ.x + rightXZ.x * (position.x * crownW),
          0.02 + vH * crownH,
          finalXZ.y + rightXZ.y * (position.x * crownW)
        );

        vec3 col = vec3(0.62, 0.80, 0.98);
        float lightBoost = 0.0;
        for (int i = 0; i < LIGHT_COUNT; i++) {
          vec2 d = finalXZ - uLightPos[i].xz;
          float atten = 1.0 / (1.0 + dot(d, d) * 0.012);
          col += uLightCol[i] * atten * 0.58;
          lightBoost += atten;
        }
        col += vec3(0.8, 0.9, 1.0) * uLightning * 0.65;

        float env = smoothstep(0.0, 0.15, cLife) * pow(1.0 - cLife, 1.45);
        vAlpha = env * radialFade * pierMask * (0.42 + min(lightBoost, 1.0) * 0.35 + uLightning * 0.35);
        vColor = col;

        gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec2 vUv;
      varying float vCrownLife;
      varying float vAlpha;
      varying vec3 vColor;

      void main() {
        if (vAlpha <= 0.003) discard;

        // Delicate upward fan of micro splash crown droplets
        vec2 q = vec2((vUv.x - 0.5) * 2.0, vUv.y);
        float radial = length(vec2(q.x, (q.y - 0.15) * 1.15));

        // 3 fine upward spray lobes (left, center, right) + soft base mist
        float leftJet = exp(-pow((q.x + 0.42 * q.y) * 5.2, 2.0)) * smoothstep(0.95, 0.15, q.y);
        float rightJet = exp(-pow((q.x - 0.42 * q.y) * 5.2, 2.0)) * smoothstep(0.95, 0.15, q.y);
        float centerJet = exp(-pow(q.x * 6.5, 2.0)) * smoothstep(0.88, 0.05, q.y) * 0.8;
        float basePuff = exp(-radial * radial * 5.5) * 0.55;

        float mask = (leftJet + rightJet + centerJet + basePuff) * smoothstep(0.0, 0.12, q.y) * smoothstep(1.0, 0.6, q.y);
        float alpha = mask * vAlpha;
        if (alpha < 0.005) discard;

        gl_FragColor = vec4(vColor, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });

  const crownMesh = new THREE.InstancedMesh(crownGeo, crownMat, maxSplash);
  crownMesh.name = 'RainSplashCrowns';
  crownMesh.frustumCulled = false;
  crownMesh.renderOrder = 11;
  initIdentityInstances(crownMesh, maxSplash);
  group.add(crownMesh);

  // =========================================================================
  // 3. DRIFTING LOW HARBOR MIST SHEETS (InstancedMesh, y = 0.6..3.2)
  // =========================================================================
  const mistGeo = new THREE.PlaneGeometry(1, 1);
  const mistPosAttr = new Float32Array(maxMist * 4);
  const mistAnimAttr = new Float32Array(maxMist * 4);
  const mistRng = makeSeededRng(8821);

  const mistSpanX = 66.0;
  const mistSpanZ = 76.0;
  const mistCols = Math.ceil(Math.sqrt(maxMist));
  const mistRows = Math.ceil(maxMist / mistCols);

  for (let i = 0; i < maxMist; i++) {
    const col = i % mistCols;
    const row = Math.floor(i / mistCols);
    const mx = -mistSpanX * 0.5 + ((col + 0.15 + mistRng() * 0.7) / mistCols) * mistSpanX;
    const mz = -mistSpanZ * 0.5 + ((row + 0.15 + mistRng() * 0.7) / mistRows) * mistSpanZ;
    const my = 0.85 + mistRng() * 2.1; // center stays cleanly in y = 0.6..3.2 with bobbing
    const widthScale = 10.5 + mistRng() * 8.5;

    const i4 = i * 4;
    mistPosAttr[i4 + 0] = mx;
    mistPosAttr[i4 + 1] = my;
    mistPosAttr[i4 + 2] = mz;
    mistPosAttr[i4 + 3] = widthScale;

    mistAnimAttr[i4 + 0] = mistRng() * Math.PI * 2.0; // bob/drift phase
    mistAnimAttr[i4 + 1] = (mistRng() - 0.5) * 0.45;  // subtle UV spin / angle offset
    mistAnimAttr[i4 + 2] = 0.62 + mistRng() * 0.38;   // opacity multiplier
    mistAnimAttr[i4 + 3] = 0.75 + mistRng() * 0.55;   // individual drift rate multiplier
  }

  mistGeo.setAttribute('aMistPos', new THREE.InstancedBufferAttribute(mistPosAttr, 4));
  mistGeo.setAttribute('aMistAnim', new THREE.InstancedBufferAttribute(mistAnimAttr, 4));

  const mistMat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: sharedTime,
      uPlayerPos: sharedPlayerPos,
      uMistDrift: sharedMistDrift,
      uLightning: sharedLightning,
      uMistTex: { value: mistTex },
      uHasMistTex: { value: hasMistTex ? 1.0 : 0.0 },
      uSpan: { value: new THREE.Vector2(mistSpanX, mistSpanZ) },
      uLightPos: { value: lightPositions },
      uLightCol: { value: lightColors },
    },
    vertexShader: /* glsl */ `
      #define LIGHT_COUNT ${lightCount}

      attribute vec4 aMistPos;
      attribute vec4 aMistAnim;

      uniform float uTime;
      uniform vec3 uPlayerPos;
      uniform vec2 uMistDrift;
      uniform float uLightning;
      uniform vec2 uSpan;
      uniform vec3 uLightPos[LIGHT_COUNT];
      uniform vec3 uLightCol[LIGHT_COUNT];

      varying vec2 vUv;
      varying float vAlpha;
      varying vec3 vColor;
      varying float vWorldY;

      void main() {
        // Gentle UV rotation to prevent repeating silhouette feel
        float angle = aMistAnim.y + sin(uTime * 0.06 + aMistAnim.x) * 0.08;
        float ca = cos(angle);
        float sa = sin(angle);
        vec2 centeredUv = uv - 0.5;
        vUv = vec2(centeredUv.x * ca - centeredUv.y * sa, centeredUv.x * sa + centeredUv.y * ca) + 0.5;

        // Wrap slow drifting mist sheets seamlessly around the player across the harbor pier
        vec2 drifted = aMistPos.xz + uMistDrift * aMistAnim.w;
        vec2 rel = drifted - uPlayerPos.xz;
        vec2 halfSpan = uSpan * 0.5;
        rel = mod(rel + halfSpan, uSpan) - halfSpan;

        float bobY = clamp(aMistPos.y + sin(uTime * 0.22 + aMistAnim.x) * 0.24, 0.6, 3.2);
        vec3 worldCenter = vec3(uPlayerPos.x + rel.x, bobY, uPlayerPos.z + rel.z);

        // Angled camera-facing low horizontal billow (never edge-on, soft volumetric read)
        vec2 toCamXZ = cameraPosition.xz - worldCenter.xz;
        float horizDist = length(toCamXZ);
        vec2 fwdXZ = horizDist > 0.001 ? (toCamXZ / horizDist) : vec2(0.0, 1.0);
        vec3 right = vec3(fwdXZ.y, 0.0, -fwdXZ.x);
        // Tilt slightly backward away from vertical so mist feels like a low ground-hugging sheet
        vec3 sheetUp = normalize(vec3(fwdXZ.x * 0.42, 0.91, fwdXZ.y * 0.42));

        float sheetW = aMistPos.w;
        float sheetH = aMistPos.w * 0.34;
        vec3 worldPos = worldCenter
          + right * (position.x * sheetW)
          + sheetUp * (position.y * sheetH);

        vWorldY = worldPos.y;

        float camDist = length(cameraPosition - worldCenter);
        // Strong near-camera fade so mist never obscures aiming or washes out screen
        float nearFade = smoothstep(5.5, 13.5, camDist);
        float farFade = 1.0 - smoothstep(28.0, 44.0, camDist);
        float edgeFade =
          (1.0 - smoothstep(halfSpan.x - 9.0, halfSpan.x, abs(rel.x))) *
          (1.0 - smoothstep(halfSpan.y - 9.0, halfSpan.y, abs(rel.y)));

        // Moody cool harbor mist catching subtle floodlight warmth/cyan scatter
        vec3 col = vec3(0.22, 0.31, 0.43);
        for (int i = 0; i < LIGHT_COUNT; i++) {
          vec2 d = worldCenter.xz - uLightPos[i].xz;
          float atten = 1.0 / (1.0 + dot(d, d) * 0.0085);
          col += uLightCol[i] * atten * 0.22;
        }
        col += vec3(0.32, 0.42, 0.56) * uLightning * 0.48;

        vColor = col;
        vAlpha = 0.17 * aMistAnim.z * nearFade * farFade * edgeFade;

        gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uMistTex;
      uniform float uHasMistTex;

      varying vec2 vUv;
      varying float vAlpha;
      varying vec3 vColor;
      varying float vWorldY;

      void main() {
        if (vAlpha <= 0.002) discard;

        // Soft ground contact fade so mist sheets never show hard pier intersection seams
        float groundFade = smoothstep(0.05, 0.95, vWorldY);
        if (groundFade <= 0.001) discard;

        vec2 p = (vUv - 0.5) * 2.0;
        float r2 = dot(p, p);
        if (r2 >= 1.0) discard;

        float radialFalloff = pow(1.0 - r2, 1.65);
        float cloud = radialFalloff;
        if (uHasMistTex > 0.5) {
          float texA = texture2D(uMistTex, clamp(vUv, 0.0, 1.0)).a;
          cloud = texA * smoothstep(1.0, 0.35, r2) * 1.45;
        }

        float alpha = clamp(cloud * vAlpha * groundFade, 0.0, 0.24);
        if (alpha < 0.003) discard;

        gl_FragColor = vec4(vColor, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: THREE.NormalBlending,
    side: THREE.DoubleSide,
  });

  const mistMesh = new THREE.InstancedMesh(mistGeo, mistMat, maxMist);
  mistMesh.name = 'HarborLowMist';
  mistMesh.frustumCulled = false;
  mistMesh.renderOrder = 9;
  initIdentityInstances(mistMesh, maxMist);
  group.add(mistMesh);

  // =========================================================================
  // STATE & PUBLIC API (zero per-frame allocations)
  // =========================================================================
  let currentQuality = 'high';
  let activeRainCount = maxRain;
  let activeSplashCount = maxSplash;
  let activeMistCount = maxMist;
  let lightningIntensity = 0;

  // Reusable stats snapshot object to keep even getStats() allocation-free
  const statsOut = {
    rainCount: activeRainCount,
    splashCount: activeSplashCount,
    mistCount: activeMistCount,
  };

  function setQuality(qualityKey) {
    const preset = QUALITY_PRESETS[qualityKey] || QUALITY_PRESETS.high;
    currentQuality = preset.key;

    activeRainCount = Math.min(maxRain, preset.rainCount);
    activeSplashCount = Math.min(maxSplash, preset.splashCount);
    activeMistCount = Math.min(maxMist, preset.mistCount);

    rainMesh.count = activeRainCount;
    rainMesh.visible = activeRainCount > 0;

    splashMesh.count = activeSplashCount;
    splashMesh.visible = activeSplashCount > 0;

    // On low tier, trim upward crown spray glints slightly to reduce overdraw
    const activeCrownCount = currentQuality === 'low'
      ? Math.floor(activeSplashCount * 0.5)
      : activeSplashCount;
    crownMesh.count = activeCrownCount;
    crownMesh.visible = activeCrownCount > 0;

    mistMesh.count = activeMistCount;
    mistMesh.visible = activeMistCount > 0;

    statsOut.rainCount = activeRainCount;
    statsOut.splashCount = activeSplashCount;
    statsOut.mistCount = activeMistCount;
  }

  function setLightningFlash(intensity) {
    const clamped = Number.isFinite(intensity)
      ? Math.max(0, Math.min(1, intensity))
      : 0;
    lightningIntensity = clamped;
    sharedLightning.value = clamped;
  }

  function update(dt, elapsed, playerPos, cameraDir) {
    const safeDt = Number.isFinite(dt) ? Math.min(Math.max(dt, 0), 0.1) : 0.016;
    sharedTime.value = Number.isFinite(elapsed) ? elapsed : (sharedTime.value + safeDt);

    if (playerPos) {
      sharedPlayerPos.value.set(playerPos.x, playerPos.y, playerPos.z);
    }
    if (cameraDir) {
      sharedCameraDir.value.set(cameraDir.x, cameraDir.y, cameraDir.z);
    }

    // Gentle harbor cross-wind drift for low mist sheets (wrapped seamlessly per-instance in shader)
    sharedMistDrift.value.x -= safeDt * 0.72;
    sharedMistDrift.value.y += safeDt * 0.46;
    sharedLightning.value = lightningIntensity;
  }

  function getStats() {
    return statsOut;
  }

  function dispose() {
    scene.remove(group);

    rainGeo.dispose();
    rainMat.dispose();

    splashGeo.dispose();
    splashMat.dispose();

    crownGeo.dispose();
    crownMat.dispose();

    mistGeo.dispose();
    mistMat.dispose();

    for (let i = 0; i < ownedTextures.length; i++) {
      ownedTextures[i].dispose();
    }
    ownedTextures.length = 0;
  }

  setQuality(initialQuality);

  return {
    update,
    setQuality,
    setLightningFlash,
    getStats,
    dispose,
  };
}
