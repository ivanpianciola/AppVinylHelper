import XCTest
@testable import BPMCore

final class BPMDetectorTests: XCTestCase {

    /// Corre el detector en bloques como lo haría el tap de AVAudioEngine.
    private func run(_ samples: [Float], sampleRate: Double,
                     config: BPMDetector.Configuration = .init()) -> [BPMDetector.Reading] {
        let d = BPMDetector(sampleRate: sampleRate, configuration: config)
        var readings: [BPMDetector.Reading] = []
        var i = 0
        while i < samples.count {
            let end = min(i + 4096, samples.count)
            if let r = samples[i..<end].withUnsafeBufferPointer({ d.process($0) }) { readings.append(r) }
            i = end
        }
        return readings
    }

    func testDetects128() throws {
        let track = SyntheticTrack(bpmAt: { _ in 128 })
        let readings = run(track.render(), sampleRate: track.sampleRate)
        let last = try XCTUnwrap(readings.last?.bpm)
        XCTAssertEqual(last, 128, accuracy: 0.05)
        XCTAssertTrue(readings.last!.isStable)
        XCTAssertGreaterThan(readings.last!.confidence, 0.3)
    }

    func testFractionalTempoPrecision() throws {
        for bpm in [118.3, 123.75, 126.4, 133.1, 140.0] {
            let track = SyntheticTrack(sampleRate: 48_000, bpmAt: { _ in bpm })
            let readings = run(track.render(), sampleRate: track.sampleRate)
            let last = try XCTUnwrap(readings.last?.bpm, "sin lectura para \(bpm)")
            XCTAssertEqual(last, bpm, accuracy: 0.1, "esperado \(bpm)")
        }
    }

    func testDrumAndBassRespectsRange() throws {
        let track = SyntheticTrack(bpmAt: { _ in 174 })
        let samples = track.render()
        // En rango 90–180 se lee 174…
        let high = try XCTUnwrap(run(samples, sampleRate: track.sampleRate,
                                     config: .init(minBPM: 90, maxBPM: 180)).last?.bpm)
        XCTAssertEqual(high, 174, accuracy: 0.15)
        // …y en 80–160 se lee la mitad, como corresponde.
        let low = try XCTUnwrap(run(samples, sampleRate: track.sampleRate).last?.bpm)
        XCTAssertEqual(low, 87, accuracy: 0.1)
    }

    func testFollowsTrackChange() throws {
        // 15 s a 124 y luego un tema nuevo a 132.
        var a = SyntheticTrack(seconds: 15, bpmAt: { _ in 124 }).render()
        a += SyntheticTrack(seconds: 15, bpmAt: { _ in 132 }, seed: 7).render()
        let readings = run(a, sampleRate: 44_100)
        let last = try XCTUnwrap(readings.last?.bpm)
        XCTAssertEqual(last, 132, accuracy: 0.1)
    }

    func testFollowsPitchFaderRamp() throws {
        // Pitch fader de 0 a +2.5% en 10 s (124 → 127.1), luego quieto.
        let track = SyntheticTrack(seconds: 30, bpmAt: { t in
            let p = min(max((t - 5) / 10, 0), 1) * 0.025
            return 124 * (1 + p)
        })
        let readings = run(track.render(), sampleRate: track.sampleRate)
        let last = try XCTUnwrap(readings.last?.bpm)
        XCTAssertEqual(last, 127.1, accuracy: 0.1)
    }

    func testNoisyRecording() throws {
        let track = SyntheticTrack(bpmAt: { _ in 122 }, noiseLevel: 0.15)
        let last = try XCTUnwrap(run(track.render(), sampleRate: track.sampleRate).last?.bpm)
        XCTAssertEqual(last, 122, accuracy: 0.15)
    }

    func testPureNoiseHasLowConfidence() {
        // Ruido blanco y ruido con crujidos: nunca debe aparecer un BPM "inventado".
        for seed in UInt64(1)...UInt64(12) {
            var rng = SplitMix(seed: seed)
            let noise = (0..<(44_100 * 12)).map { _ -> Float in
                rng.noise() * 0.2 + (rng.unit() < 0.0005 ? rng.noise() * 0.6 : 0)
            }
            let readings = run(noise, sampleRate: 44_100)
            XCTAssertFalse(readings.isEmpty)
            XCTAssertLessThan(readings.map(\.confidence).max()!, 0.35, "seed \(seed)")
            XCTAssertNil(readings.last?.bpm, "seed \(seed)")
        }
    }

    func testBeatPhase() throws {
        // Con 120 BPM exacto el beat cae cada 0.5 s desde t=0: al final de 12 s,
        // el último beat fue hace (12 mod 0.5) = 0 → aceptamos 0 o ~0.5 (wrap).
        let track = SyntheticTrack(seconds: 12.25, bpmAt: { _ in 120 })
        let readings = run(track.render(), sampleRate: track.sampleRate,
                           config: .init(updateInterval: 0.01))
        let r = try XCTUnwrap(readings.last)
        let since = try XCTUnwrap(r.secondsSinceLastBeat)
        let audioEnd = Double(track.render().count) / track.sampleRate
        let expected = audioEnd.truncatingRemainder(dividingBy: 0.5)
        var err = abs(since - expected)
        err = min(err, 0.5 - err)
        XCTAssertLessThan(err, 0.03, "since=\(since) expected=\(expected)")
    }
}

final class MetronomePhaseTests: XCTestCase {
    /// Clics agudos sin graves + zumbido grave de sala: la fase no puede depender solo de los graves.
    func testMetronomePhase() throws {
        let sr = 44_100.0, period = 0.5
        let n = Int(12.2 * sr)
        var s = [Float](repeating: 0, count: n)
        var rng = SplitMix(seed: 5)
        var b = 0
        while Double(b) * period * sr < Double(n) {
            let s0 = Int(Double(b) * period * sr)
            for j in 0..<Int(0.02 * sr) where s0 + j < n {
                let t = Double(j) / sr
                s[s0 + j] += Float(sin(2 * .pi * 2500 * t) * exp(-t * 300) * 0.5)
            }
            b += 1
        }
        var lp: Float = 0
        for i in 0..<n { lp += (rng.noise() - lp) * 0.014; s[i] += lp * 0.5 + rng.noise() * 0.01 }

        let d = BPMDetector(sampleRate: sr, configuration: .init(updateInterval: 0.01))
        var last: BPMDetector.Reading?
        var i = 0
        while i < n {
            let end = min(i + 4096, n)
            if let r = s[i..<end].withUnsafeBufferPointer({ d.process($0) }) { last = r }
            i = end
        }
        let r = try XCTUnwrap(last)
        XCTAssertEqual(try XCTUnwrap(r.bpm), 120, accuracy: 0.1)
        let expected = (Double(n) / sr).truncatingRemainder(dividingBy: period)
        var err = abs(try XCTUnwrap(r.secondsSinceLastBeat) - expected)
        err = min(err, period - err)
        XCTAssertLessThan(err, 0.03)
    }
}

final class TapTempoTests: XCTestCase {
    func testTapTempo() throws {
        var tap = TapTempo()
        var bpm: Double?
        for i in 0..<8 { bpm = tap.tap(at: 10 + Double(i) * 0.5 + (i % 2 == 0 ? 0.01 : -0.01)) }
        XCTAssertEqual(try XCTUnwrap(bpm), 120, accuracy: 1)
    }

    func testTapTempoResetsAfterPause() {
        var tap = TapTempo()
        _ = tap.tap(at: 0); _ = tap.tap(at: 0.5); _ = tap.tap(at: 1.0)
        _ = tap.tap(at: 5.0)
        XCTAssertEqual(tap.taps.count, 1)
        XCTAssertNil(tap.bpm)
    }
}

final class WAVReaderTests: XCTestCase {
    func testReads16BitStereo() throws {
        var d = Data()
        func put32(_ v: UInt32) { withUnsafeBytes(of: v.littleEndian) { d.append(contentsOf: $0) } }
        func put16(_ v: UInt16) { withUnsafeBytes(of: v.littleEndian) { d.append(contentsOf: $0) } }
        let frames: [(Int16, Int16)] = [(16384, 16384), (-32768, 0)]
        d.append(contentsOf: Array("RIFF".utf8)); put32(36 + 8)
        d.append(contentsOf: Array("WAVE".utf8))
        d.append(contentsOf: Array("fmt ".utf8)); put32(16)
        put16(1); put16(2); put32(48000); put32(48000 * 4); put16(4); put16(16)
        d.append(contentsOf: Array("data".utf8)); put32(8)
        for (l, r) in frames { put16(UInt16(bitPattern: l)); put16(UInt16(bitPattern: r)) }
        let audio = try WAVReader.read(data: d)
        XCTAssertEqual(audio.sampleRate, 48000)
        XCTAssertEqual(audio.samples, [0.5, -0.5])
    }
}
