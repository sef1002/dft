// Run with:  node test/dsp.test.js
const DSP = require('../dsp.js');
let failed = 0;
function check(name, ok, info) {
  console.log((ok ? 'ok   ' : 'FAIL ') + name + (info ? '  (' + info + ')' : ''));
  if (!ok) failed++;
}
const N = 512, FS = 512;

// 1. FFT against the textbook O(N^2) definition
{
  const x = DSP.makeSignal({ sig: 'two', f0: 5.5, f1: 23, noise: true }, 64, 64, 3);
  const re = Float64Array.from(x), im = new Float64Array(64);
  DSP.fft(re, im, false);
  let err = 0;
  for (let k = 0; k < 64; k++) {
    let sr = 0, si = 0;
    for (let n = 0; n < 64; n++) { const a = -2 * Math.PI * k * n / 64; sr += x[n] * Math.cos(a); si += x[n] * Math.sin(a); }
    err = Math.max(err, Math.abs(sr - re[k]), Math.abs(si - im[k]));
  }
  check('FFT matches the DFT sum', err < 1e-10, 'max error ' + err.toExponential(1));
}

// 2. round trip and Parseval
{
  const x = DSP.makeSignal({ sig: 'square', f0: 5, noise: true }, N, FS, 0);
  const re = Float64Array.from(x), im = new Float64Array(N);
  DSP.fft(re, im, false);
  const ex = x.reduce((s, v) => s + v * v, 0), eX = DSP.energy(re, im) / N;
  check('Parseval: sum|x|^2 = (1/N) sum|X|^2', Math.abs(ex - eX) < 1e-8 * ex, ex.toFixed(4) + ' vs ' + eX.toFixed(4));
  DSP.fft(re, im, true);
  let e = 0; for (let n = 0; n < N; n++) e = Math.max(e, Math.abs(re[n] - x[n]), Math.abs(im[n]));
  check('IDFT(DFT(x)) = x', e < 1e-12, e.toExponential(1));
}

// 3. amplitude convention: unit sine on a bin reads 1, with either window
{
  for (const win of ['rect', 'hann']) {
    const w = DSP.windowFn(win, N), cg = DSP.mean(w);
    const x = DSP.makeSignal({ sig: 'sine', f0: 5 }, N, FS, 0).map((v, n) => v * w[n]);
    const re = Float64Array.from(x), im = new Float64Array(N);
    DSP.fft(re, im, false);
    const A = DSP.amplitude(re, im, cg);
    check('unit sine reads amplitude 1 (' + win + ')', Math.abs(A[5] - 1) < 1e-9, A[5].toFixed(6));
  }
}

// 4. square wave harmonics are 4/(pi k)
{
  const x = DSP.makeSignal({ sig: 'square', f0: 5 }, N, FS, 0);
  const re = Float64Array.from(x), im = new Float64Array(N); DSP.fft(re, im, false);
  const A = DSP.amplitude(re, im, 1);
  const err = Math.max(...[1, 3, 5].map(h => Math.abs(A[5 * h] - 4 / (Math.PI * h))));
  // sampled (not band-limited) square: allow the small aliasing contribution
  check('square wave harmonics ~ 4/(pi k)', err < 0.01, 'max error ' + err.toFixed(4));
}

// 5. ideal mask: symmetric, real output, correct amplitude, Gibbs overshoot
{
  const o = { sig: 'square', f0: 5, noise: false, ftype: 'lp', fc: 20, fl: 10, fh: 40 };
  const H = DSP.idealMask(o, N, FS);
  let sym = true; for (let k = 1; k < N; k++) if (H[k] !== H[N - k]) sym = false;
  check('mask is conjugate-symmetric (H[N-k] = H[k])', sym);
  const r = DSP.filter(DSP.makeSignal(o, N, FS, 0), H);
  check('filtered signal is real', r.imagMax < 1e-12, r.imagMax.toExponential(1));
  const A = DSP.amplitude(r.Yre, r.Yim, 1);
  check('kept harmonics keep their full amplitude', Math.abs(A[5] - 4 / Math.PI) < 0.01 && Math.abs(A[15] - 4 / (3 * Math.PI)) < 0.01, A[5].toFixed(4) + ', ' + A[15].toFixed(4));
  check('harmonic above cutoff removed', A[25] < 1e-12);
  const peak2 = Math.max(...r.y);
  // two harmonics (5 and 15 Hz): partial-sum peak (4/pi)(sin x + sin 3x / 3) max = 1.2
  check('two-harmonic partial sum peaks at ~1.20', Math.abs(peak2 - 1.2) < 0.01, 'peak ' + peak2.toFixed(4));
  const many = DSP.filter(DSP.makeSignal(o, N, FS, 0), DSP.idealMask(Object.assign({}, o, { fc: 100 }), N, FS));
  const peak = Math.max(...many.y);
  check('Gibbs: peak stays near 1 + 9% of the jump (jump = 2, so ~1.18) as the cutoff rises', peak > 1.17 && peak < 1.20, 'peak ' + peak.toFixed(4));
}

// 6. high-pass and band-pass partition the spectrum
{
  const base = { fc: 20, fl: 10, fh: 40 };
  const lp = DSP.idealMask(Object.assign({}, base, { ftype: 'lp' }), N, FS), hp = DSP.idealMask(Object.assign({}, base, { ftype: 'hp', fc: 21 }), N, FS);
  let s = true; for (let k = 0; k < N; k++) if (lp[k] + hp[k] !== 1) s = false;
  check('LP(20) + HP(21) cover every bin once', s);
  const bp = DSP.idealMask(Object.assign({ ftype: 'bp' }, base), N, FS);
  check('band-pass passes 10 and 40 Hz, blocks 9 and 41', bp[10] && bp[40] && !bp[9] && !bp[41]);
}

// 7. FIR design
{
  const o = { ftype: 'lp', fc: 100, fl: 10, fh: 40 };
  for (const M of [15, 63, 127]) {
    const h = DSP.firTaps(o, M, FS);
    let sym = true; for (let m = 0; m < M; m++) if (Math.abs(h[m] - h[M - 1 - m]) > 1e-14) sym = false;
    const G = DSP.firResponse(h, 4096);
    const df = FS / 4096, db = f => 20 * Math.log10(Math.max(Math.abs(G[Math.round(f / df)]), 1e-12));
    // transition width 90% -> 10% of the gain
    let f90 = 0, f10 = 0;
    for (let j = 0; j <= 2048; j++) { const g = G[j]; if (g >= 0.9) f90 = j * df; if (g >= 0.1) f10 = j * df; }
    // worst stopband gain beyond the 10% point + a margin
    let worst = -Infinity;
    for (let j = Math.ceil((f10 + 0.05 * FS) / df); j <= 2048; j++) worst = Math.max(worst, 20 * Math.log10(Math.max(Math.abs(G[j]), 1e-12)));
    console.log('     M=' + M + ': symmetric ' + sym + ', gain at DC ' + G[0].toFixed(4) + ', -6 dB at ' + (() => { for (let j = 0; j <= 2048; j++) if (G[j] < 0.5) return (j * df).toFixed(1); })() + ' Hz, 90->10% width ' + (f10 - f90).toFixed(1) + ' Hz (2 fs/M = ' + (2 * FS / M).toFixed(1) + '), stopband worst ' + worst.toFixed(1) + ' dB');
    check('FIR M=' + M + ': symmetric taps (linear phase)', sym);
    check('FIR M=' + M + ': 90%-to-10% transition is about 2 fs/M', Math.abs((f10 - f90) / (2 * FS / M) - 1) < 0.2, ((f10 - f90) / (2 * FS / M)).toFixed(2) + ' x');
    check('FIR M=' + M + ': unit gain at DC', Math.abs(G[0] - 1) < 0.01);
    check('FIR M=' + M + ': stopband below -40 dB', worst < -40, worst.toFixed(1) + ' dB');
  }
  const hp = DSP.firTaps({ ftype: 'hp', fc: 100 }, 63, FS), Gh = DSP.firResponse(hp, 512);
  check('FIR high-pass: ~0 at DC, ~1 at Nyquist', Math.abs(Gh[0]) < 0.01 && Math.abs(Gh[256] - 1) < 0.02, Gh[0].toFixed(4) + ', ' + Gh[256].toFixed(4));
}

// 8. noise is a fixed realisation and slides with the window
{
  const a = DSP.makeSignal({ sig: 'sine', f0: 5, noise: true }, N, FS, 0);
  const b = DSP.makeSignal({ sig: 'sine', f0: 5, noise: true }, N, FS, 0);
  const c = DSP.makeSignal({ sig: 'sine', f0: 5, noise: true }, N, FS, 10);
  let same = true, slid = true;
  for (let n = 0; n < N; n++) { if (a[n] !== b[n]) same = false; if (n + 10 < N && Math.abs(a[n + 10] - c[n]) > 1e-9) slid = false; }
  check('noise is repeatable', same);
  check('moving the window is a pure shift of the signal', slid);
}

console.log(failed ? '\n' + failed + ' check(s) failed' : '\nall checks passed');
process.exit(failed ? 1 : 0);
