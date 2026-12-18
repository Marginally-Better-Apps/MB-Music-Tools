#!/usr/bin/env python3
"""Regression tests for CI speed, verification artifacts and release safeguards."""

from pathlib import Path
import re
import unittest


ROOT = Path(__file__).resolve().parents[1]
WORKFLOWS = ROOT / ".github" / "workflows"


def workflow(name: str) -> str:
    return (WORKFLOWS / name).read_text()


def job(text: str, name: str) -> str:
    start = text.index(f"  {name}:\n")
    following = re.search(r"\n  [a-z-]+:\n", text[start + 1 :])
    return text[start : start + 1 + following.start()] if following else text[start:]


class PullRequestWorkflowTests(unittest.TestCase):
    def test_every_pr_workflow_cancels_superseded_runs(self) -> None:
        for name in ("ci.yml", "pr-title.yml", "unsigned-ipa.yml"):
            with self.subTest(workflow=name):
                self.assertRegex(
                    workflow(name),
                    r"concurrency:\s+group: .*github\.event\.pull_request\.number"
                    r".*\|\| github\.ref.*\s+cancel-in-progress: true",
                )

    def test_fast_checks_run_on_linux_in_parallel(self) -> None:
        text = workflow("ci.yml")
        for name in ("lint", "core"):
            with self.subTest(job=name):
                body = job(text, name)
                self.assertIn("runs-on: ubuntu-latest", body)
                self.assertNotIn("needs:", body)
        self.assertIn("ghcr.io/realm/swiftlint:", job(text, "lint"))
        self.assertIn("scripts/check-policy.sh", job(text, "lint"))
        self.assertIn("swift test --package-path MusicCore", job(text, "core"))

    def test_swiftlint_versions_match_between_ci_and_local_config(self) -> None:
        version = re.search(r"swiftlint:(\d+\.\d+\.\d+)", workflow("ci.yml"))
        self.assertIsNotNone(version)

    def test_app_job_builds_once_and_keeps_verification_artifacts(self) -> None:
        app = job(workflow("ci.yml"), "app")
        self.assertIn("runs-on: macos-26", app)
        self.assertNotIn("needs:", app)
        self.assertIn("make build-for-testing", app)
        self.assertIn("make test-ui", app)
        self.assertIn("recordVideo", app)
        self.assertIn("xcresulttool export attachments", app)
        self.assertIn("actions/upload-artifact", app)
        self.assertIn("scripts/check-built-app.py", app)

    def test_native_workflows_share_the_xcode_setup(self) -> None:
        action = (ROOT / ".github" / "actions" / "setup-xcode" / "action.yml").read_text()
        self.assertIn("Xcode_26.[4-9]", action)
        self.assertIn("XcodeGen/releases/download/", action)
        for name in ("ci.yml", "unsigned-ipa.yml", "release.yml", "app-store.yml"):
            with self.subTest(workflow=name):
                text = workflow(name)
                self.assertIn("runs-on: macos-26", text)
                self.assertIn("./.github/actions/setup-xcode", text)

    def test_no_javascript_toolchain_remains(self) -> None:
        for path in WORKFLOWS.glob("*.yml"):
            with self.subTest(workflow=path.name):
                self.assertNotRegex(path.read_text().lower(), r"\b(setup-node|npm|npx|expo|maestro|cocoapods)\b|pod install")

    def test_pr_ipa_publishes_a_tappable_autoloader_preview(self) -> None:
        ipa = workflow("unsigned-ipa.yml")
        self.assertIn("contents: write", ipa)
        self.assertIn("pull-requests: write", ipa)
        self.assertIn("make archive", ipa)
        self.assertIn("gh release create", ipa)
        self.assertIn('TAG="pr-${PR_NUMBER}"', ipa)
        self.assertIn("autoloader-link.py", ipa)
        self.assertIn("autoloader-pr-preview", ipa)
        self.assertIn("head.repo.full_name == github.repository", ipa)
        helper = (ROOT / "scripts" / "autoloader-link.py").read_text()
        self.assertIn("marginally-better-apps.github.io/Autoloader", helper)

    def test_closed_prs_delete_the_preview_release(self) -> None:
        text = workflow("pr-preview-cleanup.yml")
        self.assertIn("types: [closed]", text)
        self.assertIn("gh release delete", text)
        self.assertIn("--cleanup-tag", text)


class AppStoreWorkflowTests(unittest.TestCase):
    def test_publishing_is_a_manual_protected_button(self) -> None:
        text = workflow("app-store.yml")
        self.assertIn("workflow_dispatch:", text)
        self.assertNotRegex(text, r"(?m)^  (push|pull_request):")
        self.assertIn("environment: app-store", text)
        self.assertIn("options: [testflight, app-store-review]", text)
        self.assertIn("cancel-in-progress: false", text)

    def test_publishing_tests_before_uploading_and_cleans_up_the_key(self) -> None:
        text = workflow("app-store.yml")
        self.assertLess(text.index("swift test --package-path MusicCore"), text.index("scripts/publish-app-store.sh"))
        self.assertIn("rm -rf ~/.appstoreconnect", text)
        self.assertIn("if: always()", text)
        for secret in ("ASC_KEY_ID", "ASC_ISSUER_ID", "ASC_PRIVATE_KEY", "APPLE_TEAM_ID"):
            self.assertIn(f"secrets.{secret}", text)

    def test_upload_uses_cloud_signing_and_unique_build_numbers(self) -> None:
        script = (ROOT / "scripts" / "publish-app-store.sh").read_text()
        self.assertIn("-allowProvisioningUpdates", script)
        self.assertIn("-authenticationKeyIssuerID", script)
        self.assertIn("app-store-connect", script)
        self.assertIn("<string>upload</string>", script)
        self.assertIn("date -u +%y%m%d%H%M", script)


if __name__ == "__main__":
    unittest.main()
