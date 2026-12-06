// Pure Web Audio API procedural audio synthesizer for Harbor Rain.
// Zero external audio files, zero fetch calls, safe in headless/unsupported browsers.

const MASTER_GAIN_DEFAULT = 0.85;
const TWO_PI = Math.PI * 2;

function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v;
}

function randRange(min, max) {
  return min + Math.random() * (max - min);
}

/**
 * Generates reusable noise and impulse buffers once per AudioContext.
 */
function createNoiseBuffers(ctx) {
  const sr = ctx.sampleRate;

  // 1. White noise (2.0s mono) — crisp gunfire cracks, splashes, static, impacts
  const whiteLen = Math.floor(sr * 2.0);
  const white = ctx.createBuffer(1, whiteLen, sr);
  const whiteData = white.getChannelData(0);
  for (let i = 0; i < whiteLen; i++) {
    whiteData[i] = Math.random() * 2 - 1;
  }

  // 2. Stereo Pink noise (4.0s, seamlessly loopable) — rain hiss & body
  const pinkLen = Math.floor(sr * 4.0);
  const pink = ctx.createBuffer(2, pinkLen, sr);
  const fadeSamples = Math.floor(sr * 0.15);
  for (let ch = 0; ch < 2; ch++) {
    const out = pink.getChannelData(ch);
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    // Generate extra samples for seamless wrap crossfade
    const raw = new Float32Array(pinkLen + fadeSamples);
    for (let i = 0; i < raw.length; i++) {
      const w = Math.random() * 2 - 1;
      b0 = 0.99886 * b0 + w * 0.0555179;
      b1 = 0.99332 * b1 + w * 0.0750759;
      b2 = 0.96900 * b2 + w * 0.1538520;
      b3 = 0.86650 * b3 + w * 0.3104856;
      b4 = 0.55000 * b4 + w * 0.5329522;
      b5 = -0.7616 * b5 - w * 0.0168980;
      raw[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11;
      b6 = w * 0.115926;
    }
    for (let i = 0; i < pinkLen; i++) {
      out[i] = raw[i];
    }
    // Crossfade end with overflow tail for click-free looping
    for (let i = 0; i < fadeSamples; i++) {
      const t = i / fadeSamples;
      out[i] = out[i] * t + raw[pinkLen + i] * (1 - t);
    }
  }

  // 3. Stereo Brown noise (4.0s, seamlessly loopable) — harbor wind, surf, thunder
  const brownLen = Math.floor(sr * 4.0);
  const brown = ctx.createBuffer(2, brownLen, sr);
  for (let ch = 0; ch < 2; ch++) {
    const out = brown.getChannelData(ch);
    const raw = new Float32Array(brownLen + fadeSamples);
    let last = 0;
    for (let i = 0; i < raw.length; i++) {
      const w = Math.random() * 2 - 1;
      // Leaky integrator keeps DC centered
      last = (last + 0.025 * w) * 0.996;
      raw[i] = clamp(last * 3.2, -1, 1);
    }
    for (let i = 0; i < brownLen; i++) {
      out[i] = raw[i];
    }
    for (let i = 0; i < fadeSamples; i++) {
      const t = i / fadeSamples;
      out[i] = out[i] * t + raw[brownLen + i] * (1 - t);
    }
  }

  // 4. Short metallic impulse (0.32s mono) — rifle bolt clacks & steel container pings
  const metalLen = Math.floor(sr * 0.32);
  const metal = ctx.createBuffer(1, metalLen, sr);
  const metalData = metal.getChannelData(0);
  const freqs = [1420, 2180, 3190, 4670, 6120];
  const phases = [0.2, 1.1, 2.4, 0.7, 3.8];
  for (let i = 0; i < metalLen; i++) {
    const t = i / sr;
    const env = Math.exp(-t * 24);
    const fastNoise = (Math.random() * 2 - 1) * Math.exp(-t * 75) * 0.55;
    let ring = 0;
    for (let k = 0; k < freqs.length; k++) {
      ring += Math.sin(TWO_PI * freqs[k] * t + phases[k]) * Math.exp(-t * (14 + k * 7));
    }
    metalData[i] = clamp((fastNoise + ring * 0.22) * env * 1.4, -1, 1);
  }

  return { white, pink, brown, metal };
}

export function createAudioSystem() {
  let ctx = null;
  let masterFilter = null;
  let masterGain = null;
  let compressor = null;
  let sfxBus = null;
  let ambienceBus = null;
  let buffers = null;

  let muted = false;
  let disposed = false;
  let combatIntensity = 0;
  let ambienceStarted = false;

  // Ambience node handles for smooth modulation & clean disposal
  const ambienceNodes = {
    sources: [],
    oscillators: [],
    rainHissGain: null,
    rainBodyGain: null,
    windGain: null,
    tensionGain: null,
    tensionFilter: null,
  };

  // Lightweight rate-limiting timestamps (seconds) to avoid duplicate-frame bursts
  let lastImpactTime = -1;
  let lastEnemyShotTime = -1;

  function getAudioContextCtor() {
    if (typeof window === 'undefined') return null;
    return window.AudioContext || window.webkitAudioContext || null;
  }

  function isReady() {
    return !disposed && !muted && ctx !== null && ctx.state === 'running';
  }

  function connectWithOptionalPan(node, destination, panValue) {
    if (panValue !== 0 && ctx && typeof ctx.createStereoPanner === 'function') {
      const panner = ctx.createStereoPanner();
      panner.pan.setValueAtTime(clamp(panValue, -1, 1), ctx.currentTime);
      node.connect(panner);
      panner.connect(destination);
      return panner;
    }
    node.connect(destination);
    return null;
  }

  function initContext() {
    if (disposed || ctx) return;
    const AudioCtx = getAudioContextCtor();
    if (!AudioCtx) return;

    try {
      ctx = new AudioCtx();
    } catch {
      ctx = null;
      return;
    }

    try {
      // Master safety chain: buses -> masterFilter -> masterGain -> compressor -> destination
      masterFilter = ctx.createBiquadFilter();
      masterFilter.type = 'lowpass';
      masterFilter.frequency.setValueAtTime(20000, ctx.currentTime);
      masterFilter.Q.setValueAtTime(0.7, ctx.currentTime);

      masterGain = ctx.createGain();
      masterGain.gain.setValueAtTime(muted ? 0 : MASTER_GAIN_DEFAULT, ctx.currentTime);

      compressor = ctx.createDynamicsCompressor();
      compressor.threshold.setValueAtTime(-14, ctx.currentTime);
      compressor.knee.setValueAtTime(18, ctx.currentTime);
      compressor.ratio.setValueAtTime(6, ctx.currentTime);
      compressor.attack.setValueAtTime(0.003, ctx.currentTime);
      compressor.release.setValueAtTime(0.16, ctx.currentTime);

      sfxBus = ctx.createGain();
      sfxBus.gain.setValueAtTime(1.0, ctx.currentTime);

      ambienceBus = ctx.createGain();
      ambienceBus.gain.setValueAtTime(1.0, ctx.currentTime);

      sfxBus.connect(masterFilter);
      ambienceBus.connect(masterFilter);
      masterFilter.connect(masterGain);
      masterGain.connect(compressor);
      compressor.connect(ctx.destination);

      buffers = createNoiseBuffers(ctx);
    } catch {
      dispose();
    }
  }

  function startAmbience() {
    if (disposed || !ctx || !buffers || ambienceStarted) return;
    ambienceStarted = true;
    const now = ctx.currentTime;

    try {
      // --- Layer 1: Heavy rain hiss on shipping containers (filtered stereo pink noise) ---
      const rainHissSrc = ctx.createBufferSource();
      rainHissSrc.buffer = buffers.pink;
      rainHissSrc.loop = true;

      const rainHissFilter = ctx.createBiquadFilter();
      rainHissFilter.type = 'bandpass';
      rainHissFilter.frequency.setValueAtTime(2200, now);
      rainHissFilter.Q.setValueAtTime(0.65, now);

      const rainHissGain = ctx.createGain();
      rainHissGain.gain.setValueAtTime(0.0001, now);
      rainHissGain.gain.linearRampToValueAtTime(0.135, now + 1.2);

      rainHissSrc.connect(rainHissFilter);
      rainHissFilter.connect(rainHissGain);
      rainHissGain.connect(ambienceBus);
      rainHissSrc.start(now);

      // --- Layer 2: Mid-body rain patter on pier & metal roofs ---
      const rainBodySrc = ctx.createBufferSource();
      rainBodySrc.buffer = buffers.pink;
      rainBodySrc.loop = true;

      const rainBodyFilter = ctx.createBiquadFilter();
      rainBodyFilter.type = 'bandpass';
      rainBodyFilter.frequency.setValueAtTime(920, now);
      rainBodyFilter.Q.setValueAtTime(0.55, now);

      const rainBodyGain = ctx.createGain();
      rainBodyGain.gain.setValueAtTime(0.0001, now);
      rainBodyGain.gain.linearRampToValueAtTime(0.085, now + 1.4);

      rainBodySrc.connect(rainBodyFilter);
      rainBodyFilter.connect(rainBodyGain);
      rainBodyGain.connect(ambienceBus);
      rainBodySrc.start(now, 1.37); // offset phase so it doesn't comb-filter with Layer 1

      // --- Layer 3: Harbor wind & dark surf rumble (brown noise lowpass ~180Hz) ---
      const windSrc = ctx.createBufferSource();
      windSrc.buffer = buffers.brown;
      windSrc.loop = true;

      const windFilter = ctx.createBiquadFilter();
      windFilter.type = 'lowpass';
      windFilter.frequency.setValueAtTime(185, now);
      windFilter.Q.setValueAtTime(0.9, now);

      const windGain = ctx.createGain();
      windGain.gain.setValueAtTime(0.0001, now);
      windGain.gain.linearRampToValueAtTime(0.21, now + 1.5);

      windSrc.connect(windFilter);
      windFilter.connect(windGain);
      windGain.connect(ambienceBus);
      windSrc.start(now);

      // --- Wind Gust LFOs ---
      const windLfo = ctx.createOscillator();
      windLfo.type = 'sine';
      windLfo.frequency.setValueAtTime(0.11, now);

      const windLfoFreqDepth = ctx.createGain();
      windLfoFreqDepth.gain.setValueAtTime(55, now);

      const windLfoAmpDepth = ctx.createGain();
      windLfoAmpDepth.gain.setValueAtTime(0.042, now);

      windLfo.connect(windLfoFreqDepth);
      windLfoFreqDepth.connect(windFilter.frequency);
      windLfo.connect(windLfoAmpDepth);
      windLfoAmpDepth.connect(windGain.gain);
      windLfo.start(now);

      const rainLfo = ctx.createOscillator();
      rainLfo.type = 'sine';
      rainLfo.frequency.setValueAtTime(0.073, now);

      const rainLfoDepth = ctx.createGain();
      rainLfoDepth.gain.setValueAtTime(340, now);

      rainLfo.connect(rainLfoDepth);
      rainLfoDepth.connect(rainHissFilter.frequency);
      rainLfo.start(now);

      // --- Layer 4: Subtle atmospheric combat tension drone ---
      const tensionOscA = ctx.createOscillator();
      tensionOscA.type = 'sine';
      tensionOscA.frequency.setValueAtTime(46.25, now); // F#1

      const tensionOscB = ctx.createOscillator();
      tensionOscB.type = 'triangle';
      tensionOscB.frequency.setValueAtTime(69.3, now); // C#2

      const tensionFilter = ctx.createBiquadFilter();
      tensionFilter.type = 'lowpass';
      tensionFilter.frequency.setValueAtTime(125, now);
      tensionFilter.Q.setValueAtTime(1.2, now);

      const tensionGain = ctx.createGain();
      tensionGain.gain.setValueAtTime(0.0001, now);

      tensionOscA.connect(tensionFilter);
      tensionOscB.connect(tensionFilter);
      tensionFilter.connect(tensionGain);
      tensionGain.connect(ambienceBus);

      tensionOscA.start(now);
      tensionOscB.start(now);

      ambienceNodes.sources.push(rainHissSrc, rainBodySrc, windSrc);
      ambienceNodes.oscillators.push(windLfo, rainLfo, tensionOscA, tensionOscB);
      ambienceNodes.rainHissGain = rainHissGain;
      ambienceNodes.rainBodyGain = rainBodyGain;
      ambienceNodes.windGain = windGain;
      ambienceNodes.tensionGain = tensionGain;
      ambienceNodes.tensionFilter = tensionFilter;

      // Apply any combat intensity set before unlock()
      applyCombatIntensity(combatIntensity);
    } catch {
      ambienceStarted = false;
    }
  }

  function applyCombatIntensity(level) {
    if (!ctx || !ambienceStarted || disposed) return;
    const now = ctx.currentTime;
    const lv = clamp(level, 0, 1);

    if (ambienceNodes.tensionGain) {
      ambienceNodes.tensionGain.gain.setTargetAtTime(0.0001 + lv * 0.072, now, 0.45);
    }
    if (ambienceNodes.tensionFilter) {
      ambienceNodes.tensionFilter.frequency.setTargetAtTime(115 + lv * 145, now, 0.45);
    }
    if (ambienceNodes.rainHissGain) {
      // Gently tuck rain hiss during intense firefights for crisp combat clarity
      ambienceNodes.rainHissGain.gain.setTargetAtTime(0.135 - lv * 0.032, now, 0.5);
    }
    if (ambienceNodes.windGain) {
      ambienceNodes.windGain.gain.setTargetAtTime(0.21 + lv * 0.035, now, 0.5);
    }
  }

  function unlock() {
    if (disposed) return;
    if (!ctx) {
      initContext();
    }
    if (!ctx) return;

    if (ctx.state === 'suspended') {
      try {
        const res = ctx.resume();
        if (res && typeof res.catch === 'function') {
          res.catch(() => {});
        }
      } catch {
        // Ignore resume rejections in restricted headless environments
      }
    }

    if (!ambienceStarted) {
      startAmbience();
    }
  }

  function setMuted(nextMuted) {
    muted = Boolean(nextMuted);
    if (ctx && masterGain && !disposed) {
      const now = ctx.currentTime;
      masterGain.gain.cancelScheduledValues(now);
      masterGain.gain.setTargetAtTime(muted ? 0 : MASTER_GAIN_DEFAULT, now, 0.02);
    }
  }

  function isMuted() {
    return muted;
  }

  /**
   * 4-layer punchy tactical rifle shot with subtle pitch randomization.
   */
  function playShot() {
    if (!isReady() || !buffers) return;
    const now = ctx.currentTime;
    const pitch = randRange(0.94, 1.07);

    // Layer (a): Punchy sub-bass kick (150Hz -> 42Hz rapid pitch drop)
    const kickOsc = ctx.createOscillator();
    kickOsc.type = 'triangle';
    kickOsc.frequency.setValueAtTime(152 * pitch, now);
    kickOsc.frequency.exponentialRampToValueAtTime(42 * pitch, now + 0.072);

    const kickGain = ctx.createGain();
    kickGain.gain.setValueAtTime(0.001, now);
    kickGain.gain.linearRampToValueAtTime(0.58, now + 0.002);
    kickGain.gain.exponentialRampToValueAtTime(0.001, now + 0.115);

    kickOsc.connect(kickGain);
    kickGain.connect(sfxBus);
    kickOsc.start(now);
    kickOsc.stop(now + 0.12);

    // Layer (b): Crisp high-pass transient muzzle crack burst
    const crackSrc = ctx.createBufferSource();
    crackSrc.buffer = buffers.white;

    const crackHp = ctx.createBiquadFilter();
    crackHp.type = 'highpass';
    crackHp.frequency.setValueAtTime(1050 * pitch, now);

    const crackPeak = ctx.createBiquadFilter();
    crackPeak.type = 'peaking';
    crackPeak.frequency.setValueAtTime(2650 * pitch, now);
    crackPeak.Q.setValueAtTime(1.1, now);
    crackPeak.gain.setValueAtTime(5.0, now);

    const crackGain = ctx.createGain();
    crackGain.gain.setValueAtTime(0.001, now);
    crackGain.gain.linearRampToValueAtTime(0.52, now + 0.0015);
    crackGain.gain.exponentialRampToValueAtTime(0.001, now + 0.082);

    crackSrc.connect(crackHp);
    crackHp.connect(crackPeak);
    crackPeak.connect(crackGain);
    crackGain.connect(sfxBus);
    crackSrc.start(now, Math.random() * 1.6, 0.09);

    // Layer (c): Metallic bolt snap (~1800Hz resonant ping + short steel transient)
    const boltTime = now + 0.01;
    const boltOsc = ctx.createOscillator();
    boltOsc.type = 'sine';
    boltOsc.frequency.setValueAtTime(1820 * pitch, boltTime);
    boltOsc.frequency.exponentialRampToValueAtTime(1260 * pitch, boltTime + 0.042);

    const boltGain = ctx.createGain();
    boltGain.gain.setValueAtTime(0.001, boltTime);
    boltGain.gain.linearRampToValueAtTime(0.14, boltTime + 0.002);
    boltGain.gain.exponentialRampToValueAtTime(0.001, boltTime + 0.048);

    boltOsc.connect(boltGain);
    boltGain.connect(sfxBus);
    boltOsc.start(boltTime);
    boltOsc.stop(boltTime + 0.052);

    const metalSnap = ctx.createBufferSource();
    metalSnap.buffer = buffers.metal;
    metalSnap.playbackRate.setValueAtTime(pitch * 1.15, boltTime);

    const metalGain = ctx.createGain();
    metalGain.gain.setValueAtTime(0.16, boltTime);
    metalGain.gain.exponentialRampToValueAtTime(0.001, boltTime + 0.055);

    metalSnap.connect(metalGain);
    metalGain.connect(sfxBus);
    metalSnap.start(boltTime, 0, 0.06);

    // Layer (d): Quick harbor container slapback echo (~95ms delayed filtered tail)
    const echoTime = now + randRange(0.088, 0.104);
    const echoSrc = ctx.createBufferSource();
    echoSrc.buffer = buffers.pink;

    const echoBp = ctx.createBiquadFilter();
    echoBp.type = 'bandpass';
    echoBp.frequency.setValueAtTime(840 * pitch, echoTime);
    echoBp.Q.setValueAtTime(1.1, echoTime);

    const echoGain = ctx.createGain();
    echoGain.gain.setValueAtTime(0.001, echoTime);
    echoGain.gain.linearRampToValueAtTime(0.20, echoTime + 0.008);
    echoGain.gain.exponentialRampToValueAtTime(0.001, echoTime + 0.27);

    echoSrc.connect(echoBp);
    echoBp.connect(echoGain);
    connectWithOptionalPan(echoGain, sfxBus, randRange(-0.28, 0.28));
    echoSrc.start(echoTime, Math.random() * 2.5, 0.29);
  }

  /**
   * Crisp short mechanical dry-fire click.
   */
  function playDryFire() {
    if (!isReady() || !buffers) return;
    const now = ctx.currentTime;

    const clickOsc = ctx.createOscillator();
    clickOsc.type = 'triangle';
    clickOsc.frequency.setValueAtTime(3200, now);
    clickOsc.frequency.exponentialRampToValueAtTime(1350, now + 0.02);

    const clickGain = ctx.createGain();
    clickGain.gain.setValueAtTime(0.24, now);
    clickGain.gain.exponentialRampToValueAtTime(0.001, now + 0.024);

    clickOsc.connect(clickGain);
    clickGain.connect(sfxBus);
    clickOsc.start(now);
    clickOsc.stop(now + 0.028);

    const tickSrc = ctx.createBufferSource();
    tickSrc.buffer = buffers.white;

    const tickHp = ctx.createBiquadFilter();
    tickHp.type = 'highpass';
    tickHp.frequency.setValueAtTime(2800, now);

    const tickGain = ctx.createGain();
    tickGain.gain.setValueAtTime(0.18, now);
    tickGain.gain.exponentialRampToValueAtTime(0.001, now + 0.016);

    tickSrc.connect(tickHp);
    tickHp.connect(tickGain);
    tickGain.connect(sfxBus);
    tickSrc.start(now, Math.random() * 1.5, 0.02);
  }

  /**
   * Distinct mechanical reload sound per stage: 'start' | 'mag_out' | 'mag_in' | 'bolt'.
   */
  function playReload(stage) {
    if (!isReady() || !buffers) return;
    const now = ctx.currentTime;

    if (stage === 'mag_out') {
      // Sliding friction out of magwell + release snap
      const slideSrc = ctx.createBufferSource();
      slideSrc.buffer = buffers.white;

      const slideBp = ctx.createBiquadFilter();
      slideBp.type = 'bandpass';
      slideBp.frequency.setValueAtTime(1100, now);
      slideBp.frequency.exponentialRampToValueAtTime(2100, now + 0.14);
      slideBp.Q.setValueAtTime(2.6, now);

      const slideGain = ctx.createGain();
      slideGain.gain.setValueAtTime(0.001, now);
      slideGain.gain.linearRampToValueAtTime(0.16, now + 0.025);
      slideGain.gain.exponentialRampToValueAtTime(0.001, now + 0.155);

      slideSrc.connect(slideBp);
      slideBp.connect(slideGain);
      slideGain.connect(sfxBus);
      slideSrc.start(now, Math.random() * 1.4, 0.17);

      // Release snap at end of slide
      const snapTime = now + 0.125;
      const snapOsc = ctx.createOscillator();
      snapOsc.type = 'triangle';
      snapOsc.frequency.setValueAtTime(980, snapTime);
      snapOsc.frequency.exponentialRampToValueAtTime(420, snapTime + 0.035);

      const snapGain = ctx.createGain();
      snapGain.gain.setValueAtTime(0.22, snapTime);
      snapGain.gain.exponentialRampToValueAtTime(0.001, snapTime + 0.042);

      snapOsc.connect(snapGain);
      snapGain.connect(sfxBus);
      snapOsc.start(snapTime);
      snapOsc.stop(snapTime + 0.046);
      return;
    }

    if (stage === 'mag_in') {
      // Hollow polymer/receiver thump
      const thumpOsc = ctx.createOscillator();
      thumpOsc.type = 'sine';
      thumpOsc.frequency.setValueAtTime(195, now);
      thumpOsc.frequency.exponentialRampToValueAtTime(86, now + 0.065);

      const thumpGain = ctx.createGain();
      thumpGain.gain.setValueAtTime(0.36, now);
      thumpGain.gain.exponentialRampToValueAtTime(0.001, now + 0.085);

      thumpOsc.connect(thumpGain);
      thumpGain.connect(sfxBus);
      thumpOsc.start(now);
      thumpOsc.stop(now + 0.09);

      // Crisp metallic latch lock click
      const lockTime = now + 0.052;
      const lockSrc = ctx.createBufferSource();
      lockSrc.buffer = buffers.metal;
      lockSrc.playbackRate.setValueAtTime(1.28, lockTime);

      const lockGain = ctx.createGain();
      lockGain.gain.setValueAtTime(0.26, lockTime);
      lockGain.gain.exponentialRampToValueAtTime(0.001, lockTime + 0.065);

      lockSrc.connect(lockGain);
      lockGain.connect(sfxBus);
      lockSrc.start(lockTime, 0, 0.07);

      const lockOsc = ctx.createOscillator();
      lockOsc.type = 'triangle';
      lockOsc.frequency.setValueAtTime(2450, lockTime);
      lockOsc.frequency.exponentialRampToValueAtTime(1550, lockTime + 0.025);

      const lockOscGain = ctx.createGain();
      lockOscGain.gain.setValueAtTime(0.16, lockTime);
      lockOscGain.gain.exponentialRampToValueAtTime(0.001, lockTime + 0.032);

      lockOsc.connect(lockOscGain);
      lockOscGain.connect(sfxBus);
      lockOsc.start(lockTime);
      lockOsc.stop(lockTime + 0.035);
      return;
    }

    if (stage === 'bolt') {
      // Two-part metallic slide-and-clack rack
      // Part 1: pull charging handle back
      const pullSrc = ctx.createBufferSource();
      pullSrc.buffer = buffers.white;

      const pullBp = ctx.createBiquadFilter();
      pullBp.type = 'bandpass';
      pullBp.frequency.setValueAtTime(2100, now);
      pullBp.frequency.exponentialRampToValueAtTime(3200, now + 0.085);
      pullBp.Q.setValueAtTime(3.2, now);

      const pullGain = ctx.createGain();
      pullGain.gain.setValueAtTime(0.001, now);
      pullGain.gain.linearRampToValueAtTime(0.19, now + 0.015);
      pullGain.gain.exponentialRampToValueAtTime(0.001, now + 0.095);

      pullSrc.connect(pullBp);
      pullBp.connect(pullGain);
      pullGain.connect(sfxBus);
      pullSrc.start(now, Math.random() * 1.4, 0.10);

      const pullMetal = ctx.createBufferSource();
      pullMetal.buffer = buffers.metal;
      pullMetal.playbackRate.setValueAtTime(1.45, now + 0.045);

      const pullMetalGain = ctx.createGain();
      pullMetalGain.gain.setValueAtTime(0.15, now + 0.045);
      pullMetalGain.gain.exponentialRampToValueAtTime(0.001, now + 0.105);

      pullMetal.connect(pullMetalGain);
      pullMetalGain.connect(sfxBus);
      pullMetal.start(now + 0.045, 0, 0.065);

      // Part 2: bolt slams forward into battery
      const clackTime = now + 0.135;
      const bodyOsc = ctx.createOscillator();
      bodyOsc.type = 'triangle';
      bodyOsc.frequency.setValueAtTime(240, clackTime);
      bodyOsc.frequency.exponentialRampToValueAtTime(88, clackTime + 0.045);

      const bodyGain = ctx.createGain();
      bodyGain.gain.setValueAtTime(0.32, clackTime);
      bodyGain.gain.exponentialRampToValueAtTime(0.001, clackTime + 0.06);

      bodyOsc.connect(bodyGain);
      bodyGain.connect(sfxBus);
      bodyOsc.start(clackTime);
      bodyOsc.stop(clackTime + 0.065);

      const clackSrc = ctx.createBufferSource();
      clackSrc.buffer = buffers.metal;
      clackSrc.playbackRate.setValueAtTime(0.95, clackTime);

      const clackGain = ctx.createGain();
      clackGain.gain.setValueAtTime(0.34, clackTime);
      clackGain.gain.exponentialRampToValueAtTime(0.001, clackTime + 0.095);

      clackSrc.connect(clackGain);
      clackGain.connect(sfxBus);
      clackSrc.start(clackTime, 0, 0.10);
      return;
    }

    // Default / 'start': crisp safety & mag-release click
    for (let i = 0; i < 2; i++) {
      const t = now + i * 0.022;
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(i === 0 ? 2600 : 1850, t);
      osc.frequency.exponentialRampToValueAtTime(i === 0 ? 1500 : 1100, t + 0.018);

      const g = ctx.createGain();
      g.gain.setValueAtTime(i === 0 ? 0.17 : 0.13, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.022);

      osc.connect(g);
      g.connect(sfxBus);
      osc.start(t);
      osc.stop(t + 0.025);
    }
  }

  /**
   * Surface bullet impact: 'metal' | 'concrete' | 'wet' | 'flesh'.
   */
  function playImpact(surface) {
    if (!isReady() || !buffers) return;
    const now = ctx.currentTime;
    if (now - lastImpactTime < 0.015) return;
    lastImpactTime = now;

    const p = randRange(0.9, 1.12);

    if (surface === 'metal') {
      // Ringing damped FM shipping container clang
      const carrier = ctx.createOscillator();
      carrier.type = 'sine';
      carrier.frequency.setValueAtTime(640 * p, now);

      const mod = ctx.createOscillator();
      mod.type = 'sine';
      mod.frequency.setValueAtTime(1610 * p, now);

      const modGain = ctx.createGain();
      modGain.gain.setValueAtTime(480, now);
      modGain.gain.exponentialRampToValueAtTime(18, now + 0.19);

      mod.connect(modGain);
      modGain.connect(carrier.frequency);

      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(1280 * p, now);
      bp.Q.setValueAtTime(1.8, now);

      const ringGain = ctx.createGain();
      ringGain.gain.setValueAtTime(0.001, now);
      ringGain.gain.linearRampToValueAtTime(0.28, now + 0.002);
      ringGain.gain.exponentialRampToValueAtTime(0.001, now + 0.25);

      carrier.connect(bp);
      bp.connect(ringGain);
      ringGain.connect(sfxBus);

      carrier.start(now);
      mod.start(now);
      carrier.stop(now + 0.26);
      mod.stop(now + 0.26);

      // Metallic spark ping impulse
      const imp = ctx.createBufferSource();
      imp.buffer = buffers.metal;
      imp.playbackRate.setValueAtTime(p * 1.1, now);

      const impGain = ctx.createGain();
      impGain.gain.setValueAtTime(0.24, now);
      impGain.gain.exponentialRampToValueAtTime(0.001, now + 0.14);

      imp.connect(impGain);
      impGain.connect(sfxBus);
      imp.start(now, 0, 0.15);
      return;
    }

    if (surface === 'wet') {
      // Splashy water hiss on wet pier
      const splashSrc = ctx.createBufferSource();
      splashSrc.buffer = buffers.white;

      const splashBp = ctx.createBiquadFilter();
      splashBp.type = 'bandpass';
      splashBp.frequency.setValueAtTime(2400 * p, now);
      splashBp.frequency.exponentialRampToValueAtTime(820 * p, now + 0.15);
      splashBp.Q.setValueAtTime(0.85, now);

      const splashGain = ctx.createGain();
      splashGain.gain.setValueAtTime(0.001, now);
      splashGain.gain.linearRampToValueAtTime(0.24, now + 0.004);
      splashGain.gain.exponentialRampToValueAtTime(0.001, now + 0.165);

      splashSrc.connect(splashBp);
      splashBp.connect(splashGain);
      splashGain.connect(sfxBus);
      splashSrc.start(now, Math.random() * 1.5, 0.18);

      // Subtle liquid droplet blip
      const dropOsc = ctx.createOscillator();
      dropOsc.type = 'sine';
      dropOsc.frequency.setValueAtTime(480 * p, now + 0.01);
      dropOsc.frequency.exponentialRampToValueAtTime(980 * p, now + 0.055);

      const dropGain = ctx.createGain();
      dropGain.gain.setValueAtTime(0.08, now + 0.01);
      dropGain.gain.exponentialRampToValueAtTime(0.001, now + 0.06);

      dropOsc.connect(dropGain);
      dropGain.connect(sfxBus);
      dropOsc.start(now + 0.01);
      dropOsc.stop(now + 0.065);
      return;
    }

    if (surface === 'flesh') {
      // Low damped tactical vest / body impact thud
      const thudOsc = ctx.createOscillator();
      thudOsc.type = 'sine';
      thudOsc.frequency.setValueAtTime(145 * p, now);
      thudOsc.frequency.exponentialRampToValueAtTime(52 * p, now + 0.075);

      const thudGain = ctx.createGain();
      thudGain.gain.setValueAtTime(0.32, now);
      thudGain.gain.exponentialRampToValueAtTime(0.001, now + 0.09);

      thudOsc.connect(thudGain);
      thudGain.connect(sfxBus);
      thudOsc.start(now);
      thudOsc.stop(now + 0.095);

      const dampedSrc = ctx.createBufferSource();
      dampedSrc.buffer = buffers.white;

      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(460 * p, now);

      const noiseGain = ctx.createGain();
      noiseGain.gain.setValueAtTime(0.22, now);
      noiseGain.gain.exponentialRampToValueAtTime(0.001, now + 0.065);

      dampedSrc.connect(lp);
      lp.connect(noiseGain);
      noiseGain.connect(sfxBus);
      dampedSrc.start(now, Math.random() * 1.5, 0.075);
      return;
    }

    // Default / 'concrete': dry gritty crunch + occasional faint ricochet zip
    const crunchSrc = ctx.createBufferSource();
    crunchSrc.buffer = buffers.white;

    const crunchBp = ctx.createBiquadFilter();
    crunchBp.type = 'bandpass';
    crunchBp.frequency.setValueAtTime(1650 * p, now);
    crunchBp.Q.setValueAtTime(1.3, now);

    const crunchGain = ctx.createGain();
    crunchGain.gain.setValueAtTime(0.001, now);
    crunchGain.gain.linearRampToValueAtTime(0.26, now + 0.002);
    crunchGain.gain.exponentialRampToValueAtTime(0.001, now + 0.095);

    crunchSrc.connect(crunchBp);
    crunchBp.connect(crunchGain);
    crunchGain.connect(sfxBus);
    crunchSrc.start(now, Math.random() * 1.5, 0.105);

    const stoneOsc = ctx.createOscillator();
    stoneOsc.type = 'triangle';
    stoneOsc.frequency.setValueAtTime(185 * p, now);
    stoneOsc.frequency.exponentialRampToValueAtTime(68 * p, now + 0.048);

    const stoneGain = ctx.createGain();
    stoneGain.gain.setValueAtTime(0.20, now);
    stoneGain.gain.exponentialRampToValueAtTime(0.001, now + 0.055);

    stoneOsc.connect(stoneGain);
    stoneGain.connect(sfxBus);
    stoneOsc.start(now);
    stoneOsc.stop(now + 0.06);

    if (Math.random() < 0.35) {
      const zipOsc = ctx.createOscillator();
      zipOsc.type = 'sine';
      zipOsc.frequency.setValueAtTime(2900 * p, now + 0.008);
      zipOsc.frequency.exponentialRampToValueAtTime(1150 * p, now + 0.11);

      const zipGain = ctx.createGain();
      zipGain.gain.setValueAtTime(0.045, now + 0.008);
      zipGain.gain.exponentialRampToValueAtTime(0.001, now + 0.115);

      zipOsc.connect(zipGain);
      zipGain.connect(sfxBus);
      zipOsc.start(now + 0.008);
      zipOsc.stop(now + 0.12);
    }
  }

  /**
   * Tactical hit confirmation tick (body) or dual-harmonic bell/crunch ping (headshot).
   */
  function playHitmarker(headshot) {
    if (!isReady() || !buffers) return;
    const now = ctx.currentTime;

    if (headshot) {
      // Sharp dual-harmonic metallic bell + helmet crunch ping
      const osc1 = ctx.createOscillator();
      osc1.type = 'sine';
      osc1.frequency.setValueAtTime(2380, now);
      osc1.frequency.exponentialRampToValueAtTime(2290, now + 0.15);

      const osc2 = ctx.createOscillator();
      osc2.type = 'triangle';
      osc2.frequency.setValueAtTime(3570, now);
      osc2.frequency.exponentialRampToValueAtTime(3420, now + 0.14);

      const bellGain = ctx.createGain();
      bellGain.gain.setValueAtTime(0.001, now);
      bellGain.gain.linearRampToValueAtTime(0.26, now + 0.002);
      bellGain.gain.exponentialRampToValueAtTime(0.001, now + 0.17);

      osc1.connect(bellGain);
      osc2.connect(bellGain);
      bellGain.connect(sfxBus);

      osc1.start(now);
      osc2.start(now);
      osc1.stop(now + 0.18);
      osc2.stop(now + 0.18);

      // Helmet crunch transient
      const crunch = ctx.createBufferSource();
      crunch.buffer = buffers.white;

      const hp = ctx.createBiquadFilter();
      hp.type = 'bandpass';
      hp.frequency.setValueAtTime(2900, now);
      hp.Q.setValueAtTime(1.5, now);

      const cGain = ctx.createGain();
      cGain.gain.setValueAtTime(0.28, now);
      cGain.gain.exponentialRampToValueAtTime(0.001, now + 0.042);

      crunch.connect(hp);
      hp.connect(cGain);
      cGain.connect(sfxBus);
      crunch.start(now, Math.random() * 1.5, 0.05);
      return;
    }

    // Crisp tactical body hit tick
    const tickOsc = ctx.createOscillator();
    tickOsc.type = 'triangle';
    tickOsc.frequency.setValueAtTime(1920, now);
    tickOsc.frequency.exponentialRampToValueAtTime(1180, now + 0.026);

    const tickGain = ctx.createGain();
    tickGain.gain.setValueAtTime(0.24, now);
    tickGain.gain.exponentialRampToValueAtTime(0.001, now + 0.032);

    tickOsc.connect(tickGain);
    tickGain.connect(sfxBus);
    tickOsc.start(now);
    tickOsc.stop(now + 0.036);

    const snapSrc = ctx.createBufferSource();
    snapSrc.buffer = buffers.white;

    const snapHp = ctx.createBiquadFilter();
    snapHp.type = 'highpass';
    snapHp.frequency.setValueAtTime(3600, now);

    const snapGain = ctx.createGain();
    snapGain.gain.setValueAtTime(0.16, now);
    snapGain.gain.exponentialRampToValueAtTime(0.001, now + 0.02);

    snapSrc.connect(snapHp);
    snapHp.connect(snapGain);
    snapGain.connect(sfxBus);
    snapSrc.start(now, Math.random() * 1.5, 0.025);
  }

  /**
   * Distance-attenuated low-pass muffled enemy rifle crack with stereo rolloff.
   */
  function playEnemyShot(distance = 22) {
    if (!isReady() || !buffers) return;
    const now = ctx.currentTime;
    if (now - lastEnemyShotTime < 0.025) return;
    lastEnemyShotTime = now;

    const dist = Math.max(1, Number.isFinite(distance) ? distance : 22);
    const att = clamp(1 / (1 + dist * 0.068), 0.07, 0.68);
    const cutoff = clamp(4200 / (1 + dist * 0.085), 720, 4200);
    const pitch = randRange(0.88, 1.06);
    const pan = randRange(-0.55, 0.55);

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(cutoff, now);
    lp.Q.setValueAtTime(0.8, now);

    const outGain = ctx.createGain();
    outGain.gain.setValueAtTime(att, now);

    lp.connect(outGain);
    connectWithOptionalPan(outGain, sfxBus, pan);

    // Muffled noise crack
    const noiseSrc = ctx.createBufferSource();
    noiseSrc.buffer = buffers.white;

    const nGain = ctx.createGain();
    nGain.gain.setValueAtTime(0.001, now);
    nGain.gain.linearRampToValueAtTime(0.55, now + 0.003);
    nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.115);

    noiseSrc.connect(nGain);
    nGain.connect(lp);
    noiseSrc.start(now, Math.random() * 1.5, 0.125);

    // Low rifle body punch
    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(132 * pitch, now);
    osc.frequency.exponentialRampToValueAtTime(46 * pitch, now + 0.065);

    const oGain = ctx.createGain();
    oGain.gain.setValueAtTime(0.28, now);
    oGain.gain.exponentialRampToValueAtTime(0.001, now + 0.085);

    osc.connect(oGain);
    oGain.connect(lp);
    osc.start(now);
    osc.stop(now + 0.09);

    // Subtle distant harbor echo
    const echoTime = now + 0.085;
    const echoSrc = ctx.createBufferSource();
    echoSrc.buffer = buffers.pink;

    const eGain = ctx.createGain();
    eGain.gain.setValueAtTime(0.14, echoTime);
    eGain.gain.exponentialRampToValueAtTime(0.001, echoTime + 0.21);

    echoSrc.connect(eGain);
    eGain.connect(lp);
    echoSrc.start(echoTime, Math.random() * 2.5, 0.22);
  }

  /**
   * Visceral low thump + brief muffled ear-ring dip on master filter.
   */
  function playPlayerHit() {
    if (!isReady() || !buffers) return;
    const now = ctx.currentTime;

    // Low visceral chest impact
    const thumpOsc = ctx.createOscillator();
    thumpOsc.type = 'sine';
    thumpOsc.frequency.setValueAtTime(118, now);
    thumpOsc.frequency.exponentialRampToValueAtTime(34, now + 0.16);

    const thumpGain = ctx.createGain();
    thumpGain.gain.setValueAtTime(0.001, now);
    thumpGain.gain.linearRampToValueAtTime(0.58, now + 0.004);
    thumpGain.gain.exponentialRampToValueAtTime(0.001, now + 0.21);

    thumpOsc.connect(thumpGain);
    thumpGain.connect(sfxBus);
    thumpOsc.start(now);
    thumpOsc.stop(now + 0.22);

    // Damped kevlar impact burst
    const hitSrc = ctx.createBufferSource();
    hitSrc.buffer = buffers.brown;

    const hitLp = ctx.createBiquadFilter();
    hitLp.type = 'lowpass';
    hitLp.frequency.setValueAtTime(520, now);

    const hitGain = ctx.createGain();
    hitGain.gain.setValueAtTime(0.38, now);
    hitGain.gain.exponentialRampToValueAtTime(0.001, now + 0.11);

    hitSrc.connect(hitLp);
    hitLp.connect(hitGain);
    hitGain.connect(sfxBus);
    hitSrc.start(now, Math.random() * 2.5, 0.12);

    // Brief muffled hearing dip via master lowpass filter
    if (masterFilter) {
      masterFilter.frequency.cancelScheduledValues(now);
      masterFilter.frequency.setValueAtTime(Math.max(680, masterFilter.frequency.value), now);
      masterFilter.frequency.exponentialRampToValueAtTime(680, now + 0.035);
      masterFilter.frequency.exponentialRampToValueAtTime(20000, now + 0.52);
    }

    // Subtle short ear-ring tone (routes straight to masterGain to sit gently above dip)
    const ringOsc = ctx.createOscillator();
    ringOsc.type = 'sine';
    ringOsc.frequency.setValueAtTime(3850, now);

    const ringGain = ctx.createGain();
    ringGain.gain.setValueAtTime(0.0001, now);
    ringGain.gain.linearRampToValueAtTime(0.028, now + 0.04);
    ringGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.45);

    ringOsc.connect(ringGain);
    ringGain.connect(masterGain);
    ringOsc.start(now);
    ringOsc.stop(now + 0.46);
  }

  /**
   * Enemy defeat: tactical radio static chirp cut-off + heavy gear thud onto wet pier.
   */
  function playEnemyDeath() {
    if (!isReady() || !buffers) return;
    const now = ctx.currentTime;

    // 1. Radio squelch static + dead-comms chirp cut-off
    const staticSrc = ctx.createBufferSource();
    staticSrc.buffer = buffers.white;

    const radioBp = ctx.createBiquadFilter();
    radioBp.type = 'bandpass';
    radioBp.frequency.setValueAtTime(1950, now);
    radioBp.Q.setValueAtTime(3.2, now);

    const staticGain = ctx.createGain();
    staticGain.gain.setValueAtTime(0.001, now);
    staticGain.gain.linearRampToValueAtTime(0.14, now + 0.006);
    staticGain.gain.setValueAtTime(0.12, now + 0.065);
    staticGain.gain.exponentialRampToValueAtTime(0.001, now + 0.095);

    staticSrc.connect(radioBp);
    radioBp.connect(staticGain);
    staticGain.connect(sfxBus);
    staticSrc.start(now, Math.random() * 1.5, 0.10);

    const chirpOsc = ctx.createOscillator();
    chirpOsc.type = 'sine';
    chirpOsc.frequency.setValueAtTime(1520, now + 0.025);
    chirpOsc.frequency.exponentialRampToValueAtTime(840, now + 0.088);

    const chirpGain = ctx.createGain();
    chirpGain.gain.setValueAtTime(0.085, now + 0.025);
    chirpGain.gain.exponentialRampToValueAtTime(0.001, now + 0.095);

    chirpOsc.connect(chirpGain);
    chirpGain.connect(sfxBus);
    chirpOsc.start(now + 0.025);
    chirpOsc.stop(now + 0.10);

    // 2. Heavy armored body & gear thud onto wet pier
    const thudTime = now + 0.08;
    const thudOsc = ctx.createOscillator();
    thudOsc.type = 'triangle';
    thudOsc.frequency.setValueAtTime(98, thudTime);
    thudOsc.frequency.exponentialRampToValueAtTime(38, thudTime + 0.14);

    const thudGain = ctx.createGain();
    thudGain.gain.setValueAtTime(0.32, thudTime);
    thudGain.gain.exponentialRampToValueAtTime(0.001, thudTime + 0.18);

    thudOsc.connect(thudGain);
    thudGain.connect(sfxBus);
    thudOsc.start(thudTime);
    thudOsc.stop(thudTime + 0.19);

    const gearSrc = ctx.createBufferSource();
    gearSrc.buffer = buffers.metal;
    gearSrc.playbackRate.setValueAtTime(0.75, thudTime);

    const gearLp = ctx.createBiquadFilter();
    gearLp.type = 'lowpass';
    gearLp.frequency.setValueAtTime(1400, thudTime);

    const gearGain = ctx.createGain();
    gearGain.gain.setValueAtTime(0.14, thudTime);
    gearGain.gain.exponentialRampToValueAtTime(0.001, thudTime + 0.12);

    gearSrc.connect(gearLp);
    gearLp.connect(gearGain);
    gearGain.connect(sfxBus);
    gearSrc.start(thudTime, 0, 0.13);
  }

  /**
   * Deep atmospheric maritime harbor foghorn signaling a new wave.
   */
  function playWaveHorn() {
    if (!isReady() || !buffers) return;
    const now = ctx.currentTime;

    const hornFilter = ctx.createBiquadFilter();
    hornFilter.type = 'lowpass';
    hornFilter.frequency.setValueAtTime(150, now);
    hornFilter.frequency.exponentialRampToValueAtTime(510, now + 0.55);
    hornFilter.frequency.setValueAtTime(480, now + 1.45);
    hornFilter.frequency.exponentialRampToValueAtTime(175, now + 3.5);
    hornFilter.Q.setValueAtTime(1.6, now);

    const hornGain = ctx.createGain();
    hornGain.gain.setValueAtTime(0.0001, now);
    hornGain.gain.linearRampToValueAtTime(0.30, now + 0.48);
    hornGain.gain.setValueAtTime(0.27, now + 1.45);
    hornGain.gain.exponentialRampToValueAtTime(0.0001, now + 3.65);

    hornFilter.connect(hornGain);
    hornGain.connect(sfxBus);

    // Detuned low sawtooths + ominous fifth harmonic for thick brassy maritime horn
    const voiceSpecs = [
      { type: 'sawtooth', freq: 61.74, gain: 0.45 }, // B1
      { type: 'sawtooth', freq: 62.22, gain: 0.42 }, // B1 detuned
      { type: 'triangle', freq: 92.50, gain: 0.22 }, // F#2
      { type: 'sawtooth', freq: 123.47, gain: 0.14 }, // B2
    ];

    for (let i = 0; i < voiceSpecs.length; i++) {
      const spec = voiceSpecs[i];
      const osc = ctx.createOscillator();
      osc.type = spec.type;
      osc.frequency.setValueAtTime(spec.freq * 0.985, now);
      osc.frequency.linearRampToValueAtTime(spec.freq, now + 0.35);
      osc.frequency.linearRampToValueAtTime(spec.freq * 0.992, now + 3.5);

      const g = ctx.createGain();
      g.gain.setValueAtTime(spec.gain, now);

      osc.connect(g);
      g.connect(hornFilter);
      osc.start(now);
      osc.stop(now + 3.7);
    }

    // Subtle air/steam pressure texture
    const airSrc = ctx.createBufferSource();
    airSrc.buffer = buffers.brown;

    const airBp = ctx.createBiquadFilter();
    airBp.type = 'bandpass';
    airBp.frequency.setValueAtTime(260, now);
    airBp.Q.setValueAtTime(1.2, now);

    const airGain = ctx.createGain();
    airGain.gain.setValueAtTime(0.0001, now);
    airGain.gain.linearRampToValueAtTime(0.09, now + 0.45);
    airGain.gain.exponentialRampToValueAtTime(0.0001, now + 3.4);

    airSrc.connect(airBp);
    airBp.connect(airGain);
    airGain.connect(sfxBus);
    airSrc.start(now, Math.random() * 1.5, 3.5);
  }

  /**
   * Deep rolling filtered thunder rumble + distant lightning crackle scaled by intensity (0..1).
   */
  function playThunder(intensity = 0.7) {
    if (!isReady() || !buffers) return;
    const now = ctx.currentTime;
    const lv = clamp(Number.isFinite(intensity) ? intensity : 0.7, 0.15, 1.0);
    const duration = 3.2 + lv * 1.9;

    // 1. Distant atmospheric lightning crackle bursts
    if (lv > 0.3) {
      const cracks = lv > 0.7 ? 3 : 2;
      for (let i = 0; i < cracks; i++) {
        const t = now + i * randRange(0.07, 0.14);
        const crackSrc = ctx.createBufferSource();
        crackSrc.buffer = buffers.white;

        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.setValueAtTime(randRange(950, 2100), t);
        bp.Q.setValueAtTime(1.1, t);

        const g = ctx.createGain();
        const peak = (0.14 + lv * 0.18) * (1 - i * 0.22);
        g.gain.setValueAtTime(0.001, t);
        g.gain.linearRampToValueAtTime(peak, t + 0.012);
        g.gain.exponentialRampToValueAtTime(0.001, t + randRange(0.16, 0.34));

        crackSrc.connect(bp);
        bp.connect(g);
        connectWithOptionalPan(g, sfxBus, randRange(-0.45, 0.45));
        crackSrc.start(t, Math.random() * 1.4, 0.38);
      }
    }

    // 2. Deep rolling storm rumble (stereo brown noise with sweeping lowpass)
    const rumbleSrc = ctx.createBufferSource();
    rumbleSrc.buffer = buffers.brown;
    rumbleSrc.loop = true;

    const rumbleLp = ctx.createBiquadFilter();
    rumbleLp.type = 'lowpass';
    rumbleLp.frequency.setValueAtTime(240 + lv * 360, now);
    rumbleLp.frequency.exponentialRampToValueAtTime(140 + lv * 110, now + 0.9);
    rumbleLp.frequency.exponentialRampToValueAtTime(62, now + duration);
    rumbleLp.Q.setValueAtTime(0.95, now);

    const rumbleGain = ctx.createGain();
    const peakGain = 0.24 + lv * 0.38;
    rumbleGain.gain.setValueAtTime(0.0001, now);
    rumbleGain.gain.linearRampToValueAtTime(peakGain, now + 0.18);
    rumbleGain.gain.linearRampToValueAtTime(peakGain * 0.55, now + 0.55);
    rumbleGain.gain.linearRampToValueAtTime(peakGain * 0.78, now + 0.95);
    rumbleGain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    rumbleSrc.connect(rumbleLp);
    rumbleLp.connect(rumbleGain);
    rumbleGain.connect(sfxBus);
    rumbleSrc.start(now, Math.random() * 2.0, duration + 0.05);

    // 3. Sub-bass atmospheric pressure wave
    const subOsc = ctx.createOscillator();
    subOsc.type = 'sine';
    subOsc.frequency.setValueAtTime(52, now);
    subOsc.frequency.exponentialRampToValueAtTime(28, now + 1.35);

    const subGain = ctx.createGain();
    subGain.gain.setValueAtTime(0.0001, now);
    subGain.gain.linearRampToValueAtTime(0.12 + lv * 0.16, now + 0.12);
    subGain.gain.exponentialRampToValueAtTime(0.0001, now + 1.45);

    subOsc.connect(subGain);
    subGain.connect(sfxBus);
    subOsc.start(now);
    subOsc.stop(now + 1.5);
  }

  /**
   * Smoothly modulates low atmospheric combat tension drone and rain balance (0..1).
   */
  function setCombatIntensity(level) {
    combatIntensity = clamp(Number.isFinite(level) ? level : 0, 0, 1);
    applyCombatIntensity(combatIntensity);
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    ambienceStarted = false;

    for (let i = 0; i < ambienceNodes.sources.length; i++) {
      try {
        ambienceNodes.sources[i].stop();
        ambienceNodes.sources[i].disconnect();
      } catch {
        // Ignore already-stopped nodes
      }
    }
    for (let i = 0; i < ambienceNodes.oscillators.length; i++) {
      try {
        ambienceNodes.oscillators[i].stop();
        ambienceNodes.oscillators[i].disconnect();
      } catch {
        // Ignore already-stopped nodes
      }
    }

    ambienceNodes.sources.length = 0;
    ambienceNodes.oscillators.length = 0;
    ambienceNodes.rainHissGain = null;
    ambienceNodes.rainBodyGain = null;
    ambienceNodes.windGain = null;
    ambienceNodes.tensionGain = null;
    ambienceNodes.tensionFilter = null;

    if (ctx) {
      try {
        const res = ctx.close();
        if (res && typeof res.catch === 'function') {
          res.catch(() => {});
        }
      } catch {
        // Ignore close errors
      }
    }

    ctx = null;
    masterFilter = null;
    masterGain = null;
    compressor = null;
    sfxBus = null;
    ambienceBus = null;
    buffers = null;
  }

  return {
    unlock,
    setMuted,
    isMuted,
    playShot,
    playDryFire,
    playReload,
    playImpact,
    playHitmarker,
    playEnemyShot,
    playPlayerHit,
    playEnemyDeath,
    playWaveHorn,
    playThunder,
    setCombatIntensity,
    dispose,
  };
}
