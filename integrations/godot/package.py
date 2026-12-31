#!/usr/bin/env python3
"""Package the addon with the already-built shared SDK. Never downloads or runs Godot."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import tempfile
import zipfile

ROOT = Path(__file__).resolve().parents[2]


def output_dir():
    output = ROOT / "outputs"
    drive = Path("/Volumes/LaCie")
    mounted = drive.is_mount() and os.access(drive, os.W_OK)
    if output.is_symlink() and str(output.resolve()).startswith(str(drive)) and not mounted:
        output = ROOT / "outputs-local"
    elif output.is_symlink() and not str(output.resolve()).startswith(str(drive / "Codex/Outputs")):
        output = ROOT / "outputs-local"
    elif not output.exists() and not output.is_symlink() and mounted:
        target = drive / "Codex/Outputs/Projects" / (ROOT.name + "-native-packages")
        target.mkdir(parents=True, exist_ok=True)
        output.symlink_to(target, target_is_directory=True)
    output.mkdir(parents=True, exist_ok=True)
    return output


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, help="Existing authorized output directory")
    args = parser.parse_args()
    sdk = ROOT / "packages/sdk/dist/opengame-global.js"
    if not sdk.is_file():
        parser.error("Build packages/sdk first; dist/opengame-global.js is missing.")
    notice = sdk.with_name(sdk.name + ".LEGAL.txt")
    if not notice.is_file() or notice.stat().st_size == 0:
        parser.error("Required dist/opengame-global.js.LEGAL.txt is missing or empty; rebuild packages/sdk before packaging.")
    # Snapshot the pair so receipts describe the exact bytes included below.
    sdk_bytes, notice_bytes = sdk.read_bytes(), notice.read_bytes()
    if not notice_bytes.strip():
        parser.error("Required SDK .LEGAL.txt companion is empty; rebuild before packaging.")
    build_receipt = sdk.parent / "engine-package-build.json"
    receipt_bytes = build_receipt.read_bytes() if build_receipt.is_file() else None
    if receipt_bytes is not None:
        receipt = json.loads(receipt_bytes)
        artifacts = {item["path"]: item for item in receipt["artifacts"]}
        for name, data in ((sdk.name, sdk_bytes), (notice.name, notice_bytes)):
            expected = artifacts.get(name, {})
            if expected.get("sha256") != hashlib.sha256(data).hexdigest() or expected.get("bytes") != len(data):
                parser.error("SDK build receipt does not match the script/notice pair; rebuild before packaging.")
    destination = args.output or output_dir()
    if str(destination.resolve()).startswith("/Volumes/LaCie/") and not Path("/Volumes/LaCie").is_mount():
        parser.error("LaCie is not mounted; omit --output to use the local fallback.")
    destination.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="opengame-godot-") as temporary:
        stage = Path(temporary) / "addons/opengame"
        shutil.copytree(Path(__file__).parent / "addons/opengame", stage)
        exported = "opengame-bridge.js"
        (stage / exported).write_bytes(sdk_bytes)
        (stage / (exported + ".LEGAL.txt")).write_bytes(notice_bytes)
        record = {
            "file": exported, "sha256": hashlib.sha256(sdk_bytes).hexdigest(),
            "sdkVersion": json.loads((ROOT / "packages/sdk/package.json").read_text())["version"],
            "notice": {"file": exported + ".LEGAL.txt", "sha256": hashlib.sha256(notice_bytes).hexdigest()},
        }
        if receipt_bytes is not None:
            (stage / "sdk").mkdir(exist_ok=True)
            (stage / "sdk/engine-package-build.json").write_bytes(receipt_bytes)
            record["sdkBuildReceipt"] = {"file": "sdk/engine-package-build.json", "sha256": hashlib.sha256(receipt_bytes).hexdigest()}
        (stage / "sdk-artifact.json").write_text(json.dumps(record, indent=2) + "\n")
        archive = Path(temporary) / "opengame-godot-0.1.0.zip"
        with zipfile.ZipFile(archive, "w", zipfile.ZIP_DEFLATED) as bundle:
            for item in sorted(stage.rglob("*")):
                if item.is_file():
                    bundle.write(item, item.relative_to(Path(temporary)))
        result = destination / archive.name
        shutil.copyfile(archive, result)
        if hashlib.sha256(result.read_bytes()).digest() != hashlib.sha256(archive.read_bytes()).digest():
            raise RuntimeError("Output copy verification failed")
    print(result)


if __name__ == "__main__":
    main()
