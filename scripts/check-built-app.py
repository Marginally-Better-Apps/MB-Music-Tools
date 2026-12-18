#!/usr/bin/env python3
"""Assert that a built app or IPA keeps the facts the App Store listing depends on."""

from pathlib import Path
import plistlib
import sys
import tempfile
import zipfile


EXPECTED = {
    "CFBundleIdentifier": "com.marginallybetterapps.musictools",
    "CFBundleDisplayName": "MB Music Tools",
    "ITSAppUsesNonExemptEncryption": False,
}


def find_app(path: Path, workspace: Path) -> Path:
    if path.suffix == ".app":
        return path
    with zipfile.ZipFile(path) as archive:
        archive.extractall(workspace)
    apps = sorted((workspace / "Payload").glob("*.app"))
    if not apps:
        raise SystemExit(f"error: no Payload app in {path}")
    return apps[0]


def problems(app: Path) -> list[str]:
    with (app / "Info.plist").open("rb") as handle:
        info = plistlib.load(handle)
    found = [f"{key} is {info.get(key)!r}, expected {value!r}" for key, value in EXPECTED.items() if info.get(key) != value]
    if "audio" not in info.get("UIBackgroundModes", []):
        found.append("background audio is missing")
    if not info.get("NSMicrophoneUsageDescription"):
        found.append("microphone purpose is missing")
    if info.get("UIDesignRequiresCompatibility") is True:
        found.append("UIDesignRequiresCompatibility opts out of Liquid Glass")
    if sorted(info.get("UIDeviceFamily", [])) != [1, 2]:
        found.append("the app must target iPhone and iPad")
    if not (app / "Assets.car").exists():
        found.append("compiled asset catalog is missing")
    return found


def main() -> int:
    if len(sys.argv) != 2:
        print("usage: check-built-app.py <MBMusicTools.app|app.ipa>", file=sys.stderr)
        return 2
    with tempfile.TemporaryDirectory() as workspace:
        app = find_app(Path(sys.argv[1]), Path(workspace))
        found = problems(app)
    for problem in found:
        print(f"error: {problem}", file=sys.stderr)
    if not found:
        print(f"ok {sys.argv[1]}")
    return 1 if found else 0


if __name__ == "__main__":
    raise SystemExit(main())
