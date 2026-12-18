## What changed

## Verification

- [ ] `make check` passes
- [ ] The CI `verification` artifact shows the change on iPhone

## Release title

The PR title controls tagless releases when this PR lands on `main`:

- `fix: ...` bumps the patch version.
- `feat: ...` bumps the minor version.
- `feat!: ...` (or `feat(scope)!: ...`) bumps the major version.
- Every other title creates no release.

Use squash merge so the PR title becomes the commit subject. App Store and TestFlight builds are published separately with the "Publish to App Store Connect" workflow.
