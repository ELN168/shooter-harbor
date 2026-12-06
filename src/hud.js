import { WEAPON_CONFIG } from './config.js';

const RELOAD_RING_CIRC = 2 * Math.PI * 19; // r="19" -> ~119.38
const JOYSTICK_MAX_RADIUS = 44;
const JOYSTICK_DEADZONE = 0.12;
const MAX_KILL_FEED = 4;

const QUALITY_LABELS = {
  auto: 'AUTO',
  high: 'HIGH',
  medium: 'MED',
  low: 'LOW',
};

/**
 * Creates and manages the AAA Tactical HUD, Overlays, and Multi-Touch Controls.
 * Implements the full SPEC.md contract with DOM-minimal, zero-allocation hot updates.
 *
 * Touch coordinate conventions:
 *  - moveX: -1 (left) to +1 (right)
 *  - moveY: +1 (forward / stick pushed up) to -1 (backward / stick pushed down)
 *  - lookDeltaX / lookDeltaY: screen-pixel deltas (+X right, +Y down), matching MouseEvent.movementX/Y
 */
export function createHUD(callbacks = {}) {
  const cb = callbacks || {};

  // ---- Cached DOM references ----
  const body = document.body;
  const screenTitleEl = document.getElementById('screen-title');
  const screenPauseEl = document.getElementById('screen-pause');
  const screenGameOverEl = document.getElementById('screen-gameover');

  const crosshairEl = document.getElementById('crosshair');
  const chReloadProgressEl = document.getElementById('ch-reload-progress');
  const hitmarkerEl = document.getElementById('hitmarker');
  const damageVignetteEl = document.getElementById('damage-vignette');
  const damageArcWrapEl = document.getElementById('damage-arc-wrap');
  const damageArcRotatorEl = document.getElementById('damage-arc-rotator');

  // Top-left
  const hudWaveEl = document.getElementById('hud-wave');
  const hudHostilesEl = document.getElementById('hud-hostiles');
  const hudScoreEl = document.getElementById('hud-score');
  const hudComboWrapEl = document.getElementById('hud-combo-wrap');
  const hudComboEl = document.getElementById('hud-combo');

  // Top-center
  const waveBannerEl = document.getElementById('wave-banner');
  const waveBannerTitleEl = document.getElementById('wave-banner-title');
  const waveBannerSubEl = document.getElementById('wave-banner-sub');
  const killFeedEl = document.getElementById('kill-feed');

  // Top-right
  const perfFpsEl = document.getElementById('perf-fps');
  const perfDcEl = document.getElementById('perf-dc');
  const perfTierEl = document.getElementById('perf-tier');
  const btnMuteEl = document.getElementById('btn-mute');
  const btnPauseEl = document.getElementById('btn-pause');

  // Bottom-left
  const healthPanelEl = document.getElementById('health-panel');
  const hudHpEl = document.getElementById('hud-hp');
  const healthFillEl = document.getElementById('health-fill');
  const healthTrailEl = document.getElementById('health-trail');

  // Bottom-right
  const weaponPanelEl = document.getElementById('weapon-panel');
  const hudAmmoEl = document.getElementById('hud-ammo');
  const ammoPipsEl = document.getElementById('ammo-pips');
  const reloadLabelEl = document.getElementById('reload-label');
  const reloadBarFillEl = document.getElementById('reload-bar-fill');

  // Overlays & buttons
  const btnStartEl = document.getElementById('btn-start');
  const btnResumeEl = document.getElementById('btn-resume');
  const btnRestartEl = document.getElementById('btn-restart');
  const btnRetryEl = document.getElementById('btn-retry');
  const btnPauseMuteEl = document.getElementById('btn-pause-mute');
  const pauseMuteLabelEl = document.getElementById('pause-mute-label');
  const titleHighScoreWrapEl = document.getElementById('title-highscore-wrap');
  const titleHighScoreEl = document.getElementById('title-highscore');

  // Game Over stats
  const goWaveEl = document.getElementById('go-wave');
  const goScoreEl = document.getElementById('go-score');
  const goKillsEl = document.getElementById('go-kills');
  const goHeadshotsEl = document.getElementById('go-headshots');
  const goAccuracyEl = document.getElementById('go-accuracy');

  // Touch Controls
  const touchMoveZoneEl = document.getElementById('touch-move-zone');
  const touchMoveBaseEl = document.getElementById('touch-move-base');
  const touchMoveKnobEl = document.getElementById('touch-move-knob');
  const touchLookZoneEl = document.getElementById('touch-look-zone');
  const btnTouchFireEl = document.getElementById('btn-touch-fire');
  const btnTouchAdsEl = document.getElementById('btn-touch-ads');
  const btnTouchReloadEl = document.getElementById('btn-touch-reload');

  const qualityButtons = Array.from(document.querySelectorAll('.q-btn[data-quality]'));

  // ---- Internal state ----
  let currentScreen = 'title';
  let isMutedState = false;
  let touchDetected = Boolean(
    (typeof navigator !== 'undefined' && navigator.maxTouchPoints > 0) ||
    (typeof window !== 'undefined' && ('ontouchstart' in window || window.matchMedia?.('(pointer: coarse)').matches))
  );
  if (touchDetected) {
    body.classList.add('touch-active');
  }

  // Zero-alloc live touch input state
  const touchInput = {
    moveX: 0,
    moveY: 0,
    lookDeltaX: 0,
    lookDeltaY: 0,
    firing: false,
    ads: false,
  };
  const lookOutScratch = { x: 0, y: 0 };

  // Cached values to prevent redundant DOM mutations
  let lastHealth = -1;
  let lastMaxHealth = -1;
  let lastHealthBand = '';
  let lastAmmo = -1;
  let lastMagSize = 0;
  let lastAmmoBand = '';
  let lastReloading = false;
  let lastReloadPct = -1;
  let lastScore = -1;
  let lastHighScore = 0;
  let lastWave = -1;
  let lastEnemies = -1;
  let lastCombo = -1;

  let lastFps = -1;
  let lastDrawCalls = -1;
  let lastQualityMode = '';
  let lastActiveQuality = '';

  let lastSpreadPx = -1;
  let lastCrosshairAds = false;
  let lastCrosshairReloading = false;

  // Pre-allocated magazine pip DOM elements
  let ammoPipEls = [];

  function buildAmmoPips(magSize) {
    const count = Math.max(1, magSize | 0);
    if (count === lastMagSize && ammoPipEls.length === count) return;
    lastMagSize = count;
    if (!ammoPipsEl) return;

    ammoPipsEl.textContent = '';
    ammoPipsEl.style.gridTemplateColumns = `repeat(${count}, 1fr)`;
    const frag = document.createDocumentFragment();
    const list = new Array(count);
    for (let i = 0; i < count; i++) {
      const pip = document.createElement('span');
      pip.className = 'ammo-pip';
      frag.appendChild(pip);
      list[i] = pip;
    }
    ammoPipsEl.appendChild(frag);
    ammoPipEls = list;
  }

  buildAmmoPips(WEAPON_CONFIG.magSize || 30);

  // Timers for transient HUD FX
  let hitmarkerTimer = 0;
  let damageFlashTimer = 0;
  let damageArcTimer = 0;
  let waveBannerTimer = 0;
  let reloadBtnTimer = 0;

  // ---- Screen Management ----
  function setScreen(state) {
    const next = state === 'playing' || state === 'paused' || state === 'gameover' ? state : 'title';
    currentScreen = next;

    body.dataset.screen = next;
    body.classList.toggle('screen-title', next === 'title');
    body.classList.toggle('screen-playing', next === 'playing');
    body.classList.toggle('screen-paused', next === 'paused');
    body.classList.toggle('screen-gameover', next === 'gameover');

    if (screenTitleEl) screenTitleEl.classList.toggle('hidden', next !== 'title');
    if (screenPauseEl) screenPauseEl.classList.toggle('hidden', next !== 'paused');
    if (screenGameOverEl) screenGameOverEl.classList.toggle('hidden', next !== 'gameover');

    if (next !== 'playing') {
      resetTouchControls();
    }
  }

  // ---- Stats Update (DOM-minimal, zero allocations) ----
  function updateStats(stats) {
    if (!stats) return;

    // Health
    if (stats.health !== undefined || stats.maxHealth !== undefined) {
      const maxHp = Math.max(1, Math.round(stats.maxHealth ?? (lastMaxHealth > 0 ? lastMaxHealth : 100)));
      const hp = Math.max(0, Math.min(maxHp, Math.round(stats.health ?? lastHealth)));
      if (hp !== lastHealth || maxHp !== lastMaxHealth) {
        lastHealth = hp;
        lastMaxHealth = maxHp;
        const ratio = hp / maxHp;
        if (hudHpEl) hudHpEl.textContent = String(hp);
        if (healthFillEl) healthFillEl.style.transform = `scaleX(${ratio.toFixed(4)})`;
        if (healthTrailEl) healthTrailEl.style.transform = `scaleX(${ratio.toFixed(4)})`;

        const band = ratio <= 0.3 ? 'low' : (ratio <= 0.55 ? 'mid' : 'high');
        if (band !== lastHealthBand) {
          lastHealthBand = band;
          if (healthPanelEl) {
            healthPanelEl.classList.toggle('low-hp', band === 'low');
            healthPanelEl.classList.toggle('mid-hp', band === 'mid');
          }
          if (damageVignetteEl) {
            damageVignetteEl.classList.toggle('low-hp-pulse', band === 'low' && hp > 0);
          }
        }
      }
    }

    // Magazine size & Ammo
    const magSize = Math.max(1, (stats.magSize ?? (lastMagSize || WEAPON_CONFIG.magSize || 30)) | 0);
    if (magSize !== lastMagSize) {
      buildAmmoPips(magSize);
      lastAmmo = -1;
    }

    if (stats.ammo !== undefined) {
      const ammo = Math.max(0, Math.min(magSize, stats.ammo | 0));
      if (ammo !== lastAmmo) {
        const prevAmmo = lastAmmo < 0 ? magSize : lastAmmo;
        lastAmmo = ammo;
        if (hudAmmoEl) hudAmmoEl.textContent = String(ammo);

        // Toggle only changed magazine pips
        const lo = Math.min(prevAmmo, ammo);
        const hi = Math.max(prevAmmo, ammo);
        for (let i = lo; i < hi && i < ammoPipEls.length; i++) {
          ammoPipEls[i].classList.toggle('spent', i >= ammo);
        }

        const lowThresh = Math.max(1, Math.ceil(magSize * 0.25));
        const ammoBand = ammo === 0 ? 'empty' : (ammo <= lowThresh ? 'low' : 'ok');
        if (ammoBand !== lastAmmoBand) {
          lastAmmoBand = ammoBand;
          if (weaponPanelEl) {
            weaponPanelEl.classList.toggle('empty-ammo', ammoBand === 'empty');
            weaponPanelEl.classList.toggle('low-ammo', ammoBand === 'low');
          }
          if (!lastReloading && reloadLabelEl) {
            reloadLabelEl.textContent = ammoBand === 'empty'
              ? 'MAG EMPTY — [R]'
              : (ammoBand === 'low' ? 'LOW AMMO — [R]' : '[R] RELOAD');
          }
        }
      }
    }

    // Reloading status & progress
    if (stats.reloading !== undefined || stats.reloadProgress !== undefined) {
      const reloading = Boolean(stats.reloading);
      const progress = reloading ? Math.max(0, Math.min(1, stats.reloadProgress || 0)) : 0;
      const pct = Math.round(progress * 100);

      if (reloading !== lastReloading) {
        lastReloading = reloading;
        if (weaponPanelEl) weaponPanelEl.classList.toggle('reloading', reloading);
        if (reloadLabelEl) {
          if (reloading) {
            reloadLabelEl.textContent = 'RELOADING...';
          } else {
            reloadLabelEl.textContent = lastAmmoBand === 'empty'
              ? 'MAG EMPTY — [R]'
              : (lastAmmoBand === 'low' ? 'LOW AMMO — [R]' : '[R] RELOAD');
          }
        }
      }

      if (pct !== lastReloadPct) {
        lastReloadPct = pct;
        const frac = pct * 0.01;
        if (reloadBarFillEl) reloadBarFillEl.style.transform = `scaleX(${frac.toFixed(3)})`;
        if (chReloadProgressEl) {
          chReloadProgressEl.style.strokeDashoffset = (RELOAD_RING_CIRC * (1 - frac)).toFixed(2);
        }
      }
    }

    // Score
    if (stats.score !== undefined) {
      const score = Math.max(0, Math.round(stats.score));
      if (score !== lastScore) {
        lastScore = score;
        if (hudScoreEl) hudScoreEl.textContent = score.toLocaleString('en-US');
      }
    }

    // High Score (title badge)
    if (stats.highScore !== undefined) {
      const hs = Math.max(0, Math.round(stats.highScore));
      if (hs !== lastHighScore) {
        lastHighScore = hs;
        if (titleHighScoreEl) titleHighScoreEl.textContent = hs.toLocaleString('en-US');
        if (titleHighScoreWrapEl) titleHighScoreWrapEl.classList.toggle('hidden', hs <= 0);
      }
    }

    // Wave
    if (stats.wave !== undefined) {
      const wave = Math.max(0, stats.wave | 0);
      if (wave !== lastWave) {
        lastWave = wave;
        if (hudWaveEl) hudWaveEl.textContent = wave < 10 ? `0${wave}` : String(wave);
      }
    }

    // Enemies Remaining
    if (stats.enemiesRemaining !== undefined) {
      const rem = Math.max(0, stats.enemiesRemaining | 0);
      if (rem !== lastEnemies) {
        lastEnemies = rem;
        if (hudHostilesEl) hudHostilesEl.textContent = rem < 10 ? `0${rem}` : String(rem);
      }
    }

    // Combo Multiplier
    if (stats.combo !== undefined) {
      const combo = Math.max(0, Math.round(stats.combo * 10) / 10);
      if (combo !== lastCombo) {
        lastCombo = combo;
        if (hudComboWrapEl) hudComboWrapEl.classList.toggle('hidden', combo <= 1);
        if (hudComboEl && combo > 1) {
          hudComboEl.textContent = Number.isInteger(combo) ? `x${combo}` : `x${combo.toFixed(1)}`;
        }
      }
    }
  }

  // ---- Quality Display & Telemetry ----
  function setQualityDisplay(mode, activeTier) {
    const normMode = (mode || 'auto').toLowerCase();
    const normTier = (activeTier || (normMode === 'auto' ? lastActiveQuality || 'high' : normMode)).toLowerCase();

    if (normMode !== lastQualityMode) {
      lastQualityMode = normMode;
      for (let i = 0; i < qualityButtons.length; i++) {
        const btn = qualityButtons[i];
        btn.classList.toggle('active', btn.dataset.quality === normMode);
      }
    }

    if (normTier !== lastActiveQuality || perfTierEl) {
      const tierChanged = normTier !== lastActiveQuality;
      lastActiveQuality = normTier;
      if (tierChanged) {
        body.classList.toggle('low-quality', normTier === 'low');
      }
      if (perfTierEl) {
        const tierLabel = QUALITY_LABELS[normTier] || normTier.toUpperCase();
        const text = normMode === 'auto' ? `AUTO·${tierLabel}` : tierLabel;
        if (perfTierEl.textContent !== text) {
          perfTierEl.textContent = text;
        }
      }
    }
  }

  function updatePerf(perf) {
    if (!perf) return;

    if (perf.fps !== undefined) {
      const fps = Math.max(0, Math.round(perf.fps));
      if (fps !== lastFps) {
        lastFps = fps;
        if (perfFpsEl) perfFpsEl.textContent = String(fps);
      }
    }

    if (perf.drawCalls !== undefined) {
      const dc = Math.max(0, perf.drawCalls | 0);
      if (dc !== lastDrawCalls) {
        lastDrawCalls = dc;
        if (perfDcEl) perfDcEl.textContent = String(dc);
      }
    }

    if (perf.qualityMode !== undefined || perf.activeQuality !== undefined) {
      const mode = perf.qualityMode !== undefined ? String(perf.qualityMode).toLowerCase() : (lastQualityMode || 'auto');
      const active = perf.activeQuality !== undefined ? String(perf.activeQuality).toLowerCase() : (lastActiveQuality || 'high');
      if (mode !== lastQualityMode || active !== lastActiveQuality) {
        setQualityDisplay(mode, active);
      }
    }
  }

  // ---- Dynamic Crosshair ----
  function updateCrosshair(state) {
    if (!state || !crosshairEl) return;

    const ads = Boolean(state.ads);
    const reloading = Boolean(state.reloading);

    // Convert angular spread (radians) to crisp pixel gap
    const rawSpread = typeof state.spread === 'number' ? state.spread : (ads ? 0.005 : 0.018);
    const spreadPx = Math.round(Math.max(4, Math.min(46, (ads ? 3 : 6) + rawSpread * 560)));

    if (spreadPx !== lastSpreadPx) {
      lastSpreadPx = spreadPx;
      crosshairEl.style.setProperty('--spread', `${spreadPx}px`);
    }

    if (ads !== lastCrosshairAds) {
      lastCrosshairAds = ads;
      crosshairEl.classList.toggle('ads', ads);
      touchInput.ads = ads;
      if (btnTouchAdsEl) btnTouchAdsEl.classList.toggle('active', ads);
    }

    if (reloading !== lastCrosshairReloading) {
      lastCrosshairReloading = reloading;
      crosshairEl.classList.toggle('reloading', reloading);
    }
  }

  // ---- Hitmarker ----
  function showHitmarker(opts = {}) {
    if (!hitmarkerEl) return;
    const headshot = Boolean(opts && opts.headshot);
    const kill = Boolean(opts && opts.kill);

    if (hitmarkerTimer) clearTimeout(hitmarkerTimer);

    hitmarkerEl.classList.remove('active', 'hit-headshot', 'hit-kill');
    if (headshot) hitmarkerEl.classList.add('hit-headshot');
    if (kill) hitmarkerEl.classList.add('hit-kill');
    hitmarkerEl.classList.add('active');

    hitmarkerTimer = setTimeout(() => {
      hitmarkerEl.classList.remove('active');
      hitmarkerTimer = 0;
    }, kill ? 190 : 120);
  }

  // ---- Directional Damage Arc & Vignette Pulse ----
  function showDamage(opts = {}) {
    const angleRad = typeof opts?.angleRad === 'number' ? opts.angleRad : 0;
    const amount = typeof opts?.amount === 'number' ? opts.amount : 18;
    const intensity = Math.max(0.38, Math.min(0.96, amount / 32));

    if (damageArcRotatorEl && damageArcWrapEl) {
      damageArcRotatorEl.style.transform = `translate(-50%, -50%) rotate(${angleRad.toFixed(3)}rad)`;
      damageArcWrapEl.style.setProperty('--arc-opacity', intensity.toFixed(2));
      damageArcWrapEl.classList.add('visible');

      if (damageArcTimer) clearTimeout(damageArcTimer);
      damageArcTimer = setTimeout(() => {
        damageArcWrapEl.classList.remove('visible');
        damageArcTimer = 0;
      }, 420);
    }

    if (damageVignetteEl) {
      damageVignetteEl.style.setProperty('--dmg-intensity', intensity.toFixed(2));
      damageVignetteEl.classList.add('hit-flash');

      if (damageFlashTimer) clearTimeout(damageFlashTimer);
      damageFlashTimer = setTimeout(() => {
        damageVignetteEl.classList.remove('hit-flash');
        damageFlashTimer = 0;
      }, 150);
    }
  }

  // ---- Kill Feed ----
  function pushKillFeed(text, isHeadshot = false) {
    if (!killFeedEl || !text) return;

    while (killFeedEl.children.length >= MAX_KILL_FEED) {
      killFeedEl.removeChild(killFeedEl.firstElementChild);
    }

    const row = document.createElement('div');
    row.className = isHeadshot ? 'kill-feed-item headshot' : 'kill-feed-item';

    if (isHeadshot) {
      const badge = document.createElement('span');
      badge.className = 'kf-badge';
      badge.textContent = 'HS';
      row.appendChild(badge);
    }

    const label = document.createElement('span');
    label.textContent = String(text);
    row.appendChild(label);

    killFeedEl.appendChild(row);

    setTimeout(() => {
      row.classList.add('fading');
      setTimeout(() => {
        if (row.parentNode === killFeedEl) {
          killFeedEl.removeChild(row);
        }
      }, 360);
    }, 3200);
  }

  // ---- Wave Incoming Banner ----
  function showWaveBanner(waveNumber, subtitle = '') {
    if (!waveBannerEl) return;
    const w = Math.max(1, waveNumber | 0);
    if (waveBannerTitleEl) {
      waveBannerTitleEl.textContent = `WAVE ${w < 10 ? `0${w}` : w}`;
    }
    if (waveBannerSubEl) {
      waveBannerSubEl.textContent = subtitle || 'HOSTILES ADVANCING ON QUAY';
    }

    waveBannerEl.classList.add('visible');
    if (waveBannerTimer) clearTimeout(waveBannerTimer);
    waveBannerTimer = setTimeout(() => {
      waveBannerEl.classList.remove('visible');
      waveBannerTimer = 0;
    }, 3100);
  }

  // ---- Game Over Screen ----
  function showGameOver(summary = {}) {
    const wave = Math.max(1, (summary.wave ?? (lastWave > 0 ? lastWave : 1)) | 0);
    const score = Math.max(0, Math.round(summary.score ?? Math.max(0, lastScore)));
    const kills = Math.max(0, (summary.kills ?? 0) | 0);
    const headshots = Math.max(0, (summary.headshots ?? 0) | 0);

    let accText = '0%';
    if (typeof summary.accuracy === 'string') {
      accText = summary.accuracy.endsWith('%') ? summary.accuracy : `${summary.accuracy}%`;
    } else if (typeof summary.accuracy === 'number' && Number.isFinite(summary.accuracy)) {
      const raw = summary.accuracy;
      const pct = raw > 0 && raw < 1 ? Math.round(raw * 100) : Math.round(Math.max(0, Math.min(100, raw)));
      accText = `${pct}%`;
    }

    if (goWaveEl) goWaveEl.textContent = wave < 10 ? `0${wave}` : String(wave);
    if (goScoreEl) goScoreEl.textContent = score.toLocaleString('en-US');
    if (goKillsEl) goKillsEl.textContent = String(kills);
    if (goHeadshotsEl) goHeadshotsEl.textContent = String(headshots);
    if (goAccuracyEl) goAccuracyEl.textContent = accText;

    setScreen('gameover');
  }

  // ---- Audio Mute Display ----
  function setMuted(muted) {
    isMutedState = Boolean(muted);
    if (btnMuteEl) {
      btnMuteEl.classList.toggle('muted', isMutedState);
      btnMuteEl.setAttribute('aria-pressed', String(isMutedState));
    }
    if (btnPauseMuteEl) {
      btnPauseMuteEl.classList.toggle('muted', isMutedState);
    }
    if (pauseMuteLabelEl) {
      pauseMuteLabelEl.textContent = isMutedState ? 'SOUND: OFF' : 'SOUND: ON';
    }
  }

  // ==========================================================================
  // MULTI-TOUCH CONTROLS (Independent touch.identifier tracking + Pointer fallback)
  // ==========================================================================

  let moveTouchId = null;
  let movePointerId = null;
  let moveOriginX = 0;
  let moveOriginY = 0;

  let lookTouchId = null;
  let lookPointerId = null;
  let lookLastX = 0;
  let lookLastY = 0;

  let fireTouchId = null;
  let firePointerId = null;
  let fireLastX = 0;
  let fireLastY = 0;

  function markTouchActive() {
    if (!touchDetected) {
      touchDetected = true;
      body.classList.add('touch-active');
    }
  }

  function updateMoveStick(clientX, clientY) {
    let dx = clientX - moveOriginX;
    let dy = clientY - moveOriginY;
    const dist = Math.hypot(dx, dy);

    if (dist > JOYSTICK_MAX_RADIUS) {
      const scale = JOYSTICK_MAX_RADIUS / dist;
      dx *= scale;
      dy *= scale;
    }

    if (touchMoveKnobEl) {
      touchMoveKnobEl.style.transform = `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0)`;
    }

    const normDist = Math.min(1, dist / JOYSTICK_MAX_RADIUS);
    if (normDist < JOYSTICK_DEADZONE) {
      touchInput.moveX = 0;
      touchInput.moveY = 0;
    } else {
      const remapped = (normDist - JOYSTICK_DEADZONE) / (1 - JOYSTICK_DEADZONE);
      const inv = dist > 1e-4 ? remapped / dist : 0;
      touchInput.moveX = dx * inv;
      touchInput.moveY = -dy * inv; // Up on screen -> +1 forward
    }
  }

  function startMoveStick(clientX, clientY) {
    // Clamp floating joystick center inside screen bounds so ring stays visible
    const pad = 60;
    const vw = window.innerWidth || 844;
    const vh = window.innerHeight || 390;
    moveOriginX = Math.max(pad, Math.min(vw * 0.44, clientX));
    moveOriginY = Math.max(76, Math.min(vh - 64, clientY));

    if (touchMoveBaseEl) {
      touchMoveBaseEl.style.left = `${moveOriginX}px`;
      touchMoveBaseEl.style.top = `${moveOriginY}px`;
      touchMoveBaseEl.style.bottom = 'auto';
      touchMoveBaseEl.style.marginTop = '-48px';
      touchMoveBaseEl.classList.add('active');
    }
    updateMoveStick(clientX, clientY);
  }

  function endMoveStick() {
    moveTouchId = null;
    movePointerId = null;
    touchInput.moveX = 0;
    touchInput.moveY = 0;

    if (touchMoveKnobEl) {
      touchMoveKnobEl.style.transform = 'translate3d(0, 0, 0)';
    }
    if (touchMoveBaseEl) {
      touchMoveBaseEl.classList.remove('active');
      touchMoveBaseEl.style.left = '';
      touchMoveBaseEl.style.top = '';
      touchMoveBaseEl.style.bottom = '';
      touchMoveBaseEl.style.marginTop = '';
    }
  }

  function endFireControl() {
    fireTouchId = null;
    firePointerId = null;
    touchInput.firing = false;
    if (btnTouchFireEl) btnTouchFireEl.classList.remove('active');
  }

  function resetTouchControls() {
    endMoveStick();
    lookTouchId = null;
    lookPointerId = null;
    endFireControl();
    touchInput.lookDeltaX = 0;
    touchInput.lookDeltaY = 0;
  }

  function findTouchById(touchList, id) {
    for (let i = 0; i < touchList.length; i++) {
      if (touchList[i].identifier === id) return touchList[i];
    }
    return null;
  }

  // -- 1) Left Virtual Joystick Zone --
  if (touchMoveZoneEl) {
    touchMoveZoneEl.addEventListener('touchstart', (e) => {
      markTouchActive();
      if (currentScreen !== 'playing') return;
      e.preventDefault();
      if (moveTouchId !== null) return;
      const t = e.changedTouches[0];
      if (!t) return;
      moveTouchId = t.identifier;
      startMoveStick(t.clientX, t.clientY);
    }, { passive: false });

    touchMoveZoneEl.addEventListener('touchmove', (e) => {
      if (moveTouchId === null) return;
      const t = findTouchById(e.changedTouches, moveTouchId);
      if (!t) return;
      e.preventDefault();
      updateMoveStick(t.clientX, t.clientY);
    }, { passive: false });

    const onMoveTouchEnd = (e) => {
      if (moveTouchId === null) return;
      if (findTouchById(e.changedTouches, moveTouchId)) {
        endMoveStick();
      }
    };
    touchMoveZoneEl.addEventListener('touchend', onMoveTouchEnd, { passive: true });
    touchMoveZoneEl.addEventListener('touchcancel', onMoveTouchEnd, { passive: true });

    // Non-touch PointerEvent fallback (mouse/pen testing of touch controls)
    touchMoveZoneEl.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'touch' || currentScreen !== 'playing' || movePointerId !== null) return;
      movePointerId = e.pointerId;
      touchMoveZoneEl.setPointerCapture?.(e.pointerId);
      startMoveStick(e.clientX, e.clientY);
    });
    touchMoveZoneEl.addEventListener('pointermove', (e) => {
      if (e.pointerType === 'touch' || e.pointerId !== movePointerId) return;
      updateMoveStick(e.clientX, e.clientY);
    });
    const onMovePtrEnd = (e) => {
      if (e.pointerType === 'touch' || e.pointerId !== movePointerId) return;
      endMoveStick();
    };
    touchMoveZoneEl.addEventListener('pointerup', onMovePtrEnd);
    touchMoveZoneEl.addEventListener('pointercancel', onMovePtrEnd);
  }

  // -- 2) Right Touch-Drag Look Zone --
  if (touchLookZoneEl) {
    touchLookZoneEl.addEventListener('touchstart', (e) => {
      markTouchActive();
      if (currentScreen !== 'playing') return;
      e.preventDefault();
      if (lookTouchId !== null) return;
      const t = e.changedTouches[0];
      if (!t) return;
      lookTouchId = t.identifier;
      lookLastX = t.clientX;
      lookLastY = t.clientY;
    }, { passive: false });

    touchLookZoneEl.addEventListener('touchmove', (e) => {
      if (lookTouchId === null) return;
      const t = findTouchById(e.changedTouches, lookTouchId);
      if (!t) return;
      e.preventDefault();
      touchInput.lookDeltaX += t.clientX - lookLastX;
      touchInput.lookDeltaY += t.clientY - lookLastY;
      lookLastX = t.clientX;
      lookLastY = t.clientY;
    }, { passive: false });

    const onLookTouchEnd = (e) => {
      if (lookTouchId === null) return;
      if (findTouchById(e.changedTouches, lookTouchId)) {
        lookTouchId = null;
      }
    };
    touchLookZoneEl.addEventListener('touchend', onLookTouchEnd, { passive: true });
    touchLookZoneEl.addEventListener('touchcancel', onLookTouchEnd, { passive: true });

    // Non-touch PointerEvent fallback
    touchLookZoneEl.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'touch' || currentScreen !== 'playing' || lookPointerId !== null) return;
      lookPointerId = e.pointerId;
      lookLastX = e.clientX;
      lookLastY = e.clientY;
      touchLookZoneEl.setPointerCapture?.(e.pointerId);
    });
    touchLookZoneEl.addEventListener('pointermove', (e) => {
      if (e.pointerType === 'touch' || e.pointerId !== lookPointerId) return;
      touchInput.lookDeltaX += e.clientX - lookLastX;
      touchInput.lookDeltaY += e.clientY - lookLastY;
      lookLastX = e.clientX;
      lookLastY = e.clientY;
    });
    const onLookPtrEnd = (e) => {
      if (e.pointerType === 'touch' || e.pointerId !== lookPointerId) return;
      lookPointerId = null;
    };
    touchLookZoneEl.addEventListener('pointerup', onLookPtrEnd);
    touchLookZoneEl.addEventListener('pointercancel', onLookPtrEnd);
  }

  // -- 3) Ergonomic FIRE Button (supports drag-to-aim while holding fire!) --
  if (btnTouchFireEl) {
    btnTouchFireEl.addEventListener('touchstart', (e) => {
      markTouchActive();
      if (currentScreen !== 'playing') return;
      e.preventDefault();
      e.stopPropagation();
      if (fireTouchId !== null) return;
      const t = e.changedTouches[0];
      if (!t) return;
      fireTouchId = t.identifier;
      fireLastX = t.clientX;
      fireLastY = t.clientY;
      touchInput.firing = true;
      btnTouchFireEl.classList.add('active');
    }, { passive: false });

    btnTouchFireEl.addEventListener('touchmove', (e) => {
      if (fireTouchId === null) return;
      const t = findTouchById(e.changedTouches, fireTouchId);
      if (!t) return;
      e.preventDefault();
      e.stopPropagation();
      touchInput.lookDeltaX += t.clientX - fireLastX;
      touchInput.lookDeltaY += t.clientY - fireLastY;
      fireLastX = t.clientX;
      fireLastY = t.clientY;
    }, { passive: false });

    const onFireTouchEnd = (e) => {
      if (fireTouchId === null) return;
      if (findTouchById(e.changedTouches, fireTouchId)) {
        endFireControl();
      }
    };
    btnTouchFireEl.addEventListener('touchend', onFireTouchEnd, { passive: true });
    btnTouchFireEl.addEventListener('touchcancel', onFireTouchEnd, { passive: true });

    // Non-touch PointerEvent fallback
    btnTouchFireEl.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'touch' || currentScreen !== 'playing' || firePointerId !== null) return;
      e.stopPropagation();
      firePointerId = e.pointerId;
      fireLastX = e.clientX;
      fireLastY = e.clientY;
      touchInput.firing = true;
      btnTouchFireEl.classList.add('active');
      btnTouchFireEl.setPointerCapture?.(e.pointerId);
    });
    btnTouchFireEl.addEventListener('pointermove', (e) => {
      if (e.pointerType === 'touch' || e.pointerId !== firePointerId) return;
      touchInput.lookDeltaX += e.clientX - fireLastX;
      touchInput.lookDeltaY += e.clientY - fireLastY;
      fireLastX = e.clientX;
      fireLastY = e.clientY;
    });
    const onFirePtrEnd = (e) => {
      if (e.pointerType === 'touch' || e.pointerId !== firePointerId) return;
      endFireControl();
    };
    btnTouchFireEl.addEventListener('pointerup', onFirePtrEnd);
    btnTouchFireEl.addEventListener('pointercancel', onFirePtrEnd);
  }

  // -- 4) ADS Toggle Button --
  if (btnTouchAdsEl) {
    const toggleAds = () => {
      if (currentScreen !== 'playing') return;
      touchInput.ads = !touchInput.ads;
      btnTouchAdsEl.classList.toggle('active', touchInput.ads);
      cb.onAdsToggle?.(touchInput.ads);
    };

    btnTouchAdsEl.addEventListener('touchstart', (e) => {
      markTouchActive();
      e.preventDefault();
      e.stopPropagation();
      toggleAds();
    }, { passive: false });

    btnTouchAdsEl.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'touch') return;
      e.stopPropagation();
      toggleAds();
    });
  }

  // -- 5) RELOAD Button --
  if (btnTouchReloadEl) {
    const triggerReload = () => {
      if (currentScreen !== 'playing') return;
      btnTouchReloadEl.classList.add('active');
      if (reloadBtnTimer) clearTimeout(reloadBtnTimer);
      reloadBtnTimer = setTimeout(() => {
        btnTouchReloadEl.classList.remove('active');
        reloadBtnTimer = 0;
      }, 180);
      cb.onReload?.();
    };

    btnTouchReloadEl.addEventListener('touchstart', (e) => {
      markTouchActive();
      e.preventDefault();
      e.stopPropagation();
      triggerReload();
    }, { passive: false });

    btnTouchReloadEl.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'touch') return;
      e.stopPropagation();
      triggerReload();
    });
  }

  // Global first-touch detector & blur safety reset
  window.addEventListener('touchstart', markTouchActive, { passive: true, once: true });
  window.addEventListener('blur', resetTouchControls);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) resetTouchControls();
  });

  // ==========================================================================
  // UI BUTTON & OVERLAY EVENT BINDINGS
  // ==========================================================================

  if (btnStartEl) {
    btnStartEl.addEventListener('click', (e) => {
      e.stopPropagation();
      cb.onStart?.();
    });
  }

  if (btnResumeEl) {
    btnResumeEl.addEventListener('click', (e) => {
      e.stopPropagation();
      cb.onResume?.();
    });
  }

  if (btnRestartEl) {
    btnRestartEl.addEventListener('click', (e) => {
      e.stopPropagation();
      cb.onRestart?.();
    });
  }

  if (btnRetryEl) {
    btnRetryEl.addEventListener('click', (e) => {
      e.stopPropagation();
      (cb.onRetry || cb.onRestart)?.();
    });
  }

  const handleMuteToggle = (e) => {
    e.stopPropagation();
    const nextMuted = !isMutedState;
    setMuted(nextMuted);
    cb.onMuteToggle?.(nextMuted);
  };

  if (btnMuteEl) {
    btnMuteEl.addEventListener('click', handleMuteToggle);
    btnMuteEl.addEventListener('touchstart', (e) => e.stopPropagation(), { passive: true });
  }

  if (btnPauseMuteEl) {
    btnPauseMuteEl.addEventListener('click', handleMuteToggle);
  }

  if (btnPauseEl) {
    btnPauseEl.addEventListener('click', (e) => {
      e.stopPropagation();
      if (typeof cb.onPause === 'function') {
        cb.onPause();
      } else {
        if (document.pointerLockElement && document.exitPointerLock) {
          document.exitPointerLock();
        }
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true }));
      }
    });
    btnPauseEl.addEventListener('touchstart', (e) => e.stopPropagation(), { passive: true });
  }

  for (let i = 0; i < qualityButtons.length; i++) {
    const btn = qualityButtons[i];
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const mode = btn.dataset.quality;
      if (!mode) return;
      setQualityDisplay(mode, mode === 'auto' ? lastActiveQuality || 'high' : mode);
      cb.onQualityChange?.(mode);
    });
    btn.addEventListener('touchstart', (e) => e.stopPropagation(), { passive: true });
  }

  // Initialize default displays cleanly
  setQualityDisplay('auto', touchDetected ? 'medium' : 'high');
  setMuted(false);
  setScreen('title');

  // ---- Zero-alloc Touch Input Accessors ----
  function getTouchInput() {
    return touchInput;
  }

  function consumeTouchLook(out) {
    const target = out || lookOutScratch;
    target.x = touchInput.lookDeltaX;
    target.y = touchInput.lookDeltaY;
    touchInput.lookDeltaX = 0;
    touchInput.lookDeltaY = 0;
    return target;
  }

  function isTouchDevice() {
    return touchDetected;
  }

  return {
    setScreen,
    updateStats,
    updatePerf,
    updateCrosshair,
    showHitmarker,
    showDamage,
    pushKillFeed,
    showWaveBanner,
    showGameOver,
    getTouchInput,
    consumeTouchLook,
    isTouchDevice,
    setMuted,
    setQualityDisplay,
  };
}
