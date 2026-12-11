// Studio-synthesized PCM board audio (Chess.com wooden acoustics) + Gotham Chess lightning & iconic laser-eyes SFX.
import { store } from "./util.js?v=880d05e274";

let ctx = null;
let enabled = store.get("sound", true);
const cache = new Map();

function ac() {
  if (!ctx) {
    const C = window.AudioContext || window.webkitAudioContext;
    if (!C) return null;
    ctx = new C();
  }
  if (ctx.state === "suspended") ctx.resume();
  return ctx;
}

// Unlock Web Audio on first user interaction
["pointerdown", "keydown"].forEach((ev) =>
  document.addEventListener(ev, () => ac(), { once: true, capture: true })
);

// Deterministic pseudo-random for consistent, crisp wooden transients (no random hiss variation)
function rng(seed = 1337) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return (s / 2147483648) - 1;
  };
}

function makeBuf(dur, fn) {
  const c = ac();
  if (!c) return null;
  const sr = c.sampleRate;
  const len = Math.max(1, Math.floor(sr * dur));
  const buf = c.createBuffer(1, len, sr);
  const out = buf.getChannelData(0);
  fn(out, sr, len);
  // 2ms micro-fade at tail to guarantee zero DC click
  const tail = Math.min(len, Math.floor(sr * 0.003));
  for (let i = 0; i < tail; i++) out[len - 1 - i] *= i / tail;
  return buf;
}

// Physical wood tap helper: warm maple/walnut piece landing on a wooden board (Chess.com feel)
function addWoodTap(out, sr, startSec, {
  pitch = 1.0, body = 0.62, knock = 0.38, snap = 0.28, drive = 1.35, gain = 0.85, seed = 42,
} = {}) {
  const i0 = Math.floor(startSec * sr);
  const dur = Math.floor(0.085 * sr);
  const rand = rng(seed);
  let lp = 0, bp = 0;
  let phBody = 0, ph1 = 0, ph2 = 0, ph3 = 0;
  for (let k = 0; k < dur && i0 + k < out.length; k++) {
    const t = k / sr;
    const att = Math.min(1, t / 0.0009);
    // Low board cavity thump (fast downward pitch envelope: solid hardwood weight)
    const fBody = (68 + 135 * Math.exp(-t * 155)) * pitch;
    phBody += (2 * Math.PI * fBody) / sr;
    const sBody = Math.sin(phBody) * Math.exp(-t * 62) * body;

    // Three inharmonic hardwood cylinder modes (1 : 1.91 : 2.87)
    ph1 += (2 * Math.PI * 355 * pitch) / sr;
    ph2 += (2 * Math.PI * 678 * pitch) / sr;
    ph3 += (2 * Math.PI * 1020 * pitch) / sr;
    const sWood = (
      Math.sin(ph1) * 0.56 * Math.exp(-t * 92) +
      Math.sin(ph2) * 0.31 * Math.exp(-t * 138) +
      Math.sin(ph3) * 0.13 * Math.exp(-t * 210)
    ) * knock;

    // Ultra-tight 4.5ms felt/wood contact transient (smoothed, zero static hiss)
    const n = rand();
    lp += 0.34 * (n - lp);
    bp += 0.18 * (lp - bp);
    const sSnap = (lp - bp * 0.6) * Math.exp(-t * 480) * snap;

    const raw = (sBody + sWood + sSnap) * att;
    out[i0 + k] += Math.tanh(raw * drive) * gain;
  }
}

// Warm acoustic marimba/bell partial helper
function addBell(out, sr, startSec, freq, durSec, amp = 0.25, bright = 0.3) {
  const i0 = Math.floor(startSec * sr);
  const n = Math.floor(durSec * sr);
  for (let k = 0; k < n && i0 + k < out.length; k++) {
    const t = k / sr;
    const att = Math.min(1, t / 0.003);
    const env = Math.exp(-t * (4.8 / durSec));
    const s = (
      Math.sin(2 * Math.PI * freq * t) +
      bright * Math.sin(2 * Math.PI * freq * 2 * t) * Math.exp(-t * 14) +
      bright * 0.35 * Math.sin(2 * Math.PI * freq * 3 * t) * Math.exp(-t * 24)
    );
    out[i0 + k] += s * att * env * amp;
  }
}

const BUILDERS = {
  // Chess.com move-self: crisp, warm, solid wooden placement
  move() {
    return makeBuf(0.09, (out, sr) => {
      addWoodTap(out, sr, 0, { pitch: 1.0, body: 0.64, knock: 0.42, snap: 0.30, drive: 1.38, gain: 0.84, seed: 101 });
    });
  },

  // Chess.com move-opponent: subtly deeper wood resonance
  move_opp() {
    return makeBuf(0.09, (out, sr) => {
      addWoodTap(out, sr, 0, { pitch: 0.93, body: 0.66, knock: 0.38, snap: 0.26, drive: 1.32, gain: 0.82, seed: 202 });
    });
  },

  // Chess.com capture: sharp piece-on-piece clack followed 13ms later by firm board plant
  capture() {
    return makeBuf(0.13, (out, sr) => {
      const rand = rng(777);
      let lp = 0;
      const clackLen = Math.floor(0.045 * sr);
      for (let k = 0; k < clackLen; k++) {
        const t = k / sr;
        const att = Math.min(1, t / 0.0005);
        lp += 0.52 * (rand() - lp);
        const clack = (
          Math.sin(2 * Math.PI * 590 * t) * 0.42 * Math.exp(-t * 125) +
          Math.sin(2 * Math.PI * 1160 * t) * 0.34 * Math.exp(-t * 170) +
          Math.sin(2 * Math.PI * 1890 * t) * 0.20 * Math.exp(-t * 240) +
          lp * 0.48 * Math.exp(-t * 420)
        ) * att;
        out[k] += Math.tanh(clack * 1.5) * 0.72;
      }
      addWoodTap(out, sr, 0.013, { pitch: 0.88, body: 0.78, knock: 0.46, snap: 0.34, drive: 1.55, gain: 0.88, seed: 303 });
    });
  },

  // Chess.com castle: king lands, then rook lands cleanly
  castle() {
    return makeBuf(0.185, (out, sr) => {
      addWoodTap(out, sr, 0.0, { pitch: 0.96, body: 0.64, knock: 0.40, snap: 0.28, drive: 1.35, gain: 0.82, seed: 111 });
      addWoodTap(out, sr, 0.082, { pitch: 1.07, body: 0.54, knock: 0.44, snap: 0.30, drive: 1.32, gain: 0.78, seed: 222 });
    });
  },

  // Chess.com move-check: crisp piece strike + sharp urgent high-wood/rim alert accent
  check() {
    return makeBuf(0.16, (out, sr) => {
      addWoodTap(out, sr, 0, { pitch: 1.04, body: 0.66, knock: 0.45, snap: 0.36, drive: 1.45, gain: 0.85, seed: 404 });
      const n = Math.floor(0.14 * sr);
      for (let k = 0; k < n; k++) {
        const t = k / sr;
        const att = Math.min(1, t / 0.0012);
        const rim = (
          Math.sin(2 * Math.PI * 698.46 * t) * 0.45 * Math.exp(-t * 28) +
          Math.sin(2 * Math.PI * 1396.9 * t) * 0.32 * Math.exp(-t * 36) +
          Math.sin(2 * Math.PI * 2093.0 * t) * 0.14 * Math.exp(-t * 55)
        ) * att;
        out[k] = Math.tanh((out[k] + rim * 0.48) * 1.15);
      }
    });
  },

  // Chess.com promote: solid wood drop + celebratory upward resonant chord
  promote() {
    return makeBuf(0.36, (out, sr) => {
      addWoodTap(out, sr, 0, { pitch: 1.05, body: 0.65, knock: 0.44, snap: 0.32, gain: 0.82, seed: 505 });
      addBell(out, sr, 0.015, 587.33, 0.18, 0.22, 0.35);
      addBell(out, sr, 0.085, 880.0, 0.26, 0.26, 0.35);
    });
  },

  // Chess.com premove: subtle, tight wooden click
  premove() {
    return makeBuf(0.055, (out, sr) => {
      addWoodTap(out, sr, 0, { pitch: 1.28, body: 0.28, knock: 0.34, snap: 0.24, drive: 1.15, gain: 0.52, seed: 606 });
    });
  },

  // Chess.com illegal: muted low double wood-clunk
  illegal() {
    return makeBuf(0.15, (out, sr) => {
      addWoodTap(out, sr, 0.0, { pitch: 0.62, body: 0.58, knock: 0.22, snap: 0.12, drive: 1.2, gain: 0.62, seed: 701 });
      addWoodTap(out, sr, 0.055, { pitch: 0.54, body: 0.52, knock: 0.18, snap: 0.10, drive: 1.2, gain: 0.54, seed: 702 });
    });
  },

  // Chess.com game-start: warm, authoritative match chime + subtle wood tap
  start() {
    return makeBuf(0.42, (out, sr) => {
      addWoodTap(out, sr, 0, { pitch: 0.95, body: 0.40, knock: 0.25, snap: 0.18, gain: 0.45, seed: 808 });
      addBell(out, sr, 0.0, 392.0, 0.26, 0.24, 0.28);
      addBell(out, sr, 0.095, 587.33, 0.32, 0.28, 0.30);
    });
  },

  // Chess.com game-end: decisive double knock + warm resolution chord
  end() {
    return makeBuf(0.48, (out, sr) => {
      addWoodTap(out, sr, 0.0, { pitch: 0.98, body: 0.50, knock: 0.32, snap: 0.22, gain: 0.58, seed: 901 });
      addWoodTap(out, sr, 0.11, { pitch: 0.84, body: 0.62, knock: 0.34, snap: 0.22, gain: 0.65, seed: 902 });
      addBell(out, sr, 0.0, 587.33, 0.22, 0.20, 0.25);
      addBell(out, sr, 0.11, 440.0, 0.35, 0.24, 0.25);
    });
  },

  // Chess.com ten-seconds low time warning: crisp clock escapement double-tick
  lowtime() {
    return makeBuf(0.24, (out, sr) => {
      addWoodTap(out, sr, 0.0, { pitch: 1.65, body: 0.15, knock: 0.45, snap: 0.35, gain: 0.58, seed: 1001 });
      addWoodTap(out, sr, 0.11, { pitch: 1.45, body: 0.15, knock: 0.42, snap: 0.32, gain: 0.52, seed: 1002 });
    });
  },

  good() {
    return makeBuf(0.38, (out, sr) => {
      addBell(out, sr, 0.0, 523.25, 0.16, 0.22, 0.3);
      addBell(out, sr, 0.075, 659.25, 0.18, 0.24, 0.3);
      addBell(out, sr, 0.15, 1046.5, 0.23, 0.26, 0.35);
    });
  },

  bad() {
    return makeBuf(0.28, (out, sr) => {
      addWoodTap(out, sr, 0, { pitch: 0.58, body: 0.6, knock: 0.25, snap: 0.15, gain: 0.6, seed: 1100 });
      addBell(out, sr, 0.01, 233.08, 0.22, 0.22, 0.2);
      addBell(out, sr, 0.09, 185.0, 0.19, 0.22, 0.2);
    });
  },

  notify() {
    return makeBuf(0.32, (out, sr) => {
      addBell(out, sr, 0.0, 783.99, 0.16, 0.20, 0.28);
      addBell(out, sr, 0.09, 1046.5, 0.22, 0.22, 0.30);
    });
  },

  // Gotham Chess first-blunder warning: small electric lightning arcs crackling from his eyes!
  lightning() {
    return makeBuf(0.62, (out, sr, len) => {
      const rand = rng(9001);
      let bp = 0, lp = 0, ph = 0;
      for (let k = 0; k < len; k++) {
        const t = k / sr;
        const env = Math.min(1, t / 0.008) * (t < 0.48 ? 1 : Math.exp(-(t - 0.48) * 22));
        // Staccato Tesla-coil arc bursts
        const gate = (Math.sin(2 * Math.PI * 29 * t) > 0.15 || Math.sin(2 * Math.PI * 47 * t + 1.1) > 0.35) ? 1 : 0.18;
        const fZap = 1450 + 1850 * Math.abs(Math.sin(2 * Math.PI * 37 * t));
        ph += (2 * Math.PI * fZap) / sr;
        const n = rand();
        lp += 0.65 * (n - lp);
        bp += 0.12 * (lp - bp);
        const hi = lp - bp;
        // Occasional sharp spark snap
        const spark = (k % Math.floor(sr * 0.031) < Math.floor(sr * 0.0025)) ? hi * 1.4 : 0;
        const hum = Math.sin(2 * Math.PI * 120 * t) * 0.14 + Math.sin(2 * Math.PI * 240 * t) * 0.09;
        const s = (Math.sin(ph) * 0.28 * gate + hi * 0.58 * gate + spark + hum) * env;
        out[k] = Math.tanh(s * 1.7) * 0.56;
      }
    });
  },

  // Gotham Chess ICONIC LASER EYES sound: high-voltage snap + searing meme plasma laser beam + vaporization blast!
  laser() {
    return makeBuf(0.82, (out, sr, len) => {
      const rand = rng(1660);
      let ph1 = 0, ph2 = 0, phSub = 0, phSweep = 0;
      let lp = 0, bp = 0;
      for (let k = 0; k < len; k++) {
        const t = k / sr;
        // 1) Initial plasma charge & eye-flash snap (0 - 45ms)
        let charge = 0;
        if (t < 0.055) {
          const fc = 320 + 3400 * (t / 0.055) ** 1.7;
          charge = Math.sin(2 * Math.PI * fc * t * 0.5) * Math.sin(Math.PI * (t / 0.055)) * 0.55;
        }
        // 2) Iconic downward laser pew-punch into searing Homelander/meme plasma roar
        const bt = Math.max(0, t - 0.018);
        const beamEnv = t < 0.018 ? 0 : Math.min(1, bt / 0.004) * (bt < 0.52 ? 1 : Math.exp(-(bt - 0.52) * 11));
        const fSweep = 165 + 2650 * Math.exp(-bt * 24);
        phSweep += (2 * Math.PI * fSweep) / sr;

        // Growling FM-modulated twin sawtooth/pulse laser core (142Hz / 285Hz + intense plasma bite)
        const vib = 1 + 0.025 * Math.sin(2 * Math.PI * 58 * bt);
        const fCore = 144 * vib;
        ph1 += (2 * Math.PI * fCore) / sr;
        ph2 += (2 * Math.PI * fCore * 2.01) / sr;
        const fm = Math.sin(ph2 * 2) * 1.35;
        const saw = ((ph1 / Math.PI) % 2) - 1;
        const core = (Math.sin(ph1 + fm) * 0.52 + saw * 0.34 + Math.sin(phSweep) * 0.62);

        // Sub-bass chest punch on ignition + continuous low power hum
        const fSub = 46 + 125 * Math.exp(-bt * 28);
        phSub += (2 * Math.PI * fSub) / sr;
        const sub = Math.sin(phSub) * (0.58 * Math.exp(-bt * 8) + 0.24);

        // Sizzling high-voltage plasma crackle + piece vaporization explosion at ~90ms
        const n = rand();
        lp += 0.48 * (n - lp);
        bp += 0.09 * (lp - bp);
        const sizzle = (lp - bp) * (0.45 + 0.35 * Math.sin(ph1));
        const boomEnv = bt > 0.07 ? Math.exp(-(bt - 0.07) * 14) * Math.min(1, (bt - 0.07) / 0.005) : 0;
        const boom = (lp * 0.75 + Math.sin(2 * Math.PI * 78 * bt) * 0.45) * boomEnv;

        const raw = charge + (core + sub + sizzle) * beamEnv + boom * 0.55;
        // Heavy waveshaper drive gives that iconic deep-fried meme laser-eyes crunch
        out[k] = Math.tanh(raw * 2.35) * 0.78;
      }
    });
  },

  // Rapid laser impact hit used for each piece during the stalemate full-army laser massacre
  laser_hit() {
    return makeBuf(0.28, (out, sr, len) => {
      const rand = rng(2500);
      let ph = 0, phCore = 0, lp = 0;
      for (let k = 0; k < len; k++) {
        const t = k / sr;
        const env = Math.min(1, t / 0.002) * Math.exp(-t * 11.5);
        const f = 190 + 2200 * Math.exp(-t * 34);
        ph += (2 * Math.PI * f) / sr;
        phCore += (2 * Math.PI * 156) / sr;
        lp += 0.55 * (rand() - lp);
        const s = (Math.sin(ph) * 0.62 + Math.sin(phCore + Math.sin(phCore * 3) * 1.4) * 0.45 + lp * 0.52) * env;
        out[k] = Math.tanh(s * 2.4) * 0.72;
      }
    });
  },
};

function getBuf(name) {
  if (cache.has(name)) return cache.get(name);
  const fn = BUILDERS[name];
  if (!fn) return null;
  const b = fn();
  if (b) cache.set(name, b);
  return b;
}

export function play(name, { rate = 1, volume = 1 } = {}) {
  if (!enabled || !BUILDERS[name]) return;
  try {
    const c = ac();
    const buf = c && getBuf(name);
    if (!buf) return;
    const src = c.createBufferSource();
    src.buffer = buf;
    if (rate !== 1) src.playbackRate.value = rate;
    if (volume !== 1) {
      const g = c.createGain();
      g.gain.value = volume;
      src.connect(g).connect(c.destination);
    } else {
      src.connect(c.destination);
    }
    src.start(c.currentTime + 0.001);
  } catch { /* audio unavailable */ }
}

// Pick the right Chess.com sound from a move's SAN (+ check, x capture, O-O castle, = promotion)
export function playMove(san, opponent = false) {
  if (!san) return play(opponent ? "move_opp" : "move");
  if (san.includes("#") || san.includes("+")) return play("check");
  if (san.includes("=")) return play("promote");
  if (san.startsWith("O-O")) return play("castle");
  if (san.includes("x")) return play("capture");
  play(opponent ? "move_opp" : "move");
}

export function soundOn() { return enabled; }
export function setSound(on) { enabled = !!on; store.set("sound", enabled); if (on) play("move"); }
