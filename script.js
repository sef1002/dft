/* Digital Filter Designer: interface and figures.
   The mathematics lives in dsp.js; this file reads the controls, runs the
   filter and draws three figures. */
(function () {
  'use strict';
  const N = 512, FS = 512, DF = FS / N, NFINE = 4096, IMP_HALF = 64;
  const $ = id => document.getElementById(id);

  /* ---------- colours (read from CSS so dark mode just works) ---------- */
  const css = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
  let C = {};
  function readColors() {
    C = { plate: css('--plate'), ink: css('--ink'), muted: css('--muted'), dim: css('--dim'), rule: css('--rule'),
      strong: css('--rule-strong'), out: css('--out'), cut: css('--cut'), mask: css('--mask'),
      grid: css('--grid'), gridStrong: css('--grid-strong') };
  }
  readColors();
  const SANS = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';

  /* ---------- state ---------- */
  const S = { sig: 'square', f0: 5, f1: 30, noise: false, ftype: 'lp', fc: 20, fl: 10, fh: 40,
    mode: 'ideal', taps: 63, win: 'rect', scale: 'lin', zoom: 128, speed: 1,
    shift: 0, playing: true, yr: 1.5, win_: null, cg: 1, H: null, curve: null, ghost: null,
    h: null, hGhost: null, cur: null, hover: null };

  /* ---------- helpers ---------- */
  function niceStep(span, target) {
    const raw = span / target, p = Math.pow(10, Math.floor(Math.log10(raw))), m = raw / p;
    return (m < 1.5 ? 1 : m < 3.5 ? 2 : m < 7.5 ? 5 : 10) * p;
  }
  function ticks(lo, hi, target) {
    const st = niceStep(hi - lo, target), out = [];
    for (let v = Math.ceil(lo / st - 1e-9) * st; v <= hi + 1e-9; v += st) out.push(Math.abs(v) < st * 1e-9 ? 0 : +v.toPrecision(12));
    return out;
  }
  const fmtNum = v => (Math.abs(v) < 1e-9 ? '0' : String(+v.toPrecision(3)));
  const DB_FLOOR = -90, DB_TOP = 6;
  const toDb = a => Math.max(DB_FLOOR, 20 * Math.log10(Math.max(a, 1e-9)));

  function figure(canvas, draw) {
    const f = { canvas, w: 0, h: 0, dpr: 1, ctx: canvas.getContext('2d') };
    f.draw = function () {
      const dpr = Math.min(window.devicePixelRatio || 1, 3), w = canvas.clientWidth, h = canvas.clientHeight;
      if (!w || !h) return;
      if (w !== f.w || h !== f.h || dpr !== f.dpr) { f.w = w; f.h = h; f.dpr = dpr; canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); }
      f.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      f.ctx.clearRect(0, 0, w, h);
      draw(f.ctx, w, h, f);
    };
    new ResizeObserver(f.draw).observe(canvas);
    return f;
  }

  function panel(box, r) {
    return Object.assign({}, box, r, {
      px: v => box.x + (v - r.x0) / (r.x1 - r.x0) * box.w,
      py: v => box.y + box.h - (v - r.y0) / (r.y1 - r.y0) * box.h
    });
  }
  function frame(ctx, P, xt, yt, o) {
    o = o || {};
    ctx.save();
    ctx.lineWidth = 1; ctx.font = '11px ' + SANS; ctx.fillStyle = C.muted;
    ctx.textBaseline = 'middle'; ctx.textAlign = 'right';
    yt.forEach(v => {
      const y = Math.round(P.py(v)) + 0.5;
      ctx.strokeStyle = v === 0 && !o.noZero ? C.gridStrong : C.grid;
      ctx.beginPath(); ctx.moveTo(P.x, y); ctx.lineTo(P.x + P.w, y); ctx.stroke();
      ctx.fillText((o.fy || fmtNum)(v), P.x - 7, y);
    });
    ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    xt.forEach(v => {
      const x = Math.round(P.px(v)) + 0.5;
      ctx.strokeStyle = C.grid;
      ctx.beginPath(); ctx.moveTo(x, P.y); ctx.lineTo(x, P.y + P.h); ctx.stroke();
      if (o.xlabels !== false) ctx.fillText((o.fx || fmtNum)(v), x, P.y + P.h + 6);
    });
    ctx.strokeStyle = C.strong;
    ctx.strokeRect(P.x + 0.5, P.y + 0.5, P.w - 1, P.h - 1);
    ctx.restore();
  }
  function label(ctx, text, x, y, color, align, size) {
    ctx.save(); ctx.font = (size || 12) + 'px ' + SANS; ctx.fillStyle = color || C.muted;
    ctx.textAlign = align || 'left'; ctx.textBaseline = 'alphabetic'; ctx.fillText(text, x, y); ctx.restore();
  }
  function trace(ctx, P, arr, xOf, color, lw, dash) {
    ctx.save(); ctx.beginPath(); ctx.rect(P.x, P.y, P.w, P.h); ctx.clip();
    ctx.strokeStyle = color; ctx.lineWidth = lw; ctx.lineJoin = 'round';
    if (dash) ctx.setLineDash(dash);
    ctx.beginPath();
    for (let i = 0; i < arr.length; i++) { const x = P.px(xOf(i)), y = P.py(arr[i]); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }
    ctx.stroke(); ctx.restore();
  }

  /* ---------- Figure 1: time domain ---------- */
  const fig1 = figure($('fTime'), (ctx, w, h) => {
    const cur = S.cur; if (!cur) return;
    const L = 50, R = 14, T = 12, B = 32, gap = 24, ph = (h - T - B - gap) / 2, yr = S.yr;
    const A = panel({ x: L, y: T, w: w - L - R, h: ph }, { x0: 0, x1: N / FS, y0: -yr, y1: yr });
    const Bp = panel({ x: L, y: T + ph + gap, w: w - L - R, h: ph }, { x0: 0, x1: N / FS, y0: -yr, y1: yr });
    const xt = ticks(0, N / FS, 5), yt = ticks(-yr, yr, 4).filter(v => Math.abs(v) <= yr);
    frame(ctx, A, xt, yt, { xlabels: false });
    frame(ctx, Bp, xt, yt, { fx: v => fmtNum(v) });
    const tOf = i => i / FS;
    if (S.win === 'hann') trace(ctx, A, cur.x, tOf, C.strong, 1.2);
    trace(ctx, A, cur.xw, tOf, C.ink, 1.7);
    trace(ctx, Bp, cur.xw, tOf, C.strong, 1.2);
    trace(ctx, Bp, cur.y, tOf, C.out, 2);
    label(ctx, S.win === 'hann' ? 'x[n]·w[n]  (what the DFT sees)' : 'x[n]', A.x + 8, A.y + 17, C.ink, 'left', 12);
    label(ctx, 'y[n] = filtered', Bp.x + 8, Bp.y + 17, C.out, 'left', 12);
    label(ctx, 't (seconds)', Bp.x + Bp.w, Bp.y + Bp.h + 29, C.dim, 'right', 11);
  });

  /* ---------- Figure 2: spectrum ---------- */
  function layout2(w, h) {
    const L = 50, R = 40, T = 30, B = 32, gap = 24, ph = (h - T - B - gap) / 2, db = S.scale === 'db';
    const yr = db ? { y0: DB_FLOOR, y1: DB_TOP } : { y0: 0, y1: S.amax };
    const x = { x0: 0, x1: S.zoom };
    const A = panel({ x: L, y: T, w: w - L - R, h: ph }, Object.assign({}, x, yr));
    const Bp = panel({ x: L, y: T + ph + gap, w: w - L - R, h: ph }, Object.assign({}, x, yr));
    return { A, Bp, L, R, T, B };
  }
  function handles() {
    if (S.ftype === 'bp') return [{ key: 'fl', f: S.fl }, { key: 'fh', f: S.fh }];
    return [{ key: 'fc', f: S.fc }];
  }
  const handleKnobY = P => P.y + 16;
  function curvePath(ctx, P, c, mapY) {
    ctx.beginPath();
    const n = Math.min(c.H.length - 1, Math.ceil(S.zoom / c.df) + 1);
    for (let i = 0; i <= n; i++) { const x = P.px(i * c.df), y = mapY(c.H[i]); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }
  }
  const fig2 = figure($('fFreq'), (ctx, w, h, fg) => {
    const cur = S.cur; if (!cur) return;
    const { A, Bp, T } = layout2(w, h); fg.lay = { A, Bp };
    const db = S.scale === 'db';
    const yt = db ? [-80, -60, -40, -20, 0] : ticks(0, S.amax, 4);
    const fy = db ? (v => v + '') : fmtNum;
    const xt = ticks(0, S.zoom, 8);
    frame(ctx, A, xt, yt, { xlabels: false, fy, noZero: db });
    frame(ctx, Bp, xt, yt, { fy, noZero: db });
    const kmax = Math.min(N / 2, Math.floor(S.zoom / DF));
    const bw = Math.max(1, A.w / (S.zoom / DF) - 1);
    const val = a => (db ? toDb(a) : a);
    const base = db ? DB_FLOOR : 0;
    function stems(P, amp, colorOf) {
      ctx.save(); ctx.beginPath(); ctx.rect(P.x, P.y, P.w, P.h); ctx.clip();
      for (let k = 0; k <= kmax; k++) {
        const v = val(amp[k]); if (v <= base + 1e-9) continue;
        const x = P.px(k * DF), y0 = P.py(base), y1 = P.py(Math.min(v, P.y1));
        ctx.fillStyle = colorOf(k); ctx.fillRect(x - bw / 2, y1, bw, y0 - y1);
      }
      ctx.restore();
    }
    stems(A, cur.aX, k => (S.H[k] < 0.5 ? C.cut : C.ink));
    stems(Bp, cur.aY, () => C.out);

    // H(f): amber, drawn on its own 0..1 scale in the top panel
    const mapH = v => A.y + A.h * (0.94 - 0.84 * v);
    ctx.save(); ctx.beginPath(); ctx.rect(A.x, A.y, A.w, A.h); ctx.clip();
    ctx.lineJoin = 'round';
    if (S.ghost) { ctx.strokeStyle = C.strong; ctx.lineWidth = 1.3; ctx.setLineDash([4, 3]); curvePath(ctx, A, S.ghost, mapH); ctx.stroke(); ctx.setLineDash([]); }
    ctx.strokeStyle = C.mask; ctx.lineWidth = 2; curvePath(ctx, A, S.curve, mapH); ctx.stroke();
    ctx.restore();
    ctx.save(); ctx.font = '11px ' + SANS; ctx.fillStyle = C.mask; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    ctx.fillText('1', A.x + A.w + 8, mapH(1)); ctx.fillText('0', A.x + A.w + 8, mapH(0)); ctx.fillText('H', A.x + A.w + 8, (mapH(0) + mapH(1)) / 2);
    ctx.restore();

    // cutoff handles across both panels
    handles().forEach(hd => {
      if (hd.f > S.zoom) return;
      const x = Math.round(A.px(hd.f)) + 0.5;
      ctx.save(); ctx.strokeStyle = C.mask; ctx.lineWidth = 1.4; ctx.setLineDash([5, 4]);
      ctx.beginPath(); ctx.moveTo(x, A.y); ctx.lineTo(x, A.y + A.h); ctx.moveTo(x, Bp.y); ctx.lineTo(x, Bp.y + Bp.h); ctx.stroke(); ctx.restore();
      const ky = handleKnobY(A);
      ctx.save(); ctx.fillStyle = C.mask; ctx.strokeStyle = C.plate; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(x, ky, 7, 0, 6.2832); ctx.fill(); ctx.stroke();
      ctx.strokeStyle = C.plate; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(x - 3, ky); ctx.lineTo(x + 3, ky); ctx.stroke(); ctx.restore();
      const right = x < A.x + A.w - 90;
      label(ctx, hd.f + ' Hz', x + (right ? 12 : -12), ky + 4, C.mask, right ? 'left' : 'right', 12);
    });

    // hover read-out
    ctx.save(); ctx.font = '12px ' + SANS; ctx.textBaseline = 'alphabetic';
    if (S.hover != null && S.hover >= 0 && S.hover <= kmax) {
      const k = S.hover, x = Math.round(A.px(k * DF)) + 0.5;
      ctx.strokeStyle = C.dim; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(x, A.y); ctx.lineTo(x, A.y + A.h); ctx.moveTo(x, Bp.y); ctx.lineTo(x, Bp.y + Bp.h); ctx.stroke();
      ctx.fillStyle = C.ink; ctx.textAlign = 'right';
      ctx.fillText('f = ' + (k * DF) + ' Hz    |X| ' + cur.aX[k].toFixed(3) + '    |Y| ' + cur.aY[k].toFixed(3), A.x + A.w, T - 10);
    } else {
      ctx.fillStyle = C.dim; ctx.textAlign = 'right';
      ctx.fillText('amplitude ' + (db ? '(dB re 1)' : ''), A.x + A.w, T - 10);
    }
    ctx.fillStyle = C.ink; ctx.textAlign = 'left'; ctx.fillText('|X[k]|  original', A.x, T - 10);
    ctx.fillStyle = C.out; ctx.fillText('|Y[k]| = |H·X|  filtered', Bp.x + 8, Bp.y + 17);
    ctx.fillStyle = C.dim; ctx.textAlign = 'right'; ctx.fillText('f (Hz)', Bp.x + Bp.w, Bp.y + Bp.h + 29);
    ctx.restore();
  });

  // dragging the handles
  (function () {
    const cv = $('fFreq'); let drag = null;
    function freqAt(e) {
      const r = cv.getBoundingClientRect(), L = fig2.lay; if (!L) return null;
      const x = (e.clientX - r.left), f = (x - L.A.x) / L.A.w * S.zoom;
      return { f, x, y: e.clientY - r.top };
    }
    function pick(e) {
      const p = freqAt(e), L = fig2.lay; if (!p) return null;
      let best = null, bd = 16;
      handles().forEach(hd => {
        if (hd.f > S.zoom) return;
        const d = Math.abs(L.A.px(hd.f) - p.x); if (d < bd) { bd = d; best = hd.key; }
      });
      return best;
    }
    function setKey(key, f) {
      const el = $(key); let v = Math.round(f);
      let lo = +el.min, hi = Math.min(+el.max, S.zoom);
      if (key === 'fl') hi = Math.min(hi, S.fh - 1);
      if (key === 'fh') lo = Math.max(lo, S.fl + 1);
      v = Math.max(lo, Math.min(hi, v));
      if (+el.value !== v) { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); }
    }
    cv.addEventListener('pointerdown', e => {
      const k = pick(e); if (!k) return;
      drag = k; cv.setPointerCapture(e.pointerId); cv.style.cursor = 'ew-resize'; e.preventDefault();
    });
    cv.addEventListener('pointermove', e => {
      const p = freqAt(e); if (!p) return;
      if (drag) { setKey(drag, p.f); return; }
      cv.style.cursor = pick(e) ? 'ew-resize' : 'default';
      const k = Math.round(p.f / DF), L = fig2.lay;
      const inside = p.x >= L.A.x && p.x <= L.A.x + L.A.w;
      const nh = inside ? k : null;
      if (nh !== S.hover) { S.hover = nh; if (!S.playing) renderFrame(); }
    });
    const end = () => { drag = null; };
    cv.addEventListener('pointerup', end); cv.addEventListener('pointercancel', end);
    cv.addEventListener('pointerleave', () => { if (S.hover != null) { S.hover = null; if (!S.playing) renderFrame(); } });
  })();

  /* ---------- Figure 3: impulse and frequency response ---------- */
  const fig3a = figure($('fImp'), (ctx, w, h) => {
    if (!S.h) return;
    const L = 52, R = 14, T = 30, B = 34;
    const peak = Math.max(1e-6, ...S.hGhost.map(Math.abs)) * 1.18;
    const P = panel({ x: L, y: T, w: w - L - R, h: h - T - B }, { x0: -IMP_HALF, x1: IMP_HALF, y0: -peak * 0.55, y1: peak });
    frame(ctx, P, ticks(-IMP_HALF, IMP_HALF, 8), ticks(P.y0, P.y1, 4), { fy: v => fmtNum(+v.toFixed(3)) });
    const n = i => i - IMP_HALF;
    const fir = S.mode === 'fir';
    if (fir) trace(ctx, P, S.hGhost, n, C.dim, 1.4, [4, 3]);
    const arr = S.h;
    // stems
    ctx.save(); ctx.beginPath(); ctx.rect(P.x, P.y, P.w, P.h); ctx.clip();
    ctx.strokeStyle = C.out; ctx.fillStyle = C.out; ctx.lineWidth = 1.2;
    for (let i = 0; i < arr.length; i++) {
      const x = P.px(n(i)), y = P.py(arr[i]), y0 = P.py(0);
      ctx.beginPath(); ctx.moveTo(x, y0); ctx.lineTo(x, y); ctx.stroke();
      if (P.w / arr.length > 3.2) { ctx.beginPath(); ctx.arc(x, y, 2.2, 0, 6.2832); ctx.fill(); }
    }
    ctx.restore();
    label(ctx, 'h[n]  impulse response', P.x, T - 10, C.ink, 'left', 12);
    label(ctx, 'n (samples from the centre)', P.x + P.w, P.y + P.h + 30, C.dim, 'right', 11);
    if (fir) label(ctx, 'grey: ideal', P.x + P.w - 6, P.y + 17, C.dim, 'right', 11);
    else label(ctx, 'rings on without end', P.x + P.w - 6, P.y + 17, C.dim, 'right', 11);
  });
  const fig3b = figure($('fResp'), (ctx, w, h) => {
    if (!S.curve) return;
    const L = 52, R = 14, T = 30, B = 34, db = S.scale === 'db';
    const P = panel({ x: L, y: T, w: w - L - R, h: h - T - B }, { x0: 0, x1: S.zoom, y0: db ? DB_FLOOR : -0.1, y1: db ? DB_TOP : 1.25 });
    frame(ctx, P, ticks(0, S.zoom, 6), db ? [-80, -60, -40, -20, 0] : [0, 0.5, 1], { fy: db ? (v => v + '') : fmtNum, noZero: db });
    function curve(c, color, lw, dash) {
      ctx.save(); ctx.beginPath(); ctx.rect(P.x, P.y, P.w, P.h); ctx.clip();
      ctx.strokeStyle = color; ctx.lineWidth = lw; ctx.lineJoin = 'round'; if (dash) ctx.setLineDash(dash);
      ctx.beginPath();
      const n = Math.min(c.H.length - 1, Math.ceil(S.zoom / c.df) + 1);
      for (let i = 0; i <= n; i++) {
        const v = db ? toDb(Math.abs(c.H[i])) : c.H[i], x = P.px(i * c.df), y = P.py(v);
        i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
      }
      ctx.stroke(); ctx.restore();
    }
    if (S.ghost) curve(S.ghost, C.dim, 1.4, [4, 3]);
    curve(S.curve, C.out, 2.2);
    handles().forEach(hd => {
      if (hd.f > S.zoom) return;
      const x = Math.round(P.px(hd.f)) + 0.5;
      ctx.save(); ctx.strokeStyle = C.mask; ctx.lineWidth = 1.2; ctx.setLineDash([5, 4]);
      ctx.beginPath(); ctx.moveTo(x, P.y); ctx.lineTo(x, P.y + P.h); ctx.stroke(); ctx.restore();
    });
    label(ctx, '|H(f)|  frequency response', P.x, T - 10, C.ink, 'left', 12);
    label(ctx, 'f (Hz)', P.x + P.w, P.y + P.h + 30, C.dim, 'right', 11);
    if (S.mode === 'fir') label(ctx, 'grey: ideal mask', P.x + P.w - 6, P.y + 17, C.dim, 'right', 11);
  });

  /* ---------- controls ---------- */
  const radio = name => { const c = document.querySelector('input[name="' + name + '"]:checked'); return c ? c.value : null; };
  const fmtHz = v => (+v.toFixed(1)) + ' Hz';
  const outs = { f0: fmtHz, f1: fmtHz, fc: fmtHz, fl: fmtHz, fh: fmtHz, taps: v => v + ' taps', spd: v => '×' + v.toFixed(1) };

  function readControls() {
    S.sig = radio('sig'); S.ftype = radio('ftype'); S.mode = radio('mode'); S.win = radio('win'); S.scale = radio('scale');
    S.zoom = +radio('zoom');
    S.f0 = +$('f0').value; S.f1 = +$('f1').value; S.fc = +$('fc').value; S.fl = +$('fl').value; S.fh = +$('fh').value;
    S.taps = +$('taps').value; S.speed = +$('spd').value; S.noise = $('noise').checked;
    if (S.fh <= S.fl) { if (S.fl >= 249) S.fl = 249; S.fh = S.fl + 1; $('fh').value = S.fh; }
    if (S.ftype === 'bp' && S.fl >= S.fh) { S.fl = S.fh - 1; $('fl').value = S.fl; }
    // keep every handle on screen
    const far = Math.max(S.ftype === 'bp' ? S.fh : S.fc, 0);
    if (far > S.zoom) { S.zoom = 256; $('z-256').checked = true; }
  }
  function syncUi() {
    ['f0', 'f1', 'fc', 'fl', 'fh', 'taps', 'spd'].forEach(id => {
      const el = $(id), mn = +el.min, mx = +el.max;
      el.style.setProperty('--pct', ((+el.value - mn) / (mx - mn) * 100) + '%');
      $(id + 'Out').textContent = outs[id](+el.value);
    });
    $('f1Wrap').hidden = S.sig !== 'two';
    $('fcWrap').hidden = S.ftype === 'bp';
    $('flWrap').hidden = S.ftype !== 'bp'; $('fhWrap').hidden = S.ftype !== 'bp';
    $('tapsWrap').hidden = S.mode !== 'fir';
  }

  /* ---------- filter construction (changes only when a control changes) ---------- */
  function buildFilter() {
    const fo = { ftype: S.ftype, fc: S.fc, fl: S.fl, fh: S.fh };
    const Hideal = DSP.idealMask(fo, N, FS);
    const idealBins = { df: DF, H: Hideal.subarray(0, N / 2 + 1) };
    // ideal impulse response (circular, centred)
    const re = Float64Array.from(Hideal), im = new Float64Array(N); DSP.fft(re, im, true);
    const hIdeal = new Float64Array(2 * IMP_HALF + 1);
    for (let i = 0; i < hIdeal.length; i++) hIdeal[i] = re[(i - IMP_HALF + N) % N];
    S.hGhost = hIdeal;
    if (S.mode === 'ideal') {
      S.H = Hideal; S.curve = idealBins; S.ghost = null; S.h = hIdeal;
    } else {
      const taps = DSP.firTaps(fo, S.taps, FS), M = taps.length;
      S.H = DSP.firResponse(taps, N);
      const fine = DSP.firResponse(taps, NFINE);
      S.curve = { df: FS / NFINE, H: fine.subarray(0, NFINE / 2 + 1) };
      S.ghost = idealBins;
      const h = new Float64Array(2 * IMP_HALF + 1), c = (M - 1) / 2;
      for (let i = 0; i < h.length; i++) { const m = i - IMP_HALF + c; h[i] = (m >= 0 && m < M) ? taps[m] : 0; }
      S.h = h; S.taps = M;
    }
    S.win_ = DSP.windowFn(S.win, N); S.cg = DSP.mean(S.win_);
  }

  /* ---------- one frame of signal processing ---------- */
  function compute(shift) {
    const x = DSP.makeSignal(S, N, FS, shift), xw = new Float64Array(N);
    for (let n = 0; n < N; n++) xw[n] = x[n] * S.win_[n];
    const r = DSP.filter(xw, S.H);
    return { x, xw, y: r.y, aX: DSP.amplitude(r.Xre, r.Xim, S.cg), aY: DSP.amplitude(r.Yre, r.Yim, S.cg),
      eX: DSP.energy(r.Xre, r.Xim), eY: DSP.energy(r.Yre, r.Yim) };
  }
  function setRanges() {
    const c = compute(0); let m = 0;
    for (let n = 0; n < N; n++) m = Math.max(m, Math.abs(c.xw[n]), Math.abs(c.y[n]));
    S.yr = Math.max(1.5, Math.ceil(m * 1.08 / 0.5) * 0.5);
    let a = 0; for (let k = 0; k <= N / 2; k++) a = Math.max(a, c.aX[k]);
    S.amax = Math.max(1.25, Math.ceil(a * 1.06 / 0.25) * 0.25);
  }

  let lastRead = '';
  function setText(id, t) { const el = $(id); if (el.textContent !== t) el.textContent = t; }
  function readout() {
    const c = S.cur, b = DSP.band(S, FS);
    setText('rBand', S.ftype === 'lp' ? '0 – ' + S.fc + ' Hz' : S.ftype === 'hp' ? S.fc + ' – 256 Hz' : S.fl + ' – ' + S.fh + ' Hz');
    setText('rBandS', (S.ftype === 'lp' ? 'low-pass' : S.ftype === 'hp' ? 'high-pass' : 'band-pass') + (S.mode === 'ideal' ? ' · ideal mask' : ' · ' + S.taps + '-tap FIR, −6 dB at the edge'));
    setText('rKeep', c.eX > 0 ? (100 * c.eY / c.eX).toFixed(1) + ' %' : '–');
    let pk = 0; for (let n = 0; n < N; n++) pk = Math.max(pk, Math.abs(c.y[n]));
    let pkx = 0; for (let n = 0; n < N; n++) pkx = Math.max(pkx, Math.abs(c.xw[n]));
    setText('rPeak', pk.toFixed(2));
    setText('rPeakS', 'signal peak ' + pkx.toFixed(2) + (S.sig === 'square' && !S.noise && pk > pkx * 1.02 ? ' · Gibbs overshoot' : ''));
    void b;
  }

  function renderFrame() {
    S.cur = compute(Math.floor(S.shift));
    fig1.draw(); fig2.draw(); readout();
  }
  function renderAll() {
    fig3a.draw(); fig3b.draw(); renderFrame();
  }
  function onControl() {
    readControls(); syncUi(); buildFilter(); setRanges(); renderAll();
  }

  document.querySelectorAll('.toolbar input, .options input').forEach(el => {
    el.addEventListener(el.type === 'range' ? 'input' : 'change', onControl);
  });
  // spd only changes the animation, it never needs a rebuild
  $('spd').addEventListener('input', () => { S.speed = +$('spd').value; });

  /* "try it" buttons in the margin notes */
  document.addEventListener('click', e => {
    const b = e.target.closest && e.target.closest('.try'); if (!b) return;
    try {
      const set = b.dataset.set && JSON.parse(b.dataset.set), seg = b.dataset.seg && JSON.parse(b.dataset.seg), chk = b.dataset.check && JSON.parse(b.dataset.check);
      if (seg) Object.keys(seg).forEach(n => { const el = document.querySelector('input[name="' + n + '"][value="' + seg[n] + '"]'); if (el) el.checked = true; });
      if (chk) Object.keys(chk).forEach(id => { $(id).checked = chk[id]; });
      if (set) Object.keys(set).forEach(id => { $(id).value = set[id]; });
      onControl();
      $('fig1').scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
    } catch (err) { /* ignore */ }
  });

  /* ---------- play loop ---------- */
  const playBtn = $('play');
  function setPlaying(on) {
    S.playing = on; playBtn.textContent = on ? 'Pause' : 'Play'; playBtn.setAttribute('aria-pressed', String(on));
  }
  playBtn.addEventListener('click', () => setPlaying(!S.playing));
  addEventListener('keydown', e => {
    if (e.code === 'Space' && !/INPUT|BUTTON|SELECT|TEXTAREA/.test(document.activeElement.tagName)) { e.preventDefault(); setPlaying(!S.playing); }
  });
  let last = performance.now();
  function tick(now) {
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    if (S.playing && S.speed > 0 && !document.hidden) { S.shift += dt * S.speed * 0.15 * FS; renderFrame(); }
    requestAnimationFrame(tick);
  }

  const mq = matchMedia('(prefers-color-scheme: dark)');
  (mq.addEventListener ? mq.addEventListener.bind(mq, 'change') : mq.addListener.bind(mq))(() => { readColors(); renderAll(); });

  const yr = $('yr'); if (yr) yr.textContent = new Date().getFullYear();

  if (matchMedia('(prefers-reduced-motion: reduce)').matches) setPlaying(false);
  onControl();
  requestAnimationFrame(t => { last = t; requestAnimationFrame(tick); });

  window.__filter = { S, compute, buildFilter, onControl };   // handy in the console
})();
