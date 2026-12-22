'use strict';
const C = window.Core, $ = id => document.getElementById(id);
const S = { ctx: null, cap: null, stream: null, src: null, node: null, access: null, busy: false, metas: new Map(), sel: null, thr: 0.0003, lock: null, player: null, playing: null };
let cfg = { sounds: [{ id: 's1', name: 'Klavier', prog: '', msb: '', lsb: '' }] };
try { cfg = Object.assign(cfg, JSON.parse(localStorage.getItem('piano-sampler') || '{}')); } catch (e) {}
const FIELDS = ['channel', 'from', 'to', 'hold', 'bits', 'mono', 'vels'];
const save = () => { FIELDS.forEach(f => cfg[f] = $(f).value); try { localStorage.setItem('piano-sampler', JSON.stringify(cfg)); } catch (e) {} };
const say = (id, t, warn) => { $(id).textContent = t; $(id).classList.toggle('warn', !!warn); };
const key = (s, n, v) => `${s}|${n}|${v}`;

/* ---------- Speicher (IndexedDB): jeder Ton wird sofort gesichert ---------- */
let dbp;
const idb = () => dbp || (dbp = new Promise((ok, no) => {
  const r = indexedDB.open('piano-sampler', 1);
  r.onupgradeneeded = () => { r.result.createObjectStore('meta', { keyPath: 'key' }); r.result.createObjectStore('wav'); };
  r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
}));
async function tx(mode, fn) {
  const d = await idb();
  return new Promise((ok, no) => {
    const t = d.transaction(['meta', 'wav'], mode), r = fn(t.objectStore('meta'), t.objectStore('wav'));
    t.oncomplete = () => ok(r && r.result);
    t.onerror = t.onabort = () => no(t.error && t.error.name === 'QuotaExceededError' ? new Error('Der Speicher ist voll. Speichere fertige Klänge als ZIP und lösche sie hier.') : t.error);
  });
}

/* ---------- Geräte ---------- */
const WORKLET = `registerProcessor('tap',class extends AudioWorkletProcessor{constructor(){super();this.b=null;this.n=0}
process(i){const x=i[0];if(!x.length)return true;if(!this.b||this.b.length!==x.length){this.b=x.map(()=>new Float32Array(1024));this.n=0}
x.forEach((c,k)=>this.b[k].set(c,this.n));this.n+=x[0].length;if(this.n>=1024){this.port.postMessage(this.b);this.b=x.map(()=>new Float32Array(1024));this.n=0}return true}})`;

const midi = {
  out() { const o = S.access && S.access.outputs.get($('midi').value); if (!o || o.state === 'disconnected') throw new Error('Das Piano ist nicht verbunden. Prüf das USB-Kabel.'); return o; },
  ch() { return Math.max(0, Math.min(15, (+$('channel').value || 1) - 1)); },
  on(n, v) { this.out().send([0x90 | this.ch(), n, v]); },
  off(n) { try { this.out().send([0x80 | this.ch(), n, 0]); } catch (e) {} },
  quiet() { try { this.out().send([0xb0 | this.ch(), 123, 0]); } catch (e) {} },
  program(s) {
    const c = this.ch(), o = this.out();
    if (s.msb !== '') o.send([0xb0 | c, 0, +s.msb & 127]);
    if (s.lsb !== '') o.send([0xb0 | c, 32, +s.lsb & 127]);
    o.send([0xc0 | c, (+s.prog - 1) & 127]);
  }
};
function options(sel, list, want) {
  const old = want || sel.value; sel.replaceChildren(...list.map(([v, t]) => { const o = document.createElement('option'); o.value = v; o.textContent = t; return o; }));
  if (list.some(([v]) => v === old)) sel.value = old;
}
function listMidi() { options($('midi'), [...S.access.outputs.values()].map(o => [o.id, o.name || 'MIDI-Gerät'])); }
async function listAudio() {
  const d = (await navigator.mediaDevices.enumerateDevices()).filter(x => x.kind === 'audioinput');
  options($('audio'), d.map((x, i) => [x.deviceId, x.label || `Eingang ${i + 1}`]));
}
async function openAudio(id) {
  if (S.stream) S.stream.getTracks().forEach(t => { t.onended = null; t.stop(); });
  if (S.src) S.src.disconnect();
  /* Alle Sprachfilter aus, sonst verändert der Browser den Klang. */
  S.stream = await navigator.mediaDevices.getUserMedia({ audio: { ...(id ? { deviceId: { exact: id } } : {}), channelCount: { ideal: 2 }, echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
  if (!S.ctx) {
    S.ctx = new AudioContext({ latencyHint: 'playback' });
    const url = URL.createObjectURL(new Blob([WORKLET], { type: 'text/javascript' }));
    await S.ctx.audioWorklet.addModule(url);
    S.cap = new C.Capture(S.ctx.sampleRate);
    S.node = new AudioWorkletNode(S.ctx, 'tap', { numberOfOutputs: 1 });
    S.node.port.onmessage = e => { meter(e.data); S.cap.push(e.data); };
    S.node.connect(S.ctx.destination); // gibt nur Stille aus, hält den Knoten aber am Laufen
  }
  await S.ctx.resume();
  S.src = S.ctx.createMediaStreamSource(S.stream); S.src.connect(S.node);
  S.stream.getAudioTracks()[0].onended = () => S.cap.fail(new Error('Der Audio-Eingang wurde getrennt.'));
}
let mPeak = 0, mN = 0;
function meter(ch) {
  mPeak = Math.max(mPeak, C.peakOf(ch)); if (++mN < 4) return;
  const d = C.db(mPeak); mN = 0; mPeak = 0;
  $('bar').style.width = Math.max(0, Math.min(100, (d + 70) / 70 * 100)) + '%';
  $('bar').classList.toggle('hot', d > -1); $('level').textContent = d > -90 ? d.toFixed(0) + ' dB' : 'still';
}

$('connect').onclick = async () => {
  $('connect').disabled = true;
  try {
    S.access = await navigator.requestMIDIAccess();
    S.access.onstatechange = () => { if (!S.busy) listMidi(); };
    await openAudio(); await listAudio();
    const cur = S.stream.getAudioTracks()[0].getSettings().deviceId; if (cur) $('audio').value = cur;
    listMidi(); $('devices').hidden = false;
    say('testmsg', S.access.outputs.size ? 'Wähl den richtigen Eingang und mach den Testton.' : 'Kein Piano gefunden. Steck das USB-Kabel ein und schalt das Piano an.', !S.access.outputs.size);
  } catch (e) {
    $('devices').hidden = false;
    say('testmsg', e.name === 'NotAllowedError' || e.name === 'SecurityError' ? 'Der Browser hat den Zugriff blockiert. Erlaub MIDI und Mikrofon für diese Seite.' : 'Verbinden hat nicht geklappt: ' + e.message, true);
  }
  $('connect').disabled = false; refresh();
};
$('audio').onchange = () => openAudio($('audio').value).catch(e => say('testmsg', 'Dieser Eingang geht nicht: ' + e.message, true));

/* Alles, was das Piano spielt, läuft hier durch: nie zwei Dinge gleichzeitig. */
async function exclusive(box, fn) {
  if (S.busy) return;
  if (!S.cap || !S.stream) return say(box, 'Verbinde zuerst Piano und Audio (Schritt 1).', true);
  if (S.playing) { try { S.playing.stop(); } catch (e) {} }
  S.busy = true; S.cap.reset(); refresh();
  try { S.lock = await navigator.wakeLock.request('screen'); } catch (e) {}
  try { midi.out(); await S.ctx.resume(); await fn(); }
  catch (e) { say(box, e instanceof C.Stopped ? 'Angehalten. Alles bisher Aufgenommene ist gespeichert.' : e.message, !(e instanceof C.Stopped)); }
  finally { midi.quiet(); S.busy = false; $('ask').hidden = true; if (S.lock) { S.lock.release().catch(() => {}); S.lock = null; } refresh(); }
}
async function noise() {
  await S.cap.wait(0.3); const n = await C.measureNoise(S.cap); S.thr = n.thr;
  if (C.db(n.peak) > -35) throw new Error(`Der Eingang rauscht zu stark (${C.db(n.peak).toFixed(0)} dB) oder es ist noch ein Mikrofon ausgewählt. Nimm den Line-In.`);
}
$('test').onclick = () => exclusive('testmsg', async () => {
  say('testmsg', 'Messe die Stille, dann kommt der Ton …'); await noise();
  let peak = 0, heard = 0;
  for (const n of [36, 60, 84]) { const r = await C.recordNote(S.cap, midi, { note: n, vel: 127, hold: 1.2, thr: S.thr }); if (!r.silent) { heard++; peak = Math.max(peak, r.peak); } }
  const d = C.db(peak);
  if (!heard) say('testmsg', 'Es kam kein Ton an. Hörst du das Piano spielen? Dann stimmt der Audio-Eingang nicht. Wenn nicht, prüf MIDI-Gerät und Kanal.', true);
  else if (d > -1.5) say('testmsg', 'Zu laut, der Ton übersteuert. Dreh das Piano oder den Eingang leiser und teste nochmal.', true);
  else if (d < -20) say('testmsg', `Etwas leise (${d.toFixed(0)} dB). Dreh das Piano lauter, ideal sind −12 bis −3 dB.`, true);
  else say('testmsg', `Passt (${d.toFixed(0)} dB). Lautstärke am Piano ab jetzt nicht mehr verändern.`);
});

/* ---------- Klänge ---------- */
function drawSounds() {
  $('sounds').replaceChildren(...cfg.sounds.map((s, i) => {
    const tr = document.createElement('tr');
    [['name', 'text', 'Name'], ['prog', 'number', 'Programm'], ['msb', 'number', 'Bank MSB'], ['lsb', 'number', 'Bank LSB']].forEach(([f, t, lab]) => {
      const td = document.createElement('td'), x = document.createElement('input'); x.type = t; x.value = s[f]; x.setAttribute('aria-label', lab);
      if (t === 'number') { x.min = f === 'prog' ? 1 : 0; x.max = f === 'prog' ? 128 : 127; }
      x.oninput = () => { s[f] = x.value; save(); drawView(); }; td.append(x); tr.append(td);
    });
    const td = document.createElement('td'), b = document.createElement('button'); b.textContent = 'Entfernen'; b.disabled = S.busy || cfg.sounds.length < 2;
    b.onclick = () => {
      if ([...S.metas.values()].some(m => m.sound === s.id)) return say('status', `„${s.name}“ hat noch Aufnahmen. Lösch sie zuerst unten in Schritt 5.`, true);
      cfg.sounds.splice(i, 1); save(); refresh();
    };
    td.append(b); tr.append(td); return tr;
  }));
}
$('addsound').onclick = () => { cfg.sounds.push({ id: 's' + Date.now(), name: 'Klang ' + (cfg.sounds.length + 1), prog: '', msb: '', lsb: '' }); save(); refresh(); };

/* ---------- Umfang ---------- */
const keys = []; for (let n = 21; n <= 108; n++) keys.push([String(n), C.noteName(n)]);
options($('from'), keys, '21'); options($('to'), keys, '108');
FIELDS.forEach(f => { if (cfg[f]) $(f).value = cfg[f]; $(f).addEventListener('change', () => { save(); refresh(); }); });
const vels = () => [...new Set(($('vels').value.match(/\d+/g) || []).map(Number).filter(v => v >= 1 && v <= 127))].sort((a, b) => a - b);
const maxHold = () => Math.max(2, Math.min(30, +$('hold').value || 8));
function jobsFor(s) {
  const a = +$('from').value, b = +$('to').value, out = [];
  for (let n = Math.min(a, b); n <= Math.max(a, b); n++) for (const v of vels()) if (!S.metas.has(key(s.id, n, v))) out.push({ note: n, vel: v });
  return out;
}
const span = s => s < 90 ? Math.round(s) + ' Sekunden' : s < 5400 ? Math.round(s / 60) + ' Minuten' : (s / 3600).toFixed(1).replace('.', ',') + ' Stunden';

$('detect').onclick = () => exclusive('detectmsg', async () => {
  say('detectmsg', 'Messe die Stille …'); await noise();
  const s = cfg.sounds[0]; if (s.prog !== '') { midi.program(s); await S.cap.wait(0.5); }
  const r = await C.detectLayers(S.cap, midi, { thr: S.thr, onStep: (i, n) => say('detectmsg', `Teste Anschlag ${i} von ${n} …`) });
  $('vels').value = r.vels.join(', '); save();
  say('detectmsg', r.clear ? `${r.vels.length} Stufen gefunden.` : 'Keine klaren Sprünge gefunden, der Klang ändert sich wohl fließend. Ich habe 8 gleichmäßige Stufen eingetragen.');
});

/* ---------- Aufnahme ---------- */
async function store(s, job, r) {
  const m = { key: key(s.id, job.note, job.vel), sound: s.id, note: job.note, vel: job.vel, silent: !!r.silent };
  let blob = null;
  if (!r.silent) {
    let ch = r.chans; if ($('mono').value === '1' && ch.length > 1) ch = [ch[0].map((x, i) => (x + ch[1][i]) / 2)];
    const w = C.wav(ch, r.rate, +$('bits').value);
    Object.assign(m, { peak: r.peak, rms: r.rms, dur: r.dur, clipped: r.clipped, size: w.length, crc: C.crc32(w) });
    blob = new Blob([w], { type: 'audio/wav' });
  }
  await tx('readwrite', (a, b) => { a.put(m); if (blob) b.put(blob, m.key); else b.delete(m.key); });
  S.metas.set(m.key, m); paint(m);
}
function askSound(s) {
  $('asktext').textContent = `Stell am Piano jetzt „${s.name}“ ein.`; $('ask').hidden = false; $('askok').focus();
  return new Promise((ok, no) => { $('askok').onclick = () => { $('ask').hidden = true; ok(); }; S.cancelAsk = no; });
}
$('start').onclick = () => exclusive('status', async () => {
  if (!vels().length) throw new Error('Trag mindestens eine Anschlagstärke ein.');
  const plan = cfg.sounds.map(s => ({ s, jobs: jobsFor(s) })).filter(p => p.jobs.length);
  if (!plan.length) throw new Error('Alles ist schon aufgenommen. Zum Neuaufnehmen lösch den Klang unten.');
  try { await navigator.storage.persist(); } catch (e) {}
  const all = plan.reduce((n, p) => n + p.jobs.length, 0); let done = 0, clip = 0, mute = 0;
  $('prog').hidden = false; $('prog').max = all; $('prog').value = 0;
  for (const { s, jobs } of plan) {
    $('view').value = s.id; drawGrid();
    if (s.prog !== '') midi.program(s); else if (cfg.sounds.length > 1) await askSound(s);
    await S.cap.wait(0.6); await noise();
    await C.runSession(S.cap, midi, { jobs, maxHold: maxHold(), thr: S.thr,
      onStart: (i, j) => say('status', `${s.name}: ${C.noteName(j.note)}, Anschlag ${j.vel}. Ton ${done + 1} von ${all}, noch höchstens ${span(C.estimate(jobs.slice(i), maxHold()) + plan.slice(plan.findIndex(p => p.s === s) + 1).reduce((t, p) => t + C.estimate(p.jobs, maxHold()), 0))}.`),
      onDone: async (j, r) => { await store(s, j, r); done++; if (r.clipped) clip++; if (r.silent) mute++; $('prog').value = done; } });
  }
  say('status', `Fertig: ${done} Töne aufgenommen.` + (clip ? ` ${clip} sind übersteuert, dreh leiser und nimm sie neu auf.` : '') + (mute ? ` ${mute} waren stumm.` : ''), clip > 0);
});
$('stop').onclick = () => { S.cap.fail(new C.Stopped()); if (S.cancelAsk) S.cancelAsk(new C.Stopped()); };

/* ---------- Anhören und speichern ---------- */
const cells = new Map();
function drawView() { options($('view'), cfg.sounds.map(s => [s.id, s.name || 'Ohne Namen'])); }
const cls = m => !m ? '' : m.silent ? 'mute' : m.clipped ? 'clip' : 'ok';
function paint(m) { const b = cells.get(m.key); if (b) b.className = cls(m) + (S.sel && S.sel.key === m.key ? ' sel' : ''); }
function drawGrid() {
  const id = $('view').value, g = $('grid'); cells.clear();
  const have = [...S.metas.values()].filter(m => m.sound === id);
  const vs = [...new Set([...vels(), ...have.map(m => m.vel)])].sort((a, b) => b - a), els = [];
  g.style.gridTemplateColumns = 'auto repeat(88,16px)';
  for (const v of vs) {
    const l = document.createElement('span'); l.className = 'v'; l.textContent = v; els.push(l);
    for (let n = 21; n <= 108; n++) {
      const k = key(id, n, v), b = document.createElement('button'); b.className = cls(S.metas.get(k)); b.title = `${C.noteName(n)}, Anschlag ${v}`; b.setAttribute('aria-label', b.title);
      b.onclick = () => pick({ key: k, note: n, vel: v }); cells.set(k, b); els.push(b);
    }
  }
  els.push(document.createElement('span'));
  for (let n = 21; n <= 108; n++) { const l = document.createElement('span'); l.textContent = n % 12 === 0 ? C.noteName(n) : ''; els.push(l); }
  g.replaceChildren(...els);
}
async function pick(c) {
  if (S.sel && cells.get(S.sel.key)) cells.get(S.sel.key).classList.remove('sel');
  S.sel = c; cells.get(c.key).classList.add('sel');
  const m = S.metas.get(c.key), t = `${C.noteName(c.note)}, Anschlag ${c.vel}`;
  say('cell', !m ? t + ': noch nicht aufgenommen' : m.silent ? t + ': kam kein Ton' : `${t}: ${m.dur.toFixed(1).replace('.', ',')} s, Spitze ${C.db(m.peak).toFixed(0)} dB${m.clipped ? ', übersteuert' : ''}`);
  $('redo').hidden = S.busy; if (!m || m.silent || S.busy) return;
  const b = await tx('readonly', (_, w) => w.get(c.key)); if (!b) return;
  S.player = S.player || S.ctx || new AudioContext(); await S.player.resume();
  const buf = await S.player.decodeAudioData(await b.arrayBuffer());
  if (S.busy || S.sel !== c) return;
  if (S.playing) { try { S.playing.stop(); } catch (e) {} }
  S.playing = S.player.createBufferSource(); S.playing.buffer = buf; S.playing.connect(S.player.destination); S.playing.start();
}
$('redo').onclick = () => exclusive('cell', async () => {
  const c = S.sel, s = cfg.sounds.find(x => x.id === $('view').value);
  if (s.prog !== '') { midi.program(s); await S.cap.wait(0.5); }
  say('cell', 'Nehme neu auf …'); await noise();
  await C.runSession(S.cap, midi, { jobs: [c], maxHold: maxHold(), thr: S.thr, onDone: (j, r) => store(s, j, r) });
  const m = S.metas.get(c.key); say('cell', m.silent ? 'Es kam kein Ton.' : m.clipped ? 'Neu aufgenommen, aber wieder übersteuert.' : 'Neu aufgenommen.', m.silent || m.clipped);
});
$('view').onchange = () => { S.sel = null; $('redo').hidden = true; refresh(); };

async function buildZip(s) {
  const metas = [...S.metas.values()].filter(m => m.sound === s.id && !m.silent).sort((a, b) => a.note - b.note || a.vel - b.vel);
  if (!metas.length) throw new Error('Von diesem Klang gibt es noch keine Aufnahmen.');
  const dir = (s.name || 'Klang').replace(/[^\p{L}\p{N} _-]/gu, '').trim() || 'Klang', enc = new TextEncoder(), files = [];
  const text = (n, t) => { const d = enc.encode(t); files.push({ name: `${dir}/${n}`, data: d, size: d.length, crc: C.crc32(d) }); };
  text(dir + '.sfz', C.sfz(dir, metas));
  text('samples.json', JSON.stringify({ name: s.name, samples: metas.map(m => ({ file: 'samples/' + C.fileName(m.note, m.vel), note: m.note, velocity: m.vel, seconds: +m.dur.toFixed(3), peak: +m.peak.toFixed(4), rms: +m.rms.toFixed(5) })) }, null, 1));
  for (const m of metas) files.push({ name: `${dir}/samples/${C.fileName(m.note, m.vel)}`, data: await tx('readonly', (_, w) => w.get(m.key)), size: m.size, crc: m.crc });
  return { name: dir + '.zip', blob: new Blob(C.zipParts(files), { type: 'application/zip' }) };
}
$('zip').onclick = async () => {
  try {
    const z = await buildZip(cfg.sounds.find(s => s.id === $('view').value)), a = document.createElement('a');
    a.href = URL.createObjectURL(z.blob); a.download = z.name; document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 600000); say('cell', `${z.name} wird gespeichert (${Math.max(1, Math.round(z.blob.size / 1e6))} MB).`);
  } catch (e) { say('cell', e.message, true); }
};
$('del').onclick = async () => {
  const s = cfg.sounds.find(x => x.id === $('view').value), ks = [...S.metas.values()].filter(m => m.sound === s.id).map(m => m.key);
  if (!ks.length || !confirm(`Alle ${ks.length} Aufnahmen von „${s.name}“ löschen?`)) return;
  await tx('readwrite', (a, b) => { ks.forEach(k => { a.delete(k); b.delete(k); }); }); ks.forEach(k => S.metas.delete(k)); S.sel = null; $('redo').hidden = true; refresh();
};

function refresh() {
  drawSounds(); drawView(); drawGrid();
  ['start', 'test', 'detect', 'addsound', 'zip', 'del', 'midi', 'audio', 'view', 'connect', ...FIELDS].forEach(i => $(i).disabled = S.busy);
  $('start').hidden = S.busy; $('stop').hidden = !S.busy; if (S.busy) $('redo').hidden = true;
  const jobs = cfg.sounds.flatMap(jobsFor), sec = C.estimate(jobs, maxHold());
  const mb = sec * 48000 * (+$('bits').value / 8) * ($('mono').value === '1' ? 1 : 2) / 1e6;
  $('est').textContent = jobs.length ? `${jobs.length} Töne offen, dauert höchstens ${span(sec)} und braucht bis zu ${mb > 1000 ? (mb / 1000).toFixed(1).replace('.', ',') + ' GB' : Math.ceil(mb) + ' MB'}. Du kannst jederzeit anhalten und später weitermachen.` : 'Alle Töne sind aufgenommen.';
}
window.addEventListener('beforeunload', e => { if (S.busy) e.preventDefault(); });
if (!navigator.requestMIDIAccess) { $('support').hidden = false; $('support').textContent = 'Dieser Browser kann das Piano nicht ansteuern. Öffne die Seite am Computer in Chrome oder Edge.'; }
const ready = tx('readonly', a => a.getAll()).then(l => { l.forEach(m => S.metas.set(m.key, m)); refresh(); }).catch(e => { refresh(); say('status', 'Der Browser-Speicher geht nicht, Aufnahmen können nicht gesichert werden. ' + (e && e.message || ''), true); });
