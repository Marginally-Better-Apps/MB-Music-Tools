import SwiftUI

enum Tool: Hashable {
    case tuner
    case metronome
}

struct RootView: View {
    @Environment(\.scenePhase) private var scenePhase
    @Environment(MetronomeModel.self) private var metronome
    @State private var tool = Tool.tuner
    @State private var showingSettings = false

    var body: some View {
        TabView(selection: $tool) {
            Tab("Tuner", systemImage: "tuningfork", value: Tool.tuner) {
                TunerScreen(isActive: tool == .tuner && scenePhase == .active, showingSettings: $showingSettings)
            }
            Tab("Metronome", systemImage: "metronome", value: Tool.metronome) {
                MetronomeScreen(showingSettings: $showingSettings)
            }
        }
        .tabViewStyle(.sidebarAdaptable)
        .sheet(isPresented: $showingSettings) { SettingsView() }
        .task { await metronome.run() }
    }
}
