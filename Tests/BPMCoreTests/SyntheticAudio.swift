import Foundation

/// Genera una pista "tipo house/techno" sintética: bombo en negras, hats en contratiempo,
/// clap en 2 y 4, bajo en contratiempo, pad, ruido de fondo y crujidos de vinilo.
struct SyntheticTrack {
    var sampleRate: Double = 44_100
    var seconds: Double = 20
    /// Tempo en función del tiempo (permite simular el pitch fader moviéndose).
    var bpmAt: (Double) -> Double = { _ in 128 }
    var noiseLevel: Float = 0.02
    var crackle = true
    var includeKick = true
    var seed: UInt64 = 42

    func render() -> [Float] {
        var rng = SplitMix(seed: seed)
        let n = Int(seconds * sampleRate)
        var out = [Float](repeating: 0, count: n)

        // Integramos la fase del beat para soportar tempo variable.
        var beatPos = 0.0
        var beatTimes: [Double] = []
        var lastBeat = -1
        for i in 0..<n {
            let t = Double(i) / sampleRate
            beatPos += bpmAt(t) / 60 / sampleRate
            let b = Int(beatPos * 2) // corcheas
            if b != lastBeat { beatTimes.append(t); lastBeat = b }
        }

        for (idx, start) in beatTimes.enumerated() {
            let s0 = Int(start * sampleRate)
            let onBeat = idx % 2 == 0
            let beatIndex = idx / 2
            if onBeat && includeKick {
                // Bombo: seno con barrido 120→50 Hz y caída exponencial.
                var phase = 0.0
                for j in 0..<Int(0.25 * sampleRate) where s0 + j < n {
                    let tt = Double(j) / sampleRate
                    let f = 50 + 70 * exp(-tt * 30)
                    phase += 2 * .pi * f / sampleRate
                    out[s0 + j] += Float(sin(phase) * exp(-tt * 12)) * 0.8
                }
                if beatIndex % 2 == 1 { // clap en 2 y 4
                    for j in 0..<Int(0.12 * sampleRate) where s0 + j < n {
                        let tt = Double(j) / sampleRate
                        out[s0 + j] += rng.noise() * Float(exp(-tt * 30)) * 0.25
                    }
                }
            } else if !onBeat {
                // Hat abierto (ruido agudo) + nota de bajo en el contratiempo.
                var prev: Float = 0
                for j in 0..<Int(0.08 * sampleRate) where s0 + j < n {
                    let tt = Double(j) / sampleRate
                    let w = rng.noise()
                    out[s0 + j] += (w - prev) * Float(exp(-tt * 40)) * 0.15
                    prev = w
                }
                let f = [55.0, 65.4, 73.4, 49.0][beatIndex % 4]
                for j in 0..<Int(0.18 * sampleRate) where s0 + j < n {
                    let tt = Double(j) / sampleRate
                    out[s0 + j] += Float(sin(2 * .pi * f * tt) * min(1, tt * 200) * exp(-tt * 8)) * 0.35
                }
            }
        }

        for i in 0..<n {
            let t = Double(i) / sampleRate
            // Pad continuo (acorde) — energía constante, no debería generar ataques.
            out[i] += Float(sin(2 * .pi * 220 * t) + sin(2 * .pi * 277.2 * t) + sin(2 * .pi * 329.6 * t)) * 0.03
            out[i] += rng.noise() * noiseLevel
            if crackle && rng.unit() < 0.0004 { out[i] += rng.noise() * 0.4 }
        }
        return out
    }
}

struct SplitMix {
    var state: UInt64
    init(seed: UInt64) { state = seed }
    mutating func next() -> UInt64 {
        state &+= 0x9E3779B97F4A7C15
        var z = state
        z = (z ^ (z >> 30)) &* 0xBF58476D1CE4E5B9
        z = (z ^ (z >> 27)) &* 0x94D049BB133111EB
        return z ^ (z >> 31)
    }
    mutating func unit() -> Double { Double(next() >> 11) / Double(1 << 53) }
    mutating func noise() -> Float { Float(unit() * 2 - 1) }
}
