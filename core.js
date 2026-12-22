/* Kern des Samplers: Aufnahme-Logik ohne Oberfläche. Läuft im Browser und in Node (Tests).
   Die ganze Zeitsteuerung hängt am Audiostrom statt an setTimeout, damit nichts stockt,
   wenn der Tab im Hintergrund liegt. */
(function (root) {
'use strict';
const NAMES = ['C','C#','D','D#','E','F','F#','G','G#','A','A#','B'];
const noteName = n => NAMES[n % 12] + (Math.floor(n / 12) - 1);
const db = x => x > 0 ? 20 * Math.log10(x) : -Infinity;

class Stopped extends Error { constructor() { super('Angehalten'); this.name = 'Stopped'; } }

/* Nimmt Audioblöcke entgegen, auf Wunsch zeichnet es sie auf. */
class Capture {
  constructor(rate) { this.rate = rate; this.rec = null; this.waiting = []; this.err = null; }
  push(chans) {
    if (this.rec) { this.rec.push(chans); this.len += chans[0].length; }
    const w = this.waiting; this.waiting = [];
    w.forEach(p => p.ok(chans));
  }
  next() {
    if (this.err) return Promise.reject(this.err);
    return new Promise((ok, no) => this.waiting.push({ ok, no }));
  }
  fail(err) { this.err = err; const w = this.waiting; this.waiting = []; w.forEach(p => p.no(err)); }
  reset() { this.err = null; this.rec = null; }
  begin() { this.rec = []; this.len = 0; }
  end() {
    const parts = this.rec || []; this.rec = null;
    const nch = parts.length ? Math.max(...parts.map(p => p.length)) : 1;
    const out = [];
    for (let c = 0; c < nch; c++) {
      const a = new Float32Array(this.len); let o = 0;
      for (const p of parts) { a.set(p[c] || p[0], o); o += p[0].length; }
      out.push(a);
    }
    return out;
  }
  async wait(sec) { let left = sec * this.rate; while (left > 0) left -= (await this.next())[0].length; }
}

function peakOf(chans, from = 0, to = chans[0].length) {
  let m = 0;
  for (const c of chans) for (let i = from; i < to; i++) { const v = Math.abs(c[i]); if (v > m) m = v; }
  return m;
}
function rmsOf(chans, from = 0, to = chans[0].length) {
  let s = 0; const n = Math.max(1, (to - from) * chans.length);
  for (const c of chans) for (let i = from; i < to; i++) s += c[i] * c[i];
  return Math.sqrt(s / n);
}
function onsetOf(chans, thr) {
  const n = chans[0].length;
  for (let i = 0; i < n; i++) for (const c of chans) if (Math.abs(c[i]) > thr) return i;
  return -1;
}

async function measureNoise(cap, sec = 1) {
  cap.begin(); await cap.wait(sec);
  const a = cap.end(), peak = peakOf(a);
  return { peak, thr: Math.max(peak * 1.6, 0.0003) };
}

/* Hohe Töne klingen kürzer, deshalb brauchen sie weniger Aufnahmezeit. */
const holdFor = (note, max) => note <= 60 ? max : Math.max(1.5, max * (1 - 0.6 * (note - 60) / 48));

/* Einen Ton spielen und aufnehmen. Ergebnis: ab Anschlag geschnitten, Lautstärke unverändert. */
async function recordNote(cap, midi, { note, vel, hold, thr }) {
  const rate = cap.rate;
  let on = false, sound = -1, quiet = 0, pos = 0;
  cap.begin();
  try {
    midi.on(note, vel); on = true;
    while (pos < hold * rate) {
      const ch = await cap.next(), n = ch[0].length;
      if (sound < 0) { const o = onsetOf(ch, thr); if (o >= 0) sound = pos + o; }
      quiet = peakOf(ch) < thr ? quiet + n : 0;
      pos += n;
      if (sound < 0 && pos > 1.5 * rate) break;
      if (sound >= 0 && quiet > 0.3 * rate) break;
    }
  } finally {
    if (on) midi.off(note);
    var raw = cap.end();
  }
  /* Warten, bis es wieder still ist, damit nichts in den nächsten Ton klingt. */
  let still = 0, waited = 0;
  while (waited < 4 * rate && (still < 0.12 * rate || waited < 0.2 * rate)) {
    const ch = await cap.next(), n = ch[0].length;
    still = peakOf(ch) < thr ? still + n : 0; waited += n;
  }
  if (sound < 0) return { silent: true };
  const start = Math.max(0, sound - Math.round(0.002 * rate));
  const chans = raw.map(c => c.slice(start));
  const N = chans[0].length, fi = Math.min(sound - start, N), fo = Math.min(Math.round(0.3 * rate), N >> 1);
  for (const c of chans) {
    for (let i = 0; i < fi; i++) c[i] *= i / fi;
    for (let i = 0; i < fo; i++) c[N - 1 - i] *= i / fo;
  }
  const peak = peakOf(chans);
  return { silent: false, chans, rate, peak, clipped: peak >= 0.985,
    rms: rmsOf(chans, 0, Math.min(N, Math.round(0.5 * rate))), dur: N / rate };
}

/* ---------- Anschlagstufen erkennen ---------- */
function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let b = n >> 1; for (; j & b; b >>= 1) j ^= b; j ^= b;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const a = -2 * Math.PI / len;
    for (let i = 0; i < n; i += len) for (let k = 0; k < len / 2; k++) {
      const c = Math.cos(a * k), s = Math.sin(a * k), p = i + k, q = p + len / 2;
      const x = re[q] * c - im[q] * s, y = re[q] * s + im[q] * c;
      re[q] = re[p] - x; im[q] = im[p] - y; re[p] += x; im[p] += y;
    }
  }
}
/* Klangfarbe: Stärke der Obertöne im Verhältnis zueinander, unabhängig von der Lautstärke. */
function timbre(r, note) {
  const N = 16384, re = new Float64Array(N), im = new Float64Array(N);
  const from = Math.round(0.03 * r.rate), src = r.chans[0];
  for (let i = 0; i < N; i++) re[i] = (src[from + i] || 0) * (0.5 - 0.5 * Math.cos(2 * Math.PI * i / N));
  fft(re, im);
  const f0 = 440 * 2 ** ((note - 69) / 12), out = [];
  for (let h = 1; h <= 10; h++) {
    const lo = Math.floor(f0 * (h - 0.4) * N / r.rate), hi = Math.ceil(f0 * (h + 0.4) * N / r.rate);
    let e = 0; for (let k = lo; k <= hi && k < N / 2; k++) e += re[k] * re[k] + im[k] * im[k];
    out.push(e);
  }
  const sum = out.reduce((a, b) => a + b, 0) || 1;
  return out.map(e => 10 * Math.log10(e / sum + 1e-5)); // Boden bei -50 dB, damit Rauschen nicht zählt
}
const dist = (a, b) => Math.sqrt(a.reduce((s, x, i) => s + (x - b[i]) ** 2, 0) / a.length);

const evenLayers = n => Array.from({ length: n }, (_, i) => Math.round(127 * (i + 1) / n));

async function detectLayers(cap, midi, { note = 60, thr, onStep = () => {} }) {
  const get = async v => {
    const r = await recordNote(cap, midi, { note, vel: v, hold: 0.6, thr });
    return r.silent ? null : timbre(r, note);
  };
  const vs = []; for (let v = 1; v < 127; v += 3) vs.push(v); vs.push(127);
  const pts = [];
  for (let i = 0; i < vs.length; i++) {
    onStep(i + 1, vs.length, vs[i]);
    const t = await get(vs[i]); if (t) pts.push({ v: vs[i], t });
  }
  if (pts.length < 4) throw new Error('Beim Testen kam fast kein Ton an. Prüf Kabel und Lautstärke.');
  const d = pts.slice(1).map((p, i) => dist(p.t, pts[i].t));
  const med = [...d].sort((a, b) => a - b)[d.length >> 1];
  const lim = Math.max(1.2, med * 3.5), jumps = [];
  for (let i = 0; i < d.length; i++) if (d[i] > lim) {
    let a = pts[i], b = pts[i + 1];
    while (b.v - a.v > 1) {
      const m = (a.v + b.v) >> 1, t = await get(m); if (!t) break;
      if (dist(t, a.t) < dist(t, b.t)) a = { v: m, t }; else b = { v: m, t };
    }
    jumps.push(a.v);
  }
  const clear = jumps.length > 0;
  return { clear, vels: clear ? [...jumps, 127] : evenLayers(8) };
}

/* ---------- Dateien ---------- */
function wav(chans, rate, bits = 16) {
  const n = chans[0].length, nc = chans.length, by = bits / 8, size = n * nc * by;
  const buf = new ArrayBuffer(44 + size), v = new DataView(buf);
  const s = (o, t) => { for (let i = 0; i < t.length; i++) v.setUint8(o + i, t.charCodeAt(i)); };
  s(0, 'RIFF'); v.setUint32(4, 36 + size, true); s(8, 'WAVEfmt '); v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); v.setUint16(22, nc, true); v.setUint32(24, rate, true);
  v.setUint32(28, rate * nc * by, true); v.setUint16(32, nc * by, true); v.setUint16(34, bits, true);
  s(36, 'data'); v.setUint32(40, size, true);
  let o = 44;
  for (let i = 0; i < n; i++) for (let c = 0; c < nc; c++) {
    const x = Math.max(-1, Math.min(1, chans[c][i]));
    if (bits === 16) { v.setInt16(o, Math.round(x * 32767), true); o += 2; }
    else { const q = Math.round(x * 8388607); v.setUint16(o, q & 0xffff, true); v.setInt8(o + 2, q >> 16); o += 3; }
  }
  return new Uint8Array(buf);
}
const TAB = (() => { const t = new Uint32Array(256); for (let i = 0; i < 256; i++) { let c = i; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[i] = c >>> 0; } return t; })();
function crc32(b) { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = TAB[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }

/* ZIP ohne Kompression. files: [{name, data, size, crc}], data darf ein Blob sein. */
function zipParts(files) {
  const total = files.reduce((s, f) => s + f.size + 200, 0);
  if (total > 0xffffffff || files.length > 65534) throw new Error('Das ZIP würde größer als 4 GB. Bitte weniger Stufen, kürzere Töne oder 16 Bit wählen.');
  const enc = new TextEncoder(), parts = [], dir = []; let off = 0, dl = 0;
  for (const f of files) {
    const nm = enc.encode(f.name);
    const mk = (sig, len) => { const u = new Uint8Array(len + nm.length); u.set(nm, len); return [u, new DataView(u.buffer), sig]; };
    const fill = (v, o) => { v.setUint16(o, 20, true); v.setUint16(o + 2, 0x800, true); v.setUint16(o + 8, 0x5c21, true);
      v.setUint32(o + 10, f.crc, true); v.setUint32(o + 14, f.size, true); v.setUint32(o + 18, f.size, true); v.setUint16(o + 22, nm.length, true); };
    const [h, hv] = mk(0, 30); hv.setUint32(0, 0x04034b50, true); fill(hv, 4);
    const [c, cv] = mk(0, 46); cv.setUint32(0, 0x02014b50, true); cv.setUint16(4, 20, true); fill(cv, 6); cv.setUint32(42, off, true);
    parts.push(h, f.data); dir.push(c); off += h.length + f.size; dl += c.length;
  }
  const e = new Uint8Array(22), ev = new DataView(e.buffer);
  ev.setUint32(0, 0x06054b50, true); ev.setUint16(8, files.length, true); ev.setUint16(10, files.length, true);
  ev.setUint32(12, dl, true); ev.setUint32(16, off, true);
  return [...parts, ...dir, e];
}

const fileName = (note, vel) => `${String(note).padStart(3, '0')}_${noteName(note).replace('#', 's')}_v${String(vel).padStart(3, '0')}.wav`;

/* SFZ: ordnet jede Datei ihrer Taste und ihrem Anschlagbereich zu.
   Innerhalb einer Stufe steigt die Lautstärke von der leiseren Stufe bis zur aufgenommenen an. */
function sfz(name, metas) {
  const L = [`// ${name} - aufgenommen mit Piano-Sampler`, '<control>', 'default_path=samples/', '<global>', 'ampeg_release=0.35', 'amp_veltrack=100'];
  const by = new Map(); metas.forEach(m => { if (!by.has(m.note)) by.set(m.note, []); by.get(m.note).push(m); });
  for (const n of [...by.keys()].sort((a, b) => a - b)) {
    const ms = by.get(n).sort((a, b) => a.vel - b.vel);
    ms.forEach((m, i) => {
      const lo = i ? ms[i - 1].vel + 1 : 1, hi = i === ms.length - 1 ? 127 : m.vel;
      const g = i ? Math.min(1, ms[i - 1].rms / m.rms) : 0.3;
      L.push(`<region> sample=${fileName(n, m.vel)} key=${n} lovel=${lo} hivel=${hi}` + (hi > lo ? ` amp_velcurve_${lo}=${g.toFixed(3)}` : '') + ` amp_velcurve_${hi}=1`);
    });
  }
  return L.join('\n') + '\n';
}

/* ---------- Der ganze Durchlauf ---------- */
async function runSession(cap, midi, { jobs, maxHold, thr, onStart = () => {}, onDone }) {
  let mute = 0;
  for (let i = 0; i < jobs.length; i++) {
    const { note, vel } = jobs[i];
    onStart(i, jobs[i]);
    const o = { note, vel, hold: holdFor(note, maxHold), thr };
    let r = await recordNote(cap, midi, o);
    if (r.silent) r = await recordNote(cap, midi, o);
    /* Ganz leise Anschläge dürfen stumm sein, viele Ausfälle hintereinander nicht. */
    mute = r.silent && vel > 30 ? mute + 1 : r.silent ? mute : 0;
    await onDone(jobs[i], r);
    if (mute >= 3) throw new Error('Drei Töne hintereinander waren stumm. Prüf Kabel und Lautstärke, danach geht es an der gleichen Stelle weiter.');
  }
}
function estimate(jobs, maxHold) { return jobs.reduce((s, j) => s + holdFor(j.note, maxHold) + 0.5, 0); }

const api = { noteName, db, Stopped, Capture, peakOf, rmsOf, measureNoise, recordNote, detectLayers, evenLayers, holdFor, wav, crc32, zipParts, fileName, sfz, runSession, estimate };
if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Core = api;
})(typeof window !== 'undefined' ? window : globalThis);
