"""Unrun regression sources for both legacy native packagers; no engine is invoked."""
import contextlib
import hashlib
import importlib.util
import io
import json
from pathlib import Path
import sys
import tarfile
import tempfile
import unittest
from unittest.mock import patch
import zipfile

ROOT = Path(__file__).resolve().parents[3]
SDK = b"/* exact SDK fixture */\n"
NOTICE = "Upstream notice\r\nCopyright \u00a9 owner\r\n".encode("utf-8")


class PackageNoticeTests(unittest.TestCase):
    def package(self, engine, notice=NOTICE, mismatched_receipt=False):
        specification = importlib.util.spec_from_file_location("native_package_" + engine, ROOT / "integrations" / engine / "package.py")
        module = importlib.util.module_from_spec(specification)
        specification.loader.exec_module(module)
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            dist = root / "packages/sdk/dist"
            dist.mkdir(parents=True)
            (dist.parent / "package.json").write_text('{"version":"0.1.0"}')
            (dist / "opengame-global.js").write_bytes(SDK)
            if notice is not None:
                (dist / "opengame-global.js.LEGAL.txt").write_bytes(notice)
            receipt = json.dumps({"artifacts": [
                {"path": name, "bytes": len(data), "sha256": hashlib.sha256(data).hexdigest()}
                for name, data in (("opengame-global.js", SDK), ("opengame-global.js.LEGAL.txt", NOTICE))
            ]}).encode()
            if mismatched_receipt:
                receipt = receipt.replace(hashlib.sha256(SDK).hexdigest().encode(), b"0" * 64)
            (dist / "engine-package-build.json").write_bytes(receipt)
            destination = root / "result"
            with patch.object(module, "ROOT", root), patch.object(sys, "argv", ["package.py", "--output", str(destination)]):
                with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
                    if notice is None or not notice.strip() or mismatched_receipt:
                        with self.assertRaises(SystemExit):
                            module.main()
                        self.assertFalse(destination.exists())
                        return
                    module.main()
            archive = next(destination.iterdir())
            if engine == "unity":
                with tarfile.open(archive) as package:
                    files = {entry.name: package.extractfile(entry).read() for entry in package if entry.isfile()}
                prefix, exported = "package/", "WebGLTemplates~/OpenGame/opengame-bridge.js"
            else:
                with zipfile.ZipFile(archive) as package:
                    files = {name: package.read(name) for name in package.namelist()}
                prefix, exported = "addons/opengame/", "opengame-bridge.js"
            self.assertEqual(files[prefix + exported], SDK)
            self.assertEqual(files[prefix + exported + ".LEGAL.txt"], NOTICE)
            self.assertEqual(files[prefix + "sdk/engine-package-build.json"], receipt)
            record = json.loads(files[prefix + "sdk-artifact.json"])
            self.assertEqual(record["notice"], {"file": exported + ".LEGAL.txt", "sha256": hashlib.sha256(NOTICE).hexdigest()})
            self.assertEqual((dist / "opengame-global.js").read_bytes(), SDK)
            self.assertEqual((dist / "opengame-global.js.LEGAL.txt").read_bytes(), NOTICE)

    def test_both_packages_retain_exact_pair_and_receipt(self):
        for engine in ("unity", "godot"):
            with self.subTest(engine=engine):
                self.package(engine)

    def test_missing_empty_and_whitespace_notice_fail_before_output(self):
        for engine in ("unity", "godot"):
            for notice in (None, b"", b" \r\n\t"):
                with self.subTest(engine=engine, notice=notice):
                    self.package(engine, notice)

    def test_existing_receipt_must_match_included_bytes(self):
        for engine in ("unity", "godot"):
            with self.subTest(engine=engine):
                self.package(engine, mismatched_receipt=True)


if __name__ == "__main__":
    unittest.main()
