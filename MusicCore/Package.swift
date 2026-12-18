// swift-tools-version: 6.0
import PackageDescription

let package = Package(
    name: "MusicCore",
    platforms: [.iOS(.v18), .macOS(.v15)],
    products: [.library(name: "MusicCore", targets: ["MusicCore"])],
    targets: [
        .target(name: "MusicCore"),
        .testTarget(name: "MusicCoreTests", dependencies: ["MusicCore"]),
    ]
)
