import Foundation

public struct TempoEstimate: Equatable {
    public var bpm: Double
    /// 0…1. Qué tan marcado es el pico de periodicidad frente al resto del rango.
    public var confidence: Double
    /// Período del beat en cuadros de onset (fraccional).
    public var periodFrames: Double
}

/// Estimación de tempo por autocorrelación de la envolvente de ataques.
///
/// 1. Autocorrelación normalizada de la envolvente (lags hasta n/2).
/// 2. Búsqueda gruesa: para cada BPM candidato se suma la autocorrelación en sus múltiplos
///    (1, 2, 3, 4 beats) — un "peine" que favorece la periodicidad real del beat.
/// 3. Refinamiento: se ubica con precisión subcuadro (interpolación parabólica) el pico en
///    cada múltiplo k·L y se ajusta L por mínimos cuadrados. Usar muchos beats (k grande)
///    es lo que da precisión de centésimas de BPM con cuadros de 5 ms.
public enum TempoEstimator {

    public static func estimate(onsets: [Float], frameRate: Double,
                                minBPM: Double, maxBPM: Double) -> TempoEstimate? {
        let n = onsets.count
        let maxLag = 60 * frameRate / minBPM
        let lagLimit = n / 2
        guard minBPM > 0, maxBPM > minBPM, Double(lagLimit) > maxLag * 2 + 2 else { return nil }

        // Suavizado leve (ventana triangular de 5 cuadros) para picos de ACF redondeados.
        let smoothed = smooth(onsets)
        let mean = smoothed.reduce(0, +) / Float(n)
        let x = smoothed.map { $0 - mean }

        // Autocorrelación normalizada por solapamiento y por acf[0].
        var acf = [Double](repeating: 0, count: lagLimit + 1)
        x.withUnsafeBufferPointer { p in
            for lag in 0...lagLimit {
                var s: Float = 0
                let m = n - lag
                for i in 0..<m { s += p[i] * p[i + lag] }
                acf[lag] = Double(s) / Double(m)
            }
        }
        guard acf[0] > 1e-12 else { return nil }
        let a0 = acf[0]
        for i in acf.indices { acf[i] /= a0 }

        func acfAt(_ lag: Double) -> Double {
            let i = Int(lag)
            guard i >= 0, i + 1 <= lagLimit else { return 0 }
            let f = lag - Double(i)
            return acf[i] * (1 - f) + acf[i + 1] * f
        }

        func combScore(_ lag: Double) -> Double {
            var s = 0.0, w = 0.0
            var k = 1.0
            while k <= 4, k * lag < Double(lagLimit - 1) {
                // Peso decreciente: el primer beat manda, los múltiplos confirman.
                let wk = 1.0 / k.squareRoot()
                s += wk * acfAt(k * lag); w += wk
                k += 1
            }
            return w > 0 ? s / w : 0
        }

        // Búsqueda gruesa en pasos de 0.25 BPM.
        var scores: [(bpm: Double, score: Double)] = []
        var bpm = minBPM
        while bpm <= maxBPM {
            scores.append((bpm, combScore(60 * frameRate / bpm)))
            bpm += 0.25
        }
        guard let best = scores.max(by: { $0.score < $1.score }) else { return nil }

        // Confianza: altura del pico sobre la mediana del rango.
        let sortedScores = scores.map(\.score).sorted()
        let median = sortedScores[sortedScores.count / 2]
        let confidence = max(0, min(1, (best.score - median) / max(1e-6, 1 - median) * 2))

        // Refinamiento subcuadro con múltiplos del período.
        var lag = 60 * frameRate / best.bpm
        for _ in 0..<2 {
            var num = 0.0, den = 0.0
            var k = 1
            while Double(k) * lag + 3 < Double(lagLimit) {
                let center = Int((Double(k) * lag).rounded())
                let radius = max(2, Int(lag * 0.04))
                var peak = center, peakVal = -Double.infinity
                for j in max(1, center - radius)...min(lagLimit - 1, center + radius) where acf[j] > peakVal {
                    peak = j; peakVal = acf[j]
                }
                if peak > 0, peak < lagLimit, peakVal > 0 {
                    let y0 = acf[peak - 1], y1 = acf[peak], y2 = acf[peak + 1]
                    let d = y0 - 2 * y1 + y2
                    let offset = d < 0 ? max(-0.5, min(0.5, 0.5 * (y0 - y2) / d)) : 0
                    let p = Double(peak) + offset
                    let kk = Double(k)
                    let w = peakVal
                    num += w * kk * p
                    den += w * kk * kk
                }
                k += 1
            }
            if den > 0 {
                let refined = num / den
                // Sólo aceptamos el refinamiento si no se fue del pico grueso.
                if abs(refined - lag) < lag * 0.02 { lag = refined }
            }
        }

        var result = 60 * frameRate / lag
        result = max(minBPM, min(maxBPM, result))
        return TempoEstimate(bpm: result, confidence: confidence, periodFrames: lag)
    }

    static func smooth(_ v: [Float]) -> [Float] {
        let k: [Float] = [1, 2, 3, 2, 1]
        let norm: Float = 9
        let n = v.count
        var out = [Float](repeating: 0, count: n)
        for i in 0..<n {
            var s: Float = 0
            for (j, w) in k.enumerated() {
                let idx = i + j - 2
                if idx >= 0, idx < n { s += w * v[idx] }
            }
            out[i] = s / norm
        }
        return out
    }

    /// Fase del beat: cuántos cuadros pasaron desde el último beat, buscando el desfase que
    /// mejor alinea un tren de pulsos de período `period` con la envolvente (idealmente graves).
    public static func framesSinceLastBeat(onsets: [Float], period: Double) -> Double? {
        let n = onsets.count
        guard period >= 2, Double(n) > period * 2 else { return nil }
        let smoothed = smooth(onsets)
        let steps = Int(period.rounded(.down))
        var bestOffset = 0, bestScore = -Float.infinity
        for offset in 0..<steps {
            var s: Float = 0
            var pos = Double(n - 1 - offset)
            var weight: Float = 1
            while pos >= 0 {
                s += weight * smoothed[Int(pos.rounded())]
                weight *= 0.97   // los beats recientes pesan más
                pos -= period
            }
            if s > bestScore { bestScore = s; bestOffset = offset }
        }
        return Double(bestOffset)
    }
}
