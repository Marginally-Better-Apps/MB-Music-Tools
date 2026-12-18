# Marginally Better Music Tools

Free, open-source music tools for iPhone and iPad, built for the band student who deserves a great tuner and metronome without a subscription.

The app is native Swift and SwiftUI. Tuner and Metronome are tabs; on a regular-width iPad they become a sidebar.

## Layout

| Path | What lives there |
| --- | --- |
| `MusicCore/` | Pitch detection, click patterns, tempo, meters and preferences. Foundation only, tested with Swift Testing on Linux and macOS. |
| `App/` | SwiftUI screens, `@Observable` models, the AVAudioEngine metronome clock and tuner. |
| `UITests/` | XCUITest flows that drive the real app and attach screenshots. |
| `project.yml` | XcodeGen definition. The `.xcodeproj` is generated and ignored. |

## Local development

Requires Xcode 26.4 or later, XcodeGen and SwiftLint.

```sh
brew install xcodegen swiftlint
make project
open MBMusicTools.xcodeproj
```

`make check` runs the policy check, SwiftLint, the MusicCore tests, the script tests and the UI tests on a simulator. CI runs the same targets.

## Guardrails

- `.swiftlint.yml` runs in strict mode. It bans comments, `DispatchQueue.main`, `onAppear`/`onDisappear` (use `.task`), Combine-style observation, `AnyView`, `@unchecked Sendable`, `Task.detached`, timers, blocking sleeps, `print` and force unwraps. Each rule's message says what to do instead.
- `scripts/check-policy.sh` allows Markdown only in this README, `AGENTS.md`, `CLAUDE.md`, the PR template and skill definitions. It caps `AGENTS.md` at 25 lines and rejects committed Xcode projects or JavaScript manifests.
- The app builds with Swift 6 strict concurrency and warnings as errors.

## CI

Every pull request runs three parallel jobs:

- **Lint and policy** (Linux, under a minute): policy script, SwiftLint in its official container, script tests.
- **MusicCore tests** (Linux): `swift test` with a cached build.
- **iOS build and UI tests** (macOS): builds once, checks the bundle's App Store facts, runs the UI tests while recording the simulator, and uploads the screenshots and video as the `verification` artifact.

Pull requests also publish an unsigned IPA as the `pr-<number>` prerelease, with an Autoloader install link. On `main`, `fix:` and `feat:` titles produce a semantic unsigned IPA artifact.

## Publishing

Run **Actions → Publish to App Store Connect → Run workflow**, then choose:

- `testflight` uploads the build and adds it to the TestFlight group named by the `TESTFLIGHT_GROUP` variable (default `Team`).
- `app-store-review` uploads the build, attaches it to the version, sets What's New and submits it for review. It releases automatically after approval.

The job runs in the `app-store` environment, so you can require an approval click before it signs anything. Signing is cloud-managed through the App Store Connect API key, so no certificates or profiles live in the repository. The environment needs these secrets:

| Secret | Value |
| --- | --- |
| `ASC_KEY_ID` | App Store Connect API key ID |
| `ASC_ISSUER_ID` | Issuer ID from Users and Access → Integrations |
| `ASC_PRIVATE_KEY` | Contents of the `.p8` key. The key needs the Admin role for cloud signing. |
| `APPLE_TEAM_ID` | Apple Developer team ID |

Build numbers are UTC timestamps, so every upload is unique. The marketing version comes from `project.yml` unless the run overrides it.

## App Store assets

Listing text and screenshots are in `docs/app-store/`. `swift scripts/brand-store-screenshots.swift RAW OUTPUT` adds the store background and captions to raw simulator captures.

## License

[MIT](LICENSE)
