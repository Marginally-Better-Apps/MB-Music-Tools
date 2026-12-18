import MusicCore
import SwiftUI

struct SettingsView: View {
    @Environment(PreferenceStore.self) private var preferences
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        @Bindable var preferences = preferences
        NavigationStack {
            Form {
                Section {
                    VStack(spacing: 8) {
                        Image("AppIconImage")
                            .resizable()
                            .frame(width: 76, height: 76)
                            .clipShape(RoundedRectangle(cornerRadius: 17, style: .continuous))
                            .accessibilityHidden(true)
                        Text("MB Music Tools").font(.title3.bold())
                        Text("Free tools for band practice").foregroundStyle(.secondary)
                    }
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 8)
                    .listRowBackground(Color.clear)
                }
                Section("Appearance") {
                    Picker("Appearance", selection: $preferences.value.appearance) {
                        ForEach(Appearance.allCases, id: \.self) { Text($0.label).tag($0) }
                    }
                    .pickerStyle(.segmented)
                    .labelsHidden()
                }
                Section {
                    LabeledContent("Name", value: "MB Music Tools")
                    LabeledContent("Version", value: Bundle.main.marketingVersion)
                    LabeledContent("Build", value: Bundle.main.buildNumber)
                    if let repository = AppLinks.repository {
                        Link("View on GitHub", destination: repository)
                    }
                    NavigationLink("Open Source Licenses") { LicensesView() }
                    NavigationLink("Privacy Policy") { PrivacyPolicyView() }
                    if let feedback = AppLinks.feedback {
                        Link("Help and Feedback", destination: feedback)
                    }
                } header: {
                    Text("About")
                } footer: {
                    Text("Free and open source, made for musicians.")
                }
            }
            .navigationTitle("Settings")
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    if #available(iOS 26, *) {
                        Button(role: .close) { dismiss() }
                            .accessibilityLabel("Close settings")
                    } else {
                        Button("Done") { dismiss() }
                            .accessibilityLabel("Close settings")
                    }
                }
            }
        }
        .preferredColorScheme(preferences.value.appearance.colorScheme)
    }
}

private struct LicensesView: View {
    var body: some View {
        List(OpenSourceLicense.allCases, id: \.self) { license in
            NavigationLink(license.rawValue) {
                ScrollView {
                    Text(license.text)
                        .font(.system(size: 13, design: .monospaced))
                        .foregroundStyle(.secondary)
                        .textSelection(.enabled)
                        .padding(20)
                }
                .navigationTitle(license.rawValue)
            }
        }
        .navigationTitle("Open Source Licenses")
    }
}

private struct PrivacyPolicyView: View {
    var body: some View {
        ScrollView {
            Text(PrivacyPolicy.text)
                .textSelection(.enabled)
                .padding(20)
        }
        .navigationTitle("Privacy Policy")
    }
}

enum OpenSourceLicense: String, CaseIterable {
    case bravura = "Bravura"
    case phosphor = "Phosphor Icons"

    var text: String {
        guard let url = Bundle.main.url(forResource: rawValue, withExtension: "txt"),
              let text = try? String(contentsOf: url, encoding: .utf8) else { return "" }
        return text
    }
}

enum PrivacyPolicy {
    static let text = """
    The tuner processes microphone audio on your device to measure pitch. Audio is not recorded, saved, or uploaded. \
    Microphone access stops when you leave the tuner or put the app in the background.

    Tempo, time signature, click rhythm, transposition, and appearance preferences are saved on your device. \
    Delete the app to remove these preferences. Device backups may retain app settings under your Apple backup settings.

    MB Music Tools has no accounts, ads, purchases, analytics SDKs, or tracking. \
    We do not collect your microphone audio or practice activity.

    Opening GitHub links connects to GitHub, which has its own privacy policy. Feedback posted to GitHub issues is public. \
    Apple may share diagnostic reports according to your device settings. \
    TestFlight beta testing is covered by Apple's TestFlight privacy policy.

    For privacy questions, use Help and Feedback. Do not post sensitive information in public issues.

    Updated October 9, 2026.
    """
}

extension Bundle {
    var marketingVersion: String { object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "1.0.0" }
    var buildNumber: String { object(forInfoDictionaryKey: "CFBundleVersion") as? String ?? "1" }
}
