// Corre en el hilo de audio: junta bloques de 128 muestras (mono) y los manda al hilo principal.
class Capture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.size = 2048;
    this.buf = new Float32Array(this.size);
    this.pos = 0;
  }
  process(inputs) {
    const input = inputs[0];
    if (input && input.length) {
      const chs = input.length, n = input[0].length;
      for (let i = 0; i < n; i++) {
        let s = 0;
        for (let c = 0; c < chs; c++) s += input[c][i];
        this.buf[this.pos++] = s / chs;
        if (this.pos === this.size) {
          // currentTime = inicio de este bloque; el fin de la muestra i es +(i+1)/sampleRate.
          this.port.postMessage({ samples: this.buf, endTime: currentTime + (i + 1) / sampleRate }, [this.buf.buffer]);
          this.buf = new Float32Array(this.size);
          this.pos = 0;
        }
      }
    }
    return true;
  }
}
registerProcessor('capture', Capture);
