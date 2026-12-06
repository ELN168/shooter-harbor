import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

import {
  QUALITY_PRESETS,
  WEAPON_CONFIG,
  PLAYER_CONFIG,
} from './config.js';
import { createTexturePack } from './textures.js';
import { createHarborEnvironment } from './environment.js';
import { createRainSystem } from './rain.js';
import { createAudioSystem } from './audio.js';
import { createHUD } from './hud.js';
import { createEnemySystem } from './enemies.js';
import { createWeaponAndControls } from './weapon_controls.js';

// ============================================================================
// CONSTANTS & CINEMATIC POST-PROCESSING SHADER
// ============================================================================
const HIGH_SCORE_STORAGE_KEY = 'harbor_rain_highscore_v1';
const FPS_WINDOW_SIZE = 30;
const AUTO_DOWNGRADE_FPS = 34;
const AUTO_DOWNGRADE_HOLD_SEC = 3.0;
const AUTO_UPGRADE_FPS = 56;
const AUTO_UPGRADE_HOLD_SEC = 8.0;
const AUTO_WARMUP_SEC = 2.5;
const COMBO_DURATION_SEC = 4.5;
const MAX_COMBO = 8;
const WAVE_INTERMISSION_SEC = 3.2;

const QUALITY_ORDER = ['low', 'medium', 'high'];

// Runs after OutputPass in final sRGB space so shadows are never lifted by gamma
const VignetteGrainShader = {
  name: 'HarborVignetteGrainShader',
  uniforms: {
    tDiffuse: { value: null },
    uTime: { value: 0 },
    uVignette: { value: 0.34 },
    uGrain: { value: 0.022 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uTime;
    uniform float uVignette;
    uniform float uGrain;
    varying vec2 vUv;

    float hash12(vec2 p) {
      vec3 p3 = fract(vec3(p.xyx) * 0.1031);
      p3 += dot(p3, p3.yzx + 33.33);
      return fract((p3.x + p3.y) * p3.z);
    }

    void main() {
      vec4 tex = texture2D(tDiffuse, vUv);
      vec3 col = tex.rgb;

      // Subtle cinematic oval vignette
      vec2 centered = (vUv - 0.5) * vec2(1.18, 1.0);
      float distSq = dot(centered, centered);
      float vig = smoothstep(0.18, 0.85, distSq);
      col *= 1.0 - vig * uVignette;

      // Subtle animated wet-lens film grain (attenuated in deep blacks)
      float luma = dot(col, vec3(0.299, 0.587, 0.114));
      float noise = hash12(gl_FragCoord.xy + fract(uTime * 17.31) * 197.0) - 0.5;
      col += noise * uGrain * (0.28 + 0.72 * smoothstep(0.0, 0.25, luma));

      gl_FragColor = vec4(clamp(col, 0.0, 1.0), tex.a);
    }
  `,
};

// ============================================================================
// MODULE-SCOPED SCRATCH OBJECTS (ZERO PER-FRAME ALLOCATIONS)
// ============================================================================
const _playerPos = new THREE.Vector3();
const _lookDir = new THREE.Vector3();
const _bloomSize = new THREE.Vector2(1, 1);

const _statsPayload = {
  health: PLAYER_CONFIG.maxHealth,
  maxHealth: PLAYER_CONFIG.maxHealth,
  ammo: WEAPON_CONFIG.magSize,
  magSize: WEAPON_CONFIG.magSize,
  reloading: false,
  reloadProgress: 0,
  score: 0,
  highScore: 0,
  wave: 0,
  enemiesRemaining: 0,
  combo: 1,
};

const _perfPayload = {
  fps: 60,
  drawCalls: 0,
  triangles: 0,
  qualityMode: 'auto',
  activeQuality: 'high',
};

const _crosshairPayload = {
  spread: WEAPON_CONFIG.spreadHip,
  ads: false,
  reloading: false,
};

const _damagePayload = {
  angleRad: 0,
  amount: 0,
};

const _gameOverPayload = {
  wave: 1,
  score: 0,
  kills: 0,
  headshots: 0,
  accuracy: 0,
};

// ============================================================================
// HELPERS
// ============================================================================
function loadHighScore() {
  try {
    const raw = window.localStorage?.getItem(HIGH_SCORE_STORAGE_KEY);
    const parsed = raw ? parseInt(raw, 10) : 0;
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  } catch {
    return 0;
  }
}

function saveHighScore(value) {
  try {
    window.localStorage?.setItem(HIGH_SCORE_STORAGE_KEY, String(Math.max(0, Math.round(value))));
  } catch {
    // Ignore storage failures in private/restricted browsers
  }
}

function clamp(v, min, max) {
  return v < min ? min : (v > max ? max : v);
}

// ============================================================================
// BOOTSTRAP
// ============================================================================
function initGame() {
  let canvas = document.getElementById('game-canvas');
  if (!canvas) {
    canvas = document.createElement('canvas');
    canvas.id = 'game-canvas';
    document.body.prepend(canvas);
  }

  // ---- 1. Renderer, Scene & First-Person Camera ----
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    powerPreference: 'high-performance',
    alpha: false,
    stencil: false,
  });
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.08;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  const scene = new THREE.Scene();

  const initW = Math.max(1, window.innerWidth || 1280);
  const initH = Math.max(1, window.innerHeight || 720);
  const camera = new THREE.PerspectiveCamera(WEAPON_CONFIG.hipFov, initW / initH, 0.08, 260);
  camera.rotation.order = 'YXZ';
  scene.add(camera);

  // ---- 2. Post-Processing Pipeline (Bloom -> ACES/sRGB Output -> Vignette/Grain) ----
  const composer = new EffectComposer(renderer);
  const renderPass = new RenderPass(scene, camera);
  composer.addPass(renderPass);

  const highPreset = QUALITY_PRESETS.high;
  // Restrained bloom: threshold keeps dark harbor wet surfaces clean while lights & muzzle flash glow
  const bloomPass = new UnrealBloomPass(
    _bloomSize.set(initW, initH),
    highPreset.bloomStrength * 0.88,
    highPreset.bloomRadius,
    Math.max(0.72, highPreset.bloomThreshold)
  );
  composer.addPass(bloomPass);

  const outputPass = new OutputPass();
  composer.addPass(outputPass);

  const vignetteGrainPass = new ShaderPass(VignetteGrainShader);
  composer.addPass(vignetteGrainPass);

  // ---- 3. Core Game State ----
  let gameState = 'title'; // 'title' | 'playing' | 'paused' | 'gameover'
  let qualityMode = 'auto'; // 'auto' | 'high' | 'medium' | 'low'
  let activeQuality = 'high'; // 'high' | 'medium' | 'low'
  let usePostProcessing = true;

  let playerHealth = PLAYER_CONFIG.maxHealth;
  let timeSinceDamage = PLAYER_CONFIG.regenDelay;
  let score = 0;
  let highScore = loadHighScore();
  let wave = 0;
  let combo = 1;
  let comboTimer = 0;
  let waveIntermissionTimer = -1;
  let enemiesRemaining = 0;

  // Combat telemetry (tracked cleanly from weapon_controls update snapshot)
  let totalShotsFired = 0;
  let totalShotsHit = 0;
  let totalKills = 0;
  let totalHeadshots = 0;

  // Subtle camera trauma on player damage
  let damageShake = 0;

  // Lightning -> delayed thunder sync (zero-alloc scalar timer)
  let prevLightning = 0;
  let thunderDelayTimer = -1;
  let pendingThunderIntensity = 0;

  // Pointer lock transition guard (only auto-pause when transitioning locked -> unlocked)
  let wasPointerLocked = false;
  let disposed = false;

  // Adaptive auto-quality rolling FPS buffer (zero-alloc Float32Array)
  const dtRing = new Float32Array(FPS_WINDOW_SIZE);
  dtRing.fill(1 / 60);
  let dtRingIndex = 0;
  let dtRingSum = FPS_WINDOW_SIZE / 60;
  let smoothedFps = 60;
  let perfHudTimer = 0;
  let autoWarmupTimer = AUTO_WARMUP_SEC;
  let lowFpsTimer = 0;
  let highFpsTimer = 0;

  // Forward declarations for callbacks
  let environment = null;
  let rain = null;
  let enemies = null;
  let weapon = null;
  let weaponPivotObj = null;

  // ---- 4. Audio & HUD Subsystems ----
  const audio = createAudioSystem();

  const hud = createHUD({
    onStart() {
      audio.unlock();
      startGame();
    },
    onResume() {
      audio.unlock();
      resumeGame();
    },
    onRestart() {
      audio.unlock();
      startGame();
    },
    onRetry() {
      audio.unlock();
      startGame();
    },
    onPause() {
      pauseGame();
    },
    onQualityChange(mode) {
      setQualityMode(mode);
    },
    onMuteToggle(muted) {
      if (!muted) audio.unlock();
      audio.setMuted(muted);
    },
    onReload() {
      if (gameState === 'playing') {
        weapon?.startReload?.();
      }
    },
    onAdsToggle(active) {
      if (gameState === 'playing') {
        weapon?.setAds?.(active);
      }
    },
  });

  // Start at medium on touch/mobile, high on desktop when in auto mode
  activeQuality = hud.isTouchDevice() ? 'medium' : 'high';

  // ---- 5. Procedural Assets & 3D World Subsystems ----
  const texturePack = createTexturePack(renderer);
  environment = createHarborEnvironment(scene, texturePack, activeQuality);
  rain = createRainSystem(scene, texturePack, activeQuality);
  enemies = createEnemySystem(scene, texturePack, audio);
  weapon = createWeaponAndControls(scene, camera, canvas, texturePack, audio, hud);
  weaponPivotObj = camera.getObjectByName('WeaponPivot');

  // Hide first-person rifle on title overview camera
  if (weaponPivotObj) {
    weaponPivotObj.visible = false;
  }
  weapon.setEnabled(false);

  // ---- 6. Quality & Resize Management ----
  function updateViewportSize() {
    const w = Math.max(1, window.innerWidth || 1280);
    const h = Math.max(1, window.innerHeight || 720);
    const preset = QUALITY_PRESETS[activeQuality] || QUALITY_PRESETS.high;
    const dpr = Math.min(window.devicePixelRatio || 1, preset.pixelRatioCap);

    camera.aspect = w / h;
    camera.updateProjectionMatrix();

    renderer.setPixelRatio(dpr);
    renderer.setSize(w, h, false);

    composer.setPixelRatio(dpr);
    composer.setSize(w, h);

    // Medium tier runs bloom at half resolution to protect mobile / mid-tier GPU fillrate
    const bloomScale = activeQuality === 'medium' ? 0.5 : 1.0;
    const bw = Math.max(1, Math.floor(w * dpr * bloomScale));
    const bh = Math.max(1, Math.floor(h * dpr * bloomScale));
    bloomPass.setSize(bw, bh);
  }

  function applyQualityTier(tierKey) {
    const preset = QUALITY_PRESETS[tierKey] || QUALITY_PRESETS.high;
    activeQuality = preset.key;

    renderer.shadowMap.enabled = Boolean(preset.shadows);
    renderer.shadowMap.needsUpdate = true;

    bloomPass.enabled = Boolean(preset.bloom);
    if (preset.bloom) {
      bloomPass.strength = preset.bloomStrength * 0.88;
      bloomPass.radius = preset.bloomRadius;
      bloomPass.threshold = Math.max(0.72, preset.bloomThreshold);
    }

    vignetteGrainPass.enabled = Boolean(preset.vignetteShader);
    usePostProcessing = Boolean(preset.bloom || preset.vignetteShader);

    updateViewportSize();

    environment.setQuality(activeQuality);
    rain.setQuality(activeQuality);
    enemies.setQuality(activeQuality);
    weapon.setQuality(activeQuality);
    hud.setQualityDisplay(qualityMode, activeQuality);

    autoWarmupTimer = AUTO_WARMUP_SEC;
    lowFpsTimer = 0;
    highFpsTimer = 0;
  }

  function setQualityMode(mode) {
    const norm = typeof mode === 'string' ? mode.toLowerCase() : 'auto';
    if (norm === 'auto') {
      qualityMode = 'auto';
      const initialAutoTier = hud.isTouchDevice() ? 'medium' : 'high';
      applyQualityTier(initialAutoTier);
    } else if (QUALITY_PRESETS[norm]) {
      qualityMode = norm;
      applyQualityTier(norm);
    }
  }

  applyQualityTier(activeQuality);

  // Push initial high score to title badge
  _statsPayload.highScore = highScore;
  hud.updateStats(_statsPayload);

  // ---- 7. Game State Machine & Wave Progression ----
  function syncHudStats(ammoVal, magVal, reloadingVal, reloadProgVal) {
    _statsPayload.health = playerHealth;
    _statsPayload.maxHealth = PLAYER_CONFIG.maxHealth;
    _statsPayload.ammo = ammoVal;
    _statsPayload.magSize = magVal;
    _statsPayload.reloading = reloadingVal;
    _statsPayload.reloadProgress = reloadProgVal;
    _statsPayload.score = score;
    _statsPayload.highScore = highScore;
    _statsPayload.wave = wave;
    _statsPayload.enemiesRemaining = enemiesRemaining;
    _statsPayload.combo = combo;
    hud.updateStats(_statsPayload);
  }

  function beginWave(waveNumber) {
    wave = waveNumber;
    const info = enemies.startWave(waveNumber);
    enemiesRemaining = info.count;
    waveIntermissionTimer = -1;
    audio.playWaveHorn();
    hud.showWaveBanner(info.wave, info.subtitle);
  }

  function startGame() {
    gameState = 'playing';
    playerHealth = PLAYER_CONFIG.maxHealth;
    timeSinceDamage = PLAYER_CONFIG.regenDelay;
    score = 0;
    combo = 1;
    comboTimer = 0;
    wave = 0;
    waveIntermissionTimer = -1;
    enemiesRemaining = 0;
    totalShotsFired = 0;
    totalShotsHit = 0;
    totalKills = 0;
    totalHeadshots = 0;
    damageShake = 0;
    wasPointerLocked = false;

    enemies.reset();
    weapon.reset();
    if (weaponPivotObj) weaponPivotObj.visible = true;
    weapon.setEnabled(true);

    hud.setScreen('playing');
    beginWave(1);
    syncHudStats(WEAPON_CONFIG.magSize, WEAPON_CONFIG.magSize, false, 0);

    if (!hud.isTouchDevice()) {
      weapon.lockPointer();
    }
  }

  function pauseGame() {
    if (gameState !== 'playing') return;
    gameState = 'paused';
    wasPointerLocked = false;
    weapon.setEnabled(false);
    audio.setCombatIntensity(0.08);
    hud.setScreen('paused');
  }

  function resumeGame() {
    if (gameState !== 'paused') return;
    gameState = 'playing';
    wasPointerLocked = false;
    weapon.setEnabled(true);
    hud.setScreen('playing');
    if (!hud.isTouchDevice()) {
      weapon.lockPointer();
    }
  }

  function triggerGameOver() {
    if (gameState === 'gameover') return;
    gameState = 'gameover';
    wasPointerLocked = false;
    weapon.setEnabled(false);
    audio.setCombatIntensity(0.05);

    if (score > highScore) {
      highScore = score;
      saveHighScore(highScore);
    }

    const accuracyPct = totalShotsFired > 0 ? (totalShotsHit / totalShotsFired) * 100 : 0;
    _gameOverPayload.wave = Math.max(1, wave);
    _gameOverPayload.score = score;
    _gameOverPayload.kills = totalKills;
    _gameOverPayload.headshots = totalHeadshots;
    _gameOverPayload.accuracy = accuracyPct;

    syncHudStats(_statsPayload.ammo, _statsPayload.magSize, false, 0);
    hud.showGameOver(_gameOverPayload);
  }

  // Called by enemies.update() when an enemy tracer strikes the player
  function handlePlayerHit(damage, sourcePos) {
    if (gameState !== 'playing') return;
    const dmg = typeof damage === 'number' && Number.isFinite(damage) ? damage : 8;

    playerHealth = Math.max(0, playerHealth - dmg);
    timeSinceDamage = 0;
    damageShake = Math.min(1, damageShake + 0.55);

    audio.playPlayerHit();

    // Compute attacker direction relative to player's facing yaw for directional HUD arc
    let angleRad = 0;
    if (sourcePos) {
      weapon.getPlayerPos(_playerPos);
      const dx = sourcePos.x - _playerPos.x;
      const dz = sourcePos.z - _playerPos.z;
      const yaw = weapon.getYaw();
      const sinY = Math.sin(yaw);
      const cosY = Math.cos(yaw);
      // Forward = (-sinY, -cosY), Right = (cosY, -sinY)
      const fwdDot = dx * (-sinY) + dz * (-cosY);
      const rightDot = dx * cosY + dz * (-sinY);
      angleRad = Math.atan2(rightDot, fwdDot);
    }

    _damagePayload.angleRad = angleRad;
    _damagePayload.amount = dmg;
    hud.showDamage(_damagePayload);

    if (playerHealth <= 0) {
      triggerGameOver();
    }
  }

  // ---- 8. Global Event Listeners (Audio Unlock, Pause, Resize, Visibility) ----
  function onFirstUserGesture() {
    audio.unlock();
  }
  window.addEventListener('pointerdown', onFirstUserGesture, { once: true, passive: true });
  window.addEventListener('touchstart', onFirstUserGesture, { once: true, passive: true });
  window.addEventListener('keydown', onFirstUserGesture, { once: true, passive: true });

  function onPointerLockChange() {
    const lockedNow = document.pointerLockElement === canvas;
    if (gameState === 'playing' && wasPointerLocked && !lockedNow && !hud.isTouchDevice()) {
      pauseGame();
    }
    wasPointerLocked = lockedNow;
  }

  function onGlobalKeyDown(e) {
    if (e.code === 'Escape' || e.code === 'KeyP') {
      if (gameState === 'playing') {
        e.preventDefault();
        pauseGame();
      } else if (gameState === 'paused' && e.code === 'KeyP') {
        e.preventDefault();
        resumeGame();
      }
    }
  }

  function onVisibilityChange() {
    if (document.hidden && gameState === 'playing') {
      pauseGame();
    }
  }

  function onResize() {
    updateViewportSize();
  }

  document.addEventListener('pointerlockchange', onPointerLockChange);
  window.addEventListener('keydown', onGlobalKeyDown);
  document.addEventListener('visibilitychange', onVisibilityChange);
  window.addEventListener('resize', onResize);
  window.addEventListener('orientationchange', onResize);

  // ---- 9. Title Screen Cinematic Harbor Camera ----
  function updateTitleCamera(elapsed) {
    // Slow dramatic glide down the rain-slicked container avenue toward the gantry cranes
    const t = elapsed * 0.14;
    const cx = Math.sin(t) * 5.2;
    const cy = 4.6 + Math.sin(t * 1.4) * 0.45;
    const cz = 29.0 + Math.cos(t * 0.8) * 3.8;
    camera.position.set(cx, cy, cz);
    camera.lookAt(Math.sin(t * 0.7) * 2.5, 2.6, -18.0);
    _playerPos.copy(camera.position);
    camera.getWorldDirection(_lookDir);
  }

  // ---- 10. Adaptive Auto-Quality & Telemetry ----
  function updatePerformanceAndAutoQuality(rawDt) {
    const clampedFrameDt = clamp(rawDt, 0.004, 0.25);
    dtRingSum -= dtRing[dtRingIndex];
    dtRing[dtRingIndex] = clampedFrameDt;
    dtRingSum += clampedFrameDt;
    dtRingIndex = (dtRingIndex + 1) % FPS_WINDOW_SIZE;

    const avgDt = dtRingSum / FPS_WINDOW_SIZE;
    smoothedFps = avgDt > 1e-4 ? (1 / avgDt) : 60;

    perfHudTimer += rawDt;
    if (perfHudTimer >= 0.25) {
      perfHudTimer = 0;
      _perfPayload.fps = smoothedFps;
      _perfPayload.drawCalls = renderer.info.render.calls;
      _perfPayload.triangles = renderer.info.render.triangles;
      _perfPayload.qualityMode = qualityMode;
      _perfPayload.activeQuality = activeQuality;
      hud.updatePerf(_perfPayload);
    }

    if (qualityMode !== 'auto' || gameState !== 'playing') return;

    if (autoWarmupTimer > 0) {
      autoWarmupTimer -= rawDt;
      return;
    }

    const tierIdx = QUALITY_ORDER.indexOf(activeQuality);
    if (smoothedFps < AUTO_DOWNGRADE_FPS) {
      lowFpsTimer += rawDt;
      highFpsTimer = 0;
      if (lowFpsTimer >= AUTO_DOWNGRADE_HOLD_SEC && tierIdx > 0) {
        applyQualityTier(QUALITY_ORDER[tierIdx - 1]);
      }
    } else if (smoothedFps > AUTO_UPGRADE_FPS) {
      highFpsTimer += rawDt;
      lowFpsTimer = 0;
      if (highFpsTimer >= AUTO_UPGRADE_HOLD_SEC && tierIdx < QUALITY_ORDER.length - 1) {
        applyQualityTier(QUALITY_ORDER[tierIdx + 1]);
      }
    } else {
      lowFpsTimer = Math.max(0, lowFpsTimer - rawDt * 0.5);
      highFpsTimer = Math.max(0, highFpsTimer - rawDt * 0.5);
    }
  }

  // ---- 11. Main Animation Loop (requestAnimationFrame, Zero-Alloc) ----
  let rafId = 0;
  let lastTimestamp = 0;
  let elapsed = 0;

  function tick(nowMs) {
    if (disposed) return;
    rafId = window.requestAnimationFrame(tick);

    if (lastTimestamp === 0) {
      lastTimestamp = nowMs;
    }
    const rawDt = Math.max(0, (nowMs - lastTimestamp) * 0.001);
    lastTimestamp = nowMs;
    const dt = Math.min(rawDt, 0.05);

    updatePerformanceAndAutoQuality(rawDt);

    if (gameState !== 'paused') {
      elapsed += dt;
    }

    if (gameState === 'title') {
      updateTitleCamera(elapsed);
      environment.update(dt, elapsed, _playerPos);
      const lightning = environment.getLightningIntensity();
      rain.setLightningFlash(lightning);
      rain.update(dt, elapsed, _playerPos, _lookDir);
      audio.setCombatIntensity(0);
    } else if (gameState === 'playing') {
      // 1) Update first-person controls, weapon recoil/reload, raycast combat & pooled VFX
      const wState = weapon.update(dt, elapsed, enemies, environment.worldHitMeshes);
      totalShotsFired = wState.shotsFired;
      totalShotsHit = wState.shotsHit;
      totalHeadshots = wState.headshots;
      totalKills = wState.kills;

      // 2) Combo & scoring
      if (comboTimer > 0) {
        comboTimer -= dt;
        if (comboTimer <= 0) {
          comboTimer = 0;
          combo = 1;
        }
      }
      if (wState.killedThisFrame) {
        combo = comboTimer > 0 ? Math.min(MAX_COMBO, combo + 1) : 1;
        comboTimer = COMBO_DURATION_SEC;
      }
      if (wState.pointsEarned > 0) {
        score += Math.round(wState.pointsEarned * combo);
        if (score > highScore) {
          highScore = score;
          saveHighScore(highScore);
        }
      }

      // 3) Read live player position & look direction (zero-alloc)
      weapon.getPlayerPos(_playerPos);
      weapon.getLookDir(_lookDir);

      // Subtle camera flinch decay when damaged
      if (damageShake > 0.001) {
        damageShake = Math.max(0, damageShake - dt * 4.5);
        camera.rotation.z += Math.sin(elapsed * 58) * 0.022 * damageShake;
      }

      // 4) Update harbor environment, lightning -> rain & delayed thunder
      environment.update(dt, elapsed, _playerPos);
      const lightning = environment.getLightningIntensity();
      rain.setLightningFlash(lightning);
      rain.update(dt, elapsed, _playerPos, _lookDir);

      if (lightning > 0.35 && prevLightning <= 0.35 && thunderDelayTimer < 0) {
        thunderDelayTimer = 0.55 + Math.random() * 0.85;
        pendingThunderIntensity = 0.6 + Math.random() * 0.4;
      }
      prevLightning = lightning;

      if (thunderDelayTimer >= 0) {
        thunderDelayTimer -= dt;
        if (thunderDelayTimer <= 0) {
          thunderDelayTimer = -1;
          audio.playThunder(pendingThunderIntensity);
        }
      }

      // 5) Update enemy AI, tracers & wave progression
      const eStatus = enemies.update(dt, elapsed, _playerPos, handlePlayerHit);
      enemiesRemaining = eStatus.activeCount + eStatus.remainingToSpawn;

      if (gameState === 'playing') {
        if (eStatus.waveCleared) {
          if (waveIntermissionTimer < 0) {
            waveIntermissionTimer = WAVE_INTERMISSION_SEC;
            // Wave clear tactical bonus + partial armor recovery
            score += wave * 150;
            if (score > highScore) {
              highScore = score;
              saveHighScore(highScore);
            }
            playerHealth = Math.min(PLAYER_CONFIG.maxHealth, playerHealth + 20);
          } else {
            waveIntermissionTimer -= dt;
            if (waveIntermissionTimer <= 0) {
              beginWave(wave + 1);
            }
          }
        }

        // 6) Delayed out-of-combat armor/health regeneration
        timeSinceDamage += dt;
        if (timeSinceDamage >= PLAYER_CONFIG.regenDelay && playerHealth < PLAYER_CONFIG.maxHealth) {
          playerHealth = Math.min(PLAYER_CONFIG.maxHealth, playerHealth + PLAYER_CONFIG.regenRate * dt);
        }

        // 7) Modulate atmospheric combat intensity audio
        const lowHpBias = playerHealth < 40 ? 0.25 : 0;
        const intensity = clamp(eStatus.activeCount / 7 + lowHpBias, 0.1, 1.0);
        audio.setCombatIntensity(intensity);

        // 8) Push zero-alloc HUD stats & dynamic crosshair updates
        syncHudStats(wState.ammo, wState.magSize, wState.reloading, wState.reloadProgress);
        _crosshairPayload.spread = wState.spread;
        _crosshairPayload.ads = wState.ads;
        _crosshairPayload.reloading = wState.reloading;
        hud.updateCrosshair(_crosshairPayload);
      }
    } else if (gameState === 'gameover') {
      // Keep rain, storm atmosphere & falling enemy corpses alive behind KIA screen
      weapon.getPlayerPos(_playerPos);
      weapon.getLookDir(_lookDir);
      environment.update(dt, elapsed, _playerPos);
      const lightning = environment.getLightningIntensity();
      rain.setLightningFlash(lightning);
      rain.update(dt, elapsed, _playerPos, _lookDir);
      enemies.update(dt, elapsed, _playerPos, null);
    }

    // ---- Render Frame ----
    if (usePostProcessing) {
      vignetteGrainPass.uniforms.uTime.value = elapsed;
      composer.render();
    } else {
      renderer.render(scene, camera);
    }
  }

  rafId = window.requestAnimationFrame(tick);

  // ---- 12. Clean Teardown ----
  function dispose() {
    if (disposed) return;
    disposed = true;
    if (rafId) window.cancelAnimationFrame(rafId);

    document.removeEventListener('pointerlockchange', onPointerLockChange);
    window.removeEventListener('keydown', onGlobalKeyDown);
    document.removeEventListener('visibilitychange', onVisibilityChange);
    window.removeEventListener('resize', onResize);
    window.removeEventListener('orientationchange', onResize);

    weapon.dispose();
    enemies.dispose();
    rain.dispose();
    environment.dispose();
    texturePack.dispose();
    audio.dispose();

    bloomPass.dispose?.();
    outputPass.dispose?.();
    vignetteGrainPass.dispose?.();
    composer.dispose?.();
    renderer.dispose();
  }

  window.addEventListener('beforeunload', dispose);

  // Lightweight debug/QA handle matching SPEC.md hooks (zero hot-loop overhead)
  window.__HARBOR_RAIN__ = {
    startGame,
    pauseGame,
    resumeGame,
    setQuality: setQualityMode,
    setPose: (x, z, yaw, pitch) => weapon.setPose(x, z, yaw, pitch),
    triggerFireOnce: () => weapon.triggerFireOnce(),
    getEnemies: () => enemies.getActiveEnemiesInfo(),
    getRainStats: () => rain.getStats(),
    getState: () => ({
      gameState,
      qualityMode,
      activeQuality,
      wave,
      score,
      highScore,
      health: playerHealth,
      enemiesRemaining,
      fps: Math.round(smoothedFps),
      drawCalls: renderer.info.render.calls,
    }),
  };
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initGame, { once: true });
} else {
  initGame();
}
