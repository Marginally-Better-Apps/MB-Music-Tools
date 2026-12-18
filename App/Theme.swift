import SwiftUI
import UIKit

enum Palette {
    static let beatRest = adaptive(light: 0xD6D8DE, dark: 0x3A3D44)
    static let ringIdle = adaptive(light: 0xE0E1E6, dark: 0x2E3135)
    static let ringActive = adaptive(light: 0x60646C, dark: 0xB0B4BA)
    static let inTune = adaptive(light: 0x1E9E57, dark: 0x4ADE80)
    static let elevated = adaptive(light: 0xF0F0F3, dark: 0x212225)
    static let selected = adaptive(light: 0xFFFFFF, dark: 0x2E3135)

    private static func adaptive(light: UInt32, dark: UInt32) -> Color {
        Color(UIColor { traits in
            UIColor(hex: traits.userInterfaceStyle == .dark ? dark : light)
        })
    }
}

private extension UIColor {
    convenience init(hex: UInt32) {
        self.init(
            red: CGFloat((hex >> 16) & 0xFF) / 255,
            green: CGFloat((hex >> 8) & 0xFF) / 255,
            blue: CGFloat(hex & 0xFF) / 255,
            alpha: 1
        )
    }
}

enum AppLinks {
    static let repository = URL(string: "https://github.com/Marginally-Better-Apps/MB-Music-Tools")
    static let feedback = URL(string: "https://github.com/Marginally-Better-Apps/MB-Music-Tools/issues")
    static let systemSettings = URL(string: UIApplication.openSettingsURLString)
}

extension View {
    @ViewBuilder
    func glassButton(prominent: Bool = false) -> some View {
        if #available(iOS 26, *) {
            if prominent { buttonStyle(.glassProminent) } else { buttonStyle(.glass) }
        } else {
            if prominent { buttonStyle(.borderedProminent) } else { buttonStyle(.bordered) }
        }
    }
}

struct SettingsButton: View {
    @Binding var isPresented: Bool

    var body: some View {
        Button("Settings", systemImage: "gearshape") { isPresented = true }
    }
}
