#!/usr/bin/env bash
set -euo pipefail
TEST_DIR="$(mktemp -d)"
trap 'rm -rf "$TEST_DIR"' EXIT
IOS=modules/native-metronome/ios
cp scripts/test-pitch-detector.swift "$TEST_DIR/main.swift"
swiftc -O "$IOS/PitchDetector.swift" "$IOS/PitchTracker.swift" "$IOS/ClickSchedule.swift" "$TEST_DIR/main.swift" -o "$TEST_DIR/pitch-tests"
"$TEST_DIR/pitch-tests"
cp scripts/test-metronome-audio.swift "$TEST_DIR/main.swift"
swiftc "$IOS/MetronomeClickPattern.swift" "$IOS/MusicRenderer.swift" "$TEST_DIR/main.swift" -o "$TEST_DIR/metronome-audio-tests"
"$TEST_DIR/metronome-audio-tests"
