#!/usr/bin/env python3
"""Native release acceptance; requires macOS, a release built from this checkout,
and Accessibility permission for the test runner. Run explicitly with:
HPS_ABOUT_TEST_APP=/path/to/Studio.app HPS_ABOUT_EXPECTED_VERSION=2026.1029.0 \
HPS_ABOUT_EXPECTED_DATE=2026-10-29 python3 extensions/hypeproof-chat/test/mac-about-release.e2e.py

The expected date comes from the release build record, not product.json.
Offline packaging cases live in mac-build-date.test.mjs. This check launches the
actual release, clicks its Korean app menu and reads the native dialog's visible
accessibility text; no reconstructed About template or source-text assertions.
"""
import json
import os
from pathlib import Path
import plistlib
import subprocess
import sys
import tempfile
import time
import unittest


class MacReleaseAbout(unittest.TestCase):
    def test_release_about_menu_shows_studio_version_and_build_date(self):
        self.assertEqual(sys.platform, "darwin", "requires the macOS release test host")
        app = Path(os.environ["HPS_ABOUT_TEST_APP"]).resolve()
        expected_version = os.environ["HPS_ABOUT_EXPECTED_VERSION"]
        expected_date = os.environ["HPS_ABOUT_EXPECTED_DATE"]
        self.assertNotEqual(expected_date, "2026-04-15", "use the Studio release build date")
        product = json.loads((app / "Contents/Resources/app/product.json").read_text())
        self.assertEqual(product["version"], expected_version)
        self.assertEqual(product["date"][:10], expected_date)
        with (app / "Contents/Info.plist").open("rb") as file:
            executable = plistlib.load(file)["CFBundleExecutable"]
        with tempfile.TemporaryDirectory(prefix="studio-about-release-") as profile:
            process = subprocess.Popen([
                str(app / "Contents/MacOS" / executable),
                "--user-data-dir", profile, "--locale=ko", "--skip-welcome",
                "--skip-release-notes", "--disable-updates",
            ], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            try:
                # macOS app menu item -> workbench.action.showAboutDialog.
                # Observe native static text after the real menu action completes.
                script = r'''on run argv
    set appPid to (item 1 of argv) as integer
    tell application "System Events"
        repeat 120 times
            if exists (first application process whose unix id is appPid) then
                tell (first application process whose unix id is appPid)
                    set frontmost to true
                    if exists menu item "하이프루프 스튜디오 정보" of menu 1 of menu bar item 2 of menu bar 1 then
                        click menu item "하이프루프 스튜디오 정보" of menu 1 of menu bar item 2 of menu bar 1
                        exit repeat
                    end if
                end tell
            end if
            delay 0.5
        end repeat
        tell (first application process whose unix id is appPid)
            repeat 60 times
                set visibleText to ""
                repeat with w in windows
                    repeat with element in (entire contents of w)
                        try
                            if role of element is "AXStaticText" then
                                set visibleText to visibleText & (value of element as text) & linefeed
                            end if
                        end try
                    end repeat
                end repeat
                if visibleText contains "버전:" and visibleText contains "날짜:" then return visibleText
                delay 0.5
            end repeat
        end tell
    end tell
    error "Studio About dialog did not become visible"
end run'''
                result = subprocess.run(
                    ["osascript", "-", str(process.pid)], input=script,
                    text=True, capture_output=True, timeout=100, check=True,
                )
                self.assertIn("버전: " + expected_version, result.stdout)
                self.assertIn("날짜: " + expected_date, result.stdout)
                self.assertNotIn("날짜: 2026-04-15", result.stdout)
            finally:
                process.terminate()
                try:
                    process.wait(timeout=15)
                except subprocess.TimeoutExpired:
                    process.kill()
                    process.wait(timeout=5)


if __name__ == "__main__":
    unittest.main(verbosity=2)
