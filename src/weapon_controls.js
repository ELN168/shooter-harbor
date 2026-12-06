import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import {
  ARENA,
  ARENA_COLLIDERS,
  QUALITY_PRESETS,
  WEAPON_CONFIG,
  resolveCircleAABBs,
} from './config.js';

// ============================================================================
// MODULE-SCOPED SCRATCH OBJECTS (ZERO PER-FRAME ALLOCATIONS)
// ============================================================================
const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _v4 = new THREE.Vector3();
const _v5 = new THREE.Vector3();
const _rayOrigin = new THREE.Vector3();
const _rayDir = new THREE.Vector3();
const _camRight = new THREE.Vector3();
const _camUp = new THREE.Vector3();
const _camForward = new THREE.Vector3();
const _muzzleWorld = new THREE.Vector3();
const _ejectWorld = new THREE.Vector3();
const _ejectRight = new THREE.Vector3();
const _ejectUp = new THREE.Vector3();
const _ejectFwd = new THREE.Vector3();
const _hitPoint = new THREE.Vector3();
const _hitNormal = new THREE.Vector3();
const _scaleVec = new THREE.Vector3();
const _upAxis = new THREE.Vector3(0, 1, 0);
const _zAxis = new THREE.Vector3(0, 0, 1);

const _q1 = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _euler = new THREE.Euler(0, 0, 0, 'YXZ');
const _mat4 = new THREE.Matrix4();
const _mat3 = new THREE.Matrix3();
const _color = new THREE.Color();
const _raycaster = new THREE.Raycaster();

const _raycastTargets = [];
const _intersections = [];
const _touchLookScratch = { x: 0, y: 0 };
const _fallbackPosOut = new THREE.Vector3();
const _fallbackDirOut = new THREE.Vector3();

// Constants
const MAX_TRACERS = 24;
const MAX_SHELLS = 24;
const MAX_SPARKS = 96;
const MAX_SMOKE = 40;

const PITCH_MIN = -1.35;
const PITCH_MAX = 1.35;
const MOUSE_SENSITIVITY = 0.00215;
const TOUCH_SENSITIVITY = 0.0044;
const TRACER_SPEED = 185;
const TRACER_LENGTH = 3.6;

// Reusable color palette (no runtime Color allocations)
const COL_CYAN = new THREE.Color(0x1ee8ff);
const COL_AMBER = new THREE.Color(0xffa428);
const COL_CRIMSON = new THREE.Color(0xff2238);
const COL_SPARK_METAL_A = new THREE.Color(0xfff1c4);
const COL_SPARK_METAL_B = new THREE.Color(0xff9628);
const COL_SPARK_CONCRETE = new THREE.Color(0xffd292);
const COL_SPARK_WET = new THREE.Color(0x9ce2ff);
const COL_SPARK_FLESH_A = new THREE.Color(0xff3828);
const COL_SPARK_FLESH_B = new THREE.Color(0xff8c30);
const COL_SMOKE_METAL = new THREE.Color(0x7c8e9e);
const COL_SMOKE_CONCRETE = new THREE.Color(0x9aa2a8);
const COL_SMOKE_WET = new THREE.Color(0x88b4cc);
const COL_SMOKE_FLESH = new THREE.Color(0x8c2824);

// ============================================================================
// PROCEDURAL CANVAS TEXTURES FOR WEAPON & OPTIC
// ============================================================================
function createBrushedMetalTexture() {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d');

  ctx.fillStyle = '#7c7c7c';
  ctx.fillRect(0, 0, 256, 256);

  let s = 7713;
  const rng = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };

  // Fine machined horizontal brush lines
  for (let i = 0; i < 420; i++) {
    const y = rng() * 256;
    const v = 90 + Math.floor(rng() * 75);
    ctx.fillStyle = `rgba(${v},${v},${v},0.22)`;
    ctx.fillRect(0, y, 256, 1 + rng() * 1.4);
  }
  // Subtle micro wear speckles
  for (let i = 0; i < 650; i++) {
    const x = rng() * 256;
    const y = rng() * 256;
    const v = 50 + Math.floor(rng() * 150);
    ctx.fillStyle = `rgba(${v},${v},${v},0.14)`;
    ctx.fillRect(x, y, 1.5, 1.5);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(2, 2);
  tex.needsUpdate = true;
  return tex;
}

function createHolographicReticleTexture() {
  const size = 128;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  const cx = size * 0.5;
  const cy = size * 0.5;

  // Subtle holographic outer ring glow
  ctx.strokeStyle = 'rgba(255, 36, 52, 0.35)';
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.arc(cx, cy, 38, 0, Math.PI * 2);
  ctx.stroke();

  // Crisp segmented tactical ring (EOTech style)
  ctx.strokeStyle = 'rgba(255, 68, 82, 0.92)';
  ctx.lineWidth = 2.4;
  const segs = 4;
  const gap = 0.24;
  for (let i = 0; i < segs; i++) {
    const a0 = i * (Math.PI * 0.5) + gap;
    const a1 = (i + 1) * (Math.PI * 0.5) - gap;
    ctx.beginPath();
    ctx.arc(cx, cy, 38, a0, a1);
    ctx.stroke();
  }

  // Four cardinal hash ticks
  ctx.strokeStyle = 'rgba(255, 92, 100, 0.96)';
  ctx.lineWidth = 2.6;
  const ticks = [
    [cx, cy - 48, cx, cy - 30],
    [cx, cy + 30, cx, cy + 48],
    [cx - 48, cy, cx - 30, cy],
    [cx + 30, cy, cx + 48, cy],
  ];
  for (let i = 0; i < ticks.length; i++) {
    ctx.beginPath();
    ctx.moveTo(ticks[i][0], ticks[i][1]);
    ctx.lineTo(ticks[i][2], ticks[i][3]);
    ctx.stroke();
  }

  // Razor-sharp 2-MOA center red dot + soft bloom core
  const halo = ctx.createRadialGradient(cx, cy, 0, cx, cy, 14);
  halo.addColorStop(0.0, 'rgba(255, 230, 230, 1.0)');
  halo.addColorStop(0.25, 'rgba(255, 42, 58, 0.95)');
  halo.addColorStop(0.55, 'rgba(255, 20, 35, 0.35)');
  halo.addColorStop(1.0, 'rgba(255, 10, 20, 0.0)');
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(cx, cy, 14, 0, Math.PI * 2);
  ctx.fill();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createLaserBeamTexture() {
  const c = document.createElement('canvas');
  c.width = 16;
  c.height = 128;
  const ctx = c.getContext('2d');
  const g = ctx.createLinearGradient(0, 0, 0, 128);
  g.addColorStop(0.0, 'rgba(255, 35, 45, 0.0)');
  g.addColorStop(0.35, 'rgba(255, 35, 45, 0.14)');
  g.addColorStop(0.85, 'rgba(255, 60, 70, 0.42)');
  g.addColorStop(1.0, 'rgba(255, 140, 145, 0.72)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 16, 128);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

// ============================================================================
// GEOMETRY MERGING HELPER (KEEPS DRAW CALLS LOW WITH HIGH DETAIL)
// ============================================================================
function normalizeGeoForMerge(geo) {
  const out = geo.index ? geo.toNonIndexed() : geo;
  if (geo.index) geo.dispose();

  if (!out.attributes.normal) {
    out.computeVertexNormals();
  }
  if (!out.attributes.uv) {
    const count = out.attributes.position.count;
    out.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
  }
  // Keep only standard attributes so mergeGeometries never mismatches
  const keys = Object.keys(out.attributes);
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i];
    if (k !== 'position' && k !== 'normal' && k !== 'uv') {
      out.deleteAttribute(k);
    }
  }
  return out;
}

function bakePart(bucket, geo, px = 0, py = 0, pz = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) {
  _euler.set(rx, ry, rz, 'XYZ');
  _q1.setFromEuler(_euler);
  _v1.set(px, py, pz);
  _scaleVec.set(sx, sy, sz);
  _mat4.compose(_v1, _q1, _scaleVec);
  geo.applyMatrix4(_mat4);
  bucket.push(normalizeGeoForMerge(geo));
}

function finalizeBucket(bucket, material, parent, disposables) {
  if (bucket.length === 0) return null;
  const merged = mergeGeometries(bucket, false);
  for (let i = 0; i < bucket.length; i++) {
    bucket[i].dispose();
  }
  if (!merged) return null;
  const mesh = new THREE.Mesh(merged, material);
  mesh.frustumCulled = false;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  parent.add(mesh);
  disposables.push(merged);
  return mesh;
}

// ============================================================================
// PROCEDURAL MK-18 HARBOR CARBINE BUILDER
// ============================================================================
function buildTacticalRifle(texturePack, disposables) {
  const gunGroup = new THREE.Group();
  gunGroup.name = 'MK18HarborCarbine';

  const envMap = texturePack?.envMap || null;
  const brushedTex = createBrushedMetalTexture();
  const reticleTex = createHolographicReticleTexture();
  const laserTex = createLaserBeamTexture();
  disposables.push(brushedTex, reticleTex, laserTex);

  // Cleanly grouped PBR Materials
  const gunmetalMat = new THREE.MeshStandardMaterial({
    color: 0x2a323c,
    metalness: 0.86,
    roughness: 0.34,
    bumpMap: brushedTex,
    bumpScale: 0.0035,
    roughnessMap: brushedTex,
    envMap,
    envMapIntensity: 1.45,
  });

  const anodizedMat = new THREE.MeshStandardMaterial({
    color: 0x3b4654,
    metalness: 0.90,
    roughness: 0.25,
    bumpMap: brushedTex,
    bumpScale: 0.0025,
    envMap,
    envMapIntensity: 1.65,
  });

  const polymerMat = new THREE.MeshStandardMaterial({
    color: 0x1a1e24,
    metalness: 0.14,
    roughness: 0.72,
    bumpMap: brushedTex,
    bumpScale: 0.0018,
    envMap,
    envMapIntensity: 0.65,
  });

  const steelMat = new THREE.MeshStandardMaterial({
    color: 0x768292,
    metalness: 0.94,
    roughness: 0.21,
    envMap,
    envMapIntensity: 1.85,
  });

  const suppressorMat = new THREE.MeshStandardMaterial({
    color: 0x24292f,
    metalness: 0.82,
    roughness: 0.42,
    bumpMap: brushedTex,
    bumpScale: 0.004,
    envMap,
    envMapIntensity: 1.35,
  });

  const accentMat = new THREE.MeshStandardMaterial({
    color: 0x8e6b3c,
    metalness: 0.85,
    roughness: 0.30,
    envMap,
    envMapIntensity: 1.25,
  });

  const cavityMat = new THREE.MeshStandardMaterial({
    color: 0x0a0d11,
    metalness: 0.4,
    roughness: 0.85,
  });

  const opticGlassMat = new THREE.MeshStandardMaterial({
    color: 0x58cce0,
    transparent: true,
    opacity: 0.14,
    roughness: 0.05,
    metalness: 0.25,
    depthWrite: false,
    side: THREE.DoubleSide,
    envMap,
    envMapIntensity: 1.2,
  });

  const reticleMat = new THREE.MeshBasicMaterial({
    map: reticleTex,
    color: 0xff2838,
    transparent: true,
    opacity: 0.98,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    toneMapped: false,
  });

  const ledFillMat = new THREE.MeshStandardMaterial({
    color: 0x0a141c,
    emissive: 0x1ee8ff,
    emissiveIntensity: 2.5,
    roughness: 0.18,
    metalness: 0.1,
  });

  const ledBeaconMat = new THREE.MeshBasicMaterial({
    color: 0x22eeff,
    toneMapped: false,
  });

  const flashlightLensMat = new THREE.MeshBasicMaterial({
    color: 0xe6f4ff,
    toneMapped: false,
  });

  const laserDiodeMat = new THREE.MeshBasicMaterial({
    color: 0xff2434,
    toneMapped: false,
  });

  const laserBeamMat = new THREE.MeshBasicMaterial({
    map: laserTex,
    color: 0xff2438,
    transparent: true,
    opacity: 0.28,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
    toneMapped: false,
  });

  disposables.push(
    gunmetalMat,
    anodizedMat,
    polymerMat,
    steelMat,
    suppressorMat,
    accentMat,
    cavityMat,
    opticGlassMat,
    reticleMat,
    ledFillMat,
    ledBeaconMat,
    flashlightLensMat,
    laserDiodeMat,
    laserBeamMat
  );

  // Buckets for merged static weapon geometry
  const bGunmetal = [];
  const bAnodized = [];
  const bPolymer = [];
  const bSteel = [];
  const bSuppressor = [];
  const bAccent = [];
  const bCavity = [];

  // ------------------------------------------------------------------
  // 1) UPPER & LOWER RECEIVER + EJECTION PORT + BRASS DEFLECTOR + GRIP
  // ------------------------------------------------------------------
  // Upper receiver main block & chamfered top spine
  bakePart(bGunmetal, new THREE.BoxGeometry(0.042, 0.040, 0.178), 0, 0.020, -0.015);
  bakePart(bAnodized, new THREE.BoxGeometry(0.030, 0.012, 0.178), 0, 0.042, -0.015);
  // Side bevel ribs on upper receiver
  bakePart(bAnodized, new THREE.BoxGeometry(0.046, 0.009, 0.165), 0, 0.008, -0.015);

  // Lower receiver + flared magwell
  bakePart(bGunmetal, new THREE.BoxGeometry(0.037, 0.044, 0.158), 0, -0.020, -0.016);
  bakePart(bGunmetal, new THREE.BoxGeometry(0.041, 0.036, 0.062), 0, -0.030, -0.064);
  // Flared magwell lip bevel
  bakePart(bAnodized, new THREE.BoxGeometry(0.045, 0.008, 0.066), 0, -0.046, -0.064);

  // Ejection port recessed cavity (right side +X)
  bakePart(bCavity, new THREE.BoxGeometry(0.006, 0.018, 0.056), 0.0205, 0.021, -0.024);
  // Dust cover flipped open underneath ejection port
  bakePart(bAnodized, new THREE.BoxGeometry(0.004, 0.014, 0.054), 0.0235, 0.005, -0.024, 0, 0, -0.22);
  // Angled triangular brass deflector behind ejection port
  bakePart(bGunmetal, new THREE.BoxGeometry(0.015, 0.018, 0.016), 0.024, 0.021, 0.012, 0, 0.42, 0);
  // Forward assist cylindrical plunger
  bakePart(bSteel, new THREE.CylinderGeometry(0.0055, 0.0065, 0.026, 8), 0.023, 0.018, 0.038, Math.PI * 0.5, 0.25, 0);
  // Receiver takedown pins & fire selector switch (left side)
  bakePart(bSteel, new THREE.CylinderGeometry(0.0045, 0.0045, 0.045, 8), 0, -0.004, 0.052, 0, 0, Math.PI * 0.5);
  bakePart(bSteel, new THREE.CylinderGeometry(0.0045, 0.0045, 0.045, 8), 0, -0.004, -0.082, 0, 0, Math.PI * 0.5);
  bakePart(bAnodized, new THREE.BoxGeometry(0.006, 0.007, 0.020), -0.021, -0.016, 0.028, 0.35, 0, 0);
  bakePart(bAccent, new THREE.BoxGeometry(0.003, 0.004, 0.008), -0.020, -0.012, 0.022);
  // Bolt release paddle (left side)
  bakePart(bSteel, new THREE.BoxGeometry(0.006, 0.022, 0.010), -0.022, -0.008, -0.046);

  // Trigger guard loop & curved metallic trigger
  bakePart(bAnodized, new THREE.BoxGeometry(0.016, 0.005, 0.054), 0, -0.068, -0.008, 0.08, 0, 0);
  bakePart(bAnodized, new THREE.BoxGeometry(0.016, 0.024, 0.006), 0, -0.056, -0.034, -0.25, 0, 0);
  bakePart(bSteel, new THREE.BoxGeometry(0.005, 0.024, 0.006), 0, -0.052, -0.006, 0.28, 0, 0);

  // Ergonomic angled matte polymer pistol grip with textured ribs & beavertail
  bakePart(bPolymer, new THREE.BoxGeometry(0.032, 0.098, 0.044), 0, -0.082, 0.044, -0.34, 0, 0);
  bakePart(bPolymer, new THREE.BoxGeometry(0.034, 0.014, 0.048), 0, -0.128, 0.059, -0.34, 0, 0);
  // Grip front finger grooves
  for (let i = 0; i < 4; i++) {
    bakePart(
      bAnodized,
      new THREE.BoxGeometry(0.033, 0.005, 0.007),
      0,
      -0.060 - i * 0.018,
      0.018 + i * 0.0065,
      -0.34,
      0,
      0
    );
  }

  // ------------------------------------------------------------------
  // 2) ADJUSTABLE TACTICAL BUTTSTOCK (SOPMOD CRANE STOCK)
  // ------------------------------------------------------------------
  // Buffer tube & castle nut
  bakePart(bGunmetal, new THREE.CylinderGeometry(0.016, 0.016, 0.165, 12), 0, 0.016, 0.152, Math.PI * 0.5, 0, 0);
  bakePart(bAnodized, new THREE.CylinderGeometry(0.020, 0.020, 0.018, 10), 0, 0.016, 0.082, Math.PI * 0.5, 0, 0);
  // Sloped cheek weld stock body
  bakePart(bPolymer, new THREE.BoxGeometry(0.044, 0.048, 0.135), 0, 0.010, 0.185);
  bakePart(bPolymer, new THREE.BoxGeometry(0.036, 0.072, 0.068), 0, -0.028, 0.215);
  // Angled strut connecting lower stock toe to buffer tube
  bakePart(bPolymer, new THREE.BoxGeometry(0.022, 0.016, 0.105), 0, -0.038, 0.160, 0.42, 0, 0);
  // Rubberized buttpad & sling QD mount
  bakePart(bCavity, new THREE.BoxGeometry(0.039, 0.106, 0.014), 0, -0.016, 0.254);
  bakePart(bSteel, new THREE.CylinderGeometry(0.007, 0.007, 0.048, 8), 0, 0.014, 0.222, 0, 0, Math.PI * 0.5);

  // ------------------------------------------------------------------
  // 3) FREE-FLOAT M-LOK / PICATINNY QUAD HANDGUARD
  // ------------------------------------------------------------------
  // Barrel nut collar
  bakePart(bAnodized, new THREE.CylinderGeometry(0.024, 0.024, 0.024, 12), 0, 0.017, -0.108, Math.PI * 0.5, 0, 0);
  // Octagonal free-float shroud body (4 chamfered rails + core)
  bakePart(bGunmetal, new THREE.CylinderGeometry(0.025, 0.024, 0.235, 8), 0, 0.017, -0.228, Math.PI * 0.5, Math.PI * 0.125, 0);
  // Side & bottom anodized rail ledges
  bakePart(bAnodized, new THREE.BoxGeometry(0.052, 0.011, 0.225), 0, 0.017, -0.228);
  bakePart(bAnodized, new THREE.BoxGeometry(0.022, 0.052, 0.225), 0, 0.017, -0.228);
  // M-LOK dark ventilation slot cutouts along left/right/top-diagonal faces
  for (let i = 0; i < 6; i++) {
    const zSlot = -0.132 - i * 0.036;
    bakePart(bCavity, new THREE.BoxGeometry(0.054, 0.007, 0.022), 0, 0.017, zSlot);
    bakePart(bCavity, new THREE.BoxGeometry(0.043, 0.005, 0.020), 0, 0.032, zSlot);
    bakePart(bCavity, new THREE.BoxGeometry(0.043, 0.005, 0.020), 0, 0.002, zSlot);
  }

  // Continuous top Picatinny rail teeth from rear receiver to front handguard
  bakePart(bGunmetal, new THREE.BoxGeometry(0.022, 0.006, 0.395), 0, 0.046, -0.140);
  for (let i = 0; i < 22; i++) {
    const zTooth = 0.048 - i * 0.018;
    bakePart(bAnodized, new THREE.BoxGeometry(0.025, 0.0045, 0.010), 0, 0.050, zTooth);
  }
  // Low-profile folded front backup iron sight
  bakePart(bAnodized, new THREE.BoxGeometry(0.026, 0.012, 0.026), 0, 0.055, -0.326);
  bakePart(bSteel, new THREE.BoxGeometry(0.004, 0.014, 0.004), 0, 0.062, -0.332);

  // ------------------------------------------------------------------
  // 4) FLUTED STEEL BARREL & VENTED SUPPRESSOR / MUZZLE BRAKE
  // ------------------------------------------------------------------
  // Exposed heavy steel barrel & gas block
  bakePart(bSteel, new THREE.CylinderGeometry(0.0105, 0.011, 0.095, 12), 0, 0.017, -0.365, Math.PI * 0.5, 0, 0);
  bakePart(bGunmetal, new THREE.BoxGeometry(0.018, 0.024, 0.024), 0, 0.021, -0.346);
  // Gas tube glimpsed along top handguard channel
  bakePart(bSteel, new THREE.CylinderGeometry(0.003, 0.003, 0.22, 6), 0, 0.032, -0.235, Math.PI * 0.5, 0, 0);

  // Quick-detach suppressor ratchet collar
  bakePart(bAnodized, new THREE.CylinderGeometry(0.021, 0.019, 0.026, 12), 0, 0.017, -0.402, Math.PI * 0.5, 0, 0);
  // Main vented suppressor body
  bakePart(bSuppressor, new THREE.CylinderGeometry(0.019, 0.019, 0.132, 16), 0, 0.017, -0.476, Math.PI * 0.5, 0, 0);
  // Ribbed heat-dissipation rings along suppressor
  for (let i = 0; i < 4; i++) {
    bakePart(bAnodized, new THREE.CylinderGeometry(0.0202, 0.0202, 0.006, 16), 0, 0.017, -0.425 - i * 0.028, Math.PI * 0.5, 0, 0);
  }
  // Vented compensator crown & recessed bore
  bakePart(bSteel, new THREE.CylinderGeometry(0.0185, 0.0195, 0.018, 12), 0, 0.017, -0.548, Math.PI * 0.5, 0, 0);
  bakePart(bCavity, new THREE.CylinderGeometry(0.0085, 0.0085, 0.020, 10), 0, 0.017, -0.550, Math.PI * 0.5, 0, 0);

  // ------------------------------------------------------------------
  // 5) ANGLED TACTICAL FOREGRIP
  // ------------------------------------------------------------------
  bakePart(bPolymer, new THREE.BoxGeometry(0.030, 0.016, 0.092), 0, -0.014, -0.225);
  bakePart(bPolymer, new THREE.BoxGeometry(0.028, 0.034, 0.056), 0, -0.030, -0.214, -0.48, 0, 0);
  bakePart(bAnodized, new THREE.BoxGeometry(0.029, 0.024, 0.014), 0, -0.032, -0.258, 0.25, 0, 0);

  // ------------------------------------------------------------------
  // 6) TOP-MOUNTED HOLOGRAPHIC RED-DOT OPTIC (EOTECH EXPS3 STYLE)
  // Window center sits cleanly at x = 0, y = 0.080, z = -0.022
  // ------------------------------------------------------------------
  // Base mount & forward battery compartment
  bakePart(bGunmetal, new THREE.BoxGeometry(0.044, 0.014, 0.096), 0, 0.056, -0.038);
  bakePart(bPolymer, new THREE.BoxGeometry(0.038, 0.018, 0.046), 0, 0.068, -0.062);
  // Left & right CNC protective hood arches (clear center window 0.034 wide x 0.034 tall!)
  bakePart(bAnodized, new THREE.BoxGeometry(0.007, 0.042, 0.052), -0.021, 0.080, -0.022);
  bakePart(bAnodized, new THREE.BoxGeometry(0.007, 0.042, 0.052), 0.021, 0.080, -0.022);
  // Top protective hood bridge
  bakePart(bAnodized, new THREE.BoxGeometry(0.049, 0.007, 0.052), 0, 0.102, -0.022);
  // Inner optic frame bezel
  bakePart(bGunmetal, new THREE.BoxGeometry(0.004, 0.036, 0.040), -0.0165, 0.080, -0.022);
  bakePart(bGunmetal, new THREE.BoxGeometry(0.004, 0.036, 0.040), 0.0165, 0.080, -0.022);
  bakePart(bGunmetal, new THREE.BoxGeometry(0.037, 0.004, 0.040), 0, 0.097, -0.022);
  // Side brightness adjustment buttons & QD throw lever
  bakePart(bPolymer, new THREE.BoxGeometry(0.006, 0.009, 0.022), -0.024, 0.063, -0.034);
  bakePart(bSteel, new THREE.BoxGeometry(0.006, 0.008, 0.018), -0.024, 0.054, -0.012);
  bakePart(bAccent, new THREE.CylinderGeometry(0.0035, 0.0035, 0.006, 8), 0.023, 0.064, -0.056, 0, 0, Math.PI * 0.5);

  // ------------------------------------------------------------------
  // 7) SIDE-MOUNTED TACTICAL LASER / FLASHLIGHT MODULE (RIGHT RAIL)
  // ------------------------------------------------------------------
  // Offset scout flashlight mount + aluminum body + crenelated bezel
  bakePart(bAnodized, new THREE.BoxGeometry(0.016, 0.014, 0.048), 0.024, 0.016, -0.255);
  bakePart(bGunmetal, new THREE.CylinderGeometry(0.0115, 0.0115, 0.108, 12), 0.034, 0.016, -0.268, Math.PI * 0.5, 0, 0);
  bakePart(bAnodized, new THREE.CylinderGeometry(0.014, 0.012, 0.024, 12), 0.034, 0.016, -0.326, Math.PI * 0.5, 0, 0);
  // Compact PEQ laser module tucked on upper-right rail
  bakePart(bPolymer, new THREE.BoxGeometry(0.026, 0.017, 0.072), 0.018, 0.036, -0.246);
  bakePart(bAnodized, new THREE.CylinderGeometry(0.005, 0.005, 0.012, 8), 0.024, 0.036, -0.285, Math.PI * 0.5, 0, 0);
  // Top rail rubberized pressure switch pad
  bakePart(bPolymer, new THREE.BoxGeometry(0.018, 0.005, 0.056), 0, 0.054, -0.220);

  // ------------------------------------------------------------------
  // 8) MICRO-LED AMMO STATUS HOUSING (LEFT SIDE OF UPPER RECEIVER)
  // ------------------------------------------------------------------
  bakePart(bCavity, new THREE.BoxGeometry(0.006, 0.011, 0.054), -0.022, 0.025, 0.006);
  bakePart(bAnodized, new THREE.BoxGeometry(0.005, 0.014, 0.058), -0.0205, 0.025, 0.006);

  // Finalize all static merged meshes (only 7 draw calls total for the entire chassis!)
  finalizeBucket(bGunmetal, gunmetalMat, gunGroup, disposables);
  finalizeBucket(bAnodized, anodizedMat, gunGroup, disposables);
  finalizeBucket(bPolymer, polymerMat, gunGroup, disposables);
  finalizeBucket(bSteel, steelMat, gunGroup, disposables);
  finalizeBucket(bSuppressor, suppressorMat, gunGroup, disposables);
  finalizeBucket(bAccent, accentMat, gunGroup, disposables);
  finalizeBucket(bCavity, cavityMat, gunGroup, disposables);

  // ------------------------------------------------------------------
  // ANIMATED SUB-ASSEMBLIES
  // ------------------------------------------------------------------
  // A) Curved 30-round tactical magazine (animates down/out/in on reload!)
  const magGroup = new THREE.Group();
  magGroup.position.set(0, -0.042, -0.064);
  gunGroup.add(magGroup);

  const bMagPoly = [];
  const bMagAccent = [];
  // Upper straight mag section
  bakePart(bMagPoly, new THREE.BoxGeometry(0.028, 0.068, 0.054), 0, -0.026, 0.0, 0.05, 0, 0);
  // Lower gently forward-curved section
  bakePart(bMagPoly, new THREE.BoxGeometry(0.027, 0.088, 0.053), 0, -0.094, -0.012, 0.24, 0, 0);
  // Textured PMAG ribs
  for (let i = 0; i < 4; i++) {
    bakePart(bMagPoly, new THREE.BoxGeometry(0.031, 0.005, 0.046), 0, -0.066 - i * 0.017, -0.005 - i * 0.004, 0.24, 0, 0);
  }
  // Flared polymer floorplate
  bakePart(bMagPoly, new THREE.BoxGeometry(0.031, 0.012, 0.060), 0, -0.138, -0.023, 0.24, 0, 0);
  // Brass round witness window strip on left side
  bakePart(bMagAccent, new THREE.BoxGeometry(0.003, 0.048, 0.014), -0.014, -0.086, -0.010, 0.22, 0, 0);

  finalizeBucket(bMagPoly, polymerMat, magGroup, disposables);
  finalizeBucket(bMagAccent, accentMat, magGroup, disposables);

  // B) Reciprocating Bolt Carrier (visible inside ejection port)
  const boltGeo = new THREE.BoxGeometry(0.009, 0.015, 0.052);
  const boltMesh = new THREE.Mesh(boltGeo, steelMat);
  boltMesh.position.set(0.0165, 0.021, -0.024);
  boltMesh.frustumCulled = false;
  gunGroup.add(boltMesh);
  disposables.push(boltGeo);

  // C) Charging Handle (animates back during bolt-rack stage of reload)
  const chGroup = new THREE.Group();
  chGroup.position.set(0, 0.036, 0.078);
  const bCh = [];
  bakePart(bCh, new THREE.BoxGeometry(0.018, 0.009, 0.024), 0, 0, 0);
  bakePart(bCh, new THREE.BoxGeometry(0.046, 0.008, 0.010), 0, 0, 0.008);
  finalizeBucket(bCh, anodizedMat, chGroup, disposables);
  gunGroup.add(chGroup);

  // D) Holographic Optic Translucent Glass Lens & Emissive Red Reticle
  const lensGeo = new THREE.PlaneGeometry(0.033, 0.033);
  const lensMesh = new THREE.Mesh(lensGeo, opticGlassMat);
  lensMesh.position.set(0, 0.080, -0.022);
  lensMesh.frustumCulled = false;
  gunGroup.add(lensMesh);
  disposables.push(lensGeo);

  const reticleGeo = new THREE.PlaneGeometry(0.024, 0.024);
  const reticleMesh = new THREE.Mesh(reticleGeo, reticleMat);
  reticleMesh.position.set(0, 0.080, -0.025);
  reticleMesh.frustumCulled = false;
  gunGroup.add(reticleMesh);
  disposables.push(reticleGeo);

  // E) Receiver Micro-LED Ammo Status Bar (scales Z with remaining ammo!)
  const ledBarGeo = new THREE.BoxGeometry(0.0032, 0.0055, 0.046);
  // Shift geometry so it scales cleanly from rear (+Z) forward
  ledBarGeo.translate(0, 0, -0.023);
  const ledBarMesh = new THREE.Mesh(ledBarGeo, ledFillMat);
  ledBarMesh.position.set(-0.0242, 0.025, 0.029);
  ledBarMesh.frustumCulled = false;
  gunGroup.add(ledBarMesh);
  disposables.push(ledBarGeo);

  // Tiny status diode dot on optic rear
  const diodeGeo = new THREE.BoxGeometry(0.003, 0.003, 0.002);
  const opticDiode = new THREE.Mesh(diodeGeo, ledBeaconMat);
  opticDiode.position.set(-0.016, 0.056, 0.0105);
  opticDiode.frustumCulled = false;
  gunGroup.add(opticDiode);
  disposables.push(diodeGeo);

  // F) Flashlight Emissive Glass Lens + Laser Emitter Diode + Faint Red Laser Beam
  const flashGlassGeo = new THREE.CircleGeometry(0.011, 12);
  const flashGlassMesh = new THREE.Mesh(flashGlassGeo, flashlightLensMat);
  flashGlassMesh.position.set(0.034, 0.016, -0.339);
  flashGlassMesh.rotation.y = Math.PI;
  flashGlassMesh.frustumCulled = false;
  gunGroup.add(flashGlassMesh);
  disposables.push(flashGlassGeo);

  const laserDotGeo = new THREE.CircleGeometry(0.0032, 8);
  const laserEmitterMesh = new THREE.Mesh(laserDotGeo, laserDiodeMat);
  laserEmitterMesh.position.set(0.024, 0.036, -0.292);
  laserEmitterMesh.rotation.y = Math.PI;
  laserEmitterMesh.frustumCulled = false;
  gunGroup.add(laserEmitterMesh);
  disposables.push(laserDotGeo);

  // Subtle fading red laser beam segment extending forward from PEQ module
  const laserLen = 2.6;
  const laserBeamGeo = new THREE.CylinderGeometry(0.0011, 0.0018, laserLen, 6, 1, true);
  laserBeamGeo.rotateX(Math.PI * 0.5);
  laserBeamGeo.translate(0, 0, -laserLen * 0.5);
  const laserBeamMesh = new THREE.Mesh(laserBeamGeo, laserBeamMat);
  laserBeamMesh.position.set(0.024, 0.036, -0.292);
  // Converge very subtly toward center sightline downrange
  laserBeamMesh.rotation.y = 0.008;
  laserBeamMesh.rotation.x = -0.004;
  laserBeamMesh.frustumCulled = false;
  gunGroup.add(laserBeamMesh);
  disposables.push(laserBeamGeo);

  // G) Muzzle Tip & Ejection Port Reference Anchors
  const muzzleAnchor = new THREE.Object3D();
  muzzleAnchor.position.set(0, 0.017, -0.562);
  gunGroup.add(muzzleAnchor);

  const ejectAnchor = new THREE.Object3D();
  ejectAnchor.position.set(0.028, 0.022, -0.022);
  gunGroup.add(ejectAnchor);

  // H) Crossed-Plane Muzzle Flash (attached to muzzleAnchor)
  const muzzleFlashGroup = new THREE.Group();
  muzzleFlashGroup.visible = false;
  muzzleAnchor.add(muzzleFlashGroup);

  const muzzleFlashMat = new THREE.MeshBasicMaterial({
    map: texturePack?.muzzleTex || null,
    color: 0xffe6a8,
    transparent: true,
    opacity: 0.96,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
    toneMapped: false,
  });
  disposables.push(muzzleFlashMat);

  const mfFrontGeo = new THREE.PlaneGeometry(0.24, 0.24);
  const mfFront = new THREE.Mesh(mfFrontGeo, muzzleFlashMat);
  mfFront.position.set(0, 0, -0.025);
  mfFront.frustumCulled = false;
  muzzleFlashGroup.add(mfFront);

  const mfSideGeo = new THREE.PlaneGeometry(0.32, 0.15);
  const mfSideA = new THREE.Mesh(mfSideGeo, muzzleFlashMat);
  mfSideA.position.set(0, 0, -0.14);
  mfSideA.rotation.y = Math.PI * 0.5;
  mfSideA.frustumCulled = false;
  muzzleFlashGroup.add(mfSideA);

  const mfSideB = new THREE.Mesh(mfSideGeo, muzzleFlashMat);
  mfSideB.position.set(0, 0, -0.14);
  mfSideB.rotation.y = Math.PI * 0.5;
  mfSideB.rotation.x = Math.PI * 0.5;
  mfSideB.frustumCulled = false;
  muzzleFlashGroup.add(mfSideB);

  disposables.push(mfFrontGeo, mfSideGeo);

  // Momentary bright warm muzzle PointLight
  const muzzleLight = new THREE.PointLight(0xffb858, 0, 15, 1.7);
  muzzleLight.position.set(0, 0.04, -0.68);
  gunGroup.add(muzzleLight);

  return {
    gunGroup,
    magGroup,
    boltMesh,
    chGroup,
    reticleMesh,
    reticleMat,
    ledBarMesh,
    ledFillMat,
    ledBeaconMat,
    laserBeamMesh,
    muzzleAnchor,
    ejectAnchor,
    muzzleFlashGroup,
    muzzleFlashMat,
    muzzleLight,
  };
}

// ============================================================================
// MAIN EXPORT: createWeaponAndControls
// ============================================================================
export function createWeaponAndControls(scene, camera, domElement, texturePack, audio, hud) {
  const disposables = [];

  // Ensure camera is in scene so attached first-person viewmodel & lights render
  if (scene && camera && !camera.parent) {
    scene.add(camera);
  }
  camera.rotation.order = 'YXZ';

  // ---- First-Person Weapon Rig (attached to camera) ----
  const weaponPivot = new THREE.Group();
  weaponPivot.name = 'WeaponPivot';
  camera.add(weaponPivot);

  const rifle = buildTacticalRifle(texturePack, disposables);
  weaponPivot.add(rifle.gunGroup);

  // Subtle local viewmodel rim/fill light (tiny range 1.3m -> only highlights weapon bevels!)
  const viewRimLight = new THREE.PointLight(0x88bae8, 0.65, 1.35, 2.0);
  viewRimLight.position.set(-0.24, 0.34, -0.20);
  camera.add(viewRimLight);

  // Side-mounted tactical flashlight SpotLight (illuminates wet containers ahead!)
  const flashlight = new THREE.SpotLight(0xd8ecff, 4.2, 38, Math.PI * 0.21, 0.58, 1.45);
  flashlight.castShadow = false;
  flashlight.position.set(0.14, -0.09, -0.28);
  const flashlightTarget = new THREE.Object3D();
  flashlightTarget.position.set(0, -0.06, -18);
  camera.add(flashlight);
  camera.add(flashlightTarget);
  flashlight.target = flashlightTarget;

  // ---- World-Space Pooled Combat VFX Container ----
  const vfxGroup = new THREE.Group();
  vfxGroup.name = 'WeaponCombatVFX';
  if (scene) scene.add(vfxGroup);

  // 1) Glowing Tracers Pool (24 slots, 1 draw call!)
  const tracerGeo = new THREE.CylinderGeometry(0.0055, 0.015, 1.0, 5, 1, false);
  tracerGeo.rotateX(Math.PI * 0.5);
  const tracerMat = new THREE.MeshBasicMaterial({
    color: 0xffd680,
    transparent: true,
    opacity: 0.96,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    toneMapped: false,
  });
  const tracerMesh = new THREE.InstancedMesh(tracerGeo, tracerMat, MAX_TRACERS);
  tracerMesh.frustumCulled = false;
  tracerMesh.count = 0;
  tracerMesh.visible = false;
  vfxGroup.add(tracerMesh);
  disposables.push(tracerGeo, tracerMat);

  const tracers = new Array(MAX_TRACERS);
  for (let i = 0; i < MAX_TRACERS; i++) {
    tracers[i] = {
      active: false,
      sx: 0, sy: 0, sz: 0,
      dx: 0, dy: 0, dz: -1,
      totalDist: 0,
      traveled: 0,
      length: TRACER_LENGTH,
    };
  }
  let tracerCursor = 0;

  // 2) Ejected Brass Shell Casings Pool (24 slots, 1 draw call!)
  const shellGeo = new THREE.CylinderGeometry(0.0044, 0.0048, 0.022, 6);
  const shellMat = new THREE.MeshStandardMaterial({
    color: 0xdca848,
    metalness: 0.92,
    roughness: 0.24,
    envMap: texturePack?.envMap || null,
    envMapIntensity: 1.4,
  });
  const shellMesh = new THREE.InstancedMesh(shellGeo, shellMat, MAX_SHELLS);
  shellMesh.frustumCulled = false;
  shellMesh.count = 0;
  shellMesh.visible = false;
  vfxGroup.add(shellMesh);
  disposables.push(shellGeo, shellMat);

  const shells = new Array(MAX_SHELLS);
  for (let i = 0; i < MAX_SHELLS; i++) {
    shells[i] = {
      active: false,
      x: 0, y: 0, z: 0,
      vx: 0, vy: 0, vz: 0,
      rx: 0, ry: 0, rz: 0,
      vrx: 0, vry: 0, vrz: 0,
      age: 0,
      life: 1.0,
    };
  }
  let shellCursor = 0;

  // 3) Impact Sparks Pool (96 slots, 1 draw call!)
  const sparkGeo = new THREE.PlaneGeometry(0.11, 0.24);
  const sparkMat = new THREE.MeshBasicMaterial({
    map: texturePack?.sparkTex || null,
    color: 0xffffff,
    transparent: true,
    opacity: 0.95,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
    toneMapped: false,
  });
  const sparkMesh = new THREE.InstancedMesh(sparkGeo, sparkMat, MAX_SPARKS);
  sparkMesh.frustumCulled = false;
  sparkMesh.count = 0;
  sparkMesh.visible = false;
  _color.setHex(0xffffff);
  for (let i = 0; i < MAX_SPARKS; i++) {
    sparkMesh.setColorAt(i, _color);
  }
  if (sparkMesh.instanceColor) sparkMesh.instanceColor.needsUpdate = true;
  vfxGroup.add(sparkMesh);
  disposables.push(sparkGeo, sparkMat);

  const sparks = new Array(MAX_SPARKS);
  for (let i = 0; i < MAX_SPARKS; i++) {
    sparks[i] = {
      active: false,
      x: 0, y: 0, z: 0,
      vx: 0, vy: 0, vz: 0,
      age: 0,
      life: 0.3,
      scale: 1,
      r: 1, g: 0.8, b: 0.4,
    };
  }
  let sparkCursor = 0;

  // 4) Impact Smoke / Debris Puffs Pool (40 slots, 1 draw call!)
  const smokeGeo = new THREE.PlaneGeometry(1, 1);
  const smokeMat = new THREE.MeshBasicMaterial({
    map: texturePack?.smokeTex || null,
    color: 0xffffff,
    transparent: true,
    opacity: 0.40,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const smokeMesh = new THREE.InstancedMesh(smokeGeo, smokeMat, MAX_SMOKE);
  smokeMesh.frustumCulled = false;
  smokeMesh.count = 0;
  smokeMesh.visible = false;
  for (let i = 0; i < MAX_SMOKE; i++) {
    smokeMesh.setColorAt(i, _color);
  }
  if (smokeMesh.instanceColor) smokeMesh.instanceColor.needsUpdate = true;
  vfxGroup.add(smokeMesh);
  disposables.push(smokeGeo, smokeMat);

  const smokes = new Array(MAX_SMOKE);
  for (let i = 0; i < MAX_SMOKE; i++) {
    smokes[i] = {
      active: false,
      x: 0, y: 0, z: 0,
      vx: 0, vy: 0, vz: 0,
      age: 0,
      life: 0.7,
      startScale: 0.25,
      endScale: 1.2,
      roll: 0,
      vRoll: 0,
      r: 0.6, g: 0.68, b: 0.76,
    };
  }
  let smokeCursor = 0;

  // ---- Quality Budget State ----
  let qualityKey = 'high';
  let activeSparkBudget = MAX_SPARKS;
  let activeSmokeBudget = MAX_SMOKE;
  let particleScale = 1.0;

  // ---- Player & Camera State ----
  const playerPos = new THREE.Vector3(ARENA.spawnPos.x, ARENA.spawnPos.y, ARENA.spawnPos.z);
  let yaw = ARENA.spawnYaw || 0;
  let pitch = ARENA.spawnPitch || 0;
  let velX = 0;
  let velZ = 0;
  let cameraRoll = 0;

  // ---- Input State ----
  let enabled = false;
  let pointerLocked = false;
  const keys = {
    forward: false,
    backward: false,
    left: false,
    right: false,
    sprint: false,
  };
  let mouseFireHeld = false;
  let mouseAdsHeld = false;
  let touchAdsActive = false;
  let prevTouchAds = false;
  let lastReturnedAds = false;
  let lookDeltaYawAccum = 0;
  let lookDeltaPitchAccum = 0;

  // ---- Weapon Ballistics & Animation State ----
  let ammo = WEAPON_CONFIG.magSize;
  let fireCooldown = 0;
  let dryFireCooldown = 0;
  let reloading = false;
  let reloadTimer = 0;
  let reloadStageIdx = 0;
  let spread = WEAPON_CONFIG.spreadHip;

  let adsAlpha = 0;
  let sprintAlpha = 0;
  let bobPhase = 0;
  let moveBlend = 0;

  // Weapon look sway
  let swayX = 0;
  let swayY = 0;
  let swayRotY = 0;
  let swayRotX = 0;

  // Recoil springs
  let recoilZ = 0;
  let recoilRotX = 0;
  let recoilRoll = 0;
  let boltSlide = 0;
  let camRecoilPitch = 0;
  let camRecoilYaw = 0;

  // Muzzle flash timer
  let muzzleFlashTimer = 0;
  let muzzleFlashDuration = 0.048;

  // Telemetry & per-frame flags
  let shotsFired = 0;
  let shotsHit = 0;
  let headshots = 0;
  let kills = 0;
  let triggeredExternally = false;
  let frameHit = false;
  let frameKilled = false;
  let frameHeadshot = false;
  let framePoints = 0;

  // Cached latest references for programmatic triggerFireOnce()
  let lastEnemiesSystem = null;
  let lastWorldHitMeshes = null;

  // Pre-allocated return object for update()
  const _updateResult = {
    fired: false,
    moving: false,
    sprinting: false,
    ads: false,
    spread: WEAPON_CONFIG.spreadHip,
    ammo: WEAPON_CONFIG.magSize,
    magSize: WEAPON_CONFIG.magSize,
    reloading: false,
    reloadProgress: 0,
    shotsFired: 0,
    shotsHit: 0,
    headshots: 0,
    kills: 0,
    hitThisFrame: false,
    killedThisFrame: false,
    headshotThisFrame: false,
    pointsEarned: 0,
  };

  // ==========================================================================
  // VFX SPAWNERS (ZERO ALLOCATIONS)
  // ==========================================================================
  function spawnTracer(startVec, endVec, initialAdvance = 0) {
    const t = tracers[tracerCursor];
    tracerCursor = (tracerCursor + 1) % MAX_TRACERS;

    const dx = endVec.x - startVec.x;
    const dy = endVec.y - startVec.y;
    const dz = endVec.z - startVec.z;
    const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (dist < 0.25) return;

    const inv = 1 / dist;
    t.active = true;
    t.sx = startVec.x;
    t.sy = startVec.y;
    t.sz = startVec.z;
    t.dx = dx * inv;
    t.dy = dy * inv;
    t.dz = dz * inv;
    t.totalDist = dist;
    t.traveled = Math.min(dist * 0.45, initialAdvance);
    t.length = Math.min(TRACER_LENGTH, Math.max(0.8, dist * 0.45));
  }

  function spawnShellCasing() {
    const s = shells[shellCursor];
    shellCursor = (shellCursor + 1) % MAX_SHELLS;

    rifle.ejectAnchor.getWorldPosition(_ejectWorld);
    camera.matrixWorld.extractBasis(_ejectRight, _ejectUp, _ejectFwd);
    // camera looks along -Z, so forward is -_ejectFwd

    const rightSpd = 1.7 + Math.random() * 1.05;
    const upSpd = 1.15 + Math.random() * 0.65;
    const backSpd = 0.25 + Math.random() * 0.45;

    s.active = true;
    s.x = _ejectWorld.x;
    s.y = _ejectWorld.y;
    s.z = _ejectWorld.z;
    s.vx = _ejectRight.x * rightSpd + _ejectUp.x * upSpd + _ejectFwd.x * backSpd + velX * 0.35;
    s.vy = _ejectRight.y * rightSpd + _ejectUp.y * upSpd + _ejectFwd.y * backSpd;
    s.vz = _ejectRight.z * rightSpd + _ejectUp.z * upSpd + _ejectFwd.z * backSpd + velZ * 0.35;
    s.rx = Math.random() * 6.28;
    s.ry = Math.random() * 6.28;
    s.rz = Math.random() * 6.28;
    s.vrx = (Math.random() - 0.5) * 28;
    s.vry = (Math.random() - 0.5) * 24;
    s.vrz = 12 + Math.random() * 18;
    s.age = 0;
    s.life = 0.95 + Math.random() * 0.35;
  }

  function spawnImpactSparks(point, normal, surface) {
    const baseCount = surface === 'flesh' ? 12 : (surface === 'metal' ? 14 : 9);
    const count = Math.max(3, Math.round(baseCount * particleScale));

    for (let i = 0; i < count; i++) {
      const p = sparks[sparkCursor];
      sparkCursor = (sparkCursor + 1) % activeSparkBudget;

      // Directional bounce cone around hit normal
      const rx = (Math.random() - 0.5) * 1.5;
      const ry = (Math.random() - 0.35) * 1.4;
      const rz = (Math.random() - 0.5) * 1.5;
      const speed = (surface === 'metal' ? 4.8 : 3.4) + Math.random() * 5.2;

      p.active = true;
      p.x = point.x + normal.x * 0.03;
      p.y = point.y + normal.y * 0.03;
      p.z = point.z + normal.z * 0.03;
      p.vx = (normal.x * 0.9 + rx) * speed;
      p.vy = (normal.y * 0.9 + ry + 0.35) * speed;
      p.vz = (normal.z * 0.9 + rz) * speed;
      p.age = 0;
      p.life = 0.16 + Math.random() * 0.24;
      p.scale = (surface === 'flesh' ? 0.85 : 0.65) + Math.random() * 0.75;

      if (surface === 'flesh') {
        const c = i & 1 ? COL_SPARK_FLESH_A : COL_SPARK_FLESH_B;
        p.r = c.r; p.g = c.g; p.b = c.b;
      } else if (surface === 'wet') {
        p.r = COL_SPARK_WET.r; p.g = COL_SPARK_WET.g; p.b = COL_SPARK_WET.b;
      } else if (surface === 'concrete') {
        p.r = COL_SPARK_CONCRETE.r; p.g = COL_SPARK_CONCRETE.g; p.b = COL_SPARK_CONCRETE.b;
      } else {
        const c = i % 3 === 0 ? COL_SPARK_METAL_A : COL_SPARK_METAL_B;
        p.r = c.r; p.g = c.g; p.b = c.b;
      }
    }
  }

  function spawnSmokePuff(point, normal, surface, countOverride = 0) {
    const baseCount = countOverride || (surface === 'concrete' ? 3 : 2);
    const count = Math.max(1, Math.round(baseCount * particleScale));
    const col = surface === 'flesh'
      ? COL_SMOKE_FLESH
      : (surface === 'concrete'
        ? COL_SMOKE_CONCRETE
        : (surface === 'wet' ? COL_SMOKE_WET : COL_SMOKE_METAL));

    for (let i = 0; i < count; i++) {
      const m = smokes[smokeCursor];
      smokeCursor = (smokeCursor + 1) % activeSmokeBudget;

      m.active = true;
      m.x = point.x + normal.x * 0.06 + (Math.random() - 0.5) * 0.08;
      m.y = point.y + normal.y * 0.06 + (Math.random() - 0.5) * 0.08;
      m.z = point.z + normal.z * 0.06 + (Math.random() - 0.5) * 0.08;
      m.vx = normal.x * (0.4 + Math.random() * 0.6) + (Math.random() - 0.5) * 0.5;
      m.vy = normal.y * 0.4 + 0.45 + Math.random() * 0.55;
      m.vz = normal.z * (0.4 + Math.random() * 0.6) + (Math.random() - 0.5) * 0.5;
      m.age = 0;
      m.life = 0.48 + Math.random() * 0.42;
      m.startScale = 0.22 + Math.random() * 0.14;
      m.endScale = 0.95 + Math.random() * 0.55;
      m.roll = Math.random() * 6.28;
      m.vRoll = (Math.random() - 0.5) * 2.2;
      m.r = col.r;
      m.g = col.g;
      m.b = col.b;
    }
  }

  function clearAllVFX() {
    for (let i = 0; i < MAX_TRACERS; i++) tracers[i].active = false;
    for (let i = 0; i < MAX_SHELLS; i++) shells[i].active = false;
    for (let i = 0; i < MAX_SPARKS; i++) sparks[i].active = false;
    for (let i = 0; i < MAX_SMOKE; i++) smokes[i].active = false;

    tracerMesh.count = 0;
    tracerMesh.visible = false;
    shellMesh.count = 0;
    shellMesh.visible = false;
    sparkMesh.count = 0;
    sparkMesh.visible = false;
    smokeMesh.count = 0;
    smokeMesh.visible = false;

    muzzleFlashTimer = 0;
    rifle.muzzleFlashGroup.visible = false;
    rifle.muzzleLight.intensity = 0;
  }

  // ==========================================================================
  // VFX UPDATE LOOPS (ZERO ALLOCATIONS)
  // ==========================================================================
  function updateTracers(dt) {
    let activeCount = 0;
    for (let i = 0; i < MAX_TRACERS; i++) {
      const t = tracers[i];
      if (!t.active) continue;

      t.traveled += TRACER_SPEED * dt;
      if (t.traveled - t.length >= t.totalDist) {
        t.active = false;
        continue;
      }

      const head = Math.min(t.totalDist, t.traveled);
      const tail = Math.max(0, t.traveled - t.length);
      const segLen = head - tail;
      if (segLen < 0.05) continue;

      const mid = (head + tail) * 0.5;
      _v1.set(t.sx + t.dx * mid, t.sy + t.dy * mid, t.sz + t.dz * mid);
      _v2.set(t.dx, t.dy, t.dz);
      _q1.setFromUnitVectors(_zAxis, _v2);
      _scaleVec.set(1, 1, segLen);
      _mat4.compose(_v1, _q1, _scaleVec);
      tracerMesh.setMatrixAt(activeCount, _mat4);
      activeCount++;
    }

    tracerMesh.count = activeCount;
    tracerMesh.visible = activeCount > 0;
    if (activeCount > 0) {
      tracerMesh.instanceMatrix.needsUpdate = true;
    }
  }

  function updateShells(dt) {
    let activeCount = 0;
    for (let i = 0; i < MAX_SHELLS; i++) {
      const s = shells[i];
      if (!s.active) continue;

      s.age += dt;
      if (s.age >= s.life) {
        s.active = false;
        continue;
      }

      s.vy -= 9.8 * dt;
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.z += s.vz * dt;

      // Ground bounce on wet pier
      if (s.y < 0.012) {
        s.y = 0.012;
        s.vy = -s.vy * 0.38;
        s.vx *= 0.65;
        s.vz *= 0.65;
        s.vrx *= 0.5;
        s.vry *= 0.5;
        s.vrz *= 0.5;
      }

      s.rx += s.vrx * dt;
      s.ry += s.vry * dt;
      s.rz += s.vrz * dt;

      const fade = s.age > s.life * 0.78 ? Math.max(0, 1 - (s.age - s.life * 0.78) / (s.life * 0.22)) : 1;
      _v1.set(s.x, s.y, s.z);
      _euler.set(s.rx, s.ry, s.rz, 'XYZ');
      _q1.setFromEuler(_euler);
      _scaleVec.set(fade, fade, fade);
      _mat4.compose(_v1, _q1, _scaleVec);
      shellMesh.setMatrixAt(activeCount, _mat4);
      activeCount++;
    }

    shellMesh.count = activeCount;
    shellMesh.visible = activeCount > 0;
    if (activeCount > 0) {
      shellMesh.instanceMatrix.needsUpdate = true;
    }
  }

  function updateSparks(dt) {
    let activeCount = 0;
    const camQuat = camera.quaternion;

    for (let i = 0; i < MAX_SPARKS; i++) {
      const p = sparks[i];
      if (!p.active) continue;

      p.age += dt;
      if (p.age >= p.life) {
        p.active = false;
        continue;
      }

      p.vy -= 11.5 * dt;
      p.vx *= Math.max(0, 1 - 2.6 * dt);
      p.vz *= Math.max(0, 1 - 2.6 * dt);
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;

      if (p.y < 0.02) {
        p.y = 0.02;
        p.vy = Math.abs(p.vy) * 0.42;
      }

      const lifeFrac = 1 - p.age / p.life;
      const sx = p.scale * (0.35 + lifeFrac * 0.65);
      const sy = p.scale * (0.55 + lifeFrac * 1.15);

      _v1.set(p.x, p.y, p.z);
      _scaleVec.set(sx, sy, 1);
      _mat4.compose(_v1, camQuat, _scaleVec);
      sparkMesh.setMatrixAt(activeCount, _mat4);

      _color.setRGB(p.r * lifeFrac * 1.35, p.g * lifeFrac * 1.35, p.b * lifeFrac * 1.35);
      sparkMesh.setColorAt(activeCount, _color);
      activeCount++;
    }

    sparkMesh.count = activeCount;
    sparkMesh.visible = activeCount > 0;
    if (activeCount > 0) {
      sparkMesh.instanceMatrix.needsUpdate = true;
      if (sparkMesh.instanceColor) sparkMesh.instanceColor.needsUpdate = true;
    }
  }

  function updateSmokes(dt) {
    let activeCount = 0;
    const camQuat = camera.quaternion;

    for (let i = 0; i < MAX_SMOKE; i++) {
      const m = smokes[i];
      if (!m.active) continue;

      m.age += dt;
      if (m.age >= m.life) {
        m.active = false;
        continue;
      }

      const t = m.age / m.life;
      const drag = Math.max(0, 1 - 2.2 * dt);
      m.vx *= drag;
      m.vz *= drag;
      m.x += m.vx * dt;
      m.y += m.vy * dt;
      m.z += m.vz * dt;
      m.roll += m.vRoll * dt;

      const s = m.startScale + (m.endScale - m.startScale) * t;
      const fade = (1 - t) * (1 - t);

      _v1.set(m.x, m.y, m.z);
      _q2.setFromAxisAngle(_zAxis, m.roll);
      _q1.copy(camQuat).multiply(_q2);
      _scaleVec.set(s * (0.4 + fade * 0.6), s * (0.4 + fade * 0.6), 1);
      _mat4.compose(_v1, _q1, _scaleVec);
      smokeMesh.setMatrixAt(activeCount, _mat4);

      _color.setRGB(m.r * fade, m.g * fade, m.b * fade);
      smokeMesh.setColorAt(activeCount, _color);
      activeCount++;
    }

    smokeMesh.count = activeCount;
    smokeMesh.visible = activeCount > 0;
    if (activeCount > 0) {
      smokeMesh.instanceMatrix.needsUpdate = true;
      if (smokeMesh.instanceColor) smokeMesh.instanceColor.needsUpdate = true;
    }
  }

  // ==========================================================================
  // RELOAD & FIRING LOGIC
  // ==========================================================================
  function startReload() {
    if (reloading || ammo >= WEAPON_CONFIG.magSize) return;
    reloading = true;
    reloadTimer = 0;
    reloadStageIdx = 0;
    touchAdsActive = false;
    audio?.playReload?.('start');
  }

  function resolveSurfaceFromObject(obj) {
    let cur = obj;
    while (cur) {
      if (cur.userData && typeof cur.userData.surface === 'string') {
        return cur.userData.surface;
      }
      cur = cur.parent;
    }
    return 'metal';
  }

  function performShot(enemiesSystem, worldHitMeshes, isProgrammatic = false) {
    if (ammo <= 0) {
      if (isProgrammatic) {
        ammo = WEAPON_CONFIG.magSize;
      } else {
        if (dryFireCooldown <= 0) {
          audio?.playDryFire?.();
          dryFireCooldown = 0.24;
        }
        startReload();
        return false;
      }
    }

    ammo = Math.max(0, ammo - 1);
    shotsFired++;
    fireCooldown = 1 / WEAPON_CONFIG.fireRateRps;

    // Ensure world matrices are fresh for exact ray & muzzle coordinates
    camera.updateMatrixWorld(true);

    // Compute camera basis vectors
    camera.getWorldPosition(_rayOrigin);
    camera.matrixWorld.extractBasis(_camRight, _camUp, _camForward);
    // Camera looks along -Z -> invert _camForward
    _camForward.negate();

    // Apply circular angular spread cone
    const effSpread = isProgrammatic ? WEAPON_CONFIG.spreadAds * 0.5 : spread;
    const angle = Math.random() * Math.PI * 2;
    const radius = Math.sqrt(Math.random()) * effSpread;
    const offX = Math.cos(angle) * radius;
    const offY = Math.sin(angle) * radius;

    _rayDir
      .copy(_camForward)
      .addScaledVector(_camRight, offX)
      .addScaledVector(_camUp, offY)
      .normalize();

    // Assemble combined enemy + world raycast list (zero-alloc reuse)
    _raycastTargets.length = 0;
    const enemyMeshes = enemiesSystem?.getHitMeshes?.();
    if (enemyMeshes && enemyMeshes.length > 0) {
      for (let i = 0; i < enemyMeshes.length; i++) {
        const m = enemyMeshes[i];
        if (m) _raycastTargets.push(m);
      }
    }
    if (worldHitMeshes && worldHitMeshes.length > 0) {
      for (let i = 0; i < worldHitMeshes.length; i++) {
        const m = worldHitMeshes[i];
        if (m) _raycastTargets.push(m);
      }
    }

    // Raycast closest hit overall (enemies behind containers stay occluded!)
    _raycaster.set(_rayOrigin, _rayDir);
    _raycaster.near = 0.05;
    _raycaster.far = WEAPON_CONFIG.maxRange;
    _intersections.length = 0;

    if (_raycastTargets.length > 0) {
      _raycaster.intersectObjects(_raycastTargets, false, _intersections);
    }

    let hitAny = false;
    if (_intersections.length > 0) {
      const hit = _intersections[0];
      hitAny = true;
      _hitPoint.copy(hit.point);

      if (hit.face && hit.object) {
        _mat3.getNormalMatrix(hit.object.matrixWorld);
        _hitNormal.copy(hit.face.normal).applyMatrix3(_mat3).normalize();
      } else {
        _hitNormal.copy(_rayDir).negate();
      }

      const ud = hit.object?.userData;
      if (ud && ud.enemyId !== undefined && ud.enemyId !== null && enemiesSystem?.applyDamage) {
        const hitZone = ud.hitZone === 'head' ? 'head' : 'body';
        const isHead = hitZone === 'head';
        const damage = isHead ? WEAPON_CONFIG.damageHead : WEAPON_CONFIG.damageBody;
        const res = enemiesSystem.applyDamage(ud.enemyId, hitZone, damage, _hitPoint, _hitNormal);

        if (res && res.hit !== false) {
          shotsHit++;
          frameHit = true;
          const headshot = Boolean(res.headshot ?? isHead);
          const killed = Boolean(res.killed);
          if (headshot) {
            headshots++;
            frameHeadshot = true;
          }
          if (killed) {
            kills++;
            frameKilled = true;
          }
          if (typeof res.points === 'number' && res.points > 0) {
            framePoints += res.points;
          }

          audio?.playHitmarker?.(headshot);
          audio?.playImpact?.('flesh');
          hud?.showHitmarker?.({ headshot, kill: killed });

          spawnImpactSparks(_hitPoint, _hitNormal, 'flesh');
          spawnSmokePuff(_hitPoint, _hitNormal, 'flesh', 1);

          if (killed) {
            const label = res.enemyName ? `${res.enemyName} ELIMINATED` : 'HOSTILE ELIMINATED';
            hud?.pushKillFeed?.(label, headshot);
          }
        }
      } else {
        const surface = resolveSurfaceFromObject(hit.object);
        audio?.playImpact?.(surface);
        spawnImpactSparks(_hitPoint, _hitNormal, surface);
        spawnSmokePuff(_hitPoint, _hitNormal, surface, surface === 'concrete' ? 3 : 2);
      }
    }

    if (!hitAny) {
      _hitPoint.copy(_rayOrigin).addScaledVector(_rayDir, WEAPON_CONFIG.maxRange * 0.85);
    }

    // Muzzle Flash + Light
    muzzleFlashDuration = isProgrammatic ? 0.075 : 0.046;
    muzzleFlashTimer = muzzleFlashDuration;
    rifle.muzzleFlashGroup.visible = true;
    rifle.muzzleFlashGroup.rotation.z = Math.random() * Math.PI * 2;
    const flashScale = 0.88 + Math.random() * 0.36;
    rifle.muzzleFlashGroup.scale.set(flashScale, flashScale, flashScale);
    rifle.muzzleLight.intensity = 7.8;

    // Spawn Tracer & Brass Shell Casing & subtle muzzle smoke wisp
    rifle.muzzleAnchor.getWorldPosition(_muzzleWorld);
    spawnTracer(_muzzleWorld, _hitPoint, isProgrammatic ? 2.4 : 0.35);
    spawnShellCasing();

    // Slight muzzle gunsmoke puff in world space
    spawnSmokePuff(_muzzleWorld, _camForward, 'metal', 1);

    // Audio
    audio?.playShot?.();

    // Punchy Recoil & Spread Bloom
    const adsScale = 1 - adsAlpha * 0.40;
    recoilZ = Math.min(0.11, recoilZ + WEAPON_CONFIG.recoilKickZ * adsScale);
    recoilRotX = Math.min(0.18, recoilRotX + 0.088 * adsScale);
    recoilRoll += (Math.random() - 0.5) * 0.055 * adsScale;
    boltSlide = 0.052;

    const pitchKick = WEAPON_CONFIG.recoilPitch * (1 - adsAlpha * 0.38);
    const yawKick = (Math.random() - 0.5) * 2 * WEAPON_CONFIG.recoilYaw * (1 - adsAlpha * 0.42);
    pitch = Math.max(PITCH_MIN, Math.min(PITCH_MAX, pitch + pitchKick));
    yaw += yawKick;
    camRecoilPitch = Math.min(0.14, camRecoilPitch + pitchKick * 0.7);
    camRecoilYaw += yawKick * 0.5;

    spread = Math.min(WEAPON_CONFIG.maxSpread, spread + WEAPON_CONFIG.spreadPerShot);

    // Auto-reload cleanly when mag hits 0 (not during programmatic QA shot)
    if (ammo === 0 && !isProgrammatic) {
      startReload();
    }

    return true;
  }

  // ==========================================================================
  // RECEIVER MICRO-LED AMMO STATUS BAR UPDATE
  // ==========================================================================
  function updateReceiverLED(elapsed) {
    const ratio = ammo / Math.max(1, WEAPON_CONFIG.magSize);
    const barScale = reloading ? Math.max(0.06, reloadTimer / WEAPON_CONFIG.reloadTime) : Math.max(0.001, ratio);
    rifle.ledBarMesh.scale.z = barScale;
    rifle.ledBarMesh.visible = reloading || ammo > 0;

    if (reloading || ammo === 0) {
      const pulse = 1.4 + Math.sin(elapsed * 16) * 1.1;
      rifle.ledFillMat.emissive.copy(COL_CRIMSON);
      rifle.ledFillMat.emissiveIntensity = pulse;
      rifle.ledBeaconMat.color.copy(COL_CRIMSON);
    } else if (ratio <= 0.34) {
      const pulse = 2.0 + Math.sin(elapsed * 9) * 0.6;
      rifle.ledFillMat.emissive.copy(COL_AMBER);
      rifle.ledFillMat.emissiveIntensity = pulse;
      rifle.ledBeaconMat.color.copy(COL_AMBER);
    } else {
      rifle.ledFillMat.emissive.copy(COL_CYAN);
      rifle.ledFillMat.emissiveIntensity = 2.5;
      rifle.ledBeaconMat.color.copy(COL_CYAN);
    }
  }

  // ==========================================================================
  // POINTER LOCK & INPUT EVENT LISTENERS
  // ==========================================================================
  function clearHeldInputs() {
    keys.forward = false;
    keys.backward = false;
    keys.left = false;
    keys.right = false;
    keys.sprint = false;
    mouseFireHeld = false;
    mouseAdsHeld = false;
    lookDeltaYawAccum = 0;
    lookDeltaPitchAccum = 0;
  }

  function isPointerLocked() {
    return Boolean(pointerLocked && domElement && document.pointerLockElement === domElement);
  }

  function lockPointer() {
    if (!domElement || typeof domElement.requestPointerLock !== 'function') return;
    if (document.pointerLockElement === domElement) return;
    try {
      const res = domElement.requestPointerLock();
      if (res && typeof res.catch === 'function') {
        res.catch(() => {});
      }
    } catch {
      // Gracefully ignore in headless or unsupported environments
    }
  }

  function unlockPointer() {
    if (typeof document.exitPointerLock !== 'function') return;
    if (!document.pointerLockElement) return;
    try {
      document.exitPointerLock();
    } catch {
      // Ignore
    }
  }

  function onPointerLockChange() {
    pointerLocked = Boolean(domElement && document.pointerLockElement === domElement);
    if (!pointerLocked) {
      mouseFireHeld = false;
      mouseAdsHeld = false;
    }
  }

  function onMouseMove(e) {
    if (!enabled || !isPointerLocked()) return;
    // Clamp sudden browser pointer-lock jump spikes
    const mx = Math.max(-140, Math.min(140, e.movementX || 0));
    const my = Math.max(-140, Math.min(140, e.movementY || 0));
    const sens = MOUSE_SENSITIVITY * (1 - adsAlpha * 0.42);
    const dYaw = -mx * sens;
    const dPitch = -my * sens;
    yaw += dYaw;
    pitch = Math.max(PITCH_MIN, Math.min(PITCH_MAX, pitch + dPitch));
    lookDeltaYawAccum += dYaw;
    lookDeltaPitchAccum += dPitch;
  }

  function onMouseDown(e) {
    if (!enabled) return;
    if (hud?.isTouchDevice?.()) return;
    audio?.unlock?.();

    if (!isPointerLocked()) {
      if (e.button === 0) {
        lockPointer();
      }
      return;
    }

    if (e.button === 0) {
      mouseFireHeld = true;
    } else if (e.button === 2) {
      mouseAdsHeld = true;
    }
  }

  function onMouseUp(e) {
    if (e.button === 0) mouseFireHeld = false;
    if (e.button === 2) mouseAdsHeld = false;
  }

  function onContextMenu(e) {
    if (enabled || isPointerLocked()) {
      e.preventDefault();
    }
  }

  function onKeyDown(e) {
    if (!enabled) return;
    switch (e.code) {
      case 'KeyW':
      case 'ArrowUp':
        keys.forward = true;
        break;
      case 'KeyS':
      case 'ArrowDown':
        keys.backward = true;
        break;
      case 'KeyA':
      case 'ArrowLeft':
        keys.left = true;
        break;
      case 'KeyD':
      case 'ArrowRight':
        keys.right = true;
        break;
      case 'ShiftLeft':
      case 'ShiftRight':
        keys.sprint = true;
        break;
      case 'KeyR':
        startReload();
        break;
      default:
        break;
    }
  }

  function onKeyUp(e) {
    switch (e.code) {
      case 'KeyW':
      case 'ArrowUp':
        keys.forward = false;
        break;
      case 'KeyS':
      case 'ArrowDown':
        keys.backward = false;
        break;
      case 'KeyA':
      case 'ArrowLeft':
        keys.left = false;
        break;
      case 'KeyD':
      case 'ArrowRight':
        keys.right = false;
        break;
      case 'ShiftLeft':
      case 'ShiftRight':
        keys.sprint = false;
        break;
      default:
        break;
    }
  }

  function onWindowBlur() {
    clearHeldInputs();
  }

  // Optional direct binding to HUD touch reload button (idempotent if main.js also wires onReload)
  const btnTouchReloadEl = typeof document !== 'undefined' ? document.getElementById('btn-touch-reload') : null;
  function onTouchReloadTrigger() {
    if (!enabled) return;
    startReload();
  }

  document.addEventListener('pointerlockchange', onPointerLockChange);
  document.addEventListener('mousemove', onMouseMove);
  window.addEventListener('mouseup', onMouseUp);
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', onWindowBlur);
  if (domElement) {
    domElement.addEventListener('mousedown', onMouseDown);
    domElement.addEventListener('contextmenu', onContextMenu);
  }
  if (btnTouchReloadEl) {
    btnTouchReloadEl.addEventListener('touchstart', onTouchReloadTrigger, { passive: true });
    btnTouchReloadEl.addEventListener('pointerdown', onTouchReloadTrigger);
  }

  // ==========================================================================
  // CAMERA SYNC HELPER
  // ==========================================================================
  function syncCameraTransform(headBobY = 0) {
    camera.position.set(playerPos.x, playerPos.y + headBobY, playerPos.z);
    camera.rotation.set(pitch, yaw, cameraRoll, 'YXZ');
  }

  // ==========================================================================
  // PUBLIC API METHODS
  // ==========================================================================
  function setPose(x, z, newYaw, newPitch) {
    playerPos.set(
      Number.isFinite(x) ? x : ARENA.spawnPos.x,
      ARENA.playerEyeHeight,
      Number.isFinite(z) ? z : ARENA.spawnPos.z
    );
    yaw = Number.isFinite(newYaw) ? newYaw : 0;
    pitch = Number.isFinite(newPitch) ? Math.max(PITCH_MIN, Math.min(PITCH_MAX, newPitch)) : 0;
    velX = 0;
    velZ = 0;
    cameraRoll = 0;
    camRecoilPitch = 0;
    camRecoilYaw = 0;
    syncCameraTransform(0);
    camera.updateMatrixWorld(true);
  }

  function reset() {
    setPose(ARENA.spawnPos.x, ARENA.spawnPos.z, ARENA.spawnYaw, ARENA.spawnPitch);
    ammo = WEAPON_CONFIG.magSize;
    fireCooldown = 0;
    dryFireCooldown = 0;
    reloading = false;
    reloadTimer = 0;
    reloadStageIdx = 0;
    spread = WEAPON_CONFIG.spreadHip;

    adsAlpha = 0;
    sprintAlpha = 0;
    bobPhase = 0;
    moveBlend = 0;
    swayX = 0;
    swayY = 0;
    swayRotY = 0;
    swayRotX = 0;
    recoilZ = 0;
    recoilRotX = 0;
    recoilRoll = 0;
    boltSlide = 0;

    shotsFired = 0;
    shotsHit = 0;
    headshots = 0;
    kills = 0;
    triggeredExternally = false;
    touchAdsActive = false;
    prevTouchAds = false;
    lastReturnedAds = false;
    clearHeldInputs();
    clearAllVFX();

    // Reset FOV cleanly
    if (Math.abs(camera.fov - WEAPON_CONFIG.hipFov) > 0.01) {
      camera.fov = WEAPON_CONFIG.hipFov;
      camera.updateProjectionMatrix();
    }

    // Reset viewmodel pose immediately
    rifle.magGroup.position.set(0, -0.042, -0.064);
    rifle.magGroup.rotation.set(0, 0, 0);
    rifle.magGroup.visible = true;
    rifle.boltMesh.position.z = -0.024;
    rifle.chGroup.position.z = 0.078;
    rifle.gunGroup.position.set(0.215, -0.205, -0.33);
    rifle.gunGroup.rotation.set(0.015, 0.035, -0.02);
    updateReceiverLED(0);
  }

  function setEnabled(nextEnabled) {
    enabled = Boolean(nextEnabled);
    if (!enabled) {
      clearHeldInputs();
      unlockPointer();
    }
  }

  function setAds(active) {
    touchAdsActive = Boolean(active);
  }

  function setQuality(nextQualityKey) {
    const preset = QUALITY_PRESETS[nextQualityKey] || QUALITY_PRESETS.high;
    qualityKey = preset.key;
    const ratio = preset.maxParticles / QUALITY_PRESETS.high.maxParticles;
    particleScale = Math.max(0.38, Math.min(1.0, ratio));
    activeSparkBudget = Math.max(36, Math.min(MAX_SPARKS, Math.round(MAX_SPARKS * particleScale)));
    activeSmokeBudget = Math.max(16, Math.min(MAX_SMOKE, Math.round(MAX_SMOKE * particleScale)));
    sparkCursor = sparkCursor % activeSparkBudget;
    smokeCursor = smokeCursor % activeSmokeBudget;

    // Keep tactical flashlight active across tiers, tuned cleanly for low tier
    flashlight.intensity = qualityKey === 'low' ? 3.0 : (qualityKey === 'medium' ? 3.8 : 4.4);
  }

  function triggerFireOnce() {
    // Works even when pointer is NOT locked (for headless automated QA screenshots!)
    if (reloading) {
      reloading = false;
      reloadTimer = 0;
      rifle.magGroup.visible = true;
      rifle.magGroup.position.set(0, -0.042, -0.064);
      rifle.magGroup.rotation.set(0, 0, 0);
    }
    const fired = performShot(lastEnemiesSystem, lastWorldHitMeshes, true);
    if (fired) {
      triggeredExternally = true;
      // Immediately push tracer/shell/spark matrices so even a single-frame capture shows them!
      updateTracers(0.001);
      updateShells(0.001);
      updateSparks(0.001);
      updateSmokes(0.001);
      updateReceiverLED(0);
    }
    return fired;
  }

  function getPlayerPos(outVec3) {
    const out = outVec3 || _fallbackPosOut;
    out.copy(playerPos);
    return out;
  }

  function getLookDir(outVec3) {
    const out = outVec3 || _fallbackDirOut;
    _euler.set(pitch, yaw, 0, 'YXZ');
    out.set(0, 0, -1).applyEuler(_euler).normalize();
    return out;
  }

  function getYaw() {
    return yaw;
  }

  // ==========================================================================
  // HOT UPDATE LOOP (ZERO PER-FRAME ALLOCATIONS)
  // ==========================================================================
  function update(dt, elapsed, enemiesSystem, worldHitMeshes) {
    const safeDt = Math.min(Math.max(dt || 0, 0), 0.05);
    const time = elapsed || 0;
    lastEnemiesSystem = enemiesSystem || lastEnemiesSystem;
    lastWorldHitMeshes = worldHitMeshes || lastWorldHitMeshes;

    let firedThisFrame = triggeredExternally;
    triggeredExternally = false;
    frameHit = false;
    frameKilled = false;
    frameHeadshot = false;
    framePoints = 0;

    // 1) Read Touch Controls (zero-alloc)
    const touch = hud?.getTouchInput?.() || null;
    if (hud?.consumeTouchLook) {
      hud.consumeTouchLook(_touchLookScratch);
    } else {
      _touchLookScratch.x = 0;
      _touchLookScratch.y = 0;
    }

    if (touch) {
      if (touch.ads !== prevTouchAds) {
        // Ignore echoes written back by hud.updateCrosshair(); only adopt genuine user touch toggles
        if (touch.ads !== lastReturnedAds) {
          touchAdsActive = Boolean(touch.ads);
        }
        prevTouchAds = touch.ads;
      }
    }

    if (enabled && (_touchLookScratch.x !== 0 || _touchLookScratch.y !== 0)) {
      const tSens = TOUCH_SENSITIVITY * (1 - adsAlpha * 0.40);
      const dYaw = -_touchLookScratch.x * tSens;
      const dPitch = -_touchLookScratch.y * tSens;
      yaw += dYaw;
      pitch = Math.max(PITCH_MIN, Math.min(PITCH_MAX, pitch + dPitch));
      lookDeltaYawAccum += dYaw;
      lookDeltaPitchAccum += dPitch;
    }

    // 2) Gather Movement & Combat Inputs
    let inputForward = 0;
    let inputRight = 0;
    let wantsFire = false;
    let wantsSprint = false;
    let wantsAds = false;

    if (enabled) {
      if (keys.forward) inputForward += 1;
      if (keys.backward) inputForward -= 1;
      if (keys.right) inputRight += 1;
      if (keys.left) inputRight -= 1;

      if (touch) {
        inputForward += touch.moveY || 0;
        inputRight += touch.moveX || 0;
      }

      const magSq = inputForward * inputForward + inputRight * inputRight;
      if (magSq > 1) {
        const invMag = 1 / Math.sqrt(magSq);
        inputForward *= invMag;
        inputRight *= invMag;
      }

      wantsFire = (mouseFireHeld && isPointerLocked()) || Boolean(touch && touch.firing);
      wantsAds = (mouseAdsHeld && isPointerLocked()) || touchAdsActive;
      wantsSprint = keys.sprint && inputForward > 0.35 && !wantsAds && !wantsFire && !reloading;
    }

    const moving = (inputForward * inputForward + inputRight * inputRight) > 0.01;
    const sprinting = moving && wantsSprint;
    const adsActive = wantsAds && !reloading && !sprinting;
    lastReturnedAds = adsActive;

    // 3) Smooth Horizontal Movement & Sliding Container Collision
    const moveSpeed = adsActive
      ? WEAPON_CONFIG.adsSpeed
      : (sprinting ? WEAPON_CONFIG.sprintSpeed : WEAPON_CONFIG.moveSpeed);

    const sinY = Math.sin(yaw);
    const cosY = Math.cos(yaw);
    // Forward = (-sinY, -cosY), Right = (cosY, -sinY)
    const targetVx = (-sinY * inputForward + cosY * inputRight) * moveSpeed;
    const targetVz = (-cosY * inputForward - sinY * inputRight) * moveSpeed;

    const accel = 1 - Math.exp(-14 * safeDt);
    velX += (targetVx - velX) * accel;
    velZ += (targetVz - velZ) * accel;

    playerPos.x += velX * safeDt;
    playerPos.z += velZ * safeDt;
    playerPos.y = ARENA.playerEyeHeight;

    // Two-pass circle-vs-AABB resolution for silky corner sliding
    resolveCircleAABBs(playerPos, ARENA.playerRadius, ARENA_COLLIDERS);
    resolveCircleAABBs(playerPos, ARENA.playerRadius, ARENA_COLLIDERS);

    // 4) Smooth Camera Recoil Recovery & Strafe Roll
    const recoilRecov = 1 - Math.exp(-9.5 * safeDt);
    const pitchPull = camRecoilPitch * recoilRecov;
    const yawPull = camRecoilYaw * recoilRecov;
    camRecoilPitch -= pitchPull;
    camRecoilYaw -= yawPull;
    // Gently pull half of camera recoil back for tactile, controllable full-auto feel
    pitch = Math.max(PITCH_MIN, Math.min(PITCH_MAX, pitch - pitchPull * 0.42));
    yaw -= yawPull * 0.35;

    const targetRoll = -inputRight * 0.022 * (1 - adsAlpha * 0.72);
    cameraRoll += (targetRoll - cameraRoll) * (1 - Math.exp(-10 * safeDt));

    // 5) Walk / Sprint Head-Bob & Weapon Bob
    const horizSpeed = Math.sqrt(velX * velX + velZ * velZ);
    const speedRatio = Math.min(1.45, horizSpeed / WEAPON_CONFIG.moveSpeed);
    moveBlend += (speedRatio - moveBlend) * (1 - Math.exp(-10 * safeDt));
    if (moveBlend > 0.02) {
      bobPhase += safeDt * (sprinting ? 11.8 : 8.4) * Math.min(1.3, moveBlend);
    }
    const headBobY = Math.sin(bobPhase * 2) * 0.032 * Math.min(1.2, moveBlend) * (1 - adsAlpha * 0.8);

    // Sync Camera Transform & FOV
    syncCameraTransform(headBobY);

    const adsLerp = 1 - Math.exp(-14 * safeDt);
    adsAlpha += ((adsActive ? 1 : 0) - adsAlpha) * adsLerp;
    sprintAlpha += ((sprinting ? 1 : 0) - sprintAlpha) * (1 - Math.exp(-10 * safeDt));

    const targetFov = WEAPON_CONFIG.hipFov + (WEAPON_CONFIG.adsFov - WEAPON_CONFIG.hipFov) * adsAlpha;
    if (Math.abs(camera.fov - targetFov) > 0.005) {
      camera.fov = targetFov;
      camera.updateProjectionMatrix();
    }

    // 6) Reload 4-Stage State Machine
    let reloadProgress = 0;
    let reloadPosX = 0;
    let reloadPosY = 0;
    let reloadPosZ = 0;
    let reloadRotX = 0;
    let reloadRotY = 0;
    let reloadRotZ = 0;
    let chPullBack = 0;

    if (reloading) {
      reloadTimer += safeDt;
      reloadProgress = Math.min(1, reloadTimer / WEAPON_CONFIG.reloadTime);

      // Audio cues at exact animation milestones
      if (reloadStageIdx < 1 && reloadProgress >= 0.16) {
        reloadStageIdx = 1;
        audio?.playReload?.('mag_out');
      } else if (reloadStageIdx < 2 && reloadProgress >= 0.66) {
        reloadStageIdx = 2;
        audio?.playReload?.('mag_in');
      } else if (reloadStageIdx < 3 && reloadProgress >= 0.80) {
        reloadStageIdx = 3;
        audio?.playReload?.('bolt');
      }

      // Smooth gun cant during reload
      const cantEnv = reloadProgress < 0.14
        ? reloadProgress / 0.14
        : (reloadProgress > 0.90 ? (1 - reloadProgress) / 0.10 : 1);
      reloadPosX = -0.045 * cantEnv;
      reloadPosY = -0.025 * cantEnv;
      reloadPosZ = 0.028 * cantEnv;
      reloadRotX = 0.14 * cantEnv;
      reloadRotY = 0.20 * cantEnv;
      reloadRotZ = 0.42 * cantEnv;

      // Magazine drop -> out -> re-insert animation
      if (reloadProgress < 0.16) {
        rifle.magGroup.visible = true;
        rifle.magGroup.position.set(0, -0.042, -0.064);
        rifle.magGroup.rotation.set(0, 0, 0);
      } else if (reloadProgress < 0.42) {
        const u = (reloadProgress - 0.16) / 0.26;
        const ease = u * u;
        rifle.magGroup.visible = true;
        rifle.magGroup.position.set(0, -0.042 - ease * 0.28, -0.064 - ease * 0.04);
        rifle.magGroup.rotation.set(ease * 0.35, 0, ease * 0.18);
      } else if (reloadProgress < 0.50) {
        rifle.magGroup.visible = false;
      } else if (reloadProgress < 0.70) {
        const u = (reloadProgress - 0.50) / 0.20;
        const ease = 1 - (1 - u) * (1 - u);
        rifle.magGroup.visible = true;
        rifle.magGroup.position.set(0, -0.042 - (1 - ease) * 0.26, -0.064 - (1 - ease) * 0.03);
        rifle.magGroup.rotation.set((1 - ease) * 0.25, 0, 0);
      } else {
        rifle.magGroup.visible = true;
        rifle.magGroup.position.set(0, -0.042, -0.064);
        rifle.magGroup.rotation.set(0, 0, 0);
      }

      // Mag-in upward seating bump
      if (reloadProgress >= 0.67 && reloadProgress < 0.76) {
        const bump = Math.sin(((reloadProgress - 0.67) / 0.09) * Math.PI);
        reloadPosY += bump * 0.020;
        reloadRotX += bump * 0.05;
      }

      // Stage 4: Bolt rack pull & snap forward
      if (reloadProgress >= 0.79 && reloadProgress < 0.94) {
        const u = (reloadProgress - 0.79) / 0.15;
        chPullBack = u < 0.55 ? (u / 0.55) * 0.068 : ((1 - u) / 0.45) * 0.068;
        reloadPosZ += chPullBack * 0.32;
        reloadRotZ -= chPullBack * 1.1;
      }

      if (reloadTimer >= WEAPON_CONFIG.reloadTime) {
        reloading = false;
        reloadTimer = 0;
        reloadProgress = 0;
        ammo = WEAPON_CONFIG.magSize;
        rifle.magGroup.visible = true;
        rifle.magGroup.position.set(0, -0.042, -0.064);
        rifle.magGroup.rotation.set(0, 0, 0);
      }
    }

    // 7) Spread Decay & Fire Trigger
    const baseSpread = WEAPON_CONFIG.spreadHip
      + (WEAPON_CONFIG.spreadAds - WEAPON_CONFIG.spreadHip) * adsAlpha
      + WEAPON_CONFIG.spreadMoveBonus * Math.min(1, moveBlend) * (1 - adsAlpha * 0.55);

    if (spread > baseSpread) {
      spread = Math.max(baseSpread, spread - 0.145 * safeDt);
    } else {
      spread += (baseSpread - spread) * (1 - Math.exp(-14 * safeDt));
    }

    if (fireCooldown > 0) fireCooldown = Math.max(0, fireCooldown - safeDt);
    if (dryFireCooldown > 0) dryFireCooldown = Math.max(0, dryFireCooldown - safeDt);

    if (wantsFire && !reloading && fireCooldown <= 0) {
      if (performShot(enemiesSystem, worldHitMeshes, false)) {
        firedThisFrame = true;
      }
    }

    // 8) Weapon Procedural Sway, Recoil Recovery & Pose Composition
    const swayAtten = 1 - adsAlpha * 0.74;
    const targetSwayX = Math.max(-0.032, Math.min(0.032, lookDeltaYawAccum * 0.24)) * swayAtten;
    const targetSwayY = Math.max(-0.024, Math.min(0.024, lookDeltaPitchAccum * 0.22)) * swayAtten;
    const targetSwayRotY = Math.max(-0.09, Math.min(0.09, lookDeltaYawAccum * 0.85)) * swayAtten;
    const targetSwayRotX = Math.max(-0.07, Math.min(0.07, lookDeltaPitchAccum * 0.75)) * swayAtten;
    lookDeltaYawAccum = 0;
    lookDeltaPitchAccum = 0;

    const swayLerp = 1 - Math.exp(-11 * safeDt);
    swayX += (targetSwayX - swayX) * swayLerp;
    swayY += (targetSwayY - swayY) * swayLerp;
    swayRotY += (targetSwayRotY - swayRotY) * swayLerp;
    swayRotX += (targetSwayRotX - swayRotX) * swayLerp;

    // Rapid recoil spring recovery
    const recSpring = Math.exp(-18 * safeDt);
    recoilZ *= recSpring;
    recoilRotX *= Math.exp(-15 * safeDt);
    recoilRoll *= Math.exp(-14 * safeDt);
    boltSlide *= Math.exp(-32 * safeDt);

    // Base hip vs ADS pose (optic window is at y = 0.080 in gunGroup local space!)
    const hipX = 0.215;
    const hipY = -0.205;
    const hipZ = -0.335;
    const adsX = 0.0;
    const adsY = -0.080;
    const adsZ = -0.225;

    let gx = hipX + (adsX - hipX) * adsAlpha;
    let gy = hipY + (adsY - hipY) * adsAlpha;
    let gz = hipZ + (adsZ - hipZ) * adsAlpha;

    let rx = 0.015 * (1 - adsAlpha);
    let ry = 0.035 * (1 - adsAlpha);
    let rz = -0.020 * (1 - adsAlpha);

    // Idle breathing + walk/sprint figure-8 weapon bob
    const breathAmp = 0.0022 * (1 - adsAlpha * 0.65);
    const bobAtten = 1 - adsAlpha * 0.84;
    const bobX = Math.cos(bobPhase) * 0.014 * Math.min(1.3, moveBlend) * bobAtten;
    const bobY = -Math.abs(Math.sin(bobPhase)) * 0.016 * Math.min(1.3, moveBlend) * bobAtten
      + Math.sin(time * 2.1) * breathAmp;

    // Sprint low-ready tactical cant
    gx += (-0.042) * sprintAlpha + bobX + swayX + reloadPosX;
    gy += (-0.048) * sprintAlpha + bobY + swayY + reloadPosY;
    gz += (0.018) * sprintAlpha + recoilZ + reloadPosZ;

    rx += (-0.17) * sprintAlpha + recoilRotX + swayRotX + reloadRotX;
    ry += (0.34) * sprintAlpha + swayRotY + reloadRotY;
    rz += (0.14) * sprintAlpha + recoilRoll - inputRight * 0.035 * (1 - adsAlpha * 0.7) + reloadRotZ;

    rifle.gunGroup.position.set(gx, gy, gz);
    rifle.gunGroup.rotation.set(rx, ry, rz);

    // Animate reciprocating bolt carrier & charging handle
    rifle.boltMesh.position.z = -0.024 + Math.max(boltSlide, chPullBack * 0.82);
    rifle.chGroup.position.z = 0.078 + chPullBack;

    // Subtle laser beam attenuation during ADS so sight picture stays crystal clear
    rifle.laserBeamMesh.visible = adsAlpha < 0.75;

    // Update receiver micro-LED ammo bar
    updateReceiverLED(time);

    // 9) Muzzle Flash Decay
    if (muzzleFlashTimer > 0) {
      muzzleFlashTimer = Math.max(0, muzzleFlashTimer - safeDt);
      const frac = muzzleFlashTimer / Math.max(0.001, muzzleFlashDuration);
      if (muzzleFlashTimer <= 0) {
        rifle.muzzleFlashGroup.visible = false;
        rifle.muzzleLight.intensity = 0;
      } else {
        rifle.muzzleFlashMat.opacity = 0.25 + frac * 0.75;
        rifle.muzzleLight.intensity = 7.8 * frac * frac;
      }
    }

    // 10) Update All Pooled Combat VFX
    updateTracers(safeDt);
    updateShells(safeDt);
    updateSparks(safeDt);
    updateSmokes(safeDt);

    // Populate pre-allocated return object
    _updateResult.fired = firedThisFrame;
    _updateResult.moving = moving;
    _updateResult.sprinting = sprinting;
    _updateResult.ads = adsActive;
    _updateResult.spread = spread;
    _updateResult.ammo = ammo;
    _updateResult.magSize = WEAPON_CONFIG.magSize;
    _updateResult.reloading = reloading;
    _updateResult.reloadProgress = reloading ? reloadProgress : 0;
    _updateResult.shotsFired = shotsFired;
    _updateResult.shotsHit = shotsHit;
    _updateResult.headshots = headshots;
    _updateResult.kills = kills;
    _updateResult.hitThisFrame = frameHit;
    _updateResult.killedThisFrame = frameKilled;
    _updateResult.headshotThisFrame = frameHeadshot;
    _updateResult.pointsEarned = framePoints;

    return _updateResult;
  }

  function dispose() {
    setEnabled(false);
    document.removeEventListener('pointerlockchange', onPointerLockChange);
    document.removeEventListener('mousemove', onMouseMove);
    window.removeEventListener('mouseup', onMouseUp);
    window.removeEventListener('keydown', onKeyDown);
    window.removeEventListener('keyup', onKeyUp);
    window.removeEventListener('blur', onWindowBlur);
    if (domElement) {
      domElement.removeEventListener('mousedown', onMouseDown);
      domElement.removeEventListener('contextmenu', onContextMenu);
    }
    if (btnTouchReloadEl) {
      btnTouchReloadEl.removeEventListener('touchstart', onTouchReloadTrigger);
      btnTouchReloadEl.removeEventListener('pointerdown', onTouchReloadTrigger);
    }

    if (weaponPivot.parent) weaponPivot.parent.remove(weaponPivot);
    if (viewRimLight.parent) viewRimLight.parent.remove(viewRimLight);
    if (flashlight.parent) flashlight.parent.remove(flashlight);
    if (flashlightTarget.parent) flashlightTarget.parent.remove(flashlightTarget);
    if (vfxGroup.parent) vfxGroup.parent.remove(vfxGroup);

    tracerMesh.dispose();
    shellMesh.dispose();
    sparkMesh.dispose();
    smokeMesh.dispose();

    for (let i = 0; i < disposables.length; i++) {
      const d = disposables[i];
      if (d && typeof d.dispose === 'function') {
        d.dispose();
      }
    }
    disposables.length = 0;
  }

  // Initialize default clean state
  setQuality('high');
  reset();

  return {
    reset,
    setEnabled,
    lockPointer,
    unlockPointer,
    isPointerLocked,
    update,
    triggerFireOnce,
    getPlayerPos,
    getLookDir,
    getYaw,
    setPose,
    setQuality,
    dispose,
    // Helpful extras for HUD callback wiring
    reload: startReload,
    startReload,
    setAds,
  };
}
