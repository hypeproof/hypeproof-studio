#!/usr/bin/env python3
"""Exercise distribution changes against the same generated product.json."""
import json, os, subprocess, tempfile, unittest
from pathlib import Path
SCRIPT = Path(__file__).with_name('apply-product-overrides.sh')
class DistributionTests(unittest.TestCase):
    def test_mas_to_direct_and_unset(self):
        with tempfile.TemporaryDirectory() as tmp:
            product = Path(tmp) / 'product.json'
            product.write_text('{"customSentinel": "preserve"}')
            env = {**os.environ, 'PRODUCT_JSON': str(product), 'HPS_VERSION': '1.2.3'}
            for key in ['NAME_SHORT','NAME_LONG','APPLICATION_NAME','DATA_FOLDER_NAME','DARWIN_BUNDLE_ID','URL_PROTOCOL','WIN32_DIR_NAME','WIN32_NAME_VERSION','WIN32_MUTEX_NAME','WIN32_APP_USER_MODEL_ID','WIN32_REG_VALUE_NAME']:
                env['HPS_' + key] = 'fixture'
            def apply(distribution):
                local = dict(env)
                local.pop('HPS_DISTRIBUTION', None)
                if distribution is not None: local['HPS_DISTRIBUTION'] = distribution
                subprocess.run(['bash', str(SCRIPT)], env=local, check=True, capture_output=True)
                return json.loads(product.read_text())
            baseline = apply('direct')
            self.assertNotIn('hpsDistribution', baseline)
            for direct in ['direct', None]:
                self.assertEqual(apply('mas')['hpsDistribution'], 'mas')
                self.assertEqual(apply(direct), baseline)
            self.assertEqual(apply('direct'), baseline)
if __name__ == '__main__': unittest.main()
