"""Credential-free source-custody and CocoaPods privacy aggregation regressions."""
import copy
import hashlib
import json
import plistlib
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import source_guard


class PrivacyAggregationTests(unittest.TestCase):
    @staticmethod
    def entry(kind, reasons):
        return {"NSPrivacyAccessedAPIType": "NSPrivacyAccessedAPICategory" + kind,
                "NSPrivacyAccessedAPITypeReasons": reasons}

    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.root = Path(self.directory.name) / "repo"
        self.root.mkdir()
        self.work = Path(self.directory.name) / "release"
        self.work.mkdir()
        self.config = {"repository": "DruHustle/fixture", "framework": "expo", "mobilePath": "mobile",
                       "scheme": "Fixture", "generatedNative": False}
        self.name = source_guard.privacy_path(self.config)
        self.path = self.root / self.name
        self.path.parent.mkdir(parents=True)
        (self.root / ".gitignore").write_text("mobile/node_modules/\nreplacement/\n")
        (self.root / "mobile/App.ts").write_text("export const synthetic = true;\n")
        (self.root / "backend").mkdir()
        (self.root / "backend/policy.ts").write_text("export const allow = false;\n")
        self.dependencies = {
            "node_modules/react-native": {
                "scripts/cocoapods/privacy_manifest_utils.rb": b"# synthetic pinned aggregation helper\n",
                "React-Core.podspec": b"# synthetic pinned RN resource bundle\n",
                "React/Resources/PrivacyInfo.xcprivacy": plistlib.dumps({source_guard.PRIVACY_APIS: [
                    self.entry("FileTimestamp", ["C617.1"]), self.entry("UserDefaults", ["CA92.1"]),
                    self.entry("SystemBootTime", ["35F9.1"])]})},
            "node_modules/expo-file-system": {
                "ios/ExpoFileSystem.podspec": b"# synthetic pinned FileSystem resource bundle\n",
                "ios/PrivacyInfo.xcprivacy": plistlib.dumps({source_guard.PRIVACY_APIS: [
                    self.entry("FileTimestamp", ["0A2A.1", "3B52.1"]),
                    self.entry("DiskSpace", ["E174.1", "85F4.1"])]})}}
        pins, locked = {}, {}
        for package, files in self.dependencies.items():
            name = package.split("/")[-1]
            version = "0.88.1" if name == "react-native" else "58.0.13"
            pin = {"name": name, "version": version, "integrity": "sha512-synthetic-" + name,
                   "files": {name: hashlib.sha256(data).hexdigest() for name, data in files.items()}}
            pins[package] = pin
            locked[package] = {"version": version, "integrity": pin["integrity"]}
            dependency = self.root / "mobile" / package
            dependency.mkdir(parents=True)
            (dependency / "package.json").write_text(json.dumps({"name": name, "version": version}))
            for name, data in files.items():
                target = dependency / name
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_bytes(data)
        (self.root / "mobile/package-lock.json").write_text(json.dumps({"packages": locked}))
        self.contract = {"schema": 1, "target": self.config, "packages": pins}
        self.patch = patch.object(source_guard, "load_privacy_inputs", return_value=self.contract)
        self.patch.start()
        self.addCleanup(self.patch.stop)
        self.git("init", "-b", "main")
        self.git("config", "user.name", "Synthetic release fixture")
        self.git("config", "user.email", "review@example.invalid")
        self.git("add", ".")
        self.git("commit", "-m", "Synthetic reviewed native source")
        source_guard.initialize(self.config, self.work, self.root)
        self.prepared = {"NSPrivacyCollectedDataTypes": [], "NSPrivacyTracking": False,
                         source_guard.PRIVACY_APIS: [
                             self.entry("FileTimestamp", ["C617.1", "0A2A.1", "3B52.1"]),
                             self.entry("UserDefaults", ["CA92.1"]),
                             self.entry("SystemBootTime", ["35F9.1"]),
                             self.entry("DiskSpace", ["E174.1", "85F4.1"])]}

    def git(self, *args):
        return subprocess.run(["git", *args], cwd=self.root, check=True, capture_output=True).stdout

    def checkpoint(self, value=None, stage="pods"):
        self.path.write_bytes(plistlib.dumps(self.prepared if value is None else value))
        return self.verify(stage=stage)

    def verify(self, stage="pods"):
        return source_guard.verify(self.config, self.work, self.root, stage=stage,
                                   allowed=source_guard.preparation_paths(self.config, "ios", "pods"))

    def track_original(self):
        original = {"NSPrivacyTracking": False, "NSPrivacyTrackingDomains": [],
                    "NSPrivacyCollectedDataTypes": [{"NSPrivacyCollectedDataType": "SyntheticFixture",
                                                     "NSPrivacyCollectedDataTypeLinked": True}],
                    source_guard.PRIVACY_APIS: [self.entry("FileTimestamp", ["ABCD.1"])]}
        self.path.write_bytes(plistlib.dumps(original))
        self.git("add", self.name)
        self.git("commit", "-m", "Synthetic existing app privacy declarations")
        source_guard.initialize(self.config, self.work, self.root)
        self.prepared.update({key: value for key, value in original.items() if key != source_guard.PRIVACY_APIS})
        self.prepared[source_guard.PRIVACY_APIS][0]["NSPrivacyAccessedAPITypeReasons"].append("ABCD.1")

    def test_new_manifest_is_accepted_only_as_exact_aggregate_and_bound_after_preparation(self):
        digest = self.checkpoint()
        record = json.loads((self.work / "source-state.json").read_text())
        self.assertEqual(record["generatedPrivacy"], [self.name])
        self.assertEqual(record["files"][self.name], {"mode": "100644", "sha256": hashlib.sha256(self.path.read_bytes()).hexdigest()})
        proof = record["transforms"][-1]["privacyAggregation"]
        self.assertEqual([item["package"] for item in proof["packages"]], list(self.dependencies))
        self.assertEqual(sum(len(item["inputs"]) for item in proof["packages"]), 5)
        self.assertEqual(source_guard.verify(self.config, self.work, self.root), digest)
        self.assertEqual(self.verify(), digest)
        self.path.write_bytes(plistlib.dumps(self.prepared, fmt=plistlib.FMT_BINARY))
        with self.assertRaises(ValueError):
            source_guard.verify(self.config, self.work, self.root)

    def test_existing_manifest_keeps_app_reasons_collection_and_tracking_declarations(self):
        self.track_original()
        self.checkpoint()
        record = json.loads((self.work / "source-state.json").read_text())
        self.assertEqual(record["generatedPrivacy"], [])
        self.assertEqual(plistlib.loads(self.path.read_bytes()), self.prepared)

    def test_unchanged_tracked_aggregate_still_records_durable_dependency_validation(self):
        self.track_original()
        self.path.write_bytes(plistlib.dumps(self.prepared))
        self.git("add", self.name)
        self.git("commit", "-m", "Synthetic already aggregated source manifest")
        source_guard.initialize(self.config, self.work, self.root)
        digest = self.verify()
        record = json.loads((self.work / "source-state.json").read_text())
        self.assertEqual(record["transforms"][-1]["paths"], [])
        self.assertIn("privacyAggregation", record["transforms"][-1])
        self.assertEqual(self.verify(), digest)
        target = self.root / "mobile/node_modules/expo-file-system/ios/PrivacyInfo.xcprivacy"
        target.write_bytes(target.read_bytes() + b"changed after unchanged pods")
        with self.assertRaisesRegex(ValueError, "reviewed dependency"):
            source_guard.verify(self.config, self.work, self.root)

    def test_react_native_only_union_reproduces_and_prevents_missing_filesystem_reasons(self):
        value = copy.deepcopy(self.prepared)
        value[source_guard.PRIVACY_APIS].pop()
        value[source_guard.PRIVACY_APIS][0]["NSPrivacyAccessedAPITypeReasons"] = ["C617.1"]
        with self.assertRaisesRegex(ValueError, "reviewed aggregation"):
            self.checkpoint(value)
        self.checkpoint()

    def test_each_required_reason_is_mandatory_and_unreviewed_reasons_are_rejected(self):
        for index, entry in enumerate(self.prepared[source_guard.PRIVACY_APIS]):
            for reason in entry["NSPrivacyAccessedAPITypeReasons"]:
                value = copy.deepcopy(self.prepared)
                reasons = value[source_guard.PRIVACY_APIS][index]["NSPrivacyAccessedAPITypeReasons"]
                reasons.remove(reason)
                if not reasons:
                    value[source_guard.PRIVACY_APIS].pop(index)
                with self.subTest(missing=reason), self.assertRaises(ValueError):
                    self.checkpoint(value)
        value = copy.deepcopy(self.prepared)
        value[source_guard.PRIVACY_APIS][0]["NSPrivacyAccessedAPITypeReasons"].append("ZZZZ.1")
        with self.assertRaisesRegex(ValueError, "reviewed aggregation"):
            self.checkpoint(value)

    def test_existing_app_reason_cannot_be_removed(self):
        self.track_original()
        value = copy.deepcopy(self.prepared)
        value[source_guard.PRIVACY_APIS][0]["NSPrivacyAccessedAPITypeReasons"].remove("ABCD.1")
        with self.assertRaisesRegex(ValueError, "reviewed aggregation"):
            self.checkpoint(value)

    def test_generated_manifest_cannot_invent_or_remove_nonapi_claims(self):
        mutations = [lambda value: value.update(NSPrivacyTracking=True),
                     lambda value: value.update(NSPrivacyTracking=0),
                     lambda value: value.update(NSPrivacyCollectedDataTypes=[{"Synthetic": True}]),
                     lambda value: value.update(NSPrivacyTrackingDomains=[]),
                     lambda value: value.pop("NSPrivacyCollectedDataTypes"),
                     lambda value: value.update(Unexpected="value")]
        for mutate in mutations:
            value = copy.deepcopy(self.prepared)
            mutate(value)
            with self.subTest(mutation=mutate), self.assertRaisesRegex(ValueError, "privacy collection"):
                self.checkpoint(value)

    def test_existing_collection_fields_preserve_types_and_values(self):
        self.track_original()
        for mutate in [lambda value: value.update(NSPrivacyCollectedDataTypes=[]),
                       lambda value: value["NSPrivacyCollectedDataTypes"][0].update(NSPrivacyCollectedDataTypeLinked=1),
                       lambda value: value.update(NSPrivacyTrackingDomains=["fixture.example"])]:
            value = copy.deepcopy(self.prepared)
            mutate(value)
            with self.subTest(mutation=mutate), self.assertRaisesRegex(ValueError, "privacy collection"):
                self.checkpoint(value)

    def test_duplicate_malformed_or_arbitrary_api_records_are_rejected(self):
        mutations = [lambda value: value[source_guard.PRIVACY_APIS].append(copy.deepcopy(value[source_guard.PRIVACY_APIS][0])),
                     lambda value: value[source_guard.PRIVACY_APIS][1].update(NSPrivacyAccessedAPITypeReasons=["CA92.1", "CA92.1"]),
                     lambda value: value[source_guard.PRIVACY_APIS][0].update(Unexpected="value"),
                     lambda value: value[source_guard.PRIVACY_APIS][0].update(NSPrivacyAccessedAPITypeReasons=["not-a-reason"]),
                     lambda value: value.update(NSPrivacyAccessedAPITypes="not-a-list")]
        for mutate in mutations:
            value = copy.deepcopy(self.prepared)
            mutate(value)
            with self.subTest(mutation=mutate), self.assertRaises(ValueError):
                self.checkpoint(value)
        duplicate_keys = plistlib.dumps(self.prepared).replace(
            b"<dict>", b"<dict><key>NSPrivacyTracking</key><true/>", 1)
        for data in [b"not a plist", plistlib.dumps([]), duplicate_keys, b"x" * (256 * 1024 + 1)]:
            self.path.write_bytes(data)
            with self.subTest(data_size=len(data)), self.assertRaises(ValueError):
                self.verify()

    def test_new_manifest_is_not_allowed_before_or_outside_pods(self):
        for stage in [None, "verify", "native-sync", "app-target-signing"]:
            with self.subTest(stage=stage), self.assertRaisesRegex(ValueError, "untracked source"):
                self.checkpoint(stage=stage)
        with self.assertRaisesRegex(ValueError, "untracked source"):
            source_guard.initialize(self.config, self.work, self.root)
        (self.root / ".git/info/exclude").write_text(self.name + "\n")
        with self.assertRaisesRegex(ValueError, "pre-existing untracked privacy"):
            source_guard.initialize(self.config, self.work, self.root)

    def test_pods_requires_expected_manifest_and_cannot_accept_neighbor_or_unrelated_source(self):
        with self.assertRaisesRegex(ValueError, "may not delete"):
            self.verify()
        self.path.write_bytes(plistlib.dumps(self.prepared))
        neighbor = self.path.with_name("Other.xcprivacy")
        neighbor.write_bytes(self.path.read_bytes())
        with self.assertRaisesRegex(ValueError, "untracked source"):
            self.verify()
        neighbor.unlink()
        for name in ["mobile/App.ts", "backend/policy.ts"]:
            target = self.root / name
            original = target.read_bytes()
            target.write_bytes(original + b"changed\n")
            with self.subTest(source=name), self.assertRaisesRegex(ValueError, "outside the authorized"):
                self.verify()
            target.write_bytes(original)

    def test_new_manifest_symlink_and_executable_are_refused(self):
        self.path.symlink_to(self.root / "mobile/App.ts")
        with self.assertRaisesRegex(ValueError, "symlinks"):
            self.verify()
        self.path.unlink()
        self.path.write_bytes(plistlib.dumps(self.prepared))
        self.path.chmod(0o755)
        with self.assertRaisesRegex(ValueError, "non-executable"):
            self.verify()

    def test_manifest_parent_symlink_is_refused_even_for_identical_bytes_inside_repo(self):
        replacement = self.root / "replacement"
        replacement.mkdir()
        (replacement / self.path.name).write_bytes(plistlib.dumps(self.prepared))
        self.path.parent.rmdir()
        self.path.parent.symlink_to(replacement, target_is_directory=True)
        (self.root / ".git/info/exclude").write_text(str(self.path.parent.relative_to(self.root)) + "\n")
        with self.assertRaisesRegex(ValueError, "symlinks"):
            self.verify()

    def test_generated_manifest_removal_and_mutation_are_bound_before_signing(self):
        self.checkpoint()
        record = (self.work / "source-state.json").read_bytes()
        self.path.unlink()
        with self.assertRaises(ValueError):
            source_guard.verify(self.config, self.work, self.root)
        self.path.write_bytes(plistlib.dumps({**self.prepared, "NSPrivacyTracking": True}))
        with self.assertRaises(ValueError):
            source_guard.verify(self.config, self.work, self.root)
        self.assertEqual((self.work / "source-state.json").read_bytes(), record)

    def test_tracked_manifest_parent_cannot_be_replaced_after_valid_preparation(self):
        self.track_original()
        self.checkpoint()
        replacement = self.root / "replacement"
        self.path.parent.rename(replacement)
        self.path.parent.symlink_to(replacement, target_is_directory=True)
        (self.root / ".git/info/exclude").write_text(str(self.path.parent.relative_to(self.root)) + "\n")
        with self.assertRaisesRegex(ValueError, "symlinks"):
            source_guard.verify(self.config, self.work, self.root)

    def test_every_helper_podspec_and_manifest_hash_is_enforced(self):
        for package, files in self.dependencies.items():
            for name, original in files.items():
                target = self.root / "mobile" / package / name
                target.write_bytes(original + b"changed")
                with self.subTest(input=package + "/" + name), self.assertRaisesRegex(ValueError, "reviewed dependency"):
                    self.checkpoint()
                target.write_bytes(original)

    def test_postpods_dependency_content_identity_mode_and_links_remain_in_custody(self):
        digest = self.checkpoint()
        for package, files in self.dependencies.items():
            for name, original in files.items():
                target = self.root / "mobile" / package / name
                target.write_bytes(original + b"changed after pods")
                with self.subTest(input=package + "/" + name), self.assertRaisesRegex(ValueError, "reviewed dependency"):
                    source_guard.verify(self.config, self.work, self.root)
                target.write_bytes(original)
        package = self.root / "mobile/node_modules/expo-file-system"
        metadata = package / "package.json"
        original = metadata.read_bytes()
        metadata.write_text(json.dumps({"name": "expo-file-system", "version": "58.0.14"}))
        with self.assertRaisesRegex(ValueError, "renewed source review"):
            source_guard.verify(self.config, self.work, self.root)
        metadata.write_bytes(original)
        target = package / "ios/PrivacyInfo.xcprivacy"
        target.chmod(0o755)
        with self.assertRaisesRegex(ValueError, "non-executable"):
            source_guard.verify(self.config, self.work, self.root)
        target.chmod(0o644)
        original = target.read_bytes()
        other = package / "same-bytes.xcprivacy"
        other.write_bytes(original)
        target.unlink()
        target.symlink_to(other)
        with self.assertRaisesRegex(ValueError, "symlinks"):
            source_guard.verify(self.config, self.work, self.root)
        target.unlink()
        target.write_bytes(original)
        self.assertEqual(source_guard.verify(self.config, self.work, self.root), digest)

    def test_each_dependency_name_version_and_lock_integrity_is_enforced(self):
        for package in self.dependencies:
            target = self.root / "mobile" / package / "package.json"
            original = target.read_bytes()
            for key in ["name", "version"]:
                value = json.loads(original)
                value[key] += "-changed"
                target.write_text(json.dumps(value))
                with self.subTest(package=package, key=key), self.assertRaisesRegex(ValueError, "renewed source review"):
                    self.checkpoint()
                target.write_bytes(original)
            lock = self.root / "mobile/package-lock.json"
            original = lock.read_bytes()
            value = json.loads(original)
            value["packages"][package]["integrity"] = "sha512-changed"
            lock.write_text(json.dumps(value))
            with self.assertRaisesRegex(ValueError, "renewed source review"):
                self.checkpoint()
            lock.write_bytes(original)

    def test_dependency_links_modes_and_parent_links_are_refused(self):
        package = "node_modules/expo-file-system"
        target = self.root / "mobile" / package / "ios/PrivacyInfo.xcprivacy"
        original = target.read_bytes()
        replacement = self.root / "replacement"
        replacement.mkdir()
        other = replacement / "PrivacyInfo.xcprivacy"
        other.write_bytes(original)
        target.unlink()
        target.symlink_to(other)
        with self.assertRaisesRegex(ValueError, "symlinks"):
            self.checkpoint()
        target.unlink()
        target.write_bytes(original)
        target.chmod(0o755)
        with self.assertRaisesRegex(ValueError, "non-executable"):
            self.checkpoint()
        target.chmod(0o644)
        dependency = target.parent.parent
        moved = replacement / "dependency"
        shutil.move(dependency, moved)
        dependency.symlink_to(moved, target_is_directory=True)
        with self.assertRaisesRegex(ValueError, "symlinks"):
            self.checkpoint()

    def test_privacy_contract_cannot_be_reused_for_another_product(self):
        self.contract["target"] = {**self.config, "repository": "DruHustle/other"}
        with self.assertRaisesRegex(ValueError, "does not match"):
            self.checkpoint()


if __name__ == "__main__":
    unittest.main()
