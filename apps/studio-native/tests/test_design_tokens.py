"""The shared colours and sizes of the phone apps: readable, large enough to press, and the same on both."""
import copy
import importlib.util
import json
from pathlib import Path
import re
import shutil
import tempfile
import unittest

NATIVE = Path(__file__).resolve().parents[1]
SPEC = importlib.util.spec_from_file_location('design_tokens', NATIVE / 'scripts/design-tokens.py')
tool = importlib.util.module_from_spec(SPEC); SPEC.loader.exec_module(tool)
TOKENS = json.loads(tool.SOURCE.read_text(encoding='utf-8'))
SWIFT = (NATIVE / 'ios/App/StudioButtons.swift').read_text(encoding='utf-8')
JAVA_DIR = NATIVE / 'android/app/src/main/java/ai/hypeproof/studio'
JAVA = (JAVA_DIR / 'StudioButtons.java').read_text(encoding='utf-8')


class DesignTokenTest(unittest.TestCase):
    def test_the_shipped_files_match_the_source_and_every_pair_is_readable(self):
        self.assertEqual(tool.main(['--check']), 0)

    def test_the_contrast_formula_gives_the_known_values(self):
        self.assertAlmostEqual(tool.contrast('#000000', '#FFFFFF'), 21, places=2)
        self.assertAlmostEqual(tool.contrast('#767676', '#FFFFFF'), 4.54, places=2)

    def test_every_colour_that_carries_text_is_in_a_checked_pair(self):
        fronts = {pair[0] for pair in TOKENS['contrast']}
        self.assertEqual(set(TOKENS['colors']) - fronts, {'canvas', 'panel', 'raised', 'primary', 'shard'},
                         'a colour is either a surface, decoration, or needs a contrast pair')

    def test_an_unreadable_colour_or_a_small_target_is_refused(self):
        worse = copy.deepcopy(TOKENS); worse['colors']['tint']['light'] = '#B5F20F'
        self.assertTrue(any(line.startswith('tint on canvas (light)') for line in tool.problems(worse)))
        for system in ('ios', 'android'):
            worse = copy.deepcopy(TOKENS); worse['sizes']['touch_target'][system] -= 1
            self.assertEqual(tool.problems(worse), [f'touch_target {system}: below {tool.MIN_TARGET[system]}'])

    def test_a_question_that_is_not_the_largest_text_or_too_small_text_is_refused(self):
        for name, size in (('text_question', 17), ('text_opening', 26), ('text_small', 13)):
            worse = copy.deepcopy(TOKENS); worse['sizes'][name]['ios'] = size
            self.assertTrue(any(line.startswith('text sizes ios') for line in tool.problems(worse)), name)

    def test_start_page_and_conversation_have_no_text_below_the_smallest_size(self):
        ios = (NATIVE / 'ios/App/SharedConversationView.swift').read_text(encoding='utf-8')
        screen = ios[ios.index('private var navigationContent'):ios.index('private var contextSheet')] + ios[ios.index('private var status: some View'):ios.index('private var journeyDiagnostics')]
        # Caption is 12 pt and footnote 13 pt at the ordinary text size.
        self.assertEqual(re.findall(r'\.font\(\.(?:caption2?|footnote)\b', screen), [])
        android = (JAVA_DIR / 'QuestionActivity.java').read_text(encoding='utf-8')
        screen = android[android.index('private void build()'):android.index('private void resumePush()')]
        sizes = [int(size) for size in re.findall(r'\btext\((?:"[^"]*"|[\w.]+),(\d+),', screen)] + [int(size) for size in re.findall(r'setTextSize\((\d+)\)', screen)]
        self.assertGreater(len(sizes), 5)
        self.assertGreaterEqual(min(sizes), TOKENS['sizes']['text_small']['android'])

    def test_both_apps_treat_long_questions_alike(self):
        swift = (NATIVE / 'ios/Sources/StudioCore/CoachQuestion.swift').read_text(encoding='utf-8')
        java = (JAVA_DIR / 'StudioText.java').read_text(encoding='utf-8')
        for one, other in (('longest', 'LONGEST'), ('longestOpening', 'LONGEST_OPENING')):
            self.assertEqual(re.search(rf'let {one} = (\d+)', swift).group(1), re.search(rf'int {other}=(\d+);', java).group(1))

    def test_a_hand_edited_generated_file_is_refused(self):
        with tempfile.TemporaryDirectory() as folder:
            native = Path(folder)
            for name in [*tool.outputs(TOKENS), 'design/tokens.json']:
                (native / name).parent.mkdir(parents=True, exist_ok=True); shutil.copy(NATIVE / name, native / name)
            self.assertEqual(tool.main(['--check'], native), 0)
            target = native / tool.SWIFT
            target.write_text(target.read_text(encoding='utf-8').replace('0xB5F20F', '0xD5F279'), encoding='utf-8')
            self.assertEqual(tool.main(['--check'], native), 1)

    def test_both_apps_have_the_same_five_ranks_and_the_shared_smallest_target(self):
        swift = re.search(r'enum StudioButtonRank \{ case ([^}]+) \}', SWIFT).group(1)
        java = re.search(r'enum Rank \{([^}]+)\}', JAVA).group(1)
        self.assertEqual([name.strip() for name in swift.split(',')], [name.strip().lower() for name in java.split(',')])
        self.assertIn('.frame(minWidth: StudioToken.touchTarget + 1, minHeight: StudioToken.touchTarget + 1)', SWIFT)
        self.assertIn('getDimensionPixelSize(R.dimen.studio_touch_target)', JAVA)

    def test_a_system_button_filled_with_the_accent_names_its_own_label_colour(self):
        # The system writes white on such a button, which nobody can read on lime.
        worse = copy.deepcopy(TOKENS); worse['colors']['on_tint']['dark'] = '#FFFFFF'
        self.assertEqual([line.split(':')[0] for line in tool.problems(worse)], ['on_tint on tint (dark)'])
        found = 0
        for path in sorted((NATIVE / 'ios/App').glob('*.swift')):
            if path.name == 'HPStudioApp.swift':
                continue  # the device notebook has its own accent and sets the label beside it
            lines = path.read_text(encoding='utf-8').splitlines()
            for number, line in enumerate(lines):
                if re.search(r'\.(?:borderedProminent|glassProminent)\b', line):
                    found += 1
                    label = '\n'.join(lines[max(0, number - 4):number + 1])
                    self.assertIn('.foregroundStyle(StudioToken.onTint)', label, f'{path.name}:{number + 1}')
                    self.assertNotIn('colorScheme', label, 'the token holds both looks; a fallback colour was black on black in light')
        self.assertGreater(found, 0)

    def test_helper_text_on_the_canvas_does_not_use_the_system_grey(self):
        # The system's grey reaches only 3.3 on the light canvas; the token is checked above.
        push = (NATIVE / 'ios/App/AccountPushView.swift').read_text(encoding='utf-8')
        question = (NATIVE / 'ios/App/AccountQuestionView.swift').read_text(encoding='utf-8').split('struct AccountQuestionView: View', 1)[1]
        for name, source in (('notifications', push), ('arrived question', question)):
            self.assertNotIn('.foregroundStyle(.secondary)', source, name)

    def test_no_colour_is_written_by_hand_in_the_conversation_screens(self):
        for path in (NATIVE / 'ios/App/SharedConversationView.swift', NATIVE / 'ios/App/StudioButtons.swift',
                     NATIVE / 'ios/App/StudioText.swift', JAVA_DIR / 'StudioButtons.java', JAVA_DIR / 'StudioText.java'):
            text = path.read_text(encoding='utf-8')
            self.assertIsNone(re.search(r'UIColor\(red:|parseColor|#[0-9A-Fa-f]{6}\b|0xFF[0-9A-Fa-f]{6}', text), path.name)


if __name__ == '__main__':
    unittest.main()
