import importlib.util
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
spec = importlib.util.spec_from_file_location('budget', Path(__file__).with_name('check-artifact-budget.py'))
budget = importlib.util.module_from_spec(spec)
spec.loader.exec_module(budget)
class BudgetTests(unittest.TestCase):
    def test_payload_boundary_and_preservation(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory).resolve()
            item = root / 'evidence.bin'
            item.write_bytes(b'evidence')
            count, size = budget.check([root, item, root / 'missing'])
            self.assertEqual(count, 1)
            self.assertEqual(budget.check([root], max_bytes=size), (count, size))
            with self.assertRaises(ValueError):
                budget.check([root], max_bytes=size - 1)
            self.assertEqual(item.read_bytes(), b'evidence')
    def test_hidden_files_and_count(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory).resolve()
            (root / '.hidden').write_text('included')
            (root / 'visible').write_text('included')
            self.assertEqual(budget.check([root])[0], 2)
            with self.assertRaises(ValueError):
                budget.check([root], max_files=1)
    def test_symlink_and_parent_rejected(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory).resolve()
            target = root / 'target'
            target.mkdir()
            (target / 'item').write_text('untouched')
            link = root / 'link'
            link.symlink_to(target, target_is_directory=True)
            for path in [link, link / 'item']:
                with self.assertRaises(ValueError):
                    budget.check([path])
            self.assertEqual((target / 'item').read_text(), 'untouched')
    def test_upload_command_handles_hidden_duplicate_and_link(self):
        script = Path(__file__).with_name('check-artifact-budget.py')
        def run(*args):
            return subprocess.run([sys.executable, script, *args], text=True,
                                  capture_output=True, timeout=10)
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory).resolve()
            item = root / '.증거'
            item.write_bytes(b'evidence')
            count, size = budget.check([root, item])
            done = run(root, item, root / 'missing')
            self.assertEqual(done.returncode, 0, done.stderr)
            self.assertIn(f'{count} files, {size} accounted bytes', done.stdout)
            link = root / 'link'
            link.symlink_to(item)
            denied = run(root)
            self.assertEqual(denied.returncode, 1, denied.stderr)
            self.assertIn('symlink evidence path', denied.stderr)
            self.assertEqual(item.read_bytes(), b'evidence')

if __name__ == '__main__':
    unittest.main()
