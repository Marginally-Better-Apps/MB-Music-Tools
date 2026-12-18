SHELL := /bin/bash
.SHELLFLAGS := -euo pipefail -c
.DEFAULT_GOAL := check

PROJECT := MBMusicTools.xcodeproj
SCHEME := MBMusicTools
DERIVED_DATA ?= build/DerivedData
RESULTS ?= build/results.xcresult
SIMULATOR ?= $(shell scripts/select-simulator.py iPhone)
XCODEBUILD := xcodebuild -project $(PROJECT) -scheme $(SCHEME) -derivedDataPath $(DERIVED_DATA) \
	COMPILER_INDEX_STORE_ENABLE=NO

.PHONY: check lint core project build-for-testing test-ui ui archive scripts

check: lint core scripts ui

lint:
	scripts/check-policy.sh
	swiftlint lint --strict --quiet

core:
	swift test --package-path MusicCore --parallel

scripts:
	for test in scripts/test-*.py; do python3 "$$test"; done

project:
	xcodegen generate --quiet

build-for-testing: project
	$(XCODEBUILD) -destination 'platform=iOS Simulator,id=$(SIMULATOR)' -quiet build-for-testing

test-ui:
	rm -rf "$(RESULTS)"
	$(XCODEBUILD) -destination 'platform=iOS Simulator,id=$(SIMULATOR)' -resultBundlePath "$(RESULTS)" \
		-only-testing:MBMusicToolsUITests -quiet test-without-building

ui: build-for-testing test-ui

archive: project
	$(XCODEBUILD) -configuration Release -destination 'generic/platform=iOS' -archivePath build/MBMusicTools.xcarchive \
		-quiet CODE_SIGNING_ALLOWED=NO CODE_SIGNING_REQUIRED=NO CODE_SIGN_IDENTITY="" DEVELOPMENT_TEAM="" \
		$(if $(MARKETING_VERSION),MARKETING_VERSION=$(MARKETING_VERSION)) \
		$(if $(CURRENT_PROJECT_VERSION),CURRENT_PROJECT_VERSION=$(CURRENT_PROJECT_VERSION)) archive
