// Lines up a student's recording with al-Husary's, sound by sound, so their lengths can be compared.
// Works entirely on the device: it matches the changing "colour" of the sound (log-mel cepstra) with dynamic time warping.
(function (root) {
  'use strict';
  const RATE = 16000, HOP = 160, WIN = 400, N = 512, BANDS = 26, CEPS = 13;
  const hann = Float32Array.from({ length: WIN }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (WIN - 1)));
  const mel = f => 2595 * Math.log10(1 + f / 700), hz = m => 700 * (10 ** (m / 2595) - 1);
  const bank = warp => {                                       // warp allows for a child's shorter voice tract
    const lo = mel(120), hi = mel(5600), p = Array.from({ length: BANDS + 2 }, (_, i) => Math.min(7900, hz(lo + (hi - lo) * i / (BANDS + 1)) * warp) * N / RATE);
    return Array.from({ length: BANDS }, (_, b) => { const w = []; for (let k = Math.ceil(p[b]); k <= p[b + 2]; k++) w.push([k, k < p[b + 1] ? (k - p[b]) / (p[b + 1] - p[b]) : (p[b + 2] - k) / (p[b + 2] - p[b + 1])]); return w; });
  };
  const DCT = Array.from({ length: CEPS }, (_, c) => Float32Array.from({ length: BANDS }, (_, b) => Math.cos(Math.PI * c * (b + 0.5) / BANDS)));
  function fft(re, im) {
    for (let i = 1, j = 0; i < N; i++) { let b = N >> 1; for (; j & b; b >>= 1) j ^= b; j ^= b; if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
    for (let l = 2; l <= N; l <<= 1) { const a = -2 * Math.PI / l, wr = Math.cos(a), wi = Math.sin(a); for (let i = 0; i < N; i += l) { let r = 1, m = 0; for (let k = 0; k < l / 2; k++) { const p = i + k, q = p + l / 2, x = re[q] * r - im[q] * m, y = re[q] * m + im[q] * r; re[q] = re[p] - x; im[q] = im[p] - y; re[p] += x; im[p] += y; const t = r * wr - m * wi; m = r * wi + m * wr; r = t; } } }
  }
  function spectra(x) {
    const n = Math.max(1, Math.floor((x.length - WIN) / HOP) + 1), out = [], re = new Float32Array(N), im = new Float32Array(N);
    for (let t = 0; t < n; t++) {
      re.fill(0); im.fill(0); let p = 0;
      for (let i = 0; i < WIN; i++) { const v = x[t * HOP + i] || 0; re[i] = (v - 0.95 * p) * hann[i]; p = v; }
      fft(re, im); const s = new Float32Array(N / 2 + 1); for (let k = 0; k <= N / 2; k++) s[k] = re[k] * re[k] + im[k] * im[k]; out.push(s);
    }
    return out;
  }
  function feats(S, warp) {
    const B = bank(warp), F = S.map(s => { const m = B.map(w => { let a = 1e-9; for (const [k, v] of w) a += s[k] * v; return Math.log(a); }); return DCT.map(d => { let a = 0; for (let b = 0; b < BANDS; b++) a += d[b] * m[b]; return a / BANDS; }); });
    const n = F.length, e = F.map(f => f[0]).sort((a, b) => a - b), top = e[Math.floor(n * 0.95)], loud = F.filter(f => f[0] > top - 4.5);
    const mu = new Array(CEPS).fill(0), sd = new Array(CEPS).fill(0);           // voice and microphone differences are taken out
    for (const f of loud) for (let c = 0; c < CEPS; c++) mu[c] += f[c] / loud.length;
    for (const f of loud) for (let c = 0; c < CEPS; c++) sd[c] += (f[c] - mu[c]) ** 2 / loud.length;
    const Z = F.map(f => f.map((v, c) => c ? (v - mu[c]) / Math.sqrt(sd[c] + 1e-6) : Math.max(-3, (v - top) * 0.7)));
    return Z.map((z, t) => { const a = Z[Math.max(0, t - 3)], b = Z[Math.min(n - 1, t + 3)], o = new Float32Array(CEPS * 2); for (let c = 0; c < CEPS; c++) { o[c] = z[c]; o[CEPS + c] = (b[c] - a[c]) * 0.7; } return o; });
  }
  function dtw(A, B) {                                         // for each frame of A, the first and last matching frame of B
    const n = A.length, m = B.length, D = new Float32Array(m + 1).fill(Infinity), T = new Uint8Array(n * m), W = A[0].length, STAY = 0.35; D[0] = 0;
    for (let i = 0; i < n; i++) {
      let diag = D[0]; D[0] = Infinity; const a = A[i];
      for (let j = 0; j < m; j++) {
        const b = B[j]; let d = 0; for (let k = 0; k < W; k++) { const x = a[k] - b[k]; d += x * x; } d = Math.sqrt(d);
        const up = D[j + 1], left = D[j]; let v = diag + d * 1.4, t = 0;
        if (up + d + STAY < v) { v = up + d + STAY; t = 1; } if (left + d + STAY < v) { v = left + d + STAY; t = 2; }
        T[i * m + j] = t; diag = up; D[j + 1] = v;
      }
    }
    const lo = new Int32Array(n).fill(1e9), hi = new Int32Array(n).fill(-1); let i = n - 1, j = m - 1;
    while (i >= 0 && j >= 0) { lo[i] = Math.min(lo[i], j); hi[i] = Math.max(hi[i], j); const t = T[i * m + j]; if (t !== 2) i--; if (t !== 1) j--; }
    return { cost: D[m] / (n + m), lo, hi };
  }
  function trim(S) {                                           // where the voice starts and stops, in frames
    const e = S.map(s => { let a = 1e-9; for (let k = 4; k < 180; k++) a += s[k]; return Math.log(a); }), top = [...e].sort((a, b) => b - a)[Math.floor(e.length * 0.05)];
    let a = 0, b = e.length - 1; while (a < b && e[a] < top - 6) a++; while (b > a && e[b] < top - 6) b--; return [Math.max(0, a - 2), Math.min(e.length - 1, b + 2)];
  }
  // husary, student: Float32Array at 16 kHz. spans: [[start, end]] in seconds of al-Husary's clip.
  function line(husary, student, spans) {
    const H = spectra(husary), S = spectra(student), [h0, h1] = trim(H), [s0, s1] = trim(S), A = feats(H.slice(h0, h1 + 1), 1), cut = S.slice(s0, s1 + 1);
    let best = null; for (const w of [1, 1.12, 1.25, 0.9]) { const r = dtw(A, feats(cut, w)); if (!best || r.cost < best.cost) best = { ...r, w }; }
    const at = (t, end) => { const f = Math.max(0, Math.min(A.length - 1, Math.round(t * 100) - h0 - (end ? 1 : 0))); return end ? (best.hi[f] + 1 + s0) / 100 : (best.lo[f] + s0) / 100; };
    return { cost: best.cost, warp: best.w, voice: [s0 / 100, (s1 + 1) / 100], husaryVoice: [h0 / 100, (h1 + 1) / 100], spans: spans.map(([a, b]) => [at(a), Math.max(at(a) + 0.02, at(b, true))]) };
  }
  root.COMPARE = { RATE, line };
})(typeof window === 'undefined' ? globalThis : window);
