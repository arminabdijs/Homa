import type { AlarmSoundType, AmbienceKind } from "../types/planner";

let ctx: AudioContext | null = null;
const activeAmbience = new Map<AmbienceKind, { gain: GainNode; volume: number; stop: () => void }>();
let activeAlarmStopper: (() => void) | null = null;

function getCtx(): AudioContext | null {
  if (!ctx && typeof window !== "undefined") {
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (AC) ctx = new AC();
  }
  if (ctx && ctx.state === "suspended") {
    ctx.resume().catch(() => {});
  }
  return ctx;
}

function createNoiseBuffer(audioCtx: AudioContext, type: "brown" | "pink" | "white"): AudioBuffer {
  const sampleRate = audioCtx.sampleRate;
  const length = sampleRate * 4;
  const buffer = audioCtx.createBuffer(1, length, sampleRate);
  const data = buffer.getChannelData(0);

  if (type === "brown") {
    let lastOut = 0.0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      data[i] = (lastOut + 0.02 * white) / 1.02;
      lastOut = data[i];
      data[i] *= 3.2;
    }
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
      data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.09;
      b6 = white * 0.115926;
    }
  } else {
    for (let i = 0; i < length; i++) data[i] = (Math.random() * 2 - 1) * 0.45;
  }
  return buffer;
}

export function stopAmbience(kind: AmbienceKind) {
  const item = activeAmbience.get(kind);
  if (!item) return;
  item.stop();
  activeAmbience.delete(kind);
}

export function toggleAmbience(kind: AmbienceKind, volume = 0.4): boolean {
  if (activeAmbience.has(kind)) {
    stopAmbience(kind);
    return false;
  }
  const audioCtx = getCtx();
  if (!audioCtx) return false;

  const gain = audioCtx.createGain();
  gain.gain.setValueAtTime(0.001, audioCtx.currentTime);
  gain.gain.linearRampToValueAtTime(volume * 0.45, audioCtx.currentTime + 0.6);
  gain.connect(audioCtx.destination);

  const nodes: Array<{ stop: () => void }> = [];

  if (kind === "rain") {
    const src = audioCtx.createBufferSource();
    src.buffer = createNoiseBuffer(audioCtx, "pink");
    src.loop = true;
    const bp = audioCtx.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.value = 1150;
    bp.Q.value = 0.6;
    const lp = audioCtx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = 2600;
    src.connect(bp);
    bp.connect(lp);
    lp.connect(gain);
    src.start();
    nodes.push(src);
  } else if (kind === "brown") {
    const src = audioCtx.createBufferSource();
    src.buffer = createNoiseBuffer(audioCtx, "brown");
    src.loop = true;
    const lp = audioCtx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = 420;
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
    lp.frequency.value = 1600;
    src.connect(lp);
    lp.connect(gain);
    src.start();
    nodes.push(src);
  } else if (kind === "drone") {
    [110, 164.81, 220].forEach((freq, idx) => {
      const osc = audioCtx.createOscillator();
      osc.type = "sine";
      osc.frequency.value = freq;
      const sg = audioCtx.createGain();
      sg.gain.value = idx === 0 ? 0.25 : 0.12;
      osc.connect(sg);
      sg.connect(gain);
      osc.start();
      nodes.push(osc);
    });
  }

  activeAmbience.set(kind, {
    gain,
    volume,
    stop: () => {
      try {
        gain.gain.linearRampToValueAtTime(0.0001, audioCtx.currentTime + 0.25);
        setTimeout(() => {
          nodes.forEach((n) => { try { n.stop(); } catch {} });
          try { gain.disconnect(); } catch {}
        }, 280);
      } catch {}
    },
  });
  return true;
}

export function setAmbienceVolume(kind: AmbienceKind, vol: number) {
  const item = activeAmbience.get(kind);
  if (!item || !ctx) return;
  item.volume = vol;
  item.gain.gain.setTargetAtTime(vol * 0.45, ctx.currentTime, 0.08);
}

export function isAmbienceActive(kind: AmbienceKind): boolean {
  return activeAmbience.has(kind);
}

export function getAmbienceVolume(kind: AmbienceKind): number {
  return activeAmbience.get(kind)?.volume ?? 0.4;
}

export function playChimeOnce(kind: AlarmSoundType = "synth-bell") {
  const audioCtx = getCtx();
  if (!audioCtx) return;
  const now = audioCtx.currentTime;
  const notes =
    kind === "synth-digital"
      ? [{ f: 880, t: 0, d: 0.12 }, { f: 880, t: 0.18, d: 0.12 }, { f: 1174, t: 0.36, d: 0.22 }]
      : kind === "synth-zen"
      ? [{ f: 432, t: 0, d: 1.4 }, { f: 648, t: 0.25, d: 1.2 }]
      : [{ f: 523.25, t: 0, d: 0.45 }, { f: 659.25, t: 0.2, d: 0.55 }, { f: 783.99, t: 0.42, d: 0.85 }];

  notes.forEach((n) => {
    const osc = audioCtx.createOscillator();
    const g = audioCtx.createGain();
    osc.type = kind === "synth-digital" ? "triangle" : "sine";
    osc.frequency.setValueAtTime(n.f, now + n.t);
    g.gain.setValueAtTime(0.0001, now + n.t);
    g.gain.linearRampToValueAtTime(0.24, now + n.t + 0.03);
    g.gain.exponentialRampToValueAtTime(0.0001, now + n.t + n.d);
    osc.connect(g);
    g.connect(audioCtx.destination);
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
