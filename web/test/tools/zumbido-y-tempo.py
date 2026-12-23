import sys, wave, numpy as np
w = wave.open(sys.argv[1]); sr = w.getframerate(); n = w.getnframes()
x = np.frombuffer(w.readframes(n), dtype=np.int16).astype(np.float64) / 32768
def peaks(seg, label):
    spec = np.abs(np.fft.rfft(seg*np.hanning(len(seg)))); f = np.fft.rfftfreq(len(seg), 1/sr)
    m = (f>20)&(f<400); idx = np.argsort(spec[m])[-5:][::-1]
    print(label, "frecuencias más fuertes:", ", ".join(f"{f[m][i]:.0f} Hz" for i in idx))
peaks(x[0:4*sr], "0-4 s  ")
peaks(x[16*sr:30*sr], "16-30 s")
# Envolvente de graves y su periodicidad (¿hay bombo?)
def tempo(seg, label):
    hop = 441; e = np.array([np.mean(seg[i:i+hop]**2) for i in range(0, len(seg)-hop, hop)])
    o = np.maximum(0, np.diff(np.log(e+1e-14))); o -= o.mean()
    ac = np.correlate(o, o, 'full')[len(o)-1:]; ac /= ac[0]
    lags = np.arange(len(ac)); fr = sr/hop; bpm = 60*fr/np.maximum(lags,1)
    m = (bpm>80)&(bpm<160); i = np.argmax(ac[m])
    print(f"{label} periodicidad más fuerte: {bpm[m][i]:.1f} BPM (fuerza {ac[m][i]:.2f}; con música clara suele ser > 0.3)")
tempo(x[0:13*sr], "Disco A (0-13 s) ")
tempo(x[16*sr:30*sr], "Disco B (16-30 s)")
