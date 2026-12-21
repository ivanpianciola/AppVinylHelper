import AVFoundation
import Observation
import QuartzCore
import SwiftUI
import UIKit
import BPMCore

@MainActor
@Observable
final class BPMViewModel {

    enum Range: String, CaseIterable, Identifiable {
        case r60 = "60–120", r70 = "70–140", r80 = "80–160", r90 = "90–180"
        var id: String { rawValue }
        var bounds: (min: Double, max: Double) {
            switch self {
            case .r60: (60, 120)
            case .r70: (70, 140)
            case .r80: (80, 160)
            case .r90: (90, 180)
            }
        }
    }

    enum Response: String, CaseIterable, Identifiable {
        case fast = "Rápido", precise = "Preciso"
        var id: String { rawValue }
        var windowSeconds: Double { self == .fast ? 6 : 10 }
    }

    struct HistoryPoint: Identifiable {
        let id = UUID()
        let time: Date
        let bpm: Double
    }

    // Estado mostrado
    private(set) var isListening = false
    private(set) var bpm: Double?
    private(set) var rawBPM: Double?
    private(set) var confidence: Double = 0
    private(set) var isStable = false
    private(set) var level: Float = 0
    private(set) var history: [HistoryPoint] = []
    private(set) var tapBPM: Double?
    private(set) var errorMessage: String?
    /// Predicción de beats: CACurrentMediaTime del último beat y período en segundos.
    private(set) var lastBeatTime: CFTimeInterval?
    private(set) var beatPeriod: Double?

    var isHeld = false

    var range: Range = .r80 { didSet { pushConfiguration() } }
    var response: Response = .precise { didSet { pushConfiguration() } }

    private let capture = AudioCapture()
    private var tap = TapTempo()

    init() {
        capture.onLevel = { [weak self] rms in
            MainActor.assumeIsolated { self?.level = rms }
        }
        capture.onUpdate = { [weak self] update in
            MainActor.assumeIsolated { self?.apply(update) }
        }
    }

    private var configuration: BPMDetector.Configuration {
        BPMDetector.Configuration(minBPM: range.bounds.min, maxBPM: range.bounds.max,
                                  windowSeconds: response.windowSeconds)
    }

    private func pushConfiguration() {
        capture.update(configuration: configuration)
        bpm = nil; isStable = false; history.removeAll()
    }

    func toggleListening() async {
        if isListening { stop() } else { await start() }
    }

    private func start() async {
        errorMessage = nil
        guard await AVAudioApplication.requestRecordPermission() else {
            errorMessage = "Sin permiso de micrófono. Actívalo en Ajustes › Privacidad › Micrófono."
            return
        }
        do {
            try capture.start(configuration: configuration)
            isListening = true
            UIApplication.shared.isIdleTimerDisabled = true
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    private func stop() {
        capture.stop()
        isListening = false
        level = 0
        lastBeatTime = nil
        UIApplication.shared.isIdleTimerDisabled = false
    }

    /// Para cuando cambias de disco y no quieres esperar a que la ventana se renueve.
    func resetAnalysis() {
        capture.resetAnalysis()
        bpm = nil; rawBPM = nil; confidence = 0; isStable = false
        lastBeatTime = nil; history.removeAll()
    }

    func registerTap() {
        tapBPM = tap.tap(at: CACurrentMediaTime())
    }

    private func apply(_ update: AudioCapture.Update) {
        let r = update.reading
        rawBPM = r.rawBPM
        confidence = r.confidence
        guard !isHeld else { return }
        bpm = r.bpm
        isStable = r.isStable
        if let since = r.secondsSinceLastBeat, let period = r.beatPeriod, r.bpm != nil {
            lastBeatTime = update.audioEndTime - since
            beatPeriod = period
        } else {
            lastBeatTime = nil
        }
        if let b = r.bpm {
            let now = Date()
            history.append(HistoryPoint(time: now, bpm: b))
            history.removeAll { now.timeIntervalSince($0.time) > 90 }
        }
    }
}
