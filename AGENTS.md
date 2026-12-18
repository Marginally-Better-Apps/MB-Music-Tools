# MB Music Tools

Native SwiftUI app for iPhone and iPad. No JavaScript, CocoaPods or generated code in git.

- `MusicCore/`: Foundation-only logic with Swift Testing. Runs on Linux in seconds.
- `App/`: SwiftUI views, `@Observable` models and the audio engines.
- `UITests/`: end-to-end flows. Their screenshots and CI's screen recording are the review artifacts.
- `project.yml`: the Xcode project. Run `make project` after changing it.

Run `make check` before handing off. It runs exactly what CI runs.

Rules live in `.swiftlint.yml` and `scripts/check-policy.sh`, not in this file. When an agent makes the same mistake twice, add a rule there instead of a sentence here.

Releases go through the "Publish to App Store Connect" workflow. Never sign or upload from a laptop.
