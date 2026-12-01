// Microphone capture for Nunchi listen mode: Float32 → low-pass → decimate by the factor capture.ts
// passes → Int16, ~60 ms frames. Served same-origin so the production CSP (script-src 'self') allows it.

/** Unity-gain windowed-sinc low-pass for the given integer decimation factor. */
function lowPass(factor) {
  if (factor === 1) return Float32Array.of(1);
  const taps = 24 * factor + 1;
  const fc = 0.4375 / factor;
  const h = new Float32Array(taps);
  for (let k = 0; k < taps; k++) {
    const window = 0.54 - 0.46 * Math.cos((2 * Math.PI * k) / (taps - 1));
    h[k] = 2 * fc * sinc(2 * fc * (k - (taps - 1) / 2)) * window;
  }
  const sum = h.reduce((total, tap) => total + tap, 0);
  return h.map((tap) => tap / sum);
}

function sinc(x) {
  return x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x);
}

class NunchiCapture extends AudioWorkletProcessor {
  constructor(options) {
    super();
    this.factor = options?.processorOptions?.factor ?? 1;
    this.taps = lowPass(this.factor);
    this.width = this.taps.length;
    this.history = new Float32Array(this.width * 2);
    this.pos = 0;
    this.count = 0;
    this.size = Math.round((sampleRate / this.factor) * 0.06);
    this.frame = new Int16Array(this.size);
    this.filled = 0;
  }

  process(inputs) {
    const channel = inputs[0] && inputs[0][0];
    if (!channel) return true;
    for (let i = 0; i < channel.length; i++) this.push(channel[i]);
    return true;
  }

  push(sample) {
    this.history[this.pos] = sample;
    this.history[this.pos + this.width] = sample;
    this.pos = (this.pos + 1) % this.width;
    if (this.count++ % this.factor !== 0) return;
    const s = Math.max(-1, Math.min(1, this.filter()));
    this.frame[this.filled++] = s < 0 ? s * 0x8000 : s * 0x7fff;
    if (this.filled === this.size) this.post();
  }

  filter() {
    let acc = 0;
    for (let k = 0; k < this.width; k++) acc += this.taps[k] * this.history[this.pos + k];
    return acc;
  }

  post() {
    this.port.postMessage(this.frame.buffer, [this.frame.buffer]);
    this.frame = new Int16Array(this.size);
    this.filled = 0;
  }
}

registerProcessor('nunchi-capture', NunchiCapture);
