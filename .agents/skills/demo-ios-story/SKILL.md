---
name: demo-ios-story
description: Implement and prove an iOS story from a GitHub issue through a pull request, with an XCUITest acceptance flow whose screenshots and screen recording are the review artifacts. Use for feature issues, acceptance demos and PR previews.
---

# Demo an iOS story

1. Turn each observable acceptance criterion in the issue into an assertion in a `UITests/` flow. Ask only when the issue leaves a materially different product choice open.
2. Put logic in `MusicCore` with Swift Testing, and UI and audio in `App/`. Keep Apple design conventions primary.
3. Add `capture(app, "name")` at each state a reviewer should see.
4. Run `make check`. Fix lint findings by changing the code, not by disabling rules.
5. Open one ready-for-review PR against `main` and link the issue.
6. Wait for CI. The `verification` artifact holds the screenshots and `ui-tests.mp4`. Watch the recording before claiming the story works. The PR comment's Autoloader link installs the unsigned preview on a device after Autoloader signs it.

Assert what the user sees through accessibility labels and identifiers, never coordinates. Give each story its own test method, and reset state with `MBMT_RESET_STATE=1` unless persistence is the point.
