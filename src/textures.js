import * as THREE from 'three';

function makeSeededRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function createCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

const CONTAINER_PALETTES = {
  rustRed: { base: '#6e231e', dark: '#3f120f', light: '#8b322a', code: 'MRLU 482910', logo: 'PACIFIC LINE', stripe: '#d99a26' },
  navy: { base: '#1a2f4a', dark: '#0e1b2d', light: '#284569', code: 'HBRU 719304', logo: 'NORTHSEA', stripe: '#d9d9d9' },
  slateBlue: { base: '#2a4152', dark: '#172530', light: '#3b586e', code: 'COSU 204815', logo: 'OCEANIC', stripe: '#f0b840' },
  olive: { base: '#333f2b', dark: '#1e2619', light: '#47563c', code: 'MSCU 903421', logo: 'CARGO OPS', stripe: '#c8b464' },
  ochre: { base: '#7d561f', dark: '#4c3310', light: '#9c6e2c', code: 'EVGU 551092', logo: 'HARBOR FREIGHT', stripe: '#222222' },
  teal: { base: '#1b4749', dark: '#0f2a2b', light: '#286265', code: 'NYKU 338760', logo: 'MARITIME', stripe: '#e6e6e6' },
  charcoal: { base: '#282d33', dark: '#171a1e', light: '#3b424a', code: 'HLXU 664219', logo: 'KAIROS LOG', stripe: '#c94a38' },
};

function buildContainerColorTexture(palette, seed) {
  const w = 1024;
  const h = 512;
  const canvas = createCanvas(w, h);
  const ctx = canvas.getContext('2d');
  const rng = makeSeededRng(seed);

  // Base weathered paint gradient (darker wet splash at bottom, slightly faded top)
  const bg = ctx.createLinearGradient(0, 0, 0, h);
  bg.addColorStop(0, palette.light);
  bg.addColorStop(0.12, palette.base);
  bg.addColorStop(0.78, palette.base);
  bg.addColorStop(1, palette.dark);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  // Top & bottom structural frame beams
  ctx.fillStyle = palette.dark;
  ctx.fillRect(0, 0, w, 34);
  ctx.fillRect(0, h - 38, w, 38);
  ctx.fillRect(0, 0, 26, h);
  ctx.fillRect(w - 26, 0, 26, h);

  // Corrugated vertical steel ribs (classic ISO shipping container profile)
  const ribCount = 34;
  const innerX = 28;
  const innerW = w - 56;
  const ribW = innerW / ribCount;
  for (let i = 0; i < ribCount; i++) {
    const x = innerX + i * ribW;
    const g = ctx.createLinearGradient(x, 0, x + ribW, 0);
    g.addColorStop(0.0, 'rgba(0,0,0,0.42)');
    g.addColorStop(0.18, 'rgba(255,255,255,0.12)');
    g.addColorStop(0.45, 'rgba(255,255,255,0.03)');
    g.addColorStop(0.68, 'rgba(0,0,0,0.34)');
    g.addColorStop(0.88, 'rgba(0,0,0,0.18)');
    g.addColorStop(1.0, 'rgba(0,0,0,0.42)');
    ctx.fillStyle = g;
    ctx.fillRect(x, 34, ribW, h - 72);
  }

  // Horizontal subtle weld seam
  ctx.fillStyle = 'rgba(0,0,0,0.28)';
  ctx.fillRect(0, 34, w, 4);
  ctx.fillRect(0, h - 42, w, 4);

  // Rust streaks dripping from top rail & panel seams
  for (let i = 0; i < 65; i++) {
    const rx = 20 + rng() * (w - 40);
    const ry = rng() < 0.65 ? 24 + rng() * 30 : 120 + rng() * 280;
    const rw = 4 + rng() * 24;
    const rh = 30 + rng() * 190;
    const rg = ctx.createLinearGradient(rx, ry, rx, ry + rh);
    const alpha = 0.22 + rng() * 0.42;
    rg.addColorStop(0, `rgba(110, 44, 16, ${alpha})`);
    rg.addColorStop(0.5, `rgba(82, 32, 12, ${alpha * 0.7})`);
    rg.addColorStop(1, 'rgba(60, 22, 10, 0)');
    ctx.fillStyle = rg;
    ctx.fillRect(rx, ry, rw, rh);
  }

  // Rust patches & salt grime near bottom edge
  for (let i = 0; i < 42; i++) {
    const px = rng() * w;
    const py = h - 90 + rng() * 80;
    const rad = 12 + rng() * 44;
    const radGrad = ctx.createRadialGradient(px, py, 2, px, py, rad);
    radGrad.addColorStop(0, `rgba(74, 30, 12, ${0.35 + rng() * 0.3})`);
    radGrad.addColorStop(1, 'rgba(50, 20, 10, 0)');
    ctx.fillStyle = radGrad;
    ctx.beginPath();
    ctx.arc(px, py, rad, 0, Math.PI * 2);
    ctx.fill();
  }

  // Paint scratches / bare metal scuffs
  ctx.strokeStyle = 'rgba(185, 195, 205, 0.24)';
  for (let i = 0; i < 45; i++) {
    const sx = rng() * w;
    const sy = 40 + rng() * (h - 90);
    ctx.lineWidth = 1 + rng() * 1.6;
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.lineTo(sx + (rng() - 0.5) * 70, sy + (rng() - 0.5) * 26);
    ctx.stroke();
  }

  // Accent stripe band
  ctx.fillStyle = palette.stripe;
  ctx.globalAlpha = 0.76;
  ctx.fillRect(46, 175, 260, 12);
  ctx.globalAlpha = 1.0;

  // Stenciled company logo & ISO container markings
  ctx.fillStyle = 'rgba(235, 240, 242, 0.78)';
  ctx.font = 'bold 50px monospace';
  ctx.fillText(palette.logo, 48, 160);

  ctx.font = 'bold 26px monospace';
  ctx.fillText(palette.code, w - 265, 86);
  ctx.font = 'bold 20px monospace';
  ctx.fillStyle = 'rgba(225, 232, 238, 0.65)';
  ctx.fillText('45G1  ISO-1AAA', w - 265, 114);
  ctx.font = '16px monospace';
  ctx.fillText('MAX GROSS 30,480 KG', w - 265, 146);
  ctx.fillText('TARE       3,820 KG', w - 265, 168);
  ctx.fillText('PAYLOAD   26,660 KG', w - 265, 190);

  // Corner hazard yellow/black stripes
  ctx.save();
  ctx.beginPath();
  ctx.rect(42, h - 102, 118, 44);
  ctx.clip();
  ctx.fillStyle = '#c99b1e';
  ctx.fillRect(42, h - 102, 118, 44);
  ctx.fillStyle = '#181a1c';
  for (let x = 20; x < 180; x += 22) {
    ctx.beginPath();
    ctx.moveTo(x, h - 102);
    ctx.lineTo(x + 11, h - 102);
    ctx.lineTo(x - 10, h - 58);
    ctx.lineTo(x - 21, h - 58);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();

  // Rainwater vertical wet streaks overlay
  for (let i = 0; i < 85; i++) {
    const wx = rng() * w;
    ctx.fillStyle = `rgba(10, 18, 28, ${0.06 + rng() * 0.14})`;
    ctx.fillRect(wx, 0, 2 + rng() * 5, h);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

function buildContainerBumpAndRoughness() {
  const w = 512;
  const h = 256;
  const bumpCanvas = createCanvas(w, h);
  const bCtx = bumpCanvas.getContext('2d');
  const roughCanvas = createCanvas(w, h);
  const rCtx = roughCanvas.getContext('2d');
  const rng = makeSeededRng(9021);

  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, w, h);

  // Wet painted metal is moderately glossy (roughness ~ 0.34), with rougher rust spots
  rCtx.fillStyle = '#585858';
  rCtx.fillRect(0, 0, w, h);

  // Corrugated ribs bump height
  const ribCount = 34;
  const innerX = 14;
  const innerW = w - 28;
  const ribW = innerW / ribCount;
  for (let i = 0; i < ribCount; i++) {
    const x = innerX + i * ribW;
    const g = bCtx.createLinearGradient(x, 0, x + ribW, 0);
    g.addColorStop(0.0, '#2a2a2a');
    g.addColorStop(0.22, '#e8e8e8');
    g.addColorStop(0.55, '#dcdcdc');
    g.addColorStop(0.75, '#2a2a2a');
    g.addColorStop(1.0, '#363636');
    bCtx.fillStyle = g;
    bCtx.fillRect(x, 18, ribW, h - 36);
  }

  // Frame rails raised
  bCtx.fillStyle = '#f0f0f0';
  bCtx.fillRect(0, 0, w, 17);
  bCtx.fillRect(0, h - 19, w, 19);
  bCtx.fillRect(0, 0, 13, h);
  bCtx.fillRect(w - 13, 0, 13, h);

  // Wet rainwater rivulets (smoother / darker roughness) + rough rust blotches (brighter roughness)
  for (let i = 0; i < 90; i++) {
    const rx = rng() * w;
    rCtx.fillStyle = 'rgba(26, 26, 26, 0.45)';
    rCtx.fillRect(rx, 0, 1.5 + rng() * 3, h);
  }
  for (let i = 0; i < 45; i++) {
    const px = rng() * w;
    const py = rng() * h;
    const rad = 6 + rng() * 24;
    const rg = rCtx.createRadialGradient(px, py, 1, px, py, rad);
    rg.addColorStop(0, 'rgba(215, 215, 215, 0.72)');
    rg.addColorStop(1, 'rgba(110, 110, 110, 0)');
    rCtx.fillStyle = rg;
    rCtx.beginPath();
    rCtx.arc(px, py, rad, 0, Math.PI * 2);
    rCtx.fill();
  }

  const bumpTex = new THREE.CanvasTexture(bumpCanvas);
  bumpTex.anisotropy = 4;
  const roughTex = new THREE.CanvasTexture(roughCanvas);
  roughTex.anisotropy = 4;
  return { bumpTex, roughTex };
}

function buildWetAsphaltMaps() {
  const size = 1024;
  const colorCanvas = createCanvas(size, size);
  const cCtx = colorCanvas.getContext('2d');
  const roughCanvas = createCanvas(size, size);
  const rCtx = roughCanvas.getContext('2d');
  const bumpCanvas = createCanvas(size, size);
  const bCtx = bumpCanvas.getContext('2d');
  const rng = makeSeededRng(4242);

  // Dark rain-soaked asphalt base
  cCtx.fillStyle = '#1b2028';
  cCtx.fillRect(0, 0, size, size);

  // Base damp asphalt roughness (~0.52)
  rCtx.fillStyle = '#828282';
  rCtx.fillRect(0, 0, size, size);

  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, size, size);

  // Concrete / asphalt aggregate speckle
  for (let i = 0; i < 16000; i++) {
    const x = rng() * size;
    const y = rng() * size;
    const v = 22 + Math.floor(rng() * 34);
    const sz = 1 + rng() * 2.4;
    cCtx.fillStyle = `rgb(${v}, ${v + 4}, ${v + 10})`;
    cCtx.fillRect(x, y, sz, sz);

    const bv = 95 + Math.floor(rng() * 68);
    bCtx.fillStyle = `rgb(${bv},${bv},${bv})`;
    bCtx.fillRect(x, y, sz, sz);
  }

  // Concrete pier expansion joint grid (4x4 slabs per tile)
  const step = size / 4;
  cCtx.strokeStyle = 'rgba(7, 10, 14, 0.8)';
  cCtx.lineWidth = 4;
  bCtx.strokeStyle = '#181818';
  bCtx.lineWidth = 5;
  for (let g = 0; g <= size; g += step) {
    cCtx.beginPath(); cCtx.moveTo(g, 0); cCtx.lineTo(g, size); cCtx.stroke();
    cCtx.beginPath(); cCtx.moveTo(0, g); cCtx.lineTo(size, g); cCtx.stroke();
    bCtx.beginPath(); bCtx.moveTo(g, 0); bCtx.lineTo(g, size); bCtx.stroke();
    bCtx.beginPath(); bCtx.moveTo(0, g); bCtx.lineTo(size, g); bCtx.stroke();
  }

  // Subtle faded dock yellow lane markings
  cCtx.fillStyle = 'rgba(185, 142, 42, 0.34)';
  cCtx.fillRect(size * 0.48, 0, 14, size);
  cCtx.fillStyle = 'rgba(180, 188, 198, 0.16)';
  for (let y = 30; y < size; y += 140) {
    cCtx.fillRect(size * 0.12, y, 8, 65);
    cCtx.fillRect(size * 0.88, y, 8, 65);
  }

  // Organic mirror-gloss puddles (darkened albedo, very smooth roughness ~0.04, flat bump!)
  const puddles = [
    { x: 260, y: 310, rx: 165, ry: 115, rot: 0.3 },
    { x: 740, y: 240, rx: 145, ry: 100, rot: -0.4 },
    { x: 520, y: 740, rx: 210, ry: 135, rot: 0.15 },
    { x: 160, y: 810, rx: 110, ry: 85, rot: -0.2 },
    { x: 860, y: 760, rx: 130, ry: 95, rot: 0.5 },
    { x: 470, y: 460, rx: 120, ry: 80, rot: -0.6 },
  ];
  for (const p of puddles) {
    // Puddle wet gloss mask on roughness (soft wide edge, floor ~0.165 so night reflections stay realistic, never black holes)
    rCtx.save();
    rCtx.translate(p.x, p.y);
    rCtx.rotate(p.rot);
    const rg = rCtx.createRadialGradient(0, 0, p.ry * 0.08, 0, 0, p.rx);
    rg.addColorStop(0.0, 'rgba(42, 42, 42, 0.95)');
    rg.addColorStop(0.38, 'rgba(56, 56, 56, 0.80)');
    rg.addColorStop(0.70, 'rgba(88, 88, 88, 0.42)');
    rg.addColorStop(1.0, 'rgba(130, 130, 130, 0)');
    rCtx.fillStyle = rg;
    rCtx.scale(1, p.ry / p.rx);
    rCtx.beginPath();
    rCtx.arc(0, 0, p.rx, 0, Math.PI * 2);
    rCtx.fill();
    rCtx.restore();

    // Subtle cool-blue wet sky sheen inside puddle (avoid heavy black darkening)
    cCtx.save();
    cCtx.translate(p.x, p.y);
    cCtx.rotate(p.rot);
    const cg = cCtx.createRadialGradient(0, 0, p.ry * 0.08, 0, 0, p.rx);
    cg.addColorStop(0.0, 'rgba(24, 38, 56, 0.24)');
    cg.addColorStop(0.45, 'rgba(20, 32, 48, 0.16)');
    cg.addColorStop(0.78, 'rgba(18, 28, 42, 0.06)');
    cg.addColorStop(1.0, 'rgba(18, 28, 42, 0)');
    cCtx.fillStyle = cg;
    cCtx.scale(1, p.ry / p.rx);
    cCtx.beginPath();
    cCtx.arc(0, 0, p.rx, 0, Math.PI * 2);
    cCtx.fill();
    cCtx.restore();

    // Softly flatten bump inside standing water
    bCtx.save();
    bCtx.translate(p.x, p.y);
    bCtx.rotate(p.rot);
    const bg = bCtx.createRadialGradient(0, 0, p.ry * 0.12, 0, 0, p.rx);
    bg.addColorStop(0.0, 'rgba(128, 128, 128, 0.85)');
    bg.addColorStop(0.55, 'rgba(128, 128, 128, 0.55)');
    bg.addColorStop(1.0, 'rgba(128, 128, 128, 0)');
    bCtx.fillStyle = bg;
    bCtx.scale(1, p.ry / p.rx);
    bCtx.beginPath();
    bCtx.arc(0, 0, p.rx, 0, Math.PI * 2);
    bCtx.fill();
    bCtx.restore();
  }

  const setup = (canvas, isSRGB) => {
    const t = new THREE.CanvasTexture(canvas);
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(9, 11);
    t.anisotropy = 8;
    if (isSRGB) t.colorSpace = THREE.SRGBColorSpace;
    return t;
  };

  return {
    asphaltMap: setup(colorCanvas, true),
    asphaltRoughness: setup(roughCanvas, false),
    asphaltBump: setup(bumpCanvas, false),
  };
}

function buildConcreteBarrierTexture() {
  const c = createCanvas(512, 256);
  const ctx = c.getContext('2d');
  const rng = makeSeededRng(1337);

  ctx.fillStyle = '#484f57';
  ctx.fillRect(0, 0, 512, 256);

  for (let i = 0; i < 4000; i++) {
    const v = 50 + Math.floor(rng() * 48);
    ctx.fillStyle = `rgb(${v},${v + 2},${v + 5})`;
    ctx.fillRect(rng() * 512, rng() * 256, 2 + rng() * 3, 2 + rng() * 3);
  }

  // Yellow/black top hazard stripe
  ctx.fillStyle = '#c9971c';
  ctx.fillRect(0, 26, 512, 34);
  ctx.fillStyle = '#181b1f';
  for (let x = -40; x < 560; x += 40) {
    ctx.beginPath();
    ctx.moveTo(x, 26);
    ctx.lineTo(x + 20, 26);
    ctx.lineTo(x - 2, 60);
    ctx.lineTo(x - 22, 60);
    ctx.closePath();
    ctx.fill();
  }

  // Wet rainwater grime at base
  const grad = ctx.createLinearGradient(0, 150, 0, 256);
  grad.addColorStop(0, 'rgba(12,16,20,0)');
  grad.addColorStop(1, 'rgba(10,14,18,0.68)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 150, 512, 106);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function buildSpriteTextures() {
  // 1. Rain streak sprite
  const rainC = createCanvas(32, 128);
  const rCtx = rainC.getContext('2d');
  const rg = rCtx.createLinearGradient(16, 0, 16, 128);
  rg.addColorStop(0.0, 'rgba(180, 220, 255, 0)');
  rg.addColorStop(0.25, 'rgba(195, 228, 255, 0.35)');
  rg.addColorStop(0.75, 'rgba(225, 244, 255, 0.92)');
  rg.addColorStop(1.0, 'rgba(255, 255, 255, 0)');
  rCtx.fillStyle = rg;
  rCtx.beginPath();
  rCtx.ellipse(16, 64, 3.2, 60, 0, 0, Math.PI * 2);
  rCtx.fill();

  // 2. Water splash ripple ring
  const spC = createCanvas(128, 128);
  const spCtx = spC.getContext('2d');
  spCtx.strokeStyle = 'rgba(200, 232, 255, 0.9)';
  spCtx.lineWidth = 4;
  spCtx.beginPath();
  spCtx.arc(64, 64, 46, 0, Math.PI * 2);
  spCtx.stroke();
  spCtx.strokeStyle = 'rgba(170, 215, 255, 0.45)';
  spCtx.lineWidth = 2.5;
  spCtx.beginPath();
  spCtx.arc(64, 64, 28, 0, Math.PI * 2);
  spCtx.stroke();
  const spCore = spCtx.createRadialGradient(64, 64, 0, 64, 64, 16);
  spCore.addColorStop(0, 'rgba(235, 248, 255, 0.75)');
  spCore.addColorStop(1, 'rgba(190, 225, 255, 0)');
  spCtx.fillStyle = spCore;
  spCtx.beginPath();
  spCtx.arc(64, 64, 16, 0, Math.PI * 2);
  spCtx.fill();

  // 3. Soft drifting mist / smoke cloud
  const mC = createCanvas(256, 256);
  const mCtx = mC.getContext('2d');
  const blobs = [
    [128, 128, 108, 0.36],
    [92, 118, 76, 0.25],
    [164, 134, 72, 0.24],
    [122, 92, 62, 0.18],
  ];
  for (const [bx, by, br, ba] of blobs) {
    const mg = mCtx.createRadialGradient(bx, by, 4, bx, by, br);
    mg.addColorStop(0, `rgba(175, 204, 230, ${ba})`);
    mg.addColorStop(0.55, `rgba(130, 165, 198, ${ba * 0.45})`);
    mg.addColorStop(1, 'rgba(100, 135, 170, 0)');
    mCtx.fillStyle = mg;
    mCtx.beginPath();
    mCtx.arc(bx, by, br, 0, Math.PI * 2);
    mCtx.fill();
  }

  // 4. Star muzzle flash
  const mfC = createCanvas(256, 256);
  const mfCtx = mfC.getContext('2d');
  mfCtx.translate(128, 128);
  const glow = mfCtx.createRadialGradient(0, 0, 4, 0, 0, 118);
  glow.addColorStop(0.0, 'rgba(255, 255, 245, 1)');
  glow.addColorStop(0.22, 'rgba(255, 215, 120, 0.95)');
  glow.addColorStop(0.52, 'rgba(255, 125, 32, 0.45)');
  glow.addColorStop(1.0, 'rgba(255, 70, 10, 0)');
  mfCtx.fillStyle = glow;
  mfCtx.beginPath();
  mfCtx.arc(0, 0, 118, 0, Math.PI * 2);
  mfCtx.fill();

  const spikes = 6;
  for (let i = 0; i < spikes; i++) {
    mfCtx.save();
    mfCtx.rotate((i / spikes) * Math.PI * 2 + 0.18);
    const sg = mfCtx.createLinearGradient(0, 0, 122, 0);
    sg.addColorStop(0, 'rgba(255,255,245,0.95)');
    sg.addColorStop(0.45, 'rgba(255,195,88,0.72)');
    sg.addColorStop(1, 'rgba(255,110,20,0)');
    mfCtx.fillStyle = sg;
    mfCtx.beginPath();
    mfCtx.moveTo(0, -14);
    mfCtx.lineTo(122, 0);
    mfCtx.lineTo(0, 14);
    mfCtx.closePath();
    mfCtx.fill();
    mfCtx.restore();
  }

  // 5. Hot spark glow
  const skC = createCanvas(64, 64);
  const skCtx = skC.getContext('2d');
  const skg = skCtx.createRadialGradient(32, 32, 1, 32, 32, 30);
  skg.addColorStop(0, 'rgba(255,255,240,1)');
  skg.addColorStop(0.35, 'rgba(255,205,95,0.9)');
  skg.addColorStop(0.7, 'rgba(255,110,25,0.35)');
  skg.addColorStop(1, 'rgba(255,70,10,0)');
  skCtx.fillStyle = skg;
  skCtx.fillRect(0, 0, 64, 64);

  const toTex = (canvas, srgb = true) => {
    const t = new THREE.CanvasTexture(canvas);
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    t.needsUpdate = true;
    return t;
  };

  return {
    rainStreakTex: toTex(rainC, true),
    splashTex: toTex(spC, true),
    mistTex: toTex(mC, true),
    smokeTex: toTex(mC, true),
    muzzleTex: toTex(mfC, true),
    sparkTex: toTex(skC, true),
  };
}

function buildNightHarborEnvMap(renderer) {
  const c = createCanvas(512, 256);
  const ctx = c.getContext('2d');

  // Stormy moonlit harbor sky reflection gradient (lifted upper dome so wet puddles reflect cool night sky)
  const sky = ctx.createLinearGradient(0, 0, 0, 256);
  sky.addColorStop(0.0, '#142642');
  sky.addColorStop(0.28, '#223e64');
  sky.addColorStop(0.48, '#345680');
  sky.addColorStop(0.56, '#142234');
  sky.addColorStop(1.0, '#080f1a');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, 512, 256);

  // Overhead moonlit storm cloud reflection bands (gives puddles soft cool sky sheen from all angles)
  const cloudBands = [
    [130, 42, 140, 34, 'rgba(130, 178, 235, 0.40)'],
    [360, 54, 155, 38, 'rgba(120, 168, 226, 0.36)'],
  ];
  for (const [cx, cy, rx, ry, col] of cloudBands) {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(1, ry / rx);
    const cg = ctx.createRadialGradient(0, 0, rx * 0.1, 0, 0, rx);
    cg.addColorStop(0, col);
    cg.addColorStop(1, 'rgba(40, 72, 112, 0)');
    ctx.fillStyle = cg;
    ctx.beginPath();
    ctx.arc(0, 0, rx, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // Bright silver moonlight reflection lobe
  const moon = ctx.createRadialGradient(170, 54, 6, 170, 54, 92);
  moon.addColorStop(0.0, 'rgba(240, 248, 255, 1)');
  moon.addColorStop(0.28, 'rgba(165, 206, 248, 0.72)');
  moon.addColorStop(1.0, 'rgba(55, 96, 148, 0)');
  ctx.fillStyle = moon;
  ctx.fillRect(70, 0, 200, 155);

  // Warm sodium + cool halide harbor floodlight reflections along horizon
  const lights = [
    [60, 118, 52, 'rgba(255, 188, 96, 0.96)'],
    [195, 116, 58, 'rgba(155, 216, 255, 0.94)'],
    [325, 120, 54, 'rgba(255, 178, 82, 0.94)'],
    [450, 115, 52, 'rgba(162, 218, 255, 0.90)'],
    [258, 126, 28, 'rgba(255, 82, 66, 0.62)'],
  ];
  for (const [lx, ly, lr, col] of lights) {
    const lg = ctx.createRadialGradient(lx, ly, 2, lx, ly, lr);
    lg.addColorStop(0, col);
    lg.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = lg;
    ctx.beginPath();
    ctx.arc(lx, ly, lr, 0, Math.PI * 2);
    ctx.fill();
  }

  const equirect = new THREE.CanvasTexture(c);
  equirect.mapping = THREE.EquirectangularReflectionMapping;
  equirect.colorSpace = THREE.SRGBColorSpace;

  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();
  const envRT = pmrem.fromEquirectangular(equirect);
  equirect.dispose();
  pmrem.dispose();
  return envRT;
}

export function createTexturePack(renderer) {
  const { bumpTex: containerBump, roughTex: containerRoughness } = buildContainerBumpAndRoughness();
  const containerMaps = {};
  const containerMats = {};
  const disposables = [containerBump, containerRoughness];

  let seed = 101;
  for (const [key, palette] of Object.entries(CONTAINER_PALETTES)) {
    const map = buildContainerColorTexture(palette, seed++);
    containerMaps[key] = map;
    disposables.push(map);

    const mat = new THREE.MeshStandardMaterial({
      map,
      bumpMap: containerBump,
      bumpScale: 0.085,
      roughnessMap: containerRoughness,
      roughness: 0.62,
      metalness: 0.58,
      envMapIntensity: 1.15,
    });
    containerMats[key] = mat;
    disposables.push(mat);
  }

  const { asphaltMap, asphaltRoughness, asphaltBump } = buildWetAsphaltMaps();
  const concreteMap = buildConcreteBarrierTexture();
  const sprites = buildSpriteTextures();
  const envRT = buildNightHarborEnvMap(renderer);

  disposables.push(
    asphaltMap,
    asphaltRoughness,
    asphaltBump,
    concreteMap,
    sprites.rainStreakTex,
    sprites.splashTex,
    sprites.mistTex,
    sprites.muzzleTex,
    sprites.sparkTex,
    envRT
  );

  return {
    containerMaps,
    containerMats,
    containerBump,
    containerRoughness,
    asphaltMap,
    asphaltRoughness,
    asphaltBump,
    concreteMap,
    ...sprites,
    envMap: envRT.texture,
    dispose() {
      for (const d of disposables) {
        if (d && typeof d.dispose === 'function') d.dispose();
      }
    },
  };
}
