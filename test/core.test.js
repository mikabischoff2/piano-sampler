const test = require('node:test'), A = require('node:assert'), fs = require('fs'), os = require('os'), path = require('path'), { execFileSync } = require('child_process');
const C = require('../core.js'), fake = require('./fake.js');
const rig = () => { const cap = new C.Capture(fake.RATE), p = fake(cap); return { cap, p, async run(pr) { let end = false; pr = pr.finally(() => end = true); pr.catch(() => {}); while (!end) { p.tick(); await new Promise(r => setImmediate(r)); } return pr; } }; };
test('Ton: Verzögerung weggeschnitten, Stereo, richtige Länge', async () => {
  const { cap, p, run } = rig(), nz = await run(C.measureNoise(cap));
  const r = await run(C.recordNote(cap, p.midi, { note: 60, vel: 100, hold: 2, thr: nz.thr }));
  A.equal(r.chans.length, 2); A.ok(r.dur > 1.9 && r.dur < 2.05, r.dur); A.ok(C.peakOf(r.chans, 0, 480) > .02); A.ok(!r.clipped);
});
test('hoher Ton stoppt früher, stummer Ton wird erkannt', async () => {
  const { cap, p, run } = rig(), thr = (await run(C.measureNoise(cap))).thr;
  A.ok((await run(C.recordNote(cap, p.midi, { note: 108, vel: 60, hold: 6, thr }))).dur < 3);
  p.deadFrom = 0; A.ok((await run(C.recordNote(cap, p.midi, { note: 60, vel: 60, hold: 6, thr }))).silent);
});
test('Anschlagstufen werden exakt gefunden', async () => {
  const { cap, p, run } = rig(), thr = (await run(C.measureNoise(cap))).thr;
  A.deepEqual(await run(C.detectLayers(cap, p.midi, { thr })), { clear: true, vels: [40, 75, 104, 127] });
});
test('Abbruch nach drei stummen Tönen, Anhalten schickt Note-Off', async () => {
  const { cap, p, run } = rig(); p.deadFrom = 2; const got = [];
  const jobs = [60, 61, 62, 63, 64, 65].map(note => ({ note, vel: 90 }));
  await A.rejects(run(C.runSession(cap, p.midi, { jobs, maxHold: 2, thr: 3e-4, onDone: (j, r) => { got.push(r.silent); } })), /stumm/);
  A.deepEqual(got, [false, false, true, true, true]);
  let off = 0; const pr = C.recordNote(cap, { on() {}, off() { off++; } }, { note: 60, vel: 9, hold: 5, thr: 1 }); p.tick(); cap.fail(new C.Stopped());
  await A.rejects(pr, C.Stopped); A.equal(off, 1);
});
test('WAV und ZIP sind gültig (mit Python geprüft)', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'ps-')), f = path.join(d, 'x.zip'), ch = [Float32Array.of(0, .5, -.5, 1, -1), Float32Array.of(0, .1, .2, .3, .4)];
  const files = [16, 24].map(b => { const w = C.wav(ch, 48000, b); return { name: `ä/${b}.wav`, data: w, size: w.length, crc: C.crc32(w) }; });
  fs.writeFileSync(f, Buffer.concat(C.zipParts(files)));
  const o = execFileSync('python3', ['-I', '-c', 'import zipfile,wave,io,sys\nz=zipfile.ZipFile(sys.argv[1]);assert z.testzip() is None\nfor n in z.namelist():\n w=wave.open(io.BytesIO(z.read(n)));print(w.getnchannels(),w.getsampwidth(),w.getframerate(),w.getnframes())', f]).toString().trim();
  A.equal(o, '2 2 48000 5\n2 3 48000 5');
});
test('SFZ deckt jeden Anschlag 1-127 genau einmal ab', () => {
  const m = [40, 75, 104].map((vel, i) => ({ note: 60, vel, rms: .1 * (i + 1) })), t = C.sfz('X', m), hit = Array(128).fill(0);
  for (const [, a, b] of t.matchAll(/lovel=(\d+) hivel=(\d+)/g)) for (let i = +a; i <= +b; i++) hit[i]++;
  A.ok(hit.slice(1).every(x => x === 1));
});
