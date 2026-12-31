"""iOS UI gate and nightly sets (#4432 stage 3): every declared case is in exactly one set, each
workflow plans only its own set, and a nightly failure lands on one open issue; a scheduled one
also posts once to #alerts (#4838).

Runs the real plan/merge code on the real suite and the shipped ios-ui-sets.json, the real
ios-collect.sh with the real journey collectors, and the real issue script against a fake API.
"""
import contextlib
import importlib.util
import io
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest import mock
import urllib.error

NATIVE = Path(__file__).resolve().parents[1]
ROOT = NATIVE.parents[1]
sys.path.insert(0, str(Path(__file__).resolve().parent))
import test_ios_ui_shards as base  # noqa: E402  (shard fixtures; a module import adds no test classes here)

shards = base.shards
SPEC = importlib.util.spec_from_file_location('journey_evidence', NATIVE / 'scripts/collect-native-journeys.py')
journey = importlib.util.module_from_spec(SPEC); SPEC.loader.exec_module(journey)
ISSUE_SPEC = importlib.util.spec_from_file_location('nightly_issue', NATIVE / 'scripts/nightly-failure-issue.py')
issue = importlib.util.module_from_spec(ISSUE_SPEC); ISSUE_SPEC.loader.exec_module(issue)

SETS = NATIVE / 'scripts/ios-ui-sets.json'
GATE_WORKFLOW = ROOT / '.github/workflows/studio-native-mobile.yml'
NIGHTLY_WORKFLOW = ROOT / '.github/workflows/studio-native-mobile-nightly.yml'
VOICE = base.VOICE
PUSH = 'HPStudioUITests/StudioJourneyTests/testSystemApprovalPushOpensMatchingReadOnlyCard'
BROWSER = 'HPStudioUITests/StudioSignInBoundaryTests/testSystemBrowserOpensLiveSignInPageAndCancelReturnsToApp'
# The D2 gate set (core-set.md), minus the system browser sign-in case (chalk-po, 11-24).
KNOWN_GATE = {
    'HPStudioUITests/StudioJourneyTests/testObservationImportWithoutUploadServiceKeepsMaterialOnDeviceAndCancelKeepsDraft',
    'HPStudioUITests/StudioJourneyTests/testVoiceV1SessionLifecycleAndCorrection',
    'HPStudioUITests/StudioShellTests/testContextStorageGuidanceUsesDeviceNeutralCopy',
    'HPStudioUITests/StudioJourneyTests/testEmptyStartClassChipsFillDraftWithoutSending',
    'HPStudioUITests/StudioJourneyTests/testDictationFailureGuidanceAndRecovery',
    'HPStudioUITests/StudioShellTests/testSavedNotebookDateIsKoreanAfterRelaunch',
    'HPStudioUITests/StudioShellTests/testMyRecordsSearchFindsSavedThoughtsAndEarlierIntent',
    'HPStudioUITests/StudioShellTests/testLibrarySearchNoteReturnAndRelaunchRestoresNote',
    'HPStudioUITests/StudioJourneyTests/testEditLastMessageReplacesTurnBeforeNewReplyArrives',
    'HPStudioUITests/StudioShellTests/testFirstInstallExplainsAccountStorageWithoutASeparateForm',
    'HPStudioUITests/StudioJourneyTests/testFirstInstallSignInToFirstAnswerWithoutDesktop',
    'HPStudioUITests/StudioJourneyTests/testFirstUseLargeTextDarkAndKeyboardKeepComposerReachable',
    VOICE,
    'HPStudioUITests/StudioJourneyTests/testBackgroundStopsCaptureAndPreservesUnsentDraftAcrossRelaunch',
    PUSH,
    'HPStudioUITests/StudioJourneyTests/testFailedSendRetainsOutboxAndRetriesSameRequestAfterRelaunch',
    'HPStudioUITests/StudioJourneyTests/testEightyMessageWindowFollowsNewTailWithoutInterruptingReading',
    'HPStudioUITests/TeamEntryUITests/testTeamPushWarmAndColdOpenUseAuthorizedRequestAndPreserveDraft',
    'HPStudioUITests/TeamEntryUITests/testSignedInHomeOpensVerifiedInboxWithoutSettingsOrSendingDraft',
    'HPStudioUITests/TeamEntryUITests/testGitHubObservationsPreserveDraftAndSeparateStaleFailure',
    'HPStudioUITests/StudioJourneyTests/testLongPressedCoachReplyMenuOffersCopyAndPutsWholeMultilineTextOnClipboard',
    'HPStudioUITests/StudioJourneyTests/testCoachReplyMarkdownInConversationAndSavedHistory',
    'HPStudioUITests/StudioJourneyTests/testLongPressedCoachReplyShowsCopyInItsMenu',
}
# Shard budget: the 35-min job limit, at least 6 min left, and the slowest observed time before the
# first test (10.6-15.6 min, #4432 F21, the ios-ui matrix comment).
JOB_LIMIT_MIN, MARGIN_MIN, BEFORE_FIRST_TEST_MIN = 35, 6, 15.6
# The nightly set grows with every new UI case, so its slowest shard keeps this much of the budget
# free (about two average cases). The PR gate keeps no such room: its time is paid on every PR.
NIGHTLY_ROOM_MIN = 2


def shard_count(workflow):
    return int(re.findall(r"^\s*IOS_UI_SHARDS: '([0-9]+)'$", workflow.read_text(), re.M)[0])


def real_plan(selection, shard_total=None):
    workflow = GATE_WORKFLOW if selection == 'gate' else NIGHTLY_WORKFLOW
    return shards.plan(shards.discover(NATIVE / 'ios/UITests'), shard_total or shard_count(workflow), [VOICE],
                       shards.load_durations(NATIVE / 'scripts/ios-ui-durations.json'), selection, shards.load_sets(SETS))


def declared(ui_tests=NATIVE / 'ios/UITests'):
    """Declared product cases. The shard warm-up is declared but is never a case of any set (#4432)."""
    every = {f'HPStudioUITests/{c}/{t}' for c, tests in shards.discover(ui_tests).items() for t in tests}
    assert shards.WARM_UP in every
    return every - {shards.WARM_UP}


def check_durations_match_declared(ui_tests=NATIVE / 'ios/UITests', durations_path=NATIVE / 'scripts/ios-ui-durations.json'):
    """The declared cases without the approval push case are exactly the cases with a registered duration."""
    every = declared(ui_tests)
    if PUSH not in every:
        raise AssertionError(f'the approval push case is not declared: {PUSH}')
    registered = set(shards.load_durations(durations_path))
    without_duration = sorted(every - {PUSH} - registered)
    without_case = sorted(registered - every)
    if without_duration or without_case:
        raise AssertionError(f'declared without a registered duration: {without_duration}; '
                             f'registered duration without a declared case: {without_case}')


def planned(doc):
    return [case for row in doc['shards'] for case in row['cases']]


class KnownAnswer(unittest.TestCase):
    # TC-0970
    def test_gate_is_the_known_cases_and_nightly_is_every_other_declared_case(self):
        gate, nightly = real_plan('gate'), real_plan('nightly')
        check_durations_match_declared()
        # Totals derive from the declarations and the unchanged gate set; no literal counts.
        self.assertEqual(len(declared()), len(planned(gate)) + len(planned(nightly)))
        self.assertEqual(len(planned(gate)), len(KNOWN_GATE))
        self.assertEqual(len(planned(nightly)), len(declared() - KNOWN_GATE))
        self.assertEqual(set(shards.load_sets(SETS)), KNOWN_GATE)
        self.assertEqual((len(planned(gate)), len(set(planned(gate)))), (len(KNOWN_GATE),) * 2)
        self.assertEqual(set(planned(gate)), KNOWN_GATE)
        self.assertEqual(len(planned(nightly)), len(set(planned(nightly))))
        self.assertEqual(set(planned(gate)) & set(planned(nightly)), set())
        self.assertEqual(set(planned(gate)) | set(planned(nightly)), declared())
        # Each plan excludes exactly the other set; the system browser case moved to the nightly set.
        self.assertEqual(set(gate['excluded']), set(planned(nightly)))
        self.assertEqual(set(nightly['excluded']), set(planned(gate)))
        self.assertIn(BROWSER, planned(nightly))
        durations = shards.load_durations(NATIVE / 'scripts/ios-ui-durations.json')
        for name in ('testSendShowsAnimatedProgressUntilReplyWithoutRetry',
                     'testRecordedFailureRestoresDraftAcrossRelaunchAndExplicitlySendsNewID',
                     'testAIAdmissionDenialRemainsVisibleAfterHistoryRefreshAndRelaunch'):
            with self.subTest(journey=name):
                case = 'HPStudioUITests/StudioJourneyTests/' + name
                self.assertIn(case, planned(nightly))
                self.assertIn(case, durations)
                self.assertGreater(durations[case], 0)
        self.assertIn('HPStudioUITests/StudioJourneyTests/testInlineQuestionCardInConversation', planned(nightly))
        for name in ['testTendenciesShowThreeItemsStopLearningAndDeleteAfterConfirmation', 'testTendenciesNotReadyShowsNothingLearnedYet', 'testFailedDeleteKeepsItemsAndShowsErrorNotDeleted', 'testCorrectingLearnedLengthAndToneSendsChosenCodeAndShowsIt', 'testSecondDeleteFailureShowsErrorWithoutEarlierDeletedMessage']:
            with self.subTest(case=name):
                self.assertIn("HPStudioUITests/StudioTendenciesTests/" + name, planned(nightly))
        self.assertEqual((gate['set'], nightly['set']), ('gate', 'nightly'))

    # TC-0586
    def test_the_korean_record_date_journey_is_declared_with_a_duration_and_planned_in_exactly_one_set(self):
        case = 'HPStudioUITests/StudioShellTests/testSavedNotebookDateIsKoreanAfterRelaunch'
        self.assertIn(case, declared())
        self.assertIn(case, shards.load_durations(NATIVE / 'scripts/ios-ui-durations.json'))
        self.assertEqual([case in planned(real_plan('gate')), case in planned(real_plan('nightly'))].count(True), 1)

    # TC-1071
    def test_the_quiz_task_journey_is_declared_with_a_duration_and_planned_in_exactly_one_set(self):
        case = 'HPStudioUITests/StudioJourneyTests/testQuizTaskScreenChangeRequestShowsReturnedVersionOnSameTask'
        with self.subTest('TC-1071'):
            check_durations_match_declared()
            self.assertIn(case, declared())
            self.assertGreater(shards.load_durations(NATIVE / 'scripts/ios-ui-durations.json')[case], 0)
            gate, nightly = planned(real_plan('gate')), planned(real_plan('nightly'))
            self.assertEqual([case in gate, case in nightly].count(True), 1)
            self.assertNotIn(case, KNOWN_GATE)
            self.assertIn(case, nightly)

    def copy_suite(self):
        temp = tempfile.TemporaryDirectory(); self.addCleanup(temp.cleanup)
        root = Path(temp.name)
        shutil.copytree(NATIVE / 'ios/UITests', root / 'UITests')
        durations = json.loads((NATIVE / 'scripts/ios-ui-durations.json').read_text())
        return root, durations

    def test_two_added_tests_with_registered_durations_pass_without_any_other_edit(self):
        root, durations = self.copy_suite()
        (root / 'UITests/ExtraSyntheticTests.swift').write_text(
            'import XCTest\n\nfinal class ExtraSyntheticTests: XCTestCase {\n'
            '    func testSyntheticOneShowsKoreanGreeting() throws {}\n'
            '    @MainActor func testSyntheticTwoKeepsDraft() throws {}\n}\n')
        path = root / 'durations.json'
        path.write_text(json.dumps(durations))
        with self.assertRaises(AssertionError) as raised:
            check_durations_match_declared(root / 'UITests', path)
        self.assertIn('testSyntheticOneShowsKoreanGreeting', str(raised.exception))
        self.assertIn('testSyntheticTwoKeepsDraft', str(raised.exception))
        for name in ('testSyntheticOneShowsKoreanGreeting', 'testSyntheticTwoKeepsDraft'):
            durations['cases'][f'HPStudioUITests/ExtraSyntheticTests/{name}'] = 12.5
        path.write_text(json.dumps(durations))
        check_durations_match_declared(root / 'UITests', path)
        self.assertEqual(len(declared(root / 'UITests')), len(declared()) + 2)

    def test_a_removed_case_whose_duration_stays_fails_and_names_the_case(self):
        root, durations = self.copy_suite()
        path = root / 'durations.json'
        path.write_text(json.dumps(durations))
        nightly = sorted(set(planned(real_plan('nightly'))) - {PUSH, BROWSER})[0]
        _, cls, name = nightly.split('/')
        for source in (root / 'UITests').glob('*.swift'):
            text = source.read_text(encoding='utf-8')
            if f'func {name}(' in text:
                source.write_text(text.replace(f'func {name}(', f'func removed{name}('), encoding='utf-8')
        self.assertNotIn(nightly, declared(root / 'UITests'))
        with self.assertRaises(AssertionError) as raised:
            check_durations_match_declared(root / 'UITests', path)
        self.assertIn(f"registered duration without a declared case: ['{nightly}']", str(raised.exception))

    def test_a_declared_case_without_duration_names_it_and_a_missing_push_case_is_refused(self):
        root, durations = self.copy_suite()
        path = root / 'durations.json'
        victim = sorted(set(durations['cases']))[0]
        del durations['cases'][victim]
        path.write_text(json.dumps(durations))
        with self.assertRaises(AssertionError) as raised:
            check_durations_match_declared(root / 'UITests', path)
        self.assertIn(f"declared without a registered duration: ['{victim}']", str(raised.exception))
        for source in (root / 'UITests').glob('*.swift'):
            text = source.read_text(encoding='utf-8')
            source.write_text(text.replace('func testSystemApprovalPushOpensMatchingReadOnlyCard(', 'func renamedPush('), encoding='utf-8')
        with self.assertRaisesRegex(AssertionError, 'approval push case is not declared'):
            check_durations_match_declared(root / 'UITests', path)

    def test_feedback_runtime_journeys_remain_registered_with_measured_durations(self):
        nightly = planned(real_plan('nightly'))
        durations = shards.load_durations(NATIVE / 'scripts/ios-ui-durations.json')
        for name in ('testFeedbackDraftIsolationCancelAndReceiptSurviveReopen',
                     'testUncertainFeedbackRestartsWithoutResending'):
            with self.subTest(journey=name):
                case = 'HPStudioUITests/TeamEntryUITests/' + name
                self.assertIn(case, nightly)
                self.assertIn(case, durations)
                self.assertGreater(durations[case], 0)

    def test_gate_keeps_the_voice_row_after_its_shards_and_nightly_has_none(self):
        gate, nightly = real_plan('gate'), real_plan('nightly')
        *regular, voice = gate['shards']
        self.assertEqual((voice['index'], voice['dedicated'], voice['cases']), (shard_count(GATE_WORKFLOW) + 1, True, [VOICE]))
        self.assertEqual(gate['catch_all'], shard_count(GATE_WORKFLOW))
        self.assertIn(PUSH, planned({'shards': regular}))
        self.assertFalse(any(row['dedicated'] for row in nightly['shards']))
        self.assertEqual(nightly['shard_count'], shard_count(NIGHTLY_WORKFLOW))
        self.assertNotIn(VOICE, planned(nightly))

    def test_each_catch_all_shard_skips_the_other_set(self):
        for selection in ('gate', 'nightly'):
            with self.subTest(selection=selection):
                doc = real_plan(selection)
                last = doc['shards'][doc['catch_all'] - 1]
                skipped = {argument.split(':', 1)[1] for argument in last['xcodebuild_arguments']}
                self.assertTrue(all(argument.startswith('-skip-testing:') for argument in last['xcodebuild_arguments']))
                self.assertLessEqual(set(doc['excluded']), skipped)
                self.assertEqual(skipped & set(last['cases']), set())

    def test_every_shard_of_both_sets_fits_the_job_limit_with_six_minutes_left(self):
        for selection in ('gate', 'nightly'):
            doc = real_plan(selection)
            for row in doc['shards']:
                if row['dedicated']:
                    continue
                with self.subTest(selection=selection, shard=row['index']):
                    self.assertEqual(row['unmeasured_cases'], 1 if PUSH in row['cases'] else 0)
                    self.assertLessEqual(BEFORE_FIRST_TEST_MIN + row['estimated_seconds'] / 60, JOB_LIMIT_MIN - MARGIN_MIN)

    def test_nightly_shards_keep_room_for_new_cases_and_one_fewer_would_not(self):
        # Why the nightly matrix has the shards it has: with one fewer, the slowest shard would keep
        # less than NIGHTLY_ROOM_MIN of the budget free (12-31: 7 shards keep 3.2 min, 6 keep 1.6).
        def room(total):
            doc = real_plan('nightly', total)
            slowest = max(BEFORE_FIRST_TEST_MIN + row['estimated_seconds'] / 60 for row in doc['shards'])
            return JOB_LIMIT_MIN - MARGIN_MIN - slowest
        planned = shard_count(NIGHTLY_WORKFLOW)
        self.assertGreaterEqual(room(planned), NIGHTLY_ROOM_MIN)
        self.assertLess(room(planned - 1), NIGHTLY_ROOM_MIN)


class JourneyNames(unittest.TestCase):
    """Studio names UI journeys in camelCase and binds a case with a `// TC-NNNN` line directly above the func."""
    MARKED = {'TC-0834': 'testVoiceV1SessionLifecycleAndCorrection',
              'TC-0777': 'testOverlongDraftShowsLengthNoticeBlocksSendAndClearsWhenShortened',
              'TC-0750': 'testCoachReplyCopyKeepsWholeTextAndSendsNoRequestExceptCardSync',
              'TC-0726': 'testContextStorageGuidanceUsesDeviceNeutralCopy',
              'TC-1098': 'testContextStorageGuidanceUsesDeviceNeutralCopy',
              'TC-1097': 'testFirstInstallExplainsAccountStorageWithoutASeparateForm',
              'TC-0704': 'testEmptyStartClassChipsFillDraftWithoutSending',
              'TC-0678': 'testDictationFailureGuidanceAndRecovery',
              'TC-0659': 'testSavedNotebookDateIsKoreanAfterRelaunch',
              'TC-0490': 'testEditLastMessageReplacesTurnBeforeNewReplyArrives',
              'TC-0526': 'testSendShowsAnimatedProgressUntilReplyWithoutRetry',
              'TC-0527': 'testRecordedFailureRestoresDraftAcrossRelaunchAndExplicitlySendsNewID',
              'TC-0528': 'testAIAdmissionDenialRemainsVisibleAfterHistoryRefreshAndRelaunch',
              'TC-0571': 'testInlineQuestionCardInConversation',
              'TC-0790': 'testQuestionOpenInAnotherConversationOpensTheSheetFromThisOne',
              'TC-0106': 'testEightyMessageWindowFollowsNewTailWithoutInterruptingReading',
              'TC-0107': 'testReducedMotionLargeTextAndKeyboardKeepLastMessageAndLatestActionReachable',
              'TC-0108': 'testDiagnosticOverlayDoesNotChangeConversationFrameAndHelperReadsTrace',
              'TC-0109': 'testAIAdmissionDenialRemainsVisibleAfterHistoryRefreshAndRelaunch',
              'TC-0275': 'testLongPressedCoachReplyShowsCopyInItsMenu',
              'TC-0276': 'testLongPressedCoachReplyMenuOffersCopyAndPutsWholeMultilineTextOnClipboard',
              'TC-0653': 'testMyRecordsSearchFindsSavedThoughtsAndEarlierIntent',
              'TC-1033': 'testLibrarySearchNoteReturnAndRelaunchRestoresNote'}

    def test_every_journey_is_camel_case_and_each_case_marker_sits_directly_above_its_func(self):
        lines = [line for source in sorted((NATIVE / 'ios/UITests').glob('*.swift'))
                 for line in source.read_text(encoding='utf-8').splitlines()]
        self.assertEqual([line for line in lines if re.search(r'func\s+test_', line)], [])
        for case, name in self.MARKED.items():
            with self.subTest(case=case):
                declarations = [i for i, line in enumerate(lines) if re.search(rf'func\s+{name}\(', line)]
                self.assertEqual(len(declarations), 1)
                markers = []
                cursor = declarations[0] - 1
                while cursor >= 0 and re.fullmatch(r'// TC-\d{4}', lines[cursor].strip()):
                    markers.append(lines[cursor].strip())
                    cursor -= 1
                self.assertEqual(markers.count(f'// {case}'), 1)
                self.assertEqual(sum(line.strip() == f'// {case}' for line in lines), 1)
                self.assertTrue(any(c.endswith('/' + name) for c in declared()))


class TraceReaderHelper(unittest.TestCase):
    """TeamEntryUITests carries the boolean-count helper, existing cases run it and the cancel case does not."""
    SOURCE = NATIVE / 'ios/UITests/TeamEntryUITests.swift'
    CALLERS = ('testExplicitStartingChoiceRendersRealCardAndAnswerWithoutSharingConsent',
               'testIntakeExplicitPreviewUnknownRecoveryPreservesPublishedIssue',
               'testTextHistoryLatestQuestionUnknownRecoveryAndConflictChoice',
               'testInternalGitHubUnknownReopenKeepsOneAssociation')
    CANCEL = 'testInternalGitHubCancelSaveAndHistory'

    @staticmethod
    def bodies(text):
        starts = [(m.start(), m.group(1)) for m in re.finditer(r'func\s+(test[A-Za-z0-9]+)\(', text)]
        return {name: text[start:(starts[i + 1][0] if i + 1 < len(starts) else len(text))]
                for i, (start, name) in enumerate(starts)}

    def test_team_entry_tests_declare_the_boolean_count_helper_and_existing_cases_call_it(self):
        text = self.SOURCE.read_text(encoding='utf-8')
        self.assertEqual(len(re.findall(r'func\s+assertTraceReadersRejectBooleanCounts\(', text)), 1)
        bodies = self.bodies(text)
        for name in self.CALLERS:
            with self.subTest(case=name):
                self.assertIn(name, bodies)
                self.assertIn('assertTraceReadersRejectBooleanCounts()', bodies[name])
        self.assertIn(self.CANCEL, bodies)
        self.assertNotIn('assertTraceReadersRejectBooleanCounts', bodies[self.CANCEL])
        # Negative control: the same check refuses a source whose helper is gone.
        stripped = text.replace('assertTraceReadersRejectBooleanCounts', 'removedHelper')
        self.assertEqual(re.findall(r'func\s+assertTraceReadersRejectBooleanCounts\(', stripped), [])
        self.assertNotIn('assertTraceReadersRejectBooleanCounts()', self.bodies(stripped)[self.CALLERS[0]])


class ContextStorageGuidanceReport(unittest.TestCase):
    # TC-0727
    def test_context_storage_report_accounts_for_every_recorded_iphone_match(self):
        # This is a delivery-document check, not a source-string or git-history test.
        report = (NATIVE / 'ios/docs/context-storage-guidance.md').read_text(encoding='utf-8')
        commands = re.findall(r'```sh\n(.*?)\n```', report, re.S)
        self.assertEqual(commands, ["rg -n -F 'iPhone' apps/studio-native/ios/App apps/studio-native/ios/Sources"])
        outputs = re.findall(r'```text\n(.*?)\n```', report, re.S)
        self.assertEqual(len(outputs), 2, 'Keep the complete before and after search outputs.')
        def search_rows(output):
            rows = [line.split(':', 2) for line in output.splitlines()]
            self.assertTrue(all(len(row) == 3 and row[1].isdigit() for row in rows))
            result = {path + ':' + line: source for path, line, source in rows}
            self.assertEqual(len(result), len(rows), 'No duplicate search result locations.')
            self.assertTrue(all('iPhone' in source for source in result.values()))
            return result
        before, after = map(search_rows, outputs)
        with self.subTest(case='TC-0727', record='complete search counts'):
            self.assertEqual((len(before), len(after)), (5, 3))
            self.assertIn('변경 전 전체 출력: 5곳.', report)
            self.assertIn('변경 후 전체 출력: 3곳 (비문구만 남음).', report)
        prefix = 'apps/studio-native/ios/'
        guidance = ('지금은 이 iPhone에 저장해요. ‘대화에 공유할 글 만들기’를 누른 뒤 직접 보내면 '
                    '컴퓨터와 같은 대화에 남고 다음 질문의 맥락이 돼요.')
        expected = {
            prefix + 'App/SharedConversationView.swift:273':
                ('이 iPhone의 사본만 삭제할까요?', '앱 문구', '변경', '이 기기의 사본만 삭제할까요?', '공통'),
            prefix + 'App/SharedConversationView.swift:947':
                (guidance, '앱 문구', '변경', guidance.replace('이 iPhone', '이 기기'), '공통'),
            prefix + 'Sources/StudioCore/AIProviderConsent.swift:4':
                ('iPhone conversation content', '비문구', '유지', 'iPhone conversation content', '주석'),
            prefix + 'Sources/StudioCore/ConversationSync.swift:260':
                ('HP Studio iPhone', '비문구', '유지', 'HP Studio iPhone', '/v1/auth/device/start'),
            prefix + 'Sources/StudioCore/ConversationSync.swift:266':
                ('HP Studio iPhone', '비문구', '유지', 'HP Studio iPhone', '/v1/auth/native/start'),
        }
        self.assertEqual(set(before), set(expected))
        table = [tuple(cell.strip() for cell in line.strip('|').split('|'))
                 for line in report.splitlines() if line.startswith('| apps/studio-native/ios/')]
        self.assertEqual(len(table), len(expected))
        self.assertTrue(all(len(row) == 6 for row in table))
        self.assertEqual({row[0] for row in table}, set(before))
        with self.subTest(case='TC-0727', record='copy dispositions'):
            copy_rows = [row for row in table if row[2] == '앱 문구']
            self.assertEqual(len(copy_rows), 2)
            self.assertTrue(all(row[3] == '변경' and '공통' in row[5] for row in copy_rows))
            self.assertIn('유지하는 **앱 문구**는 없으며 iPhone 전용 화면으로 분류한 항목도 없다.', report)
        retained = set()
        for location, original, classification, action, result, reason in table:
            with self.subTest(case='TC-0727', location=location):
                want_original, want_class, want_action, want_result, evidence = expected[location]
                self.assertEqual((original, classification, action, result),
                                 (want_original, want_class, want_action, want_result))
                self.assertIn(original, before[location])
                self.assertIn(evidence, reason)
                self.assertGreater(len(reason), len(evidence) + 15)
                if classification == '앱 문구':
                    self.assertNotIn('iPhone', result)
                    self.assertIn('이 기기', result)
                else:
                    retained.add(location)
        self.assertEqual(set(after), retained)
        for location in retained:
            with self.subTest(case='TC-0727', retained=location):
                self.assertEqual(after[location], before[location])


class SetFile(unittest.TestCase):
    def write(self, document):
        temp = tempfile.TemporaryDirectory(); self.addCleanup(temp.cleanup)
        path = Path(temp.name, 'sets.json'); path.write_text(json.dumps(document))
        return path

    def test_the_sets_file_is_read_strictly(self):
        for document in ({'schema': 'other', 'gate': ['x']}, {'schema': shards.SCHEMA_SETS, 'gate': []},
                         {'schema': shards.SCHEMA_SETS, 'gate': ['a', 'a']}, {'schema': shards.SCHEMA_SETS, 'gate': [1]}):
            with self.subTest(document=document), self.assertRaises(ValueError):
                shards.load_sets(self.write(document))

    def test_an_undeclared_gate_case_unknown_set_or_missing_file_is_refused(self):
        classes = {'AlphaTests': ['testA', 'testB', 'testC']}
        with self.assertRaisesRegex(ValueError, 'Gate case\\(s\\) not declared'):
            shards.plan(classes, 2, selection='gate', gate=['HPStudioUITests/AlphaTests/testRenamed'])
        with self.assertRaisesRegex(ValueError, 'Gate case\\(s\\) not declared'):
            shards.plan(classes, 2, selection='all', gate=['HPStudioUITests/AlphaTests/testRenamed'])
        with self.assertRaisesRegex(ValueError, 'needs the UI sets file'):
            shards.plan(classes, 2, selection='nightly')
        with self.assertRaisesRegex(ValueError, 'Unknown UI set'):
            shards.plan(classes, 2, selection='weekly', gate=['HPStudioUITests/AlphaTests/testA'])

    def test_without_a_set_the_plan_is_every_case_as_before(self):
        classes = shards.discover(NATIVE / 'ios/UITests')
        before = shards.plan(classes, 4, [VOICE])
        self.assertEqual((before['set'], before['excluded']), ('all', []))
        self.assertEqual(set(planned(before)), declared())

    def test_plan_reader_refuses_a_plan_that_excludes_a_planned_case(self):
        doc = shards.plan({'AlphaTests': ['testA', 'testB', 'testC', 'testD']}, 2, selection='gate',
                          gate=['HPStudioUITests/AlphaTests/testA', 'HPStudioUITests/AlphaTests/testB'])
        path = self.write(doc)
        self.assertEqual(shards.read_plan(path), doc)
        doc['excluded'].append(doc['shards'][0]['cases'][0])
        path.write_text(json.dumps(doc))
        with self.assertRaisesRegex(ValueError, 'excludes a planned case'):
            shards.read_plan(path)

    def test_build_plans_the_set_from_the_environment(self):
        script = (NATIVE / 'scripts/ios-verify.sh').read_text()
        command = script[script.index('python3 ../scripts/ios-ui-shards.py plan'):script.index('exit 0', script.index('python3 ../scripts/ios-ui-shards.py plan'))]
        self.assertIn('--set "${IOS_UI_SET:-all}" --sets ../scripts/ios-ui-sets.json', command)


class MergeExcluded(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory(); self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.plan = shards.plan({'AlphaTests': ['testA', 'testB', 'testC'], 'BetaTests': ['testD', 'testE', 'testF']}, 2,
                                selection='gate', gate=['HPStudioUITests/AlphaTests/testA', 'HPStudioUITests/AlphaTests/testB',
                                                        'HPStudioUITests/BetaTests/testD'])

    def merge(self, extra=None):
        for row in self.plan['shards']:
            base.write_shard(self.root / 'shards', row['index'], row['cases'], extra=(extra or {}).get(row['index'], ''))
        return shards.merge(self.plan, self.root / 'shards', self.root / 'evidence')

    def test_positive_control_the_gate_set_alone_passes(self):
        doc = self.merge()
        self.assertEqual(doc['verdict'], 'PASS', doc['problems'])
        self.assertEqual((doc['planned_cases'], doc['set'], doc['excluded_started']), (3, 'gate', []))

    def test_a_case_of_the_other_set_that_started_fails_even_in_the_catch_all(self):
        doc = self.merge({2: base.started('HPStudioUITests/BetaTests/testF')})
        self.assertEqual(doc['verdict'], 'FAIL')
        self.assertEqual(doc['excluded_started'], ['HPStudioUITests/BetaTests/testF'])
        self.assertEqual(doc['unplanned_in_last_shard'], [])

    def test_an_unparsed_case_is_still_accepted_in_the_catch_all(self):
        doc = self.merge({2: base.started('HPStudioUITests/AlphaTests/testUnparsed')})
        self.assertEqual(doc['verdict'], 'PASS', doc['problems'])
        self.assertEqual(doc['unplanned_in_last_shard'], ['HPStudioUITests/AlphaTests/testUnparsed'])


class JourneysBySet(unittest.TestCase):
    def collect(self, doc, log):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / 'build.log').write_text('** BUILD SUCCEEDED **\n')
            (root / 'sim.log').write_text(log)
            (root / 'plan.json').write_text(json.dumps(doc))
            return journey.collect(base.SHA, root / 'build.log', 0, root / 'sim.log', 0, root / 'plan.json')

    def test_a_set_passes_on_its_own_journeys_and_names_the_others_not_planned(self):
        for selection in ('gate', 'nightly'):
            with self.subTest(selection=selection):
                doc = real_plan(selection)
                result = self.collect(doc, ''.join(base.started(case) for case in planned(doc)))
                self.assertEqual(result['test_candidate_eligibility'], 'PASS')
                states = {case['test']: case['status'] for case in result['simulator_journeys']['cases']}
                own = {case.split('/', 1)[1].replace('/', '.') for case in planned(doc)}
                self.assertTrue(all(state == ('PASS' if test in own else 'NOT_PLANNED') for test, state in states.items()))
                self.assertEqual(result['simulator_journeys']['ui_set'], selection)
                self.assertEqual(len(result['simulator_journeys']['not_planned']), sum(1 for test in states if test not in own))
        self.assertEqual(self.collect(real_plan('nightly'), '')['os_speech_playback']['status'], 'NOT_PLANNED')

    def test_a_missing_planned_journey_or_an_unlisted_one_still_blocks(self):
        doc = real_plan('gate')
        log = ''.join(base.started(case) for case in planned(doc) if not case.endswith('testFirstInstallSignInToFirstAnswerWithoutDesktop'))
        result = self.collect(doc, log)
        self.assertEqual(result['test_candidate_eligibility'], 'BLOCKED')
        # A required journey the plan neither runs nor names as excluded is NOT_RUN, never NOT_PLANNED.
        name = 'HPStudioUITests/StudioJourneyTests/testLongHistoryRestoresLatestAcrossRelaunchConversationAndAccountSwitch'
        doc['excluded'].remove(name)
        result = self.collect(doc, ''.join(base.started(case) for case in planned(doc)))
        self.assertEqual(result['test_candidate_eligibility'], 'BLOCKED')
        self.assertIn('NOT_RUN', {case['status'] for case in result['simulator_journeys']['cases']})

    def test_without_a_plan_every_journey_is_required_as_before(self):
        doc = real_plan('gate')
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / 'build.log').write_text('** BUILD SUCCEEDED **\n')
            (root / 'sim.log').write_text(''.join(base.started(case) for case in planned(doc)))
            result = journey.collect(base.SHA, root / 'build.log', 0, root / 'sim.log', 0)
        self.assertEqual(result['test_candidate_eligibility'], 'BLOCKED')
        self.assertEqual(result['simulator_journeys']['ui_set'], 'all')


class CollectBySet(unittest.TestCase):
    """The real ios-collect.sh with a gate or a nightly plan."""

    def run_collect(self, selection, *, voice='success', planted=None):
        temp = tempfile.TemporaryDirectory(prefix='studio-ios-collect-set-'); self.addCleanup(temp.cleanup)
        root = Path(temp.name)
        native = root / 'apps/studio-native'
        (native / 'scripts').mkdir(parents=True); (native / 'ios').mkdir(); (native / 'evidence').mkdir()
        for name in ('ios-collect.sh', 'ios-ui-shards.py', 'collect-native-journeys.py', 'collect-signin-journey.py'):
            shutil.copyfile(NATIVE / 'scripts' / name, native / 'scripts' / name)
        (native / 'evidence/device-build.log').write_text('** BUILD SUCCEEDED **\n')
        doc = real_plan(selection)
        (native / 'evidence/ios-ui-shard-plan.json').write_text(json.dumps(doc))
        artifacts = root / 'artifacts'
        for row in doc['shards']:
            extra = (planted or {}).get(row['index'], '')
            directory = base.write_shard(artifacts, row['index'], row['cases'], extra=extra)
            directory.rename(artifacts / f'studio-ios-ui-shard-{row["index"]}-77-2')
        env = dict(os.environ, GITHUB_SHA=base.SHA, NATIVE_SOURCE_HEAD=base.SHA, GITHUB_RUN_ID='77', GITHUB_RUN_ATTEMPT='2',
                   IOS_BUILD_RESULT='success', IOS_UI_RESULT='success', IOS_SHARD_ARTIFACTS=str(artifacts))
        env.pop('IOS_VOICE_RESULT', None)
        if voice is not None:
            env['IOS_VOICE_RESULT'] = voice
        result = subprocess.run(['bash', str(native / 'scripts/ios-collect.sh')], cwd=root, env=env,
                                capture_output=True, text=True, timeout=30)
        return result, native / 'evidence', doc

    def test_positive_control_gate_and_nightly_pass_on_their_own_cases(self):
        for selection, voice in (('gate', 'success'), ('nightly', None)):
            with self.subTest(selection=selection):
                result, evidence, _ = self.run_collect(selection, voice=voice)
                self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
                journeys = json.loads((evidence / 'native-journeys.json').read_text())
                self.assertEqual((journeys['simulator_journeys']['status'], journeys['simulator_journeys']['ui_set']), ('PASS', selection))
                self.assertEqual(json.loads((evidence / 'ios-ui-shards.json').read_text())['verdict'], 'PASS')

    def test_the_gate_still_requires_the_voice_job_and_nightly_does_not_read_it(self):
        for voice in ('failure', 'cancelled', None):
            with self.subTest(voice=voice):
                result, _, _ = self.run_collect('gate', voice=voice)
                self.assertNotEqual(result.returncode, 0)
                self.assertIn('iOS real-voice job result', result.stdout)
        result, _, _ = self.run_collect('nightly', voice='failure')
        self.assertEqual(result.returncode, 0, result.stdout)

    def test_a_gate_case_that_ran_in_a_nightly_shard_fails_the_nightly_merge(self):
        result, evidence, doc = self.run_collect('nightly', voice=None, planted={doc_last(): base.started(VOICE)})
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(json.loads((evidence / 'ios-ui-shards.json').read_text())['excluded_started'], [VOICE])


def doc_last():
    return shard_count(NIGHTLY_WORKFLOW)


class Workflows(unittest.TestCase):
    def test_gate_workflow_plans_the_gate_set_and_nightly_the_nightly_set(self):
        gate, nightly = GATE_WORKFLOW.read_text(), NIGHTLY_WORKFLOW.read_text()
        self.assertEqual(re.findall(r"^\s*IOS_UI_SET: '(\w+)'$", gate, re.M), ['gate'])
        self.assertEqual(re.findall(r"^\s*IOS_UI_SET: '(\w+)'$", nightly, re.M), ['nightly'])
        matrix = re.findall(r'^\s*shard: \[([0-9, ]+)\]$', nightly, re.M)
        self.assertEqual(len(matrix), 1)
        self.assertEqual([int(x) for x in matrix[0].split(',')], list(range(1, shard_count(NIGHTLY_WORKFLOW) + 1)))

    def test_nightly_runs_only_on_schedule_or_dispatch_and_writes_only_issues_in_one_job(self):
        text = NIGHTLY_WORKFLOW.read_text()
        triggers = text[text.index('\non:\n') + 5:text.index('\npermissions:')]
        self.assertEqual(re.findall(r'^  ([a-z_]+):', triggers, re.M), ['schedule', 'workflow_dispatch'])
        self.assertIn('\npermissions:\n  contents: read\n', text)
        self.assertEqual(text.count('issues: write'), 1)
        report = base.PrebootCache.job_block(text, 'report')
        self.assertIn('      issues: write', report.splitlines())
        # #4844: it lists this run's jobs to tell a run that never got a macOS runner from a test failure
        self.assertIn('      actions: read', report.splitlines())
        self.assertEqual(text.count('actions: read'), 1)
        self.assertIn("    if: ${{ !cancelled() && needs.ios.result != 'success' }}", report.splitlines())
        self.assertIn('GITHUB_TOKEN: ${{ github.token }}', report)
        self.assertIn('run: python3 apps/studio-native/scripts/nightly-failure-issue.py', report)
        # The only secret is the #alerts webhook, and only the report job's step reads it (#4838).
        self.assertEqual(re.findall(r'secrets\.[A-Z_]+', text), ['secrets.DISCORD_WEBHOOK_ALERTS'])
        # Only a scheduled run on main receives it (review g148).
        self.assertIn("          ALERTS_WEBHOOK: ${{ github.event_name == 'schedule' && github.ref == 'refs/heads/main' "
                      "&& secrets.DISCORD_WEBHOOK_ALERTS || '' }}", report.splitlines())
        self.assertNotIn('continue-on-error: true\n        with:\n          name: studio-ios-test-products', text)
        self.assertNotIn('ios-voice', text)
        # #4844: the recorder's macOS label is the one the macOS jobs run on; the other jobs run on Linux
        self.assertEqual(sorted(set(re.findall(r'^    runs-on: (\S+)$', text, re.M))), sorted({issue.MAC_LABEL, 'ubuntu-24.04'}))
        for job in ('ios-build', 'ios-ui'):
            with self.subTest(job=job):
                block = base.PrebootCache.job_block(text, job)
                self.assertIn(f'    runs-on: {issue.MAC_LABEL}', block.splitlines())
                self.assertIn('    runs-on: xcode-27', block.splitlines())
                self.assertIn('      DEVELOPER_DIR: /Applications/Xcode_27.2.app/Contents/Developer', block.splitlines())
        # A shard's run keeps the 35-minute budget (JOB_LIMIT_MIN); the job adds room for one infra retry.
        self.assertIn('        timeout-minutes: 35', base.PrebootCache.job_block(text, 'ios-ui').splitlines())

    def test_the_testflight_gate_and_acceptance_never_read_the_nightly_workflow(self):
        candidate = (NATIVE / 'scripts/verify-native-candidate.py').read_text()
        self.assertIn("WORKFLOW = '.github/workflows/studio-native-mobile.yml'", candidate)
        self.assertNotIn('nightly', candidate)
        self.assertNotIn('nightly', base.PrebootCache.job_block(GATE_WORKFLOW.read_text(), 'acceptance'))


class FakeIssues:
    """GitHub issues. `pages` is what state=open lists; state=all also lists `closed` on its first page. A PATCH fails
    when patch_fails is True, or when it is a string found in the new body. `jobs` is this run's job list over every
    attempt, or an exception its read raises."""
    def __init__(self, pages, comments=None, patch_fails=False, closed=(), jobs=()):
        self.pages, self.comments, self.patch_fails, self.calls = pages, comments or {}, patch_fails, []
        self.all_pages = [list(pages[0] if pages else []) + list(closed)] + list(pages[1:])
        self.jobs = jobs

    def __call__(self, method, path, body=None):
        self.calls.append((method, path, body))
        if method == 'GET' and '/actions/runs/' in path:
            jobs = self.jobs
            if isinstance(jobs, Exception):
                raise jobs
            return {'total_count': len(jobs), 'jobs': list(jobs)}
        if method == 'GET':
            page = int(re.search(r'&page=([0-9]+)', path)[1])
            found = re.search(r'/issues/([0-9]+)/comments\?', path)
            pages = (self.comments.get(int(found[1]), []) if found
                     else self.all_pages if 'state=all' in path else self.pages)
            return pages[page - 1] if page <= len(pages) else []
        if method == 'PATCH' and (self.patch_fails is True
                                  or isinstance(self.patch_fails, str) and self.patch_fails in body['body']):
            raise OSError('HTTP 502')
        return {'number': 900, 'id': 7001}


def bot_comment(body, user=issue.BOT):
    return {'user': {'login': user}, 'body': body}


def open_issue(number, *, user=issue.BOT, body=issue.MARKER, pull=False):
    row = {'number': number, 'user': {'login': user}, 'body': body, 'created_at': f'2026-12-{number % 28 + 1:02d}T18:40:00Z'}
    if pull:
        row['pull_request'] = {}
    return row


class NightlyIssue(unittest.TestCase):
    RESULTS = {'ios-build': 'success', 'ios-ui': 'failure', 'ios': 'failure'}

    def record(self, pages):
        fake = FakeIssues(pages)
        outcome = issue.record(fake, 'hypeproof/hypeproof-studio', 'https://example.test/run/1', base.SHA, self.RESULTS)
        self.assertIsNone(outcome['receipt'])  # no run ID given: no receipt lookup
        return {k: outcome[k] for k in ('action', 'number', 'since')}, fake

    def test_first_failure_opens_one_issue_with_the_marker(self):
        outcome, fake = self.record([[]])
        self.assertEqual(outcome, {'action': 'opened', 'number': 900, 'since': ''})
        posts = [call for call in fake.calls if call[0] == 'POST']
        self.assertEqual(len(posts), 1)
        self.assertEqual(posts[0][1], '/repos/hypeproof/hypeproof-studio/issues')
        self.assertEqual(posts[0][2]['title'], issue.TITLE)
        self.assertTrue(posts[0][2]['body'].startswith(issue.MARKER))
        self.assertIn('`ios-ui`: failure', posts[0][2]['body'])
        self.assertIn('creator=github-actions%5Bbot%5D', fake.calls[0][1])

    def test_a_later_failure_comments_on_the_open_issue_and_opens_none(self):
        outcome, fake = self.record([[open_issue(12, body='other'), open_issue(41), open_issue(30)]])
        self.assertEqual(outcome, {'action': 'commented', 'number': 30, 'since': '2026-12-03'})
        posts = [call for call in fake.calls if call[0] == 'POST']
        self.assertEqual([call[1] for call in posts], ['/repos/hypeproof/hypeproof-studio/issues/30/comments'])
        self.assertIn(base.SHA, posts[0][2]['body'])

    def test_the_marker_counts_only_on_a_bot_issue_and_never_on_a_pull_request(self):
        outcome, _ = self.record([[open_issue(5, user='someone'), open_issue(6, pull=True)]])
        self.assertEqual(outcome['action'], 'opened')

    def test_the_open_issue_is_found_on_a_later_page(self):
        outcome, _ = self.record([[open_issue(n, body='other') for n in range(100)], [open_issue(500)]])
        self.assertEqual(outcome, {'action': 'commented', 'number': 500, 'since': '2026-12-25'})

    def test_malformed_input_is_refused_before_any_call(self):
        fake = FakeIssues([[]])
        with self.assertRaises(ValueError):
            issue.record(fake, 'hypeproof/hypeproof-studio', 'u', 'local', self.RESULTS)
        with self.assertRaises(ValueError):
            issue.record(fake, 'hypeproof/hypeproof-studio', 'u', base.SHA, {'ios': 1})
        self.assertEqual(fake.calls, [])


HOOK = 'https://discord.com/api/webhooks/1/secret-token-value'


class FakeResponse:
    def __init__(self, status, body):
        self.status, self.body = status, body

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False

    def read(self):
        return self.body


class FakeOpener:
    def __init__(self, answer):
        self.answer, self.requests = answer, []

    def open(self, request, timeout):
        self.requests.append(request)
        if isinstance(self.answer, BaseException):
            raise self.answer
        return self.answer


class NightlyAlert(unittest.TestCase):
    """#4838: a red scheduled nightly on main posts once to #alerts; the webhook never shows."""
    RESULTS = NightlyIssue.RESULTS

    def test_the_post_counts_only_with_a_message_id(self):
        opener = FakeOpener(FakeResponse(200, b'{"id": "1234"}'))
        self.assertEqual(issue.post_alert(HOOK, 'red', opener), ('posted', 'HTTP 200, message id present', '1234'))
        request = opener.requests[0]
        self.assertTrue(request.full_url.endswith('/api/webhooks/1/secret-token-value?wait=true'))
        self.assertEqual(json.loads(request.data), {'content': 'red', 'allowed_mentions': {'parse': []}})
        self.assertEqual(request.get_header('User-agent'), issue.USER_AGENT)
        maybe = 'no answer from Discord; the post may have arrived'
        for answer, state, note in (
                (FakeResponse(204, b''), 'uncertain', 'HTTP 204, no message id'),
                (FakeResponse(200, b'not json'), 'uncertain', 'HTTP 200, no message id'),
                (FakeResponse(200, b'{"id": "12; rm"}'), 'uncertain', 'HTTP 200, no message id'),
                (urllib.error.HTTPError(HOOK, 401, 'Unauthorized ' + HOOK, {}, None), 'failed', 'HTTP 401'),
                (urllib.error.HTTPError(HOOK, 429, 'Too Many ' + HOOK, {}, None), 'failed', 'HTTP 429'),
                # #4844: a gateway 5xx can come after Discord accepted the post
                (urllib.error.HTTPError(HOOK, 500, 'Server ' + HOOK, {}, None), 'uncertain', 'HTTP 500; the post may have arrived'),
                (urllib.error.HTTPError(HOOK, 504, 'Gateway ' + HOOK, {}, None), 'uncertain', 'HTTP 504; the post may have arrived'),
                (FakeResponse(502, b''), 'uncertain', 'HTTP 502; the post may have arrived'),
                (urllib.error.URLError(ConnectionRefusedError(111, 'refused ' + HOOK)), 'failed', 'the request to Discord could not be sent'),
                (urllib.error.URLError(TimeoutError('timed out ' + HOOK)), 'uncertain', maybe),
                (TimeoutError('read ' + HOOK), 'uncertain', maybe),
                (ConnectionResetError('reset ' + HOOK), 'uncertain', maybe)):
            with self.subTest(note=note, answer=type(answer).__name__):
                self.assertEqual(issue.post_alert(HOOK, 'red', FakeOpener(answer)), (state, note, None))

    def test_only_a_discord_webhook_is_used_and_nothing_of_it_is_printed(self):
        for hook in ('', 'http://discord.com/api/webhooks/1/x', 'https://discord.com.evil.test/api/webhooks/1/x',
                     'https://user:pw@discord.com/api/webhooks/1/x', 'https://discord.com:8443/api/webhooks/1/x',
                     'https://discord.com/api/other', 'not a url'):
            with self.subTest(hook=hook):
                opener = FakeOpener(FakeResponse(200, b'{"id": "1"}'))
                state, note, message_id = issue.post_alert(hook, 'red', opener)
                self.assertEqual((state, message_id), ('failed', None))
                self.assertEqual(opener.requests, [])
                self.assertNotIn('discord', note.replace('Discord', ''))

    def test_a_redirect_is_refused(self):
        self.assertIsNone(issue.NoRedirect().redirect_request(None, None, 302, 'Found', {}, 'https://elsewhere.test/'))

    def test_the_message_names_the_red_jobs_the_issue_and_the_cut_stop(self):
        text = issue.alert_text('hypeproof/hypeproof-studio', {'action': 'commented', 'number': 30, 'since': '2026-12-09'},
                                'https://example.test/run/1', self.RESULTS)
        self.assertIn('red on main (ios: failure, ios-ui: failure)', text)
        self.assertNotIn('ios-build', text)
        self.assertIn('failed again; the issue has been open since 2026-12-09', text)
        self.assertIn('https://github.com/hypeproof/hypeproof-studio/issues/30 Run: https://example.test/run/1', text)
        self.assertIn('(S5)', text)
        opened = issue.alert_text('r/r', {'action': 'opened', 'number': 900, 'since': ''}, 'u', self.RESULTS)
        self.assertIn('failed; issue opened', opened)

    def run_main(self, event, ref, answer, webhook=HOOK, comments=None, patch_fails=False, attempt='1', fake=None):
        env = {'GITHUB_REPOSITORY': 'hypeproof/hypeproof-studio', 'GITHUB_SERVER_URL': 'https://github.com', 'GITHUB_RUN_ID': '7',
               'GITHUB_RUN_ATTEMPT': attempt, 'GITHUB_SHA': base.SHA, 'GITHUB_TOKEN': 't', 'GITHUB_EVENT_NAME': event,
               'GITHUB_REF': ref, 'ALERTS_WEBHOOK': webhook}
        fake = fake or FakeIssues([[open_issue(30)]], comments={30: [comments or []]}, patch_fails=patch_fails)
        posted = []
        out, err = io.StringIO(), io.StringIO()
        with mock.patch.dict(os.environ, env, clear=True), mock.patch.object(issue, 'api', lambda token: fake), \
                mock.patch.object(issue, 'post_alert', lambda hook, text: posted.append((hook, text)) or answer), \
                contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            rc = issue.main(['--results', json.dumps(self.RESULTS)])
        return rc, posted, fake, out.getvalue() + err.getvalue()

    @staticmethod
    def writes(fake, method):
        return [call for call in fake.calls if call[0] == method]

    def test_a_scheduled_run_on_main_writes_the_issue_then_posts_once_and_records_the_receipt(self):
        rc, posted, fake, out = self.run_main('schedule', 'refs/heads/main', ('posted', 'HTTP 200, message id present', '1234'))
        self.assertEqual(rc, 0)
        self.assertEqual(len(posted), 1)
        self.assertEqual([c[1] for c in self.writes(fake, 'POST')], ['/repos/hypeproof/hypeproof-studio/issues/30/comments'])
        self.assertIn('(attempt 1)', self.writes(fake, 'POST')[0][2]['body'])
        pending, patch = self.writes(fake, 'PATCH')
        self.assertEqual(pending[2]['body'], self.writes(fake, 'POST')[0][2]['body']
                         + '\n\n<!-- hps-native-nightly-alert:v1 run=7 pending -->')
        self.assertEqual(patch[1], '/repos/hypeproof/hypeproof-studio/issues/comments/7001')
        self.assertNotIn('pending', patch[2]['body'])
        self.assertTrue(patch[2]['body'].startswith(self.writes(fake, 'POST')[0][2]['body']))
        self.assertTrue(patch[2]['body'].endswith('<!-- hps-native-nightly-alert:v1 run=7 message=1234 -->'))
        self.assertIn('#alerts: posted', out)

    def test_a_rerun_of_a_run_already_told_writes_the_issue_but_does_not_post_again(self):
        """Review g148 point 3: a rerun keeps its run ID; a second confirmed alert for one run is a duplicate."""
        told = [bot_comment('The nightly set failed again.\n\n<!-- hps-native-nightly-alert:v1 run=7 message=1234 -->')]
        rc, posted, fake, out = self.run_main('schedule', 'refs/heads/main', ('posted', 'never asked', '1'), comments=told, attempt='2')
        self.assertEqual((rc, posted), (0, []))
        self.assertEqual(len(self.writes(fake, 'POST')), 1)
        self.assertIn('(attempt 2)', self.writes(fake, 'POST')[0][2]['body'])
        self.assertEqual(self.writes(fake, 'PATCH'), [])
        self.assertIn('already told about run 7', out)

    def test_a_receipt_counts_only_for_this_run_and_only_from_the_bot(self):
        for comments in ([bot_comment('<!-- hps-native-nightly-alert:v1 run=6 message=1234 -->')],
                         [bot_comment('<!-- hps-native-nightly-alert:v1 run=7 message=1234 -->', user='someone')],
                         [bot_comment('<!-- hps-native-nightly-alert:v1 run=77 message=1234 -->')]):
            with self.subTest(comments=comments):
                rc, posted, fake, out = self.run_main('schedule', 'refs/heads/main', ('posted', 'HTTP 200, message id present', '9'),
                                                      comments=comments)
                self.assertEqual((rc, len(posted)), (0, 1))

    def test_an_uncertain_post_is_recorded_fails_the_job_and_a_rerun_posts_again_saying_so(self):
        rc, posted, fake, out = self.run_main('schedule', 'refs/heads/main', ('uncertain', 'no answer from Discord; the post may have arrived', None))
        self.assertEqual((rc, len(posted)), (1, 1))
        _, patch = self.writes(fake, 'PATCH')
        self.assertTrue(patch[2]['body'].endswith('<!-- hps-native-nightly-alert:v1 run=7 uncertain -->'))
        self.assertIn('#alerts delivery is uncertain', out)
        rc, posted, fake, out = self.run_main('schedule', 'refs/heads/main', ('posted', 'HTTP 200, message id present', '55'),
                                              comments=[bot_comment(patch[2]['body'])], attempt='2')
        self.assertEqual((rc, len(posted)), (0, 1))
        self.assertTrue(posted[0][1].startswith('This may repeat an earlier post for this run'))
        self.assertTrue(self.writes(fake, 'PATCH')[-1][2]['body'].endswith('run=7 message=55 -->'))

    def test_a_failed_post_records_nothing_so_a_rerun_tries_again_and_never_prints_the_webhook(self):
        rc, posted, fake, out = self.run_main('schedule', 'refs/heads/main', ('failed', 'HTTP 401', None))
        self.assertEqual(rc, 1)
        [post] = self.writes(fake, 'POST')
        pending, removed = self.writes(fake, 'PATCH')
        self.assertTrue(pending[2]['body'].endswith('run=7 pending -->'))
        self.assertEqual(removed[2]['body'], post[2]['body'])  # #4844: the pending receipt is taken back
        self.assertIn('#alerts was not told that the nightly is red: HTTP 401', out)
        self.assertNotIn('secret-token-value', out)

    def test_a_receipt_that_cannot_be_recorded_leaves_the_pending_one_and_the_rerun_says_it_may_repeat(self):
        """#4844 gap 2: Discord confirmed the post and the PATCH recording it failed."""
        rc, posted, fake, out = self.run_main('schedule', 'refs/heads/main', ('posted', 'HTTP 200, message id present', '1234'),
                                              patch_fails='message=')
        self.assertEqual((rc, len(posted)), (1, 1))
        self.assertIn('the receipt could not be recorded on issue #30', out)
        self.assertIn('the pending receipt stays, so a rerun posts again and says it may repeat', out)
        pending = self.writes(fake, 'PATCH')[0][2]['body']
        self.assertTrue(pending.endswith('run=7 pending -->'))
        rc, posted, fake, out = self.run_main('schedule', 'refs/heads/main', ('posted', 'HTTP 200, message id present', '56'),
                                              comments=[bot_comment(pending)], attempt='2')
        self.assertEqual((rc, len(posted)), (0, 1))
        self.assertTrue(posted[0][1].startswith('This may repeat an earlier post for this run'))

    def test_a_pending_receipt_that_cannot_be_written_stops_the_post(self):
        rc, posted, fake, out = self.run_main('schedule', 'refs/heads/main', ('posted', 'never asked', '1'), patch_fails=True)
        self.assertEqual((rc, posted), (1, []))
        self.assertEqual(len(self.writes(fake, 'POST')), 1)
        self.assertIn('the pending receipt could not be written on issue #30', out)

    def test_a_confirmed_receipt_on_a_closed_issue_stops_a_rerun_from_posting(self):
        """#4844 gap 1: the issue was closed after the post; the rerun opens a new issue but does not post again."""
        told = [bot_comment('The nightly set failed again.\n\n<!-- hps-native-nightly-alert:v1 run=7 message=1234 -->')]
        fake = FakeIssues([[]], comments={20: [told]}, closed=[open_issue(20)])
        rc, posted, fake, out = self.run_main('schedule', 'refs/heads/main', ('posted', 'never asked', '1'), fake=fake, attempt='2')
        self.assertEqual((rc, posted), (0, []))
        self.assertEqual([c[1] for c in self.writes(fake, 'POST')], ['/repos/hypeproof/hypeproof-studio/issues'])
        self.assertEqual(self.writes(fake, 'PATCH'), [])
        self.assertIn('already told about run 7', out)

    def test_markers_on_closed_issues_count_only_for_this_run_and_only_from_the_bot(self):
        for marker, user, may_repeat in (('run=7 uncertain', issue.BOT, True), ('run=7 pending', issue.BOT, True),
                                         ('run=7 message=1', 'someone', False), ('run=7 pending', 'someone', False),
                                         ('run=77 pending', issue.BOT, False), ('run=6 message=1', issue.BOT, False)):
            with self.subTest(marker=marker, user=user):
                body = f'<!-- hps-native-nightly-alert:v1 {marker} -->'
                fake = FakeIssues([[]], comments={20: [[bot_comment(body, user=user)]]}, closed=[open_issue(20)])
                rc, posted, fake, out = self.run_main('schedule', 'refs/heads/main', ('posted', 'HTTP 200, message id present', '9'),
                                                      fake=fake)
                self.assertEqual((rc, len(posted)), (0, 1))
                self.assertEqual(posted[0][1].startswith('This may repeat'), may_repeat)
        fake = FakeIssues([[]], closed=[open_issue(21, user='someone', body=issue.MARKER + ' run=7 message=1')])
        rc, posted, _, _ = self.run_main('schedule', 'refs/heads/main', ('posted', 'HTTP 200, message id present', '9'), fake=fake)
        self.assertEqual((rc, len(posted)), (0, 1))

    def test_receipts_are_read_from_issues_of_the_last_31_days_open_or_closed(self):
        fake = FakeIssues([[]], closed=[open_issue(20)])
        now = issue.datetime(2026, 12, 16, 3, 0, tzinfo=issue.timezone.utc)
        self.assertIsNone(issue.alert_receipt(fake, 'r/r', 7, now=now))
        listing, comments = (c[1] for c in fake.calls)
        self.assertIn('/repos/r/r/issues?state=all&creator=github-actions%5Bbot%5D&since=2026-11-15T03:00:00Z', listing)
        self.assertIn('/repos/r/r/issues/20/comments?since=2026-11-15T03:00:00Z', comments)

    def test_a_first_failure_records_the_receipt_on_the_new_issue(self):
        env = {'GITHUB_REPOSITORY': 'r/r', 'GITHUB_SERVER_URL': 'https://github.com', 'GITHUB_RUN_ID': '8', 'GITHUB_SHA': base.SHA,
               'GITHUB_TOKEN': 't', 'GITHUB_EVENT_NAME': 'schedule', 'GITHUB_REF': 'refs/heads/main', 'ALERTS_WEBHOOK': HOOK}
        fake = FakeIssues([[]])
        with mock.patch.dict(os.environ, env, clear=True), mock.patch.object(issue, 'api', lambda token: fake), \
                mock.patch.object(issue, 'post_alert', lambda hook, text: ('posted', 'HTTP 200, message id present', '42')), \
                contextlib.redirect_stdout(io.StringIO()):
            self.assertEqual(issue.main(['--results', json.dumps(self.RESULTS)]), 0)
        pending, patch = self.writes(fake, 'PATCH')
        self.assertTrue(pending[2]['body'].endswith('run=8 pending -->'))
        self.assertEqual(patch[1], '/repos/r/r/issues/900')
        self.assertTrue(patch[2]['body'].startswith(issue.MARKER))
        self.assertTrue(patch[2]['body'].endswith('<!-- hps-native-nightly-alert:v1 run=8 message=42 -->'))

    def test_a_dispatched_run_or_another_branch_writes_the_issue_only(self):
        for event, ref in (('workflow_dispatch', 'refs/heads/main'), ('schedule', 'refs/heads/other')):
            with self.subTest(event=event, ref=ref):
                rc, posted, fake, out = self.run_main(event, ref, ('failed', 'never asked', None))
                self.assertEqual((rc, posted), (0, []))
                self.assertEqual(len(self.writes(fake, 'POST')), 1)
                self.assertEqual(self.writes(fake, 'PATCH'), [])


# #4844: run 49659202758, attempt 1, never got a macOS runner. Its jobs as GitHub listed them (steps shortened to counts
# of empty objects; the recorder reads only whether there are any).
NO_RUNNER_JOBS = [
    {'name': 'iOS build (nightly set)', 'status': 'completed', 'conclusion': 'cancelled', 'labels': ['xcode-27'],
     'runner_id': 0, 'runner_name': '', 'run_attempt': 1, 'steps': []},
    {'name': 'iOS nightly set', 'status': 'completed', 'conclusion': 'failure', 'labels': ['ubuntu-24.04'],
     'runner_id': 1000093502, 'runner_name': 'GitHub Actions 1000093502', 'run_attempt': 1, 'steps': [{}] * 8},
    {'name': 'iOS UI nightly shard ${{ matrix.shard }}', 'status': 'completed', 'conclusion': 'skipped', 'labels': ['xcode-27'],
     'runner_id': None, 'runner_name': None, 'run_attempt': 1, 'steps': []},
    {'name': 'Record a nightly failure', 'status': 'in_progress', 'conclusion': None, 'labels': ['ubuntu-24.04'],
     'runner_id': 1000093503, 'runner_name': 'GitHub Actions 1000093503', 'run_attempt': 1, 'steps': [{}] * 3},
]
NO_RUNNER_RESULTS = {'ios-build': 'cancelled', 'ios-ui': 'skipped', 'ios': 'failure'}


def attempt(jobs, n):
    return [{**job, 'run_attempt': n} for job in jobs]


def mac_ok(name, n=1):
    return {'name': name, 'status': 'completed', 'conclusion': 'success', 'labels': ['xcode-27'], 'runner_name': 'mac-1',
            'run_attempt': n, 'steps': [{}] * 8}


SHARD_FAILED = {'name': 'iOS UI nightly shard 4', 'status': 'completed', 'conclusion': 'failure', 'labels': ['xcode-27'],
                'runner_name': 'mac-2', 'run_attempt': 1, 'steps': [{}] * 9}
# Review g170: attempt 1 ran every macOS job green and only the Linux merge failed (missing evidence, ios-collect.sh);
# attempt 2, a full rerun, got no runner.
G170_JOBS = [mac_ok('iOS build (nightly set)'), mac_ok('iOS UI nightly shard 1'), mac_ok('iOS UI nightly shard 2'),
             {'name': 'iOS nightly set', 'status': 'completed', 'conclusion': 'failure', 'labels': ['ubuntu-24.04'],
              'runner_name': 'GitHub Actions 1', 'run_attempt': 1, 'steps': [{}] * 8},
             {'name': 'Record a nightly failure', 'status': 'completed', 'conclusion': 'success', 'labels': ['ubuntu-24.04'],
              'runner_name': 'GitHub Actions 2', 'run_attempt': 1, 'steps': [{}] * 5}] + attempt(NO_RUNNER_JOBS, 2)


class NightlyNoRunner(unittest.TestCase):
    """#4844: a run that never got a macOS runner tested nothing; it writes nothing and is not a test failure."""

    def test_the_rule_on_the_real_run_and_its_controls(self):
        self.assertTrue(issue.no_runner(NO_RUNNER_JOBS))
        build = NO_RUNNER_JOBS[0]
        for jobs, why in (
                (NO_RUNNER_JOBS + [SHARD_FAILED], 'a red test next to a job without a runner is red'),
                ([{**build, 'runner_name': 'mac-1', 'steps': [{}] * 4}], 'cancelled after it started (a timeout) is red'),
                ([{**build, 'steps': [{}]}], 'a step ran'),
                ([{**build, 'runner_name': 'mac-1'}], 'a runner took it'),
                ([{**build, 'runner_name': None}], 'review g168: a null runner name is not an empty one'),
                ([{k: v for k, v in build.items() if k != 'runner_name'}], 'review g168: no runner name field'),
                ([{**build, 'steps': None}], 'review g168: a null step list is not an empty one'),
                ([{k: v for k, v in build.items() if k != 'steps'}], 'no step list: not known to be empty'),
                ([{**build, 'status': 'queued', 'conclusion': None}], 'still waiting'),
                ([{**build, 'conclusion': 'success', 'runner_name': 'mac-1', 'steps': [{}]}], 'green'),
                ([NO_RUNNER_JOBS[1]], 'a red Linux job alone is not a missing macOS runner'),
                ([], 'nothing listed')):
            with self.subTest(why=why):
                self.assertFalse(issue.no_runner(jobs))

    def test_each_attempt_proves_no_runner_on_its_own(self):
        """Review g170: one attempt that does not prove it keeps the run red."""
        build = NO_RUNNER_JOBS[0]
        self.assertFalse(issue.no_runner(G170_JOBS), 'a red merge in attempt 1 is not hidden by a no-runner attempt 2')
        self.assertTrue(issue.no_runner(NO_RUNNER_JOBS + attempt(NO_RUNNER_JOBS, 2)), 'two attempts, neither got a runner')
        self.assertTrue(issue.no_runner(attempt(NO_RUNNER_JOBS, 3)), 'the attempt number itself does not matter')
        mac_skipped = [{**job, 'conclusion': 'skipped', 'runner_name': None} if 'xcode-27' in job['labels'] else job
                       for job in NO_RUNNER_JOBS]
        self.assertFalse(issue.no_runner(mac_skipped + attempt(NO_RUNNER_JOBS, 2)),
                         'an attempt with no macOS job that never started proves nothing, even when another attempt does')
        self.assertFalse(issue.no_runner([{k: v for k, v in job.items() if k != 'run_attempt'} for job in NO_RUNNER_JOBS]),
                         'no job carries an attempt number')
        lint = {'name': 'lint', 'status': 'completed', 'conclusion': 'failure', 'labels': ['ubuntu-24.04'], 'runner_name': 'x',
                'run_attempt': 1, 'steps': [{}]}
        for jobs, why in (
                ([mac_ok('iOS build (nightly set)'), mac_ok('iOS UI nightly shard 1'), {**build, 'name': 'iOS UI nightly shard 2'},
                  NO_RUNNER_JOBS[1]], 'one shard never started but others ran: the merge failure is not proven a consequence'),
                (NO_RUNNER_JOBS + [lint], 'a Linux failure other than the merge is not a consequence'),
                (NO_RUNNER_JOBS[:3] + [{**NO_RUNNER_JOBS[3], 'status': 'completed', 'conclusion': 'failure'}], 'a failed report job'),
                (NO_RUNNER_JOBS[1:] + [{**build, 'run_attempt': None}], 'no attempt number'),
                (NO_RUNNER_JOBS[1:] + [{**build, 'run_attempt': '1'}], 'a text attempt number'),
                (NO_RUNNER_JOBS[1:] + [{k: v for k, v in build.items() if k != 'run_attempt'}], 'no attempt field'),
                (NO_RUNNER_JOBS[1:] + [{**build, 'run_attempt': True}], 'a boolean is not an attempt number')):
            with self.subTest(why=why):
                self.assertFalse(issue.no_runner(jobs))

    def test_a_job_list_that_is_not_readable_is_never_no_runner(self):
        """Review g173: without its labels a macOS job cannot be told from the merge job, so the run stays red."""
        def drop(i, key):
            return [{k: v for k, v in job.items() if k != key} if n == i else job for n, job in enumerate(NO_RUNNER_JOBS)]
        ran_green = [{**mac_ok('iOS build (nightly set)'), 'labels': None}, {**NO_RUNNER_JOBS[0], 'name': 'iOS UI nightly shard 1'},
                     NO_RUNNER_JOBS[1]]
        for jobs, why in ((drop(1, 'labels'), 'g173: the failed merge job without labels'),
                          (drop(0, 'labels'), 'the cancelled macOS build without labels'),
                          (drop(2, 'labels'), 'a skipped macOS shard without labels'),
                          (ran_green, 'a macOS build that ran, with its labels missing'),
                          ([{**NO_RUNNER_JOBS[0], 'labels': 'xcode-27'}] + NO_RUNNER_JOBS[1:], 'labels as text'),
                          ([{**NO_RUNNER_JOBS[0], 'labels': None}] + NO_RUNNER_JOBS[1:], 'null labels'),
                          (NO_RUNNER_JOBS + [None], 'a job that is not an object'),
                          (tuple(NO_RUNNER_JOBS), 'not a list')):
            with self.subTest(why=why):
                self.assertFalse(issue.jobs_readable(jobs))
                self.assertFalse(issue.no_runner(jobs))
        self.assertTrue(issue.jobs_readable(NO_RUNNER_JOBS))
        self.assertTrue(issue.no_runner(NO_RUNNER_JOBS))
        # end to end: the g173 run is recorded as a test failure and #alerts is told
        fake = FakeIssues([[]], jobs=drop(1, 'labels'))
        rc, posted, out = self.run_main(fake)
        self.assertEqual((rc, len(posted)), (0, 1))
        self.assertEqual([c[1] for c in fake.calls if c[0] == 'POST'], ['/repos/hypeproof/hypeproof-studio/issues'])
        self.assertNotIn('The nightly did not run', out)

    def test_the_merge_job_named_in_the_rule_is_the_nightly_workflows_linux_merge_job(self):
        text = NIGHTLY_WORKFLOW.read_text()
        found = re.search(r'^  ios:\n    name: (.+)\n(?:    .*\n)*?    runs-on: (\S+)$', text, re.M)
        self.assertIsNotNone(found)
        self.assertEqual((found[1], found[2].startswith('ubuntu-')), (issue.MERGE_JOB, True))

    def run_main(self, fake, event='schedule', ref='refs/heads/main', run_id='49659202758', answer=('posted', 'HTTP 200', '1')):
        env = {'GITHUB_REPOSITORY': 'hypeproof/hypeproof-studio', 'GITHUB_SERVER_URL': 'https://github.com',
               'GITHUB_RUN_ID': run_id, 'GITHUB_RUN_ATTEMPT': '1', 'GITHUB_SHA': base.SHA, 'GITHUB_TOKEN': 't',
               'GITHUB_EVENT_NAME': event, 'GITHUB_REF': ref, 'ALERTS_WEBHOOK': HOOK}
        posted, out = [], io.StringIO()
        with mock.patch.dict(os.environ, env, clear=True), mock.patch.object(issue, 'api', lambda token: fake), \
                mock.patch.object(issue, 'post_alert', lambda hook, text: posted.append(text) or answer), \
                contextlib.redirect_stdout(out), contextlib.redirect_stderr(out):
            rc = issue.main(['--results', json.dumps(NO_RUNNER_RESULTS)])
        return rc, posted, out.getvalue()

    def test_a_no_runner_run_writes_nothing_and_only_warns(self):
        """Review g170 cut: no issue, no comment (even with a failure issue open), no post, no other GitHub read."""
        for pages in ([[]], [[open_issue(30)]]):
            with self.subTest(open_issue=bool(pages[0])):
                fake = FakeIssues(pages, jobs=NO_RUNNER_JOBS)
                rc, posted, out = self.run_main(fake)
                self.assertEqual((rc, posted), (0, []))
                self.assertEqual([c[1] for c in fake.calls],
                                 ['/repos/hypeproof/hypeproof-studio/actions/runs/49659202758/jobs?filter=all&per_page=100'])
                self.assertIn('::warning::The nightly did not run: no runner (capacity); never started: iOS build (nightly set).', out)
                self.assertIn('no issue or comment is written and nothing is posted to #alerts. S5 counts this run neither red '
                              'nor green.', out)

    def test_a_red_test_or_unreadable_jobs_are_recorded_and_told_as_before(self):
        for jobs in (NO_RUNNER_JOBS + [SHARD_FAILED], OSError('HTTP 403'), ()):
            with self.subTest(jobs=type(jobs).__name__):
                fake = FakeIssues([[]], jobs=jobs)
                rc, posted, out = self.run_main(fake)
                self.assertEqual((rc, len(posted)), (0, 1))
                self.assertEqual([c[1] for c in fake.calls if c[0] == 'POST'], ['/repos/hypeproof/hypeproof-studio/issues'])
                self.assertEqual(isinstance(jobs, OSError), 'could not be read (OSError); it is recorded as a test failure' in out)

    def test_the_jobs_of_every_attempt_are_read_and_an_incomplete_list_is_refused(self):
        calls = []
        def call(method, path):
            calls.append(path)
            return {'total_count': 101, 'jobs': NO_RUNNER_JOBS}
        with self.assertRaises(ValueError):
            issue.run_jobs(call, 'r/r', 5)
        self.assertEqual(issue.run_jobs(lambda m, p: {'total_count': 4, 'jobs': NO_RUNNER_JOBS}, 'r/r', 5), NO_RUNNER_JOBS)
        with self.assertRaises(ValueError):
            issue.run_jobs(lambda m, p: [], 'r/r', 5)
        self.assertEqual(calls, ['/repos/r/r/actions/runs/5/jobs?filter=all&per_page=100'])

    def test_a_no_runner_rerun_of_a_red_run_makes_or_retries_its_alert(self):
        """Reviews g168 and g170: attempt 1 is red (a shard failed, or every shard passed and only the merge failed), its
        #alerts post was refused (4xx, nothing recorded) or left pending or uncertain; attempt 2 got no runner. The run
        is red, as S5 sees it, so the alert is made now under the same run ID, and a confirmed one is not repeated."""
        failed_test = [mac_ok('iOS build (nightly set)'), SHARD_FAILED] + attempt(NO_RUNNER_JOBS, 2)
        for name, every_attempt in (('failed test', failed_test), ('g170 failed merge', G170_JOBS)):
            for receipt, posts, may_repeat in ((None, 1, False), ('pending', 1, True), ('uncertain', 1, True), ('message=55', 0, False)):
                with self.subTest(attempt_1=name, receipt=receipt):
                    comments = {30: [[bot_comment(f'The nightly set failed again.\n\n<!-- hps-native-nightly-alert:v1 run=49659202758 {receipt} -->')]]} if receipt else {}
                    fake = FakeIssues([[open_issue(30)]], comments=comments, jobs=every_attempt)
                    rc, posted, out = self.run_main(fake, answer=('posted', 'HTTP 200, message id present', '88'))
                    self.assertEqual((rc, len(posted)), (0, posts))
                    self.assertNotIn('The nightly did not run', out)
                    [comment] = [c for c in fake.calls if c[0] == 'POST']
                    self.assertEqual(comment[1], '/repos/hypeproof/hypeproof-studio/issues/30/comments')
                    self.assertTrue(comment[2]['body'].startswith('The nightly set failed again.'))
                    if posts:
                        self.assertEqual(posted[0].startswith('This may repeat an earlier post for this run'), may_repeat)
                        self.assertTrue([c for c in fake.calls if c[0] == 'PATCH'][-1][2]['body'].endswith('run=49659202758 message=88 -->'))
                    else:
                        self.assertIn('already told about run 49659202758', out)
        # positive control: every attempt got no runner, so the run is still not a test failure and writes nothing
        fake = FakeIssues([[open_issue(30)]], jobs=NO_RUNNER_JOBS + attempt(NO_RUNNER_JOBS, 2))
        rc, posted, out = self.run_main(fake)
        self.assertEqual((rc, posted), (0, []))
        self.assertEqual([c for c in fake.calls if c[0] != 'GET'], [])
        self.assertIn('::warning::The nightly did not run', out)


FULL_PAGE = [{'number': 5000 + n, 'user': {'login': 'someone'}, 'body': 'x'} for n in range(100)]


class NightlyPagination(unittest.TestCase):
    """Review g168: ten full pages are "not read to the end", never "no receipt there"."""
    run_main = NightlyAlert.run_main
    RESULTS = NightlyAlert.RESULTS

    def test_ten_full_pages_of_issues_fail_the_job_and_post_nothing(self):
        # the receipt lookup (open and closed issues), then the open-issue lookup, each filling ten pages
        for listing in ('state=all', 'state=open'):
            with self.subTest(listing=listing):
                fake = FakeIssues([FULL_PAGE] * issue.MAX_PAGES)
                fake.all_pages = [FULL_PAGE] * issue.MAX_PAGES if listing == 'state=all' else [[]]
                rc, posted, fake, out = self.run_main('schedule', 'refs/heads/main', ('posted', 'never asked', '1'), fake=fake)
                self.assertEqual(sum(listing in c[1] for c in fake.calls), issue.MAX_PAGES)
                self.assertEqual((rc, posted), (1, []))
                self.assertIn('::error::Nothing was posted to #alerts: the issues opened by github-actions[bot] fill 10 pages', out)
                self.assertEqual([c for c in fake.calls if c[0] != 'GET'], [])

    def test_ten_full_pages_of_comments_fail_the_job_and_post_nothing(self):
        told_late = [bot_comment('<!-- hps-native-nightly-alert:v1 run=7 message=1234 -->')]
        full = [[bot_comment('noise')] * 100] * issue.MAX_PAGES
        fake = FakeIssues([[]], comments={20: full + [told_late]}, closed=[open_issue(20)])
        rc, posted, fake, out = self.run_main('schedule', 'refs/heads/main', ('posted', 'never asked', '1'), fake=fake)
        self.assertEqual((rc, posted), (1, []))
        self.assertIn('::error::Nothing was posted to #alerts: the comments on issue #20 fill 10 pages', out)
        self.assertEqual([c for c in fake.calls if c[0] != 'GET'], [])

    def test_nine_full_pages_and_a_short_one_are_read_to_the_end(self):
        """Positive control: the receipt on the tenth page, which is not full, is found."""
        told = [bot_comment('<!-- hps-native-nightly-alert:v1 run=7 message=1234 -->')]
        full = [[bot_comment('noise')] * 100] * (issue.MAX_PAGES - 1)
        fake = FakeIssues([[]], comments={20: full + [told]}, closed=[open_issue(20)])
        rc, posted, fake, out = self.run_main('schedule', 'refs/heads/main', ('posted', 'never asked', '1'), fake=fake)
        self.assertEqual((rc, posted), (0, []))
        self.assertIn('already told about run 7', out)


if __name__ == '__main__':
    unittest.main()
