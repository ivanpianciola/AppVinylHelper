import SwiftUI

@main
struct VinylBPMApp: App {
    @State private var model = BPMViewModel()

    var body: some Scene {
        WindowGroup {
            ContentView(model: model)
                .preferredColorScheme(.dark)
        }
    }
}
