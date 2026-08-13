---
name: demo-ios-story
description: Record this repository's iOS acceptance demo with Maestro. Use when an iOS story needs a simulator recording, a Maestro flow, a Planista demo video, or changes to how this repo captures acceptance video. Does not implement the issue or open the PR.
---

# Record this repo's iOS demo

Issue implementation, TDD, the pull request, and CI babysitting belong to the `pr-workflow` skill. This skill only records the visible iOS path.

## Record

1. Read and follow `skills/record-ios-demo/SKILL.md`.
2. Put the story's observable acceptance criteria in `.maestro/` using stable text or accessibility IDs. One story, one focused flow.
3. Target the size class the story names: iPhone, iPad, or both. Compact width includes iPhone and iPad Split View. Regular width is a full iPad.
4. Run `npm run validate`, then `npm run ios:e2e`. That builds the simulator app, runs Maestro, and writes `artifacts/e2e-demo.mp4`.
5. If the story requires iPad proof and the script still boots an iPhone, boot an iPad simulator and run the same Maestro flow against it.
6. Watch the recording. Confirm it is the whole acceptance path, contains no secrets, and ends on the expected state.
7. Upload with `skills/record-ios-demo/scripts/upload-demo.sh artifacts/e2e-demo.mp4`. Treat the Planista link as public.

## This repo

- Inspect `AGENTS.md` and the Expo SDK 57 docs before changing app code. iPhone and iPad behavior are both in scope. Android and web only have to keep `validate` green.
- Keep current Apple conventions: native tabs, SF Symbols, system type. On iPad use `NativeTabs` `sidebarAdaptable` rather than a stretched phone layout.
- `npm run ios:ipa` still produces the unsigned device artifact CI attaches. Never claim it installs on a physical device without signing.
- Prefer CI's Planista link when it records a newer successful demo of the reviewed commit.
