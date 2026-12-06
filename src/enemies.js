import * as THREE from 'three';
import {
  ARENA,
  ARENA_COLLIDERS,
  ENEMY_SPAWNS,
  resolveCircleAABBs,
  hasLineOfSight,
} from './config.js';

// Pool sizing: 18 total pre-allocated articulated enemy slots across 3 archetypes
const POOL_PLAN = [
  'STRIKER', 'STRIKER', 'STRIKER', 'STRIKER', 'STRIKER', 'STRIKER', 'STRIKER', 'STRIKER',
  'BREACHER', 'BREACHER', 'BREACHER', 'BREACHER', 'BREACHER', 'BREACHER',
  'JUGGERNAUT', 'JUGGERNAUT', 'JUGGERNAUT', 'JUGGERNAUT',
];

const TRACER_POOL_SIZE = 24;
const ENEMY_RADIUS = 0.52;

const ARCHETYPES = {
  STRIKER: {
    key: 'STRIKER',
    name: 'STRIKER',
    maxHp: 90,
    scale: 1.0,
    speed: 3.95,
    strafeSpeed: 1.95,
    engageMin: 10.5,
    engageMax: 33.0,
    preferredDist: 16.5,
    telegraphTime: 0.36,
    burstMin: 2,
    burstMax: 3,
    shotInterval: 0.165,
    cooldownMin: 1.45,
    cooldownMax: 2.25,
    damage: 8,
    baseAccuracy: 0.44,
    points: 100,
    headshotBonus: 50,
    staggerScale: 1.0,
    visorColor: 0xff1e2d,
    visorIntensity: 3.2,
    tracerColor: 0xff5a2a,
    flankBias: 0.45,
    eyeHeight: 1.62,
    muzzleLocal: [0.16, 1.32, 0.86],
  },
  BREACHER: {
    key: 'BREACHER',
    name: 'BREACHER',
    maxHp: 72,
    scale: 0.96,
    speed: 5.45,
    strafeSpeed: 2.65,
    engageMin: 4.5,
    engageMax: 21.0,
    preferredDist: 7.5,
    telegraphTime: 0.26,
    burstMin: 2,
    burstMax: 2,
    shotInterval: 0.13,
    cooldownMin: 1.05,
    cooldownMax: 1.65,
    damage: 7,
    baseAccuracy: 0.48,
    points: 125,
    headshotBonus: 50,
    staggerScale: 1.15,
    visorColor: 0xff941a,
    visorIntensity: 3.5,
    tracerColor: 0xffaa33,
    flankBias: 0.78,
    eyeHeight: 1.54,
    muzzleLocal: [0.14, 1.24, 0.74],
  },
  JUGGERNAUT: {
    key: 'JUGGERNAUT',
    name: 'JUGGERNAUT',
    maxHp: 230,
    scale: 1.18,
    speed: 2.55,
    strafeSpeed: 1.15,
    engageMin: 11.0,
    engageMax: 38.0,
    preferredDist: 19.0,
    telegraphTime: 0.52,
    burstMin: 4,
    burstMax: 5,
    shotInterval: 0.125,
    cooldownMin: 2.15,
    cooldownMax: 2.85,
    damage: 11,
    baseAccuracy: 0.42,
    points: 250,
    headshotBonus: 100,
    staggerScale: 0.42,
    visorColor: 0xff2b38,
    visorIntensity: 3.8,
    tracerColor: 0xff3b2f,
    flankBias: 0.22,
    eyeHeight: 1.92,
    muzzleLocal: [0.21, 1.48, 1.04],
  },
};

const WAVE_SUBTITLES = [
  'DOCK PERIMETER BREACHED',
  'HEAVY UNIT DEPLOYED',
  'COORDINATED FLANK ASSAULT',
  'MARITIME INTERDICTION SQUAD',
  'NIGHT RAID ESCALATION',
  'BLACKWATER PROTOCOL ACTIVE',
  'HARBOR LOCKDOWN — HOLD THE PIER',
];

// ============================================================================
// Pure BufferGeometry Merger (zero external dependency, vertex-color enabled)
// ============================================================================
function mergeColoredParts(parts) {
  const _mat4 = new THREE.Matrix4();
  const _quat = new THREE.Quaternion();
  const _euler = new THREE.Euler();
  const _pos = new THREE.Vector3();
  const _scl = new THREE.Vector3();
  const _col = new THREE.Color();
  const _nMat = new THREE.Matrix3();
  const _v = new THREE.Vector3();

  const prepared = [];
  let totalVerts = 0;

  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    const src = p.geo.index ? p.geo.toNonIndexed() : p.geo.clone();
    if (!src.attributes.normal) src.computeVertexNormals();

    _pos.set(p.x || 0, p.y || 0, p.z || 0);
    _euler.set(p.rx || 0, p.ry || 0, p.rz || 0, 'XYZ');
    _quat.setFromEuler(_euler);
    _scl.set(p.sx ?? 1, p.sy ?? 1, p.sz ?? 1);
    _mat4.compose(_pos, _quat, _scl);
    _nMat.getNormalMatrix(_mat4);

    const posAttr = src.attributes.position;
    const normAttr = src.attributes.normal;
    const uvAttr = src.attributes.uv;
    const count = posAttr.count;
    const positions = new Float32Array(count * 3);
    const normals = new Float32Array(count * 3);
    const colors = new Float32Array(count * 3);
    const uvs = new Float32Array(count * 2);

    _col.setHex(p.color !== undefined ? p.color : 0xffffff);

    for (let k = 0; k < count; k++) {
      _v.fromBufferAttribute(posAttr, k).applyMatrix4(_mat4);
      positions[k * 3] = _v.x;
      positions[k * 3 + 1] = _v.y;
      positions[k * 3 + 2] = _v.z;

      _v.fromBufferAttribute(normAttr, k).applyMatrix3(_nMat).normalize();
      normals[k * 3] = _v.x;
      normals[k * 3 + 1] = _v.y;
      normals[k * 3 + 2] = _v.z;

      colors[k * 3] = _col.r;
      colors[k * 3 + 1] = _col.g;
      colors[k * 3 + 2] = _col.b;

      if (uvAttr) {
        uvs[k * 2] = uvAttr.getX(k);
        uvs[k * 2 + 1] = uvAttr.getY(k);
      }
    }

    prepared.push({ positions, normals, colors, uvs, count });
    totalVerts += count;

    src.dispose();
    if (p.disposeGeo !== false) {
      p.geo.dispose();
    }
  }

  const outPos = new Float32Array(totalVerts * 3);
  const outNorm = new Float32Array(totalVerts * 3);
  const outCol = new Float32Array(totalVerts * 3);
  const outUv = new Float32Array(totalVerts * 2);

  let offset = 0;
  let uvOffset = 0;
  for (let i = 0; i < prepared.length; i++) {
    const item = prepared[i];
    outPos.set(item.positions, offset);
    outNorm.set(item.normals, offset);
    outCol.set(item.colors, offset);
    outUv.set(item.uvs, uvOffset);
    offset += item.count * 3;
    uvOffset += item.count * 2;
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(outPos, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(outNorm, 3));
  merged.setAttribute('color', new THREE.BufferAttribute(outCol, 3));
  merged.setAttribute('uv', new THREE.BufferAttribute(outUv, 2));
  merged.computeBoundingSphere();
  merged.computeBoundingBox();
  return merged;
}

// ============================================================================
// Procedural Articulated Archetype Geometry Library (shared across pool!)
// ============================================================================
function buildArchetypeGeometries(typeKey) {
  const isBreacher = typeKey === 'BREACHER';
  const isHeavy = typeKey === 'JUGGERNAUT';

  // Palette tones (vertex-colored onto shared PBR armor material)
  const bdu = isHeavy ? 0x1e252f : (isBreacher ? 0x1a2029 : 0x202833);
  const plate = isHeavy ? 0x2e3744 : (isBreacher ? 0x2a2923 : 0x181f28);
  const plateLight = isHeavy ? 0x445163 : (isBreacher ? 0x3f3c33 : 0x2c3645);
  const pouch = isHeavy ? 0x22272f : (isBreacher ? 0x353227 : 0x262d36);
  const accent = isHeavy ? 0xb5892a : (isBreacher ? 0x8f4e1c : 0x4c5a6b);
  const helmetCol = isHeavy ? 0x2a333f : (isBreacher ? 0x1c222b : 0x222a35);
  const maskCol = 0x11151a;
  const metalCol = 0x3c4552;
  const bootCol = 0x14171c;
  const weaponDark = 0x1c2128;
  const weaponSteel = 0x39434f;
  const weaponAccent = isHeavy ? 0x4f4732 : 0x2a313a;

  // --- 1. TORSO (origin at hips y=0.92; spans waist y=0 to shoulders y=0.60) ---
  const torsoParts = [];
  const torsoW = isHeavy ? 0.50 : (isBreacher ? 0.37 : 0.42);
  const torsoD = isHeavy ? 0.31 : (isBreacher ? 0.23 : 0.26);

  // Pelvis / tactical belt block
  torsoParts.push(
    { geo: new THREE.BoxGeometry(torsoW * 0.92, 0.14, torsoD * 0.92), y: 0.04, color: bdu },
    { geo: new THREE.BoxGeometry(torsoW * 0.98, 0.07, torsoD * 0.99), y: 0.09, color: pouch },
    // Belt buckle & side utility pouches
    { geo: new THREE.BoxGeometry(0.08, 0.06, 0.04), y: 0.09, z: torsoD * 0.5, color: metalCol },
    { geo: new THREE.BoxGeometry(0.08, 0.11, 0.10), x: torsoW * 0.5, y: 0.06, z: 0.02, color: pouch },
    { geo: new THREE.BoxGeometry(0.08, 0.11, 0.10), x: -torsoW * 0.5, y: 0.06, z: 0.02, color: pouch },
    // Lower abdomen / core torso
    { geo: new THREE.BoxGeometry(torsoW * 0.88, 0.22, torsoD * 0.86), y: 0.21, color: bdu },
    // Upper chest block
    { geo: new THREE.BoxGeometry(torsoW * 1.04, 0.29, torsoD * 0.96), y: 0.42, color: bdu },
    // Ballistic plate carrier (front & back angled armor plates)
    { geo: new THREE.BoxGeometry(torsoW * 0.84, 0.31, 0.065), y: 0.38, z: torsoD * 0.50, rx: -0.06, color: plate },
    { geo: new THREE.BoxGeometry(torsoW * 0.68, 0.12, 0.055), y: 0.47, z: torsoD * 0.53, rx: -0.18, color: plateLight },
    { geo: new THREE.BoxGeometry(torsoW * 0.82, 0.32, 0.06), y: 0.38, z: -torsoD * 0.50, color: plate },
    // Shoulder straps
    { geo: new THREE.BoxGeometry(0.075, 0.06, torsoD * 1.06), x: torsoW * 0.33, y: 0.56, color: plateLight },
    { geo: new THREE.BoxGeometry(0.075, 0.06, torsoD * 1.06), x: -torsoW * 0.33, y: 0.56, color: plateLight },
    // Front triple ammo mag pouches
    { geo: new THREE.BoxGeometry(0.065, 0.13, 0.055), x: -0.095, y: 0.28, z: torsoD * 0.58, color: pouch },
    { geo: new THREE.BoxGeometry(0.065, 0.13, 0.055), x: 0.0, y: 0.28, z: torsoD * 0.58, color: pouch },
    { geo: new THREE.BoxGeometry(0.065, 0.13, 0.055), x: 0.095, y: 0.28, z: torsoD * 0.58, color: pouch },
    // High-contrast reflective shoulder/chest trim bar (helps readability in rain & fog!)
    { geo: new THREE.BoxGeometry(torsoW * 0.52, 0.025, 0.02), y: 0.48, z: torsoD * 0.57, color: accent }
  );

  // Archetype-specific torso armor
  if (isHeavy) {
    // Heavy ballistic blast collar / gorget + bulky trauma plates + twin power/comms pack
    torsoParts.push(
      { geo: new THREE.CylinderGeometry(0.18, 0.22, 0.13, 10), y: 0.60, color: plateLight },
      { geo: new THREE.BoxGeometry(0.38, 0.12, 0.08), y: 0.55, z: 0.16, rx: 0.22, color: plateLight },
      { geo: new THREE.BoxGeometry(0.56, 0.10, 0.32), y: 0.53, color: plate },
      // Heavy armored backpack & dual canisters
      { geo: new THREE.BoxGeometry(0.36, 0.38, 0.18), y: 0.39, z: -0.23, color: plate },
      { geo: new THREE.CylinderGeometry(0.055, 0.055, 0.34, 8), x: -0.14, y: 0.40, z: -0.26, color: metalCol },
      { geo: new THREE.CylinderGeometry(0.055, 0.055, 0.34, 8), x: 0.14, y: 0.40, z: -0.26, color: metalCol },
      // Shoulder hazard accent plates
      { geo: new THREE.BoxGeometry(0.09, 0.05, 0.28), x: 0.24, y: 0.58, color: accent },
      { geo: new THREE.BoxGeometry(0.09, 0.05, 0.28), x: -0.24, y: 0.58, color: accent },
      // Heavy abdominal armor flap
      { geo: new THREE.BoxGeometry(0.28, 0.14, 0.06), y: 0.13, z: 0.18, rx: 0.12, color: plateLight }
    );
  } else if (isBreacher) {
    // Sleek CQB hydration/breach pack + breaching charge cylinder + hood cowl around neck
    torsoParts.push(
      { geo: new THREE.CylinderGeometry(0.13, 0.16, 0.10, 8), y: 0.57, color: helmetCol },
      { geo: new THREE.BoxGeometry(0.24, 0.32, 0.12), y: 0.38, z: -0.17, color: pouch },
      { geo: new THREE.CylinderGeometry(0.032, 0.032, 0.26, 6), x: 0.12, y: 0.40, z: -0.18, rz: 0.18, color: accent },
      // Diagonal chest sling
      { geo: new THREE.BoxGeometry(0.045, 0.44, 0.025), x: 0.02, y: 0.37, z: 0.155, rz: 0.45, color: metalCol }
    );
  } else {
    // STRIKER: Tactical radio backpack + tall whip antenna + neck collar + chest radio
    torsoParts.push(
      { geo: new THREE.CylinderGeometry(0.095, 0.115, 0.09, 8), y: 0.58, color: maskCol },
      { geo: new THREE.BoxGeometry(0.28, 0.34, 0.14), y: 0.39, z: -0.19, color: pouch },
      { geo: new THREE.BoxGeometry(0.20, 0.14, 0.07), y: 0.44, z: -0.26, color: plateLight },
      // Radio antenna base + tall whip antenna
      { geo: new THREE.CylinderGeometry(0.018, 0.022, 0.08, 6), x: -0.11, y: 0.58, z: -0.21, color: metalCol },
      { geo: new THREE.CylinderGeometry(0.005, 0.009, 0.46, 5), x: -0.11, y: 0.81, z: -0.22, rx: -0.12, color: metalCol },
      // Shoulder mic / PTT radio
      { geo: new THREE.BoxGeometry(0.055, 0.085, 0.04), x: -0.14, y: 0.48, z: 0.15, color: metalCol }
    );
  }

  // Torso emissive bits (IFF shoulder strobe / pack indicator)
  const torsoEmissiveParts = [];
  if (isBreacher) {
    // Glowing amber shoulder beacon strobe on left shoulder
    torsoEmissiveParts.push(
      { geo: new THREE.BoxGeometry(0.055, 0.045, 0.065), x: 0.21, y: 0.55, z: 0.03, color: 0xffffff }
    );
  } else if (isHeavy) {
    // Twin shoulder sensor pips
    torsoEmissiveParts.push(
      { geo: new THREE.BoxGeometry(0.045, 0.032, 0.045), x: 0.24, y: 0.61, z: 0.12, color: 0xffffff },
      { geo: new THREE.BoxGeometry(0.045, 0.032, 0.045), x: -0.24, y: 0.61, z: 0.12, color: 0xffffff }
    );
  } else {
    // Striker backpack radio micro-LED + chest IFF pip
    torsoEmissiveParts.push(
      { geo: new THREE.BoxGeometry(0.032, 0.032, 0.032), x: -0.11, y: 0.56, z: -0.26, color: 0xffffff },
      { geo: new THREE.BoxGeometry(0.045, 0.022, 0.025), x: -0.14, y: 0.50, z: 0.17, color: 0xffffff }
    );
  }

  // --- 2. HEAD (origin at neck pivot y=1.54) ---
  const headParts = [];
  const visorParts = [];

  if (isHeavy) {
    // Armored ballistic dome helmet + jaw shield + heavy visor brow
    headParts.push(
      { geo: new THREE.SphereGeometry(0.155, 10, 8), y: 0.16, color: helmetCol },
      { geo: new THREE.CylinderGeometry(0.158, 0.165, 0.13, 10), y: 0.12, color: plateLight },
      // Heavy front ballistic face shield plate (with slit opening)
      { geo: new THREE.BoxGeometry(0.24, 0.12, 0.10), y: 0.07, z: 0.12, color: plate },
      { geo: new THREE.BoxGeometry(0.25, 0.075, 0.10), y: 0.21, z: 0.11, rx: 0.15, color: plateLight },
      // Side armored ear modules
      { geo: new THREE.BoxGeometry(0.06, 0.11, 0.12), x: 0.15, y: 0.13, color: metalCol },
      { geo: new THREE.BoxGeometry(0.06, 0.11, 0.12), x: -0.15, y: 0.13, color: metalCol }
    );
    // Glowing icy-red slit faceplate
    visorParts.push(
      { geo: new THREE.BoxGeometry(0.21, 0.042, 0.05), y: 0.145, z: 0.155, color: 0xffffff }
    );
  } else if (isBreacher) {
    // Sleeker hooded tactical head + respirator mask + wide glowing amber goggles
    headParts.push(
      { geo: new THREE.SphereGeometry(0.125, 10, 8), y: 0.14, color: maskCol },
      // Sculpted tactical hood draped around crown & sides
      { geo: new THREE.SphereGeometry(0.142, 10, 8, 0, Math.PI * 2, 0, Math.PI * 0.62), y: 0.155, z: -0.015, color: helmetCol },
      { geo: new THREE.BoxGeometry(0.24, 0.14, 0.18), y: 0.11, z: -0.04, color: helmetCol },
      // Respirator muzzle + twin filter canisters
      { geo: new THREE.BoxGeometry(0.10, 0.075, 0.08), y: 0.065, z: 0.115, color: metalCol },
      { geo: new THREE.CylinderGeometry(0.028, 0.028, 0.045, 7), x: 0.065, y: 0.06, z: 0.11, rz: Math.PI * 0.42, color: plateLight },
      { geo: new THREE.CylinderGeometry(0.028, 0.028, 0.045, 7), x: -0.065, y: 0.06, z: 0.11, rz: -Math.PI * 0.42, color: plateLight },
      // Goggle strap & frame housing
      { geo: new THREE.BoxGeometry(0.22, 0.072, 0.06), y: 0.145, z: 0.11, color: plate }
    );
    // Wide glowing amber-orange tactical goggles
    visorParts.push(
      { geo: new THREE.BoxGeometry(0.082, 0.048, 0.045), x: -0.048, y: 0.145, z: 0.135, ry: -0.14, color: 0xffffff },
      { geo: new THREE.BoxGeometry(0.082, 0.048, 0.045), x: 0.048, y: 0.145, z: 0.135, ry: 0.14, color: 0xffffff }
    );
  } else {
    // STRIKER: FAST-style armored helmet + side rails + balaclava + dual-lens crimson NVG visor
    headParts.push(
      { geo: new THREE.SphereGeometry(0.122, 10, 8), y: 0.135, color: maskCol },
      // Helmet dome + flared tactical brim
      { geo: new THREE.SphereGeometry(0.144, 10, 8, 0, Math.PI * 2, 0, Math.PI * 0.56), y: 0.155, color: helmetCol },
      { geo: new THREE.CylinderGeometry(0.146, 0.150, 0.055, 10), y: 0.165, z: -0.01, color: helmetCol },
      // Ear headset cups
      { geo: new THREE.CylinderGeometry(0.042, 0.042, 0.036, 8), x: 0.138, y: 0.125, rz: Math.PI * 0.5, color: plateLight },
      { geo: new THREE.CylinderGeometry(0.042, 0.042, 0.036, 8), x: -0.138, y: 0.125, rz: Math.PI * 0.5, color: plateLight },
      // Forehead NVG shroud & bridge mount
      { geo: new THREE.BoxGeometry(0.07, 0.055, 0.055), y: 0.21, z: 0.135, color: metalCol },
      { geo: new THREE.BoxGeometry(0.13, 0.03, 0.04), y: 0.175, z: 0.165, color: metalCol },
      // Dual NVG optical tubes
      { geo: new THREE.CylinderGeometry(0.028, 0.025, 0.075, 8), x: -0.046, y: 0.15, z: 0.16, rx: Math.PI * 0.5, color: plate },
      { geo: new THREE.CylinderGeometry(0.028, 0.025, 0.075, 8), x: 0.046, y: 0.15, z: 0.16, rx: Math.PI * 0.5, color: plate }
    );
    // Glowing crimson NVG dual-lens eyes + rear IFF helmet marker
    visorParts.push(
      { geo: new THREE.CylinderGeometry(0.024, 0.024, 0.022, 8), x: -0.046, y: 0.15, z: 0.198, rx: Math.PI * 0.5, color: 0xffffff },
      { geo: new THREE.CylinderGeometry(0.024, 0.024, 0.022, 8), x: 0.046, y: 0.15, z: 0.198, rx: Math.PI * 0.5, color: 0xffffff },
      { geo: new THREE.BoxGeometry(0.04, 0.02, 0.02), y: 0.19, z: -0.145, color: 0xffffff }
    );
  }

  // --- 3. ARMS (origin at shoulder joint; arm hangs toward -Y, bends forward at elbow) ---
  const buildArm = (side) => {
    // side: -1 = right arm (-X), +1 = left arm (+X)
    const pauldronW = isHeavy ? 0.17 : (isBreacher ? 0.11 : 0.13);
    const pauldronH = isHeavy ? 0.18 : 0.13;
    const armR = isHeavy ? 0.072 : (isBreacher ? 0.052 : 0.058);
    const parts = [
      // Shoulder pauldron armor
      { geo: new THREE.BoxGeometry(pauldronW, pauldronH, pauldronW * 1.15), x: side * 0.03, y: -0.02, color: plateLight },
      // Upper arm
      { geo: new THREE.CylinderGeometry(armR, armR * 0.9, 0.28, 7), y: -0.16, color: bdu },
      // Elbow pad
      { geo: new THREE.SphereGeometry(armR * 1.05, 7, 6), y: -0.30, z: -0.01, color: plate },
      // Bent forearm angling forward (+Z) to grip rifle
      { geo: new THREE.CylinderGeometry(armR * 0.85, armR * 0.72, 0.27, 7), y: -0.36, z: 0.12, rx: -1.12, color: bdu },
      // Forearm bracer / tactical cuff
      { geo: new THREE.BoxGeometry(armR * 1.65, 0.11, armR * 1.65), y: -0.38, z: 0.16, rx: -1.12, color: plate },
      // Gloved hand
      { geo: new THREE.BoxGeometry(0.072, 0.072, 0.095), y: -0.42, z: 0.26, color: bootCol },
    ];
    if (isHeavy) {
      parts.push({
        geo: new THREE.BoxGeometry(0.19, 0.05, 0.19),
        x: side * 0.04,
        y: 0.06,
        rz: -side * 0.22,
        color: accent,
      });
    }
    return mergeColoredParts(parts);
  };

  // --- 4. LEGS (articulated Thigh pivot at hips + Shin/Boot pivot at knee) ---
  const thighR = isHeavy ? 0.105 : (isBreacher ? 0.078 : 0.086);
  const shinR = isHeavy ? 0.088 : (isBreacher ? 0.064 : 0.070);

  const buildThigh = (side) => {
    const parts = [
      { geo: new THREE.CylinderGeometry(thighR, thighR * 0.86, 0.44, 8), y: -0.22, color: bdu },
      // Tactical thigh armor / drop-leg holster plate
      { geo: new THREE.BoxGeometry(0.05, 0.19, 0.12), x: side * (thighR * 0.85), y: -0.20, color: plate },
      { geo: new THREE.BoxGeometry(thighR * 1.5, 0.16, 0.05), y: -0.22, z: thighR * 0.82, color: isHeavy ? plateLight : pouch },
    ];
    return mergeColoredParts(parts);
  };

  const buildShin = () => {
    const parts = [
      // Articulated knee pad
      { geo: new THREE.BoxGeometry(shinR * 1.7, 0.11, 0.07), y: -0.01, z: shinR * 0.85, color: plateLight },
      // Lower leg / greave
      { geo: new THREE.CylinderGeometry(shinR, shinR * 0.82, 0.38, 8), y: -0.20, color: isHeavy ? plate : bdu },
      // Combat boot ankle & rugged sole
      { geo: new THREE.BoxGeometry(shinR * 1.85, 0.11, 0.16), y: -0.40, z: 0.01, color: bootCol },
      { geo: new THREE.BoxGeometry(shinR * 1.9, 0.085, 0.26), y: -0.43, z: 0.06, color: bootCol },
    ];
    if (isHeavy) {
      parts.push({ geo: new THREE.BoxGeometry(shinR * 1.85, 0.24, 0.06), y: -0.20, z: shinR * 0.88, color: plateLight });
    }
    return mergeColoredParts(parts);
  };

  // --- 5. PROCEDURAL WEAPON (pointing along +Z from grip origin) ---
  const weaponParts = [];
  if (isHeavy) {
    // Heavy SAW / LMG
    weaponParts.push(
      { geo: new THREE.BoxGeometry(0.095, 0.11, 0.46), z: 0.12, color: weaponDark }, // receiver
      { geo: new THREE.BoxGeometry(0.085, 0.085, 0.34), y: 0.01, z: 0.46, color: weaponSteel }, // vented barrel shroud
      { geo: new THREE.CylinderGeometry(0.022, 0.024, 0.34, 7), y: 0.01, z: 0.68, rx: Math.PI * 0.5, color: weaponSteel }, // heavy barrel
      { geo: new THREE.CylinderGeometry(0.032, 0.028, 0.09, 7), y: 0.01, z: 0.86, rx: Math.PI * 0.5, color: weaponDark }, // muzzle brake
      { geo: new THREE.BoxGeometry(0.13, 0.14, 0.14), y: -0.10, z: 0.18, color: weaponAccent }, // box ammo mag
      { geo: new THREE.BoxGeometry(0.065, 0.095, 0.24), y: -0.02, z: -0.20, color: weaponDark }, // heavy buttstock
      { geo: new THREE.BoxGeometry(0.045, 0.06, 0.14), y: 0.085, z: 0.12, color: weaponSteel }, // optic scope
      { geo: new THREE.BoxGeometry(0.04, 0.10, 0.05), y: -0.09, z: -0.02, rx: 0.22, color: weaponDark } // pistol grip
    );
  } else if (isBreacher) {
    // Compact CQB SMG / Tactical Carbine
    weaponParts.push(
      { geo: new THREE.BoxGeometry(0.062, 0.082, 0.34), z: 0.10, color: weaponDark }, // receiver
      { geo: new THREE.BoxGeometry(0.055, 0.06, 0.20), y: 0.005, z: 0.34, color: weaponSteel }, // handguard
      { geo: new THREE.CylinderGeometry(0.018, 0.018, 0.18, 7), y: 0.005, z: 0.50, rx: Math.PI * 0.5, color: weaponDark }, // suppressor
      { geo: new THREE.BoxGeometry(0.042, 0.18, 0.05), y: -0.11, z: 0.16, rx: 0.16, color: weaponAccent }, // extended mag
      { geo: new THREE.BoxGeometry(0.042, 0.055, 0.08), y: 0.068, z: 0.12, color: weaponSteel }, // holo sight
      { geo: new THREE.BoxGeometry(0.045, 0.075, 0.18), y: -0.01, z: -0.15, color: weaponDark }, // compact stock
      { geo: new THREE.BoxGeometry(0.036, 0.09, 0.045), y: -0.075, z: -0.01, rx: 0.24, color: weaponDark } // grip
    );
  } else {
    // STRIKER: Tactical Assault Carbine w/ Suppressor & Optic
    weaponParts.push(
      { geo: new THREE.BoxGeometry(0.066, 0.088, 0.38), z: 0.10, color: weaponDark }, // receiver
      { geo: new THREE.BoxGeometry(0.058, 0.065, 0.28), y: 0.006, z: 0.40, color: weaponSteel }, // railed handguard
      { geo: new THREE.CylinderGeometry(0.015, 0.016, 0.24, 7), y: 0.008, z: 0.62, rx: Math.PI * 0.5, color: weaponSteel }, // barrel
      { geo: new THREE.CylinderGeometry(0.022, 0.022, 0.14, 7), y: 0.008, z: 0.72, rx: Math.PI * 0.5, color: weaponDark }, // suppressor
      { geo: new THREE.BoxGeometry(0.042, 0.16, 0.065), y: -0.10, z: 0.18, rx: 0.20, color: weaponAccent }, // curved mag
      { geo: new THREE.BoxGeometry(0.044, 0.055, 0.11), y: 0.07, z: 0.12, color: weaponSteel }, // ACOG / holo optic
      { geo: new THREE.BoxGeometry(0.05, 0.085, 0.22), y: -0.015, z: -0.19, color: weaponDark }, // adjustable stock
      { geo: new THREE.BoxGeometry(0.038, 0.095, 0.048), y: -0.08, z: -0.02, rx: 0.24, color: weaponDark } // grip
    );
  }

  return {
    torsoGeo: mergeColoredParts(torsoParts),
    torsoEmissiveGeo: mergeColoredParts(torsoEmissiveParts),
    headGeo: mergeColoredParts(headParts),
    visorGeo: mergeColoredParts(visorParts),
    leftArmGeo: buildArm(1),
    rightArmGeo: buildArm(-1),
    leftThighGeo: buildThigh(1),
    rightThighGeo: buildThigh(-1),
    shinGeo: buildShin(),
    weaponGeo: mergeColoredParts(weaponParts),
  };
}

// ============================================================================
// Obstacle Navigation Helpers (Zero-Allocation)
// ============================================================================
function isPointBlockedXZ(x, z, pad) {
  if (x < ARENA.minX + pad || x > ARENA.maxX - pad || z < ARENA.minZ + pad || z > ARENA.maxZ - pad) {
    return true;
  }
  for (let i = 0; i < ARENA_COLLIDERS.length; i++) {
    const b = ARENA_COLLIDERS[i];
    if (b.minY > 2.0) continue;
    if (x >= b.minX - pad && x <= b.maxX + pad && z >= b.minZ - pad && z <= b.maxZ + pad) {
      return true;
    }
  }
  return false;
}

function isSegmentClearXZ(ax, az, bx, bz, pad) {
  // Sample 3 intermediate points along a short steering probe (2-4.5m)
  const dx = bx - ax;
  const dz = bz - az;
  if (isPointBlockedXZ(ax + dx * 0.35, az + dz * 0.35, pad)) return false;
  if (isPointBlockedXZ(ax + dx * 0.68, az + dz * 0.68, pad)) return false;
  if (isPointBlockedXZ(bx, bz, pad)) return false;
  return true;
}

function normalizeAngle(a) {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

function lerpAngle(current, target, t) {
  const diff = normalizeAngle(target - current);
  return current + diff * Math.min(1, t);
}

// ============================================================================
// Main Export: createEnemySystem(scene, texturePack, audio)
// ============================================================================
export function createEnemySystem(scene, texturePack, audio) {
  const rootGroup = new THREE.Group();
  rootGroup.name = 'EnemySystemRoot';
  scene.add(rootGroup);

  const disposables = [];
  const track = (res) => {
    disposables.push(res);
    return res;
  };

  // --- Shared Materials (zero per-enemy cloning!) ---
  const envMap = texturePack && texturePack.envMap ? texturePack.envMap : null;

  const armorMat = track(new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.48,
    metalness: 0.36,
    envMap,
    envMapIntensity: 0.95,
  }));

  const weaponMat = track(new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.32,
    metalness: 0.72,
    envMap,
    envMapIntensity: 1.1,
  }));

  // Shared brief hit-flash material (swapped onto damaged enemy meshes for 90ms)
  const hitFlashMat = track(new THREE.MeshStandardMaterial({
    color: 0xffd2c2,
    emissive: 0xff5a36,
    emissiveIntensity: 1.65,
    roughness: 0.35,
    metalness: 0.2,
  }));

  // Shared dim dead-visor material so killed enemies don't glow in the rain
  const deadVisorMat = track(new THREE.MeshStandardMaterial({
    color: 0x1a1e24,
    emissive: 0x220505,
    emissiveIntensity: 0.15,
    roughness: 0.4,
    metalness: 0.6,
  }));

  const visorMats = {
    STRIKER: track(new THREE.MeshStandardMaterial({
      color: 0xff4048,
      emissive: ARCHETYPES.STRIKER.visorColor,
      emissiveIntensity: ARCHETYPES.STRIKER.visorIntensity,
      roughness: 0.15,
      metalness: 0.1,
      toneMapped: false,
    })),
    BREACHER: track(new THREE.MeshStandardMaterial({
      color: 0xffb84d,
      emissive: ARCHETYPES.BREACHER.visorColor,
      emissiveIntensity: ARCHETYPES.BREACHER.visorIntensity,
      roughness: 0.15,
      metalness: 0.1,
      toneMapped: false,
    })),
    JUGGERNAUT: track(new THREE.MeshStandardMaterial({
      color: 0xff6b72,
      emissive: ARCHETYPES.JUGGERNAUT.visorColor,
      emissiveIntensity: ARCHETYPES.JUGGERNAUT.visorIntensity,
      roughness: 0.12,
      metalness: 0.15,
      toneMapped: false,
    })),
  };

  // Invisible raycast hitbox material (renders zero pixels, raycaster still hits!)
  const hitboxMat = track(new THREE.MeshBasicMaterial({
    transparent: true,
    opacity: 0,
    depthWrite: false,
    colorWrite: false,
  }));

  // Shared enemy muzzle flash material
  const muzzleMat = track(new THREE.MeshBasicMaterial({
    map: texturePack && texturePack.muzzleTex ? texturePack.muzzleTex : null,
    color: 0xffb85c,
    transparent: true,
    opacity: 0.95,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
    toneMapped: false,
  }));

  // Low-quality fallback contact shadow blob
  const blobShadowMat = track(new THREE.MeshBasicMaterial({
    color: 0x05080d,
    transparent: true,
    opacity: 0.52,
    depthWrite: false,
  }));

  // Shared geometries for hitboxes, muzzle flash, contact shadow, and enemy tracer bolts
  const headHitGeo = track(new THREE.SphereGeometry(0.195, 8, 6));
  const bodyHitGeo = track(new THREE.BoxGeometry(0.62, 1.40, 0.44));
  const blobShadowGeo = track(new THREE.CircleGeometry(0.48, 12));
  blobShadowGeo.rotateX(-Math.PI * 0.5);

  // Crossed-plane muzzle flash geometry (1 draw call, visible from all angles)
  const muzzleGeo = track(mergeColoredParts([
    { geo: new THREE.PlaneGeometry(0.46, 0.46), color: 0xffffff },
    { geo: new THREE.PlaneGeometry(0.46, 0.46), ry: Math.PI * 0.5, color: 0xffffff },
    { geo: new THREE.PlaneGeometry(0.42, 0.42), rx: Math.PI * 0.5, color: 0xffffff },
  ]));

  // Build shared articulated geometry sets for the 3 archetypes
  const archetypeGeos = {};
  for (const key of Object.keys(ARCHETYPES)) {
    const g = buildArchetypeGeometries(key);
    archetypeGeos[key] = g;
    track(g.torsoGeo);
    track(g.torsoEmissiveGeo);
    track(g.headGeo);
    track(g.visorGeo);
    track(g.leftArmGeo);
    track(g.rightArmGeo);
    track(g.leftThighGeo);
    track(g.rightThighGeo);
    track(g.shinGeo);
    track(g.weaponGeo);
  }

  // --- Enemy Tracer Bolt Pool (visible glowing bolts slicing through rain) ---
  const tracerGeo = track(new THREE.CylinderGeometry(0.022, 0.014, 1.35, 5));
  tracerGeo.rotateX(Math.PI * 0.5); // align along +Z so lookAt aims tracer cleanly

  const tracerMats = {
    STRIKER: track(new THREE.MeshBasicMaterial({
      color: 0xff7838,
      transparent: true,
      opacity: 0.94,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    })),
    BREACHER: track(new THREE.MeshBasicMaterial({
      color: 0xffb838,
      transparent: true,
      opacity: 0.94,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    })),
    JUGGERNAUT: track(new THREE.MeshBasicMaterial({
      color: 0xff3b2f,
      transparent: true,
      opacity: 0.96,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    })),
  };

  const tracers = [];
  for (let i = 0; i < TRACER_POOL_SIZE; i++) {
    const mesh = new THREE.Mesh(tracerGeo, tracerMats.STRIKER);
    mesh.visible = false;
    mesh.frustumCulled = false;
    rootGroup.add(mesh);
    tracers.push({
      active: false,
      mesh,
      pos: new THREE.Vector3(),
      vel: new THREE.Vector3(),
      startPos: new THREE.Vector3(),
      sourcePos: new THREE.Vector3(),
      targetPos: new THREE.Vector3(),
      willHit: false,
      damage: 8,
      age: 0,
      maxAge: 0.65,
      hitChecked: false,
    });
  }

  // --- Build Pooled Articulated Enemy Slots (18 total) ---
  const pool = [];
  const hitMeshes = [];
  let shadowsEnabled = true;
  let currentQuality = 'high';

  function buildEnemySlot(slotIndex, typeKey) {
    const spec = ARCHETYPES[typeKey];
    const geos = archetypeGeos[typeKey];
    const visorMat = visorMats[typeKey];

    const root = new THREE.Group();
    root.visible = false;
    root.scale.setScalar(spec.scale);
    rootGroup.add(root);

    // Body rig container (rotates cleanly during death collapse without breaking pos)
    const bodyRig = new THREE.Group();
    root.add(bodyRig);

    // Contact shadow disc (only enabled on low quality when shadows are off)
    const blobShadow = new THREE.Mesh(blobShadowGeo, blobShadowMat);
    blobShadow.position.y = 0.025;
    blobShadow.visible = false;
    root.add(blobShadow);

    // Hips pivot at y = 0.92
    const hipsPivot = new THREE.Group();
    hipsPivot.position.set(0, 0.92, 0);
    bodyRig.add(hipsPivot);

    // Torso pivot
    const torsoPivot = new THREE.Group();
    hipsPivot.add(torsoPivot);

    const torsoMesh = new THREE.Mesh(geos.torsoGeo, armorMat);
    torsoMesh.castShadow = true;
    torsoMesh.receiveShadow = true;
    torsoPivot.add(torsoMesh);

    const torsoEmissiveMesh = new THREE.Mesh(geos.torsoEmissiveGeo, visorMat);
    torsoPivot.add(torsoEmissiveMesh);

    // Head pivot at top of torso (y = 0.62 relative to hips -> 1.54 world)
    const headPivot = new THREE.Group();
    headPivot.position.set(0, 0.62, 0.01);
    torsoPivot.add(headPivot);

    const headMesh = new THREE.Mesh(geos.headGeo, armorMat);
    headMesh.castShadow = true;
    headMesh.receiveShadow = true;
    headPivot.add(headMesh);

    const visorMesh = new THREE.Mesh(geos.visorGeo, visorMat);
    headPivot.add(visorMesh);

    // Dedicated Head Hitbox (attached to headPivot so it moves with bob/stagger/aim!)
    const headHitMesh = new THREE.Mesh(headHitGeo, hitboxMat);
    headHitMesh.position.set(0, 0.145, 0.02);
    headHitMesh.userData = { enemyId: slotIndex, hitZone: 'head' };
    headPivot.add(headHitMesh);

    // Dedicated Body Hitbox (attached to hipsPivot, spans y=0.08..1.48 cleanly below head!)
    const bodyHitMesh = new THREE.Mesh(bodyHitGeo, hitboxMat);
    bodyHitMesh.position.set(0, -0.14, 0.02);
    bodyHitMesh.userData = { enemyId: slotIndex, hitZone: 'body' };
    hipsPivot.add(bodyHitMesh);

    // Shoulder spacing by archetype
    const shoulderX = typeKey === 'JUGGERNAUT' ? 0.30 : (typeKey === 'BREACHER' ? 0.22 : 0.25);

    // Right arm (-X in local +Z-forward frame) holding rifle
    const rightArmPivot = new THREE.Group();
    rightArmPivot.position.set(-shoulderX, 0.51, 0.01);
    torsoPivot.add(rightArmPivot);

    const rightArmMesh = new THREE.Mesh(geos.rightArmGeo, armorMat);
    rightArmMesh.castShadow = true;
    rightArmMesh.receiveShadow = true;
    rightArmPivot.add(rightArmMesh);

    // Left arm (+X) supporting handguard
    const leftArmPivot = new THREE.Group();
    leftArmPivot.position.set(shoulderX, 0.51, 0.01);
    torsoPivot.add(leftArmPivot);

    const leftArmMesh = new THREE.Mesh(geos.leftArmGeo, armorMat);
    leftArmMesh.castShadow = true;
    leftArmMesh.receiveShadow = true;
    leftArmPivot.add(leftArmMesh);

    // Weapon pivot attached to torso (aims cleanly forward with slight recoil kick)
    const weaponPivot = new THREE.Group();
    weaponPivot.position.set(-shoulderX * 0.55, 0.39, 0.24);
    torsoPivot.add(weaponPivot);

    const weaponMesh = new THREE.Mesh(geos.weaponGeo, weaponMat);
    weaponMesh.castShadow = true;
    weaponMesh.receiveShadow = true;
    weaponPivot.add(weaponMesh);

    // Muzzle flash plane at tip of barrel
    const muzzleMesh = new THREE.Mesh(muzzleGeo, muzzleMat);
    const barrelTipZ = typeKey === 'JUGGERNAUT' ? 0.94 : (typeKey === 'BREACHER' ? 0.62 : 0.82);
    muzzleMesh.position.set(0, 0.01, barrelTipZ);
    muzzleMesh.visible = false;
    weaponPivot.add(muzzleMesh);

    // Articulated Legs (thigh + knee/shin/boot)
    const hipX = typeKey === 'JUGGERNAUT' ? 0.145 : (typeKey === 'BREACHER' ? 0.105 : 0.12);

    const leftThighPivot = new THREE.Group();
    leftThighPivot.position.set(hipX, 0, 0);
    hipsPivot.add(leftThighPivot);
    const leftThighMesh = new THREE.Mesh(geos.leftThighGeo, armorMat);
    leftThighMesh.castShadow = true;
    leftThighMesh.receiveShadow = true;
    leftThighPivot.add(leftThighMesh);

    const leftShinPivot = new THREE.Group();
    leftShinPivot.position.set(0, -0.44, 0);
    leftThighPivot.add(leftShinPivot);
    const leftShinMesh = new THREE.Mesh(geos.shinGeo, armorMat);
    leftShinMesh.castShadow = true;
    leftShinMesh.receiveShadow = true;
    leftShinPivot.add(leftShinMesh);

    const rightThighPivot = new THREE.Group();
    rightThighPivot.position.set(-hipX, 0, 0);
    hipsPivot.add(rightThighPivot);
    const rightThighMesh = new THREE.Mesh(geos.rightThighGeo, armorMat);
    rightThighMesh.castShadow = true;
    rightThighMesh.receiveShadow = true;
    rightThighPivot.add(rightThighMesh);

    const rightShinPivot = new THREE.Group();
    rightShinPivot.position.set(0, -0.44, 0);
    rightThighPivot.add(rightShinPivot);
    const rightShinMesh = new THREE.Mesh(geos.shinGeo, armorMat);
    rightShinMesh.castShadow = true;
    rightShinMesh.receiveShadow = true;
    rightShinPivot.add(rightShinMesh);

    const flashMeshes = [torsoMesh, headMesh, rightArmMesh, leftArmMesh, leftThighMesh, rightThighMesh];
    const shadowMeshes = [
      torsoMesh, headMesh, rightArmMesh, leftArmMesh, weaponMesh,
      leftThighMesh, rightThighMesh, leftShinMesh, rightShinMesh,
    ];

    return {
      id: slotIndex,
      typeKey,
      spec,
      visorMat,
      root,
      bodyRig,
      blobShadow,
      hipsPivot,
      torsoPivot,
      headPivot,
      leftArmPivot,
      rightArmPivot,
      weaponPivot,
      leftThighPivot,
      leftShinPivot,
      rightThighPivot,
      rightShinPivot,
      visorMesh,
      torsoEmissiveMesh,
      muzzleMesh,
      headHitMesh,
      bodyHitMesh,
      flashMeshes,
      shadowMeshes,
      isFlashing: false,

      // Runtime state
      state: 'pooled', // 'pooled' | 'alive' | 'dying'
      hp: spec.maxHp,
      maxHp: spec.maxHp,
      pos: new THREE.Vector3(),
      vel: new THREE.Vector3(),
      yaw: 0,
      targetYaw: 0,
      torsoTwist: 0,
      stridePhase: 0,
      moveSpeedSmoothed: 0,

      // AI & combat timers
      flankDir: 1,
      strafeDir: 1,
      strafeTimer: 0,
      hasLOS: false,
      losTimer: 0,
      distToPlayer: 99,
      fireState: 'cooldown', // 'cooldown' | 'telegraph' | 'burst'
      fireTimer: 1.0,
      burstRemaining: 0,
      shotsFiredInBurst: 0,
      muzzleTimer: 0,
      recoilTimer: 0,
      hitFlashTimer: 0,
      staggerTimer: 0,
      staggerYaw: 0,
      staggerPitch: 0,

      // Stuck detection
      progressPos: new THREE.Vector3(),
      progressTimer: 0,
      unstickTimer: 0,

      // Death animation state
      deathTimer: 0,
      deathDir: -1, // -1 = topple backward, +1 = forward collapse
      deathRoll: 0,
    };
  }

  for (let i = 0; i < POOL_PLAN.length; i++) {
    pool.push(buildEnemySlot(i, POOL_PLAN[i]));
  }

  // --- Wave & Spawn State (Zero-alloc queues & reusable return structs) ---
  let currentWave = 0;
  let totalSpawned = 0;
  let totalKilled = 0;
  const spawnQueue = new Array(64);
  let queueHead = 0;
  let queueTail = 0;
  let spawnTimer = 0;
  let spawnCooldownBase = 1.65;

  const updateResult = {
    activeCount: 0,
    remainingToSpawn: 0,
    waveCleared: false,
  };

  const damageResult = {
    hit: false,
    killed: false,
    headshot: false,
    points: 0,
    enemyName: '',
  };

  // Module-local scratch vectors (never allocated inside update)
  const _eyePos = new THREE.Vector3();
  const _playerAimPos = new THREE.Vector3();
  const _muzzleWorld = new THREE.Vector3();
  const _desired = new THREE.Vector3();
  const _sep = new THREE.Vector3();
  const _segStart = new THREE.Vector3();
  const _segEnd = new THREE.Vector3();
  const _lookTarget = new THREE.Vector3();
  const _spawnScores = new Float32Array(ENEMY_SPAWNS.length);
  const _feelerAngles = [0, 0.56, -0.56, 1.12, -1.12, 1.62, -1.62];

  // --- Helper: Rebuild reusable hitMeshes array (ONLY living enemies) ---
  function rebuildHitMeshes() {
    hitMeshes.length = 0;
    for (let i = 0; i < pool.length; i++) {
      const e = pool[i];
      if (e.state === 'alive') {
        // Head first so close edge rays prioritize headshots cleanly
        hitMeshes.push(e.headHitMesh);
        hitMeshes.push(e.bodyHitMesh);
      }
    }
  }

  function setEnemyFlash(e, active) {
    if (e.isFlashing === active) return;
    e.isFlashing = active;
    const mat = active ? hitFlashMat : armorMat;
    for (let i = 0; i < e.flashMeshes.length; i++) {
      e.flashMeshes[i].material = mat;
    }
  }

  function resetPose(e) {
    e.bodyRig.position.set(0, 0, 0);
    e.bodyRig.rotation.set(0, 0, 0);
    e.hipsPivot.position.set(0, 0.92, 0);
    e.hipsPivot.rotation.set(0, 0, 0);
    e.torsoPivot.rotation.set(0, 0, 0);
    e.headPivot.rotation.set(0, 0, 0);
    e.leftThighPivot.rotation.set(0, 0, 0);
    e.leftShinPivot.rotation.set(0, 0, 0);
    e.rightThighPivot.rotation.set(0, 0, 0);
    e.rightShinPivot.rotation.set(0, 0, 0);
    e.leftArmPivot.rotation.set(-0.78, -0.28, -0.14);
    e.rightArmPivot.rotation.set(-0.82, 0.14, 0.08);
    e.weaponPivot.position.set(
      -(e.typeKey === 'JUGGERNAUT' ? 0.30 : (e.typeKey === 'BREACHER' ? 0.22 : 0.25)) * 0.55,
      0.39,
      0.24
    );
    e.weaponPivot.rotation.set(0, 0, 0);
    e.muzzleMesh.visible = false;
    e.visorMesh.material = e.visorMat;
    e.torsoEmissiveMesh.material = e.visorMat;
    setEnemyFlash(e, false);
  }

  function pickSpawnPoint(playerPos) {
    const px = playerPos ? playerPos.x : ARENA.spawnPos.x;
    const pz = playerPos ? playerPos.z : ARENA.spawnPos.z;

    let bestIdx = 0;
    let bestScore = -1e9;

    for (let i = 0; i < ENEMY_SPAWNS.length; i++) {
      const sp = ENEMY_SPAWNS[i];
      const dx = sp.x - px;
      const dz = sp.z - pz;
      const distPlayer = Math.sqrt(dx * dx + dz * dz);

      // Prefer spawns at least 18m from player (strong penalty if too close)
      let score = distPlayer >= 18 ? 40 - Math.abs(distPlayer - 32) * 0.45 : distPlayer * 1.4 - 35;

      // Penalize proximity to already-alive enemies so they don't stack at spawn
      let minEnemyDist = 999;
      for (let j = 0; j < pool.length; j++) {
        const other = pool[j];
        if (other.state !== 'alive') continue;
        const ex = sp.x - other.pos.x;
        const ez = sp.z - other.pos.z;
        const d = Math.sqrt(ex * ex + ez * ez);
        if (d < minEnemyDist) minEnemyDist = d;
      }
      if (minEnemyDist < 3.0) score -= 50;
      else if (minEnemyDist < 7.0) score -= (7.0 - minEnemyDist) * 5;

      // Slight randomness so waves spread around the container yard
      score += (Math.random() - 0.5) * 14;
      _spawnScores[i] = score;
      if (score > bestScore) {
        bestScore = score;
        bestIdx = i;
      }
    }

    return ENEMY_SPAWNS[bestIdx];
  }

  function acquireSlot(typeKey) {
    // First look for exact archetype match in pooled state
    for (let i = 0; i < pool.length; i++) {
      if (pool[i].state === 'pooled' && pool[i].typeKey === typeKey) {
        return pool[i];
      }
    }
    // Fallback to any pooled Striker/Breacher if requested type slots are all occupied
    if (typeKey !== 'JUGGERNAUT') {
      for (let i = 0; i < pool.length; i++) {
        if (pool[i].state === 'pooled' && pool[i].typeKey !== 'JUGGERNAUT') {
          return pool[i];
        }
      }
    }
    return null;
  }

  function spawnEnemyFromQueue(playerPos) {
    if (queueHead >= queueTail) return false;
    const typeKey = spawnQueue[queueHead];
    const slot = acquireSlot(typeKey);
    if (!slot) return false;
    queueHead++;

    const sp = pickSpawnPoint(playerPos);
    const jitterX = (Math.random() - 0.5) * 1.8;
    const jitterZ = (Math.random() - 0.5) * 1.8;

    slot.state = 'alive';
    // Wave HP scaling: keep Striker/Breacher crisp 1-tap headshots, modestly toughen Heavies on later waves
    const waveHpScale = typeKey === 'JUGGERNAUT'
      ? 1 + Math.min(0.45, Math.max(0, currentWave - 2) * 0.12)
      : 1 + Math.min(0.18, Math.max(0, currentWave - 3) * 0.05);
    slot.maxHp = Math.round(slot.spec.maxHp * waveHpScale);
    slot.hp = slot.maxHp;

    slot.pos.set(sp.x + jitterX, 0, sp.z + jitterZ);
    resolveCircleAABBs(slot.pos, ENEMY_RADIUS + 0.05, ARENA_COLLIDERS);
    slot.vel.set(0, 0, 0);

    const px = playerPos ? playerPos.x : ARENA.spawnPos.x;
    const pz = playerPos ? playerPos.z : ARENA.spawnPos.z;
    slot.yaw = Math.atan2(px - slot.pos.x, pz - slot.pos.z);
    slot.targetYaw = slot.yaw;
    slot.torsoTwist = 0;
    slot.stridePhase = Math.random() * Math.PI * 2;
    slot.moveSpeedSmoothed = 0;

    slot.flankDir = Math.random() < 0.5 ? -1 : 1;
    slot.strafeDir = Math.random() < 0.5 ? -1 : 1;
    slot.strafeTimer = 1.4 + Math.random() * 1.8;
    slot.hasLOS = false;
    slot.losTimer = Math.random() * 0.12;
    slot.fireState = 'cooldown';
    slot.fireTimer = 0.9 + Math.random() * 1.1;
    slot.burstRemaining = 0;
    slot.shotsFiredInBurst = 0;
    slot.muzzleTimer = 0;
    slot.recoilTimer = 0;
    slot.hitFlashTimer = 0;
    slot.staggerTimer = 0;

    slot.progressPos.copy(slot.pos);
    slot.progressTimer = 0;
    slot.unstickTimer = 0;
    slot.deathTimer = 0;

    resetPose(slot);
    slot.root.position.copy(slot.pos);
    slot.root.rotation.set(0, slot.yaw, 0);
    slot.root.updateMatrixWorld(true);
    slot.blobShadow.visible = !shadowsEnabled;
    slot.root.visible = true;

    totalSpawned++;
    rebuildHitMeshes();
    return true;
  }

  function getMaxConcurrentForWave() {
    const qualityCap = currentQuality === 'low' ? 6 : (currentQuality === 'medium' ? 8 : 9);
    const waveDesired = Math.min(9, 5 + Math.floor(currentWave * 0.85));
    return Math.min(qualityCap, waveDesired);
  }

  function spawnEnemyTracer(enemy, playerPos, willHit, damage) {
    let bolt = null;
    for (let i = 0; i < tracers.length; i++) {
      if (!tracers[i].active) {
        bolt = tracers[i];
        break;
      }
    }
    if (!bolt) return;

    // World muzzle position from current-frame transform
    enemy.root.position.set(enemy.pos.x, 0, enemy.pos.z);
    enemy.root.rotation.y = enemy.yaw;
    enemy.root.updateMatrixWorld(true);
    enemy.muzzleMesh.getWorldPosition(_muzzleWorld);
    if (_muzzleWorld.lengthSq() < 0.001) {
      const s = enemy.spec.scale;
      const sinY = Math.sin(enemy.yaw);
      const cosY = Math.cos(enemy.yaw);
      _muzzleWorld.set(
        enemy.pos.x + sinY * 0.72 * s,
        enemy.spec.eyeHeight * 0.82,
        enemy.pos.z + cosY * 0.72 * s
      );
    }

    const targetY = Math.max(1.15, (playerPos.y || ARENA.playerEyeHeight) - 0.18);
    bolt.targetPos.set(playerPos.x, targetY, playerPos.z);

    if (!willHit) {
      // Deliberate cinematic near-miss whizzing past player's shoulder/head!
      const sideSign = Math.random() < 0.5 ? -1 : 1;
      const missSpread = 0.75 + Math.random() * 1.15;
      const dx = playerPos.x - _muzzleWorld.x;
      const dz = playerPos.z - _muzzleWorld.z;
      const len = Math.sqrt(dx * dx + dz * dz) || 1;
      const perpX = -dz / len;
      const perpZ = dx / len;
      bolt.targetPos.x += perpX * sideSign * missSpread;
      bolt.targetPos.z += perpZ * sideSign * missSpread;
      bolt.targetPos.y += (Math.random() - 0.35) * 0.65;
    }

    const dirX = bolt.targetPos.x - _muzzleWorld.x;
    const dirY = bolt.targetPos.y - _muzzleWorld.y;
    const dirZ = bolt.targetPos.z - _muzzleWorld.z;
    const dist = Math.sqrt(dirX * dirX + dirY * dirY + dirZ * dirZ) || 1;
    const speed = enemy.typeKey === 'JUGGERNAUT' ? 62 : 72;

    bolt.active = true;
    bolt.startPos.copy(_muzzleWorld);
    bolt.pos.copy(_muzzleWorld);
    bolt.sourcePos.copy(enemy.pos);
    bolt.vel.set((dirX / dist) * speed, (dirY / dist) * speed, (dirZ / dist) * speed);
    bolt.willHit = willHit;
    bolt.damage = damage;
    bolt.age = 0;
    bolt.maxAge = Math.min(0.85, (dist + 4) / speed);
    bolt.hitChecked = false;

    bolt.mesh.material = tracerMats[enemy.typeKey] || tracerMats.STRIKER;
    bolt.mesh.position.copy(bolt.pos);
    _lookTarget.copy(bolt.pos).add(bolt.vel);
    bolt.mesh.lookAt(_lookTarget);
    bolt.mesh.visible = true;
  }

  function fireEnemyShot(enemy, playerPos) {
    const spec = enemy.spec;
    enemy.muzzleTimer = 0.068;
    enemy.recoilTimer = 0.14;
    enemy.muzzleMesh.visible = true;
    enemy.muzzleMesh.rotation.z = Math.random() * Math.PI * 2;
    const mScale = enemy.typeKey === 'JUGGERNAUT' ? (1.25 + Math.random() * 0.35) : (0.85 + Math.random() * 0.35);
    enemy.muzzleMesh.scale.setScalar(mScale);

    if (audio && typeof audio.playEnemyShot === 'function') {
      audio.playEnemyShot(enemy.distToPlayer);
    }

    // Distance & wave scaled hit chance; first shot of a burst is slightly less accurate (readable warning tracer)
    const dist = enemy.distToPlayer;
    const waveBonus = Math.min(0.14, Math.max(0, currentWave - 1) * 0.025);
    let hitChance = spec.baseAccuracy + waveBonus - dist * 0.0085;
    if (enemy.shotsFiredInBurst === 0) hitChance *= 0.72;
    if (hitChance < 0.14) hitChance = 0.14;
    if (hitChance > 0.60) hitChance = 0.60;

    const willHit = Math.random() < hitChance;
    enemy.shotsFiredInBurst++;
    spawnEnemyTracer(enemy, playerPos, willHit, spec.damage);
  }

  function updateTracers(dt, playerPos, onPlayerHit) {
    for (let i = 0; i < tracers.length; i++) {
      const b = tracers[i];
      if (!b.active) continue;

      _segStart.copy(b.pos);
      b.pos.x += b.vel.x * dt;
      b.pos.y += b.vel.y * dt;
      b.pos.z += b.vel.z * dt;
      b.age += dt;
      _segEnd.copy(b.pos);

      // Terminate tracer if it strikes a shipping container or concrete barrier
      if (!hasLineOfSight(_segStart, _segEnd, ARENA_COLLIDERS)) {
        b.active = false;
        b.mesh.visible = false;
        continue;
      }

      // Check player arrival for tracers aimed to hit
      if (b.willHit && !b.hitChecked && playerPos) {
        const dx = playerPos.x - b.pos.x;
        const dz = playerPos.z - b.pos.z;
        const distSqXZ = dx * dx + dz * dz;
        const toTargetX = b.targetPos.x - b.pos.x;
        const toTargetZ = b.targetPos.z - b.pos.z;
        const passedTarget = (toTargetX * b.vel.x + toTargetZ * b.vel.z) <= 0;

        if (distSqXZ < 1.35 * 1.35 || passedTarget) {
          b.hitChecked = true;
          // Player can dodge by sprinting laterally >1.55m away or ducking behind cover
          if (distSqXZ < 1.55 * 1.55) {
            if (typeof onPlayerHit === 'function') {
              onPlayerHit(b.damage, b.sourcePos);
            }
            b.active = false;
            b.mesh.visible = false;
            continue;
          }
        }
      }

      if (b.age >= b.maxAge || b.pos.y < 0.05) {
        b.active = false;
        b.mesh.visible = false;
        continue;
      }

      b.mesh.position.copy(b.pos);
    }
  }

  function updateAliveEnemy(e, dt, elapsed, playerPos) {
    const spec = e.spec;
    const px = playerPos.x;
    const py = playerPos.y !== undefined ? playerPos.y : ARENA.playerEyeHeight;
    const pz = playerPos.z;

    const toPX = px - e.pos.x;
    const toPZ = pz - e.pos.z;
    const dist = Math.sqrt(toPX * toPX + toPZ * toPZ) || 0.001;
    e.distToPlayer = dist;
    const dirPX = toPX / dist;
    const dirPZ = toPZ / dist;
    const yawToPlayer = Math.atan2(dirPX, dirPZ);

    // Periodic LOS check (every ~0.10s staggered per enemy for low CPU cost)
    e.losTimer -= dt;
    if (e.losTimer <= 0) {
      e.losTimer = 0.09 + Math.random() * 0.05;
      _eyePos.set(e.pos.x, spec.eyeHeight, e.pos.z);
      _playerAimPos.set(px, Math.max(1.2, py - 0.14), pz);
      e.hasLOS = dist < spec.engageMax + 6 && hasLineOfSight(_eyePos, _playerAimPos, ARENA_COLLIDERS);
    }

    // Timers: hit flash, muzzle flash, recoil, stagger
    if (e.hitFlashTimer > 0) {
      e.hitFlashTimer -= dt;
      if (e.hitFlashTimer <= 0) setEnemyFlash(e, false);
    }
    if (e.muzzleTimer > 0) {
      e.muzzleTimer -= dt;
      if (e.muzzleTimer <= 0) e.muzzleMesh.visible = false;
    }
    if (e.recoilTimer > 0) {
      e.recoilTimer = Math.max(0, e.recoilTimer - dt);
    }
    if (e.staggerTimer > 0) {
      e.staggerTimer = Math.max(0, e.staggerTimer - dt);
    }

    // Strafe direction switching
    e.strafeTimer -= dt;
    if (e.strafeTimer <= 0) {
      e.strafeTimer = 1.6 + Math.random() * 2.0;
      e.strafeDir = -e.strafeDir;
    }

    // --- Steering & Movement ---
    const waveSpeedBonus = 1 + Math.min(0.20, Math.max(0, currentWave - 1) * 0.032);
    const inCombatRange = e.hasLOS && dist <= spec.engageMax;
    const wantsAdvance = !inCombatRange || dist > spec.preferredDist + 1.8;
    const wantsBackUp = inCombatRange && dist < spec.engageMin * 0.72;

    let desiredSpeed = spec.speed * waveSpeedBonus;
    _desired.set(0, 0, 0);

    if (e.unstickTimer > 0) {
      e.unstickTimer -= dt;
      // Strong tangent escape maneuver around container corner
      const perpX = -dirPZ * e.flankDir;
      const perpZ = dirPX * e.flankDir;
      _desired.set(perpX * 0.92 + dirPX * 0.35, 0, perpZ * 0.92 + dirPZ * 0.35).normalize();
      desiredSpeed *= 0.92;
    } else if (wantsAdvance) {
      // Check obstacle feelers toward player (biased by enemy's flankDir)
      const baseAngle = Math.atan2(dirPX, dirPZ);
      const probeDist = Math.min(3.6, Math.max(1.8, dist - 0.8));
      let chosenAngle = baseAngle;
      let foundClear = false;

      for (let f = 0; f < _feelerAngles.length; f++) {
        const offset = _feelerAngles[f] * e.flankDir;
        const testAngle = baseAngle + offset;
        const tx = e.pos.x + Math.sin(testAngle) * probeDist;
        const tz = e.pos.z + Math.cos(testAngle) * probeDist;
        if (isSegmentClearXZ(e.pos.x, e.pos.z, tx, tz, ENEMY_RADIUS + 0.16)) {
          chosenAngle = testAngle;
          foundClear = true;
          break;
        }
      }

      if (!foundClear) {
        // Wall tangent slide
        chosenAngle = baseAngle + e.flankDir * 1.55;
      }

      _desired.set(Math.sin(chosenAngle), 0, Math.cos(chosenAngle));

      // Subtle lateral weaving for Breachers & Strikers while advancing under LOS
      if (inCombatRange) {
        const perpX = -dirPZ * e.strafeDir;
        const perpZ = dirPX * e.strafeDir;
        _desired.x += perpX * spec.flankBias * 0.55;
        _desired.z += perpZ * spec.flankBias * 0.55;
        _desired.normalize();
        desiredSpeed = (e.typeKey === 'BREACHER' ? spec.speed * 0.92 : spec.speed * 0.65) * waveSpeedBonus;
      }
    } else if (wantsBackUp) {
      // Maintain tactical spacing while strafing
      const perpX = -dirPZ * e.strafeDir;
      const perpZ = dirPX * e.strafeDir;
      _desired.set(-dirPX * 0.55 + perpX * 0.85, 0, -dirPZ * 0.55 + perpZ * 0.85).normalize();
      desiredSpeed = spec.strafeSpeed * waveSpeedBonus;
    } else {
      // Tactical combat strafe in engagement envelope
      const perpX = -dirPZ * e.strafeDir;
      const perpZ = dirPX * e.strafeDir;
      const tx = e.pos.x + perpX * 1.8;
      const tz = e.pos.z + perpZ * 1.8;
      if (isPointBlockedXZ(tx, tz, ENEMY_RADIUS + 0.15)) {
        e.strafeDir = -e.strafeDir;
      }
      _desired.set(-dirPZ * e.strafeDir, 0, dirPX * e.strafeDir);
      desiredSpeed = spec.strafeSpeed * waveSpeedBonus;
      if (e.fireState === 'telegraph' || e.fireState === 'burst') {
        desiredSpeed *= 0.45; // plant feet slightly when firing accurate bursts
      }
    }

    // Slow down briefly when staggered
    if (e.staggerTimer > 0) {
      desiredSpeed *= (1 - 0.62 * spec.staggerScale);
    }

    // Soft separation force between active living enemies so they never stack
    _sep.set(0, 0, 0);
    for (let j = 0; j < pool.length; j++) {
      const other = pool[j];
      if (other === e || other.state !== 'alive') continue;
      const dx = e.pos.x - other.pos.x;
      const dz = e.pos.z - other.pos.z;
      const dSq = dx * dx + dz * dz;
      const minDist = 1.95;
      if (dSq < minDist * minDist && dSq > 1e-5) {
        const d = Math.sqrt(dSq);
        const push = (minDist - d) / minDist;
        _sep.x += (dx / d) * push * 2.4;
        _sep.z += (dz / d) * push * 2.4;
      }
    }

    const targetVx = _desired.x * desiredSpeed + _sep.x;
    const targetVz = _desired.z * desiredSpeed + _sep.z;
    const accel = Math.min(1, dt * 8.5);
    e.vel.x += (targetVx - e.vel.x) * accel;
    e.vel.z += (targetVz - e.vel.z) * accel;

    e.pos.x += e.vel.x * dt;
    e.pos.z += e.vel.z * dt;
    resolveCircleAABBs(e.pos, ENEMY_RADIUS, ARENA_COLLIDERS);

    // Stuck detector when advancing toward player
    e.progressTimer += dt;
    if (e.progressTimer >= 0.85) {
      const movedX = e.pos.x - e.progressPos.x;
      const movedZ = e.pos.z - e.progressPos.z;
      const movedSq = movedX * movedX + movedZ * movedZ;
      if (wantsAdvance && movedSq < 0.30 * 0.30) {
        e.flankDir = -e.flankDir;
        e.unstickTimer = 0.85;
      }
      e.progressPos.copy(e.pos);
      e.progressTimer = 0;
    }

    // Facing orientation: look at player during combat LOS, otherwise toward velocity
    const actualSpeed = Math.sqrt(e.vel.x * e.vel.x + e.vel.z * e.vel.z);
    e.moveSpeedSmoothed += (actualSpeed - e.moveSpeedSmoothed) * Math.min(1, dt * 10);

    if (inCombatRange || dist < 11) {
      e.targetYaw = yawToPlayer;
    } else if (actualSpeed > 0.35) {
      e.targetYaw = Math.atan2(e.vel.x, e.vel.z);
    } else {
      e.targetYaw = yawToPlayer;
    }
    e.yaw = lerpAngle(e.yaw, e.targetYaw, dt * (inCombatRange ? 9.5 : 6.2));

    // --- Combat Firing State Machine ---
    if (inCombatRange && e.staggerTimer < 0.08) {
      e.fireTimer -= dt;
      if (e.fireState === 'cooldown') {
        if (e.fireTimer <= 0) {
          e.fireState = 'telegraph';
          e.fireTimer = spec.telegraphTime;
          e.shotsFiredInBurst = 0;
        }
      } else if (e.fireState === 'telegraph') {
        if (e.fireTimer <= 0) {
          e.fireState = 'burst';
          e.burstRemaining = spec.burstMin + Math.floor(Math.random() * (spec.burstMax - spec.burstMin + 1));
          e.fireTimer = 0;
        }
      } else if (e.fireState === 'burst') {
        if (e.fireTimer <= 0) {
          fireEnemyShot(e, playerPos);
          e.burstRemaining--;
          if (e.burstRemaining <= 0) {
            e.fireState = 'cooldown';
            const aggroScale = Math.max(0.72, 1 - Math.max(0, currentWave - 1) * 0.045);
            e.fireTimer = (spec.cooldownMin + Math.random() * (spec.cooldownMax - spec.cooldownMin)) * aggroScale;
          } else {
            e.fireTimer = spec.shotInterval;
          }
        }
      }
    } else {
      // Lost LOS: reset telegraph back to brief ready cooldown so they don't instant-snipe around corners
      if (e.fireState !== 'cooldown') {
        e.fireState = 'cooldown';
        e.fireTimer = Math.max(e.fireTimer, 0.45);
      } else if (e.fireTimer > 0.35) {
        e.fireTimer -= dt * 0.5;
      }
    }

    // --- Procedural Articulated Limb & Combat Animation ---
    e.root.position.set(e.pos.x, 0, e.pos.z);
    e.root.rotation.y = e.yaw;

    const strideNorm = Math.min(1.25, e.moveSpeedSmoothed / (spec.speed * 0.92));
    const strideFreq = e.typeKey === 'BREACHER' ? 2.55 : (e.typeKey === 'JUGGERNAUT' ? 1.85 : 2.15);
    e.stridePhase += e.moveSpeedSmoothed * strideFreq * dt;

    const swing = Math.sin(e.stridePhase) * 0.62 * strideNorm;
    const oppSwing = -swing;

    // Legs: negative X swings forward (+Z), positive X bends knee backward (-Z)
    e.leftThighPivot.rotation.x = swing;
    e.rightThighPivot.rotation.x = oppSwing;
    e.leftShinPivot.rotation.x = Math.max(0, Math.sin(e.stridePhase - 0.65)) * 0.78 * strideNorm;
    e.rightShinPivot.rotation.x = Math.max(0, -Math.sin(e.stridePhase - 0.65)) * 0.78 * strideNorm;

    // Hips vertical stride bob + subtle weight shift roll
    const bob = Math.abs(Math.cos(e.stridePhase)) * 0.055 * strideNorm;
    const crouchOffset = e.typeKey === 'BREACHER' ? -0.055 : (inCombatRange ? -0.025 : 0);
    e.hipsPivot.position.y = 0.92 + bob + crouchOffset;
    e.hipsPivot.rotation.z = Math.sin(e.stridePhase) * 0.04 * strideNorm;

    // Upper torso aim lean + twist toward player + hit stagger + breathing
    const desiredTwist = inCombatRange ? Math.max(-0.55, Math.min(0.55, normalizeAngle(yawToPlayer - e.yaw))) : 0;
    e.torsoTwist += (desiredTwist - e.torsoTwist) * Math.min(1, dt * 11);

    const staggerRatio = e.staggerTimer > 0 ? Math.sin((e.staggerTimer / 0.22) * Math.PI) : 0;
    const baseLean = e.typeKey === 'BREACHER' ? 0.22 : (inCombatRange ? 0.11 : 0.07);
    const breath = Math.sin(elapsed * 2.6 + e.id * 1.7) * 0.015;

    e.torsoPivot.rotation.y = e.torsoTwist + staggerRatio * e.staggerYaw;
    e.torsoPivot.rotation.x = baseLean + breath - staggerRatio * e.staggerPitch;
    e.torsoPivot.rotation.z = -e.hipsPivot.rotation.z * 0.6;

    // Head tracking & telegraph intensity cues
    const aimPitch = Math.max(-0.28, Math.min(0.28, (spec.eyeHeight - py) / Math.max(4, dist)));
    e.headPivot.rotation.x = -baseLean * 0.65 + aimPitch - staggerRatio * e.staggerPitch * 0.85;
    e.headPivot.rotation.y = desiredTwist * 0.35;

    // Arms & Rifle aim posture + recoil kick
    const recoil = e.recoilTimer > 0 ? (e.recoilTimer / 0.14) : 0;
    const aimRaise = (e.fireState === 'telegraph' || e.fireState === 'burst' || inCombatRange) ? -0.94 : -0.66;
    const armSway = Math.cos(e.stridePhase) * 0.06 * strideNorm;

    e.rightArmPivot.rotation.x = aimRaise + armSway - recoil * 0.14;
    e.rightArmPivot.rotation.y = 0.16;
    e.leftArmPivot.rotation.x = aimRaise - 0.06 - armSway - recoil * 0.10;
    e.leftArmPivot.rotation.y = -0.32;

    e.weaponPivot.position.z = 0.24 - recoil * 0.055;
    e.weaponPivot.rotation.x = (inCombatRange ? aimPitch * 0.5 : 0.14) - recoil * 0.12;

    // Subtle strobe pulse on Breacher shoulder/emissive scale when telegraphing
    if (e.fireState === 'telegraph') {
      const pulse = 1.0 + Math.sin(elapsed * 42) * 0.16;
      e.torsoEmissiveMesh.scale.setScalar(pulse);
    } else if (e.torsoEmissiveMesh.scale.x !== 1) {
      e.torsoEmissiveMesh.scale.setScalar(1);
    }
  }

  function updateDyingEnemy(e, dt) {
    e.deathTimer += dt;
    if (e.hitFlashTimer > 0) {
      e.hitFlashTimer -= dt;
      if (e.hitFlashTimer <= 0) setEnemyFlash(e, false);
    }
    if (e.muzzleTimer > 0) {
      e.muzzleTimer -= dt;
      if (e.muzzleTimer <= 0) e.muzzleMesh.visible = false;
    }

    const fallDuration = 0.56;
    if (e.deathTimer <= fallDuration) {
      const t = e.deathTimer / fallDuration;
      // Gravity-accelerated topple with tiny impact bounce
      const ease = t < 0.84 ? (t / 0.84) * (t / 0.84) : 1.0 - Math.sin(((t - 0.84) / 0.16) * Math.PI) * 0.04;
      const targetPitch = e.deathDir < 0 ? -Math.PI * 0.48 : Math.PI * 0.47;

      e.bodyRig.rotation.x = targetPitch * ease;
      e.bodyRig.rotation.z = e.deathRoll * ease;
      e.bodyRig.position.y = 0.14 * ease;

      // Limbs splay naturally as body drops onto the wet pier
      e.leftThighPivot.rotation.x = ease * (e.deathDir < 0 ? -0.35 : 0.22);
      e.rightThighPivot.rotation.x = ease * (e.deathDir < 0 ? -0.15 : 0.38);
      e.leftShinPivot.rotation.x = ease * 0.65;
      e.rightShinPivot.rotation.x = ease * 0.42;
      e.leftArmPivot.rotation.x = -0.78 + ease * (e.deathDir < 0 ? -1.1 : 0.65);
      e.leftArmPivot.rotation.z = -0.14 - ease * 0.55;
      e.rightArmPivot.rotation.x = -0.82 + ease * (e.deathDir < 0 ? -0.85 : 0.5);
      e.rightArmPivot.rotation.z = 0.08 + ease * 0.45;
      e.headPivot.rotation.x = ease * (e.deathDir < 0 ? -0.35 : 0.35);
      e.headPivot.rotation.z = ease * e.deathRoll * 0.7;

      // Slight knockback slide along pier during collapse
      e.pos.x += e.vel.x * dt * (1 - t);
      e.pos.z += e.vel.z * dt * (1 - t);
      resolveCircleAABBs(e.pos, ENEMY_RADIUS, ARENA_COLLIDERS);
      e.root.position.set(e.pos.x, 0, e.pos.z);
    } else if (e.deathTimer > 2.45) {
      // Smoothly sink below wet pier and recycle cleanly back to pool
      const sinkT = (e.deathTimer - 2.45) / 0.85;
      if (sinkT >= 1) {
        e.state = 'pooled';
        e.root.visible = false;
        e.blobShadow.visible = false;
        resetPose(e);
      } else {
        e.root.position.y = -sinkT * 1.15;
        e.blobShadow.visible = false;
      }
    }
  }

  // ==========================================================================
  // Public API (`SPEC.md`)
  // ==========================================================================
  function reset() {
    currentWave = 0;
    totalSpawned = 0;
    totalKilled = 0;
    queueHead = 0;
    queueTail = 0;
    spawnTimer = 0;

    for (let i = 0; i < pool.length; i++) {
      const e = pool[i];
      e.state = 'pooled';
      e.root.visible = false;
      e.blobShadow.visible = false;
      e.hp = e.spec.maxHp;
      resetPose(e);
    }
    for (let i = 0; i < tracers.length; i++) {
      tracers[i].active = false;
      tracers[i].mesh.visible = false;
    }
    rebuildHitMeshes();
  }

  function startWave(waveNumber) {
    currentWave = Math.max(1, Math.floor(waveNumber || 1));
    queueHead = 0;
    queueTail = 0;

    // Build wave roster with escalating tactical mix
    let strikers = 0;
    let breachers = 0;
    let heavies = 0;

    if (currentWave === 1) {
      strikers = 4;
      breachers = 2;
      heavies = 0;
    } else if (currentWave === 2) {
      strikers = 5;
      breachers = 3;
      heavies = 1;
    } else if (currentWave === 3) {
      strikers = 5;
      breachers = 5;
      heavies = 2;
    } else {
      const total = Math.min(28, 8 + currentWave * 3);
      heavies = Math.min(6, 1 + Math.floor(currentWave * 0.65));
      breachers = Math.round((total - heavies) * 0.42);
      strikers = Math.max(2, total - heavies - breachers);
    }

    const count = strikers + breachers + heavies;
    // Interleave archetypes so waves feel varied from the first contact to the climax
    let sRem = strikers;
    let bRem = breachers;
    let hRem = heavies;
    let idx = 0;

    // Put a Striker + Breacher vanguard up front, and save Heavies after the first 2-3 spawns
    while (sRem > 0 || bRem > 0 || hRem > 0) {
      if (sRem > 0) {
        spawnQueue[queueTail++] = 'STRIKER';
        sRem--;
        idx++;
      }
      if (bRem > 0) {
        spawnQueue[queueTail++] = 'BREACHER';
        bRem--;
        idx++;
      }
      if (hRem > 0 && (idx >= 3 || (sRem === 0 && bRem === 0))) {
        spawnQueue[queueTail++] = 'JUGGERNAUT';
        hRem--;
        idx++;
      }
    }

    // Spawn initial vanguard immediately so action begins right away
    const initialBurst = Math.min(count, Math.min(4, getMaxConcurrentForWave()));
    for (let i = 0; i < initialBurst; i++) {
      spawnEnemyFromQueue(null);
    }

    spawnCooldownBase = Math.max(0.75, 1.85 - currentWave * 0.14);
    spawnTimer = 1.25;

    const subtitle = WAVE_SUBTITLES[Math.min(WAVE_SUBTITLES.length - 1, currentWave - 1)];
    return { wave: currentWave, count, subtitle };
  }

  function update(dt, elapsed, playerPos, onPlayerHit) {
    const clampedDt = Math.min(Math.max(dt || 0, 0), 0.1);
    const pPos = playerPos || ARENA.spawnPos;

    let aliveCount = 0;
    for (let i = 0; i < pool.length; i++) {
      const e = pool[i];
      if (e.state === 'alive') {
        updateAliveEnemy(e, clampedDt, elapsed || 0, pPos);
        aliveCount++;
      } else if (e.state === 'dying') {
        updateDyingEnemy(e, clampedDt);
      }
    }

    // Staggered reinforcement spawning up to concurrent cap
    const remainingToSpawn = queueTail - queueHead;
    if (remainingToSpawn > 0) {
      const maxConc = getMaxConcurrentForWave();
      if (aliveCount < maxConc) {
        spawnTimer -= clampedDt;
        // Speed up reinforcements if arena is nearly empty
        if (aliveCount <= 1 && spawnTimer > 0.35) {
          spawnTimer = 0.35;
        }
        if (spawnTimer <= 0) {
          if (spawnEnemyFromQueue(pPos)) {
            aliveCount++;
            spawnTimer = spawnCooldownBase * (0.75 + Math.random() * 0.5);
          } else {
            // Wait briefly for a dying slot of that archetype to recycle
            spawnTimer = 0.35;
          }
        }
      }
    }

    // Update flying glowing enemy tracer bolts
    updateTracers(clampedDt, pPos, onPlayerHit);

    const remAfter = queueTail - queueHead;
    updateResult.activeCount = aliveCount;
    updateResult.remainingToSpawn = remAfter;
    updateResult.waveCleared = currentWave > 0 && aliveCount === 0 && remAfter === 0;
    return updateResult;
  }

  function getHitMeshes() {
    return hitMeshes;
  }

  function applyDamage(enemyId, hitZone, damage, hitPoint, hitNormal) {
    damageResult.hit = false;
    damageResult.killed = false;
    damageResult.headshot = false;
    damageResult.points = 0;
    damageResult.enemyName = '';

    if (enemyId === undefined || enemyId === null || enemyId < 0 || enemyId >= pool.length) {
      return damageResult;
    }
    const e = pool[enemyId];
    if (!e || e.state !== 'alive') {
      return damageResult;
    }

    const isHead = hitZone === 'head';
    const dmg = typeof damage === 'number' && !Number.isNaN(damage)
      ? damage
      : (isHead ? 95 : 34);

    e.hp -= dmg;
    e.hitFlashTimer = 0.095;
    setEnemyFlash(e, true);

    // Procedural stagger recoil away from shot impact
    e.staggerTimer = isHead ? 0.24 : 0.18;
    e.staggerPitch = (isHead ? 0.38 : 0.22) * e.spec.staggerScale;
    e.staggerYaw = (Math.random() < 0.5 ? -1 : 1) * (isHead ? 0.28 : 0.16) * e.spec.staggerScale;

    damageResult.hit = true;
    damageResult.headshot = isHead;
    damageResult.enemyName = e.spec.name;

    if (e.hp <= 0) {
      e.hp = 0;
      e.state = 'dying';
      e.deathTimer = 0;
      e.muzzleMesh.visible = false;
      e.visorMesh.material = deadVisorMat;
      e.torsoEmissiveMesh.material = deadVisorMat;

      // Determine dramatic topple direction from shot normal or backward from facing
      e.deathDir = (isHead || Math.random() < 0.72) ? -1 : 1;
      e.deathRoll = (Math.random() - 0.5) * 0.42;
      if (hitNormal) {
        e.vel.set(-hitNormal.x * 2.4, 0, -hitNormal.z * 2.4);
      } else {
        e.vel.set(-Math.sin(e.yaw) * 2.0, 0, -Math.cos(e.yaw) * 2.0);
      }

      totalKilled++;
      rebuildHitMeshes();

      damageResult.killed = true;
      damageResult.points = e.spec.points + (isHead ? e.spec.headshotBonus : 0);

      if (audio && typeof audio.playEnemyDeath === 'function') {
        audio.playEnemyDeath();
      }
    }

    return damageResult;
  }

  function getActiveEnemiesInfo() {
    const enemies = [];
    let aliveCount = 0;
    for (let i = 0; i < pool.length; i++) {
      const e = pool[i];
      if (e.state === 'alive') {
        aliveCount++;
        enemies.push({
          id: e.id,
          type: e.typeKey,
          name: e.spec.name,
          hp: e.hp,
          maxHp: e.maxHp,
          x: Number(e.pos.x.toFixed(2)),
          y: Number(e.pos.y.toFixed(2)),
          z: Number(e.pos.z.toFixed(2)),
          hasLOS: e.hasLOS,
          distToPlayer: Number(e.distToPlayer.toFixed(2)),
          fireState: e.fireState,
        });
      }
    }
    return {
      wave: currentWave,
      activeCount: aliveCount,
      remainingToSpawn: queueTail - queueHead,
      totalSpawned,
      totalKilled,
      enemies,
    };
  }

  function setQuality(qualityKey) {
    currentQuality = qualityKey || 'high';
    shadowsEnabled = currentQuality !== 'low';

    for (let i = 0; i < pool.length; i++) {
      const e = pool[i];
      for (let m = 0; m < e.shadowMeshes.length; m++) {
        e.shadowMeshes[m].castShadow = shadowsEnabled;
        e.shadowMeshes[m].receiveShadow = shadowsEnabled;
      }
      e.blobShadow.visible = !shadowsEnabled && e.state === 'alive';
    }
  }

  function dispose() {
    reset();
    scene.remove(rootGroup);
    for (let i = 0; i < disposables.length; i++) {
      const d = disposables[i];
      if (d && typeof d.dispose === 'function') {
        d.dispose();
      }
    }
    disposables.length = 0;
  }

  return {
    reset,
    startWave,
    update,
    getHitMeshes,
    applyDamage,
    getActiveEnemiesInfo,
    setQuality,
    dispose,
  };
}
