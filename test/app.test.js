/* Bedient die ganze Oberfläche in jsdom mit dem virtuellen Piano. */
const test = require('node:test'), A = require('node:assert'), fs = require('fs'), path = require('path');
const { JSDOM } = require('jsdom'), { IDBFactory } = require('fake-indexeddb'), fake = require('./fake.js');
const root = path.join(__dirname, '..'), rd = f => fs.readFileSync(path.join(root, f), 'utf8');
test('Verbinden, Testton, Erkennen, Aufnehmen, Anhalten, Fortsetzen, ZIP', async () => {
  const dom = new JSDOM(rd('index.html'), { runScripts: 'outside-only', url: 'https://x.test/' }), w = dom.window, sent = []; let piano, node, zip;
  const track = { stop() {}, getSettings: () => ({ deviceId: 'line' }) };
  Object.assign(w, { indexedDB: new IDBFactory(), Blob, TextEncoder, structuredClone, confirm: () => true,
    AudioWorkletNode: class { constructor() { this.port = {}; node = this; } connect() {} },
    AudioContext: class { constructor() { this.sampleRate = fake.RATE; this.audioWorklet = { addModule: async () => {} }; } async resume() {} createMediaStreamSource() { return { connect() {}, disconnect() {} }; } } });
  w.URL.createObjectURL = b => { zip = b; return 'blob:x'; }; w.URL.revokeObjectURL = () => {}; w.HTMLAnchorElement.prototype.click = () => {};
  const out = { id: 'p', name: 'E-Piano', state: 'connected', send(m) { sent.push(m); if (!piano) return; const s = m[0] & 0xf0; if (s === 0x90) piano.midi.on(m[1], m[2]); if (s === 0x80) piano.midi.off(m[1]); } };
  w.navigator.requestMIDIAccess = async () => ({ outputs: new Map([['p', out]]) });
  Object.defineProperty(w.navigator, 'mediaDevices', { value: { getUserMedia: async () => ({ getTracks: () => [track], getAudioTracks: () => [track] }), enumerateDevices: async () => [{ kind: 'audioinput', deviceId: 'line', label: 'Line In' }] } });
  w.eval(rd('core.js')); w.eval(rd('app.js') + ';window.S=S;window.ready=ready;');
  await w.ready; const $ = i => w.document.getElementById(i), rest = () => new Promise(r => setImmediate(r));
  await $('connect').onclick(); A.equal($('midi').value, 'p');
  piano = fake({ push: d => node.port.onmessage({ data: d }) });
  const drive = async (id, until) => { const p = $(id).onclick(); let e = false; p.then(() => e = true); while (!e) { piano.tick(); await rest(); if (until && until()) { until = null; $('stop').onclick(); } } };
  const set = (i, v) => { $(i).value = v; $(i).dispatchEvent(new w.Event('change')); };
  await drive('test'); A.match($('testmsg').textContent, /Passt/);
  await drive('detect'); A.equal($('vels').value, '40, 75, 104, 127');
  set('from', '60'); set('to', '62'); set('hold', '2'); A.match($('est').textContent, /^12 Töne/);
  await drive('start', () => w.S.metas.size === 5); A.match($('status').textContent, /Angehalten/); A.equal(w.S.metas.size, 5);
  await drive('start'); A.match($('status').textContent, /Fertig: 7 Töne/); A.equal(w.S.metas.size, 12);
  A.equal($('grid').querySelectorAll('.ok').length, 12); A.equal($('start').hidden, false);
  w.S.sel = { key: 's1|60|40', note: 60, vel: 40 }; await drive('redo'); A.equal($('cell').textContent, 'Neu aufgenommen.');
  await $('zip').onclick(); const b = Buffer.from(await zip.arrayBuffer()); fs.writeFileSync(path.join(require('os').tmpdir(), 'ps-app.zip'), b);
  const names = require('child_process').execFileSync('python3', ['-I', '-c', 'import zipfile,sys;z=zipfile.ZipFile(sys.argv[1]);assert z.testzip() is None;print(*z.namelist(),sep="\\n")', path.join(require('os').tmpdir(), 'ps-app.zip')]).toString().trim().split('\n');
  A.equal(names.length, 14); A.ok(names.includes('Klavier/samples/061_Cs4_v127.wav'));
  $('addsound').onclick(); w.document.querySelectorAll('#sounds tr')[1].children[1].firstChild.value = '5'; w.document.querySelectorAll('#sounds tr')[1].children[1].firstChild.oninput();
  set('to', '60'); await drive('start'); A.ok(sent.some(m => m[0] === 0xc0 && m[1] === 4)); A.equal(w.S.metas.size, 16);
  dom.window.close();
});
