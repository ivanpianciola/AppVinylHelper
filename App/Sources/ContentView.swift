import Charts
import QuartzCore
import SwiftUI

struct ContentView: View {
    @Bindable var model: BPMViewModel

    var body: some View {
        VStack(spacing: 20) {
            controls
            Spacer(minLength: 0)
            bpmDisplay
            statusRow
            Spacer(minLength: 0)
            historyChart
            LevelMeter(level: model.level)
                .frame(height: 6)
            if let error = model.errorMessage {
                Text(error).font(.footnote).foregroundStyle(.red).multilineTextAlignment(.center)
            }
            buttons
        }
        .padding()
        .background(Color.black.ignoresSafeArea())
    }

    // MARK: - Secciones

    private var controls: some View {
        HStack {
            Picker("Rango", selection: $model.range) {
                ForEach(BPMViewModel.Range.allCases) { Text($0.rawValue).tag($0) }
            }
            .pickerStyle(.menu)
            Spacer()
            Picker("Respuesta", selection: $model.response) {
                ForEach(BPMViewModel.Response.allCases) { Text($0.rawValue).tag($0) }
            }
            .pickerStyle(.segmented)
            .frame(width: 180)
        }
    }

    private var bpmDisplay: some View {
        VStack(spacing: 4) {
            Text(model.bpm.map { String(format: "%.1f", $0) } ?? "---.-")
                .font(.system(size: 96, weight: .bold, design: .rounded))
                .monospacedDigit()
                .foregroundStyle(model.isHeld ? .orange : (model.isStable ? .white : .gray))
                .contentTransition(.numericText())
                .animation(.snappy, value: model.bpm)
            Text(model.isHeld ? "CONGELADO" : "BPM")
                .font(.caption.weight(.semibold))
                .foregroundStyle(.secondary)
        }
        .accessibilityElement(children: .combine)
    }

    private var statusRow: some View {
        HStack(spacing: 16) {
            BeatPulse(lastBeat: model.lastBeatTime, period: model.beatPeriod)
                .frame(width: 28, height: 28)
            VStack(alignment: .leading, spacing: 4) {
                ProgressView(value: model.confidence)
                    .tint(model.confidence > 0.6 ? .green : (model.confidence > 0.35 ? .yellow : .red))
                Text(statusText).font(.caption).foregroundStyle(.secondary)
            }
        }
        .frame(maxWidth: 320)
    }

    private var statusText: String {
        guard model.isListening else { return "Detenido" }
        if model.bpm == nil { return "Escuchando… (necesita ~5 s de ritmo claro)" }
        let raw = model.rawBPM.map { String(format: "crudo %.2f", $0) } ?? ""
        return (model.isStable ? "Estable · " : "Ajustando · ") + raw
    }

    private var historyChart: some View {
        Chart(model.history) { p in
            LineMark(x: .value("Tiempo", p.time), y: .value("BPM", p.bpm))
                .interpolationMethod(.monotone)
        }
        .chartYScale(domain: .automatic(includesZero: false))
        .chartXAxis(.hidden)
        .frame(height: 90)
        .opacity(model.history.isEmpty ? 0.3 : 1)
    }

    private var buttons: some View {
        HStack(spacing: 12) {
            Button {
                Task { await model.toggleListening() }
            } label: {
                Label(model.isListening ? "Parar" : "Escuchar",
                      systemImage: model.isListening ? "stop.fill" : "mic.fill")
                    .frame(maxWidth: .infinity)
            }
            .buttonStyle(.borderedProminent)
            .tint(model.isListening ? .red : .accentColor)

            Button {
                model.isHeld.toggle()
            } label: {
                Image(systemName: model.isHeld ? "lock.fill" : "lock.open")
            }
            .buttonStyle(.bordered)
            .accessibilityLabel("Congelar lectura")

            Button {
                model.resetAnalysis()
            } label: {
                Image(systemName: "arrow.counterclockwise")
            }
            .buttonStyle(.bordered)
            .accessibilityLabel("Reiniciar análisis")

            Button {
                model.registerTap()
            } label: {
                VStack(spacing: 0) {
                    Text("TAP").font(.caption.bold())
                    Text(model.tapBPM.map { String(format: "%.1f", $0) } ?? "–").font(.caption2).monospacedDigit()
                }
                .frame(width: 56)
            }
            .buttonStyle(.bordered)
        }
        .controlSize(.large)
    }
}

/// Luz que destella en cada beat predicho. Si no coincide con el bombo, el BPM o la fase están mal:
/// es la forma más rápida de validar la lectura a oído.
struct BeatPulse: View {
    let lastBeat: CFTimeInterval?
    let period: Double?

    var body: some View {
        TimelineView(.animation) { _ in
            Circle()
                .fill(Color.green.opacity(intensity))
                .overlay(Circle().stroke(Color.green.opacity(0.4), lineWidth: 1))
        }
    }

    private var intensity: Double {
        guard let lastBeat, let period, period > 0 else { return 0.05 }
        let elapsed = CACurrentMediaTime() - lastBeat
        guard elapsed >= 0 else { return 0.05 }
        let phase = elapsed.truncatingRemainder(dividingBy: period) / period
        return 0.05 + 0.95 * exp(-phase * 8)
    }
}

struct LevelMeter: View {
    let level: Float

    var body: some View {
        GeometryReader { geo in
            // -60 dBFS … 0 dBFS
            let db = 20 * log10(max(Double(level), 1e-6))
            let fraction = min(1, max(0, (db + 60) / 60))
            ZStack(alignment: .leading) {
                Capsule().fill(Color.white.opacity(0.1))
                Capsule()
                    .fill(fraction > 0.95 ? Color.red : Color.green)
                    .frame(width: geo.size.width * fraction)
            }
        }
        .accessibilityLabel("Nivel de entrada")
    }
}
