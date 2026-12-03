/* Signal-processing core for the filter designer.
   Pure functions, no DOM, so they can be tested in node:  node test/dsp.test.js */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.DSP = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const TWO_PI = 2 * Math.PI;

  /* ---- radix-2 FFT, in place. inverse=true also divides by N ---- */
  function fft(re, im, inverse) {
    const n = re.length;
    if (n < 2 || (n & (n - 1))) throw new Error('length must be a power of two');
    for (let i = 1, j = 0; i < n; i++) {
      let bit = n >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit;
      if (i < j) {
        let t = re[i]; re[i] = re[j]; re[j] = t;
        t = im[i]; im[i] = im[j]; im[j] = t;
      }
    }
    const sgn = inverse ? 1 : -1;
    for (let len = 2; len <= n; len <<= 1) {
      const half = len >> 1;
      for (let k = 0; k < half; k++) {
        const a = sgn * TWO_PI * k / len, wr = Math.cos(a), wi = Math.sin(a);
        for (let i = k; i < n; i += len) {
          const j = i + half;
          const xr = re[j] * wr - im[j] * wi, xi = re[j] * wi + im[j] * wr;
          re[j] = re[i] - xr; im[j] = im[i] - xi;
          re[i] += xr; im[i] += xi;
        }
      }
    }
    if (inverse) for (let i = 0; i < n; i++) { re[i] /= n; im[i] /= n; }
  }

  /* ---- a fixed noise realisation, so the picture never changes behind you ---- */
  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const NOISE_LEN = 4096, NOISE_AMP = 0.4;
  const NOISE = (function () {
    const r = mulberry32(20250101), a = new Float64Array(NOISE_LEN);
    for (let i = 0; i < NOISE_LEN; i++) a[i] = r() * 2 - 1;
    return a;
  })();

  /* ---- test signals.  Sample n of a window that has slid by `shift` samples ---- */
  function makeSignal(o, N, fs, shift) {
    const x = new Float64Array(N), f0 = o.f0, f1 = o.f1;
    for (let n = 0; n < N; n++) {
      const m = n + shift, t = m / fs;
      const u = f0 * t, p = u - Math.floor(u + 1e-9);     // phase in cycles, [0,1)
      let s;
      switch (o.sig) {
        case 'square': s = p < 0.5 ? 1 : -1; break;
        case 'saw': s = 2 * p - 1; break;
        case 'two': s = Math.sin(TWO_PI * u) + 0.6 * Math.sin(TWO_PI * f1 * t); break;
        default: s = Math.sin(TWO_PI * u);
      }
      if (o.noise) s += NOISE_AMP * NOISE[((m % NOISE_LEN) + NOISE_LEN) % NOISE_LEN];
      x[n] = s;
    }
    return x;
  }

  /* ---- analysis window (periodic Hann, the one that belongs to a DFT) ---- */
  function windowFn(type, N) {
    const w = new Float64Array(N);
    for (let n = 0; n < N; n++) w[n] = type === 'hann' ? 0.5 - 0.5 * Math.cos(TWO_PI * n / N) : 1;
    return w;
  }
  const mean = a => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i]; return s / a.length; };

  /* ---- passband edges in Hz for a filter description ---- */
  function band(o, fs) {
    if (o.ftype === 'hp') return [o.fc, fs / 2];
    if (o.ftype === 'bp') return [o.fl, o.fh];
    return [0, o.fc];
  }

  /* ---- ideal mask H[k], k = 0..N-1.  Real and symmetric: H[N-k] = H[k],
         which is what keeps the output real ---- */
  function idealMask(o, N, fs) {
    const H = new Float64Array(N), b = band(o, fs), e = 1e-9;
    for (let k = 0; k < N; k++) {
      const f = Math.min(k, N - k) * fs / N;
      H[k] = (f >= b[0] - e && f <= b[1] + e) ? 1 : 0;
    }
    return H;
  }

  /* ---- windowed-sinc FIR taps (M odd, Hann window), centre tap c = (M-1)/2 ---- */
  function lowpassTaps(fc, M, fs) {
    const c = (M - 1) / 2, h = new Float64Array(M), a = 2 * fc / fs;
    for (let m = 0; m < M; m++) {
      const d = m - c, x = a * d;
      h[m] = a * (d === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x));
    }
    return h;
  }
  function firTaps(o, M, fs) {
    if (M % 2 === 0) M += 1;
    const c = (M - 1) / 2, h = new Float64Array(M);
    if (o.ftype === 'lp') h.set(lowpassTaps(o.fc, M, fs));
    else if (o.ftype === 'hp') {
      const l = lowpassTaps(o.fc, M, fs);
      for (let m = 0; m < M; m++) h[m] = (m === c ? 1 : 0) - l[m];
    } else {
      const hi = lowpassTaps(o.fh, M, fs), lo = lowpassTaps(o.fl, M, fs);
      for (let m = 0; m < M; m++) h[m] = hi[m] - lo[m];
    }
    for (let m = 0; m < M; m++) h[m] *= 0.5 - 0.5 * Math.cos(TWO_PI * m / (M - 1));
    return h;
  }

  /* ---- frequency response of centred taps on an Nfft grid (real: linear phase
         removed, i.e. the delay (M-1)/2 has been taken out) ---- */
  function firResponse(h, Nfft) {
    const M = h.length, c = (M - 1) / 2, re = new Float64Array(Nfft), im = new Float64Array(Nfft);
    for (let m = 0; m < M; m++) re[(((m - c) % Nfft) + Nfft) % Nfft] = h[m];
    fft(re, im, false);
    return re;                                         // imaginary part is zero by symmetry
  }

  /* ---- Y = H X, y = IDFT(Y) ---- */
  function filter(x, H) {
    const N = x.length;
    const Xre = Float64Array.from(x), Xim = new Float64Array(N);
    fft(Xre, Xim, false);
    const Yre = new Float64Array(N), Yim = new Float64Array(N);
    for (let k = 0; k < N; k++) { Yre[k] = Xre[k] * H[k]; Yim[k] = Xim[k] * H[k]; }
    const yre = Float64Array.from(Yre), yim = Float64Array.from(Yim);
    fft(yre, yim, true);
    let imax = 0;
    for (let n = 0; n < N; n++) imax = Math.max(imax, Math.abs(yim[n]));
    return { Xre, Xim, Yre, Yim, y: yre, imagMax: imax };
  }

  /* ---- single-sided amplitude: a unit sine reads 1 (divide by coherent gain of the window) ---- */
  function amplitude(re, im, cg) {
    const N = re.length, A = new Float64Array(N / 2 + 1);
    for (let k = 0; k <= N / 2; k++) {
      const edge = (k === 0 || k === N / 2) ? 1 : 2;
      A[k] = edge * Math.hypot(re[k], im[k]) / (N * (cg || 1));
    }
    return A;
  }

  const energy = (re, im) => { let s = 0; for (let k = 0; k < re.length; k++) s += re[k] * re[k] + im[k] * im[k]; return s; };

  return { fft, makeSignal, windowFn, mean, band, idealMask, firTaps, firResponse, filter, amplitude, energy, NOISE_AMP };
});
