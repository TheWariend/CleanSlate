#!/usr/bin/env python3
"""Build the native host against a pinned, precompiled CEF distribution."""

import argparse
import hashlib
import json
import os
from pathlib import Path
import platform
import plistlib
import shutil
import subprocess
import tarfile
import urllib.parse
import urllib.request

ROOT = Path(__file__).resolve().parent
CACHE = ROOT / ".cache"
APP_NAME = "CleanSlate Browser"
BUNDLE_ID = "com.thewariend.cleanslate.browser"


def run(*args):
    subprocess.run([str(arg) for arg in args], check=True)


def fetch_sdk(offline=False):
    manifest = json.loads((ROOT / "cef.json").read_text())
    machine = {"arm64": "macosarm64", "x86_64": "macosx64"}.get(platform.machine())
    if platform.system() != "Darwin" or machine not in manifest["platforms"]:
        raise SystemExit("A pinned CEF package is currently available for Apple Silicon Macs only.")
    package = manifest["platforms"][machine]
    downloads = CACHE / "downloads"
    downloads.mkdir(parents=True, exist_ok=True)
    archive = downloads / package["archive"]
    # Reuse an interrupted/manual download only after validating the same pin.
    partial = downloads / "cef-macosarm64.tar.bz2.partial"
    if not archive.exists() and partial.exists():
        if hashlib.sha256(partial.read_bytes()).hexdigest() == package["sha256"]:
            partial.replace(archive)
    if not archive.exists():
        if offline:
            raise SystemExit("The pinned CEF archive is not cached. Run without --offline once.")
        if shutil.disk_usage(CACHE).free < 3 * 1024**3:
            raise SystemExit("At least 3 GiB free is required for the CEF SDK and native host.")
        url = "https://cef-builds.spotifycdn.com/" + urllib.parse.quote(package["archive"])
        print(f"Downloading prebuilt CEF ({package['size'] // 1024**2} MiB)", flush=True)
        temporary = archive.with_suffix(".partial")
        with urllib.request.urlopen(url, timeout=60) as source, temporary.open("wb") as output:
            shutil.copyfileobj(source, output)
        temporary.replace(archive)
    digest = hashlib.sha256(archive.read_bytes()).hexdigest()
    if digest != package["sha256"]:
        raise SystemExit("CEF archive checksum mismatch. Remove the cached archive and retry.")
    sdk = CACHE / "cef" / package["archive"].removesuffix(".tar.bz2")
    if not (sdk / "include" / "cef_version.h").exists():
        sdk.parent.mkdir(parents=True, exist_ok=True)
        with tarfile.open(archive) as source:
            for item in source.getmembers():
                target = (sdk.parent / item.name).resolve()
                if not target.is_relative_to(sdk.parent.resolve()):
                    raise SystemExit("Unsafe path in CEF archive")
                if item.issym() or item.islnk():
                    link = (target.parent / item.linkname).resolve()
                    if not link.is_relative_to(sdk.parent.resolve()):
                        raise SystemExit("Unsafe symlink in CEF archive")
            source.extractall(sdk.parent)
    return sdk, manifest


def make_bundle(build, sdk, manifest):
    bundle = build / f"{APP_NAME}.app"
    contents = bundle / "Contents"
    for directory in ["MacOS", "Frameworks", "Resources"]:
        (contents / directory).mkdir(parents=True, exist_ok=True)
    info = {
        "CFBundleDevelopmentRegion": "en",
        "CFBundleIdentifier": BUNDLE_ID,
        "CFBundleName": "CleanSlate",
        "CFBundleDisplayName": "CleanSlate",
        "CFBundleExecutable": APP_NAME,
        "CFBundlePackageType": "APPL",
        "CFBundleVersion": "1.0.0",
        "CFBundleShortVersionString": "1.0.0",
        "CFBundleIconFile": "CleanSlate.icns",
        "NSPrincipalClass": "CleanSlateBrowserApplication",
        "NSHighResolutionCapable": True,
        "NSSupportsAutomaticGraphicsSwitching": True,
        "LSMinimumSystemVersion": "14.5",
        "NSCameraUsageDescription": "Websites can request access to your camera.",
        "NSMicrophoneUsageDescription": "Websites can request access to your microphone.",
        "NSBluetoothAlwaysUsageDescription": "Websites can request access to Bluetooth devices.",
        "NSLocationWhenInUseUsageDescription": "Websites can request access to your location.",
    }
    (contents / "Info.plist").write_bytes(plistlib.dumps(info))
    shutil.copy2(build / "cleanslate_browser", contents / "MacOS" / APP_NAME)
    framework = "Chromium Embedded Framework.framework"
    destination = contents / "Frameworks" / framework
    if not destination.exists():
        shutil.copytree(sdk / "Release" / framework, destination, symlinks=True)
    icon = ROOT.parent / "vscode-fork/resources/darwin/CleanSlate.icns"
    shutil.copy2(icon, contents / "Resources" / "CleanSlate.icns")
    shutil.copy2(sdk / "LICENSE.txt", contents / "Resources" / "CEF-LICENSE.txt")
    (contents / "Resources" / "engine.json").write_text(json.dumps(manifest, indent=2) + "\n")
    for suffix, identifier in [("", "helper"), (" (Alerts)", "helper.alerts"),
                               (" (GPU)", "helper.gpu"), (" (Plugin)", "helper.plugin"),
                               (" (Renderer)", "helper.renderer")]:
        name = f"{APP_NAME} Helper{suffix}"
        helper = contents / "Frameworks" / f"{name}.app" / "Contents"
        (helper / "MacOS").mkdir(parents=True, exist_ok=True)
        helper_info = {**info, "CFBundleIdentifier": f"{BUNDLE_ID}.{identifier}",
                       "CFBundleExecutable": name, "CFBundleName": name,
                       "LSUIElement": True, "NSPrincipalClass": "NSApplication"}
        (helper / "Info.plist").write_bytes(plistlib.dumps(helper_info))
        shutil.copy2(build / "cleanslate_browser_helper", helper / "MacOS" / name)
    entitlements = build / "entitlements.plist"
    identity = os.environ.get("CLEANSLATE_SIGN_IDENTITY", "-")
    capabilities = {"com.apple.security.cs.allow-jit": True}
    if identity == "-":
        # Ad-hoc signatures have no Team ID. Hardened Runtime otherwise rejects
        # the bundled framework even when every nested signature is ad-hoc.
        # Developer ID release builds retain normal library validation.
        capabilities["com.apple.security.cs.disable-library-validation"] = True
    entitlements.write_bytes(plistlib.dumps(capabilities))
    # Local development signing. Release packaging can replace this identity.
    run("codesign", "--force", "--deep", "--sign", identity,
        "--options", "runtime", "--entitlements", entitlements, bundle)
    run("codesign", "--verify", "--deep", "--strict", bundle)
    return bundle


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--offline", action="store_true")
    parser.add_argument("--stage", type=Path, help="Stage inside a built CleanSlate.app")
    options = parser.parse_args()
    sdk, manifest = fetch_sdk(options.offline)
    cmake = shutil.which("cmake")
    if not cmake:
        candidate = CACHE / "tools/cmake/data/bin/cmake"
        if candidate.is_file():
            cmake = str(candidate)
    if not cmake:
        raise SystemExit("Install CMake 3.21 or later, then rerun this command.")
    build = CACHE / "build"
    run(cmake, "-S", ROOT, "-B", build, f"-DCEF_ROOT={sdk}",
        "-DCMAKE_BUILD_TYPE=Release", "-DPROJECT_ARCH=arm64", "-DCMAKE_OSX_ARCHITECTURES=arm64",
        "-DUSE_SANDBOX=ON")
    run(cmake, "--build", build, "--parallel", min(os.cpu_count() or 2, 4))
    bundle = make_bundle(build, sdk, manifest)
    if options.stage:
        app = options.stage.resolve()
        if app.suffix != ".app" or not (app / "Contents/Info.plist").is_file():
            raise SystemExit("--stage must point to an existing CleanSlate.app")
        destination = app / "Contents/Frameworks" / bundle.name
        if destination.exists():
            shutil.rmtree(destination)
        shutil.copytree(bundle, destination, symlinks=True)
        print(f"Staged native browser: {destination}")
    print(f"Native browser: {bundle}")


if __name__ == "__main__":
    main()
