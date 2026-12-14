"""Check the source and launcher identities before a store dispatch."""
import json
from pathlib import Path
import plistlib
import re
import tempfile
import unittest

import release


class MobileIdentityTests(unittest.TestCase):
    def test_store_identifiers_and_launchers(self):
        config = release.load_config()
        self.assertEqual(config["appId"], "onesa.mobile")
        release.source_version(config)
        app = release.ROOT / config["mobilePath"]
        expo = json.loads((app / "app.json").read_text())["expo"]
        self.assertEqual(expo["scheme"], "onesamobile")
        android = app / "android/app"
        gradle = (android / "build.gradle").read_text()
        self.assertIn("namespace 'onesa.mobile'", gradle)
        self.assertIn("applicationId 'onesa.mobile'", gradle)
        self.assertIn("applicationIdSuffix '.preview'", gradle)
        for name in ("MainActivity", "MainApplication"):
            kotlin = android / "src/main/java/onesa/mobile" / (name + ".kt")
            self.assertEqual(kotlin.read_text().splitlines()[0], "package onesa.mobile")
        project = (app / "ios" / (config["scheme"] + ".xcodeproj") / "project.pbxproj").read_text()
        self.assertEqual(re.findall(r"PRODUCT_BUNDLE_IDENTIFIER = ([^;]+);", project),
                         ["onesa.mobile", "onesa.mobile"])
        info = plistlib.loads((app / "ios" / config["scheme"] / "Info.plist").read_bytes())
        self.assertEqual(info["CFBundleIdentifier"], "$(PRODUCT_BUNDLE_IDENTIFIER)")
        # React Native 0.88 adds this during pod install unless already present.
        self.assertIs(info.get("RCTNewArchEnabled"), True)
        self.assertIn("onesamobile", info["CFBundleURLTypes"][0]["CFBundleURLSchemes"])
        workflows = release.ROOT / ".github/workflows"
        lab = (workflows / "android-preview-apk.yml").read_text()
        self.assertIn("APP_ID: onesa.mobile.preview", lab)
        self.assertIn("$APP_ID/onesa.mobile.MainActivity", lab)
        ios = (workflows / "onesa-mobile-native-compile.yml").read_text()
        self.assertIn('simctl launch "$device" onesa.mobile', ios)

    def test_two_segment_contract_still_rejects_unsafe_identifiers(self):
        config = json.loads((release.ROOT / ".github/mobile-release.json").read_text())
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            manifest = root / ".github/mobile-release.json"
            manifest.parent.mkdir()
            for value in ("onesa.mobile", "eu.onesa.fixture"):
                manifest.write_text(json.dumps({**config, "appId": value}))
                self.assertEqual(release.load_config(root)["appId"], value)
            for value in ("mobile", "onesa.", "onesa..mobile", "onesa.1mobile", "onesa.mobile/other", "onesa.*"):
                manifest.write_text(json.dumps({**config, "appId": value}))
                with self.subTest(value=value), self.assertRaisesRegex(ValueError, "Invalid existing app ID"):
                    release.load_config(root)
