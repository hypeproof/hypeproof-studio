#!/usr/bin/env python3
"""Real JDK regression fixtures for the AAB's JAR signature boundary (no Android SDK)."""
import contextlib
import importlib.util
import io
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest
import zipfile

spec = importlib.util.spec_from_file_location('verify', Path(__file__).with_name('android-release-verify.py'))
verify = importlib.util.module_from_spec(spec)
spec.loader.exec_module(verify)


class SignatureTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.temp = tempfile.TemporaryDirectory()
        cls.addClassCleanup(cls.temp.cleanup)
        cls.root = Path(cls.temp.name)
        cls.key = cls.root / 'fixture.p12'
        cls.password = 'throwaway-fixture-only'
        env = {**os.environ, 'FIXTURE_PASSWORD': cls.password}
        for alias in ['upload', 'other']:
            subprocess.run(['keytool', '-genkeypair', '-alias', alias, '-keyalg', 'RSA',
                            '-keysize', '2048', '-validity', '3650', '-dname', 'CN=Test Fixture',
                            '-keystore', str(cls.key), '-storepass:env', 'FIXTURE_PASSWORD',
                            '-keypass:env', 'FIXTURE_PASSWORD'], env=env, check=True, capture_output=True)
        cls.signed = cls.root / 'signed.aab'
        with zipfile.ZipFile(cls.signed, 'w') as archive:
            archive.writestr('base/assets/original.txt', 'signed payload')
        subprocess.run(['jarsigner', '-keystore', str(cls.key), '-storepass:env', 'FIXTURE_PASSWORD',
                        str(cls.signed), 'upload'], env=env, check=True, capture_output=True)

    def verify(self, bundle, alias='upload'):
        with contextlib.redirect_stderr(io.StringIO()):
            verify.verify_bundle_signature(bundle, self.key, alias, self.password)

    def test_valid_self_signed_upload_key(self):
        self.verify(self.signed)

    def test_unsigned_addition_reproduces_old_gate_and_is_rejected(self):
        bundle = self.root / 'appended.aab'
        shutil.copyfile(self.signed, bundle)
        with zipfile.ZipFile(bundle, 'a') as archive:
            archive.writestr('base/assets/unsigned.txt', 'not authenticated')
        old = subprocess.run(['jarsigner', '-J-Duser.language=en', '-verify', str(bundle)],
                             text=True, capture_output=True)
        self.assertEqual(old.returncode, 0)
        self.assertIn('jar verified.', old.stdout)
        with self.assertRaises(SystemExit):
            self.verify(bundle)

    def test_modified_signed_payload_is_rejected(self):
        bundle = self.root / 'tampered.aab'
        with zipfile.ZipFile(self.signed) as source, zipfile.ZipFile(bundle, 'w') as target:
            for entry in source.infolist():
                target.writestr(entry, b'changed' if entry.filename == 'base/assets/original.txt'
                                else source.read(entry.filename))
        with self.assertRaises(SystemExit):
            self.verify(bundle)

    def test_other_trusted_alias_is_rejected(self):
        with self.assertRaises(SystemExit):
            self.verify(self.signed, 'other')


if __name__ == '__main__':
    unittest.main()
