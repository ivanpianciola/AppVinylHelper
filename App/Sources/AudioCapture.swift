import AVFoundation
import QuartzCore
import BPMCore

/// Captura del micrófono (o interfaz USB) con AVAudioEngine y análisis en una cola propia.
///
/// Notas importantes:
/// - Modo `.measurement`: desactiva el control automático de ganancia y el filtrado de voz
///   de iOS, que si no recortan los graves (justo donde está el bombo).
/// - El tap copia las muestras y las pasa a una cola serial; el detector sólo se toca ahí.
final class AudioCapture: @unchecked Sendable {

    struct Update {
        var reading: BPMDetector.Reading
        /// Momento (reloj CACurrentMediaTime) del final del audio analizado.
        var audioEndTime: CFTimeInterval
    }

    var onUpdate: ((Update) -> Void)?
    var onLevel: ((Float) -> Void)?

    private let engine = AVAudioEngine()
    private let queue = DispatchQueue(label: "vinylbpm.analysis", qos: .userInteractive)
    private var detector: BPMDetector?          // sólo se accede desde `queue`
    private var configuration = BPMDetector.Configuration()
    private var observers: [NSObjectProtocol] = []
    private(set) var isRunning = false

    enum CaptureError: LocalizedError {
        case noInput
        var errorDescription: String? { "No hay entrada de audio disponible." }
    }

    init() {
        let center = NotificationCenter.default
        // Llamada entrante, Siri, etc.: al terminar la interrupción, retomamos.
        observers.append(center.addObserver(forName: AVAudioSession.interruptionNotification,
                                            object: nil, queue: .main) { [weak self] note in
            guard let self, self.isRunning,
                  let raw = note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt,
                  AVAudioSession.InterruptionType(rawValue: raw) == .ended else { return }
            try? self.restart()
        })
        // Conectar/desconectar una interfaz cambia el formato de entrada: reiniciamos.
        observers.append(center.addObserver(forName: .AVAudioEngineConfigurationChange,
                                            object: engine, queue: .main) { [weak self] _ in
            guard let self, self.isRunning else { return }
            try? self.restart()
        })
    }

    deinit {
        for o in observers { NotificationCenter.default.removeObserver(o) }
    }

    func start(configuration: BPMDetector.Configuration) throws {
        self.configuration = configuration
        let session = AVAudioSession.sharedInstance()
        try session.setCategory(.record, mode: .measurement, options: [])
        try? session.setPreferredIOBufferDuration(0.01)
        try session.setActive(true)

        let input = engine.inputNode
        let format = input.outputFormat(forBus: 0)
        guard format.sampleRate > 0, format.channelCount > 0 else { throw CaptureError.noInput }

        let detector = BPMDetector(sampleRate: format.sampleRate, configuration: configuration)
        queue.sync { self.detector = detector }

        let sampleRate = format.sampleRate
        let inputLatency = session.inputLatency

        input.removeTap(onBus: 0)
        input.installTap(onBus: 0, bufferSize: 2048, format: format) { [weak self] buffer, time in
            guard let self, let channels = buffer.floatChannelData else { return }
            let frames = Int(buffer.frameLength)
            let channelCount = Int(buffer.format.channelCount)
            guard frames > 0 else { return }

            // Mezcla a mono (copiamos: el buffer se reutiliza después del callback).
            var mono = [Float](repeating: 0, count: frames)
            for c in 0..<channelCount {
                let ch = channels[c]
                for i in 0..<frames { mono[i] += ch[i] }
            }
            if channelCount > 1 {
                let k = 1 / Float(channelCount)
                for i in 0..<frames { mono[i] *= k }
            }

            let start = time.isHostTimeValid
                ? AVAudioTime.seconds(forHostTime: time.hostTime)
                : CACurrentMediaTime() - Double(frames) / sampleRate
            let end = start + Double(frames) / sampleRate - inputLatency

            self.queue.async {
                guard let detector = self.detector else { return }
                var sum: Float = 0
                for x in mono { sum += x * x }
                let rms = (sum / Float(frames)).squareRoot()
                let reading = detector.process(mono)
                DispatchQueue.main.async {
                    self.onLevel?(rms)
                    if let reading { self.onUpdate?(Update(reading: reading, audioEndTime: end)) }
                }
            }
        }

        engine.prepare()
        try engine.start()
        isRunning = true
    }

    func stop() {
        engine.inputNode.removeTap(onBus: 0)
        engine.stop()
        isRunning = false
        queue.async { self.detector = nil }
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }

    /// Cambia rango/ventana sin cortar el audio.
    func update(configuration: BPMDetector.Configuration) {
        self.configuration = configuration
        queue.async { self.detector?.configuration = configuration }
    }

    /// Descarta el historial (p.ej. al poner otro disco).
    func resetAnalysis() {
        queue.async { self.detector?.reset() }
    }

    private func restart() throws {
        engine.inputNode.removeTap(onBus: 0)
        engine.stop()
        try start(configuration: configuration)
    }
}
