import Foundation

/// Detector de BPM en streaming. No es thread-safe: úsalo siempre desde la misma cola.
public final class BPMDetector {

    public struct Configuration: Equatable {
        /// Rango de una octava (max = 2·min) para resolver la ambigüedad mitad/doble.
        public var minBPM: Double = 80
        public var maxBPM: Double = 160
        /// Segundos de audio analizados. Más = más preciso pero reacciona más lento.
        public var windowSeconds: Double = 10
        /// Cada cuántos segundos se recalcula.
        public var updateInterval: Double = 0.5
        /// Audio mínimo antes de dar la primera lectura.
        public var minimumSeconds: Double = 4
        /// Por debajo de esta confianza la lectura no se usa para el valor mostrado.
        public var minimumConfidence: Double = 0.35

        public init(minBPM: Double = 80, maxBPM: Double = 160, windowSeconds: Double = 10,
                    updateInterval: Double = 0.5, minimumSeconds: Double = 4,
                    minimumConfidence: Double = 0.35) {
            self.minBPM = minBPM; self.maxBPM = maxBPM; self.windowSeconds = windowSeconds
            self.updateInterval = updateInterval; self.minimumSeconds = minimumSeconds
            self.minimumConfidence = minimumConfidence
        }
    }

    public struct Reading: Equatable {
        /// Valor suavizado para mostrar (nil hasta tener lecturas confiables).
        public var bpm: Double?
        /// Estimación cruda de esta ventana.
        public var rawBPM: Double
        public var confidence: Double
        /// true cuando las últimas lecturas coinciden (dispersión < 0.3 BPM).
        public var isStable: Bool
        /// Segundos transcurridos desde el último beat estimado, al final del audio recibido.
        public var secondsSinceLastBeat: Double?
        public var beatPeriod: Double?
    }

    public let sampleRate: Double
    public var configuration: Configuration {
        didSet {
            if oldValue.minBPM != configuration.minBPM || oldValue.maxBPM != configuration.maxBPM {
                resetTracking()
            }
            capacity = max(1, Int(configuration.windowSeconds * onset.frameRate))
        }
    }

    private let onset: OnsetDetector
    private var combined: [Float] = []
    private var low: [Float] = []
    private var capacity: Int
    private var framesSinceUpdate = 0

    private var recent: [Double] = []
    private var pending: [Double] = []

    public init(sampleRate: Double, configuration: Configuration = Configuration()) {
        self.sampleRate = sampleRate
        self.configuration = configuration
        self.onset = OnsetDetector(sampleRate: sampleRate)
        self.capacity = max(1, Int(configuration.windowSeconds * onset.frameRate))
        combined.reserveCapacity(capacity * 2)
        low.reserveCapacity(capacity * 2)
    }

    public var frameRate: Double { onset.frameRate }

    public func reset() {
        onset.reset()
        combined.removeAll(keepingCapacity: true)
        low.removeAll(keepingCapacity: true)
        framesSinceUpdate = 0
        resetTracking()
    }

    private func resetTracking() {
        recent.removeAll()
        pending.removeAll()
    }

    public func process(_ samples: [Float]) -> Reading? {
        samples.withUnsafeBufferPointer { process($0) }
    }

    /// Alimenta audio mono. Devuelve una lectura cada `updateInterval` segundos (o nil).
    public func process(_ samples: UnsafeBufferPointer<Float>) -> Reading? {
        let updateFrames = max(1, Int(configuration.updateInterval * onset.frameRate))
        var reading: Reading?
        onset.process(samples) { frame in
            combined.append(frame.combined)
            // Fase: graves (bombo) + algo de banda completa, para que también funcione con clics sin graves.
            low.append(frame.low + 0.25 * frame.combined)
            framesSinceUpdate += 1
            // Recortamos en bloque para no hacer removeFirst en cada cuadro.
            if combined.count > capacity * 2 {
                combined.removeFirst(combined.count - capacity)
                low.removeFirst(low.count - capacity)
            }
            if framesSinceUpdate >= updateFrames {
                framesSinceUpdate = 0
                if let r = analyze() { reading = r }
            }
        }
        return reading
    }

    private func analyze() -> Reading? {
        let minFrames = Int(configuration.minimumSeconds * onset.frameRate)
        guard combined.count >= minFrames else { return nil }
        let window = Array(combined.suffix(capacity))
        guard let est = TempoEstimator.estimate(onsets: window, frameRate: onset.frameRate,
                                                minBPM: configuration.minBPM,
                                                maxBPM: configuration.maxBPM) else { return nil }

        if est.confidence >= configuration.minimumConfidence { track(est.bpm) }

        let smoothed = recent.isEmpty ? nil : median(recent)
        let stable = recent.count >= 3 && (recent.max()! - recent.min()!) < 0.3
        let period = smoothed.map { 60 * onset.frameRate / $0 } ?? est.periodFrames
        let lowWindow = Array(low.suffix(capacity))
        let since = TempoEstimator.framesSinceLastBeat(onsets: lowWindow, period: period)
            .map { $0 / onset.frameRate }

        return Reading(bpm: smoothed, rawBPM: est.bpm, confidence: est.confidence,
                       isStable: stable, secondsSinceLastBeat: since,
                       beatPeriod: period / onset.frameRate)
    }

    /// Mediana móvil con detección de cambio de tema: si llegan 2 lecturas seguidas que
    /// coinciden entre sí pero no con la mediana actual, se salta al nuevo valor.
    private func track(_ bpm: Double) {
        guard let current = recent.isEmpty ? nil : median(recent) else {
            recent = [bpm]; return
        }
        if abs(bpm - current) <= 1.5 {
            pending.removeAll()
            recent.append(bpm)
            if recent.count > 5 { recent.removeFirst() }
        } else {
            pending.append(bpm)
            if pending.count >= 2 {
                let last2 = pending.suffix(2)
                if abs(last2.first! - last2.last!) <= 1.0 {
                    recent = Array(last2)
                    pending.removeAll()
                } else {
                    pending.removeFirst(pending.count - 1)
                }
            }
        }
    }

    private func median(_ v: [Double]) -> Double {
        let s = v.sorted()
        let m = s.count / 2
        return s.count % 2 == 0 ? (s[m - 1] + s[m]) / 2 : s[m]
    }
}
