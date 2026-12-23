// Corre en el hilo de audio: junta bloques de 128 muestras y los manda al hilo principal.
// Siempre manda la mezcla mono; si la entrada es estéreo, también cada canal por separado
// (con MONO SPLIT del mixer, cada canal trae un disco distinto).
class Capture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.size = 2048;
    this.alloc();
  }
  alloc() {
    this.buf = new Float32Array(this.size);
    this.left = new Float32Array(this.size);
    this.right = new Float32Array(this.size);
    this.pos = 0;
  }
  process(inputs) {
    const input = inputs[0];
    if (input && input.length) {
      const chs = input.length, n = input[0].length, stereo = chs >= 2;
      for (let i = 0; i < n; i++) {
        let s = 0;
        for (let c = 0; c < chs; c++) s += input[c][i];
        this.buf[this.pos] = s / chs;
        if (stereo) { this.left[this.pos] = input[0][i]; this.right[this.pos] = input[1][i]; }
        if (++this.pos === this.size) {
          // currentTime = inicio de este bloque; el fin de la muestra i es +(i+1)/sampleRate.
          const msg = { samples: this.buf, endTime: currentTime + (i + 1) / sampleRate, channels: chs };
          const transfer = [this.buf.buffer];
          if (stereo) { msg.left = this.left; msg.right = this.right; transfer.push(this.left.buffer, this.right.buffer); }
          this.port.postMessage(msg, transfer);
          this.alloc();
        }
      }
    }
    return true;
  }
}
registerProcessor('capture', Capture);
