import Foundation

/// Convierte audio en una "envolvente de ataques" (onset strength) a ~200 cuadros/seg.
///
/// Se mide la energía en tres bandas (graves = bombo, banda completa, agudos = hats/snare),
/// se comprime en escala logarítmica (independiente del volumen) y se toma la derivada
/// rectificada: sólo cuentan los aumentos bruscos de energía.
public final class OnsetDetector {
    public struct Frame {
        /// Fuerza de ataque combinada (para estimar el tempo).
        public var combined: Float
        /// Fuerza de ataque sólo en graves (para la fase: el bombo marca el beat).
        public var low: Float
    }

    public let sampleRate: Double
    public let hopSize: Int
    public var frameRate: Double { sampleRate / Double(hopSize) }

    private var lowA: Biquad, lowB: Biquad
    private var high: Biquad
    private var accLow: Float = 0, accFull: Float = 0, accHigh: Float = 0
    private var count = 0
    private var prevLow: Float = 0, prevFull: Float = 0, prevHigh: Float = 0
    private var primed = false

    /// Piso de energía (~ -70 dBFS) para que el silencio no genere ruido en el log.
    private let floor: Float = 1e-7

    public init(sampleRate: Double, targetFrameRate: Double = 200) {
        self.sampleRate = sampleRate
        self.hopSize = max(1, Int((sampleRate / targetFrameRate).rounded()))
        lowA = .lowPass(cutoff: 150, sampleRate: sampleRate)
        lowB = .lowPass(cutoff: 150, sampleRate: sampleRate)
        high = .highPass(cutoff: 3000, sampleRate: sampleRate)
    }

    public func reset() {
        lowA.reset(); lowB.reset(); high.reset()
        accLow = 0; accFull = 0; accHigh = 0; count = 0
        prevLow = 0; prevFull = 0; prevHigh = 0; primed = false
    }

    /// Procesa muestras mono y llama a `emit` por cada cuadro de onset completado.
    public func process(_ samples: UnsafeBufferPointer<Float>, emit: (Frame) -> Void) {
        for x in samples {
            let l = lowB.process(lowA.process(x))
            let h = high.process(x)
            accLow += l * l
            accFull += x * x
            accHigh += h * h
            count += 1
            if count == hopSize {
                let n = Float(hopSize)
                let eLow = log(accLow / n + floor)
                let eFull = log(accFull / n + floor)
                let eHigh = log(accHigh / n + floor)
                if primed {
                    let fLow = max(0, eLow - prevLow)
                    let fFull = max(0, eFull - prevFull)
                    let fHigh = max(0, eHigh - prevHigh)
                    emit(Frame(combined: fLow + 0.6 * fFull + 0.4 * fHigh, low: fLow))
                }
                prevLow = eLow; prevFull = eFull; prevHigh = eHigh
                primed = true
                accLow = 0; accFull = 0; accHigh = 0; count = 0
            }
        }
    }
}
