// swift-tools-version:5.9
import PackageDescription

let package = Package(
    name: "BPMCore",
    platforms: [.iOS(.v17), .macOS(.v13)],
    products: [
        .library(name: "BPMCore", targets: ["BPMCore"]),
        .executable(name: "bpm-cli", targets: ["bpm-cli"]),
    ],
    targets: [
        .target(name: "BPMCore"),
        .executableTarget(name: "bpm-cli", dependencies: ["BPMCore"]),
        .testTarget(name: "BPMCoreTests", dependencies: ["BPMCore"]),
    ]
)
