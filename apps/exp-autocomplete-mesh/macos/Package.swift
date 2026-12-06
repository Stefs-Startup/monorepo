// swift-tools-version: 6.0
import PackageDescription

let package = Package(
    name: "AutocompleteOverlay",
    platforms: [
        .macOS(.v14)
    ],
    products: [
        .library(
            name: "AutocompleteCore",
            targets: ["AutocompleteCore"]
        ),
        .executable(
            name: "AutocompleteOverlay",
            targets: ["AutocompleteOverlay"]
        ),
    ],
    targets: [
        .target(
            name: "AutocompleteCore",
            path: "Sources/AutocompleteCore"
        ),
        .executableTarget(
            name: "AutocompleteOverlay",
            dependencies: ["AutocompleteCore"],
            path: "Sources/AutocompleteOverlay"
        ),
        .testTarget(
            name: "AutocompleteCoreTests",
            dependencies: ["AutocompleteCore"],
            path: "Tests/AutocompleteCoreTests"
        ),
    ]
)
