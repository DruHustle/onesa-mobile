"""Bind packaging to tracked source and narrowly scoped native preparation edits."""
import hashlib
import json
import os
import plistlib
import re
import stat
import subprocess
from pathlib import Path

# This product's CocoaPods transformation is tied to the exact reviewed npm
# packages, resource-bundle podspecs and manifests, including Expo FileSystem.
# Updating dependencies requires reviewing privacy-inputs.json as well.
PRIVACY_APIS = "NSPrivacyAccessedAPITypes"


def require(condition, message):
    if not condition:
        raise ValueError(message)


def git(root, *args):
    result = subprocess.run(["git", *args], cwd=root, capture_output=True,
                            check=False, timeout=180)
    require(result.returncode == 0, "Source verification could not read Git state")
    return result.stdout


def generated_path(config, path):
    mobile = config["mobilePath"] + "/"
    if config.get("generatedNative") and any(path.startswith(mobile + platform + "/") for platform in ("android", "ios")):
        return True
    # CocoaPods creates these inputs in repositories that do not commit them.
    return path == mobile + "ios/Podfile.lock" or path.startswith(mobile + "ios/" + config["scheme"] + ".xcworkspace/")



def app_info_path(config):
    if config["framework"] == "capacitor":
        return config["mobilePath"] + "/ios/App/App/Info.plist"
    return config["mobilePath"] + "/ios/" + config["scheme"] + "/Info.plist"


def validate_info_plist_normalization(config, root, expected, actual, path):
    before, after = expected["files"].get(path), actual["files"].get(path)
    require(before and after and before["mode"] == after["mode"] == "100644",
            "CocoaPods may not delete, replace or change the app Info.plist mode")
    try:
        original = plistlib.loads(git(root, "show", expected["sourceSha"] + ":" + path))
        prepared = plistlib.loads((root / path).read_bytes())
    except (ValueError, TypeError, OverflowError, plistlib.InvalidFileException):
        raise ValueError("App Info.plist normalization produced an invalid plist") from None
    require(plistlib.dumps(original, fmt=plistlib.FMT_BINARY, sort_keys=True)
            == plistlib.dumps(prepared, fmt=plistlib.FMT_BINARY, sort_keys=True),
            "CocoaPods may only normalize app Info.plist serialization")


def privacy_path(config):
    if config["framework"] == "expo":
        return config["mobilePath"] + "/ios/" + config["scheme"] + "/PrivacyInfo.xcprivacy"
    return None


def privacy_plist(data):
    require(0 < len(data) <= 256 * 1024, "Privacy manifest exceeds review bounds")
    class UniqueKeys(dict):
        def __setitem__(self, key, value):
            require(key not in self, "Privacy manifest contains duplicate dictionary keys")
            super().__setitem__(key, value)
    try:
        value = plistlib.loads(data, dict_type=UniqueKeys)
    except (ValueError, TypeError, OverflowError, plistlib.InvalidFileException):
        raise ValueError("Privacy manifest is not a valid plist") from None
    require(isinstance(value, dict), "Privacy manifest must be a dictionary")
    return value


def privacy_apis(value):
    entries = value.get(PRIVACY_APIS, [])
    require(isinstance(entries, list) and len(entries) <= 50, "Invalid privacy API declarations")
    result = {}
    for entry in entries:
        require(isinstance(entry, dict)
                and set(entry) == {"NSPrivacyAccessedAPIType", "NSPrivacyAccessedAPITypeReasons"},
                "Unexpected privacy API record fields")
        kind, reasons = entry["NSPrivacyAccessedAPIType"], entry["NSPrivacyAccessedAPITypeReasons"]
        require(isinstance(kind, str) and re.fullmatch(r"NSPrivacyAccessedAPICategory[A-Za-z0-9]+", kind)
                and kind not in result, "Invalid or duplicate privacy API type")
        require(isinstance(reasons, list) and 0 < len(reasons) <= 100
                and all(isinstance(reason, str) and re.fullmatch(r"[A-Z0-9]{4}\.[1-9][0-9]*", reason) for reason in reasons)
                and len(set(reasons)) == len(reasons), "Invalid or duplicate privacy API reason")
        result[kind] = set(reasons)
    return result


def regular_privacy_file(root, name):
    """Do not follow dependency or manifest links, including parent directories."""
    relative = Path(name)
    require(not relative.is_absolute() and ".." not in relative.parts, "Invalid privacy input path")
    target = root
    for part in relative.parts:
        target = target / part
        require(not target.is_symlink(), "Privacy input must not contain symlinks")
    require(target.is_file() and not target.stat().st_mode & 0o111,
            "Privacy input must be a regular non-executable file")
    return target


def load_privacy_inputs():
    return json.loads(Path(__file__).with_name("privacy-inputs.json").read_text())


def reviewed_privacy_inputs(config, root):
    contract = load_privacy_inputs()
    require(contract.get("schema") == 1
            and all(config.get(key) == value for key, value in contract["target"].items()),
            "Privacy aggregation contract does not match this native product")
    lockfile = regular_privacy_file(root, config["mobilePath"] + "/package-lock.json")
    locked = json.loads(lockfile.read_text()).get("packages", {})
    required, evidence = {}, []
    for package, pin in contract["packages"].items():
        metadata = regular_privacy_file(root, config["mobilePath"] + "/" + package + "/package.json")
        installed = json.loads(metadata.read_text())
        require(locked.get(package, {}).get("version") == installed.get("version") == pin["version"]
                and installed.get("name") == pin["name"]
                and locked.get(package, {}).get("integrity") == pin["integrity"],
                "Privacy aggregation inputs need renewed source review: " + package)
        inputs = []
        for name, expected_hash in pin["files"].items():
            target = regular_privacy_file(root, config["mobilePath"] + "/" + package + "/" + name)
            data = target.read_bytes()
            require(hashlib.sha256(data).hexdigest() == expected_hash,
                    "Privacy aggregation input differs from the reviewed dependency: " + package + "/" + name)
            inputs.append({"path": name, "sha256": expected_hash})
            if name.endswith(".xcprivacy"):
                for kind, reasons in privacy_apis(privacy_plist(data)).items():
                    required.setdefault(kind, set()).update(reasons)
        evidence.append({"package": package, "version": pin["version"], "integrity": pin["integrity"], "inputs": inputs})
    return required, evidence


def validate_privacy_aggregation(config, root, expected, actual, path):
    before, after = expected["files"].get(path), actual["files"].get(path)
    require(after and after["mode"] == "100644" and (before is None or before["mode"] == "100644"),
            "Privacy preparation may not delete, replace or change the manifest mode")
    prepared = privacy_plist(regular_privacy_file(root, path).read_bytes())
    if path not in expected["files"] or path in expected.get("generatedPrivacy", []):
        # This is precisely the pinned RN helper's existing no-manifest default.
        # It is not a new assertion about the app's collection or store labels.
        original = {"NSPrivacyCollectedDataTypes": [], "NSPrivacyTracking": False}
    else:
        original = privacy_plist(git(root, "show", expected["sourceSha"] + ":" + path))
    # Binary normalization preserves bool versus int and every non-API value.
    def unchanged(value):
        return plistlib.dumps({key: item for key, item in value.items() if key != PRIVACY_APIS},
                              fmt=plistlib.FMT_BINARY, sort_keys=True)
    require(unchanged(original) == unchanged(prepared),
            "CocoaPods may not change app privacy collection, tracking or other declarations")
    required, inputs = reviewed_privacy_inputs(config, root)
    for kind, reasons in privacy_apis(original).items():
        required.setdefault(kind, set()).update(reasons)
    require(privacy_apis(prepared) == required,
            "Prepared privacy API reasons must preserve existing declarations and equal the reviewed aggregation")
    return {"packages": inputs, "apiTypes": sorted(required)}


def snapshot(config, root, *, generated_privacy=()):
    source = git(root, "rev-parse", "HEAD").decode().strip()
    require(not git(root, "diff", "--cached", "--name-only", "-z").strip(), "Git index changed during packaging")
    untracked = git(root, "ls-files", "--others", "--exclude-standard", "-z").decode().split("\0")
    require(all(not path or generated_path(config, path) or path in generated_privacy for path in untracked),
            "Unexpected untracked source appeared during packaging")
    files = {}
    for entry in git(root, "ls-tree", "-r", "-z", "HEAD").split(b"\0"):
        if not entry:
            continue
        metadata, encoded_path = entry.split(b"\t", 1)
        mode, kind, _ = metadata.decode().split()
        path = encoded_path.decode()
        require(kind == "blob" and mode in {"100644", "100755", "120000"}, "Unsupported source tree entry")
        target = root / path
        if path == privacy_path(config) and (target.exists() or target.is_symlink()):
            regular_privacy_file(root, path)
        if not target.exists() and not target.is_symlink():
            files[path] = None
        elif target.is_symlink():
            files[path] = {"mode": "120000", "sha256": hashlib.sha256(os.fsencode(os.readlink(target))).hexdigest()}
        else:
            require(target.is_file(), "Tracked source changed file type")
            actual_mode = "100755" if target.stat().st_mode & stat.S_IXUSR else "100644"
            with target.open("rb") as stream:
                files[path] = {"mode": actual_mode, "sha256": hashlib.file_digest(stream, "sha256").hexdigest()}
    for name in generated_privacy:
        require(name == privacy_path(config), "Unexpected generated privacy path")
        require(name not in files, "Generated privacy input overlaps tracked source")
        target = root / name
        if not target.exists() and not target.is_symlink():
            files[name] = None
        else:
            target = regular_privacy_file(root, name)
            files[name] = {"mode": "100644", "sha256": hashlib.sha256(target.read_bytes()).hexdigest()}
    return {"schema": 1, "sourceSha": source, "files": files}


def initialize(config, work, root):
    require(not git(root, "diff", "HEAD", "--name-only", "-z").strip(), "Tracked source is not clean")
    value = snapshot(config, root)
    privacy = privacy_path(config)
    if privacy and privacy not in value["files"]:
        target = root / privacy
        require(not target.exists() and not target.is_symlink(),
                "Unexpected pre-existing untracked privacy manifest")
    value["transforms"] = []
    value["generatedPrivacy"] = []
    (work / "source-state.json").write_text(json.dumps(value, sort_keys=True) + "\n")


def verify(config, work, root, *, stage=None, allowed=()):
    path = work / "source-state.json"
    expected = json.loads(path.read_text())
    # Pod privacy files remain build inputs in dependency resource bundles.
    # Keep their pinned content, identities, modes and paths in custody through
    # archive/sign/upload, even though node_modules itself is Git-ignored.
    privacy_recorded = any("privacyAggregation" in transform for transform in expected.get("transforms", []))
    if privacy_recorded:
        reviewed_privacy_inputs(config, root)
    privacy = privacy_path(config)
    generated = expected.get("generatedPrivacy", [])
    require(generated in ([], [privacy]) and (not generated or privacy is not None),
            "Unexpected generated privacy state")
    generated = list(generated)
    new_privacy = stage == "pods" and privacy in allowed and privacy not in expected.get("files", {})
    if new_privacy:
        generated.append(privacy)
    actual = snapshot(config, root, generated_privacy=generated)
    added = set(actual["files"]) - set(expected.get("files", {}))
    require(expected.get("schema") == 1 and expected.get("sourceSha") == actual["sourceSha"]
            and set(expected.get("files", {})) <= set(actual["files"])
            and added == ({privacy} if new_privacy else set()), "Prepared source identity changed")
    changed = {name for name, value in actual["files"].items()
               if name not in expected["files"] or value != expected["files"][name]}
    info = app_info_path(config)
    if info in changed and stage == "pods":
        require(info in allowed,
                "App Info.plist normalization is not authorized at this CocoaPods checkpoint")
        validate_info_plist_normalization(config, root, expected, actual, info)
    privacy_evidence = None
    if privacy in changed or (privacy is not None and stage == "pods"):
        require(stage == "pods" and privacy in allowed, "Privacy aggregation is permitted only at the CocoaPods checkpoint")
        privacy_evidence = validate_privacy_aggregation(config, root, expected, actual, privacy)
    require(changed <= set(allowed), "Source changed outside the authorized native preparation: " + ", ".join(sorted(changed - set(allowed))[:8]))
    if changed or (privacy_evidence is not None and not privacy_recorded):
        require(stage, "Source mutation requires a named native preparation step")
        expected["files"] = actual["files"]
        expected["generatedPrivacy"] = generated
        transform = {"stage": stage, "paths": sorted(changed)}
        if privacy_evidence is not None:
            transform["privacyAggregation"] = privacy_evidence
        expected["transforms"].append(transform)
        path.write_text(json.dumps(expected, sort_keys=True) + "\n")
    return hashlib.sha256(path.read_bytes()).hexdigest()


def project_path(config):
    target = "App/App.xcodeproj" if config["framework"] == "capacitor" else config["scheme"] + ".xcodeproj"
    return config["mobilePath"] + "/ios/" + target + "/project.pbxproj"


def preparation_paths(config, platform, stage):
    mobile = config["mobilePath"] + "/"
    if stage == "native-sync":
        if config["framework"] == "capacitor":
            return ([mobile + "android/app/capacitor.build.gradle", mobile + "android/capacitor.settings.gradle"]
                    if platform == "android" else [mobile + "ios/App/CapApp-SPM/Package.swift"])
        # Drone's existing generator replaces exactly its tracked placeholder.
        return [mobile + platform + "/README.md"] if config.get("generatedNative") else []
    if stage == "pods":
        require(platform == "ios", "CocoaPods preparation applies only to iOS")
        paths = [project_path(config), mobile + "ios/Podfile.lock",
                 mobile + "ios/" + config["scheme"] + ".xcworkspace/contents.xcworkspacedata",
                 app_info_path(config)]
        if privacy_path(config):
            paths.append(privacy_path(config))
        return paths
    require(stage == "verify", "Unknown native preparation checkpoint")
    return []


if __name__ == "__main__":
    root = Path(__file__).resolve().parents[2]
    config = json.loads((root / ".github/mobile-release.json").read_text())
    required, packages = reviewed_privacy_inputs(config, root)
    print(json.dumps({"privacyPackages": len(packages),
                      "pinnedFiles": sum(len(package["inputs"]) for package in packages),
                      "requiredAPIs": {kind: sorted(reasons) for kind, reasons in sorted(required.items())}}, sort_keys=True))
