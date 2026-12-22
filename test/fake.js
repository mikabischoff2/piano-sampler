/* Virtuelles E-Piano mit 4 Klangstufen (Grenzen 40, 75, 104), 20 ms Verzögerung und leichtem Rauschen. */
const RATE = 48000, N = 1024;
module.exports = cap => {
  let t = 0; const on = new Map(), log = [];
  const lay = v => v <= 40 ? 0 : v <= 75 ? 1 : v <= 104 ? 2 : 3;
  const P = { deadFrom: Infinity, log, midi: { on(n, v) { log.push([n, v]); if (log.length <= P.deadFrom) on.set(n, { v, t0: t + 960, off: Infinity }); }, off(n) { const x = on.get(n); if (x) x.off = t; } },
    tick() {
      const a = new Float32Array(N), b = new Float32Array(N);
      for (let i = 0; i < N; i++) a[i] = b[i] = (Math.random() - .5) * 1e-4;
      for (const [n, x] of on) { const f = 440 * 2 ** ((n - 69) / 12), slope = [2.6, 1.9, 1.4, 1][lay(x.v)], tau = 2 * 2 ** ((60 - n) / 14);
        for (let i = 0; i < N; i++) { const s = (t + i - x.t0) / RATE; if (s < 0) continue;
          let y = 0; for (let h = 1; h < 9 && h * f < 20000; h++) y += Math.sin(2 * Math.PI * f * h * s) / h ** slope;
          y *= .25 * (x.v / 127) ** 1.5 * Math.exp(-s / tau) * (t + i > x.off ? Math.exp(-(t + i - x.off) / RATE / .05) : 1); a[i] += y; b[i] += y * .8; }
        if (t > x.off + RATE) on.delete(n); }
      t += N; cap.push([a, b]);
    } };
  return P;
};
module.exports.RATE = RATE;
