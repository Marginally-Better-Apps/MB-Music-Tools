---
name: testflight-release
description: Publish MB Music Tools to TestFlight or App Store review through the GitHub workflow, and diagnose a failed publish. Use for any TestFlight, App Store, signing or upload request in this repository.
---

# Publish a build

Publishing happens only in the "Publish to App Store Connect" GitHub workflow. Never archive, sign or upload from a local machine, and never copy keys into the repository.

1. Confirm that `main` (or the branch to ship) passes CI.
2. Run `gh workflow run app-store.yml -f destination=testflight` or `-f destination=app-store-review -f whats_new="..."`. Add `-f version=X.Y.Z` only when shipping a new marketing version, and keep `project.yml` in sync afterwards.
3. Follow the run with `gh run watch`. The summary names the version and build.
4. App Store review stays pending after a successful submission. Report the real state; don't call it released.

## When it fails

- Signing errors usually mean the API key lacks the Admin role that cloud-managed signing needs, or `APPLE_TEAM_ID` is wrong.
- A 409 when submitting usually means a review submission is already open for that version in App Store Connect.
- `scripts/asc.swift` waits up to 45 minutes for processing. A timeout there is not a failed upload; check App Store Connect before retrying.
- Ask the owner for missing secrets in the `app-store` environment. Never ask them to paste a key into chat.
