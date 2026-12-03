# Digital Filter Designer

Interactive figures for the Discrete Fourier Transform and digital filtering. Pick a signal, draw a filter on its spectrum, and watch the output change. Then compare the ideal frequency mask with a real windowed-sinc FIR filter.

Part of a small set of textbook-style pages, alongside the [Fourier series visualizer](https://sef1002.github.io/fs/).

## What it shows

- **Figure 1, time domain.** The signal x[n] and the filtered signal y[n] (512 samples, one second). Sine, square, sawtooth, two tones, optional noise.
- **Figure 2, frequency domain.** The spectrum, one stem per DFT bin, with the filter H drawn over it. Drag the amber handles to move the cutoffs. Removed bins turn red. Linear or decibel axis.
- **Figure 3, the filter itself.** Its impulse response and frequency response. The ideal mask rings like a sinc; switch to *Windowed-sinc FIR* and change the number of taps to see the trade-off between sharpness and length.
- **Windows.** Rectangular or Hann, to show spectral leakage (try a 5.5 Hz sine in decibels).
- **Notes.** Seven short sections with margin notes and one-click examples. They follow `Signal Filter.pdf`.

## How it works

| File | Purpose |
|---|---|
| `index.html` | Page, controls and the written notes (MathJax from a CDN) |
| `style.css` | Textbook layout, light and dark |
| `dsp.js` | Pure signal-processing code: radix-2 FFT, signals, windows, ideal mask, FIR design |
| `script.js` | Controls and the three figures (HiDPI canvas) |
| `test/dsp.test.js` | Checks for the maths |

- Spectrum from an FFT, O(N log N), instead of the O(N²) DFT sum.
- The mask is mirrored (H[N−k] = H[k]) so the output of a real signal stays real and at full amplitude.
- Noise is a fixed seeded sequence, so it does not change between redraws.
- Amplitudes are 2|X[k]|/N, divided by the window's coherent gain, so a unit sine reads 1.

## Run and test

Open `index.html` in a browser, or serve the folder:

```
python3 -m http.server
node test/dsp.test.js
```

The tests check the FFT against the DFT sum, Parseval's theorem, the amplitude convention, the mirrored mask, the Gibbs overshoot, and the FIR filter's gain, symmetry, transition width (about 2·fs/M) and stopband.

## Author

Yousef Fayad
