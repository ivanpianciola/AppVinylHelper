import sys, wave, numpy as np
w = wave.open(sys.argv[1]); sr = w.getframerate(); n = w.getnframes()
x = np.frombuffer(w.readframes(n), dtype=np.int16).astype(np.float64) / 32768
X = np.fft.rfft(x); f = np.fft.rfftfreq(n, 1/sr)
def band(lo, hi):
    Y = X.copy(); Y[(f<lo)|(f>hi)] = 0; return np.fft.irfft(Y, n)
for lo, hi, name in [(40,60,'zumbido 50 Hz'),(150,2000,'medios 150-2000 Hz'),(2000,10000,'agudos 2-10 kHz')]:
    b = band(lo, hi); print(f"{name:22s} {10*np.log10(np.mean(b**2)+1e-20):6.1f} dBFS")
def tempo(seg, label):
    hop = 441; e = np.array([np.mean(seg[i:i+hop]**2) for i in range(0, len(seg)-hop, hop)])
    o = np.maximum(0, np.diff(np.log(e+1e-16))); o -= o.mean()
    ac = np.correlate(o, o, 'full')[len(o)-1:]; ac /= ac[0]
    fr = sr/hop; lags = np.arange(len(ac)); bpm = 60*fr/np.maximum(lags,1); m = (bpm>80)&(bpm<160)
    top = np.argsort(ac[m])[-3:][::-1]
    print(f"{label}: " + ", ".join(f"{bpm[m][i]:.1f} BPM ({ac[m][i]:.2f})" for i in top))
hi = band(2000, 10000)
tempo(hi[0:13*sr], "agudos, disco A (0-13 s)  ")
tempo(hi[16*sr:30*sr], "agudos, disco B (16-30 s) ")
