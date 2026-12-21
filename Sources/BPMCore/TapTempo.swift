import Foundation

/// Tap tempo: BPM por regresión lineal sobre los últimos toques.
public struct TapTempo {
    public private(set) var taps: [TimeInterval] = []
    public var maxTaps = 12
    /// Si pasa más que esto entre toques, se empieza de nuevo.
    public var resetAfter: TimeInterval = 2.0

    public init() {}

    public mutating func tap(at time: TimeInterval) -> Double? {
        if let last = taps.last, time - last > resetAfter || time <= last { taps.removeAll() }
        taps.append(time)
        if taps.count > maxTaps { taps.removeFirst(taps.count - maxTaps) }
        return bpm
    }

    public mutating func reset() { taps.removeAll() }

    public var bpm: Double? {
        guard taps.count >= 3 else { return nil }
        // Pendiente de tiempo vs. índice = intervalo medio robusto a un toque desfasado.
        let n = Double(taps.count)
        let meanI = (n - 1) / 2
        let meanT = taps.reduce(0, +) / n
        var num = 0.0, den = 0.0
        for (i, t) in taps.enumerated() {
            let di = Double(i) - meanI
            num += di * (t - meanT); den += di * di
        }
        guard den > 0, num > 0 else { return nil }
        return 60 / (num / den)
    }
}
