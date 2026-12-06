import * as THREE from 'three';

export const ARENA = {
  minX: -34,
  maxX: 34,
  minZ: -42,
  maxZ: 42,
  quayX: 38,
  seaLevel: -2.2,
  playerRadius: 0.58,
  playerEyeHeight: 1.72,
  spawnPos: { x: 0, y: 1.72, z: 28 },
  spawnYaw: 0,
  spawnPitch: 0,
};

export const QUALITY_PRESETS = {
  high: {
    key: 'high',
    label: 'HIGH',
    pixelRatioCap: 1.5,
    bloom: true,
    bloomStrength: 0.58,
    bloomRadius: 0.55,
    bloomThreshold: 0.62,
    vignetteShader: true,
    shadows: true,
    shadowMapSize: 2048,
    rainCount: 2800,
    splashCount: 280,
    mistCount: 26,
    maxParticles: 180,
    envReflections: true,
    puddleRipples: true,
  },
  medium: {
    key: 'medium',
    label: 'MED',
    pixelRatioCap: 1.25,
    bloom: true,
    bloomStrength: 0.48,
    bloomRadius: 0.45,
    bloomThreshold: 0.68,
    vignetteShader: true,
    shadows: true,
    shadowMapSize: 1024,
    rainCount: 1600,
    splashCount: 150,
    mistCount: 16,
    maxParticles: 110,
    envReflections: true,
    puddleRipples: true,
  },
  low: {
    key: 'low',
    label: 'LOW',
    pixelRatioCap: 1.0,
    bloom: false,
    bloomStrength: 0,
    bloomRadius: 0,
    bloomThreshold: 1.0,
    vignetteShader: false,
    shadows: false,
    shadowMapSize: 512,
    rainCount: 850,
    splashCount: 70,
    mistCount: 10,
    maxParticles: 64,
    envReflections: false,
    puddleRipples: false,
  },
};

export const WEAPON_CONFIG = {
  name: 'MK-18 HARBOR CARBINE',
  magSize: 30,
  fireRateRps: 9.2,
  reloadTime: 1.65,
  damageBody: 34,
  damageHead: 95,
  spreadHip: 0.018,
  spreadAds: 0.004,
  spreadMoveBonus: 0.014,
  spreadPerShot: 0.0055,
  maxSpread: 0.065,
  maxRange: 130,
  recoilPitch: 0.024,
  recoilYaw: 0.009,
  recoilKickZ: 0.065,
  moveSpeed: 6.4,
  sprintSpeed: 9.2,
  adsSpeed: 4.1,
  adsFov: 50,
  hipFov: 68,
};

export const PLAYER_CONFIG = {
  maxHealth: 100,
  regenDelay: 5.5,
  regenRate: 6.0,
};

// Standard 40ft container footprint scaled for readable FPS lanes: 2.8m wide x 2.9m tall x 9.6m long
const CW = 2.85;
const CH = 2.95;
const CL = 9.6;

/**
 * Carefully designed harbor container yard layout:
 * - Central rain-slicked avenue (x around -6..+6) with sightlines to gantry cranes & floodlights
 * - Flanking cover corridors on left (-22..-8) and right (+8..+22)
 * - Stacked 2nd-tier containers for verticality and dramatic silhouette against moonlight & fog
 * - Perimeter shipping stacks framing the arena
 */
export const CONTAINER_LAYOUT = [
  // Left main flank (west side)
  { x: -10.5, y: 0, z: 14, w: CW, h: CH, d: CL, rotY: 0, colorKey: 'rustRed' },
  { x: -10.5, y: CH, z: 14.3, w: CW, h: CH, d: CL, rotY: 0, colorKey: 'slateBlue', stacked: true },
  { x: -13.6, y: 0, z: 14, w: CW, h: CH, d: CL, rotY: 0, colorKey: 'olive' },

  { x: -9.8, y: 0, z: -2.5, w: CW, h: CH, d: CL, rotY: 0, colorKey: 'navy' },
  { x: -13.0, y: 0, z: -3.0, w: CW, h: CH, d: CL, rotY: 0, colorKey: 'ochre' },
  { x: -13.0, y: CH, z: -2.6, w: CW, h: CH, d: CL, rotY: 0, colorKey: 'rustRed', stacked: true },

  { x: -11.2, y: 0, z: -18.5, w: CW, h: CH, d: CL, rotY: 0, colorKey: 'teal' },
  { x: -11.2, y: CH, z: -18.5, w: CW, h: CH, d: CL, rotY: 0, colorKey: 'charcoal', stacked: true },

  // Right main flank (east / quay side)
  { x: 10.5, y: 0, z: 12, w: CW, h: CH, d: CL, rotY: 0, colorKey: 'navy' },
  { x: 13.6, y: 0, z: 12.2, w: CW, h: CH, d: CL, rotY: 0, colorKey: 'rustRed' },
  { x: 13.6, y: CH, z: 12.2, w: CW, h: CH, d: CL, rotY: 0, colorKey: 'ochre', stacked: true },

  { x: 10.2, y: 0, z: -4.5, w: CW, h: CH, d: CL, rotY: 0, colorKey: 'olive' },
  { x: 10.2, y: CH, z: -4.2, w: CW, h: CH, d: CL, rotY: 0, colorKey: 'teal', stacked: true },

  { x: 11.4, y: 0, z: -20.0, w: CW, h: CH, d: CL, rotY: 0, colorKey: 'rustRed' },
  { x: 14.5, y: 0, z: -19.6, w: CW, h: CH, d: CL, rotY: 0, colorKey: 'slateBlue' },
  { x: 14.5, y: CH, z: -19.6, w: CW, h: CH, d: CL, rotY: 0, colorKey: 'navy', stacked: true },

  // Mid-lane tactical chokes (crosswise containers)
  { x: -3.6, y: 0, z: 4.5, w: 6.2, h: CH, d: CW, rotY: 0, colorKey: 'ochre' },
  { x: 4.4, y: 0, z: -11.5, w: 6.4, h: CH, d: CW, rotY: 0, colorKey: 'charcoal' },
  { x: -4.2, y: 0, z: -26.5, w: 6.8, h: CH, d: CW, rotY: 0, colorKey: 'rustRed' },
  { x: -4.2, y: CH, z: -26.5, w: 6.8, h: CH, d: CW, rotY: 0, colorKey: 'slateBlue', stacked: true },

  // Far outer west stacks (high backdrop walls)
  { x: -24.5, y: 0, z: 22, w: CW, h: CH, d: CL, rotY: 0, colorKey: 'charcoal' },
  { x: -24.5, y: CH, z: 22, w: CW, h: CH, d: CL, rotY: 0, colorKey: 'rustRed', stacked: true },
  { x: -24.5, y: 0, z: 6, w: CW, h: CH, d: CL, rotY: 0, colorKey: 'slateBlue' },
  { x: -24.5, y: CH, z: 6, w: CW, h: CH, d: CL, rotY: 0, colorKey: 'olive', stacked: true },
  { x: -24.5, y: 0, z: -10, w: CW, h: CH, d: CL, rotY: 0, colorKey: 'rustRed' },
  { x: -24.5, y: CH, z: -10, w: CW, h: CH, d: CL, rotY: 0, colorKey: 'navy', stacked: true },
  { x: -24.5, y: 0, z: -26, w: CW, h: CH, d: CL, rotY: 0, colorKey: 'teal' },
  { x: -24.5, y: CH, z: -26, w: CW, h: CH, d: CL, rotY: 0, colorKey: 'ochre', stacked: true },

  // Far outer east stacks (near quay edge)
  { x: 24.5, y: 0, z: 20, w: CW, h: CH, d: CL, rotY: 0, colorKey: 'navy' },
  { x: 24.5, y: CH, z: 20, w: CW, h: CH, d: CL, rotY: 0, colorKey: 'charcoal', stacked: true },
  { x: 24.5, y: 0, z: 2, w: CW, h: CH, d: CL, rotY: 0, colorKey: 'rustRed' },
  { x: 24.5, y: 0, z: -14, w: CW, h: CH, d: CL, rotY: 0, colorKey: 'olive' },
  { x: 24.5, y: CH, z: -14, w: CW, h: CH, d: CL, rotY: 0, colorKey: 'slateBlue', stacked: true },

  // North horizon block (deep harbor yard wall)
  { x: -16, y: 0, z: -36.5, w: CL, h: CH, d: CW, rotY: 0, colorKey: 'navy' },
  { x: -16, y: CH, z: -36.5, w: CL, h: CH, d: CW, rotY: 0, colorKey: 'rustRed', stacked: true },
  { x: 4, y: 0, z: -38.5, w: CL, h: CH, d: CW, rotY: 0, colorKey: 'teal' },
  { x: 4, y: CH, z: -38.5, w: CL, h: CH, d: CW, rotY: 0, colorKey: 'charcoal', stacked: true },
  { x: 18, y: 0, z: -35.5, w: CL, h: CH, d: CW, rotY: 0, colorKey: 'ochre' },
];

// Low tactical cover: concrete jersey barriers & heavy wooden/steel cargo crates
export const COVER_LAYOUT = [
  { x: 3.4, y: 0, z: 17.5, w: 3.2, h: 1.12, d: 0.78, type: 'barrier' },
  { x: -4.2, y: 0, z: 16.0, w: 3.2, h: 1.12, d: 0.78, type: 'barrier' },
  { x: 3.6, y: 0, z: -1.5, w: 3.2, h: 1.12, d: 0.78, type: 'barrier' },
  { x: -3.2, y: 0, z: -13.0, w: 3.2, h: 1.12, d: 0.78, type: 'barrier' },
  { x: 17.8, y: 0, z: 4.5, w: 2.2, h: 1.35, d: 2.2, type: 'crate' },
  { x: -18.2, y: 0, z: 4.2, w: 2.2, h: 1.35, d: 2.2, type: 'crate' },
  { x: 0.2, y: 0, z: -21.0, w: 3.2, h: 1.12, d: 0.78, type: 'barrier' },
  { x: 18.0, y: 0, z: -11.5, w: 3.2, h: 1.12, d: 0.78, type: 'barrier' },
];

// Harbor floodlight towers & warm sodium / cool halide accents
export const LIGHT_POLES = [
  { x: -7.6, z: 22.0, rotY: Math.PI * 0.15, color: 0xffc67a, height: 11.5 },
  { x: 7.8, z: 8.0, rotY: -Math.PI * 0.82, color: 0x9bd0ff, height: 11.5 },
  { x: -7.8, z: -8.5, rotY: Math.PI * 0.2, color: 0xffbe6b, height: 11.5 },
  { x: 8.0, z: -24.0, rotY: -Math.PI * 0.78, color: 0x99ccff, height: 11.5 },
  { x: -19.5, z: 15.0, rotY: Math.PI * 0.28, color: 0xffb45c, height: 12.0 },
  { x: 19.5, z: -4.0, rotY: -Math.PI * 0.72, color: 0x9ad2ff, height: 12.0 },
];

export const ENEMY_SPAWNS = [
  { x: 0, z: -31 },
  { x: -17, z: -29 },
  { x: 17, z: -28 },
  { x: -18, z: -11 },
  { x: 18, z: -7 },
  { x: -17, z: 9 },
  { x: 18, z: 12 },
  { x: -6, z: -33 },
  { x: 8, z: -32 },
];

export const ARENA_COLLIDERS = [
  ...CONTAINER_LAYOUT.map((c) => ({
    minX: c.x - c.w * 0.5,
    maxX: c.x + c.w * 0.5,
    minY: c.y,
    maxY: c.y + c.h,
    minZ: c.z - c.d * 0.5,
    maxZ: c.z + c.d * 0.5,
    material: 'metal',
  })),
  ...COVER_LAYOUT.map((b) => ({
    minX: b.x - b.w * 0.5,
    maxX: b.x + b.w * 0.5,
    minY: b.y,
    maxY: b.y + b.h,
    minZ: b.z - b.d * 0.5,
    maxZ: b.z + b.d * 0.5,
    material: b.type === 'barrier' ? 'concrete' : 'metal',
  })),
];

// Reusable scratch objects to keep update loops allocation-free
export const SCRATCH = {
  v1: new THREE.Vector3(),
  v2: new THREE.Vector3(),
  v3: new THREE.Vector3(),
  v4: new THREE.Vector3(),
  v5: new THREE.Vector3(),
  v6: new THREE.Vector3(),
  m1: new THREE.Matrix4(),
  m2: new THREE.Matrix4(),
  q1: new THREE.Quaternion(),
  c1: new THREE.Color(),
  ray: new THREE.Ray(),
  box: new THREE.Box3(),
};

/**
 * Zero-allocation 2D circle vs AABB sliding collision in XZ plane.
 * Only checks obstacles intersecting y = [0, 2.2] (ground-level obstacles).
 */
export function resolveCircleAABBs(pos, radius, colliders = ARENA_COLLIDERS) {
  if (pos.x < ARENA.minX + radius) pos.x = ARENA.minX + radius;
  if (pos.x > ARENA.maxX - radius) pos.x = ARENA.maxX - radius;
  if (pos.z < ARENA.minZ + radius) pos.z = ARENA.minZ + radius;
  if (pos.z > ARENA.maxZ - radius) pos.z = ARENA.maxZ - radius;

  const r2 = radius * radius;
  for (let i = 0; i < colliders.length; i++) {
    const b = colliders[i];
    if (b.minY > 2.0) continue; // ignore 2nd-story stacked containers

    const cx = pos.x < b.minX ? b.minX : (pos.x > b.maxX ? b.maxX : pos.x);
    const cz = pos.z < b.minZ ? b.minZ : (pos.z > b.maxZ ? b.maxZ : pos.z);
    const dx = pos.x - cx;
    const dz = pos.z - cz;
    const distSq = dx * dx + dz * dz;

    if (distSq < r2) {
      if (distSq > 1e-8) {
        const dist = Math.sqrt(distSq);
        const push = radius - dist;
        pos.x += (dx / dist) * push;
        pos.z += (dz / dist) * push;
      } else {
        // Center is inside AABB; push out along shortest axis
        const left = pos.x - b.minX;
        const right = b.maxX - pos.x;
        const front = pos.z - b.minZ;
        const back = b.maxZ - pos.z;
        const m = Math.min(left, right, front, back);
        if (m === left) pos.x = b.minX - radius;
        else if (m === right) pos.x = b.maxX + radius;
        else if (m === front) pos.z = b.minZ - radius;
        else pos.z = b.maxZ + radius;
      }
    }
  }
}

/**
 * Zero-allocation 3D segment vs AABB line-of-sight check.
 */
export function hasLineOfSight(from, to, colliders = ARENA_COLLIDERS) {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const dz = to.z - from.z;
  const invX = Math.abs(dx) > 1e-6 ? 1 / dx : 1e9;
  const invY = Math.abs(dy) > 1e-6 ? 1 / dy : 1e9;
  const invZ = Math.abs(dz) > 1e-6 ? 1 / dz : 1e9;

  for (let i = 0; i < colliders.length; i++) {
    const b = colliders[i];
    let t1 = (b.minX - from.x) * invX;
    let t2 = (b.maxX - from.x) * invX;
    let tmin = Math.min(t1, t2);
    let tmax = Math.max(t1, t2);

    t1 = (b.minY - from.y) * invY;
    t2 = (b.maxY - from.y) * invY;
    tmin = Math.max(tmin, Math.min(t1, t2));
    tmax = Math.min(tmax, Math.max(t1, t2));

    t1 = (b.minZ - from.z) * invZ;
    t2 = (b.maxZ - from.z) * invZ;
    tmin = Math.max(tmin, Math.min(t1, t2));
    tmax = Math.min(tmax, Math.max(t1, t2));

    if (tmax >= Math.max(0.01, tmin) && tmin <= 0.99) {
      return false;
    }
  }
  return true;
}
