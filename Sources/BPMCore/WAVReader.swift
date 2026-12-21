import Foundation

/// Lector mínimo de WAV (PCM 16/24/32 bits y float 32) que mezcla a mono.
public enum WAVReader {
    public struct Audio { public var samples: [Float]; public var sampleRate: Double }

    public enum Error: Swift.Error { case invalidFormat(String) }

    public static func read(url: URL) throws -> Audio { try read(data: Data(contentsOf: url)) }

    public static func read(data: Data) throws -> Audio {
        let bytes = [UInt8](data)
        func u32(_ o: Int) -> UInt32 { UInt32(bytes[o]) | UInt32(bytes[o+1]) << 8 | UInt32(bytes[o+2]) << 16 | UInt32(bytes[o+3]) << 24 }
        func u16(_ o: Int) -> UInt16 { UInt16(bytes[o]) | UInt16(bytes[o+1]) << 8 }
        func tag(_ o: Int) -> String { String(bytes: bytes[o..<o+4], encoding: .ascii) ?? "" }

        guard bytes.count >= 12, tag(0) == "RIFF", tag(8) == "WAVE" else { throw Error.invalidFormat("no es RIFF/WAVE") }
        var offset = 12
        var format = 0, channels = 0, rate = 0, bits = 0
        var dataRange: Range<Int>?
        while offset + 8 <= bytes.count {
            let id = tag(offset), size = Int(u32(offset + 4)), body = offset + 8
            if id == "fmt " {
                format = Int(u16(body)); channels = Int(u16(body + 2))
                rate = Int(u32(body + 4)); bits = Int(u16(body + 14))
                if format == 0xFFFE, size >= 26 { format = Int(u16(body + 24)) } // WAVE_FORMAT_EXTENSIBLE
            } else if id == "data" {
                dataRange = body..<min(bytes.count, body + size)
            }
            offset = body + size + (size & 1)
        }
        guard let range = dataRange, channels > 0, rate > 0 else { throw Error.invalidFormat("faltan chunks fmt/data") }
        let bps = bits / 8, frameBytes = bps * channels
        let frames = range.count / frameBytes
        var out = [Float](repeating: 0, count: frames)
        for f in 0..<frames {
            var acc: Float = 0
            for c in 0..<channels {
                let o = range.lowerBound + f * frameBytes + c * bps
                let v: Float
                switch (format, bits) {
                case (1, 16): v = Float(Int16(bitPattern: u16(o))) / 32768
                case (1, 24):
                    let raw = Int32(bitPattern: (UInt32(bytes[o]) << 8) | (UInt32(bytes[o+1]) << 16) | (UInt32(bytes[o+2]) << 24))
                    v = Float(raw >> 8) / 8_388_608
                case (1, 32): v = Float(Int32(bitPattern: u32(o))) / 2_147_483_648
                case (3, 32): v = Float(bitPattern: u32(o))
                default: throw Error.invalidFormat("formato \(format) / \(bits) bits no soportado")
                }
                acc += v
            }
            out[f] = acc / Float(channels)
        }
        return Audio(samples: out, sampleRate: Double(rate))
    }
}
