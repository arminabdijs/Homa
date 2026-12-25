import type { AlarmSoundType, AmbienceKind } from "../types/planner";

let ctx: AudioContext | null = null;
let masterCompressor: DynamicsCompressorNode | null = null;
const activeAmbience = new Map<
  AmbienceKind,
  { gain: GainNode; volume: number; stop: () => void }
>();
const rememberedVolumes = new Map<AmbienceKind, number>([
  ["rain", 0.65],
  ["brown", 0.65],
  ["pink", 0.6],
  ["drone", 0.55],
]);
let activeAlarmStopper: (() => void) | null = null;

function getCtx(): AudioContext | null {
  if (typeof window === "undefined") return null;
  if (!ctx) {
    const AC =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
    masterCompressor = ctx.createDynamicsCompressor();
    masterCompressor.threshold.value = -10;
    masterCompressor.knee.value = 18;
    masterCompressor.ratio.value = 4;
    masterCompressor.attack.value = 0.01;
    masterCompressor.release.value = 0.2;
    masterCompressor.connect(ctx.destination);
  }
  if (ctx.state === "suspended") {
    ctx.resume().catch(() => {});
  }
  return ctx;
}

function getOutputNode(audioCtx: AudioContext): AudioNode {
  return masterCompressor || audioCtx.destination;
}

function normalizeBuffer(data: Float32Array, targetPeak = 0.72) {
  let maxAbs = 0;
  for (let i = 0; i < data.length; i++) {
    const a = Math.abs(data[i]);
    if (a > maxAbs) maxAbs = a;
  }
  if (maxAbs > 0.0001) {
    const scale = targetPeak / maxAbs;
    for (let i = 0; i < data.length; i++) data[i] *= scale;
  }
  // Crossfade loop edges smoothly (last 1024 samples -> first 1024 samples) to prevent loop clicks
  const fade = Math.min(1024, Math.floor(data.length / 8));
  for (let i = 0; i < fade; i++) {
    const t = i / fade;
    data[i] = data[i] * t + data[data.length - fade + i] * (1 - t);
  }
}

function createNoiseBuffer(audioCtx: AudioContext, type: "brown" | "pink" | "rain"): AudioBuffer {
  const sampleRate = audioCtx.sampleRate;
  const length = sampleRate * 5;
  const buffer = audioCtx.createBuffer(2, length, sampleRate);

  for (let ch = 0; ch < 2; ch++) {
    const data = buffer.getChannelData(ch);

    if (type === "brown") {
      let lastOut = 0;
      for (let i = 0; i < length; i++) {
        const white = Math.random() * 2 - 1;
        lastOut = (lastOut + 0.03 * white) / 1.03;
        data[i] = lastOut;
      }
      normalizeBuffer(data, 0.75);
    } else if (type === "pink") {
      let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
      for (let i = 0; i < length; i++) {
        const white = Math.random() * 2 - 1;
        b0 = 0.99886 * b0 + white * 0.0555179;
        b1 = 0.99332 * b1 + white * 0.0750759;
        b2 = 0.96900 * b2 + white * 0.1538520;
        b3 = 0.86650 * b3 + white * 0.3104856;
        b4 = 0.55000 * b4 + white * 0.5329522;
        b5 = -0.7616 * b5 - white * 0.0168980;
        data[i] = b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362;
        b6 = white * 0.115926;
      }
      normalizeBuffer(data, 0.68);
    } else {
      // Rain texture: stereo pink noise + gentle random raindrop impulses
      let b0 = 0, b1 = 0, b2 = 0;
      for (let i = 0; i < length; i++) {
        const white = Math.random() * 2 - 1;
        b0 = 0.997 * b0 + white * 0.09;
        b1 = 0.985 * b1 + white * 0.18;
        b2 = 0.950 * b2 + white * 0.25;
        const drop = Math.random() < 0.00065 ? (Math.random() * 2 - 1) * 1.4 : 0;
        data[i] = b0 + b1 + b2 + drop;
      }
      normalizeBuffer(data, 0.78);
    }
  }
  return buffer;
}

function gainLevelFor(kind: AmbienceKind, vol: number): number {
  const clamped = Math.max(0.02, Math.min(1, vol));
  // Calibrated so 60% slider is comfortably audible on laptop speakers without being harsh
  const mult = kind === "drone" ? 0.45 : kind === "brown" ? 0.85 : 0.75;
  return clamped * mult;
}

export function stopAmbience(kind: AmbienceKind) {
  const item = activeAmbience.get(kind);
  if (!item) return;
  item.stop();
  activeAmbience.delete(kind);
}

export function stopAllAmbience() {
  Array.from(activeAmbience.keys()).forEach((k) => stopAmbience(k));
}

export function startAmbience(kind: AmbienceKind, volume?: number): boolean {
  const vol = volume ?? rememberedVolumes.get(kind) ?? 0.65;
  rememberedVolumes.set(kind, vol);

  if (activeAmbience.has(kind)) {
    setAmbienceVolume(kind, vol);
    return true;
  }

  const audioCtx = getCtx();
  if (!audioCtx) return false;
  if (audioCtx.state === "suspended") {
    audioCtx.resume().catch(() => {});
  }

  const gain = audioCtx.createGain();
  const targetGain = gainLevelFor(kind, vol);
  gain.gain.setValueAtTime(0.001, audioCtx.currentTime);
  gain.gain.setTargetAtTime(targetGain, audioCtx.currentTime, 0.12);
  gain.connect(getOutputNode(audioCtx));

  const nodes: Array<{ stop: () => void }> = [];

  if (kind === "rain") {
    const src = audioCtx.createBufferSource();
    src.buffer = createNoiseBuffer(audioCtx, "rain");
    src.loop = true;

    const hp = audioCtx.createBiquadFilter();
    hp.type = "highpass";
    hp.frequency.value = 320;

    const lp = audioCtx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = 3400;

    src.connect(hp);
    hp.connect(lp);
    lp.connect(gain);
    src.start();
    nodes.push(src);
  } else if (kind === "brown") {
    const src = audioCtx.createBufferSource();
    src.buffer = createNoiseBuffer(audioCtx, "brown");
    src.loop = true;

    const lp = audioCtx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = 720;

    src.connect(lp);
    lp.connect(gain);
    src.start();
    nodes.push(src);
  } else if (kind === "pink") {
    const src = audioCtx.createBufferSource();
    src.buffer = createNoiseBuffer(audioCtx, "pink");
    src.loop = true;

    const lp = audioCtx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = 2400;

    src.connect(lp);
    lp.connect(gain);
    src.start();
    nodes.push(src);
  } else if (kind === "drone") {
    // Warm harmonic chord (A3, C#4, E4, A4) audible on every laptop & phone speaker with gentle breathing LFO
    const lfo = audioCtx.createOscillator();
    const lfoGain = audioCtx.createGain();
    lfo.type = "sine";
    lfo.frequency.value = 0.14;
    lfoGain.gain.value = 0.12;
    lfo.connect(lfoGain);
    lfo.start();
    nodes.push(lfo);

    const chord = [
      { freq: 220, amp: 0.34 },
      { freq: 277.18, amp: 0.22 },
      { freq: 329.63, amp: 0.24 },
      { freq: 440, amp: 0.14 },
    ];
    chord.forEach(({ freq, amp }) => {
      const osc = audioCtx.createOscillator();
      osc.type = "sine";
      osc.frequency.value = freq;
      const sg = audioCtx.createGain();
      sg.gain.value = amp;
      lfoGain.connect(sg.gain);
      osc.connect(sg);
      sg.connect(gain);
      osc.start();
      nodes.push(osc);
    });
  }

  activeAmbience.set(kind, {
    gain,
    volume: vol,
    stop: () => {
      try {
        gain.gain.setTargetAtTime(0.0001, audioCtx.currentTime, 0.06);
        window.setTimeout(() => {
          nodes.forEach((n) => { try { n.stop(); } catch {} });
          try { gain.disconnect(); } catch {}
        }, 260);
      } catch {}
    },
  });
  return true;
}

export function toggleAmbience(kind: AmbienceKind, volume?: number): boolean {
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
    if (autoStart) startAmbience(kind, clamped);
    return;
  }
  const audioCtx = getCtx();
  if (!audioCtx) return;
  item.volume = clamped;
  item.gain.gain.setTargetAtTime(gainLevelFor(kind, clamped), audioCtx.currentTime, 0.06);
}

export function isAmbienceActive(kind: AmbienceKind): boolean {
  return activeAmbience.has(kind);
}

export function getAmbienceVolume(kind: AmbienceKind): number {
  return activeAmbience.get(kind)?.volume ?? rememberedVolumes.get(kind) ?? 0.65;
}

export function getActiveAmbienceCount(): number {
  return activeAmbience.size;
}

export function playChimeOnce(kind: AlarmSoundType = "synth-bell") {
  const audioCtx = getCtx();
  if (!audioCtx) return;
  if (audioCtx.state === "suspended") {
    audioCtx.resume().catch(() => {});
  }
  const now = audioCtx.currentTime;
  const notes =
    kind === "synth-digital"
      ? [{ f: 880, t: 0, d: 0.14 }, { f: 880, t: 0.2, d: 0.14 }, { f: 1174.66, t: 0.4, d: 0.28 }]
      : kind === "synth-zen"
      ? [{ f: 432, t: 0, d: 1.4 }, { f: 648, t: 0.25, d: 1.2 }]
      : [{ f: 523.25, t: 0, d: 0.45 }, { f: 659.25, t: 0.2, d: 0.55 }, { f: 783.99, t: 0.42, d: 0.85 }];

  notes.forEach((n) => {
    const osc = audioCtx.createOscillator();
    const g = audioCtx.createGain();
    osc.type = kind === "synth-digital" ? "triangle" : "sine";
    osc.frequency.setValueAtTime(n.f, now + n.t);
    g.gain.setValueAtTime(0.0001, now + n.t);
    g.gain.linearRampToValueAtTime(0.32, now + n.t + 0.03);
    g.gain.exponentialRampToValueAtTime(0.0001, now + n.t + n.d);
    osc.connect(g);
    g.connect(getOutputNode(audioCtx));
    osc.start(now + n.t);
    osc.stop(now + n.t + n.d + 0.05);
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
  const interval = window.setInterval(() => playChimeOnce(kind), 2400);
  activeAlarmStopper = () => window.clearInterval(interval);
}
