import * as THREE from 'three';
import {
  ARENA,
  QUALITY_PRESETS,
  CONTAINER_LAYOUT,
  COVER_LAYOUT,
  LIGHT_POLES,
  SCRATCH,
} from './config.js';

// Pre-allocated constants & scratch colors (zero allocations in update loop)
const BASE_BG_COLOR = new THREE.Color(0x060d18);
const BASE_FOG_COLOR = new THREE.Color(0x091321);
const LIGHTNING_FOG_COLOR = new THREE.Color(0x28415e);
const BASE_MOON_COLOR = new THREE.Color(0x8eb8e8);
const LIGHTNING_MOON_COLOR = new THREE.Color(0xe6f3ff);
const MOON_DIR = new THREE.Vector3(-0.28, 0.46, -0.842).normalize();
const BASE_MOON_INTENSITY = 1.45;
const FOG_DENSITY = 0.022;

// Helper to compose an instance matrix using SCRATCH objects only (used at init time)
const _upAxis = new THREE.Vector3(0, 1, 0);
const _xAxis = new THREE.Vector3(1, 0, 0);
const _zAxis = new THREE.Vector3(0, 0, 1);
const _euler = new THREE.Euler();

function setBoxInstance(mesh, index, x, y, z, sx, sy, sz, rx = 0, ry = 0, rz = 0) {
  SCRATCH.v1.set(x, y, z);
  _euler.set(rx, ry, rz, 'YXZ');
  SCRATCH.q1.setFromEuler(_euler);
  SCRATCH.v2.set(sx, sy, sz);
  SCRATCH.m1.compose(SCRATCH.v1, SCRATCH.q1, SCRATCH.v2);
  mesh.setMatrixAt(index, SCRATCH.m1);
}

/**
 * Push a structural beam connecting point A(ax,ay,az) to B(bx,by,bz) with thickness (tx, ty)
 * into a list of matrix entries (transformed by an optional parent matrix).
 */
function pushStrut(list, ax, ay, az, bx, by, bz, tx, ty, parentMat = null) {
  const dx = bx - ax;
  const dy = by - ay;
  const dz = bz - az;
  const len = Math.hypot(dx, dy, dz);
  if (len < 1e-4) return;

  const mx = (ax + bx) * 0.5;
  const my = (ay + by) * 0.5;
  const mz = (az + bz) * 0.5;

  SCRATCH.v1.set(mx, my, mz);
  SCRATCH.v3.set(dx / len, dy / len, dz / len);
  SCRATCH.q1.setFromUnitVectors(_upAxis, SCRATCH.v3);
  SCRATCH.v2.set(tx, len, ty);

  const m = new THREE.Matrix4().compose(SCRATCH.v1, SCRATCH.q1, SCRATCH.v2);
  if (parentMat) m.premultiply(parentMat);
  list.push(m);
}

function pushLocalBox(list, x, y, z, sx, sy, sz, rx = 0, ry = 0, rz = 0, parentMat = null) {
  SCRATCH.v1.set(x, y, z);
  _euler.set(rx, ry, rz, 'YXZ');
  SCRATCH.q1.setFromEuler(_euler);
  SCRATCH.v2.set(sx, sy, sz);
  const m = new THREE.Matrix4().compose(SCRATCH.v1, SCRATCH.q1, SCRATCH.v2);
  if (parentMat) m.premultiply(parentMat);
  list.push(m);
}

/**
 * Build a beveled trapezoidal concrete Jersey barrier geometry normalized to
 * x ∈ [-0.5, 0.5], y ∈ [-0.5, 0.5], z ∈ [-0.5, 0.5] with clean box UVs so
 * texturePack.concreteMap's top yellow/black hazard stripe wraps cleanly.
 */
function createJerseyBarrierGeometry() {
  const shape = new THREE.Shape();
  // Cross-section in (depth, height) before rotating length onto X
  shape.moveTo(-0.50, -0.50);
  shape.lineTo(0.50, -0.50);
  shape.lineTo(0.50, -0.32);
  shape.lineTo(0.25, -0.06);
  shape.lineTo(0.17, 0.45);
  shape.lineTo(0.12, 0.50);
  shape.lineTo(-0.12, 0.50);
  shape.lineTo(-0.17, 0.45);
  shape.lineTo(-0.25, -0.06);
  shape.lineTo(-0.50, -0.32);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 1.0,
    bevelEnabled: false,
    steps: 1,
  });

  // Center extruded Z from [0,1] -> [-0.5,0.5], then rotate so length is along X and profile along Z
  geo.translate(0, 0, -0.5);
  geo.rotateY(Math.PI * 0.5);
  geo.computeVertexNormals();

  // Remap UVs cleanly so concreteMap's hazard band (v ~ 0.77..0.90) & base grime (v ~ 0..0.4) align
  const pos = geo.attributes.position;
  const nrm = geo.attributes.normal;
  const uv = geo.attributes.uv;
  for (let i = 0; i < pos.count; i++) {
    const px = pos.getX(i);
    const py = pos.getY(i);
    const pz = pos.getZ(i);
    const ax = Math.abs(nrm.getX(i));
    const ay = Math.abs(nrm.getY(i));
    const az = Math.abs(nrm.getZ(i));

    if (ay > ax && ay > az) {
      // Top / bottom cap
      uv.setXY(i, px + 0.5, (pz + 0.5) * 0.25 + 0.42);
    } else if (ax > az) {
      // End caps
      uv.setXY(i, pz + 0.5, py + 0.5);
    } else {
      // Long slanted faces
      uv.setXY(i, px + 0.5, py + 0.5);
    }
  }
  uv.needsUpdate = true;
  return geo;
}

/**
 * Build a cast-iron harbor mooring bollard geometry via LatheGeometry.
 */
function createBollardGeometry() {
  const pts = [
    new THREE.Vector2(0.0, 0.0),
    new THREE.Vector2(0.30, 0.0),
    new THREE.Vector2(0.30, 0.09),
    new THREE.Vector2(0.22, 0.13),
    new THREE.Vector2(0.16, 0.18),
    new THREE.Vector2(0.145, 0.54),
    new THREE.Vector2(0.23, 0.62),
    new THREE.Vector2(0.25, 0.72),
    new THREE.Vector2(0.20, 0.79),
    new THREE.Vector2(0.0, 0.81),
  ];
  const geo = new THREE.LatheGeometry(pts, 12);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Create the stormy moonlit night sky dome with drifting cloud layers,
 * silver full moon disc & atmospheric corona, and sheet-lightning flash uniform.
 */
function createSkyDome() {
  const geo = new THREE.SphereGeometry(165, 36, 22);
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    toneMapped: true,
    uniforms: {
      uTime: { value: 0 },
      uMoonDir: { value: MOON_DIR.clone() },
      uLightning: { value: 0 },
      uLightningDir: { value: new THREE.Vector3(0.35, 0.24, -0.9).normalize() },
      uFogColor: { value: BASE_FOG_COLOR.clone() },
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uMoonDir;
      uniform float uLightning;
      uniform vec3 uLightningDir;
      uniform vec3 uFogColor;
      varying vec3 vDir;

      float hash21(vec2 p) {
        p = fract(p * vec2(234.34, 435.345));
        p += dot(p, p + 34.23);
        return fract(p.x * p.y);
      }

      float noise2D(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        float a = hash21(i);
        float b = hash21(i + vec2(1.0, 0.0));
        float c = hash21(i + vec2(0.0, 1.0));
        float d = hash21(i + vec2(1.0, 1.0));
        return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
      }

      float fbm(vec2 p) {
        float v = 0.0;
        float a = 0.52;
        mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
        for (int i = 0; i < 4; i++) {
          v += a * noise2D(p);
          p = rot * p * 2.04 + vec2(13.7, 7.3);
          a *= 0.48;
        }
        return v;
      }

      void main() {
        vec3 dir = normalize(vDir);
        float h = clamp(dir.y, 0.0, 1.0);

        // Linear-space colors calibrated to ACESFilmic + sRGB & scene.fog (#091321)
        vec3 zenithCol = vec3(0.0018, 0.0038, 0.0115);
        vec3 midCol = vec3(0.0046, 0.0125, 0.0295);
        vec3 horizonGlowCol = vec3(0.0085, 0.0235, 0.0445);

        vec3 sky = mix(horizonGlowCol, midCol, smoothstep(0.04, 0.34, h));
        sky = mix(sky, zenithCol, smoothstep(0.24, 0.88, h));

        // Subtle warm/cyan harbor city & crane glow hugging the damp horizon mist
        float horizonBand = exp(-abs(dir.y - 0.06) * 14.0);
        float azGlow = 0.5 + 0.5 * sin(atan(dir.x, -dir.z) * 2.0 - 0.6);
        sky += mix(vec3(0.006, 0.016, 0.028), vec3(0.022, 0.013, 0.005), azGlow) * horizonBand * 0.65;

        // Silver full moon disc + atmospheric Mie corona
        float moonDot = dot(dir, normalize(uMoonDir));
        float moonGlow = pow(max(moonDot, 0.0), 48.0) * 0.16 + pow(max(moonDot, 0.0), 8.0) * 0.042;
        sky += vec3(0.42, 0.64, 0.96) * moonGlow;

        float moonDisc = smoothstep(0.99835, 0.99905, moonDot);
        vec2 moonLocal = (dir.xy - uMoonDir.xy) * 110.0;
        float maria = 0.84 + 0.16 * noise2D(moonLocal * 1.4 + vec2(2.3, 4.1));
        vec3 moonCol = vec3(1.15, 1.28, 1.55) * maria;

        // Drifting storm cloud bands (2 parallax layers)
        float cloudMask = smoothstep(0.03, 0.22, dir.y);
        vec2 cloudUv = dir.xz / (max(dir.y, 0.03) + 0.22);
        vec2 drift1 = vec2(uTime * 0.018, uTime * 0.009);
        vec2 drift2 = vec2(-uTime * 0.011, uTime * 0.015);

        float n1 = fbm(cloudUv * 1.35 + drift1);
        float n2 = fbm(cloudUv * 2.75 + drift2 + vec2(4.2, -3.1));
        float clouds = smoothstep(0.36, 0.78, n1 * 0.68 + n2 * 0.36);

        // Dark brooding storm bellies with silver moonlit rims
        float moonRim = pow(max(moonDot, 0.0), 9.0) * (1.0 - clouds * 0.65);
        vec3 cloudDark = vec3(0.0022, 0.0048, 0.0105);
        vec3 cloudLit = vec3(0.038, 0.072, 0.125);
        vec3 cloudCol = mix(cloudDark, cloudLit, clamp(moonRim * 1.45 + (1.0 - n1) * 0.18, 0.0, 1.0));

        // Veiled moon shines partially through thin storm clouds
        float moonOcclude = 1.0 - clouds * 0.56 * cloudMask;
        sky += moonCol * moonDisc * moonOcclude;
        sky = mix(sky, cloudCol, clouds * cloudMask * 0.76);

        // Distant dramatic sheet lightning illuminating storm clouds from within
        if (uLightning > 0.001) {
          float boltDot = max(dot(dir, normalize(uLightningDir)), 0.0);
          float sheet = pow(boltDot, 4.5) * 0.85 + 0.22;
          float cloudFlash = (0.28 + 0.95 * clouds * cloudMask) * sheet;
          sky += vec3(0.28, 0.44, 0.72) * uLightning * cloudFlash * 1.25;
        }

        // Seamless blend into exponential harbor fog right along the horizon line
        float fogSeam = smoothstep(0.11, -0.02, dir.y);
        sky = mix(sky, uFogColor, fogSeam);

        gl_FragColor = vec4(sky, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = -10;
  return { mesh, geo, mat };
}

/**
 * Create the wet reflective harbor pier material with animated raindrop micro-ripple
 * normal perturbation injected into puddle regions via onBeforeCompile.
 */
function createWetPierMaterial(texturePack, initialRipplesOn) {
  const rippleUniforms = {
    uRippleTime: { value: 0 },
    uRippleStrength: { value: initialRipplesOn ? 1.0 : 0.0 },
  };

  const mat = new THREE.MeshStandardMaterial({
    map: texturePack.asphaltMap,
    roughnessMap: texturePack.asphaltRoughness,
    bumpMap: texturePack.asphaltBump,
    bumpScale: 0.04,
    metalness: 0.14,
    roughness: 0.90,
    envMapIntensity: 2.0,
  });

  mat.customProgramCacheKey = () => 'harbor-wet-pier-ripples-v1';

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uRippleTime = rippleUniforms.uRippleTime;
    shader.uniforms.uRippleStrength = rippleUniforms.uRippleStrength;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vPierWorldPos;`
      )
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
        vPierWorldPos = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vPierWorldPos;
        uniform float uRippleTime;
        uniform float uRippleStrength;

        vec2 harborRippleHash(vec2 p) {
          vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
          p3 += dot(p3, p3.yzx + 33.33);
          return fract((p3.xx + p3.yz) * p3.zy);
        }

        vec2 harborRippleLayer(vec2 pos, float t) {
          vec2 cell = floor(pos);
          vec2 local = fract(pos);
          vec2 rnd = harborRippleHash(cell);
          vec2 center = 0.22 + 0.56 * rnd;
          float phase = fract(t * (0.95 + 0.35 * rnd.x) + rnd.y * 6.2831);
          vec2 d = local - center;
          float dist = length(d);
          float radius = phase * 0.46;
          float env = (1.0 - phase) * (1.0 - phase) * smoothstep(0.0, 0.07, phase);
          float ring = exp(-abs(dist - radius) * 20.0) * sin((dist - radius) * 56.0);
          return (d / max(dist, 0.002)) * (ring * env);
        }`
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        if (uRippleStrength > 0.001) {
          // Only perturb smooth wet puddle regions (low roughnessFactor)
          float puddleMask = smoothstep(0.38, 0.16, roughnessFactor) * uRippleStrength;
          float distFade = smoothstep(42.0, 7.0, length(vPierWorldPos.xz - cameraPosition.xz));
          float wMask = puddleMask * distFade;
          if (wMask > 0.005) {
            vec2 g1 = harborRippleLayer(vPierWorldPos.xz * 1.45, uRippleTime);
            vec2 g2 = harborRippleLayer(vPierWorldPos.xz * 2.15 + vec2(17.3, -9.1), uRippleTime * 1.18 + 3.7);
            vec2 grad = (g1 + g2 * 0.85) * (0.34 * wMask);
            vec3 viewPerturb = (viewMatrix * vec4(grad.x, 0.0, grad.y, 0.0)).xyz;
            normal = normalize(normal + viewPerturb);
          }
        }`
      );
  };

  return { mat, rippleUniforms };
}

/**
 * Create animated dark harbor sea water with rolling swells, capillary wave normals,
 * silver moonlight specular ribbon, coastal floodlight glints, quay surge foam,
 * lightning reflections, and exact built-in Three.js FogExp2 integration.
 */
function createHarborSea() {
  const geo = new THREE.PlaneGeometry(420, 420, 72, 72);
  geo.rotateX(-Math.PI * 0.5);

  const mat = new THREE.ShaderMaterial({
    fog: true,
    toneMapped: true,
    uniforms: THREE.UniformsUtils.merge([
      THREE.UniformsLib.fog,
      {
        uTime: { value: 0 },
        uMoonDir: { value: MOON_DIR.clone() },
        uLightning: { value: 0 },
        uQuayX: { value: ARENA.quayX },
      },
    ]),
    vertexShader: /* glsl */ `
      uniform float uTime;
      uniform float uQuayX;
      varying vec3 vWorldPos;
      varying float vWaveH;
      #include <fog_pars_vertex>

      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        float t = uTime;
        // Damp vertical swell amplitude slightly right against quay concrete wall
        float wallDamp = smoothstep(-2.0, 5.0, wp.x - uQuayX);
        float swell =
          sin(wp.x * 0.14 + wp.z * 0.09 + t * 1.15) * 0.13 +
          sin(wp.x * -0.09 + wp.z * 0.19 + t * 1.55) * 0.10 +
          cos(wp.x * 0.26 - wp.z * 0.22 + t * 2.10) * 0.055;
        wp.y += swell * (0.35 + 0.65 * wallDamp);

        vWorldPos = wp.xyz;
        vWaveH = swell;

        vec4 mvPosition = viewMatrix * wp;
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uMoonDir;
      uniform float uLightning;
      uniform float uQuayX;
      varying vec3 vWorldPos;
      varying float vWaveH;
      #include <fog_pars_fragment>

      // Fast analytic multi-directional capillary + swell normal
      vec3 computeWaveNormal(vec2 p, float t) {
        float dx = 0.0;
        float dz = 0.0;

        float p1 = p.x * 0.38 + p.y * 0.24 + t * 1.6;
        dx += cos(p1) * 0.055; dz += cos(p1) * 0.035;

        float p2 = p.x * -0.52 + p.y * 0.68 + t * 2.2;
        dx += cos(p2) * -0.05; dz += cos(p2) * 0.065;

        float p3 = p.x * 1.25 - p.y * 0.92 + t * 3.1;
        dx += cos(p3) * 0.042; dz += cos(p3) * -0.031;

        float p4 = p.x * 2.4 + p.y * 1.9 - t * 3.9;
        dx += cos(p4) * 0.028; dz += cos(p4) * 0.022;

        float p5 = p.x * -3.6 + p.y * 2.8 + t * 4.7;
        dx += cos(p5) * -0.018; dz += cos(p5) * 0.015;

        return normalize(vec3(-dx, 1.0, -dz));
      }

      vec3 pointGlint(vec3 wPos, vec3 N, vec3 V, vec3 lightPos, vec3 lightCol) {
        vec3 toL = lightPos - wPos;
        float dist = length(toL);
        vec3 L = toL / max(dist, 0.001);
        vec3 H = normalize(L + V);
        float spec = pow(max(dot(N, H), 0.0), 72.0);
        float atten = 1.0 / (1.0 + dist * dist * 0.0022);
        return lightCol * spec * atten * 2.1;
      }

      void main() {
        vec3 N = computeWaveNormal(vWorldPos.xz, uTime);
        vec3 V = normalize(cameraPosition - vWorldPos);
        float ndv = max(dot(N, V), 0.0);
        float fresnel = pow(1.0 - ndv, 3.8);

        // Deep stormy harbor water -> reflected overcast moonlit sky (linear working space)
        vec3 deepCol = vec3(0.0022, 0.0062, 0.0125);
        vec3 reflectSky = vec3(0.0115, 0.0285, 0.052) * (1.0 + uLightning * 1.8);
        vec3 col = mix(deepCol, reflectSky, clamp(0.16 + fresnel * 0.84, 0.0, 1.0));

        // Shimmering silver moonlight specular path across rolling waves
        vec3 moonH = normalize(normalize(uMoonDir) + V);
        float moonSpecTight = pow(max(dot(N, moonH), 0.0), 140.0);
        float moonSpecBroad = pow(max(dot(N, moonH), 0.0), 26.0);
        col += vec3(0.55, 0.74, 1.0) * (moonSpecTight * 1.15 + moonSpecBroad * 0.10) * (1.0 + uLightning * 1.5);

        // Coastal harbor floodlight & crane specular glints near the east quay
        col += pointGlint(vWorldPos, N, V, vec3(19.5, 11.5, -4.0), vec3(0.32, 0.58, 0.92));
        col += pointGlint(vWorldPos, N, V, vec3(8.0, 11.5, -24.0), vec3(0.30, 0.56, 0.90));
        col += pointGlint(vWorldPos, N, V, vec3(7.8, 11.5, 8.0), vec3(0.32, 0.58, 0.92));
        col += pointGlint(vWorldPos, N, V, vec3(42.0, 22.0, -18.0), vec3(0.85, 0.44, 0.14));

        // Subtle dark-teal/silver wave surge foam lapping along the east quay seawall
        float quayDist = abs(vWorldPos.x - (uQuayX + 0.55));
        float inQuayZ = smoothstep(50.0, 46.0, abs(vWorldPos.z));
        float surge = smoothstep(2.4, 0.0, quayDist) * inQuayZ;
        float foamNoise = 0.5 + 0.5 * sin(vWorldPos.z * 1.7 + uTime * 2.4 + vWaveH * 9.0);
        col += vec3(0.032, 0.064, 0.088) * surge * (0.45 + 0.55 * foamNoise);

        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }
    `,
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(78, ARENA.seaLevel, 0);
  mesh.receiveShadow = false;
  return { mesh, geo, mat };
}

/**
 * Create a volumetric downward floodlight cone shader material with soft Fresnel edge falloff,
 * vertical beam attenuation, and subtle drifting rain-mist streaks inside the light cone.
 */
function createVolumetricConeMaterial(colorHex, sharedTimeUniform) {
  const col = new THREE.Color(colorHex);
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    toneMapped: false,
    uniforms: {
      uColor: { value: col },
      uTime: sharedTimeUniform,
      uOpacity: { value: 0.165 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vNormalWorld;
      varying vec3 vWorldPos;
      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vNormalWorld = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uTime;
      uniform float uOpacity;
      varying vec2 vUv;
      varying vec3 vNormalWorld;
      varying vec3 vWorldPos;

      void main() {
        vec3 viewDir = normalize(cameraPosition - vWorldPos);
        // Soft silhouette Fresnel so cone edges are never sharp geometry lines
        float ndv = abs(dot(normalize(vNormalWorld), viewDir));
        float edgeSoft = pow(ndv, 1.75);

        // vUv.y = 1 at lamp head, 0 at ground base
        float verticalFade = smoothstep(0.0, 0.72, vUv.y) * smoothstep(1.0, 0.90, vUv.y);
        float headBoost = 0.65 + 0.85 * pow(vUv.y, 1.8);

        // Subtle falling rain-mist wisps catching the floodlight beam
        float streak1 = 0.84 + 0.16 * sin(vUv.x * 31.415 + vUv.y * 14.0 + uTime * 5.2);
        float streak2 = 0.88 + 0.12 * sin(vUv.x * 50.26 - vUv.y * 22.0 + uTime * 7.8);

        // Gentle fade if camera gets right inside cone neck or far in dense fog
        float camDist = length(cameraPosition - vWorldPos);
        float nearFade = smoothstep(1.4, 4.8, camDist);
        float farFade = exp(-camDist * camDist * 0.00032);

        float alpha = edgeSoft * verticalFade * headBoost * streak1 * streak2 * nearFade * farFade * uOpacity;
        gl_FragColor = vec4(uColor * alpha, alpha);
      }
    `,
  });
}

/**
 * Create wet asphalt specular reflection streak decals placed directly under each floodlight pole.
 * Stretches subtly along the view direction like wet-night pavement light reflections with raindrop shimmer.
 */
function createWetReflectionPoolMaterial(colorHex, sharedTimeUniform) {
  const col = new THREE.Color(colorHex);
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    toneMapped: false,
    uniforms: {
      uColor: { value: col },
      uTime: sharedTimeUniform,
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vWorldPos;
      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uTime;
      varying vec2 vUv;
      varying vec3 vWorldPos;

      float hash21(vec2 p) {
        p = fract(p * vec2(127.1, 311.7));
        p += dot(p, p + 34.5);
        return fract(p.x * p.y);
      }

      float vnoise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x),
          mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x),
          u.y
        );
      }

      void main() {
        vec2 p = (vUv - 0.5) * 2.0;

        // Compute horizontal view direction to elongate reflection streak toward viewer
        vec2 toCam = cameraPosition.xz - vWorldPos.xz;
        float camDist = length(toCam);
        vec2 viewXZ = toCam / max(camDist, 0.001);
        vec2 perpXZ = vec2(-viewXZ.y, viewXZ.x);

        // Project decal local coords onto view-aligned reflection axes
        float along = dot(p, viewXZ);
        float across = dot(p, perpXZ);

        // Anisotropic wet asphalt reflection streak (narrow across, elongated toward camera)
        float streak = exp(-(across * across * 7.5 + along * along * 1.45));
        float radialPool = exp(-dot(p, p) * 2.8);
        float baseGlow = mix(radialPool * 0.55, streak, 0.65);

        // Puddle breakup & animated raindrop shimmer
        float puddleNoise = vnoise(vWorldPos.xz * 0.48) * 0.65 + vnoise(vWorldPos.xz * 1.35) * 0.35;
        float shimmer = 0.78 + 0.22 * sin(vWorldPos.x * 7.5 + vWorldPos.z * 6.2 + uTime * 6.4)
                             * cos(vWorldPos.x * 4.3 - vWorldPos.z * 8.1 - uTime * 4.9);

        // Grazing viewing angles reflect more strongly (Fresnel-like wet street look)
        float grazing = smoothstep(2.0, 18.0, camDist) * 0.65 + 0.35;
        float fogAtten = exp(-camDist * camDist * 0.00048);

        float intensity = baseGlow * smoothstep(0.24, 0.78, puddleNoise) * shimmer * grazing * fogAtten * 0.32;
        gl_FragColor = vec4(uColor * intensity, intensity);
      }
    `,
  });
}

/**
 * Create GPU-driven pulsing red aviation/harbor warning beacon materials (core sphere + soft halo).
 */
function createBeaconMaterials(sharedTimeUniform) {
  const coreMat = new THREE.ShaderMaterial({
    toneMapped: false,
    uniforms: {
      uTime: sharedTimeUniform,
    },
    vertexShader: /* glsl */ `
      attribute float aPhase;
      varying float vPulse;
      uniform float uTime;
      void main() {
        float s = 0.5 + 0.5 * sin(uTime * 2.5 + aPhase);
        vPulse = 0.22 + 0.78 * pow(s, 3.0);
        gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      varying float vPulse;
      void main() {
        vec3 col = mix(vec3(0.45, 0.04, 0.03), vec3(2.8, 0.26, 0.16), vPulse);
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });

  const haloMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
    uniforms: {
      uTime: sharedTimeUniform,
    },
    vertexShader: /* glsl */ `
      attribute float aPhase;
      varying vec2 vUv;
      varying float vPulse;
      uniform float uTime;
      void main() {
        vUv = uv;
        float s = 0.5 + 0.5 * sin(uTime * 2.5 + aPhase);
        vPulse = 0.15 + 0.85 * pow(s, 3.0);
        // Billboard quad in view space centered on instance origin
        vec4 worldOrigin = modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
        vec4 mvCenter = viewMatrix * worldOrigin;
        float scale = length(vec3(instanceMatrix[0][0], instanceMatrix[0][1], instanceMatrix[0][2])) * (0.75 + 0.45 * vPulse);
        mvCenter.xy += position.xy * scale;
        gl_Position = projectionMatrix * mvCenter;
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec2 vUv;
      varying float vPulse;
      void main() {
        vec2 d = (vUv - 0.5) * 2.0;
        float r2 = dot(d, d);
        float glow = exp(-r2 * 4.5) * smoothstep(1.0, 0.15, r2);
        vec3 col = vec3(1.5, 0.16, 0.10) * glow * vPulse * 0.75;
        gl_FragColor = vec4(col, glow * vPulse * 0.75);
      }
    `,
  });

  return { coreMat, haloMat };
}

/**
 * Populate structural steel parts of a towering Ship-to-Shore (STS) Harbor Gantry Crane
 * into shared box/emissive/beacon lists so all 3 cranes draw in just 2-3 draw calls.
 */
function addGantryCrane(
  x,
  z,
  rotY,
  scaleH,
  steelMatrices,
  cabinMatrices,
  cabinColors,
  beaconSpecs
) {
  const parent = new THREE.Matrix4();
  SCRATCH.v1.set(x, 0, z);
  _euler.set(0, rotY, 0, 'YXZ');
  SCRATCH.q1.setFromEuler(_euler);
  SCRATCH.v2.set(1, 1, 1);
  parent.compose(SCRATCH.v1, SCRATCH.q1, SCRATCH.v2);

  const legSpanX = 13.0;
  const legSpanZ = 10.0;
  const boomY = 23.0 * scaleH;
  const apexY = 37.5 * scaleH;
  const portalY = 8.5 * scaleH;

  // Concrete rail footings under each portal leg
  const legCoords = [
    [-legSpanX * 0.5, -legSpanZ * 0.5],
    [legSpanX * 0.5, -legSpanZ * 0.5],
    [-legSpanX * 0.5, legSpanZ * 0.5],
    [legSpanX * 0.5, legSpanZ * 0.5],
  ];
  for (const [lx, lz] of legCoords) {
    // Footing bogie
    pushLocalBox(steelMatrices, lx, 0.9, lz, 2.4, 1.8, 3.6, 0, 0, 0, parent);
    // Main angled portal leg from ground bogie up to boom level
    pushStrut(steelMatrices, lx, 1.4, lz, lx * 0.86, boomY, lz * 0.82, 1.05, 1.05, parent);
  }

  // Horizontal portal tie beams & sill girders
  pushLocalBox(steelMatrices, 0, portalY, -legSpanZ * 0.46, legSpanX * 0.96, 1.1, 0.95, 0, 0, 0, parent);
  pushLocalBox(steelMatrices, 0, portalY, legSpanZ * 0.46, legSpanX * 0.96, 1.1, 0.95, 0, 0, 0, parent);
  pushLocalBox(steelMatrices, -legSpanX * 0.46, portalY, 0, 0.95, 1.1, legSpanZ * 0.96, 0, 0, 0, parent);
  pushLocalBox(steelMatrices, legSpanX * 0.46, portalY, 0, 0.95, 1.1, legSpanZ * 0.96, 0, 0, 0, parent);

  // Diagonal X-bracing between legs (iconic industrial truss silhouette)
  pushStrut(steelMatrices, -legSpanX * 0.46, portalY, -legSpanZ * 0.45, legSpanX * 0.43, boomY, -legSpanZ * 0.41, 0.48, 0.48, parent);
  pushStrut(steelMatrices, legSpanX * 0.46, portalY, -legSpanZ * 0.45, -legSpanX * 0.43, boomY, -legSpanZ * 0.41, 0.48, 0.48, parent);
  pushStrut(steelMatrices, -legSpanX * 0.46, portalY, legSpanZ * 0.45, legSpanX * 0.43, boomY, legSpanZ * 0.41, 0.48, 0.48, parent);
  pushStrut(steelMatrices, legSpanX * 0.46, portalY, legSpanZ * 0.45, -legSpanX * 0.43, boomY, legSpanZ * 0.41, 0.48, 0.48, parent);

  // Upper A-frame apex mast above boom
  const topX = legSpanX * 0.43;
  const topZ = legSpanZ * 0.41;
  pushStrut(steelMatrices, -topX, boomY, -topZ, 0, apexY, -topZ * 0.65, 0.85, 0.85, parent);
  pushStrut(steelMatrices, topX, boomY, -topZ, 0, apexY, -topZ * 0.65, 0.85, 0.85, parent);
  pushStrut(steelMatrices, -topX, boomY, topZ, 0, apexY, topZ * 0.65, 0.85, 0.85, parent);
  pushStrut(steelMatrices, topX, boomY, topZ, 0, apexY, topZ * 0.65, 0.85, 0.85, parent);
  // Apex crosshead beam
  pushLocalBox(steelMatrices, 0, apexY, 0, 1.6, 1.4, topZ * 1.5, 0, 0, 0, parent);

  // Machinery house on upper deck
  pushLocalBox(steelMatrices, -2.5, boomY + 2.1, 0, 8.2, 3.8, 6.2, 0, 0, 0, parent);

  // Twin parallel horizontal cantilever boom girders (waterside +X long outreach, landside -X backreach)
  const boomMinX = -18.0;
  const boomMaxX = 28.0;
  const boomLen = boomMaxX - boomMinX;
  const boomMidX = (boomMinX + boomMaxX) * 0.5;
  pushLocalBox(steelMatrices, boomMidX, boomY, -2.4, boomLen, 1.45, 0.9, 0, 0, 0, parent);
  pushLocalBox(steelMatrices, boomMidX, boomY, 2.4, boomLen, 1.45, 0.9, 0, 0, 0, parent);
  // Boom cross-ties
  for (let bx = boomMinX + 2; bx <= boomMaxX - 1; bx += 7.5) {
    pushLocalBox(steelMatrices, bx, boomY, 0, 0.6, 0.9, 5.2, 0, 0, 0, parent);
  }

  // Forestay & backstay diagonal tension cables from apex to boom
  pushStrut(steelMatrices, 0, apexY, -topZ * 0.6, boomMaxX - 2.0, boomY + 0.5, -2.4, 0.22, 0.22, parent);
  pushStrut(steelMatrices, 0, apexY, topZ * 0.6, boomMaxX - 2.0, boomY + 0.5, 2.4, 0.22, 0.22, parent);
  pushStrut(steelMatrices, 0, apexY, -topZ * 0.6, boomMaxX * 0.45, boomY + 0.5, -2.4, 0.20, 0.20, parent);
  pushStrut(steelMatrices, 0, apexY, topZ * 0.6, boomMaxX * 0.45, boomY + 0.5, 2.4, 0.20, 0.20, parent);
  pushStrut(steelMatrices, 0, apexY, -topZ * 0.6, boomMinX + 1.5, boomY + 0.5, -2.4, 0.22, 0.22, parent);
  pushStrut(steelMatrices, 0, apexY, topZ * 0.6, boomMinX + 1.5, boomY + 0.5, 2.4, 0.22, 0.22, parent);

  // Suspended operator cabin + trolley under boom
  const cabX = 9.5;
  pushLocalBox(steelMatrices, cabX, boomY - 1.9, 0, 4.2, 2.2, 3.0, 0, 0, 0, parent);
  // Illuminated warm/cyan operator cabin window strip
  pushLocalBox(cabinMatrices, cabX + 0.2, boomY - 2.0, 0, 4.35, 0.95, 3.15, 0, 0, 0, parent);
  cabinColors.push(0x9be2ff);
  // Machinery house window strip
  pushLocalBox(cabinMatrices, -2.5, boomY + 2.2, 3.16, 4.8, 0.65, 0.14, 0, 0, 0, parent);
  cabinColors.push(0xffc978);
  // Downward boom work-lights
  pushLocalBox(cabinMatrices, 16.0, boomY - 0.85, 0, 1.4, 0.22, 3.8, 0, 0, 0, parent);
  cabinColors.push(0xffd28a);
  pushLocalBox(cabinMatrices, -9.0, boomY - 0.85, 0, 1.4, 0.22, 3.8, 0, 0, 0, parent);
  cabinColors.push(0xaed8ff);

  // Aircraft warning beacons at apex top and waterside boom tip
  const b1 = new THREE.Vector3(0, apexY + 1.15, 0).applyMatrix4(parent);
  const b2 = new THREE.Vector3(boomMaxX - 0.4, boomY + 1.15, 0).applyMatrix4(parent);
  beaconSpecs.push({ x: b1.x, y: b1.y, z: b1.z, scale: 0.34, haloScale: 3.4 });
  beaconSpecs.push({ x: b2.x, y: b2.y, z: b2.z, scale: 0.28, haloScale: 2.8 });
}

export function createHarborEnvironment(scene, texturePack, initialQuality = 'high') {
  const root = new THREE.Group();
  root.name = 'HarborEnvironment';
  scene.add(root);

  const disposablesGeo = [];
  const disposablesMat = [];
  const worldHitMeshes = [];
  const sharedTimeUniform = { value: 0 };

  const initialPreset = QUALITY_PRESETS[initialQuality] || QUALITY_PRESETS.high;

  // =========================================================================
  // 1. SCENE ATMOSPHERE, LIGHTING & SKY DOME
  // =========================================================================
  scene.background = BASE_BG_COLOR.clone();
  scene.fog = new THREE.FogExp2(BASE_FOG_COLOR.getHex(), FOG_DENSITY);
  scene.environment = initialPreset.envReflections ? texturePack.envMap : null;

  const sky = createSkyDome();
  root.add(sky.mesh);
  disposablesGeo.push(sky.geo);
  disposablesMat.push(sky.mat);

  // Cool silver-blue Moon DirectionalLight casting PCFSoft shadows
  const moonLight = new THREE.DirectionalLight(BASE_MOON_COLOR.getHex(), BASE_MOON_INTENSITY);
  moonLight.position.copy(MOON_DIR).multiplyScalar(78);
  moonLight.target.position.set(0, 0, 0);
  moonLight.castShadow = !!initialPreset.shadows;
  moonLight.shadow.mapSize.set(initialPreset.shadowMapSize, initialPreset.shadowMapSize);
  moonLight.shadow.camera.left = -42;
  moonLight.shadow.camera.right = 42;
  moonLight.shadow.camera.top = 42;
  moonLight.shadow.camera.bottom = -42;
  moonLight.shadow.camera.near = 6;
  moonLight.shadow.camera.far = 165;
  moonLight.shadow.bias = -0.0005;
  moonLight.shadow.normalBias = 0.03;
  root.add(moonLight);
  root.add(moonLight.target);

  // Ambient overcast harbor hemisphere fill
  const hemiLight = new THREE.HemisphereLight(0x4b709c, 0x1b2838, 0.95);
  root.add(hemiLight);

  // Subtle southern-east bounce fill (no shadows) so shadowed container corrugations stay readable
  const bounceLight = new THREE.DirectionalLight(0x456b96, 0.45);
  bounceLight.position.set(22, 16, 44);
  root.add(bounceLight);

  // Gentle western/left-flank harbor sky fill (no shadows) to lift deep shadow side of west container corridor
  const westFillLight = new THREE.DirectionalLight(0x4b6e98, 0.42);
  westFillLight.position.set(-38, 18, 14);
  root.add(westFillLight);

  // =========================================================================
  // 2. WET REFLECTIVE HARBOR PIER, QUAY WALL, BOLLARDS & ANIMATED SEA
  // =========================================================================
  const pierGeo = new THREE.PlaneGeometry(80, 96, 1, 1);
  pierGeo.rotateX(-Math.PI * 0.5);
  const { mat: pierMat, rippleUniforms } = createWetPierMaterial(
    texturePack,
    !!initialPreset.puddleRipples
  );
  const pierMesh = new THREE.Mesh(pierGeo, pierMat);
  pierMesh.position.set(-2, 0, 0);
  pierMesh.receiveShadow = true;
  pierMesh.userData.surface = 'wet';
  root.add(pierMesh);
  worldHitMeshes.push(pierMesh);
  disposablesGeo.push(pierGeo);
  disposablesMat.push(pierMat);

  // Concrete quay walls, safety curb, north wharf apron for cranes, & dark rubber ship fenders
  const unitBoxGeo = new THREE.BoxGeometry(1, 1, 1);
  disposablesGeo.push(unitBoxGeo);

  const quayConcreteMat = new THREE.MeshStandardMaterial({
    map: texturePack.concreteMap,
    color: 0x6f7a86,
    roughness: 0.78,
    metalness: 0.08,
    envMapIntensity: 0.7,
  });
  disposablesMat.push(quayConcreteMat);

  const quayBlocks = [];
  // East quay seawall (x = 38) dropping from y = 0.02 down to y = -4.6
  pushLocalBox(quayBlocks, ARENA.quayX + 0.5, -2.3, 0, 1.2, 4.64, 98.0);
  // East quay raised coping safety curb (y = 0..0.24)
  pushLocalBox(quayBlocks, ARENA.quayX - 0.15, 0.12, 0, 0.58, 0.24, 96.0);
  // South & North concrete quay walls
  pushLocalBox(quayBlocks, -2, -2.3, 48.5, 82.0, 4.6, 1.2);
  pushLocalBox(quayBlocks, -2, -2.3, -48.5, 82.0, 4.6, 1.2);
  // West concrete pier retaining edge
  pushLocalBox(quayBlocks, -42.5, -2.3, 0, 1.2, 4.6, 98.0);
  // North extended crane wharf apron (supports background north gantry cranes cleanly)
  pushLocalBox(quayBlocks, 2, -0.35, -62.0, 108.0, 0.7, 28.0);
  // East crane rail concrete jetty extension (supports east quay ship-loader crane)
  pushLocalBox(quayBlocks, 44.0, -1.6, -18.0, 12.0, 3.2, 24.0);

  const quayMesh = new THREE.InstancedMesh(unitBoxGeo, quayConcreteMat, quayBlocks.length);
  for (let i = 0; i < quayBlocks.length; i++) quayMesh.setMatrixAt(i, quayBlocks[i]);
  quayMesh.instanceMatrix.needsUpdate = true;
  quayMesh.receiveShadow = true;
  quayMesh.computeBoundingSphere();
  root.add(quayMesh);

  // Heavy rubber dock fenders along east quay waterline + cast-iron mooring bollards
  const darkIronMat = new THREE.MeshStandardMaterial({
    color: 0x1b2128,
    roughness: 0.36,
    metalness: 0.84,
    envMapIntensity: 1.25,
  });
  disposablesMat.push(darkIronMat);

  const bollardGeo = createBollardGeometry();
  disposablesGeo.push(bollardGeo);
  const bollardZList = [-42, -32, -22, -12, -2, 8, 18, 28, 38];
  const bollardsMesh = new THREE.InstancedMesh(bollardGeo, darkIronMat, bollardZList.length);
  for (let i = 0; i < bollardZList.length; i++) {
    setBoxInstance(bollardsMesh, i, ARENA.quayX - 0.85, 0.0, bollardZList[i], 1, 1, 1);
  }
  bollardsMesh.instanceMatrix.needsUpdate = true;
  bollardsMesh.castShadow = true;
  bollardsMesh.receiveShadow = true;
  bollardsMesh.computeBoundingSphere();
  root.add(bollardsMesh);

  // Animated dark harbor sea water
  const sea = createHarborSea();
  root.add(sea.mesh);
  disposablesGeo.push(sea.geo);
  disposablesMat.push(sea.mat);

  // =========================================================================
  // 3. INSTANCED SHIPPING CONTAINERS + IRON ARCHITECTURAL DETAILS + YARD LAMPS
  // =========================================================================
  const containerGroups = new Map();
  for (let i = 0; i < CONTAINER_LAYOUT.length; i++) {
    const c = CONTAINER_LAYOUT[i];
    let arr = containerGroups.get(c.colorKey);
    if (!arr) {
      arr = [];
      containerGroups.set(c.colorKey, arr);
    }
    arr.push(c);
  }

  for (const [colorKey, list] of containerGroups.entries()) {
    const mat = texturePack.containerMats[colorKey] || texturePack.containerMats.charcoal;
    const mesh = new THREE.InstancedMesh(unitBoxGeo, mat, list.length);
    for (let i = 0; i < list.length; i++) {
      const c = list[i];
      setBoxInstance(mesh, i, c.x, c.y + c.h * 0.5, c.z, c.w, c.h, c.d, 0, c.rotY || 0, 0);
    }
    mesh.instanceMatrix.needsUpdate = true;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.userData.surface = 'metal';
    mesh.computeBoundingBox();
    mesh.computeBoundingSphere();
    root.add(mesh);
    worldHitMeshes.push(mesh);
  }

  // (a) Shared dark iron architectural details: corner castings, rails, door locking rods,
  //     bulkhead lamp hoods, quay rubber fenders, & crate reinforcement corner struts
  const ironDetailMatrices = [];
  const yardLampMatrices = [];
  const yardLampColors = [];

  for (let i = 0; i < CONTAINER_LAYOUT.length; i++) {
    const c = CONTAINER_LAYOUT[i];
    const hw = c.w * 0.5;
    const hh = c.h * 0.5;
    const hd = c.d * 0.5;
    const cy = c.y + hh;

    // 8 ISO steel corner twist-lock castings
    const cs = 0.24;
    for (const sx of [-1, 1]) {
      for (const sy of [-1, 1]) {
        for (const sz of [-1, 1]) {
          pushLocalBox(
            ironDetailMatrices,
            c.x + sx * (hw - 0.06),
            cy + sy * (hh - 0.08),
            c.z + sz * (hd - 0.06),
            cs,
            0.22,
            cs
          );
        }
      }
    }

    // 4 vertical corner posts + top edge rails
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        pushLocalBox(
          ironDetailMatrices,
          c.x + sx * (hw - 0.02),
          cy,
          c.z + sz * (hd - 0.02),
          0.11,
          c.h,
          0.11
        );
      }
    }

    // Vertical galvanized door locking rods on the two short cargo door ends
    const longAlongZ = c.d >= c.w;
    if (longAlongZ) {
      for (const endSign of [-1, 1]) {
        const endZ = c.z + endSign * (hd + 0.03);
        for (const ox of [-0.72, -0.26, 0.26, 0.72]) {
          pushLocalBox(ironDetailMatrices, c.x + ox, cy, endZ, 0.045, c.h - 0.28, 0.045);
        }
      }
    } else {
      for (const endSign of [-1, 1]) {
        const endX = c.x + endSign * (hw + 0.03);
        for (const oz of [-0.72, -0.26, 0.26, 0.72]) {
          pushLocalBox(ironDetailMatrices, endX, cy, c.z + oz, 0.045, c.h - 0.28, 0.045);
        }
      }
    }

    // (b) Warm/cyan bulkhead yard lamps mounted on ground-level central-avenue containers
    if (!c.stacked) {
      const isLeftAvenue = c.x > -12.0 && c.x < -8.0 && c.d > 6.0;
      const isRightAvenue = c.x > 8.0 && c.x < 12.0 && c.d > 6.0;
      const isCrossMid = Math.abs(c.x) < 7.0 && c.w > 5.0;

      if (isLeftAvenue || isRightAvenue) {
        const faceSign = isLeftAvenue ? 1 : -1;
        const lx = c.x + faceSign * (hw + 0.05);
        const ly = c.y + c.h - 0.34;
        const colHex = isLeftAvenue ? 0xffae46 : 0x5cd8ff;
        for (const oz of [-2.4, 2.4]) {
          pushLocalBox(ironDetailMatrices, lx - faceSign * 0.02, ly + 0.09, c.z + oz, 0.14, 0.06, 0.68);
          pushLocalBox(yardLampMatrices, lx, ly, c.z + oz, 0.06, 0.12, 0.56);
          yardLampColors.push(colHex);
        }
      } else if (isCrossMid) {
        const lz = c.z + hd + 0.05;
        const ly = c.y + c.h - 0.34;
        const colHex = c.x < 0 ? 0xffa63d : 0x62dcff;
        pushLocalBox(ironDetailMatrices, c.x, ly + 0.09, lz - 0.02, 0.74, 0.06, 0.14);
        pushLocalBox(yardLampMatrices, c.x, ly, lz, 0.62, 0.12, 0.06);
        yardLampColors.push(colHex);
      }
    }
  }

  // Add quay rubber ship fenders along east seawall into dark iron detail mesh
  for (let fz = -44; fz <= 44; fz += 8) {
    pushLocalBox(ironDetailMatrices, ARENA.quayX + 1.15, -0.95, fz, 0.45, 1.8, 0.72);
  }

  // =========================================================================
  // 4. TACTICAL COVER: BEVELED CONCRETE JERSEY BARRIERS & REINFORCED CRATES
  // =========================================================================
  const barriers = [];
  const crates = [];
  for (let i = 0; i < COVER_LAYOUT.length; i++) {
    const b = COVER_LAYOUT[i];
    if (b.type === 'barrier') barriers.push(b);
    else crates.push(b);
  }

  if (barriers.length > 0) {
    const barrierGeo = createJerseyBarrierGeometry();
    disposablesGeo.push(barrierGeo);
    const barrierMat = new THREE.MeshStandardMaterial({
      map: texturePack.concreteMap,
      roughness: 0.66,
      metalness: 0.08,
      envMapIntensity: 0.9,
    });
    disposablesMat.push(barrierMat);

    const barriersMesh = new THREE.InstancedMesh(barrierGeo, barrierMat, barriers.length);
    for (let i = 0; i < barriers.length; i++) {
      const b = barriers[i];
      setBoxInstance(barriersMesh, i, b.x, b.y + b.h * 0.5, b.z, b.w, b.h, b.d);
    }
    barriersMesh.instanceMatrix.needsUpdate = true;
    barriersMesh.castShadow = true;
    barriersMesh.receiveShadow = true;
    barriersMesh.userData.surface = 'concrete';
    barriersMesh.computeBoundingBox();
    barriersMesh.computeBoundingSphere();
    root.add(barriersMesh);
    worldHitMeshes.push(barriersMesh);
  }

  if (crates.length > 0) {
    const crateMat = new THREE.MeshStandardMaterial({
      map: texturePack.containerMaps ? texturePack.containerMaps.olive : undefined,
      bumpMap: texturePack.containerBump,
      bumpScale: 0.06,
      roughnessMap: texturePack.containerRoughness,
      color: 0x9aa494,
      roughness: 0.56,
      metalness: 0.52,
      envMapIntensity: 1.05,
    });
    disposablesMat.push(crateMat);

    const cratesMesh = new THREE.InstancedMesh(unitBoxGeo, crateMat, crates.length);
    for (let i = 0; i < crates.length; i++) {
      const b = crates[i];
      setBoxInstance(cratesMesh, i, b.x, b.y + b.h * 0.5, b.z, b.w, b.h, b.d);
      // Heavy iron reinforcement edge framing on cargo crates
      const hw = b.w * 0.5;
      const hh = b.h * 0.5;
      const hd = b.d * 0.5;
      pushLocalBox(ironDetailMatrices, b.x, b.y + b.h + 0.03, b.z, b.w + 0.08, 0.09, b.d + 0.08);
      pushLocalBox(ironDetailMatrices, b.x, b.y + 0.05, b.z, b.w + 0.08, 0.1, b.d + 0.08);
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          pushLocalBox(ironDetailMatrices, b.x + sx * hw, b.y + hh, b.z + sz * hd, 0.14, b.h + 0.06, 0.14);
        }
      }
    }
    cratesMesh.instanceMatrix.needsUpdate = true;
    cratesMesh.castShadow = true;
    cratesMesh.receiveShadow = true;
    cratesMesh.userData.surface = 'concrete';
    cratesMesh.computeBoundingBox();
    cratesMesh.computeBoundingSphere();
    root.add(cratesMesh);
    worldHitMeshes.push(cratesMesh);
  }

  // Commit dark iron architectural details InstancedMesh (1 draw call!)
  const ironDetailMesh = new THREE.InstancedMesh(unitBoxGeo, darkIronMat, ironDetailMatrices.length);
  for (let i = 0; i < ironDetailMatrices.length; i++) {
    ironDetailMesh.setMatrixAt(i, ironDetailMatrices[i]);
  }
  ironDetailMesh.instanceMatrix.needsUpdate = true;
  ironDetailMesh.castShadow = false;
  ironDetailMesh.receiveShadow = true;
  ironDetailMesh.computeBoundingSphere();
  root.add(ironDetailMesh);

  // Commit container yard bulkhead lamps InstancedMesh (HDR MeshBasicMaterial so per-instance warm/cyan tints bloom!)
  const yardLampMat = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    toneMapped: false,
  });
  disposablesMat.push(yardLampMat);

  if (yardLampMatrices.length > 0) {
    const yardLampMesh = new THREE.InstancedMesh(unitBoxGeo, yardLampMat, yardLampMatrices.length);
    for (let i = 0; i < yardLampMatrices.length; i++) {
      yardLampMesh.setMatrixAt(i, yardLampMatrices[i]);
      SCRATCH.c1.setHex(yardLampColors[i]).multiplyScalar(2.35);
      yardLampMesh.setColorAt(i, SCRATCH.c1);
    }
    yardLampMesh.instanceMatrix.needsUpdate = true;
    if (yardLampMesh.instanceColor) yardLampMesh.instanceColor.needsUpdate = true;
    yardLampMesh.computeBoundingSphere();
    root.add(yardLampMesh);
  }

  // =========================================================================
  // 5. HARBOR FLOODLIGHT TOWERS, VOLUMETRIC CONES & WET REFLECTION POOLS
  // =========================================================================
  const poleSteelMat = new THREE.MeshStandardMaterial({
    color: 0x26313d,
    roughness: 0.42,
    metalness: 0.78,
    envMapIntensity: 1.2,
  });
  disposablesMat.push(poleSteelMat);

  const poleLampMat = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    toneMapped: false,
  });
  disposablesMat.push(poleLampMat);

  const mastGeo = new THREE.CylinderGeometry(0.105, 0.23, 1.0, 8);
  disposablesGeo.push(mastGeo);
  const mastMesh = new THREE.InstancedMesh(mastGeo, poleSteelMat, LIGHT_POLES.length);

  const poleHardwareMatrices = [];
  const poleLampFaceMatrices = [];
  const poleLampFaceColors = [];
  const floodPointLights = [];
  const volumetricCones = [];
  const reflectionPools = [];

  const coneGeo = new THREE.CylinderGeometry(0.38, 4.75, 1.0, 20, 1, true);
  // Shift cone so y = 0 is the lamp head apex and y = -1 is the ground spread
  coneGeo.translate(0, -0.5, 0);
  disposablesGeo.push(coneGeo);

  const poolGeo = new THREE.PlaneGeometry(16.0, 16.0);
  poolGeo.rotateX(-Math.PI * 0.5);
  disposablesGeo.push(poolGeo);

  for (let i = 0; i < LIGHT_POLES.length; i++) {
    const p = LIGHT_POLES[i];
    const h = p.height || 11.5;

    // Tapered octagonal galvanized steel mast
    setBoxInstance(mastMesh, i, p.x, h * 0.5, p.z, 1, h, 1, 0, p.rotY, 0);

    // Parent transform at pole base oriented so local +X points inward toward the avenue
    const poleMat = new THREE.Matrix4();
    SCRATCH.v1.set(p.x, 0, p.z);
    _euler.set(0, p.rotY, 0, 'YXZ');
    SCRATCH.q1.setFromEuler(_euler);
    SCRATCH.v2.set(1, 1, 1);
    poleMat.compose(SCRATCH.v1, SCRATCH.q1, SCRATCH.v2);

    // Concrete plinth & flange base
    pushLocalBox(poleHardwareMatrices, 0, 0.34, 0, 0.88, 0.68, 0.88, 0, 0, 0, poleMat);
    // Mid-height electrical junction box & maintenance collars
    pushLocalBox(poleHardwareMatrices, -0.24, 2.2, 0, 0.28, 0.56, 0.38, 0, 0, 0, poleMat);
    pushLocalBox(poleHardwareMatrices, 0, h * 0.52, 0, 0.42, 0.12, 0.42, 0, 0, 0, poleMat);
    pushLocalBox(poleHardwareMatrices, 0, h - 0.65, 0, 0.38, 0.14, 0.38, 0, 0, 0, poleMat);

    // Cantilevered steel arm & diagonal brace extending along local +X
    pushLocalBox(poleHardwareMatrices, 0.95, h - 0.12, 0, 2.15, 0.14, 0.16, 0, 0, 0.08, poleMat);
    pushStrut(poleHardwareMatrices, 0.08, h - 1.35, 0, 1.55, h - 0.12, 0, 0.09, 0.09, poleMat);
    // Floodlight crossarm T-bar
    pushLocalBox(poleHardwareMatrices, 1.92, h - 0.05, 0, 0.22, 0.16, 2.35, 0, 0, 0, poleMat);

    // Twin cast-aluminum lamp hoods + glowing emissive faces angled downward into avenue
    for (const lz of [-0.78, 0.78]) {
      pushLocalBox(poleHardwareMatrices, 2.02, h - 0.22, lz, 0.52, 0.28, 0.72, 0, 0, -0.24, poleMat);
      pushLocalBox(poleLampFaceMatrices, 2.07, h - 0.37, lz, 0.44, 0.08, 0.62, 0, 0, -0.24, poleMat);
      poleLampFaceColors.push(p.color);
    }

    // Compute world position of floodlight head (at local x = 2.05, y = h - 0.45)
    const headWorld = new THREE.Vector3(2.05, h - 0.45, 0).applyMatrix4(poleMat);
    // Target point on the wet pier slightly inward along local +X
    const groundTarget = new THREE.Vector3(4.8, 0.0, 0).applyMatrix4(poleMat);

    // Downward additive volumetric light cone aimed from headWorld toward groundTarget
    const coneMat = createVolumetricConeMaterial(p.color, sharedTimeUniform);
    disposablesMat.push(coneMat);
    const coneMesh = new THREE.Mesh(coneGeo, coneMat);
    coneMesh.position.copy(headWorld);
    const beamVec = SCRATCH.v4.subVectors(groundTarget, headWorld);
    const beamLen = beamVec.length();
    // Local -Y of coneGeo points down the beam -> align (0, -1, 0) with beamVec
    SCRATCH.v5.set(0, -1, 0);
    coneMesh.quaternion.setFromUnitVectors(SCRATCH.v5, beamVec.normalize());
    coneMesh.scale.set(1.0, beamLen * 1.02, 1.0);
    coneMesh.visible = initialQuality !== 'low';
    coneMesh.renderOrder = 2;
    root.add(coneMesh);
    volumetricCones.push(coneMesh);

    // Dynamic PointLight (no shadow casting for 60 FPS mobile performance!)
    // First 4 poles line the main central avenue; last 2 illuminate outer flanks
    const isOuterFlank = i >= 4;
    const plIntensity = isOuterFlank ? 48 : 54;
    const pl = new THREE.PointLight(p.color, plIntensity, 36, 1.6);
    pl.position.set(headWorld.x, headWorld.y - 0.65, headWorld.z);
    pl.castShadow = false;
    pl.userData.baseIntensity = plIntensity;
    pl.userData.isOuterFlank = isOuterFlank;
    pl.visible = !(initialQuality === 'low' && isOuterFlank);
    root.add(pl);
    floodPointLights.push(pl);

    // Elongated wet asphalt specular reflection pool directly under the floodlight beam
    const poolMat = createWetReflectionPoolMaterial(p.color, sharedTimeUniform);
    disposablesMat.push(poolMat);
    const poolMesh = new THREE.Mesh(poolGeo, poolMat);
    poolMesh.position.set(groundTarget.x, 0.012, groundTarget.z);
    poolMesh.renderOrder = 1;
    root.add(poolMesh);
    reflectionPools.push(poolMesh);
  }

  mastMesh.instanceMatrix.needsUpdate = true;
  mastMesh.castShadow = true;
  mastMesh.receiveShadow = true;
  mastMesh.computeBoundingSphere();
  root.add(mastMesh);

  const poleHardwareMesh = new THREE.InstancedMesh(unitBoxGeo, poleSteelMat, poleHardwareMatrices.length);
  for (let i = 0; i < poleHardwareMatrices.length; i++) {
    poleHardwareMesh.setMatrixAt(i, poleHardwareMatrices[i]);
  }
  poleHardwareMesh.instanceMatrix.needsUpdate = true;
  poleHardwareMesh.castShadow = false;
  poleHardwareMesh.receiveShadow = true;
  poleHardwareMesh.computeBoundingSphere();
  root.add(poleHardwareMesh);

  const poleLampMesh = new THREE.InstancedMesh(unitBoxGeo, poleLampMat, poleLampFaceMatrices.length);
  for (let i = 0; i < poleLampFaceMatrices.length; i++) {
    poleLampMesh.setMatrixAt(i, poleLampFaceMatrices[i]);
    SCRATCH.c1.setHex(poleLampFaceColors[i]).multiplyScalar(2.75);
    poleLampMesh.setColorAt(i, SCRATCH.c1);
  }
  poleLampMesh.instanceMatrix.needsUpdate = true;
  if (poleLampMesh.instanceColor) poleLampMesh.instanceColor.needsUpdate = true;
  poleLampMesh.computeBoundingSphere();
  root.add(poleLampMesh);

  // =========================================================================
  // 6. HARBOR GANTRY CRANES, DISTANT SKYLINE & PULSING RED WARNING BEACONS
  // =========================================================================
  const craneSteelMatrices = [];
  const craneCabinMatrices = [];
  const craneCabinColors = [];
  const beaconSpecs = [];

  // 3 Towering Ship-to-Shore (STS) Harbor Gantry Cranes
  // Crane 1: North-West main backdrop framing central avenue
  addGantryCrane(-14, -56, 0.04, 1.0, craneSteelMatrices, craneCabinMatrices, craneCabinColors, beaconSpecs);
  // Crane 2: North-East deeper backdrop creating layered industrial depth
  addGantryCrane(21, -65, -0.06, 1.12, craneSteelMatrices, craneCabinMatrices, craneCabinColors, beaconSpecs);
  // Crane 3: East quay ship-loader crane extending cantilever boom over the dark sea
  addGantryCrane(44, -18, 0.0, 0.96, craneSteelMatrices, craneCabinMatrices, craneCabinColors, beaconSpecs);

  const craneSteelMat = new THREE.MeshStandardMaterial({
    color: 0x172330,
    roughness: 0.62,
    metalness: 0.65,
    envMapIntensity: 0.85,
  });
  disposablesMat.push(craneSteelMat);

  const craneMesh = new THREE.InstancedMesh(unitBoxGeo, craneSteelMat, craneSteelMatrices.length);
  for (let i = 0; i < craneSteelMatrices.length; i++) {
    craneMesh.setMatrixAt(i, craneSteelMatrices[i]);
  }
  craneMesh.instanceMatrix.needsUpdate = true;
  craneMesh.computeBoundingSphere();
  root.add(craneMesh);

  // Distant foggy harbor skyline silhouettes + anchored container vessel in the east bay
  const skylineMatrices = [];
  const skylineLightMatrices = [];
  const skylineLightColors = [];

  // Anchored container ship silhouette in east harbor water (x ~ 76, z ~ -16)
  const shipX = 76;
  const shipZ = -18;
  // Dark hull
  pushLocalBox(skylineMatrices, shipX, 1.5, shipZ, 18.0, 9.5, 68.0);
  // Bow taper
  pushLocalBox(skylineMatrices, shipX, 2.2, shipZ - 37.5, 11.5, 8.2, 11.0);
  // Stern superstructure bridge tower
  pushLocalBox(skylineMatrices, shipX, 11.5, shipZ + 22.0, 15.0, 12.0, 12.5);
  pushLocalBox(skylineMatrices, shipX, 18.2, shipZ + 23.0, 19.5, 2.6, 4.5); // Bridge wings
  // Deck container stacks silhouette
  pushLocalBox(skylineMatrices, shipX, 8.8, shipZ - 6.0, 14.5, 6.2, 34.0);
  // Bridge warm navigation window glow & masthead light
  pushLocalBox(skylineLightMatrices, shipX - 7.8, 17.8, shipZ + 23.0, 0.4, 0.9, 3.8);
  skylineLightColors.push(0x9ee0ff);
  pushLocalBox(skylineLightMatrices, shipX - 7.6, 13.5, shipZ + 22.0, 0.4, 0.7, 8.5);
  skylineLightColors.push(0xffc068);
  beaconSpecs.push({ x: shipX, y: 23.0, z: shipZ + 23.0, scale: 0.30, haloScale: 3.0 });

  // Distant north & east industrial port silhouettes (warehouses, silos, far port towers)
  const distantBlocks = [
    [-68, 7, -108, 34, 16, 18],
    [-30, 11, -118, 28, 24, 16],
    [12, 9, -124, 42, 20, 18],
    [58, 13, -112, 26, 28, 18],
    [125, 9, -68, 22, 20, 38],
    [132, 14, -12, 24, 30, 34],
    [128, 8, 42, 20, 18, 44],
    [-92, 10, -45, 22, 22, 46],
    [-96, 8, 18, 20, 18, 42],
  ];
  for (let i = 0; i < distantBlocks.length; i++) {
    const [dx, dy, dz, dw, dh, dd] = distantBlocks[i];
    pushLocalBox(skylineMatrices, dx, dy - 2.0, dz, dw, dh, dd);
    // Distant twinkling port lights along skyline roof/facade
    const lCol = i % 3 === 0 ? 0xffb355 : (i % 3 === 1 ? 0x7acbff : 0xff5a48);
    pushLocalBox(skylineLightMatrices, dx, dy + dh * 0.35, dz + dd * 0.5 + 0.3, 1.4, 0.7, 0.4);
    skylineLightColors.push(lCol);
  }

  const skylineMat = new THREE.MeshStandardMaterial({
    color: 0x0b1420,
    roughness: 0.9,
    metalness: 0.25,
    envMapIntensity: 0.3,
  });
  disposablesMat.push(skylineMat);

  const skylineMesh = new THREE.InstancedMesh(unitBoxGeo, skylineMat, skylineMatrices.length);
  for (let i = 0; i < skylineMatrices.length; i++) {
    skylineMesh.setMatrixAt(i, skylineMatrices[i]);
  }
  skylineMesh.instanceMatrix.needsUpdate = true;
  skylineMesh.computeBoundingSphere();
  root.add(skylineMesh);

  // Merge crane illuminated cabins + distant skyline glowing lights into 1 HDR emissive InstancedMesh!
  const allAccentMatrices = craneCabinMatrices.concat(skylineLightMatrices);
  const allAccentColors = craneCabinColors.concat(skylineLightColors);
  const accentGlowMat = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    toneMapped: false,
  });
  disposablesMat.push(accentGlowMat);

  if (allAccentMatrices.length > 0) {
    const accentGlowMesh = new THREE.InstancedMesh(unitBoxGeo, accentGlowMat, allAccentMatrices.length);
    for (let i = 0; i < allAccentMatrices.length; i++) {
      accentGlowMesh.setMatrixAt(i, allAccentMatrices[i]);
      SCRATCH.c1.setHex(allAccentColors[i]).multiplyScalar(2.15);
      accentGlowMesh.setColorAt(i, SCRATCH.c1);
    }
    accentGlowMesh.instanceMatrix.needsUpdate = true;
    if (accentGlowMesh.instanceColor) accentGlowMesh.instanceColor.needsUpdate = true;
    accentGlowMesh.computeBoundingSphere();
    root.add(accentGlowMesh);
  }

  // Add red warning beacons atop key high 2nd-tier stacked containers
  const highContainerBeacons = [
    { x: -10.5, y: 6.18, z: 18.7, scale: 0.13, haloScale: 1.45 },
    { x: 10.2, y: 6.18, z: -8.6, scale: 0.13, haloScale: 1.45 },
    { x: -4.2, y: 6.18, z: -25.4, scale: 0.14, haloScale: 1.55 },
    { x: -24.5, y: 6.18, z: 10.4, scale: 0.13, haloScale: 1.45 },
    { x: 24.5, y: 6.18, z: -9.6, scale: 0.13, haloScale: 1.45 },
    { x: 4.0, y: 6.18, z: -37.4, scale: 0.15, haloScale: 1.65 },
  ];
  for (let i = 0; i < highContainerBeacons.length; i++) {
    beaconSpecs.push(highContainerBeacons[i]);
  }

  // Build GPU-pulsing Red Warning Beacons (core emissive sphere + soft additive halo)
  const beaconCount = beaconSpecs.length;
  const beaconPhases = new Float32Array(beaconCount);
  for (let i = 0; i < beaconCount; i++) {
    beaconPhases[i] = i * 1.17;
  }

  const beaconSphereGeo = new THREE.SphereGeometry(1.0, 10, 8);
  beaconSphereGeo.setAttribute('aPhase', new THREE.InstancedBufferAttribute(beaconPhases, 1));
  disposablesGeo.push(beaconSphereGeo);

  const beaconHaloGeo = new THREE.PlaneGeometry(1.0, 1.0);
  beaconHaloGeo.setAttribute('aPhase', new THREE.InstancedBufferAttribute(beaconPhases, 1));
  disposablesGeo.push(beaconHaloGeo);

  const { coreMat: beaconCoreMat, haloMat: beaconHaloMat } = createBeaconMaterials(sharedTimeUniform);
  disposablesMat.push(beaconCoreMat, beaconHaloMat);

  const beaconCoreMesh = new THREE.InstancedMesh(beaconSphereGeo, beaconCoreMat, beaconCount);
  const beaconHaloMesh = new THREE.InstancedMesh(beaconHaloGeo, beaconHaloMat, beaconCount);
  for (let i = 0; i < beaconCount; i++) {
    const b = beaconSpecs[i];
    setBoxInstance(beaconCoreMesh, i, b.x, b.y, b.z, b.scale, b.scale, b.scale);
    setBoxInstance(beaconHaloMesh, i, b.x, b.y, b.z, b.haloScale, b.haloScale, b.haloScale);
  }
  beaconCoreMesh.instanceMatrix.needsUpdate = true;
  beaconCoreMesh.computeBoundingSphere();
  beaconHaloMesh.instanceMatrix.needsUpdate = true;
  beaconHaloMesh.computeBoundingSphere();
  beaconHaloMesh.renderOrder = 3;
  root.add(beaconCoreMesh);
  root.add(beaconHaloMesh);

  // =========================================================================
  // 7. PERIODIC DRAMATIC DISTANT LIGHTNING STATE MACHINE (ZERO-ALLOC)
  // =========================================================================
  let lightningTimer = 11.5; // First flash ~11.5s in, then every 16-28s
  let lightningAge = -1;
  const lightningDuration = 0.72;
  let lightningIntensity = 0;
  let lightningSeed = 1;

  function evalLightningEnvelope(age) {
    if (age < 0 || age >= lightningDuration) return 0;
    // Double-flicker storm bolt: sharp initial leader flash, quick dip, brighter main return stroke, smooth decay
    if (age < 0.045) {
      return (age / 0.045) * 0.76;
    }
    if (age < 0.145) {
      const t = (age - 0.045) / 0.10;
      return 0.76 * (1.0 - t * 0.78);
    }
    if (age < 0.205) {
      const t = (age - 0.145) / 0.06;
      return 0.17 + t * 0.83;
    }
    const decayT = age - 0.205;
    const flutter = 1.0 + 0.14 * Math.sin(decayT * 62.0) * Math.exp(-decayT * 8.0);
    return Math.max(0, Math.min(1, Math.exp(-decayT * 6.8) * flutter));
  }

  // =========================================================================
  // 8. PUBLIC API: update, setQuality, getLightningIntensity, dispose
  // =========================================================================
  function update(dt, elapsed, playerPos) {
    const safeDt = dt > 0 ? (dt < 0.1 ? dt : 0.1) : 0;
    const t = elapsed || 0;

    // Shared animation uniforms (zero allocations)
    sharedTimeUniform.value = t;
    sky.mat.uniforms.uTime.value = t;
    sea.mat.uniforms.uTime.value = t;
    rippleUniforms.uRippleTime.value = t;

    // Keep sky dome centered on player horizontally so horizon feels infinite
    if (playerPos) {
      sky.mesh.position.set(playerPos.x, 0, playerPos.z);
    }

    // Distant storm lightning state machine (every 16-28s)
    if (lightningAge >= 0) {
      lightningAge += safeDt;
      if (lightningAge >= lightningDuration) {
        lightningAge = -1;
        lightningIntensity = 0;
      } else {
        lightningIntensity = evalLightningEnvelope(lightningAge);
      }
    } else {
      lightningTimer -= safeDt;
      if (lightningTimer <= 0) {
        lightningAge = 0;
        lightningIntensity = 0;
        // Next strike in 16..28 seconds
        lightningTimer = 16.0 + Math.random() * 12.0;
        // Shift distant storm cloud flash direction along northern/eastern sky
        lightningSeed = (lightningSeed * 1664525 + 1013904223) >>> 0;
        const az = -0.95 + (lightningSeed / 4294967296) * 1.9;
        sky.mat.uniforms.uLightningDir.value.set(Math.sin(az), 0.24, -Math.cos(az)).normalize();
      }
    }

    // Apply lightning intensity to sky, sea, moonlight, and fog (zero allocations)
    sky.mat.uniforms.uLightning.value = lightningIntensity;
    sea.mat.uniforms.uLightning.value = lightningIntensity;

    moonLight.intensity = BASE_MOON_INTENSITY + lightningIntensity * 2.15;
    moonLight.color.lerpColors(BASE_MOON_COLOR, LIGHTNING_MOON_COLOR, lightningIntensity * 0.78);
    if (scene.fog) {
      scene.fog.color.lerpColors(BASE_FOG_COLOR, LIGHTNING_FOG_COLOR, lightningIntensity * 0.62);
      sky.mat.uniforms.uFogColor.value.copy(scene.fog.color);
    }
  }

  function setQuality(qualityKey) {
    const preset = QUALITY_PRESETS[qualityKey] || QUALITY_PRESETS.high;
    const isLow = preset.key === 'low';

    // Environment reflections
    scene.environment = preset.envReflections ? texturePack.envMap : null;

    // Moon directional shadows & shadow map resolution
    moonLight.castShadow = !!preset.shadows;
    if (preset.shadows && moonLight.shadow.mapSize.width !== preset.shadowMapSize) {
      moonLight.shadow.mapSize.set(preset.shadowMapSize, preset.shadowMapSize);
      if (moonLight.shadow.map) {
        moonLight.shadow.map.dispose();
        moonLight.shadow.map = null;
      }
    }

    // Volumetric floodlight cones
    for (let i = 0; i < volumetricCones.length; i++) {
      volumetricCones[i].visible = !isLow;
    }

    // Outer flank PointLights disabled on low tier to reduce fragment cost on mobile
    for (let i = 0; i < floodPointLights.length; i++) {
      const pl = floodPointLights[i];
      pl.visible = !(isLow && pl.userData.isOuterFlank);
    }

    // Wet pier puddle micro-ripple normal perturbation
    rippleUniforms.uRippleStrength.value = preset.puddleRipples ? 1.0 : 0.0;
  }

  function getLightningIntensity() {
    return lightningIntensity;
  }

  function dispose() {
    if (moonLight.shadow.map) {
      moonLight.shadow.map.dispose();
      moonLight.shadow.map = null;
    }
    scene.remove(root);
    for (let i = 0; i < disposablesGeo.length; i++) {
      disposablesGeo[i].dispose();
    }
    for (let i = 0; i < disposablesMat.length; i++) {
      disposablesMat[i].dispose();
    }
    disposablesGeo.length = 0;
    disposablesMat.length = 0;
    worldHitMeshes.length = 0;
  }

  return {
    worldHitMeshes,
    update,
    setQuality,
    getLightningIntensity,
    dispose,
  };
}
