import sys, wave, numpy as np
w = wave.open(sys.argv[1]); sr = w.getframerate(); n = w.getnframes()
x = np.frombuffer(w.readframes(n), dtype=np.int16).astype(np.float64) / 32768
print(f"sr={sr} dur={n/sr:.1f}s canales={w.getnchannels()} pico={20*np.log10(np.abs(x).max()+1e-12):.1f} dBFS rms={10*np.log10(np.mean(x**2)+1e-20):.1f} dBFS")
print("valores distintos de muestra:", len(np.unique((x*32768).astype(int))))
for s in range(0, int(n/sr), 2):
    seg = x[s*sr:(s+2)*sr]
    spec = np.abs(np.fft.rfft(seg*np.hanning(len(seg))))**2; f = np.fft.rfftfreq(len(seg), 1/sr)
    low = spec[(f>30)&(f<150)].sum(); mid = spec[(f>150)&(f<2000)].sum(); hi = spec[(f>2000)].sum(); tot = low+mid+hi
    print(f"{s:2d}-{s+2:2d}s rms {10*np.log10(np.mean(seg**2)+1e-20):6.1f} dB  pico {20*np.log10(np.abs(seg).max()+1e-12):6.1f}  graves {100*low/tot:4.0f}% medios {100*mid/tot:4.0f}% agudos {100*hi/tot:4.0f}%")
