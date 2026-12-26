import type { AlarmSoundType, AmbienceKind } from "../types/planner";
import { idbGet, idbSet } from "./storage";

const CUSTOM_AMBIENT_IDB_KEY = "sb_custom_ambient_blob_v1";
const CUSTOM_AMBIENT_META_KEY = "sb_custom_ambient_meta_v1";

interface ActiveChannel {
  gain: GainNode;
  volume: number;
  stop: () => void;
}

interface CustomAmbientMeta {
  name: string;
  size: number;
  type: string;
}

let ctx: AudioContext | null = null;
let masterBus: GainNode | null = null;
let reverbSend: ConvolverNode | null = null;

// Cached long stereo noise buffers (24s decorrelated stereo -> zero perceptible repetition)
let cachedPink24s: AudioBuffer | null = null;
let cachedBrown24s: AudioBuffer | null = null;
let cachedWhite4s: AudioBuffer | null = null;

const activeAmbience = new Map<AmbienceKind, ActiveChannel>();
const rememberedVolumes = new Map<AmbienceKind, number>([
  ["rain", 0.65],
  ["ocean", 0.6],
  ["fire", 0.6],
  ["brown", 0.55],
  ["drone", 0.5],
  ["custom", 0.65],
]);

let activeAlarmStopper: (() => void) | null = null;
let customBlobUrl: string | null = null;

function getCtx(): AudioContext | null {
  if (typeof window === "undefined") return null;
  if (!ctx) {
    const AC =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();

    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -12;
    comp.knee.value = 20;
    comp.ratio.value = 3.5;
    comp.attack.value = 0.015;
    comp.release.value = 0.25;

    // Gentle high-end air softener across master bus to prevent harsh digital fatigue
    const softFilter = ctx.createBiquadFilter();
    softFilter.type = "lowpass";
    softFilter.frequency.value = 9500;
    softFilter.Q.value = 0.5;

    masterBus = ctx.createGain();
    masterBus.gain.value = 0.95;

    masterBus.connect(softFilter);
    softFilter.connect(comp);
    comp.connect(ctx.destination);

    // Subtle stereo room reverb (generated impulse response) for singing bowls & chimes
    reverbSend = ctx.createConvolver();
    reverbSend.buffer = createSoftRoomImpulse(ctx, 2.8, 2.4);
    const revWet = ctx.createGain();
    revWet.gain.value = 0.38;
    reverbSend.connect(revWet);
    revWet.connect(masterBus);
  }
  if (ctx.state === "suspended") {
    ctx.resume().catch(() => {});
  }
  return ctx;
}

function createSoftRoomImpulse(audioCtx: AudioContext, durationSec: number, decay: number): AudioBuffer {
  const sr = audioCtx.sampleRate;
  const len = Math.floor(sr * durationSec);
  const impulse = audioCtx.createBuffer(2, len, sr);
  for (let ch = 0; ch < 2; ch++) {
    const d = impulse.getChannelData(ch);
    let lp = 0;
    for (let i = 0; i < len; i++) {
      const env = Math.pow(1 - i / len, decay);
      const raw = (Math.random() * 2 - 1) * env;
      // Warm damping on reverb tail
      lp = lp * 0.72 + raw * 0.28;
      d[i] = lp;
    }
  }
  return impulse;
}

function normalizeAndCrossfade(data: Float32Array, targetPeak: number) {
  let maxAbs = 0;
  for (let i = 0; i < data.length; i++) {
    const a = Math.abs(data[i]);
    if (a > maxAbs) maxAbs = a;
  }
  if (maxAbs > 0.0001) {
    const s = targetPeak / maxAbs;
    for (let i = 0; i < data.length; i++) data[i] *= s;
  }
  // Equal-power loop seam crossfade (last 0.15s blended seamlessly into first 0.15s)
  const fade = Math.min(6000, Math.floor(data.length / 8));
  for (let i = 0; i < fade; i++) {
    const angle = (i / fade) * (Math.PI / 2);
    data[i] = data[i] * Math.sin(angle) + data[data.length - fade + i] * Math.cos(angle);
  }
}

function getPinkBuffer(audioCtx: AudioContext): AudioBuffer {
  if (cachedPink24s && cachedPink24s.sampleRate === audioCtx.sampleRate) return cachedPink24s;
  const sr = audioCtx.sampleRate;
  const len = sr * 24;
  const buf = audioCtx.createBuffer(2, len, sr);
  for (let ch = 0; ch < 2; ch++) {
    const data = buf.getChannelData(ch);
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      b0 = 0.99886 * b0 + w * 0.0555179;
      b1 = 0.99332 * b1 + w * 0.0750759;
      b2 = 0.96900 * b2 + w * 0.1538520;
      b3 = 0.86650 * b3 + w * 0.3104856;
      b4 = 0.55000 * b4 + w * 0.5329522;
      b5 = -0.7616 * b5 - w * 0.0168980;
      data[i] = b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362;
      b6 = w * 0.115926;
    }
    normalizeAndCrossfade(data, 0.7);
  }
  cachedPink24s = buf;
  return buf;
}

function getBrownBuffer(audioCtx: AudioContext): AudioBuffer {
  if (cachedBrown24s && cachedBrown24s.sampleRate === audioCtx.sampleRate) return cachedBrown24s;
  const sr = audioCtx.sampleRate;
  const len = sr * 24;
  const buf = audioCtx.createBuffer(2, len, sr);
  for (let ch = 0; ch < 2; ch++) {
    const data = buf.getChannelData(ch);
    let last = 0;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      last = (last + 0.025 * w) / 1.025;
      data[i] = last;
    }
    normalizeAndCrossfade(data, 0.78);
  }
  cachedBrown24s = buf;
  return buf;
}

function getWhiteBuffer(audioCtx: AudioContext): AudioBuffer {
  if (cachedWhite4s && cachedWhite4s.sampleRate === audioCtx.sampleRate) return cachedWhite4s;
  const sr = audioCtx.sampleRate;
  const len = sr * 4;
  const buf = audioCtx.createBuffer(1, len, sr);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
  cachedWhite4s = buf;
  return buf;
}

function rand(min: number, max: number): number {
  return min + Math.random() * (max - min);
}

function gainFor(kind: AmbienceKind, vol: number): number {
  const v = Math.max(0.02, Math.min(1, vol));
  // Perceptually smooth volume curve (quadratic-ish) so low slider values are truly gentle
  const curved = Math.pow(v, 1.35);
  switch (kind) {
    case "rain": return curved * 0.85;
    case "ocean": return curved * 0.9;
    case "fire": return curved * 0.92;
    case "brown": return curved * 0.88;
    case "drone": return curved * 0.78;
    case "custom": return curved * 0.95;
  }
}

/* =========================================================================
   1. REALISTIC RAIN ON WINDOW (Multi-Layer Wash + Minnaert Water Droplets)
   ========================================================================= */
function buildRainEngine(audioCtx: AudioContext, channelGain: GainNode): () => void {
  const stoppable: Array<{ stop: () => void }> = [];
  const timers: number[] = [];
  let alive = true;

  // Layer A: Warm indoor rainfall wash (cascaded 24dB/oct lowpass + anti-harshness notch)
  const washSrc = audioCtx.createBufferSource();
  washSrc.buffer = getPinkBuffer(audioCtx);
  washSrc.loop = true;

  const hp = audioCtx.createBiquadFilter();
  hp.type = "highpass";
  hp.frequency.value = 230;
  hp.Q.value = 0.6;

  const lp1 = audioCtx.createBiquadFilter();
  lp1.type = "lowpass";
  lp1.frequency.value = 1850;
  lp1.Q.value = 0.55;

  const lp2 = audioCtx.createBiquadFilter();
  lp2.type = "lowpass";
  lp2.frequency.value = 2600;
  lp2.Q.value = 0.55;

  // Carve out ear-fatiguing 3.2kHz radio-static grit
  const deHarsh = audioCtx.createBiquadFilter();
  deHarsh.type = "peaking";
  deHarsh.frequency.value = 3200;
  deHarsh.Q.value = 1.1;
  deHarsh.gain.value = -5.5;

  const washGain = audioCtx.createGain();
  washGain.gain.value = 0.52;

  // Slow organic wind gust modulation on rainfall intensity & brightness
  const gustLfo = audioCtx.createOscillator();
  gustLfo.type = "sine";
  gustLfo.frequency.value = 0.065;
  const gustFreqDepth = audioCtx.createGain();
  gustFreqDepth.gain.value = 420;
  gustLfo.connect(gustFreqDepth);
  gustFreqDepth.connect(lp1.frequency);

  const gustAmpLfo = audioCtx.createOscillator();
  gustAmpLfo.type = "sine";
  gustAmpLfo.frequency.value = 0.095;
  const gustAmpDepth = audioCtx.createGain();
  gustAmpDepth.gain.value = 0.08;
  gustAmpLfo.connect(gustAmpDepth);
  gustAmpDepth.connect(washGain.gain);

  washSrc.connect(hp);
  hp.connect(lp1);
  lp1.connect(lp2);
  lp2.connect(deHarsh);
  deHarsh.connect(washGain);
  washGain.connect(channelGain);

  washSrc.start(0, rand(0, 12));
  gustLfo.start();
  gustAmpLfo.start();
  stoppable.push(washSrc, gustLfo, gustAmpLfo);

  // Layer B: Cozy distant indoor low warmth (window/roof resonance)
  const warmSrc = audioCtx.createBufferSource();
  warmSrc.buffer = getBrownBuffer(audioCtx);
  warmSrc.loop = true;
  const warmLp = audioCtx.createBiquadFilter();
  warmLp.type = "lowpass";
  warmLp.frequency.value = 185;
  const warmGain = audioCtx.createGain();
  warmGain.gain.value = 0.24;
  warmSrc.connect(warmLp);
  warmLp.connect(warmGain);
  warmGain.connect(channelGain);
  warmSrc.start(0, rand(0, 12));
  stoppable.push(warmSrc);

  // Layer C: Stochastic physical raindrops (soft leaf/glass patters + Minnaert water-bubble resonance)
  const whiteBuf = getWhiteBuffer(audioCtx);
  const spawnDroplet = () => {
    if (!alive) return;
    const now = audioCtx.currentTime;
    const pan = audioCtx.createStereoPanner();
    pan.pan.value = rand(-0.85, 0.85);
    pan.connect(channelGain);

    if (Math.random() < 0.34) {
      // Physical Minnaert bubble "plip" (quick upward sine chirp of a water drop hitting a puddle)
      const osc = audioCtx.createOscillator();
      const g = audioCtx.createGain();
      const f0 = rand(650, 1750);
      const dur = rand(0.022, 0.048);
      osc.type = "sine";
      osc.frequency.setValueAtTime(f0, now);
      osc.frequency.exponentialRampToValueAtTime(f0 * rand(1.28, 1.52), now + dur);

      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(rand(0.018, 0.048), now + 0.004);
      g.gain.exponentialRampToValueAtTime(0.0001, now + dur);

      osc.connect(g);
      g.connect(pan);
      osc.start(now);
      osc.stop(now + dur + 0.01);
    } else {
      // Soft raindrop patter on leaves/glass (filtered short noise envelope)
      const src = audioCtx.createBufferSource();
      src.buffer = whiteBuf;
      const bp = audioCtx.createBiquadFilter();
      bp.type = "bandpass";
      bp.frequency.value = rand(1100, 3600);
      bp.Q.value = rand(2.5, 5.5);

      const g = audioCtx.createGain();
      const dur = rand(0.018, 0.045);
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(rand(0.04, 0.12), now + 0.003);
      g.gain.exponentialRampToValueAtTime(0.0001, now + dur);

      src.connect(bp);
      bp.connect(g);
      g.connect(pan);
      src.start(now, rand(0, 3.5), dur + 0.015);
    }

    const nextMs = Math.round(rand(55, 210));
    timers.push(window.setTimeout(spawnDroplet, nextMs));
  };
  timers.push(window.setTimeout(spawnDroplet, 120));

  return () => {
    alive = false;
    timers.forEach((id) => window.clearTimeout(id));
    stoppable.forEach((n) => { try { n.stop(); } catch {} });
  };
}

/* =========================================================================
   2. REALISTIC OCEAN WAVES (Asymmetric Swell-In, Crest & Receding Tide)
   ========================================================================= */
function buildOceanEngine(audioCtx: AudioContext, channelGain: GainNode): () => void {
  const stoppable: Array<{ stop: () => void }> = [];
  const timers: number[] = [];
  let alive = true;

  // Surf foam wash
  const foamSrc = audioCtx.createBufferSource();
  foamSrc.buffer = getPinkBuffer(audioCtx);
  foamSrc.loop = true;

  const foamHp = audioCtx.createBiquadFilter();
  foamHp.type = "highpass";
  foamHp.frequency.value = 110;

  const foamLp = audioCtx.createBiquadFilter();
  foamLp.type = "lowpass";
  foamLp.frequency.value = 300;
  foamLp.Q.value = 0.65;

  const foamGain = audioCtx.createGain();
  foamGain.gain.value = 0.14;

  const pan = audioCtx.createStereoPanner();
  pan.pan.value = 0;

  foamSrc.connect(foamHp);
  foamHp.connect(foamLp);
  foamLp.connect(foamGain);
  foamGain.connect(pan);
  pan.connect(channelGain);
  foamSrc.start(0, rand(0, 12));
  stoppable.push(foamSrc);

  // Deep rolling surf bass
  const deepSrc = audioCtx.createBufferSource();
  deepSrc.buffer = getBrownBuffer(audioCtx);
  deepSrc.loop = true;
  const deepLp = audioCtx.createBiquadFilter();
  deepLp.type = "lowpass";
  deepLp.frequency.value = 175;
  const deepGain = audioCtx.createGain();
  deepGain.gain.value = 0.25;

  deepSrc.connect(deepLp);
  deepLp.connect(deepGain);
  deepGain.connect(channelGain);
  deepSrc.start(0, rand(0, 12));
  stoppable.push(deepSrc);

  const scheduleWave = () => {
    if (!alive) return;
    const now = audioCtx.currentTime;
    const swell = rand(3.2, 4.6);     // Rising approach
    const crest = rand(0.9, 1.5);     // Breaking foam crest
    const recede = rand(5.2, 7.2);    // Long gentle tide wash back
    const pause = rand(0.6, 1.6);     // Calm breath before next wave
    const intensity = rand(0.68, 1.0);

    // Filter opens warmly at crest then softly closes as tide recedes
    foamLp.frequency.cancelScheduledValues(now);
    foamLp.frequency.setValueAtTime(Math.max(180, foamLp.frequency.value), now);
    foamLp.frequency.exponentialRampToValueAtTime(1250 + intensity * 700, now + swell);
    foamLp.frequency.exponentialRampToValueAtTime(900 + intensity * 350, now + swell + crest);
    foamLp.frequency.exponentialRampToValueAtTime(220, now + swell + crest + recede);

    // Amplitude envelope
    foamGain.gain.cancelScheduledValues(now);
    foamGain.gain.setValueAtTime(Math.max(0.08, foamGain.gain.value), now);
    foamGain.gain.linearRampToValueAtTime(0.68 * intensity, now + swell);
    foamGain.gain.linearRampToValueAtTime(0.56 * intensity, now + swell + crest);
    foamGain.gain.exponentialRampToValueAtTime(0.11, now + swell + crest + recede);

    // Deep surf swells slightly ahead of the foam crest
    deepGain.gain.cancelScheduledValues(now);
    deepGain.gain.setValueAtTime(Math.max(0.16, deepGain.gain.value), now);
    deepGain.gain.linearRampToValueAtTime(0.52 * intensity, now + swell * 0.85);
    deepGain.gain.exponentialRampToValueAtTime(0.18, now + swell + crest + recede);

    // Subtle stereo wave travel across the shoreline
    const startPan = rand(-0.22, 0.22);
    pan.pan.setValueAtTime(startPan, now);
    pan.pan.linearRampToValueAtTime(-startPan, now + swell + crest + recede);

    const totalMs = Math.round((swell + crest + recede + pause) * 1000);
    timers.push(window.setTimeout(scheduleWave, totalMs));
  };

  scheduleWave();

  return () => {
    alive = false;
    timers.forEach((id) => window.clearTimeout(id));
    stoppable.forEach((n) => { try { n.stop(); } catch {} });
  };
}

/* =========================================================================
   3. COZY FIREPLACE (Warm Flame Roar + Organic Wooden Crackles & Pops)
   ========================================================================= */
function buildFireEngine(audioCtx: AudioContext, channelGain: GainNode): () => void {
  const stoppable: Array<{ stop: () => void }> = [];
  const timers: number[] = [];
  let alive = true;

  // Layer A: Deep flickering hearth flame roar
  const roarSrc = audioCtx.createBufferSource();
  roarSrc.buffer = getBrownBuffer(audioCtx);
  roarSrc.loop = true;

  const hp = audioCtx.createBiquadFilter();
  hp.type = "highpass";
  hp.frequency.value = 42;

  const lp1 = audioCtx.createBiquadFilter();
  lp1.type = "lowpass";
  lp1.frequency.value = 230;
  lp1.Q.value = 0.7;

  const roarGain = audioCtx.createGain();
  roarGain.gain.value = 0.56;

  // Dual flame-flicker LFOs
  const f1 = audioCtx.createOscillator();
  f1.type = "sine";
  f1.frequency.value = 0.42;
  const f1g = audioCtx.createGain();
  f1g.gain.value = 0.11;
  f1.connect(f1g);
  f1g.connect(roarGain.gain);

  const f2 = audioCtx.createOscillator();
  f2.type = "triangle";
  f2.frequency.value = 1.15;
  const f2g = audioCtx.createGain();
  f2g.gain.value = 0.06;
  f2.connect(f2g);
  f2g.connect(roarGain.gain);

  roarSrc.connect(hp);
  hp.connect(lp1);
  lp1.connect(roarGain);
  roarGain.connect(channelGain);
  roarSrc.start(0, rand(0, 12));
  f1.start();
  f2.start();
  stoppable.push(roarSrc, f1, f2);

  // Layer B: Soft air-draft hiss around burning logs
  const draftSrc = audioCtx.createBufferSource();
  draftSrc.buffer = getPinkBuffer(audioCtx);
  draftSrc.loop = true;
  const draftBp = audioCtx.createBiquadFilter();
  draftBp.type = "bandpass";
  draftBp.frequency.value = 540;
  draftBp.Q.value = 0.9;
  const draftGain = audioCtx.createGain();
  draftGain.gain.value = 0.08;
  draftSrc.connect(draftBp);
  draftBp.connect(draftGain);
  draftGain.connect(channelGain);
  draftSrc.start(0, rand(0, 12));
  stoppable.push(draftSrc);

  // Layer C: Stochastic wood crackles & ember pops
  const whiteBuf = getWhiteBuffer(audioCtx);
  const spawnCrackle = () => {
    if (!alive) return;
    const now = audioCtx.currentTime;
    const burstCount = Math.random() < 0.35 ? 2 : 1;

    for (let k = 0; k < burstCount; k++) {
      const t = now + k * rand(0.025, 0.075);
      const src = audioCtx.createBufferSource();
      src.buffer = whiteBuf;

      const isWoodPop = Math.random() < 0.22;
      const bp = audioCtx.createBiquadFilter();
      bp.type = "bandpass";
      bp.frequency.value = isWoodPop ? rand(480, 1150) : rand(2100, 5600);
      bp.Q.value = isWoodPop ? rand(3.0, 5.0) : rand(1.8, 4.2);

      const g = audioCtx.createGain();
      const dur = isWoodPop ? rand(0.012, 0.024) : rand(0.004, 0.013);
      const peak = isWoodPop ? rand(0.18, 0.36) : rand(0.12, 0.32);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(peak, t + 0.0012);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);

      const pan = audioCtx.createStereoPanner();
      pan.pan.value = rand(-0.65, 0.65);

      src.connect(bp);
      bp.connect(g);
      g.connect(pan);
      pan.connect(channelGain);
      src.start(t, rand(0, 3.6), dur + 0.01);
    }

    const nextMs = Math.round(Math.random() < 0.25 ? rand(60, 140) : rand(180, 620));
    timers.push(window.setTimeout(spawnCrackle, nextMs));
  };
  timers.push(window.setTimeout(spawnCrackle, 150));

  return () => {
    alive = false;
    timers.forEach((id) => window.clearTimeout(id));
    stoppable.forEach((n) => { try { n.stop(); } catch {} });
  };
}

/* =========================================================================
   4. VELVET DEEP BROWN NOISE (Silky 24dB/oct Cascaded Warmth — Zero Hiss)
   ========================================================================= */
function buildBrownEngine(audioCtx: AudioContext, channelGain: GainNode): () => void {
  const src = audioCtx.createBufferSource();
  src.buffer = getBrownBuffer(audioCtx);
  src.loop = true;

  const hp = audioCtx.createBiquadFilter();
  hp.type = "highpass";
  hp.frequency.value = 38;
  hp.Q.value = 0.7;

  // Dual cascaded 12dB lowpass = silky 24dB/oct Butterworth rolloff (zero static fizz)
  const lp1 = audioCtx.createBiquadFilter();
  lp1.type = "lowpass";
  lp1.frequency.value = 280;
  lp1.Q.value = 0.54;

  const lp2 = audioCtx.createBiquadFilter();
  lp2.type = "lowpass";
  lp2.frequency.value = 340;
  lp2.Q.value = 1.3;

  const warmth = audioCtx.createBiquadFilter();
  warmth.type = "lowshelf";
  warmth.frequency.value = 110;
  warmth.gain.value = 3.0;

  const outGain = audioCtx.createGain();
  outGain.gain.value = 0.85;

  const breathLfo = audioCtx.createOscillator();
  breathLfo.type = "sine";
  breathLfo.frequency.value = 0.045;
  const breathDepth = audioCtx.createGain();
  breathDepth.gain.value = 35;
  breathLfo.connect(breathDepth);
  breathDepth.connect(lp1.frequency);

  src.connect(hp);
  hp.connect(lp1);
  lp1.connect(lp2);
  lp2.connect(warmth);
  warmth.connect(outGain);
  outGain.connect(channelGain);

  src.start(0, rand(0, 12));
  breathLfo.start();

  return () => {
    try { src.stop(); } catch {}
    try { breathLfo.stop(); } catch {}
  };
}

/* =========================================================================
   5. ZEN TIBETAN SINGING BOWLS (Generative Harmonics + Soft Breeze, No Buzz!)
   ========================================================================= */
const BOWL_NOTES_HZ = [146.83, 174.61, 196.0, 220.0, 261.63, 293.66, 329.63]; // D minor / F major pentatonic

function buildZenEngine(audioCtx: AudioContext, channelGain: GainNode): () => void {
  const stoppable: Array<{ stop: () => void }> = [];
  const timers: number[] = [];
  let alive = true;
  let lastIdx = -1;

  // Whisper-soft warm mountain breeze floor
  const airSrc = audioCtx.createBufferSource();
  airSrc.buffer = getPinkBuffer(audioCtx);
  airSrc.loop = true;
  const airBp = audioCtx.createBiquadFilter();
  airBp.type = "bandpass";
  airBp.frequency.value = 460;
  airBp.Q.value = 1.2;
  const airGain = audioCtx.createGain();
  airGain.gain.value = 0.055;
  airSrc.connect(airBp);
  airBp.connect(airGain);
  airGain.connect(channelGain);
  airSrc.start(0, rand(0, 12));
  stoppable.push(airSrc);

  // Warm lowpass on bowl bus + send into shared stereo room reverb
  const bowlBus = audioCtx.createBiquadFilter();
  bowlBus.type = "lowpass";
  bowlBus.frequency.value = 1900;
  bowlBus.connect(channelGain);
  if (reverbSend) {
    const revAmt = audioCtx.createGain();
    revAmt.gain.value = 0.55;
    bowlBus.connect(revAmt);
    revAmt.connect(reverbSend);
  }

  const strikeBowl = () => {
    if (!alive) return;
    let idx = Math.floor(Math.random() * BOWL_NOTES_HZ.length);
    if (idx === lastIdx) idx = (idx + 1) % BOWL_NOTES_HZ.length;
    lastIdx = idx;

    const baseFreq = BOWL_NOTES_HZ[idx];
    const now = audioCtx.currentTime;
    const decay = rand(7.5, 11.5);
    const pan = audioCtx.createStereoPanner();
    pan.pan.value = rand(-0.55, 0.55);
    pan.connect(bowlBus);

    // Authentic singing bowl partials: fundamental + subtle beating twin + metallic 2.756 overtone
    const partials = [
      { ratio: 1.0, amp: 0.24, tail: decay },
      { ratio: 1.0032, amp: 0.14, tail: decay * 0.92 }, // Gentle warm hypnotic shimmer
      { ratio: 2.756, amp: 0.075, tail: decay * 0.58 }, // Real bronze bowl 2nd mode
      { ratio: 5.404, amp: 0.018, tail: decay * 0.28 }, // Soft upper ring
    ];

    partials.forEach((p) => {
      const osc = audioCtx.createOscillator();
      const g = audioCtx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(baseFreq * p.ratio, now);

      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(p.amp, now + rand(0.09, 0.18)); // Soft felt mallet strike
      g.gain.exponentialRampToValueAtTime(0.0001, now + p.tail);

      osc.connect(g);
      g.connect(pan);
      osc.start(now);
      osc.stop(now + p.tail + 0.1);
    });

    const nextMs = Math.round(rand(5200, 9200));
    timers.push(window.setTimeout(strikeBowl, nextMs));
  };

  // Gentle immediate opening bowl note
  timers.push(window.setTimeout(strikeBowl, 120));

  return () => {
    alive = false;
    timers.forEach((id) => window.clearTimeout(id));
    stoppable.forEach((n) => { try { n.stop(); } catch {} });
  };
}

/* =========================================================================
   6. CUSTOM REAL AUDIO FILE PLAYER (IndexedDB-Backed Offline Loop)
   ========================================================================= */
export function getCustomAmbientMeta(): CustomAmbientMeta | null {
  try {
    const raw = localStorage.getItem(CUSTOM_AMBIENT_META_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as CustomAmbientMeta;
  } catch {
    return null;
  }
}

export async function saveCustomAmbientFile(file: File): Promise<CustomAmbientMeta> {
  const meta: CustomAmbientMeta = { name: file.name, size: file.size, type: file.type || "audio/mpeg" };
  await idbSet(CUSTOM_AMBIENT_IDB_KEY, file);
  localStorage.setItem(CUSTOM_AMBIENT_META_KEY, JSON.stringify(meta));
  if (customBlobUrl) {
    URL.revokeObjectURL(customBlobUrl);
    customBlobUrl = null;
  }
  if (activeAmbience.has("custom")) {
    stopAmbience("custom");
    await startAmbience("custom");
  }
  return meta;
}

export async function removeCustomAmbientFile() {
  stopAmbience("custom");
  if (customBlobUrl) {
    URL.revokeObjectURL(customBlobUrl);
    customBlobUrl = null;
  }
  await idbSet(CUSTOM_AMBIENT_IDB_KEY, null);
  localStorage.removeItem(CUSTOM_AMBIENT_META_KEY);
}

async function buildCustomAudioEngine(audioCtx: AudioContext, channelGain: GainNode): Promise<(() => void) | null> {
  const blob = await idbGet<Blob | File | null>(CUSTOM_AMBIENT_IDB_KEY);
  if (!blob) return null;
  if (!customBlobUrl) {
    customBlobUrl = URL.createObjectURL(blob);
  }
  const el = new Audio(customBlobUrl);
  el.loop = true;
  el.crossOrigin = "anonymous";

  const src = audioCtx.createMediaElementSource(el);
  src.connect(channelGain);
  await el.play().catch(() => {});

  return () => {
    try { el.pause(); } catch {}
    try { el.currentTime = 0; } catch {}
    try { src.disconnect(); } catch {}
  };
}

/* =========================================================================
   PUBLIC AMBIENCE MIXER CONTROLS
   ========================================================================= */
export function stopAmbience(kind: AmbienceKind) {
  const item = activeAmbience.get(kind);
  if (!item) return;
  item.stop();
  activeAmbience.delete(kind);
}

export function stopAllAmbience() {
  Array.from(activeAmbience.keys()).forEach((k) => stopAmbience(k));
}

export async function startAmbience(kind: AmbienceKind, volume?: number): Promise<boolean> {
  const vol = volume ?? rememberedVolumes.get(kind) ?? 0.6;
  rememberedVolumes.set(kind, vol);

  if (activeAmbience.has(kind)) {
    setAmbienceVolume(kind, vol);
    return true;
  }

  const audioCtx = getCtx();
  if (!audioCtx || !masterBus) return false;
  if (audioCtx.state === "suspended") {
    await audioCtx.resume().catch(() => {});
  }

  const gain = audioCtx.createGain();
  gain.gain.setValueAtTime(0.001, audioCtx.currentTime);
  gain.gain.setTargetAtTime(gainFor(kind, vol), audioCtx.currentTime, 0.25);
  gain.connect(masterBus);

  let cleanup: (() => void) | null = null;

  if (kind === "rain") cleanup = buildRainEngine(audioCtx, gain);
  else if (kind === "ocean") cleanup = buildOceanEngine(audioCtx, gain);
  else if (kind === "fire") cleanup = buildFireEngine(audioCtx, gain);
  else if (kind === "brown") cleanup = buildBrownEngine(audioCtx, gain);
  else if (kind === "drone") cleanup = buildZenEngine(audioCtx, gain);
  else if (kind === "custom") cleanup = await buildCustomAudioEngine(audioCtx, gain);

  if (!cleanup) {
    try { gain.disconnect(); } catch {}
    return false;
  }

  const stopFn = cleanup;
  activeAmbience.set(kind, {
    gain,
    volume: vol,
    stop: () => {
      try {
        gain.gain.setTargetAtTime(0.0001, audioCtx.currentTime, 0.08);
        window.setTimeout(() => {
          try { stopFn(); } catch {}
          try { gain.disconnect(); } catch {}
        }, 320);
      } catch {
        try { stopFn(); } catch {}
      }
    },
  });
  return true;
}

export async function toggleAmbience(kind: AmbienceKind, volume?: number): Promise<boolean> {
  if (activeAmbience.has(kind)) {
    stopAmbience(kind);
    return false;
  }
  return startAmbience(kind, volume);
}

export function setAmbienceVolume(kind: AmbienceKind, vol: number, autoStart = false) {
  const clamped = Math.max(0.05, Math.min(1, vol));
  rememberedVolumes.set(kind, clamped);
  const item = activeAmbience.get(kind);
  if (!item) {
    if (autoStart) {
      startAmbience(kind, clamped);
    }
    return;
  }
  const audioCtx = getCtx();
  if (!audioCtx) return;
  item.volume = clamped;
  item.gain.gain.setTargetAtTime(gainFor(kind, clamped), audioCtx.currentTime, 0.08);
}

export function isAmbienceActive(kind: AmbienceKind): boolean {
  return activeAmbience.has(kind);
}

export function getAmbienceVolume(kind: AmbienceKind): number {
  return activeAmbience.get(kind)?.volume ?? rememberedVolumes.get(kind) ?? 0.6;
}

export function getActiveAmbienceCount(): number {
  return activeAmbience.size;
}

export async function applyAmbiencePreset(preset: Partial<Record<AmbienceKind, number>>) {
  stopAllAmbience();
  for (const [k, v] of Object.entries(preset) as Array<[AmbienceKind, number]>) {
    await startAmbience(k, v);
  }
}

/* =========================================================================
   ACOUSTIC TIMER COMPLETION CHIMES (Warm Bell / Singing Bowl / Clean Digital)
   ========================================================================= */
export function playChimeOnce(kind: AlarmSoundType = "synth-bell") {
  const audioCtx = getCtx();
  if (!audioCtx || !masterBus) return;
  if (audioCtx.state === "suspended") audioCtx.resume().catch(() => {});
  const now = audioCtx.currentTime;

  const dest: AudioNode = reverbSend ? reverbSend : masterBus;

  if (kind === "synth-zen") {
    // Authentic warm singing bowl chime
    const f = 293.66; // D4
    [
      { ratio: 1, amp: 0.34, d: 3.2 },
      { ratio: 1.003, amp: 0.18, d: 3.0 },
      { ratio: 2.756, amp: 0.11, d: 1.8 },
    ].forEach((p) => {
      const osc = audioCtx.createOscillator();
      const g = audioCtx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(f * p.ratio, now);
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(p.amp, now + 0.04);
      g.gain.exponentialRampToValueAtTime(0.0001, now + p.d);
      osc.connect(g);
      g.connect(masterBus!);
      g.connect(dest);
      osc.start(now);
      osc.stop(now + p.d + 0.08);
    });
    return;
  }

  const notes =
    kind === "synth-digital"
      ? [
          { f: 659.25, t: 0, d: 0.16 },
          { f: 880, t: 0.16, d: 0.16 },
          { f: 1046.5, t: 0.32, d: 0.45 },
        ]
      : [
          // Warm acoustic marimba/bell triad (C5 - E5 - G5 - C6)
          { f: 523.25, t: 0, d: 0.9 },
          { f: 659.25, t: 0.14, d: 1.0 },
          { f: 783.99, t: 0.28, d: 1.2 },
          { f: 1046.5, t: 0.42, d: 1.5 },
        ];

  notes.forEach((n) => {
    const osc = audioCtx.createOscillator();
    const g = audioCtx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(n.f, now + n.t);
    g.gain.setValueAtTime(0.0001, now + n.t);
    g.gain.linearRampToValueAtTime(0.24, now + n.t + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, now + n.t + n.d);
    osc.connect(g);
    g.connect(masterBus!);
    g.connect(dest);
    osc.start(now + n.t);
    osc.stop(now + n.t + n.d + 0.08);
  });
}

export function stopAlarm() {
  if (activeAlarmStopper) {
    try { activeAlarmStopper(); } catch {}
    activeAlarmStopper = null;
  }
}

export function playAlarmLoop(kind: AlarmSoundType = "synth-bell") {
  stopAlarm();
  const customUrl = localStorage.getItem("custom_alarm_data_url");
  if (kind === "custom-file" && customUrl) {
    const audio = new Audio(customUrl);
    audio.loop = true;
    audio.play().catch(() => playChimeOnce("synth-bell"));
    activeAlarmStopper = () => {
      audio.pause();
      audio.currentTime = 0;
    };
    return;
  }
  playChimeOnce(kind);
  const interval = window.setInterval(() => playChimeOnce(kind), 2800);
  activeAlarmStopper = () => window.clearInterval(interval);
}
