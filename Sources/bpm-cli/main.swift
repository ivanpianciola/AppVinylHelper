import Foundation
import BPMCore

// Uso: bpm-cli archivo.wav [minBPM]
// Para convertir un mp3/aiff en Mac:  afconvert -f WAVE -d LEI16 tema.mp3 tema.wav
let args = CommandLine.arguments
guard args.count >= 2 else {
    print("Uso: bpm-cli archivo.wav [minBPM (default 80; el rango es min…2·min)]")
    exit(1)
}
let minBPM = args.count >= 3 ? Double(args[2]) ?? 80 : 80

do {
    let audio = try WAVReader.read(url: URL(fileURLWithPath: args[1]))
    let detector = BPMDetector(sampleRate: audio.sampleRate,
                               configuration: .init(minBPM: minBPM, maxBPM: minBPM * 2))
    let chunk = 4096
    var finals: [Double] = []
    var i = 0
    while i < audio.samples.count {
        let end = min(i + chunk, audio.samples.count)
        if let r = audio.samples[i..<end].withUnsafeBufferPointer({ detector.process($0) }) {
            let t = Double(end) / audio.sampleRate
            let shown = r.bpm.map { String(format: "%.2f", $0) } ?? "—"
            print(String(format: "%6.1fs  bpm=%@  raw=%.2f  conf=%.2f%@", t, shown, r.rawBPM, r.confidence,
                         r.isStable ? "  estable" : ""))
            if let b = r.bpm, r.isStable { finals.append(b) }
        }
        i = end
    }
    if !finals.isEmpty {
        let s = finals.sorted()
        print(String(format: "\nBPM (mediana de lecturas estables): %.2f", s[s.count / 2]))
    } else {
        print("\nNo hubo lecturas estables.")
    }
} catch {
    print("Error: \(error)")
    exit(1)
}
