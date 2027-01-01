import { performance } from "node:perf_hooks";
import { sharedTexts, type MobileScope } from "./mobileConversation";
import type { AccountSession } from './accountSession';
import { ConversationServerCards } from './accountCards';
import { readReflection, reflectionFailure, REFLECTION_BINDING_KEY, type ReflectionBinding, type ReflectionSnapshot } from './personalReflection';
import {BrowserApprovalRequest} from "./browserApprovalPrompt";
import {browserOpenUrl, BLANK_BROWSER_URL} from "./browserControlHelpers";
import {CommandApprovalRequest, commandApprovalPurposeFor, commandApprovalReasonFor} from "./commandApprovalPrompt";
import { AnnotationLeaveRequest } from './annotationLeavePrompt';
import { fileMentionsAllowed, listMentionFiles } from "./workspaceFileMentions";
import { currentClassWindow } from "./classWindow";
import { FolderConsentRequest } from './folderConsentPrompt';
import { classWindowNoticeId, classWindowReceiptKey } from "./classWindowReceipt";
import { AccuracyEducationStore } from "./accuracyEducationStore";
import { accuracyOffer, offerAccuracy, dismissAccuracy, type AccuracyOffer } from "./accuracyEducation";
import { QuestIntakeSession, questIntakePolicy, type QuestIntakeSnapshot } from "./questIntake";
import { LEARNER_QUEST_COPY, renderQuestHtml } from "./automationQuest";
import { PLANNING_GATE, PlanFirstSession, planFirstAvailable, planFirstToolResult, planFirstTurnText, type PlanFirstGate, type PlanFirstView } from "./planFirst";
import { learnerNotes, markWhatsNewShown, whatsNewOffer } from "./whatsNew";
import { LEARNER_RELEASE_NOTES } from "./learnerReleaseNotes";
import { showVisitorPreview } from "./visitorPreviewHost";
import { attemptGroups, attemptHistory, selectAttempt, visibleAttempts } from './answerAttempts';
import { lessonCapabilityEntryId, entryReceiptKey } from "./lessonCapabilityEntry";
import { PublishReadGate } from "./publishReadGate";
import { AnnotationBatch, AnnotationRefusal, ANNOTATION_LIMIT, ANNOTATION_REFUSAL, ANNOTATION_RETRY_DROPPED, recordAnnotations, withAnnotations } from "./annotationBatch";
import { runWorkTakeaway } from "./workTakeawayHost";
import { runShowWhatIMade } from "./showWhatIMadeHost";
import { captureShowPage } from "./showWhatIMade";
import { runWorkExport } from "./workExportHost";
import { PageFileSaver } from "./pageFileHost";
import { heldSecretValues, type LeftOutFile } from "./workExport";
import { runTendencies } from "./tendenciesClient";
import { MemoryClient } from "./memoryClient";
import { DATA_DELETION_COPY,dataDeletionOffered, readDeletionRequest, sendDeletionRequest } from "./dataDeletionRequest";
import { ACCOUNT_SECRET_KEY } from "./accountSession";
import { CREDENTIAL_KEY as CLASSROOM_OPS_CREDENTIAL_KEY } from "./classroomOpsHost";
import { loadLedger, provenanceLedgerFile } from "./artifactProvenance";
import { takeawayTask, takeawayOwnedFiles } from "./workTakeaway";
import { workPower } from "./workPower";
import { RunningProcesses, previewAddress, previewServedPlace } from "./runningProcesses";
import { PreviewTabWatch } from "./previewTabWatch";
import { shellFolder, shellPresentation } from "./shellPresentation";
import { ArtifactHistoryPanel } from './artifactHistoryPanel';
import { modelRefusalNotifier } from "./modelRefusalNotice";
import { denialNotice, denialNoticeLabel, denialToolLine, FILE_TOOL_NAMES, macPrivacyBlocked, storedDenialNotice, taggedDenialSource, type DenialNotice } from "./denialNotice";
import { openMacPrivacySettings } from "./macPrivacySettings";
import { ACTIVITY_CAUSE_HEADLINE, activityFailure, classClosedScreen, CLASS_CLOSED_CAUSES, reopensCopy, type ActivityUnavailable, type FailureEvidence } from "./activityAvailability.ts";
import { isRetryableStreamError } from "./streamErrorRetry.ts";
import { isProviderRateLimit, TURN_DELAY_END_TEXT, TurnDelayError } from "./turnDelay.ts";
import { activityLocalFile } from "./activityLocalFiles.ts";
import { confirmOutbound, setOutboundPresenter } from "./outboundConsentHost";
import { AI_CONSENT_REFUSED, aiConsentRequired, assertAiConsent, ensureAiConsent } from "./aiConsent";
import { OutboundApproval, type AnyOutboundPrompt } from "./outboundApproval";
import { contentBytes, observationOutboundItems } from "./outboundConsent";
import { ATTACHMENT_FAILURE_COPY, attachmentDisplayName, attachmentReadFailure, withAttachmentDeadline } from "./attachmentFailure";
import { focusDiagnosticLine, type FocusDiagnosticPhase } from "./focusDiagnostics";
import {localRuntimeConfig,localModelSelection,runLocalCoach} from './localRuntime';
import { mustStayLocal } from './rehearsalRoute';
import { rehearsalReportRejectionSentence, REHEARSAL_CODE_MISSING, rehearsalUploadPendingSentence, rehearsalUploadDroppedSentence } from './rehearsalReportReason';
import { rehearsalTurnBody, helpReceiptFor, uploadRehearsalTurn, rehearsalCodeNoticeNeeded, type UploadOutcome } from './rehearsalTurnUpload';
import { downloadRehearsalCoach, RehearsalCoachMemory, REHEARSAL_COACH_UNAVAILABLE, REHEARSAL_COACH_CODE_MISSING } from './rehearsalCoach';
import {executorModelFor,instructorModelChoices,withTurnModel} from './localRuntime/instructorModels';
import type { BrowserToolsForLocal, LocalRuntimeConfig } from './localRuntime';
import { confirmUnlessTurnEnds, createHumanWait } from './localRuntime/humanWait';
import { setLocalStallTimeoutProvider } from './localRuntime/stallWatch';
import { withBrowserOpenApproval } from './localRuntime/browserOpenApproval';
import { cliLoginOk, locateCli } from './localRuntime/cliLocate';
import { learnerRehearsalRuntime, instructorLocalRuntime, releaseGateNotice, releaseInstructorRuntime, shouldRecheckRelease, type ReleaseGateReason } from './localRuntime/releaseInstructorRuntime';
import { decideBrowserOpen } from './browserOpenDecision';
import { CHALK_EXTENSION_ID, ChalkContractHost, NO_LOCAL_RUNTIME_MESSAGE, connectionFor, contractModels, needsChalkPrompt, syncInstructorSession, type ContractOps, type ContractView, type LocalRunner, type RunTurnInput, type TurnEvent } from './chalkContract';
import { CHALK_INSTRUCTOR_TAB_COMMAND, chalkInstructorTabField } from "./chalkInstructorTab";
import { accountAllowanceEnding, FREE_DAILY_CAP_NOTICE, PENDING_PURCHASE_KEY, freeDailyCapReached, freeProxyEnding, freeRefillPending, passSpentNotice, trialEndNotice, trialEnding } from "./passPurchase";
import { allowanceEndCardView, endCardAdvertised, notifyOptinOffered } from "./trialEndCard";
import { openPersonalContinuation } from "./personalContinuationHost";
import { masDistribution, masRefusal } from "./distribution";
import { NOTIFY_OPTIN_ERRORS, notifySubmitted, plausibleEmail, setNotifySubmitted, submitNotifyOptin, withdrawNotifyOptin } from "./notifyOptin";
import { canonicalizeExistingPath, relativeEscapes } from "./workspaceRouting";
import { InstructorModeManager } from './instructorMode';
import { decideMode, profileFailureToStatus } from './modeDecision';
import { INSTRUCTOR_TOOL_PROFILE } from './localRuntime/instructorProfile';
import { ActivityConnectionError, activityConnections, canonicalRoot } from './activityConnections';
import { isProjectSwitchRequest, projectSwitchBrief } from "./publish/projectSwitch";

/** #3597 — the release gate state a provider holds; a module function keeps plain-object test hosts working (#3580). */
interface ReleaseGateHost {
  cachedProfile?: { rehearsal?: boolean } | null;
  releaseGateKey?: string;
  releaseGateInputs: { isInstructor: boolean; panelMode: string };
  releaseGateReason?: string;
  releaseRuntime: LocalRuntimeConfig | null;
  releaseRuntimeNotice: string;
}

/** #3597 — computes the release gate. Re-run when the key changes, or with `force` for a closed gate that may now open. */
async function refreshReleaseGate(host: ReleaseGateHost, isInstructor: boolean, panelMode: string, force = false): Promise<void> {
  const subscriptionSetting = vscode.workspace.getConfiguration('hypeproofChat').get<boolean>('instructorSubscription', false) === true;
  const rehearsal = !!host.cachedProfile?.rehearsal;
  const key = JSON.stringify([isInstructor, panelMode, subscriptionSetting, rehearsal]);
  if (!force && key === host.releaseGateKey) return;
  host.releaseGateKey = key;
  host.releaseGateInputs = { isInstructor, panelMode };
  const gate = await releaseInstructorRuntime({ isInstructor, panelMode, rehearsal, setting: subscriptionSetting }, {
    locate: (provider) => locateCli(provider),
    loginOk: (executable, provider) => cliLoginOk(executable, provider),
  });
  host.releaseRuntime = gate.ok ? gate.config : null;
  host.releaseRuntimeNotice = gate.ok ? '' : releaseGateNotice(gate.reason as ReleaseGateReason);
  host.releaseGateReason = gate.ok ? undefined : gate.reason;
}

/** The first-turn note a project switch leaves for the folder it opens (takeProjectSwitchBrief). */
const PROJECT_SWITCH_BRIEF_KEY = "hps.projectSwitch.brief.v1";
const PROJECT_SWITCH_BRIEF_TTL_MS = 24 * 60 * 60_000;
import { emptyActivityDraft, preservedDraftContent, validActivityDraft } from './activityDraft';
import type { ActivityDraft } from './activityDraft';
import { requireTurnTools, turnToolsDenialSource, retryTurnToolMode, turnToolMode, TurnToolModeError, turnToolsAvailability, validTurnToolMode, WebSearchActivity, type TurnToolMode } from './turnTools';
import { setFolderConsentPresenter, onFolderConsentChanged, folderConsentForFolder, folderConsentProfile, folderConsentState, folderNoAiRefusal, folderWriteRefusal, FolderConsentRefusal } from './folderConsentHost';
import { folderConsentApplies, canonicalFolder, isInsideFolder, folderNoAiCopy, folderShellRefusalNotice, folderShellUndecidedNotice } from './folderConsent';
import { freeBytesAt, lowDiskKey, lowDiskNotice, lowDiskThresholdBytes, LOW_DISK_SETTING, type LowDiskNotice, type Statfs } from './lowDisk';
import { askServiceStatus, nextServiceStatusAt } from './serviceStatus';
import { missingTaskFolder, missingTaskFolderNotice, repickedFolder, MISSING_TASK_FOLDER_FAILED, MISSING_TASK_FOLDER_NO_AI, MISSING_TASK_FOLDER_NOT_A_FOLDER, MISSING_TASK_FOLDER_PICK_LABEL, MISSING_TASK_FOLDER_PICK_TITLE, MISSING_TASK_FOLDER_UNDECIDED, FOLDER_CONSENT_TIMED_OUT } from './missingTaskFolder';
import { chatVisible, createTaskNotifier, watchChatSurface } from './finishNoticeHost';
import { TURN_SETTLING_REFUSAL, turnSettleSignal, waitAtMost } from './turnSettle';
import { verifyActivity } from './proxyClient';
import { fetchAccessView, sendBudgetRequest, accessProfile, type AccessState } from './accessClient';
import { availableModelSelection, selectedModel, modelSelectionScope, type SavedModelChoice, selectedEffort, observedEffortResult, type SavedEffortChoice } from './modelSelection';
import { modelEchoVerdict, modelEchoNotice, describeModelEcho, type ModelEchoInput } from './modelEchoHelpers';
/** Everything except the part that changes per turn — `resolved` is filled in when the response arrives. */
type ModelEchoContext = Omit<ModelEchoInput, 'resolved'>;
import * as vscode from "vscode";
import * as path from "path";
import { domainToUnicode } from "node:url";
import { LINK_CONFIRM_COPY, LinkConfirmRequest, type LinkConfirmPrompt } from "./linkConfirm";
import { FORM_NOTICE_MS, LinkNavigationGuard, OUTBOUND_NOTICE_MS } from "./linkNavigationGuard";
import { openStudioTab, studioTabs } from "./studioTabs";
import * as os from "node:os";
// hype-dental D-028 — photos attached as files: staged until sent, then moved into images/.
import { ImageStaging, stagingRootFor, attachedImageRefusal, attachedImageExt, safeAttachedImageName, attachedImagesNote, attachedImagesSavedLabel, attachedImagesFailedLabel, ATTACHED_IMAGE_DIR } from "./attachedImages";
import { imagePathsFromNotes, selectReferencedImagePaths, readWorkspaceReferenceImages, referenceImageFailuresNote } from "./referenceImages";
import { selectedExternalInstructions } from "./externalSkillCommands";
import { runImageEdit, selectedImageEditContext } from "./imageEditCommands";
import * as fs from "fs";
import { TaskActivityTurns, type TaskActivityEvent } from "./taskActivityHost";
import {createHash} from 'node:crypto';
import { HelpLightSeat } from "./helpLight";
import { TaskWorkspaceStore, TaskWorkspaceStoreError } from './taskWorkspaceStore';
import { TEMPORARY_TASK_NO_IMAGES, TEMPORARY_TASK_NO_WRITE, TEMPORARY_TASK_UNAVAILABLE, temporaryTaskProfile } from './temporaryTask';
import { CLEAR_CHAT_QUESTION, clearChatDetail } from "./clearChatWords";
import { STORE_RUN_NEEDS_SERVICE } from './skillStore';
import { DIFFERENT_QUESTION_REQUEST } from './questionConversation';
const STORE_RUN_TASKS_KEY = 'hps.store.runTasks.v1';
import { parseTaskAppearanceRequest } from './taskAppearance';
import type { TaskWorkspaceExpected } from './taskWorkspaceContract';
import { APPROVAL_PLACEHOLDER, approvalChoices, approvalMessage, approveArtifact } from "./artifactApproval.ts";
import {NativeObservationRecorder, OBSERVATION_TEXT_LIMIT, withoutCutMarks} from './nativeObservationRecorder';
import {FILE_COPY_LIMIT_BYTES, artifactText, capturedRecord, omissionText, omittedRecord} from './observationFileRecord';
import {OBSERVATION_FORMATS, validateFindings, validateObservation, asCapabilityModel, type ObservationBatch} from './nativeObservationContract';
import {acceptSubmit, learningEventRequest, learningState, type CompletionItem} from './learningStateHelpers';
import {FlowSession, flowErrorCode, flowLessonOf, flowNotice, learningTaskIdOf, runTaskFlowOn, runsTaskFlow, screenFlow, taskRecordIdOf, type FlowLesson, type FlowOutcome, type FlowSignal, type ShownFlow} from './taskFlowHelpers';
import {observationHeaders} from './proxyClientHelpers.ts';
import { TOKEN_KEY, resolveWorkspaceRoot, leaveRehearsalAfterReport, leaveRehearsalFromBandInPanel, markRehearsalReportSent } from "./extension";
import { rehearsalSeatActiveFor, rehearsalInsideFor, rehearsalStucksAt, checklistForReport, rehearsalRouteFor } from "./rehearsalSeat";
import { ISSUER_TOKEN_KEY } from "./mintStudentTokenHelpers";
import { REHEARSAL_RETURN_KEY, REHEARSAL_SEAT_KEY, REHEARSAL_REPORT_SENT_KEY } from "./rehearsalSeat";
// #4934 — the picked seat and the open verdict (pure; no secret).
import { type SeatAccountStatus } from "./instructorAccountIssuer";
import { readSeatChoice, writeSeatChoice, instructorOpenVerdict, learnerSeatLabelFor, openInstructorEntryVisible, decideSeatForRefresh, WhoamiDecisionRecord, SEAT_HEADER_INSTRUCTOR, INSTRUCTOR_SEAT_CONTEXT_KEY, decidedSeat, type DecidedSeat, type InstructorOpenVerdict } from "./instructorSeatChoice";
import { returnHeld } from "./rehearsalSeat";
import type { WhoamiStatus } from "./instructorMode";
import { proxyChat, askSeat, fetchProfileResult, readSeatRefusal, ProxyAuthError, ProxyTransportError } from "./proxyClient";
import { stoppedMessagesKey, stoppedMessagesOf, withStoppedMessage, type StoppedMessage } from "./stoppedMessages.ts";
import { rememberStoppedTurn, STOPPED_TURNS_KEY, stoppedTurnIds, withoutStoppedTry, withoutStoppedTurns } from "./stoppedTurns.ts";
import { helpLinesEnabled, moderationBlockOf, ModerationBlockError, safetyNoticeView, type ModerationBlock } from "./safetyNotice.ts";
import { TOKEN_MISSING_FRIENDLY, buildProxyHeaders, lessonBindingHeader, paidPassEndNotice, type ProfileFailure } from "./proxyClientHelpers";
import { resolveSdkBinaryForHost, runSdkCoach, SdkGatewayAuthError, SdkUnavailableError, type BrowserMcpHost } from "./sdkCoach";
import { fetchSdkSeed } from "./sdkSeedFetch";
import { sdkSeedOfferDecision, sdkSeedOnDemandEnabled, sdkSeedPlatformKey, sdkSeedUrls } from "./sdkSeedHelpers";
import { SDK_BINARY_MANIFEST } from "./sdkBinaryManifest";
import { SdkRequiredError, sdkSeedFailureNotice, sdkUnavailableOutcome, profileRequiresSdk } from "./sdkRequiredHelpers";

/** A download the user accepted that did not install; `shared` when this turn only waited on another turn's download. */
// `closed`: the download question ended with no answer (its window or the app closed), nothing was downloaded.
type SdkSeedFailure = { stage: string; shared: boolean; closed?: boolean };
import { StudioDoctorHost } from "./studioDoctorHost";
import { doctorAttachment, DOCTOR_CLASS_SDK_TEXT, type DoctorNotice } from "./studioDoctor";
import { ProblemTracker, problemDiagnostic, postAutoReport, problemDetailRows, problemOs, parseProblemAnswer, problemReportBody, problemReportUiState, type FailureFacts, type ProblemReportEntry, type ProblemDiagnostic, type ProblemFormReason, type ProblemReportAnswer } from "./problemReport";
import { AUTO_PROBLEM_REPORT_KEY, autoProblemReportEnabled, setProblemSink } from "./problemReportHost";
import { LogLineBuffer, WEBVIEW_ERRORS_KEY, rememberWebviewError, validWebviewErrors, webviewErrorRecord } from "./reportLogs";
import { logsAvailable, readSessionLogs } from "./reportLogsHost";
import { collectReportMetadata } from "./reportProblem";
import { confirmProblemReport, extractJtiUnverified, hashJti, postProblemReport, sanitizeRecentTurns } from "./reportProblemHelpers";
import { reportContactPlaceholder, reportContactPrompt, reportReceipt } from "./seatVocabulary";
import { acceptFocus, acceptWork, collapseSeat, materialReportPayload, rehearsalReport, turnLesson, workContext, type LessonFocus, type StepWork } from "./lessonFocus";
import { acceptStepMarks, forgetStepMarks, marksFor, rememberStepMark, servedStepMark, type LessonStepMark } from "./lessonStepMarks";
import { GOAL_REFUSAL_SENTENCES, STUDENT_GOAL_KEY, acceptGoalSave, goalRequestIdOf, goalViewOf } from "./studentGoal";
import { REFUSAL_COPY, bindingRefusalCode, candidateMatches, closeTurn, fetchTurnState, planPreflight, refusedTurnEnding, shouldRecheckEnforcement, tokenLessonSha } from "./lessonBinding";
import {
  coachSeatKeyFor,
  devSdkConfigRoot,
  sdkErrorDisplayText,
  sdkToolToActionRequest,
  seededSdkBinaryPath,
  summarizeToolInput,
  withCoachSeatLock,
} from "./sdkCoachHelpers";
import { describeCommandForApproval, shellApprovalFor } from "./shellPolicy";
import { approvalModeFor, approvalPresetBlockServed, presetForgetsAllows, presetRequiredKinds, servedApprovalPreset, stricterPreset, type ApprovalPresetId } from "./approvalPreset";
import { destructiveStaysInFolder } from "./shellFolderScope";
import { readOutward, resolveOutwardDestinations, type OutwardReading } from "./shellOutward";
import { OutwardMemory, hasNestedGitRepo, outwardPairKey, outwardScopeKey, runGitQuietly } from "./outwardMemory";
import { mentionsLinkTool, shellUnreadable } from "./shellLinkPolicy";
import { shellAllowedByFolderConsent, TASK_COMMAND_ALLOW_LABEL, TaskCommandAllows, taskCommandAllowScopeKey, taskCommandExact } from "./taskCommandAllow";
import { curriculumBase, extractTitle, galleryPublishAllowed, publishWorldConfirmed, resolveSiteBase, type GalleryRecord } from "./galleryPublish";
import { readSessionSnapshot, sendSessionSnapshot, snapshotItems, snapshotRecipient } from "./spoolUploader";
import { PublishSession } from "./publishSession";
import { PublishNoticeLedger } from "./publishNotice";

/** globalState key: CGP-ART-R-012 responsibility-notice acknowledgments, per owner digest per notice version. */
const PUBLISH_NOTICE_STATE = "hypeproof-chat.publishNoticeAcks";
import { EvidenceSession } from "./evidenceSession";
import { MemorySession } from "./memorySession";
import { SkillSession, completeSkillRequest, type SkillCompletion } from "./skillSession";
import { answerPromptSources, answerProposal, answerSources, applyWikiProposal, archiveNotes, brainIntent, brainIntro, brainName, brainSummary, coachContext, defaultIngestSession, firstCoachTurn, ingestReport, initWiki, josa, jsonFromText, loadState, newState, productTitle, proposalPreview, readNotes, renderWikiPages, ro, saveState, sessionCount, sessionFocus, sessionHash, sessionLabel, turnsFromEvents, wikiDir, wikiPrompt, writeFiles, writeWiki, type BrainIntent, type LearningWikiPlan, type WikiProposal, type WikiState } from "./learningWiki";
import { extractRenderableHtml, isPagePiece } from "./renderableHtml";
import { PIECE_ASK, type PageAsk } from "./pageAsk";
import { applyDeckProposal, applySlideText, deckPrompt, deckReport, deckRepairPrompt, refusedSlides, renderDeck, slideTextItems, type DeckProposal, type DeckRun, type DeckTemplate } from "./deckGenerator";
import { applySlidePatch, checkSlidePatch, slideChips, slideSuggestionPrompt } from "./slideSuggestion";
import { slideStudioProposal, slideStudioView } from "./slideStudio";
import { openSlideStudio, type SlideStudioUi } from "./slideStudioHost";
import { applyHumanized, humanizePrompt, type HumanizeProposal } from "./humanizer";
import { ReviewSession, directorAvailable } from "./reviewSession";
import { qrDataUrl } from "./testQr";
import {
  originOfUrl,
  planCoachBrowserTabs,
  coachTabSlot,
  isSameBrowserUrl,
  resolveLivePreviewUrl,
  pickRevealTabIndex,
  browserTabCoverage,
  toProxyToolResult,
  isLoopbackUrl,
} from "./browserControlHelpers";
import { isCurriculumRuntimeEnabled, isCrVerifyTool, CR_CONTEXT_KEY, CR_DIRECTOR_CONTEXT_KEY, CR_DIRECTOR_REPROBE_MS } from "./curriculumRuntime";
import { VerifySession, recordChecked, refusalText, verifyContext, verifyToolResult, type VerifyRecorderPort } from "./verifySession";
import { artifactVersionFor } from "./artifactVersion";
import type { ElementContext } from "./elementPick";
import { buildStyleTweak, previewValues, styleChanges, type StyleTweakState } from "./styleTweak";
import { checkAgentOrigin } from "./experimentBrowser";
import {
  crContextKeyValue,
  ElementQueue,
  SdkCrResults,
  withElementText,
  turnImages,
  recordProxyCrResult,
  recordElementCapture,
  proxyTurnBrowser,
  crResultHistory,
  crResultEntries,
  assessmentBatch,
  roomGuardedSink,
  crResultsMenu,
  clearStoredResults,
  CR_BYTES_CONTEXT_KEY,
  CR_BYTES_OWNERS_STATE,
  CR_PROJECTS_STATE,
  CrProjectMemory,
  crAllowedOrigins,
  crBytesOwner,
  crBytesOwnersAfter,
  type BlobSink,
} from "./crHostWiring";
import { FileRecordStorage, LOCAL_RECORD_DIR } from "./localRecordFile";
import { LocalRecord } from "@hypeproof/measurement-core/local-record";
import {
  toMcpToolResult,
  SiteCheckViewports,
} from "./browserMcp";
import { instructorLocalBrowserTools } from "./localRuntime/instructorBrowserTools";

// #525 — a plain editor command registered in the core. The browser-only API cannot
// bring a tab to the front (BrowserTab has no show()/reveal()), so this path is used
// instead. `openEditorAtIndex` opens by 0-based index within the **active group**
// (core editorCommands.ts) — which is why activating the group comes first.
/** The `/1` key is kept byte-for-byte and only `/2` uses a different slot. See the comment above. */
const observationKey = (b: {format?: string; scope: string; program: string}) =>
  'hps.observation.'+(b.format === 'hps-observation/2' ? '2' : '1')+'.'+b.scope+'.'+b.program;

const FOCUS_FIRST_GROUP = "workbench.action.focusFirstEditorGroup";
const FOCUS_SECOND_GROUP = "workbench.action.focusSecondEditorGroup";
const OPEN_EDITOR_AT_INDEX = "workbench.action.openEditorAtIndex";

// Instructor-mode browser tool definitions — use the canonical defs from browserMcp.ts
// so the description and inputSchema stay in sync with the student SDK path.
import { PreviewProvider, sanitizeQuestResult } from "./previewProvider";
import {
  matchWorldRef,
  isGuestListRequest,
  guestListMessage,
  WORLD_ARCHIVE_DIR,
  worldArchiveFileName,
  worldArchiveTitle,
  shouldArchiveWorld,
  worldEngineUrls,
  openWorldNotice,
  isWorldCohort,
  openWorldKeyForCohort,
} from "./chatPanelHelpers";
import {
  approvalCopyFor,
  approvalFallbackTitle,
  asSubject,
  browserApprovalTitle,
  coachDegradedNotice,
  degradedLineId,
  pageAttachedNotice,
  profileNotReadyNotice,
} from "./coachIdentity.ts";
import { freeSeatRefill } from "./freeStart.ts";
import { isFreeSeat, profileAudience, seatAudience, type SeatAudience } from "./seatVocabulary.ts";
import { mayBeAccountSeatRecord } from "./reflectionSeat.ts";
import { classifyDenial, denialCopy, lessonFeatureOff } from "./denialSource.ts";
// A5 (ADR 0011) — the front-line orchestrator's panel side: the switch, the roster's labels,
// the seat's session and the host arguments runSdkCoach takes.
import { resolveOrchestrator, type OrchestratorEvent, type OrchestratorHostArgs } from "./orchestratorSurfaces";
import { agentLabel, rosterAgent, type ServedRoster } from "./agentRoster";
import { OrchestratorSession } from "./consultTool";
import { adultArchiveTimelineLabel, archiveBeforeOverwrite } from "./adultArchive";
import { artifactHistoryStore, captureArtifactVersion, reviewTurnFiles, listRestorePoints, restoreArtifactVersion, changeCount, diffRestorePoint, dropRestorePoint, restoreToPoint, scanFolder, scanForPoint, takeRestorePoint, turnRestoreStoreDir, folderFitsRestoreLimits, TurnWriteTracker, TRACKED_SHELL_NOTICE, trackedTooLargeLine, type RestoreManifest, type TrackedCapture } from "./turnRestore";
import { readWorkspaceThumbnail } from "./artifactThumbnail";
import { MY_WORKS_EDITOR, MY_WORKS_OPEN_REFUSED, resolveMyWorksFile } from "./myWorksOpen";
import { ArtifactProvenanceRecorder, noteHostWrite, setHostWriteSink, type HostWriteActor } from "./artifactProvenance";
import { previewReviewBar, type TurnReviewView } from "./turnReviewView";
import type { PreviewReviewAction } from "./previewProvider";
import { capturePageResult, pageResultState } from "./pageCardPresentation";
import { buildPageCard, cardPage, handlePageCardAction, PageCardRegistry, readPageInFolder, recheckFileInFolder, recordedRoot, resolvePageInFolder, SAVED_PAGE_CARDS_KEY, savedPageCards, withoutSavedPageCards, withSavedPageCard, type PageCardMessage, type PageCardPlace } from "./pageCardHost";
import { DECK_PDF_COPY, exportDeckPdf, type CdpSend } from "./deckPdf";
import { PAGE_PDF_COPY, exportPagePdf, pdfNameFor } from "./pagePdf";
import type { StudentGoalView } from "./studentGoal";
import { CdpSession, type CdpTab } from "./cdpSession";
import { BrowserDownloadWatcher } from "./browserDownloadWatcher";
import { DOWNLOAD_ACTION_COPY, downloadPolicy, resolveDownloadedFile, type DownloadNotice } from "./browserDownloads";
import { cohortOfProfile, SAFE_PARTITION, sessionForCohort } from "./safeSessionPolicy";
import { LiveServer } from "./liveServer";
import { PreviewSurfaceRequests } from "./previewSurfaceRequests";
import { recoverLearnerPreview, isLoopbackPreview, previewPagePath, previewPageUrl, type ArtifactState, type PreviewTabsState } from "./previewRecovery";
import { browserRememberLabel, browserTarget, cleanName } from "./browserTargetHost";
import { learnerToolLine, UNKNOWN_TOOL_LINE } from "./toolLineLabel";
import { WriteApprovalRequest } from "./writeApprovalPrompt";
import { isWriteToolName, writePathLine, writePathEntries, writeScopeKeys, writeTargetsFromPayload, type WritePathEntry } from "./writeApprovalPaths";
import { asWriteEdit, existingFingerprint, readExistingText, writeChangeComparison, writeChangeView } from "./writeApprovalChange";
import { pageErrorAsk, type PageError } from "./pageError";
import { measurePreview, probePreviewPage, runPreviewRecoveryAction, type PreviewSignals } from "./previewFailure";
import { BrowserControl, type BrowserToolCall, type CrBrowserOptions } from "./browserControl";
import { BROWSER_SETTINGS_LOCK_KEY, browserSettingsLockFrom, browserSettingsLockOf, browserSettingsReverts, browserSettingsWritable, BROWSER_SETTINGS_REWRITE_MS, LinkOpenLimiter, linkHostDisplay, type LinkSource, learnerLinkPolicy, linkSeatKey, resolveBrowserSafety, routeExternalLink, SAVED_LINK_SAFETY_KEY, savedLinkSafetyFor, savedLinkSafetyFrom, savedLinkSafetyStale, type ExternalLinkRoute } from "./browserSafetyHelpers";
import { reduceMotionForced, withReducedMotionAttr } from "./motionPreference";
import { normalizeTextSize, TEXT_SIZE_KEY } from "./textSize";
import { LESSON_TIPS_KEY, LessonTipsPreference } from "./lessonTips";
import { VOICE_TIP_KEY, voiceTipDue, voiceTipStore, withVoiceTipSeen } from "./voiceTip";
import { VOICE_SOUNDS_KEY, VoiceSoundsPreference } from "./voiceSounds";
import { MIC_INPUT_KEY, readMicChoice, writeMicChoice } from "./micInput";
import { READ_ALOUD_VOICE_HINT_KEY, READ_ALOUD_VOICE_KEY, acceptVoiceChoice, acceptVoicePick, readStoredVoiceUri, voicePickLine } from "./readAloudVoicePrefs";
import { VOICE_CONVERSATION_MODE_KEY, readConversationMode, writeConversationMode } from "./voiceConversationMode";
import { RunFailureTracker, hintSeatFor, joinTurnContext } from "./runFailureHint";
import { nicknameContext, nicknameKeyForScope, nicknameSeat, screenNickname } from "./learnerNickname";
import { CapabilityChangeTracker, lessonCapabilityRows, seatAiCapabilities, type SeatInputs } from "./capabilityChange";
import { LessonSettingsChangeTracker, lessonSettingsChangeApplies, type LessonSettingsNotice } from "./lessonSettingsChange";
import { buildPageAttachment, type PageAttachmentPreview } from "./pageContext";
import { RemovalSlot, validUndoId } from "./removalUndo";
import { fileAttachAllowed, readWorkspaceTextFile, FILE_REFUSAL_COPY, FILE_RETRY_NOTICE, ATTACH_AGAIN_NOTICE, ASK_ABOUT_FILE_CONTEXT_KEY } from "./fileAttachment";
import { acceptMaterialMarks, CONTEXT_EXCLUSION_COPY, rebuiltContext, rememberMaterialMark, replayHistory, sentMaterialIds, withExclusion } from "./contextExclusion";
import { addMaterialDrop, addMaterialFile, checkMaterialUrl, listMaterialFolder, loadManifest, materialsManifestFile, materialsView, saveManifest, selectedMaterialsText, unavailableSelected, withLearnerItem, withoutItem, MATERIALS_COPY, MATERIALS_MAX_SELECTED, type MaterialsView } from "./activityMaterials";
import { chatUpdateOffer, classUpdateHold, freezeHoldsUpdate, updateFreeze } from "./updateCheckerHelpers";
import { extractAgentMd } from "./agentHandoff";
import { compactionLineId, CONTEXT_COMPACT_NOTE, trimBoundaryId } from "./contextTrim";
import { DELEGATION_ICON, DelegationTracker, delegationHeader, delegationResultLabel, NO_ANSWER_REASON, TURN_FAILED_REASON } from "./delegationRow";
import {
  clampTimeline,
  emptyTimeline,
  modelHistory,
  timelineDelta,
  timelineEnd,
  timelineStart,
  timelineTool,
  type TimelineState,
  type ToolEntry,
} from "./chatTimeline";
import { editResendPayload, latestUserTurn, modelConversation, validEditTarget, versionCount } from "./editResend";
import { parseVerdictRequest, promptIdFor, verdictTargets, type VerdictEvent } from "./answerVerdict";
import { capturePageContext } from "./nativeBrowser";
import { openMicrophoneSettings } from "./voiceMicSettings";
import { transcribeClip, readAcknowledged, withAcknowledged, seatKeyOf, VOICE_DISCLOSURE_KEY, type TranscribeResult } from "./voiceHost";
import { readServedVoice, VOICE_POLICY_VERSIONS } from "./voiceServed";
import { runShowThis, showThisMenu, ShowThisLedger, SHOW_THIS_COPY, withRevision, isOwnPreviewTab, type ShowThisEnv } from "./voiceShowThis";
import { isShowThisRequestId } from "./voicePopupHelpers";
import { isGeneralBrowserOpenRequest } from "./browserIntent";
import { validateAndRepairHtml, type HtmlStructureResult } from "./htmlStructure";
import {
  PASTED_IMAGE_DIR,
  parsePastedImage,
  pastedImageFailureLabel,
  pastedImageName,
  pastedImageNote,
  pastedImageSavedLabel,
} from "./pastedImages";
import {
  ChatMessage,
  CoachInfo,
  HostMessage,
  ResolvedProfile,
  WebviewMessage,
  ActionRequest,
} from "./protocol";
import { applyCarryoverDecision, carryoverAdvertised, carryoverState, type CarryoverStores } from "./trialCarryoverHelpers";
import { carryoverStoresFor, taskWorkspaceRoot, taskWorkspaceScope } from "./trialCarryoverSource";
import { TASK_MOVE_UNKNOWN_REASON, taskMoveTarget, taskMoveView, type TaskMoveView } from './taskMove';
import {
  isShowIntent,
  clampHistory,
  HISTORY_MAX,
  sanitizeCoachInput,
  abortAllStreams,
  resolveCoach,
  labelsForProfile,
  LEGACY_HISTORY_KEY,
  LEGACY_COACH_KEY,
  LEGACY_COACH_RITUAL_DONE_KEY,
  HISTORY_MIGRATION_DONE_KEY,
  COACH_MIGRATION_DONE_KEY,
  historyKeyForCohort,
  coachKeyForCohort,
  coachRitualDoneKeyForCohort,
  stateBucketId,
  extractCohortIdUnverified,
  decodeTokenPayloadUnverified,
  browserToolLogLine,
  AiDisclosureGate,
  sdkFallbackLogLine,
  resolveCoachRuntime,
  classifyTurnError,
  sdkTurnEndFailure,
  lessonStepSignal,
  closePendingLine,
  WRITE_TOOL_NAMES,
  resolveInstructorTokenFromSecrets,
  looksLikeIssuerTokenUnverified,
} from "./chatPanelHelpers";
import { buildChatPanelCsp } from "./cspBuilder";
import { toolActivityMode, workPhrase, WorkLine, THINKING_PHRASE, NEXT_STEP_PHRASE, PREVIEW_PHRASE } from "./toolActivity";
import { StepLines } from "./longStepHint";
import { DOWNLOAD_PENDING_KEY, DOWNLOAD_UNFINISHED_TEXT, countSecurityQuestions, firstReplyQuestionEvents, recordSecurityQuestion, saveQuestionCount } from "./downloadQuestion";
import { STUDIO_FOLDERS_KEY, studioFolderRecordOf } from "./studioFolderTrust";
import {
  SessionSpool,
  spoolIdentityFromToken,
  traceMsgToWorkflowRecord,
  type SpoolArtifactSource,
} from "./sessionSpool";
import type { ProxyStreamUsage } from "./proxyClientHelpers";
import { SitePublisher, SITE_PUBLISH_CONTEXT_KEY } from "./publish/publishHost";
import { childGuardianNotice, isChildSeat } from "./childProfile";
import type { PublishEndpoints } from "./publish/publishConfig";
import { sitePublishAllowed, type AccessCheck } from "./publish/publishContract";
import { nextFreeFolder } from "./publish/githubContinue";
import type { GithubContinueSource } from "./startPage";
import { isMinorProfile } from "./sdkCoachHelpers";
import { LAST_SEAT_CHILD_KEY, SEAT_EXTENSIONS_KEY, reportInsteadFor } from "./childSeatReport";
import { ActivityMemory, MemoryStoreError, personalMemoryActivity } from "./activityMemory";
import { MemoryWriteLedger } from "./memoryWrite";
import { MEMORY_REMEMBER_TURN_CAP, type MemoryRememberHost } from "./memoryRememberTool";
import { MEMORY_WRITE_COPY, isMemoryWriteId, memoryWriteLabel } from "./memoryWriteLine";
import { MEMORY_FOLDER_LABEL } from "./activityMemoryView";
import { MEMORY_NOTICE_KEY, markMemoryNoticeSeen, memoryNoticeDue, memoryNoticeSeen, type MemoryNoticeView } from "./memoryNotice";
import { TASK_MEMORY_COPY, TASK_MEMORY_KEY, acceptTaskMemory, setSwitches, switchesFor, useLocked, type TaskMemoryView } from "./taskMemorySwitches";
import { insideFolder } from "./memoryPathCheck";
import { watchMemoryEditorSaves } from "./memoryEditorSaves";
import { FOLDER_GUARD_COPY, pruneQuarantine, purgeTaskQuarantine, revertTurnChanges, snapshotMemoryFolder, type Snapshot } from "./memoryFolderGuard";
import { MEMORY_USE_KEY, acceptMemoryUse, excludedIds, memoryUseContext, memoryUseItems, memoryUseMarks, rememberMemoryUse, setMemoryExcluded, type MemoryUseItem } from "./memoryUse";
import { perfTraceSeatAllowed } from "./perfTrace";
import { CHECKPOINT_MESSAGE_MAX, checkpointApplies, checkpointStoreDir, cleanCheckpointMessage, listCheckpoints, saveCheckpoint, suggestCheckpointMessage } from "./checkpoint";
import type { QuitGuardActivity } from "./quitGuardHelpers";
import { draftHasContent } from "./autoUpdate";
import { describeLoopbackServer } from "./previewServerFacts";
import { FunnelReporter, entryOutcome, funnelOs, funnelProfileStep, funnelToolKind, isTrialGrantToken, parseTrialEventsProbe, trialEventsUrl, usesTraceRoute, type ToolResultKind } from "./funnelEvents";
import {
  ArtifactChangeGate,
  startHeartbeat,
  type HeartbeatPinger,
  type LivenessEvent,
} from "./heartbeat";

/**
 * Approval modal copy. It says in Korean what is about to happen, per `kind`, and the
 * confirm button is the verb of that action — `저장`/`위임` makes what is being
 * approved clearer than `Approve` does. Cancel is not written here: VS Code always
 * adds it.
 *
 * #747 — the titles live in `coachIdentity.approvalCopyFor(name)` and are built
 * from the resolved AI name (lesson-fixed, student-chosen, or "코치"). With the
 * default name they are byte-identical to the previous literals here.
 */


/** #751 U3 — what the webview said was imported, reduced to the two fields the record keeps. Anything malformed is dropped. */
function promptRefs(raw: unknown): Array<{ object_id: string; revision: number }> | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out = raw.filter((r) => r && typeof r.object_id === "string" && /^[A-Za-z0-9-]{8,64}$/.test(r.object_id) && Number.isSafeInteger(r.revision) && r.revision > 0).slice(0, 8).map((r) => ({ object_id: r.object_id as string, revision: r.revision as number }));
  return out.length ? out : undefined;
}
/** #751 U3 — the switch was recorded but the new profile could not be verified: the turn is not sent, the input is returned. */
class LessonBindingPreflightError extends Error {}

/** What one 팀 브레인 run tells the student (one short sentence per line) and the page to open when it worked. */
interface BrainRun { lines: string[]; open?: string }
/** A coach turn's restore point; `tracker` only on a folder too large for a whole-folder point (#3427). */
interface TurnRestoreHandle { store: string; root: string; point: RestoreManifest; taskKey: string; pageCardScope?: string; tracker?: TurnWriteTracker }
/** CGP-KNOW-R-021 — where a download line goes: the activity and task open when the download began. */
interface DownloadDestination { store: TaskWorkspaceStore | undefined; taskId: string | undefined; activityId: string | undefined; historyKey: string }

// ── The front-line orchestrator, panel side (A5; ADR 0011, spec §5.1, §5.2, §6.3) ──
// Pure (no vscode), exported for test/orchestrator-panel.smoke.mjs. Without a roster this
// seat may use, every one of them answers "off", and the panel does what it did before A5.

/**
 * The served roster this seat runs under, or null: an older Service, the cohort's flag off,
 * the header-less answer, a minor or unknown tier, or a roster the parser refuses. The same
 * switch runSdkCoach uses (A4 resolveOrchestrator); the host arguments are this panel.
 */
export function orchestratorRosterFor(profile: ResolvedProfile | null | undefined): ServedRoster | null {
  const resolved = resolveOrchestrator(profile, {});
  return resolved.on ? resolved.roster : null;
}

/**
 * The modal a machine that lists `consultHelper` in requireApprovalFor shows (spec §5.1): who is
 * asked, on which model, the question, and what the helper can and cannot do. Without that
 * setting a consult never reaches it.
 */
export function consultApprovalCopy(
  coachName: string,
  roster: ServedRoster | null,
  payload: unknown,
): { message: string; verb: string } {
  const p = payload && typeof payload === "object" ? (payload as { agent?: unknown; question?: unknown }) : {};
  const name = typeof p.agent === "string" ? p.agent.trim().slice(0, 40) : "";
  const agent = roster && name ? rosterAgent(roster, name) : undefined;
  const who = agent ? agentLabel(agent) : name || "도우미";
  const question = typeof p.question === "string" ? p.question.trim().slice(0, 400) : "";
  return {
    message:
      `${asSubject(coachName)} 도우미에게 물어보려고 해요:\n\n` +
      `${who}${question ? `에게: ${question}` : ""}\n\n` +
      "도우미는 대화 기록 없이 작업 파일의 일부만 보고, 파일을 고치지 않아요.",
    verb: "묻기",
  };
}

function withoutIcon(label: string, icon: string): string {
  return icon && label.startsWith(icon) ? label.slice(icon.length).trimStart() : label;
}

/**
 * The timeline line an orchestrator event becomes (spec §5.2), or null for one the learner is
 * not shown. Quiet by default: one line per consult (running → done | error, in place), one
 * line per page per turn for the site check (the latest verdict, in place), one per archive,
 * and the busy notice. The diff summary goes to the coach only (A4 D13). A4 builds each label
 * with its icon in front; the line draws the icon itself, so it is taken off the label.
 */
export function orchestratorToolEntry(event: OrchestratorEvent, turnId: string): ToolEntry | null {
  const at = typeof event.at === "number" && Number.isFinite(event.at) ? { at: event.at } : {};
  if (event.kind === "notice") return { id: event.id, icon: "⏳", label: event.text, state: "done", ...at };
  if (event.kind === "consult") {
    return { id: event.id, icon: event.icon, label: withoutIcon(event.label, event.icon), state: event.state, ...at };
  }
  if (event.name === "diff") return null;
  if (event.name === "site_check") {
    // `done` whatever the verdict (spec §5.2's table): the check ran, and the label says what it
    // found, 통과 or 넘침 or 미확인 — never a pass it did not measure. The error state is for a line
    // the learner must act on (#746 B4); a failing page is the coach's to fix.
    return {
      id: `check:site_check:${turnId}:${event.path}`,
      icon: event.icon,
      label: withoutIcon(event.label, event.icon),
      state: "done",
      ...at,
    };
  }
  return { id: event.id, icon: event.icon, label: withoutIcon(event.label, event.icon), state: "done", ...at };
}

/** The learner's own goal for this lesson revision, as a consult may attach it (`learner_goal`). */
export function learnerGoalText(view: StudentGoalView | null | undefined): string | null {
  const goal = view?.goal?.trim();
  if (!goal) return null;
  const criteria = (view?.criteria ?? []).map((c) => c.trim()).filter(Boolean);
  return criteria.length ? `${goal} (완료 기준: ${criteria.join(" · ")})` : goal;
}

/**
 * What runSdkCoach takes as `orchestrator` (A4 OrchestratorHostArgs): this seat's session, the
 * timeline, and the learner's goal. Passing it is the panel saying it runs the orchestrator;
 * runSdkCoach still turns it on only for a seat the served roster is on for.
 */
export function orchestratorHostArgs(deps: {
  session: OrchestratorSession;
  turnId: string;
  post: (entry: ToolEntry) => void;
  learnerGoal: () => string | null;
}): OrchestratorHostArgs {
  return {
    session: deps.session,
    onEvent: (event) => {
      const entry = orchestratorToolEntry(event, deps.turnId);
      if (entry) deps.post(entry);
    },
    learnerGoal: deps.learnerGoal,
  };
}

/** The director overview did not open: no instructor token, the Service said no, or it did not answer (source unknown). */
const DIRECTOR_REVIEW_UNAVAILABLE = denialCopy({ source: "unknown", feature: "주간 리뷰 디렉터 화면", reason: "강사 토큰이 없거나, 서비스가 이 화면을 열어 주지 않았어요", next: "강사 토큰을 확인한 뒤 다시 열어 보세요" });

/** Shown when the learner keeps unsent annotations instead of leaving (REQ-ART-03). */
const ANNOTATION_LEAVE_KEPT = '표시를 그대로 두었어요. 계속 고친 뒤 다시 활동을 바꿔 주세요.';
/** CGP-CHAT-R-023 — served lesson step per user message id (lessonStepMarks.ts). */
const STEP_MARKS_KEY = "hps.lessonStepMarks";
const MATERIAL_MARKS_KEY = "hps.materialTurnMarks";

/** What the transport or the agent program is known to have said about a failed turn. */
function sendEvidence(err: unknown): FailureEvidence {
  return err instanceof ProxyAuthError || err instanceof ProxyTransportError
    ? { ...err.evidence, ...(err instanceof ProxyAuthError ? { kind: err.kind } : {}) }
    : err && typeof err === "object" ? { status: (err as FailureEvidence).status, ...(err as { evidence?: FailureEvidence }).evidence } : {};
}

/**
 * REQ-KNOW-68 — the Service's own word that the class of this seat is over, not open or paused, or null. The agent program hands on only
 * the sentence of a refusal, not its code; then the Service is asked once for the code. So it is for a turn that ended after being
 * refused for the whole time: a pause that came in the middle of an answer looks like an outage there. Any other answer changes nothing.
 */
async function classClosedEvidence(err: unknown, profile: ResolvedProfile | null | undefined, current?: { proxyUrl: string; token?: string; signal?: AbortSignal }): Promise<FailureEvidence | null> {
  if (profile?.activity_kind !== "classroom") return null;
  let evidence: FailureEvidence | null = sendEvidence(err);
  const waited = err instanceof TurnDelayError;
  if ((waited || (evidence.status === 403 && !evidence.code && !evidence.type && !evidence.kind)) && current?.token) evidence = await readSeatRefusal(current.proxyUrl, current.token, current.signal);
  const cause = evidence && activityFailure(evidence, "classroom")?.cause;
  return cause && (CLASS_CLOSED_CAUSES.includes(cause) || (waited && cause === "paused")) ? evidence : null;
}

/** The screen of a class that is not open says that the made things are still here only when the work folder holds files. */
function withFiles<T extends ActivityUnavailable | null | undefined>(unavailable: T, root: string | undefined): T {
  if (!unavailable || !root || !CLASS_CLOSED_CAUSES.includes(unavailable.cause)) return unavailable;
  const visible = (dir: string) => fs.readdirSync(dir, { withFileTypes: true }).filter(e => !e.name.startsWith(".") && e.name !== "node_modules");
  try {
    const top = visible(root);
    const any = top.some(e => e.isFile()) || top.some(e => e.isDirectory() && visible(path.join(root, e.name)).some(i => i.isFile()));
    return any ? { ...unavailable, files: true } : unavailable;
  } catch { return unavailable; }
}

/** #5479 — the context key of the palette's "HypeProof: 학생 모드로 돌아가기" (instructor seat only). A free function, not a
 * method: harnesses that build a provider from parts of the prototype reach invalidateProfile without it. */
function publishInstructorSeatContext(on: boolean): void {
  void (async () => vscode.commands.executeCommand("setContext", INSTRUCTOR_SEAT_CONTEXT_KEY, on))().catch(() => undefined);
}

const safetyNoticeFor = (block: ModerationBlock, profile: ResolvedProfile | null | undefined) =>
  safetyNoticeView(block, { helpLines: helpLinesEnabled(profile), audience: profileAudience(profile) });

export class ChatPanelProvider implements vscode.WebviewViewProvider {
  private effortNotice?: string;
  /** #897 H-13 — has the model-substitution notice already been attached to this turn? One turn per seat (REQ-M37 ③). */
  private modelNoticeTurn?: string;
  private effortScope?: string;
  private effortResult?: import('./protocol').ChatConfig['effortResult'];
  private effortTurn?: { id: string; url: string; token: string; scope: string };
  /**
   * A5 — the orchestrator session of the seat this window runs (spec §3.2: uses per session,
   * the last check of each page, failure events). Another seat starts a new one, and so does
   * "대화 지우기". The Service keeps its own per-session cap either way.
   */
  private orchestratorState?: { seatKey: string; session: OrchestratorSession };
  private orchestratorSessionFor(seatKey: string): OrchestratorSession {
    if (this.orchestratorState?.seatKey !== seatKey) this.orchestratorState = { seatKey, session: new OrchestratorSession() };
    return this.orchestratorState.session;
  }

  private async refreshEffortResult(): Promise<void> {
    const turn = this.effortTurn;
    if (!turn) return;
    let result: import('./protocol').ChatConfig['effortResult'] = {state:'unknown',requests:[]};
    try {
      const response = await fetch(`${turn.url.replace(/\/$/,'')}/request-settings/${encodeURIComponent(turn.id)}`, {
        headers:{authorization:`Bearer ${turn.token}`}, signal:AbortSignal.timeout(5000),
      });
      if (response.ok) {
        result = observedEffortResult(await response.json());
      }
    } catch { /* Retrieval cannot fail the conversation; unknown stays visible. */ }
    if (this.effortTurn !== turn || await this.context.secrets.get(TOKEN_KEY) !== turn.token) return;
    this.effortResult = result;
    await this.postConfig();
  }

  private attemptWrite?: Promise<void>;
  private nativeObservation: NativeObservationRecorder | null = null;
  private nativeHistoryScope: string | null = null;
  private readingTask?: { store: TaskWorkspaceStore; ownerTaskId: string; id: string };
  private taskWorkspace?: { activityId: string; store: TaskWorkspaceStore; ready?: Promise<void> };
  /** Failed turns are not in durable history yet; keep only bounded, task-bound retry metadata. */
  private turnRequests = new Map<string, { scope: string; message: ChatMessage }>();
  /** CGP-CHAT-R-029 — the one removed file/page chip and the one rename that 되돌리기 can still put back. */
  // Created on first use: test harnesses build the provider with Object.create, which skips field initializers.
  private removedFileSlot?: RemovalSlot<{ preview: import("./protocol").FileAttachmentPreview; modelText: string; root: string }>;
  private removedPageSlot?: RemovalSlot<{ context: string | null; image: string | null; notice: string | null; attachment: import("./pageContext").PageAttachmentPreview }>;
  private get removedFile() { return this.removedFileSlot ??= new RemovalSlot(); }
  private get removedPage() { return this.removedPageSlot ??= new RemovalSlot(); }
  private renameUndo: { id: string; store: object; undo: import("./removalUndo").RenameUndo<'default' | 'automatic' | 'manual'> } | null = null;
  private turnRequestScope(): string {
    return JSON.stringify([activityConnections(this.context)?.scope ?? this.nativeHistoryScope ?? '', this.currentTaskStore?.()?.getView().activeTaskId ?? null]);
  }
  private retryMessages(): ChatMessage[] {
    const scope = this.turnRequestScope();
    return [...this.getHistory(), ...[...(this.turnRequests ?? new Map()).values()].filter(value => value.scope === scope).map(value => value.message)];
  }
  /** The request a new chat may start from: the last one, never a stopped one (REQ-CGP-LEARN-13). */
  private lastRequestText(): string {
    const stopped = this.stoppedTurns();
    return this.retryMessages().filter(message => message.role === 'user' && !stopped.has(message.id)).at(-1)?.content ?? '';
  }
  private rememberTurnRequest(text: string, mode: TurnToolMode, id?: string, retrySourceId?: string, editOf?: string): string {
    if (id !== undefined && (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(id))) throw new TurnToolModeError('요청 식별자를 확인할 수 없습니다. 입력은 그대로 보관됩니다.');
    const userId = id ?? randomId();
    const previous = this.retryMessages().find(message => message.id === userId);
    if (previous && (retrySourceId !== userId || previous.content !== text || turnToolMode(previous.toolMode) !== mode)) throw new TurnToolModeError('이미 보낸 요청입니다. 원래 요청의 다시 보내기를 사용해 주세요.');
    this.turnRequests ??= new Map();
    this.turnRequests.set(userId, { scope: this.turnRequestScope(), message: { id: userId, role: 'user', content: text, createdAt: Date.now(), toolMode: mode, ...(editOf ? { editOf } : {}) } });
    while (this.turnRequests.size > 64) this.turnRequests.delete(this.turnRequests.keys().next().value!);
    return userId;
  }
  /**
   * CGP-CHAT-R-002 — the prompts an edit may target: the saved conversation plus a failed request
   * newer than it (failed turns are not saved, but their bubble is the latest one on screen; a stopped one has left it).
   */
  private editableHistory(): ChatMessage[] {
    const history = this.getHistory();
    const ids = new Set(history.map(message => message.id));
    const lastSaved = latestUserTurn(history)?.message.createdAt ?? -1;
    const scope = this.turnRequestScope(), stopped = this.stoppedTurns();
    const failed = [...(this.turnRequests ?? new Map()).values()]
      .filter(value => value.scope === scope && !ids.has(value.message.id) && !stopped.has(value.message.id) && value.message.createdAt > lastSaved).map(value => value.message);
    return [...history, ...failed.slice(-1)];
  }
  /** Refuses an edit of anything but the latest prompt group, and any edit from instructor mode. */
  private requireEditTarget(editOf: unknown): void {
    if (ChatPanelProvider.learnerClosed(this) || !validEditTarget(visibleAttempts(this.editableHistory()).items, editOf)) {
      throw new TurnToolModeError('마지막으로 보낸 메시지만 고칠 수 있어요. 고친 내용은 입력창에 남겨 두었어요.');
    }
  }
  /** REQ-CGP-LEARN-13 — stopped requests of "기록 없이 묻기": in memory only. */
  private temporaryStopped?: Set<string>;
  private stoppedTurns(): Set<string> {
    return new Set([...stoppedTurnIds(this.context?.workspaceState?.get(STOPPED_TURNS_KEY)), ...this.temporaryStopped ?? []]);
  }
  private async rememberStoppedTurn(id: string, temporary: boolean): Promise<void> {
    if (temporary) { (this.temporaryStopped ??= new Set()).add(id); return; }
    try { await this.context.workspaceState.update(STOPPED_TURNS_KEY, rememberStoppedTurn(this.context.workspaceState.get(STOPPED_TURNS_KEY), id)); }
    catch { (this.temporaryStopped ??= new Set()).add(id); }
  }
  /** The open task (its id is unique), else the activity's own conversation. */
  private stoppedMessagesKey(taskId: string | null | undefined = this.currentTaskStore?.()?.getView().activeTaskId): string {
    return stoppedMessagesKey(taskId ?? this.historyKey());
  }
  private async postStoppedMessages(): Promise<void> {
    await this.post({ type: "stoppedMessages", messages: stoppedMessagesOf(this.context.workspaceState.get(this.stoppedMessagesKey())) });
  }
  private async forgetStoppedMessages(taskId?: string): Promise<void> {
    await this.context.workspaceState.update(this.stoppedMessagesKey(taskId), undefined);
  }
  private interruptedHistory?: { scope: string; messages: ChatMessage[] };
  private interruptedHistoryError(): string | null {
    return this.interruptedHistory?.scope === this.turnRequestScope()
      ? '받은 대화를 저장하지 못했습니다. 이 화면을 닫기 전에 필요한 내용을 복사해 주세요.' : null;
  }
  private async retryInterruptedHistory(): Promise<void> {
    const pending = this.interruptedHistory;
    if (!pending || pending.scope !== this.turnRequestScope()) return;
    try { await this.appendHistory(pending.messages); }
    catch { throw new Error(this.interruptedHistoryError()!); }
    if (this.interruptedHistory === pending) {
      this.interruptedHistory = undefined;
      await this.post({ type: 'taskWorkspaceError', error: null, historySaveFailed: true });
    }
  }
  private taskChanging = false;
  private sourceOpening?: string;
  /** Only this flow's tab can be reused/replaced; user-navigated or foreign tabs are left alone. */
  private taskSourceBrowser?: { tab: vscode.BrowserTab; taskId: string; activityId: string; url: string; requestId?: string; source?: vscode.Webview };


  private mobileTurn?: { id: string; failed: boolean };
  private reflectionAccounts?: AccountSession;
  private accountMemory?: MemoryClient;
  private reflectionRefreshing = false;
  private reflectionRefresh?: Promise<void>;
  private reflectionWrites: Promise<void> = Promise.resolve();
  private reflectionMaking = false;
  isPersonalReflection(): boolean { return !!this.reflectionBinding(); }
  setReflectionAccount(accounts: AccountSession | undefined): void {
    if (this.reflectionAccounts === accounts) return;
    this.reflectionAccounts = accounts;
    void this.accountMemory?.accountChanged(message => this.post(message));
  }
  private serverCardHost?: { accounts: AccountSession; cards: ConversationServerCards };
  /** Studio's own question as its next message in a conversation; saved in the conversation it was shown in. */
  private serverCards(): ConversationServerCards | undefined {
    const accounts = this.reflectionAccounts;
    if (!accounts?.questionCardRequest) return undefined;
    if (this.serverCardHost?.accounts !== accounts) this.serverCardHost = { accounts, cards: new ConversationServerCards({
      identity: () => accounts.approvalIdentity(),
      request: (identity, key, action, answer) => accounts.questionCardRequest(identity, key, action, answer),
      append: async (task, message) => {
        const store = this.currentTaskStore();
        if (!store) throw new Error('작업 저장소를 찾을 수 없어요.');
        // append() refuses a task that is no longer open; a save that finishes after a switch still belongs to its own
        // conversation, so it goes in by id, like the other notices captured for one task (same id never lands twice).
        if (store.getView().activeTaskId === task) await store.append(task, [message]);
        else await (store as unknown as { appendSystemLine(task: string, message: ChatMessage): Promise<unknown> }).appendSystemLine(task, message);
        if (store.getView().activeTaskId === task) void this.post({ type: 'history', messages: store.getHistory(task) });
      },
      read: key => this.context.globalState.get(key),
      write: async (key, value) => { await this.context.globalState.update(key, value); },
      changed: () => this.postServerCard(),
      uuid: () => crypto.randomUUID(),
    }) };
    return this.serverCardHost.cards;
  }
  private postServerCard(): void {
    const task = this.currentTaskStore()?.getView().activeTaskId;
    if (task) void this.post({ type: 'serverCardState', view: this.serverCards()?.view(task) ?? null } as unknown as HostMessage);
  }
  private async handleServerCard(msg: { type: string; taskId?: string; binding?: unknown; key?: unknown; action?: unknown; answer?: unknown }): Promise<void> {
    const cards = this.serverCards();
    if (!cards || !msg.taskId) return;
    if (msg.type === 'serverCardRequest') { await cards.refresh(msg.taskId).catch(() => this.postServerCard()); return; }
    if (typeof msg.binding === 'string' && typeof msg.key === 'string') await cards.act(msg.taskId, msg.binding, msg.key, msg.action, msg.answer);
  }
  /** The check-up's 「Google 로그인 다시 열기」: the start page's sign-in, which re-enters the account's grant afterwards. */
  private checkupSignIn?: () => Promise<void>;
  setCheckupSignIn(open: (() => Promise<void>) | undefined): void { this.checkupSignIn = open; }
  private reflectionStreams = new Map<string,{binding:ReflectionBinding;id:string}>();
  private reflectionBindings(): ReflectionBinding[] {
    return this.context.globalState.keys().filter(k=>k.startsWith(REFLECTION_BINDING_KEY+':')).map(k=>this.context.globalState.get<ReflectionBinding>(k)).filter((b):b is ReflectionBinding=>!!b);
  }
  private async saveReflectionBinding(b:ReflectionBinding, update?: (held: ReflectionBinding) => ReflectionBinding):Promise<void> {
    const key=REFLECTION_BINDING_KEY+':'+JSON.stringify([b.activity,b.workspace,b.task]);
    const write=(this.reflectionWrites??Promise.resolve()).then(async()=>{
      const held=this.context.globalState.get<ReflectionBinding>(key);
      const next=update?update(held??b):b;
      if(held&&held.revision>next.revision)return;
      await this.context.globalState.update(key,next);
    });
    this.reflectionWrites=write.catch(()=>{});
    await write;
  }
  private reflectionBinding(): ReflectionBinding | undefined {
    const store=this.currentTaskStore(),activity=activityConnections(this.context)?.current;
    const task=store?.getView().activeTaskId;
    // #4179: a reflection binding can also live on an account-owned seat served as `trial`.
    if(!store||!task||!activity||(activity.kind!=='personal'&&!mayBeAccountSeatRecord(activity))||ChatPanelProvider.learnerClosed(this))return;
    // Ordinary tasks do not need reflection capability checks or an asynchronous preflight.
    return this.context.globalState.get<ReflectionBinding>(REFLECTION_BINDING_KEY+':'+JSON.stringify([activity.id,store.scope,task]));
  }
  private async applyReflectionSnapshot(b: ReflectionBinding, value: ReflectionSnapshot): Promise<void> {
    const accounts=this.reflectionAccounts,store=this.currentTaskStore();
    const stillHere=()=>{const active=this.reflectionBinding();return this.reflectionAccounts===accounts&&this.currentTaskStore()===store&&active?.session===b.session&&active.activity===b.activity&&active.workspace===b.workspace&&active.task===b.task;};
    if(!store||!stillHere()||await accounts?.conversationSession()!==b.session||!stillHere())throw Error('계정이나 열린 대화가 바뀌었어요.');
    const held=this.reflectionBinding()!;
    if (value.state.revision < held.revision) throw Error('이전 대화 응답을 적용하지 않았어요.');
    const existing = new Set(store.getHistory(b.task).map(m => m.id));
    const incoming: ChatMessage[] = value.state.messages.filter(m => !existing.has(m.id)).map(m => ({id:m.id,role:m.role,content:m.content,createdAt:m.created_at}));
    if (!existing.size && !incoming.length) incoming.push({id:'reflection-opening',role:'assistant',content:value.opening,createdAt:Date.now()});
    // Write to the captured task. Navigation while disk IO runs cannot redirect these words.
    if (incoming.length) await store.append(b.task,incoming);
    await this.saveReflectionBinding({...held,revision:value.state.revision},current=>{
      if(current.session!==b.session)throw Error('계정이나 열린 대화가 바뀌었어요.');
      const pending=current.pending;
      const acknowledged=pending&&(value.acknowledged_id===pending.id||value.state.messages.some(m=>m.id===pending.id&&m.role==='user'&&m.content===pending.text));
      return {...current,revision:value.state.revision,pending:acknowledged?undefined:pending};
    });
    // An app exit between saving the outbox and dispatch must leave recoverable input.
    const pending=this.reflectionBinding()?.pending;
    // #5030 — a held 다시 받기 request is not the person's words: it never fills the input (다시 받기 sends it again).
    if(stillHere()&&pending&&pending.text!==DIFFERENT_QUESTION_REQUEST&&!this.hasActiveStream()){
      const draft=store.getDraft(b.task);
      if(!draft.text.trim()){
        await store.saveDraft(b.task,{...draft,text:pending.text});
        if(stillHere())await this.postConfig();
      }
    }
    if(stillHere())await this.post({type:'history',messages:store.getHistory(b.task)});
  }

  async openPersonalReflection(stillWanted: () => boolean = () => true): Promise<void> {
    const accounts=this.reflectionAccounts,session=await accounts?.conversationSession();
    if(!stillWanted())return;
    if(!accounts||!session)throw Error('기존 Studio의 개인 계정으로 로그인해 주세요.');
    if(!this.focusEditor())await vscode.commands.executeCommand('hypeproof-chat.focus');
    if(aiConsentRequired()&&!await ensureAiConsent())return;
    const scope=this.mobileConversationScope(true);
    if(!scope?.ready)throw Error('개인 작업을 열고 작성 중인 글과 실행 중인 작업을 먼저 마쳐 주세요.');
    const store=this.currentTaskStore()!;
    const assertOpeningScope=()=>{const current=this.mobileConversationScope(true);if(!stillWanted()||this.reflectionAccounts!==accounts||this.currentTaskStore()!==store||!current?.ready||current.activity!==scope.activity||current.workspace!==scope.workspace||current.task!==scope.task)throw Error('열린 작업이 바뀌었어요. 현재 작업에서 다시 시작해 주세요.');};
    let b=this.reflectionBindings().find(v=>v.session===session&&v.activity===scope.activity&&v.workspace===scope.workspace&&this.currentTaskStore()?.getTask(v.task));
    if(!b){
      const accepted=await vscode.window.showInformationMessage('내가 보낸 글과 AI 답변을 계정에 저장하고 같은 계정의 iPhone과 공유해요. 최근 대화는 AI 제공자에게 전송되며 기존 AI 이용 한도가 적용됩니다. 컴퓨터를 켜 두지 않아도 이어갈 수 있어요.',{modal:true},'내 이야기 시작하기');
      if(accepted!=='내 이야기 시작하기')return;
    }
    assertOpeningScope();
    const value=readReflection(await accounts.reflectionRequest(session));
    assertOpeningScope();
    if(!b){
      const oldTasks=new Set([...store.getView().tasks,...(store.getView().archived??[])].map(t=>t.id));
      await this.handleTaskMessage({type:'taskCreate',taskId:scope.task} as WebviewMessage);
      const next=this.mobileConversationScope(true);
      if(this.currentTaskStore()!==store||!next||oldTasks.has(next.task)||next.activity!==scope.activity||next.workspace!==scope.workspace)throw Error('질문 대화를 열지 못했어요. 기존 작업은 보존했어요.');
      b={session,activity:next.activity,workspace:next.workspace,task:next.task,revision:0};
      await this.saveReflectionBinding(b);
      const view=await store.rename(next.task,'나를 알아가는 대화');
      if(this.currentTaskStore()===store&&this.reflectionBinding()?.task===b.task)await this.post({type:'taskWorkspaceState',view});
    } else if(b.task!==scope.task) {
      await this.handleTaskMessage({type:'taskSelect',taskId:scope.task,id:b.task});
    }
    await this.applyReflectionSnapshot(b,value);
    // A new reflection binding is saved after task creation; publish it to the visible action now.
    await this.postConfig();
  }
  async refreshPersonalReflection(): Promise<void> {
    const b=this.reflectionBinding();
    // Reading the bound conversation preserves its draft; execution/making still
    // requires the stricter empty-draft readiness in mobileConversationScope.
    if(!b||!this.reflectionAccounts||this.reflectionRefreshing||!this.mobileConversationScope(true)
      ||this.hasActiveStream()||this.taskChanging||this.connectionChanging||this.turnRestoreBusy||this.clearingHistory
      ||this.verifySession?.running||this.opsHold||this.interruptedHistory)return;
    this.reflectionRefreshing=true;
    const refresh=(async()=>{await this.applyReflectionSnapshot(b,readReflection(await this.reflectionAccounts!.reflectionRequest(b.session)));})();
    this.reflectionRefresh=refresh;
    try { await refresh; }
    finally { if(this.reflectionRefresh===refresh)this.reflectionRefresh=undefined;this.reflectionRefreshing=false; }
  }
  /** Copy only the person's reviewed words into an ordinary, unsent desktop task. */
  async beginPersonalMaking(): Promise<void> {
    if (this.reflectionMaking) return;
    const b=this.reflectionBinding(),accounts=this.reflectionAccounts,store=this.currentTaskStore();
    if(!b||!accounts||!store||b.pending||!this.mobileConversationScope(true)?.ready)throw Error('나의 질문에서 작성 중인 글과 전송 상태를 먼저 확인해 주세요.');
    const current=()=>this.reflectionAccounts===accounts&&this.currentTaskStore()===store&&this.reflectionBinding()?.task===b.task&&this.reflectionBinding()?.session===b.session;
    this.reflectionMaking=true;
    try {
      if(await accounts.conversationSession()!==b.session||!current())throw Error('계정이나 열린 대화가 바뀌었어요.');
      let text=[...store.getHistory(b.task)].reverse().find(m=>m.role==='user')?.content??'';
      while(current()) {
        const chosen=await vscode.window.showInputBox({title:'만들어 볼 의도 확인',prompt:'새 제작 작업에 이 글만 초안으로 옮겨요. 대화 전체는 복사하지 않고 AI에 보내지도 않아요.',value:text.slice(0,4000),ignoreFocusOut:true,
          validateInput:value=>!value.trim()?'만들어 보고 싶은 것을 한 문장으로 적어 주세요.':value.length>4000?'4,000자 이내로 적어 주세요.':undefined});
        if(chosen===undefined)return;
        text=chosen.trim();if(!text||text.length>4000)continue;
        if(await accounts.conversationSession()!==b.session||!current()||!this.mobileConversationScope(true)?.ready)throw Error('계정이나 열린 대화가 바뀌었어요. 현재 작업에서 다시 시작해 주세요.');
        const created=await this.handleTaskMessage({type:'taskCreate',taskId:b.task} as WebviewMessage,undefined,{
          draft:{...emptyActivityDraft(),text},
          allowed:async()=>await accounts.conversationSession()===b.session&&current()&&!this.reflectionBinding()?.pending,
        });
        if(created)return;
        if(!current())return;
        // A disk failure leaves the original task intact. Reopen the same words for recovery.
        await vscode.window.showWarningMessage('제작 초안을 저장하지 못했어요. 입력한 글을 다시 열었어요.');
      }
    } finally {this.reflectionMaking=false;}
  }
  private async stopPersonalReflection(streamId:string):Promise<boolean> {
    const held=this.reflectionStreams.get(streamId);if(!held)return false;
    try {
      const value=readReflection(await this.reflectionAccounts!.reflectionRequest(held.binding.session,'/turns/'+held.id+'/cancel',{}));
      if(value.state.turn?.id!==held.id||!['cancelled','completed','failed','unknown'].includes(value.state.turn.status))throw Error('not acknowledged');
      this.activeStreams.get(streamId)?.abort();
      await this.post({type:'streamStopped',streamId});
      await this.applyReflectionSnapshot(held.binding,value);
      void vscode.window.showInformationMessage('답변 받기를 멈췄어요. 이미 처리 중이던 AI 사용 비용은 발생할 수 있어요.');
    } catch { void vscode.window.showWarningMessage('중단 여부를 확인하지 못했어요. 답변 상태를 확인하고 있어요.'); }
    return true;
  }
  private async sendPersonalReflection(msg: Extract<WebviewMessage,{type:'sendMessage'}>): Promise<boolean> {
    const b=this.reflectionBinding();if(!b)return false;
    const accounts=this.reflectionAccounts;
    if(aiConsentRequired()&&!await ensureAiConsent()){await this.post({type:'inputRejected',text:msg.text,images:msg.images,notice:AI_CONSENT_REFUSED});return true;}
    if(!accounts||this.hasActiveStream()||msg.images?.length||msg.attachments?.length||msg.imports?.length||msg.editOf){
      await this.post({type:'inputRejected',text:msg.text,images:msg.images,notice:'이 질문 대화는 글과 음성으로 이어가요. 파일을 만들거나 수정하려면 새 작업에서 시작해 주세요.'});return true;
    }
    // A different text while an uncertain send is held goes out on its own request; the held send stays
    // in the outbox so 다시 보내기 still sends it. The same words resume the held send under its own id.
    const separate=!!b.pending&&b.pending.text!==msg.text;
    const store=this.currentTaskStore();
    const stillHere=()=>{const active=this.reflectionBinding();return this.reflectionAccounts===accounts&&this.currentTaskStore()===store&&active?.session===b.session&&active.activity===b.activity&&active.workspace===b.workspace&&active.task===b.task;};
    const refresh=this.reflectionRefresh;
    let pending=(separate?undefined:b.pending)??{id:msg.userMessageId??randomId(),text:msg.text,revision:b.revision,...(refresh?{awaitingRefresh:true}:{})};
    const id=pending.id,streamId=randomId(),controller=new AbortController();
    let streamStarted=false,terminal=false;
    // Hold task navigation before the first asynchronous outbox write.
    this.activeStreams.set(streamId,controller);this.reflectionStreams.set(streamId,{binding:b,id});
    try {
      if(!separate)await this.saveReflectionBinding({...b,pending},held=>{
        if(held.session!==b.session)throw Error('계정이나 열린 대화가 바뀌었어요.');
        return {...held,pending};
      });
      if(refresh)await refresh;
      if(controller.signal.aborted||!stillHere()||await accounts.conversationSession()!==b.session||!stillHere())return true;
      if(this.taskChanging||this.connectionChanging||this.turnRestoreBusy||this.clearingHistory||this.verifySession?.running||this.opsHold||this.interruptedHistory)throw Error('현재 작업 상태를 확인한 뒤 다시 보내 주세요.');
      // Only a never-dispatched request can take the refreshed revision. An
      // uncertain previous POST keeps its original idempotency payload.
      if(pending.awaitingRefresh){
        const current=this.reflectionBinding()!;
        if(!current.pending&&store?.getHistory(b.task).some(m=>m.id===id))return true;
        pending={id:pending.id,text:pending.text,revision:current.revision};
        if(!separate)await this.saveReflectionBinding({...current,pending});
      }
      if(controller.signal.aborted||!stillHere()||await accounts.conversationSession()!==b.session||!stillHere())return true;
      await this.post({type:'streamStart',streamId,messageId:id+'-answer',userMessageId:id});streamStarted=true;
      const value=readReflection(await accounts.reflectionRequest(b.session,'/turns',pending,controller.signal));
      if(!controller.signal.aborted&&stillHere()){await this.post({type:'streamEnd',streamId});terminal=true;}
      await this.applyReflectionSnapshot(b,value);
      if(value.state.turn?.status==='failed')void vscode.window.showWarningMessage('보낸 이야기는 저장됐지만 답변을 받지 못했어요. 자동으로 다시 요청하지 않았어요.');
      // This request went out beside a held, still unconfirmed send: that send keeps its banner and 다시 보내기.
      if(separate&&stillHere()&&this.reflectionBinding()?.pending)await this.post({type:'streamError',streamId:'connection',error:'이전에 보낸 글의 전송 결과를 아직 확인하지 못했어요. 다시 보내기로 확인해 주세요.'});
    } catch(error) {
      if(!controller.signal.aborted&&stillHere()&&await accounts.conversationSession()===b.session&&stillHere()){
        const failedTurn=!terminal;
        if(terminal)void vscode.window.showWarningMessage('답변은 계정에 저장됐지만 이 기기에 기록하지 못했어요. 입력은 보관하고 대화를 다시 확인할게요.');
        const known=['reflection_changed','reflection_busy','invalid_reflection_turn'].includes((error as {code?:string})?.code??'');
        if(known)await this.saveReflectionBinding(b,current=>
          current.session===b.session&&current.pending?.id===id?{...current,pending:undefined}:current);
        if(streamStarted)try { await this.applyReflectionSnapshot(b,readReflection(await accounts.reflectionRequest(b.session))); } catch { /* Preserve pending input and local history. */ }
        if(failedTurn){
          // #5030 — a failed turn ends in the error banner, whose 다시 보내기 sends this same text again
          // (retryMessage resend). The unsent line stays on screen after the refreshed history, so nothing is
          // refused; the banner is posted last so the history does not clear it.
          const history=store?.getHistory(b.task)??[];
          if(stillHere()&&!history.some(m=>m.id===id))await this.post({type:'history',messages:[...history,{id,role:'user',content:msg.text,createdAt:Date.now()}]});
          // The unsent words go back to the input (and so to the saved draft) once nothing holds them any more;
          // a request for another question is never the person's words. No history is posted after the banner.
          if(stillHere()){await this.post({type:'streamError',streamId,error:reflectionFailure(error)});terminal=true;}
          if(stillHere()&&(known||separate)&&msg.text!==DIFFERENT_QUESTION_REQUEST)await this.post({type:'draftRestore',text:msg.text});
        } else if(stillHere()&&!store?.getHistory(b.task).some(m=>m.id===id))await this.post({type:'inputRejected',text:msg.text,images:msg.images,notice:reflectionFailure(error)});
      }
    } finally {this.activeStreams.delete(streamId);this.reflectionStreams.delete(streamId);if(streamStarted&&!terminal&&!controller.signal.aborted)await this.post({type:'streamStopped',streamId});}
    return true;
  }
  /** Existing personal store only; no classroom, temporary task or path leaves this boundary. */
  mobileConversationScope(includeReflection = false): MobileScope | undefined {
    const activity=activityConnections(this.context)?.current, store=this.currentTaskStore();
    const view=store?.getView();const task=view?.activeTaskId?store?.getTask(view.activeTaskId):undefined;
    // #4179: 나의 질문 (includeReflection) also runs on an account-owned seat served as `trial`. The
    // start page checks that seat's account and session before opening it; phone sharing keeps `personal`.
    const personal=activity?.kind==='personal'||(includeReflection&&mayBeAccountSeatRecord(activity));
    if(!activity||!personal||this._instructorMode.isInstructor||!store||!task||view?.error||store.isTemporary(task.id))return;
    if(!includeReflection&&this.reflectionBindings().some(b=>b.activity===activity.id&&b.workspace===store.scope&&b.task===task.id))return;
    return {activity:activity.id,workspace:store.scope,task:task.id,title:task.title,
      ready:!aiConsentRequired()&&!this.hasActiveStream()&&!this.taskChanging&&!this.connectionChanging&&!this.turnRestoreBusy&&!this.clearingHistory&&!this.verifySession?.running&&!this.opsHold&&!this.interruptedHistory
        &&!task.draft.text.trim()&&!task.draft.images?.length&&!task.draft.queued&&!task.draft.inlineEdit&&!task.draft.recovered?.length&&!task.draft.imports?.length&&!this.annotationBatch.size&&!this.draftSources?.size&&!this.queuedSources?.size,
      messages:sharedTexts(store.getHistory())};
  }
  async submitMobileConversation(scope: MobileScope, request: {id:string;text:string}): Promise<boolean> {
    const current=this.mobileConversationScope();
    if(!current?.ready||current.activity!==scope.activity||current.workspace!==scope.workspace||current.task!==scope.task) return false;
    const before=new Set(current.messages.map(m=>m.id));const turn={id:request.id,failed:false};this.mobileTurn=turn;
    try {
      // The normal typed-input entry retains activity/task/profile/cost/restore checks.
      await this.handleMessage({type:'sendMessage',activityId:scope.activity,taskId:scope.task,text:request.text,history:this.getHistory(),userMessageId:request.id});
      const after=this.mobileConversationScope();
      return !turn.failed&&!this.interruptedHistory&&after?.activity===scope.activity&&after.workspace===scope.workspace&&after.task===scope.task
        &&after.messages.some(m=>m.id===request.id&&m.role==='user')&&after.messages.some(m=>m.role==='assistant'&&!before.has(m.id));
    } finally {if(this.mobileTurn===turn)this.mobileTurn=undefined;}
  }
  private currentTaskStore(): TaskWorkspaceStore | undefined {
    return this.taskWorkspace?.activityId === activityConnections(this.context)?.scope ? this.taskWorkspace?.store : undefined;
  }

  private async prepareTaskWorkspace(isInstructor: boolean): Promise<void> {
    const activity = activityConnections(this.context)?.current;
    if (!activity || isInstructor || !['trial', 'personal'].includes(activity.kind ?? '')) { this.taskWorkspace = undefined; return; }
    // #4334 — an invite track seat is the class as taught: it gets the class screen (no task list, verdicts or folded
    // header), so it keeps the class history key like a class token does. postConfig reads the profile first.
    if (this.cachedProfile?.invite_track) { this.taskWorkspace = undefined; return; }
    if (this.taskWorkspace?.activityId === activity.id) { await this.taskWorkspace.ready; return; }
    const store = new TaskWorkspaceStore(taskWorkspaceRoot(this.context.globalStorageUri.fsPath), taskWorkspaceScope(activity));
    const opening = { activityId: activity.id, store, ready: Promise.resolve() };
    this.taskWorkspace = opening;
    opening.ready = (async () => {
      try {
        await store.initialize(this.context.workspaceState.get<ChatMessage[]>(this.historyKey(), []), this.context.workspaceState.get('hps.activity.draft.' + activity.id, emptyActivityDraft()));
      } catch {
        // The error view is shown, and sends are blocked. Never replace unreadable history.
      }
    })();
    await opening.ready;
  }

  /**
   * CGP-KNOW-R-009 (REQ-KNOW-14) — the current activity as the move rule sees it. A served lesson
   * (live profile) or a lesson recorded on the activity makes it a class activity.
   */
  private taskMoveCurrent() {
    const record = activityConnections(this.context)?.current;
    if (!record) return undefined;
    const profile = this.cachedProfile;
    return { ...record, lesson: !!record.lesson || !!profile?.lesson || !!profile?.lesson_binding?.enforced };
  }
  /** Fails closed: with no loaded profile the seat's lesson state is unknown, so nothing moves. */
  private async taskMoveState(): Promise<TaskMoveView | undefined> {
    const current = this.taskMoveCurrent();
    if (!current || !this.currentTaskStore?.() || this._instructorMode?.isInstructor) return undefined;
    if (!this.cachedProfile) return { allowed: false, reason: TASK_MOVE_UNKNOWN_REASON };
    const activities = await activityConnections(this.context)?.list().catch(() => []) ?? [];
    return taskMoveView(current, activities);
  }
  /**
   * CGP-KNOW-R-009 — copy one task (transcript, draft, versions, verdicts) into the destination
   * personal activity's store, read it back from disk and compare it byte for byte, and only then
   * take it out of this activity. A failed or unconfirmed copy leaves the task where it was.
   */
  private async moveTask(store: TaskWorkspaceStore, taskId: string, ref: string, expected: TaskWorkspaceExpected): Promise<{ title: string; destination: string }> {
    const view = await this.taskMoveState();
    if (!view) throw new Error('활동 연결을 확인하지 못했어요. 다시 시도해 주세요.');
    if (!view.allowed) throw new Error(view.reason);
    const current = this.taskMoveCurrent()!;
    const activities = await activityConnections(this.context)?.list().catch(() => []) ?? [];
    const target = taskMoveTarget(current, activities, ref);
    if (!target) throw new Error('옮길 활동을 찾지 못했어요. 작업 메뉴에서 다시 골라 주세요.');
    const root = taskWorkspaceRoot(this.context.globalStorageUri.fsPath);
    const scope = taskWorkspaceScope(target);
    const moving = store.exportTask(taskId);
    const destination = new TaskWorkspaceStore(root, scope);
    if (destination.scope === store.scope) throw new Error('같은 활동으로는 옮길 수 없어요.');
    const exact = JSON.stringify(moving);
    // Where the task is now, read from disk (never from a store's memory): 'exact' when the scope
    // lists the task exactly as it was copied, 'other' when it lists a different task under that id,
    // 'absent' when it does not list it, undefined when the scope cannot be read.
    const holds = (read: () => TaskWorkspaceStore): 'exact' | 'other' | 'absent' | undefined => {
      try {
        const fresh = read();
        if (fresh.getView().error) return undefined;
        if (!fresh.getTask(taskId)) return 'absent';
        return JSON.stringify(fresh.exportTask(taskId)) === exact ? 'exact' : 'other';
      } catch { return undefined; }
    };
    const atDestination = () => holds(() => new TaskWorkspaceStore(root, scope));
    const both = () => new Error(`‘${target.name}’에도 같은 작업이 남았어요. 두 곳에 같은 작업이 있으니 하나를 확인해 주세요.`);
    const unsure = () => new Error(`작업이 ‘${target.name}’에도 남았을 수 있어요. 두 활동의 작업 목록을 확인해 주세요.`);
    try { await destination.receiveTask(moving); }
    catch (error) {
      // The destination may have saved its task file and failed only afterwards (lock release or
      // temporary-file cleanup). An exact copy there means the receive happened: carry on.
      const landed = atDestination();
      if (landed === undefined) throw unsure();
      if (landed !== 'exact') throw error;
    }
    // Undo the copy when the move cannot finish. "Both places" is said only when the disk shows it.
    const undo = async (kept: string) => {
      const withdrawn = await new TaskWorkspaceStore(root, scope).withdrawTask(moving).catch(() => false);
      if (withdrawn) return new Error(kept);
      const left = atDestination();
      return left === 'absent' ? new Error(kept) : left === undefined ? unsure() : both();
    };
    let copied = false;
    try { copied = JSON.stringify(new TaskWorkspaceStore(root, scope).exportTask(taskId)) === exact; } catch { copied = false; }
    if (!copied) throw await undo('옮긴 작업을 확인하지 못해 옮기지 않았어요. 작업은 이 활동에 그대로 있어요.');
    try { await store.releaseTask(taskId, expected); }
    catch {
      // A failed release may still have taken the task out (the task file was saved, then the lock
      // release failed). Ask the disk, not this store: withdraw the copy only while the source still
      // holds the task exactly as it was copied; if the source no longer lists it, the move is done.
      const left = holds(() => store.reread());
      if (left === 'absent') return { title: moving.task.title, destination: target.name };
      if (left === 'exact') throw await undo('이 활동의 작업 목록이 바뀌어 옮기지 않았어요. 작업은 이 활동에 그대로 있어요. 다시 시도해 주세요.');
      // The source changed or cannot be read: keep the copy and say so.
      throw left === 'other' ? both() : unsure();
    }
    return { title: moving.task.title, destination: target.name };
  }

  /** CGP-KNOW-R-009 — a move request always gets an answer, so the task menu never waits out its guard. */
  private async refuseTaskMove(msg: WebviewMessage, error?: string): Promise<void> {
    if (msg.type !== 'taskMove' && msg.type !== 'taskDelete') return;
    if (error) await this.post({ type: 'taskWorkspaceError', error });
    if (typeof msg.requestId === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(msg.requestId)) await this.post(msg.type === 'taskMove' ? { type: 'taskMoveResult', requestId: msg.requestId, moved: false } : { type: 'taskDeleteResult', requestId: msg.requestId, deleted: false });
  }

  private async handleTaskMessage(msg: WebviewMessage, source?: vscode.Webview, initial?: {draft:ActivityDraft;allowed:()=>Promise<boolean>}): Promise<string|void> {
    const store = this.currentTaskStore?.();
    if (!store) {
      if (msg.type === 'taskMove') await this.refuseTaskMove(msg, '작업 목록을 열지 못해 옮기지 않았어요.');
      if (msg.type === 'taskDelete') await this.refuseTaskMove(msg, '작업 목록을 열지 못해 삭제하지 않았어요.');
      return;
    }
    const before = store.getView();
    if (!msg.taskId || msg.taskId !== before.activeTaskId || this.taskChanging) {
      // CGP-KNOW-R-008 — the picker waits for its own answer; a dropped request says so at once.
      if (msg.type === 'taskAppearance' && msg.taskId && typeof msg.requestId === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(msg.requestId)) await this.post({ type: 'taskAppearanceResult', requestId: msg.requestId, taskId: msg.taskId, saved: false });
      if (msg.type === 'taskMove' || msg.type === 'taskDelete') await this.refuseTaskMove(msg, this.taskChanging ? '다른 작업 변경이 끝난 뒤 다시 시도해 주세요.' : '열린 작업이 바뀌었습니다. 현재 작업에서 다시 시도해 주세요.');
      return;
    }
    let renameUndoId: string | undefined, renameUndone = false;
    let createdTaskId: string | undefined;
    let moved: { title: string; destination: string } | undefined;
    let deleted = false;
    const knownSource = (value: string) => {
      try {
        const url = new URL(value);
        return typeof value === 'string' && value.length <= 8192 && value === value.trim() && !/[\u0000-\u0020\u007f]/.test(value) && ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password && store.getHistory().some(message => message.citations?.some(citation => citation.url === value));
      } catch { return false; }
    };
    try {
      // Reading does not select a new execution scope. In particular, do not freeze/flush
      // the running composer, reset its approvals, or let appendHistory follow the reader.
      if (msg.type === 'taskSelect' && (this.pendingSends > 0 || this.activeStreams.size > 0)
        && !this.connectionChanging && !this.clearingHistory) {
        if (!before.tasks.some(task => task.id === msg.id)) throw new Error('이 작업을 찾을 수 없습니다. 작업 목록을 다시 확인해 주세요.');
        const task = store.getTask(msg.id);
        if (!task) throw new Error('작업 기록을 읽지 못했습니다. 다시 선택해 주세요.');
        this.readingTask = msg.id === msg.taskId ? undefined : { store, ownerTaskId: msg.taskId, id: msg.id };
        await this.post({ type: 'taskReadOnly', scope: store.scope, ownerTaskId: msg.taskId,
          task: this.readingTask ? { id: task.id, title: task.title, messages: task.messages, draft: task.draft } : null });
        return;
      }
      if (msg.type === 'taskOpenSource') {
        if (!knownSource(msg.url)) throw new Error('이 작업에서 확인한 출처를 선택해 주세요.');
        if (msg.requestId !== undefined && !/^[A-Za-z0-9_-]{1,128}$/.test(msg.requestId)) throw new Error('출처 요청을 확인할 수 없습니다. 다시 선택해 주세요.');
        if (this.sourceOpening) throw new Error('이전 출처를 여는 중입니다. 잠시 뒤 다시 시도해 주세요.');
        const opening = msg.requestId ?? randomId();
        this.sourceOpening = opening;
        const activityId = activityConnections(this.context)?.scope ?? '';
        const stillCurrent = () => this.currentTaskStore?.() === store && store.getView().activeTaskId === msg.taskId && activityConnections(this.context)?.scope === activityId && !this.taskChanging;
        try {
          const previous = this.taskSourceBrowser;
          const owned = previous && previous.taskId === msg.taskId && previous.activityId === activityId && previous.tab.url === previous.url && (vscode.window.browserTabs ?? []).includes(previous.tab) ? previous : undefined;
          let tab: vscode.BrowserTab;
          if (owned?.url === msg.url) { tab = owned.tab; await this.revealBrowserTab(tab); }
          else tab = await openStudioTab(msg.url, { viewColumn: vscode.ViewColumn.Beside, preserveFocus: true });
          if (!stillCurrent()) {
            if (tab !== owned?.tab && tab.url === msg.url) await Promise.resolve(tab.close()).catch(() => {});
            return;
          }
          this.taskSourceBrowser = { tab, taskId: msg.taskId, activityId, url: msg.url, requestId: msg.requestId, source };
          if (owned && owned.tab !== tab && owned.tab.url === owned.url) await Promise.resolve(owned.tab.close()).catch(() => {});
          if (msg.requestId) await this.post({ type: 'sourceOpenResult', requestId: msg.requestId, taskId: msg.taskId, activityId, url: msg.url, opened: true });
        } finally { if (this.sourceOpening === opening) this.sourceOpening = undefined; }
      } else if (msg.type === 'taskReturnFromSource') {
        const opened = this.taskSourceBrowser;
        if (!knownSource(msg.url) || !opened || opened.requestId !== msg.requestId || opened.url !== msg.url || opened.taskId !== msg.taskId || opened.activityId !== activityConnections(this.context)?.scope || opened.source !== source) throw new Error('이 작업에서 연 출처로 돌아가 주세요.');
        // Reveal the initiating chat surface, then let its exact citation restore focus.
        // Do not use focusEditor(): its focusInput message would steal the citation focus.
        if (source && source === this.editorChat?.webview) this.editorChat.reveal(vscode.ViewColumn.One);
        else if (source && source === this.view?.webview) await vscode.commands.executeCommand('hypeproof-chat.panel.focus');
        else throw new Error('대화 화면을 찾지 못했습니다. 현재 작업을 다시 열어 주세요.');
        if (this.currentTaskStore?.() !== store || store.getView().activeTaskId !== msg.taskId) return;
        await this.post({ type: 'sourceReturn', requestId: msg.requestId, url: msg.url, taskId: msg.taskId, activityId: opened.activityId });
      } else if (msg.type === 'taskSourceSelection') {
        if (!knownSource(msg.selection.url)) throw new Error('이 작업에서 확인한 출처를 선택해 주세요.');
        await store.saveSurface(msg.taskId, msg.selection);
      } else if (msg.type === 'taskAppearance') {
        // CGP-KNOW-R-008 — a cosmetic mark in its own sidecar: no conversation, draft or title changes,
        // so it does not wait for a running turn. Only listed ids pass; anything else is refused.
        if (typeof msg.requestId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(msg.requestId)) throw new Error('저장 요청을 확인할 수 없습니다. 다시 시도해 주세요.');
        const appearance = parseTaskAppearanceRequest(msg.appearance);
        if (appearance === undefined) throw new Error('고를 수 있는 아이콘과 색이 아닙니다.');
        await store.setAppearance(msg.taskId, appearance);
      } else {
        if (this.hasActiveStream() || this.verifySession?.running || this.connectionChanging || this.clearingHistory) {
          // Stop hides the control immediately, while the aborted transport may still be settling.
          const settlingStoppedResponse = this.activeStreams.size > 0
            && [...this.activeStreams.values()].every(controller => controller.signal.aborted)
            && !this.verifySession?.running && !this.worldOpening && !this.observationAssessment
            && !(this.pendingApprovals?.size ?? 0) && !this.connectionChanging && !this.clearingHistory;
          throw new Error(settlingStoppedResponse
            ? '중단한 응답을 정리하고 있어요. 잠시 후 다시 시도해 주세요. 작성 중인 내용은 유지됩니다.'
            : '진행 중인 작업을 멈춘 뒤 다시 시도해 주세요.');
        }
        this.taskChanging = true;
        try {
          if (source) this.draftSource = source;
          let recoveryDraft: ActivityDraft | undefined;
          // CGP-CHAT-R-025 — archive and 다시 열기 leave the open task like a switch does: its draft is flushed first.
          const leaving = msg.type === 'taskCreate' || msg.type === 'taskCreateTemporary' || msg.type === 'taskSelect' || msg.type === 'taskArchive' || msg.type === 'taskRestore';
          // CGP-KNOW-R-009 — moving the open task away leaves it like a switch does.
          const leftTask = leaving || ((msg.type === 'taskMove' || msg.type === 'taskDelete') && msg.id === msg.taskId);
          await this.setConnectionChanging(true, msg.type === 'taskRecoverDraft' ? draft => { recoveryDraft = draft; } : undefined, leftTask);
          if (this.currentTaskStore?.() !== store || store.getView().activeTaskId !== msg.taskId) throw new Error('열린 작업이 바뀌었습니다. 현재 작업에서 다시 시도해 주세요.');
          await this.retryInterruptedHistory();
          const expected = { taskId: msg.taskId, revision: store.getView().revision };
          if (msg.type === 'taskCreate') {
            if(initial&&(!await initial.allowed()||this.currentTaskStore()!==store||store.getView().activeTaskId!==msg.taskId))throw Error('계정이나 열린 작업이 바뀌어 초안을 옮기지 않았어요.');
            createdTaskId=(await store.create('새 작업',expected,initial?.draft)).activeTaskId??undefined;
          }
          // CGP-KNOW-R-029 — checked again here, on the seat as it is now; refused with the same reason the control shows.
          else if (msg.type === 'taskCreateTemporary') {
            if (!this.temporaryTaskAllowed()) throw new Error(TEMPORARY_TASK_UNAVAILABLE);
            await store.createTemporary(expected);
          }
          else if (msg.type === 'taskRecoverDraft') {
            if (!recoveryDraft) throw new Error('현재 입력을 확인하지 못했습니다. 이 창을 유지하고 다시 시도해 주세요.');
            await store.recoverDraft(msg.taskId, recoveryDraft);
          }
          else if (msg.type === 'taskSelect') await store.select(msg.id, expected);
          else if (msg.type === 'taskRename') {
            // CGP-CHAT-R-029 — the rename is kept so 되돌리기 can put the exact prior title back.
            const renamed = await store.renameWithUndo(msg.taskId, msg.title);
            this.renameUndo = renamed.undo ? { id: randomId(), store, undo: renamed.undo } : null;
            renameUndoId = this.renameUndo?.id;
          } else if (msg.type === 'taskRenameUndo') {
            // Only the matching id spends the kept rename; a stale or foreign id leaves it for its owner.
            // A refusal is answered on the toast alone (removalUndoResult), not as a workspace error.
            const held = this.renameUndo;
            if (held && validUndoId(msg.undoId) && held.id === msg.undoId && held.store === store && held.undo.taskId === msg.taskId) {
              this.renameUndo = null;
              renameUndone = await store.undoRename(held.undo).then(() => true, () => false);
            }
          }
          else if (msg.type === 'taskArchive') { await store.archiveTask(msg.taskId, expected); void this.purgeTaskMemoryQuarantine(msg.taskId); }
          else if (msg.type === 'taskRestore') await store.restoreTask(msg.id, expected);
          else if (msg.type === 'taskMove') { moved = await this.moveTask(store, msg.id, msg.destination, expected); void this.purgeTaskMemoryQuarantine(msg.id); }
          // The store drops the task file entry first (the commit point), then its versions and verdicts;
          // the open task going opens the most recently changed one, or an empty 새 작업 if none is left.
          else if (msg.type === 'taskDelete') { await store.releaseTask(msg.id, expected); deleted = true; void this.purgeTaskMemoryQuarantine(msg.id); await this.forgetStoppedMessages?.(msg.id); await this.forgetPageCards?.(msg.id); }
          this.readingTask = undefined;
          this.orchestratorState = undefined;
          // CGP-AGENT-R-004 — "이번 작업 동안" ends with the task.
          if (leaving) this.endTaskCommandAllows();
          else if (leftTask) this.endTaskCommandAllows();
          // CGP-CHAT-R-029 — so does a rename's 되돌리기 (also when a move takes the open task away).
          if (leftTask) this.renameUndo = null;
          // CGP-ART-R-007 — queued page text belongs to the conversation it was attached in.
          if (leftTask && this.pendingPageAttachment) this.clearPageAttachment();
          // CGP-CHAT-R-011 — so does an attached work-folder file.
          if (leftTask && this.pendingFileAttachment) this.clearFileAttachment();
          await this.postConfig();
          await this.postHistory();
        } finally {
          this.taskChanging = false;
          await this.setConnectionChanging(false);
        }
      }
      await this.post({ type: 'taskWorkspaceState', view: store.getView() });
      if (msg.type === 'taskRename' && msg.requestId) await this.post({ type: 'taskRenameResult', requestId: msg.requestId, taskId: msg.taskId, saved: true, ...(renameUndoId ? { undoId: renameUndoId } : {}) });
      if (msg.type === 'taskRenameUndo') await this.post({ type: 'removalUndoResult', undoId: String(msg.undoId), restored: renameUndone });
      if (msg.type === 'taskAppearance') await this.post({ type: 'taskAppearanceResult', requestId: msg.requestId, taskId: msg.taskId, saved: true });
      if (msg.type === 'taskMove' && typeof msg.requestId === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(msg.requestId)) await this.post({ type: 'taskMoveResult', requestId: msg.requestId, moved: !!moved, ...(moved ? { title: moved.title, destination: moved.destination } : {}) });
      if (msg.type === 'taskDelete' && typeof msg.requestId === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(msg.requestId)) await this.post({ type: 'taskDeleteResult', requestId: msg.requestId, deleted });
      return createdTaskId;
    } catch (error) {
      let message = error instanceof Error ? error.message : '작업 기록을 저장하지 못했습니다. 다시 시도해 주세요.';
      if (msg.type === 'taskOpenSource' || msg.type === 'taskReturnFromSource') {
        // Browser/command failures may contain internal paths or tokens, including across realms.
        const safeMessages = msg.type === 'taskOpenSource'
          ? ['이 작업에서 확인한 출처를 선택해 주세요.', '출처 요청을 확인할 수 없습니다. 다시 선택해 주세요.', '이전 출처를 여는 중입니다. 잠시 뒤 다시 시도해 주세요.']
          : ['이 작업에서 연 출처로 돌아가 주세요.', '대화 화면을 찾지 못했습니다. 현재 작업을 다시 열어 주세요.'];
        if (!safeMessages.includes(message)) message = msg.type === 'taskOpenSource'
          ? '브라우저에서 출처를 열지 못했습니다. 다시 시도해 주세요.'
          : '대화로 돌아가지 못했습니다. 다시 시도해 주세요.';
      }
      if ((msg.type === 'taskOpenSource' || msg.type === 'taskReturnFromSource') && msg.requestId) {
        await this.post({ type: 'sourceOpenResult', requestId: msg.requestId, url: msg.url, taskId: msg.taskId, opened: false, error: message });
      // CGP-CHAT-R-029 — a refused rename undo (a reply streaming, a test running) is answered on the toast
      // alone: no workspace banner, and sending is not locked by it.
      } else if (msg.type !== 'taskRenameUndo') await this.post({ type: 'taskWorkspaceError', error: message, ...(msg.type === 'taskRecoverDraft' ? { draftSaveFailed: true } : {}) });
      if (msg.type === 'taskRename' && msg.requestId) await this.post({ type: 'taskRenameResult', requestId: msg.requestId, taskId: msg.taskId, saved: false });
      if (msg.type === 'taskRenameUndo') await this.post({ type: 'removalUndoResult', undoId: String(msg.undoId), restored: false });
      if (msg.type === 'taskAppearance' && typeof msg.requestId === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(msg.requestId)) await this.post({ type: 'taskAppearanceResult', requestId: msg.requestId, taskId: msg.taskId, saved: false });
      if (msg.type === 'taskMove' && typeof msg.requestId === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(msg.requestId)) await this.post({ type: 'taskMoveResult', requestId: msg.requestId, moved: false });
      if (msg.type === 'taskDelete' && typeof msg.requestId === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(msg.requestId)) await this.post({ type: 'taskDeleteResult', requestId: msg.requestId, deleted: false });
    }
  }
  private accessState:AccessState|undefined;
  private accessScope:string|undefined;
  private accessCheckedAt=0;
  private accessLoad:Promise<void>|undefined;
  private pendingFundingSelection?:{id:string;accessScope:string|undefined;activityScope:string|undefined;service:string};
  private applyPendingFundingSelection():void {
    const pending=this.pendingFundingSelection;
    if(!pending)return;
    const same=pending.accessScope===this.accessScope&&pending.activityScope===activityConnections(this.context)?.scope&&pending.service===vscode.workspace.getConfiguration('hypeproofChat').get<string>('proxyUrl','https://api.hypeproof-ai.xyz/v1');
    if(!same){this.pendingFundingSelection=undefined;if(this.accessState)this.accessState={...this.accessState,pendingSelection:undefined,notice:'연결이 바뀌었어요. 이번 작업의 이용권을 다시 선택해 주세요.'};return;}
    if(this.hasActiveStream()||this.connectionChanging)return;
    if(this.accessState?.status==='unknown'){this.accessState={...this.accessState,notice:'선택은 보관했어요. 사용량을 새로고침하면 이용권을 확인하고 적용합니다.'};return;}
    this.pendingFundingSelection=undefined;
    if(this.accessState?.view?.choices.some(c=>c.id===pending.id&&c.active)){this.accessState={...this.accessState,selected:pending.id,pendingSelection:undefined,notice:'선택한 이용권을 다음 작업부터 사용합니다.'};this.logChannel?.appendLine('[access] funding_selection applied');}
    else if(this.accessState)this.accessState={...this.accessState,pendingSelection:undefined,notice:'이 이용권을 선택할 수 없어요. 사용량을 새로고침한 뒤 사용 가능한 이용권을 골라 주세요.'};
  }
  private async loadAccess(force=false):Promise<void>{
    const proxy=vscode.workspace.getConfiguration('hypeproofChat').get<string>('proxyUrl','https://api.hypeproof-ai.xyz/v1');
    const token=await this.context.secrets.get(TOKEN_KEY);
    const scope=token?createHash('sha256').update(proxy+'\0'+token).digest('hex'):undefined;
    if(scope!==this.accessScope){this.accessScope=scope;this.accessState=undefined;this.accessCheckedAt=0;this.accessLoad=undefined;}
    if(!token)return;
    if(!force&&this.accessState&&Date.now()-this.accessCheckedAt<10000)return;
    if(this.accessLoad)return this.accessLoad;
    const selected=this.accessState?.selected;
    const current=async()=>await this.context.secrets.get(TOKEN_KEY)===token&&proxy===vscode.workspace.getConfiguration('hypeproofChat').get<string>('proxyUrl','https://api.hypeproof-ai.xyz/v1')&&this.accessScope===scope;
    const pending=(async()=>{try{const view=await fetchAccessView(proxy,token);if(await current())this.accessState={status:'ready',view,selected:this.accessState?.selected??selected,pendingSelection:this.accessState?.pendingSelection,notice:this.accessState?.status==='ready'?this.accessState.notice:undefined};}
      catch{if(await current())this.accessState={status:'unknown',selected:this.accessState?.selected??selected,pendingSelection:this.accessState?.pendingSelection,notice:'사용량 미확인 · 새로고침해 주세요.'};}
      finally{if(this.accessScope===scope){this.accessCheckedAt=Date.now();this.accessLoad=undefined;}}})();
    this.accessLoad=pending;return pending;
  }

  private profileGeneration=0;
  // REQ-M46 — the user declined the seed download this session (asked once,
  // not every turn), and the one download in flight.
  private sdkSeedDeclined = false;
  /**
   * #4810 — the download question was open when the app closed: say the download was not finished, once.
   * The mark only survives a close (an answer, 취소 included, clears it, and so does the closed turn once its own
   * note is saved), so a cancel never shows it.
   */
  private downloadMarkWritten = false;
  private async recoverUnfinishedDownload(): Promise<void> {
    // A mark this run wrote belongs to a question of this run (its own turn saves the note), not to a close.
    if (this.downloadMarkWritten || !this.context.workspaceState.get(DOWNLOAD_PENDING_KEY)) return;
    await this.context.workspaceState.update(DOWNLOAD_PENDING_KEY, undefined);
    // The closed turn may have saved its note before the app went away: it is shown once.
    if (this.getHistory().at(-1)?.content === DOWNLOAD_UNFINISHED_TEXT) return;
    // The note carries the coach's name like every app-made answer.
    const coachName = this.coachDisplayName();
    const note: ChatMessage = { id: randomId(), role: "assistant", content: DOWNLOAD_UNFINISHED_TEXT, createdAt: Date.now(), assistantName: coachName };
    await this.appendHistory([note]).catch(() => undefined);
  }
  /**
   * #4810 — at the first reply, counts the security questions asked since the invite page (the sign-in link,
   * the open folder's trust question unless the created-folder record covers it, the runtime download) and
   * saves the count. Later replies change nothing. Never throws.
   */
  private async countFirstReplyQuestions(): Promise<void> {
    try {
      const store = this.context.globalState;
      const real = (p: string): string => { try { return fs.realpathSync(p); } catch { return p; } };
      const folderPath = vscode.workspace.workspaceFolders?.[0]?.uri?.fsPath;
      // The record only skips the trust question when the switch that uses it is on.
      const trustOn = vscode.workspace.getConfiguration("hypeproofChat").get<boolean>("trustStudioFolders", false) === true;
      const created = trustOn ? studioFolderRecordOf(store.get(STUDIO_FOLDERS_KEY)).folders.map(f => f.path) : [];
      const events = firstReplyQuestionEvents(store, folderPath ? real(folderPath) : undefined);
      if (!events) return;
      const count = countSecurityQuestions(events, { created });
      await saveQuestionCount(store, events, count);
      console.info(`[coach] security questions before the first reply: ${count}`);
    } catch { /* the count is a check only */ }
  }
  private sdkSeedInFlight: Promise<SdkSeedFailure | null> | null = null;
  // #1298 — instructor-mode state and server calls. Reset in invalidateProfile().
  private _instructorMode = new InstructorModeManager();
  private chalkContract: ChalkContractHost | null = null;
  private contractView: ContractView = {};
  /** #3597 — the instructor's own CLI on the release app (null unless the gate is open). */
  private releaseRuntime: LocalRuntimeConfig | null = null;
  private releaseRuntimeNotice = '';
  private releaseGateReason: string | undefined;
  private releaseGateInputs: { isInstructor: boolean; panelMode: string } = { isInstructor: false, panelMode: '' };
  private releaseGateKey = '';

  // Verdict syncs run one at a time, so an activation never races the deactivation before it.
  private contractSync: Promise<void> = Promise.resolve();
  private nativeObservationError: string | null = null;
  private nativeLearningPath: {title:string;url:string;reason:string} | null = null;
  private observationAssessment: AbortController | null = null;
  private observationWrites: Promise<void> = Promise.resolve();
  /**
   * Puts the format into the storage key.
   *
   * The `/1` key is kept byte-for-byte (an existing saved batch still opens). `/2`
   * uses a different slot — sharing one slot would open a `/1`-saved batch in a `/2`
   * context, and `recordLearningEvent()` would then be blocked by
   * `observation_format`, leaving the state where **the configuration is right but
   * learning events just quietly stop accumulating**.
   */
  private async prepareObservation(proxyUrl: string, token: string | undefined, profile: ResolvedProfile | null) {
    // #4099 — a subscription rehearsal turn records no observation and reads no observation context from the server.
    if (mustStayLocal(profile?.rehearsal)) return null;
    await this.observationWrites;
    // A re-test runs outside any turn and writes and persists its recorder for seconds. A new
    // recorder built from the saved batch now would be persisted over by the re-test, or
    // persist over it: whole snapshots, last write wins. Every writer shares the re-test's
    // recorder until it ends.
    if (this.verifyRunRecorder && this.verifySession.retestActive) return (this.nativeObservation = this.verifyRunRecorder);
    this.nativeObservation = null;
    // P1 — both `/1` and `/2` are accepted. Which one is used is the profile's call
    // (design §관측 이벤트와 필드: "the profile's observation.format decides which one is used").
    if (!OBSERVATION_FORMATS.includes(profile?.observation?.format as never) || !token) return null;
    try {
      // **P1 was still dead because this header was missing.** `/v1/profile` was
      // served `/2` while this one request went out without the header and got back a
      // `/1` context, so the recorder was built as `/1` and `currentLearningRecorder()`
      // stayed null forever. The client asks with one voice.
      const response = await fetch(proxyUrl.replace(/\/$/, '')+'/observations/context', {headers:observationHeaders(token),signal:AbortSignal.timeout(5000)});
      if (!response.ok) throw Error('observation_unavailable');
      const context = await response.json() as Omit<ObservationBatch,'events'> & {learning_path?:{title:string;url:string;reason:string}};
      this.nativeLearningPath=context.learning_path??null;
      const key=observationKey(context);
      this.nativeObservation = new NativeObservationRecorder(context, this.context.workspaceState.get(key));
      this.nativeObservationError=null;
      return this.nativeObservation;
    } catch { this.nativeObservationError='관찰 기록을 연결하지 못했습니다. 기존 작업은 계속할 수 있습니다.'; return null; }
  }
  private persistObservation(recorder: NativeObservationRecorder) {
    const snapshot=recorder.snapshot(), key=observationKey(snapshot), loss=recorder.loss;
    const value=loss?{...snapshot,observation_loss:loss}:snapshot;
    this.observationWrites=this.observationWrites.then(async()=>{await this.context.workspaceState.update(key,value);}).catch(()=>{this.nativeObservationError='관찰 기록 저장에 실패했습니다.';});
  }
  /** Drawer D is open. A view state, so it is never used in a verdict. */
  private learningDrawerOpen = false;

  /** Learning events are made only on a connection using `/2`. Otherwise null, and region D is not drawn. */
  private async currentLearningRecorder(): Promise<NativeObservationRecorder | null> {
    const token = await this.context.secrets.get(TOKEN_KEY);
    const proxy = vscode.workspace.getConfiguration('hypeproofChat').get<string>('proxyUrl','https://api.hypeproof-ai.xyz/v1');
    const recorder = await this.prepareObservation(proxy, token, await this.ensureProfile());
    return recorder?.batch.format === 'hps-observation/2' ? recorder : null;
  }

  /**
   * Design §과제 흐름 상태 기계 — `task-<first 16 chars of the module sha256>-<first 8
   * chars of the activity id>`. Two tasks are never merged just because they share a
   * folder (MC-08).
   */
  private learningTaskId(lessonSha: string | undefined, activityId: string | undefined) {
    return learningTaskIdOf(lessonSha, activityId);
  }

  /**
   * The completion conditions. When the session design declares none it is an **empty
   * list**, and that fact travels all the way to the screen as
   * `learningState.declared=false`. No default is invented here.
   */
  private learningCompletion(profile: ResolvedProfile | null): CompletionItem[] {
    const rows = profile?.lesson?.content?.learning?.completion ?? [];
    return rows.map(r => ({ id: r.id, event: r.event as CompletionItem['event'], label: r.text }));
  }

  /**
   * Uses the step id the webview sent, but **only after checking it**. A step that is
   * not part of this lesson falls back to the first step — if the webview's string
   * were stored straight into `context.step_id`, there would later be no way to tell
   * which step the evidence belongs to.
   */
  private learningStep(profile: ResolvedProfile | null, wanted: string | undefined) {
    const steps = profile?.lesson?.content?.steps ?? [];
    return steps.find(s => s.id === wanted) ?? steps[0];
  }

  /**
   * The learning state the host computes and sends down to the webview. The gate is never
   * stored; it is computed every time. The task-flow phase (SX-55) is read from the record,
   * which is also where the task is opened the first time it is on screen.
   */
  private async postLearningState() {
    const recorder = await this.currentLearningRecorder();
    if (!recorder) {
      this.learningStateOwed = true;
      return;
    }
    const profile = await this.ensureProfile();
    const task = this.learningTaskId(profile?.lesson?.sha256, activityConnections(this.context)?.current?.id);
    const target = this.taskFlowTarget(recorder, profile);
    const shown = target ? screenFlow(await this.runTaskFlow({ kind: 'seen' }, recorder, profile), this.taskFlowLast, target.recordId) : null;
    // SX-02 — "지난번 이어서" for the record shown, decided by this session (`FlowSession`).
    const resume = this.flowSession.resumeFor(target?.recordId ?? null, shown);
    // A notice is said once, with the state it explains.
    const notice = this.taskFlowNotice;
    this.taskFlowNotice = null;
    await this.post({
      type: 'learningState',
      state: learningState({
        task,
        events: recorder.batch.events,
        completion: this.learningCompletion(profile),
        ...(shown ? { phase: shown.curriculum.phase, currentStep: shown.curriculum.current_step, resume } : {}),
        notice,
      }),
    });
    this.learningStateOwed = false;
  }

  /**
   * SX-01/SX-02 — a learning state could not be built (no `/2` recorder: the Service's observation
   * context did not answer). On a task-flow seat region A's Primary stays busy until a state has
   * shown the task's record (webview `recordShownBy`), so the next coach turn that answers sends one
   * (the turn end below) rather than leaving that to the webview being made again (`ready`).
   */
  private learningStateOwed = false;

  /** SX-55 — the last record this host read, so a busy record does not reopen a submitted task on screen. */
  private taskFlowLast: ({ recordId: string } & ShownFlow) | null = null;

  /**
   * SX-02 — this session of the App, for "지난번 이어서" (`FlowSession`, in memory only). It began
   * when this host was made, on the extension's activation: a task record last changed before
   * that was left by an earlier session. Taken once, never per state: a fresh `Date.now()` at each
   * state would make the record of a moment ago read as "last time". It also holds the records
   * the student has acted on since, which end the entry whether or not the act wrote anything.
   */
  private readonly flowSession = new FlowSession(Date.now());

  /**
   * SX-55 — the one task-flow line the student has to see, next to the completion button.
   * `nativeObservationError` cannot carry it: only the observation results panel reads that,
   * and a seat that records without assessment never draws that panel.
   */
  private taskFlowNotice: string | null = null;

  /**
   * SX-55 — the task this seat's flow runs on: the lesson, the design's task id (the one the
   * learning events, the screen and the submit name) and the id its record is stored under,
   * which adds the observation batch the gate reads and this folder (`taskRecordIdOf`), so a
   * phase is never read next to another seat's or another folder's events.
   *
   * null when this seat runs no task flow: no `/2` learning recorder, or a lesson without a
   * mission (SX-01 negative: then the flow does not start).
   */
  private taskFlowTarget(recorder: NativeObservationRecorder, profile: ResolvedProfile | null): { lesson: FlowLesson; taskId: string; recordId: string } | null {
    const lesson = flowLessonOf(profile?.lesson);
    if (!lesson || recorder.batch.format !== 'hps-observation/2') return null;
    const taskId = this.learningTaskId(lesson.sha256, activityConnections(this.context)?.current?.id);
    const { format, scope, program } = recorder.batch;
    return { lesson, taskId, recordId: taskRecordIdOf(taskId, { workspace: this.context.storageUri?.toString() ?? '', format, scope, program }) };
  }

  /**
   * SX-55 — move this seat's task by one signal on the measurement-core record (the
   * `hps-local-record/1` store the local review and CR-10 share; no new store, SX-48).
   *
   * null when this seat runs no task flow (`taskFlowTarget`). The step gate and the start are
   * judged on this recorder's batch. The record's lock is taken only for a write
   * (`runTaskFlowOn`): a signal that writes nothing (a refresh, a coach turn on a task already
   * working, a step start in place) is answered from a plain read. What the student must be
   * told is decided by `flowNotice`: a storage failure becomes a notice and null, never a phase
   * nobody stored.
   */
  private async runTaskFlow(signal: FlowSignal, recorder: NativeObservationRecorder, profile: ResolvedProfile | null): Promise<FlowOutcome | null> {
    const target = this.taskFlowTarget(recorder, profile);
    if (!target) return null;
    // SX-02 — the student's own signal ends "지난번 이어서" for this record, written or not, and
    // also when the record cannot be read this time.
    this.flowSession.noteSignal(target.recordId, signal);
    try {
      const { store, record } = this.crRecordHandle();
      const outcome = await runTaskFlowOn(store, record, { ...target, signal, events: recorder.batch.events, at: Date.now() });
      this.taskFlowLast = { recordId: target.recordId, curriculum: outcome.curriculum, changed_at: outcome.changed_at };
      this.taskFlowNotice = flowNotice(this.taskFlowNotice, signal, { outcome });
      return outcome;
    } catch (error) {
      this.taskFlowNotice = flowNotice(this.taskFlowNotice, signal, { error: flowErrorCode(error) });
      return null;
    }
  }

  /**
   * SX-55 — the step the learner started (region A's Primary) becomes the task's current step,
   * while the task is being worked on and only past steps whose gate the student met (back is
   * always allowed). A refused move stores no step and says nothing (`flowNotice`); the screen
   * is redrawn only when the record changed, a notice is waiting, or the "지난번 이어서" it shows
   * has ended (a start onto the step the record holds writes nothing, yet the student continued).
   */
  private async recordStepStart(stepId: string) {
    const recorder = await this.currentLearningRecorder();
    if (!recorder) return;
    const flow = await this.runTaskFlow({ kind: 'start_step', stepId }, recorder, await this.ensureProfile());
    if (flow?.changed || this.taskFlowNotice || this.flowSession.stale) await this.postLearningState();
  }

  private view?: vscode.WebviewView;
  private editorChat?: vscode.WebviewPanel;
  /** REQ-STUDIO-COACH-WAY-BACK: the conversation appeared on or left this window. */
  onCoachSurfaceChanged?: () => void;
  coachOnScreen(): boolean { return !!this.editorChat || !!this.view?.visible; }
  get connectedToActivity(): boolean { return !!activityConnections(this.context)?.current; }
  /**
   * REQ-STUDIO-COACH-WAY-BACK: whether this window offers the coach at all. Not on the instructor's surface, and not on a
   * seat the Service refused (a lost network or a server fault is no refusal). A window with no seat yet, such as one
   * without a folder, does offer it: the start page then says how to begin.
   */
  async coachMayOpen(): Promise<boolean> {
    // Not isInstructor alone: the Chalk handoff resets it while the instructor keeps the seat.
    if (this.learnerSurfaceClosed()) return false;
    const refused = this.lastProfileFailure?.reason;
    if (refused && refused !== "network" && refused !== "server") return false;
    if (this.isInstructor === null && !this.connectedToActivity) {
      const issuer = await this.context.secrets.get(ISSUER_TOKEN_KEY);
      if (issuer && looksLikeIssuerTokenUnverified(issuer)) return false;
    }
    return true;
  }
  // REQ-STUDIO-FINISH-NOTICE — one calm notice when a turn ends while no chat surface is on screen.
  // Lazy: fixtures build the provider with Object.create, which skips field initializers.
  private finishNotice?: ReturnType<typeof createTaskNotifier>;
  private get finishNotifier() { return (this.finishNotice ??= createTaskNotifier(scope => this.revealNoticeTask(scope))); }
  private async revealNoticeTask(scope: string): Promise<void> {
    // Scope is captured by the host at the event, never supplied by a webview or OS payload.
    const [activity, task] = JSON.parse(scope) as [string, string | null];
    const [currentActivity] = JSON.parse(this.turnRequestScope()) as [string];
    if (activity !== currentActivity) return;
    const store = this.currentTaskStore?.();
    if (task && store?.getView().activeTaskId !== task) {
      if (!store || !store.getView().tasks.some(item => item.id === task)) return;
      await this.handleTaskMessage({type: 'taskSelect', id: task, taskId: store.getView().activeTaskId ?? undefined}, this.editorChat?.webview ?? this.view?.webview);
    }
    if (scope !== this.turnRequestScope()) return;
    if (this.editorChat) this.editorChat.reveal(vscode.ViewColumn.One);
    else await vscode.commands.executeCommand('hypeproof-chat.panel.focus');
  }
  // CGP-SHELL-R-024 — what the learner was last told the AI can do, per token and activity (memory only).
  // Inline `??=` at each use, not a getter: some fixtures call postConfig on a plain object that has no prototype getters.
  private capChanges?: CapabilityChangeTracker;
  // CGP-SHELL-R-024 / D-023 (ADM-11) — classroom seats: what the instructor changed, told once, persisted per seat.
  private lessonChanges?: LessonSettingsChangeTracker;
  /** A change seen while a turn ran waits for the turn's end; then the config is posted once more. */
  private lessonChangeDeferred = false;
  /** #751 U3 — the turn-start preflight is adopting a switched setting: that change belongs before this very turn. */
  private lessonPreflightAdopting = false;
  /** Lines a webview drew while no chat surface was visible (a collapsed sidebar still renders): counted when one is shown. */
  private lessonLinesDrawnHidden?: Set<string>;
  private activeStreams = new Map<string, AbortController>();
  private delegationControls = new Map<string, {scope:string;stop:()=>void}>();
  private reportDelegationStop(streamId:string,scope:string,ctrl:AbortController,state:import("./delegationStop").DelegationStopState):void {
    if(scope!==JSON.stringify([this.turnRequestScope(),this.profileGeneration]) || this.activeStreams.get(streamId)!==ctrl)return;
    void this.post({type:'delegationStopState',streamId,state});
    // Missing task IDs/control/ack must not leave helpers running after a stop request.
    if(state==='unconfirmed'&&!ctrl.signal.aborted){ctrl.abort();void this.post({type:'streamStopped',streamId});}
  }

  // REQ-STUDIO-STEER-NOW — the latest turn until its outer finally released the folder lock (turnSettle.ts);
  // undefined once it has. Fixtures build the provider with Object.create, which skips field initializers.
  private turnSettling?: Promise<void>;
  // A send owns its activity before its first authentication await, through persistence.
  private pendingSends = 0;
  /**
   * #503 — the single timeline of the in-flight turn (per stream id). It is built with
   * the **same pure reducer** the webview draws with and persisted exactly as it is.
   * Two sets of rules would mean a different order once the window is reopened.
   */
  private turnTimelines = new Map<string, TimelineState>();
  /** CGP-ART-R-020 — per running turn: its "AI가 한 일" recorder and the scope it was started in. */
  private taskActivityTurns?: TaskActivityTurns;
  private get taskActivity(): TaskActivityTurns { return (this.taskActivityTurns ??= new TaskActivityTurns()); }
  private pendingApprovals = new Map<string, (approved: boolean) => void>();
  /** REQ-STUDIO-TASK-RUN-STATE — approval modals open right now (resolveActionApprovalTracked). */
  private approvalWaits = 0;
  private readonly browserApprovalRequest = new BrowserApprovalRequest({
    scope:()=>JSON.stringify([this.writeApprovalScope(),this.profileGeneration]),
    present:prompt=>{
      if(prompt && !(this.editorChat?.visible || this.view?.visible))return Promise.resolve(false);
      return this.post({type:'browserApprovalPrompt',prompt});
    },
    expired:id=>{this.timedOutApprovals.add(id);},
    refused:id=>{this.declinedApprovals.add(id);},
  });
  private readonly commandApprovalRequest = new CommandApprovalRequest({
    scope:()=>JSON.stringify([this.taskCommandAllowState(),this.taskCommandAllows.generation]),
    present:prompt=>{
      if(prompt && !(this.editorChat?.visible || this.view?.visible))return Promise.resolve(false);
      return this.post({type:'commandApprovalPrompt',prompt});
    },
    expired:id=>{this.timedOutApprovals.add(id);},
    refused:id=>{this.declinedApprovals.add(id);},
  });
  /** #3586 — write approval ids whose 180 s window ran out; read once by the write branch of resolveActionApproval. */
  private readonly timedOutApprovals=new Set<string>();
  /** #3594 — approval ids the learner refused (respond path only); read once by the resolver, cleared at turn end. */
  private readonly declinedApprovals=new Set<string>();
  private readonly writeApprovalRequest = new WriteApprovalRequest({
    scope:()=>this.writeApprovalScope(),
    present:prompt=>this.presentWriteApproval(prompt),
    expired:id=>{this.timedOutApprovals.add(id);},
    refused:id=>{this.declinedApprovals.add(id);},
  });
  /** CGP-KNOW-D-006 — every R-006 manifest opens as the in-panel dialog while a chat panel is visible. */
  private readonly outboundApproval = new OutboundApproval({
    scope:()=>this.writeApprovalScope(),
    id:()=>crypto.randomUUID(),
    present:prompt=>this.presentOutbound(prompt),
  });
  /** #3586 — counts folder-window timeouts; the folder choice reads it before and after its consent call. */
  private folderConsentExpired = 0;
  private readonly folderConsentRequest = new FolderConsentRequest({
    scope: () => this.writeApprovalScope(), id: () => crypto.randomUUID(),
    present: async prompt => {
      if (prompt && !(this.editorChat?.visible || this.view?.visible)) return false;
      return this.post({ type: 'folderConsentPrompt', prompt });
    },
    expired: () => { this.folderConsentExpired += 1; },
  });
  private async presentOutbound(prompt:AnyOutboundPrompt|null):Promise<boolean|void> {
    if(prompt && !(this.editorChat?.visible || this.view?.visible))return false;
    return this.post({type:'outboundPrompt',prompt});
  }
  private async presentWriteApproval(prompt:import('./writeApprovalPrompt').WriteApprovalPrompt|null):Promise<boolean|void> {
    if(prompt && !(this.editorChat?.visible || this.view?.visible))return false;
    return this.post({type:'writeApprovalPrompt',prompt});
  }
  private writeApprovalScope():string {
    return JSON.stringify([activityConnections(this.context)?.scope,this.currentTaskStore?.()?.getView().activeTaskId,this.resolveCoachCwd(),this.cachedProfile?.profile_id,this._instructorMode.isInstructor]);
  }
  private async confirmWriteFiles(id:string,title:string,verb:string,entries:WritePathEntry[],payload?:unknown):Promise<boolean> {
    this.writeApprovalRequest.invalidate();
    const scope=this.writeApprovalScope(), generation=this.writeApprovalRequest.generation;
    const current=()=>scope===this.writeApprovalScope() && generation===this.writeApprovalRequest.generation;
    const token=await this.context.secrets.get(TOKEN_KEY);
    if(!current())return false;
    // REQ-STUDIO-WRITE-APPROVAL-CHANGE (CGP-ART-R-021): every existing file the call overwrites is summarised from
    // diffGuard before the dialog opens. The call's text applies only when it names one file; otherwise an
    // existing file reads "미리 알 수 없어요". Each file's state is fingerprinted, and an answer is honoured only when
    // every file is still what the summary described (a file created, removed or changed meanwhile is refused).
    const edit=entries.length===1?asWriteEdit((payload as {edit?:unknown}|null|undefined)?.edit):null;
    const existing=entries.map(e=>readExistingText(e.key));
    const changes=entries.map((e,i)=>writeChangeView(existing[i],edit,e.display));
    // CGP-ART-D-021: "바뀐 곳 보기" compares the exact bytes the summary was computed from with the call's text. The
    // texts stay in the host, bound to this request id, and are dropped (with any diff tab) once it is answered.
    const comparisons=entries.map((e,i)=>{const c=changes[i]?.kind==='measured'?writeChangeComparison(existing[i],edit):null;return c?{...c,name:e.display}:null;});
    if(comparisons.some(Boolean))this.writeApprovalDiffs.set(id,{seq:++this.writeApprovalDiffSeq,files:comparisons,uris:[]});
    let approved:boolean;
    try { approved=await this.writeApprovalRequest.confirm({id,title,verb,files:entries.map(writePathLine),changes}); }
    finally { void this.closeWriteApprovalDiffs(id); }
    if(!approved)return false;
    if(entries.some((e,i)=>existingFingerprint(e.key)!==existing[i].fingerprint))return false;
    const after=await this.context.secrets.get(TOKEN_KEY);
    return token===after && current();
  }
  /** CGP-ART-D-021: per pending write approval, the texts "바뀐 곳 보기" may open; deleted when it is answered. */
  private readonly writeApprovalDiffs=new Map<string,{seq:number;files:Array<{before:string;after:string;name:string}|null>;uris:vscode.Uri[]}>();
  private writeApprovalDiffSeq=0;
  private readonly writeApprovalDiffScheme=`hps-write-approval-${crypto.randomUUID()}`;
  private readonly writeApprovalDiffContent=new Map<string,string>();
  private writeApprovalDiffProvider?:vscode.Disposable;
  /**
   * CGP-ART-D-021 (DES-ART-21): a read-only diff of one existing file as it was summarised and the text the call
   * would leave behind. Only for the pending request that offered it; opening it never answers, and the dialog keeps
   * focus (preserveFocus, beside the chat so the chat panel stays visible).
   */
  private async openWriteApprovalDiff(id:unknown,index:unknown):Promise<void> {
    const pending=typeof id==='string'?this.writeApprovalDiffs.get(id):undefined;
    const file=pending&&typeof index==='number'&&Number.isInteger(index)&&index>=0?pending.files[index]:null;
    if(!pending||!file)return;
    if(!this.writeApprovalDiffProvider){
      this.writeApprovalDiffProvider=vscode.workspace.registerTextDocumentContentProvider(this.writeApprovalDiffScheme,{provideTextDocumentContent:uri=>this.writeApprovalDiffContent.get(uri.toString())??''});
      this.context.subscriptions?.push(this.writeApprovalDiffProvider);
    }
    const clean=(text:string)=>text.replace(/[\u0000-\u001f\u007f-\u009f\u2028-\u202e\u2066-\u2069]/g,'');
    const base=Array.from(clean(file.name.split(/[\\/]/).pop()||'').replace(/[?#%]/g,'_')).slice(0,80).join('')||'file';
    const left=vscode.Uri.from({scheme:this.writeApprovalDiffScheme,path:`/${pending.seq}/${index}/지금/${base}`});
    const right=vscode.Uri.from({scheme:this.writeApprovalDiffScheme,path:`/${pending.seq}/${index}/승인하면/${base}`});
    if(!pending.uris.some(u=>u.toString()===left.toString())){
      this.writeApprovalDiffContent.set(left.toString(),file.before);this.writeApprovalDiffContent.set(right.toString(),file.after);
      pending.uris.push(left,right);
    }
    try {
      await vscode.commands.executeCommand('vscode.diff',left,right,`${clean(file.name)} · 지금 ↔ 승인하면`,{preview:true,preserveFocus:true,viewColumn:vscode.ViewColumn.Beside});
    } catch { /* the dialog stays; nothing is approved by a failed view */ }
    // Answered while the editor was opening: the close already ran, so close what just opened.
    if(this.writeApprovalDiffs.get(id as string)!==pending)await this.closeWriteApprovalDiffTabs(pending.uris);
  }
  private async closeWriteApprovalDiffs(id:string):Promise<void> {
    const pending=this.writeApprovalDiffs.get(id);
    if(!pending)return;
    this.writeApprovalDiffs.delete(id);
    await this.closeWriteApprovalDiffTabs(pending.uris);
  }
  private async closeWriteApprovalDiffTabs(uris:vscode.Uri[]):Promise<void> {
    const keys=new Set(uris.map(u=>u.toString()));
    try {
      const tabs=vscode.window.tabGroups.all.flatMap(g=>g.tabs).filter(t=>t.input instanceof vscode.TabInputTextDiff&&keys.has(t.input.original.toString()));
      if(tabs.length)await vscode.window.tabGroups.close(tabs);
    } catch { /* closing is tidiness; the texts are dropped below either way */ }
    for(const k of keys)this.writeApprovalDiffContent.delete(k);
  }
  /**
   * #476 — has the participant ever been told about the agent-sdk → proxy fallback
   * (once per session)?
   *
   * Why it is not attached every turn: the fallback keeps happening on that machine
   * (without the seed the next turn is the same). The same warning every turn means
   * nobody reads it from the second one on, and the conversation record gets buried
   * under warnings. Losing a capability is a state, not an event.
   */
  private fallbackNoticeShown = false;
  /** #596 — has the session-end upload banner already been shown this activation (toast-spam guard)? */
  private sessionEndUploadOffered = false;
  /**
   * #476 — the developer-facing diagnostic channel. The fallback used to be a single
   * `console.warn`, but the extension had `createOutputChannel` **nowhere at all**, so
   * that line survived nowhere: on the day of the incident, the string `[coach]`
   * appeared 0 times across every session's `exthost.log`. In other words there was no
   * way, after the fact, to check "did this classroom run on the proxy?".
   */
  private logChannel: vscode.OutputChannel | null = null;
  /** #3426 — this session's coach channel lines, kept so a problem report can attach them (redacted at send time). */
  private readonly coachLog = new LogLineBuffer();
  /** One coach diagnostic line: always kept for a problem report; shown in the channel when it already exists. */
  private coachLine(line: string): void {
    if (this.logChannel) this.logChannel.appendLine(line);
    else this.coachLog?.push(line);
  }
  /** The "HypeProof Coach" channel, created once; every appendLine through it is also kept in coachLog (#3426). */
  private ensureLogChannel(): vscode.OutputChannel {
    if (this.logChannel) return this.logChannel;
    const raw = vscode.window.createOutputChannel("HypeProof Coach");
    // The API object is frozen, so it is wrapped rather than patched.
    const record = (v: string) => this.coachLog?.push(v);
    this.logChannel = {
      get name() { return raw.name; },
      append: (v: string) => raw.append(v),
      appendLine: (v: string) => { record(v); raw.appendLine(v); },
      replace: (v: string) => raw.replace(v),
      clear: () => raw.clear(),
      show: ((a?: unknown, b?: boolean) => (raw.show as (a?: unknown, b?: boolean) => void)(a, b)) as vscode.OutputChannel["show"],
      hide: () => raw.hide(),
      dispose: () => raw.dispose(),
    };
    return this.logChannel;
  }
  private focusDiagnosticCount = 0;
  /** Existing output channel, opt-in synthetic host only; never changes focus. */
  focusDiagnostic(phase: FocusDiagnosticPhase, flags: {scope_present?:boolean;delivered?:boolean} = {}): void {
    if (process.env.HPS_TEST_E2E !== '1' || this.focusDiagnosticCount >= 64) return;
    const line = focusDiagnosticLine(phase, flags);
    if (!line) return;
    try { this.voiceLogChannel().appendLine(line); this.focusDiagnosticCount++; } catch { /* observation cannot change the command */ }
  }

  /**
   * #897 (VO-01) — the voice capability probe in flight. One per command, cleared when
   * a response arrives or it times out. With no webview, or one that does not answer,
   * this has to end as **not measured** (it must not be written down as blocked), so
   * null is returned here.
   */
  private voiceProbes = new Map<string, (o: import("./voiceCapabilityHelpers").VoiceProbeObservations) => void>();

  isViewVisible(): boolean { return !!this.view?.visible; }

  /** The surface the diagnostic command uses. With the webview closed it returns null, leaving it as not measured. */
  async probeVoiceCapability(
    timeoutMs: number,
  ): Promise<import("./voiceCapabilityHelpers").VoiceProbeObservations | null> {
    if (!this.view) return null;
    const probeId = randomId();
    const observations = new Promise<import("./voiceCapabilityHelpers").VoiceProbeObservations | null>((resolve) => {
      this.voiceProbes.set(probeId, resolve);
      setTimeout(() => {
        if (this.voiceProbes.delete(probeId)) resolve(null);
      }, timeoutMs);
    });
    void this.post({ type: "probeVoiceCapability", probeId });
    return observations;
  }

  /** The output channel — where a diagnosis leaves its verdict. Same channel as the fallback notice (#476). */
  voiceLogChannel(): vscode.OutputChannel {
    return this.ensureLogChannel();
  }
  private cachedProfile: ResolvedProfile | null = null;

  // ── One-click publish (src/publish/) ──────────────────────────────────────
  private sitePublisherInstance: SitePublisher | null = null;
  private publishEndpoints: PublishEndpoints | null = null;

  /** Called once by activate(): where the publish talks to (test overrides already gated). */
  initSitePublish(endpoints: PublishEndpoints): void {
    this.publishEndpoints = endpoints;
    this.sitePublisherInstance = null; // rebuilt with these endpoints on first use
    this.refreshSitePublishContext();
  }

  /** GRD-09/10/19 — the served profile the child-seat refusals read (childProfile.ts configureChildSeat). */
  get childGateProfile(): ResolvedProfile | null {
    return this.cachedProfile;
  }

  /** Mirror "may the publish button be shown here" (the served profile for this seat's token). */
  private refreshSitePublishContext(): void {
    void vscode.commands.executeCommand("setContext", SITE_PUBLISH_CONTEXT_KEY, this.sitePublisher().available());
  }

  /** Lazily built so a cohort that never publishes never resolves `gh`. */
  private sitePublisher(): SitePublisher {
    this.sitePublisherInstance ??= new SitePublisher({
      profile: () => this.cachedProfile,
      isMinor: (p) => isMinorProfile(p),
      workspaceRoot: () => this.resolveCoachCwd(),
      idle: () => !this.hasActiveStream(),
      postToChat: (text) => this.postAppReply(text),
      notice: (text) => this.postPageNotice(text),
      clearNotice: (expected) => {
        if (this.pendingPageNotice === expected) this.postPageNotice("");
      },
      log: (line) => this.voiceLogChannel().appendLine(line),
      stallMs: () => vscode.workspace.getConfiguration("hypeproofChat").get<number>("sdkStallTimeoutMs"),
      store: this.context.globalState,
      endpoints: this.publishEndpoints ?? { refused: [] },
      checkAccess: () => this.checkSitePublishAccess(),
      // ensureProfile(true) re-reads the profile and re-sets the context key; postConfig carries
      // the new answer to the chat header button.
      refreshProfile: async () => {
        await this.ensureProfile(true);
        await this.postConfig();
      },
      // The folder the class connected in; the profile's workspace_root when no activity is recorded.
      classFolder: () => {
        try {
          const current = activityConnections(this.context)?.current?.workspace;
          if (current) return current;
        } catch {
          /* an unreadable activity record: fall back to the profile */
        }
        const root = this.cachedProfile?.workspace_root;
        return (root && resolveWorkspaceRoot(root)) || undefined;
      },
      sameFolder: (a, b) => canonicalizeForCompare(a) === canonicalizeForCompare(b),
    });
    return this.sitePublisherInstance;
  }

  /**
   * One fresh /v1/profile for the token in this seat: the publish press's token gate. Read
   * apart from the cache on purpose — the cached profile outlives the token in an app left open
   * — and with the same activity rule as ensureProfile, so the two never disagree on a seat.
   */
  private async checkSitePublishAccess(): Promise<AccessCheck> {
    const token = await this.context.secrets.get(TOKEN_KEY);
    if (!token) return { kind: "no_token" };
    const connections = activityConnections(this.context);
    if (connections && !connections.matchesService) return { kind: "profile", publishing: null, minor: false };
    const proxyUrl = vscode.workspace.getConfiguration("hypeproofChat").get<string>("proxyUrl", "https://api.hypeproof-ai.xyz/v1");
    const r = await fetchProfileResult({ proxyUrl, token }).catch(() => null);
    if (!r) return { kind: "failure", reason: "network" };
    if (!r.ok) return { kind: "failure", reason: r.failure.reason };
    if (connections?.current && r.profile.activity_id !== connections.current.serverId) return { kind: "profile", publishing: null, minor: false };
    return { kind: "profile", publishing: r.profile.publishing, minor: isMinorProfile(r.profile) };
  }

  /**
   * "GitHub에서 이어하기" for the start page (startPage.ts): the publish module's GitHub side, for
   * profiles behind the same gate as the publish button and naming a class folder.
   */
  githubContinueSource(): GithubContinueSource {
    const classRoot = (p: ResolvedProfile) => (p.workspace_root ? resolveWorkspaceRoot(p.workspace_root) : null);
    return {
      allowed: (p) => sitePublishAllowed(p.publishing, isMinorProfile(p)).ok && !!classRoot(p),
      find: () => this.sitePublisher().findClassRepos(),
      signIn: () => this.sitePublisher().signInForContinue(),
      prepare: (args) => this.sitePublisher().prepareContinue(args),
      // A name is also taken when it has an activity binding record, even if the folder is gone from disk.
      newFolder: (root) => {
        const connections = activityConnections(this.context);
        return nextFreeFolder(root, (p) => fs.existsSync(p) || !!connections?.hasBinding(p));
      },
      classRoot,
    };
  }

  /** Opens a class folder as this activity's workspace (extension.ts: ensureWorkspace + activity commit). Reloads the window. */
  private projectOpener?: (folder: string) => Promise<void>;
  /**
   * The class folder as the Service served it. `cachedProfile.workspace_root` is rewritten to the
   * activity's current folder (ensureProfile), so after one switch it names a project folder, and
   * deriving `<class folder>-<repo>` from it chained names (`…-sandbox-dental-homepage-3-…`).
   */
  private servedWorkspaceRoot: string | null = null;
  /** The served class folder (REQ-STUDIO-FOLDER-CONSENT: the activity's own folder). */
  get servedClassRoot(): string | null { return this.servedWorkspaceRoot; }
  /** Local trash is explicit machine opt-in; a resolved learner profile is still required. */
  get activityTrashBinding(): { root: string; scope: string } | undefined {
    return this.decidedSeat === "learner" ? this.settledFolder() : undefined;
  }
  /** The work folder of a seat with a profile, not in the middle of a switch. Who may use it is the caller's question. */
  private settledFolder(): { root: string; scope: string } | undefined {
    if (!this.cachedProfile || this.taskChanging || this.connectionChanging) return undefined;
    const root = this.resolveCoachCwd();
    return root ? { root, scope: this.turnRequestScope() } : undefined;
  }

  private folderConsentOpts() { return { servedRoot: this.servedWorkspaceRoot, instructor: this._instructorMode?.isInstructor === true }; }
  /**
   * REQ-STUDIO-FOLDER-CONSENT — the one write question (also asked by the preview). null = may write.
   * CGP-KNOW-R-029 — a "기록 없이 묻기" turn (by its own stream id) or an open temporary task writes nothing into the
   * folder, whatever the folder's access: the answer's page is shown from memory, as on a read-only folder.
   */
  folderWriteRefusalFor(target: string, streamId?: string): string | null {
    if (this.temporaryWrite(streamId)) return TEMPORARY_TASK_NO_WRITE;
    return folderWriteRefusal(this.context, this.cachedProfile, this.folderConsentOpts(), target);
  }
  /** CGP-KNOW-R-029 — the turns that began in a temporary task (their writes stay refused to the end). */
  private temporaryStreams?: Set<string>;
  private temporaryWrite(streamId?: string): boolean {
    return (streamId !== undefined && !!this.temporaryStreams?.has(streamId)) || this.inTemporaryTask();
  }
  private readonly folderWriteNoted = new Set<string>();
  /** Every host write into the open folder passes here: true = blocked, with one 폴더 권한 line per turn. */
  private folderWriteBlocked(target: string, streamId?: string): boolean {
    const refusal = this.folderWriteRefusalFor(target, streamId);
    if (!refusal) return false;
    if (!streamId) this.postPageNotice(refusal, "folder");
    else if (!this.folderWriteNoted.has(streamId)) { this.folderWriteNoted.add(streamId); this.postToolLog(streamId, { id: randomId(), icon: "🔒", label: refusal, state: "error", denial: denialNotice("folder", this.getSeatAudience() === "classroom") }); }
    return true;
  }
  /** Every model call the host makes outside the chat turn's own check passes here: the refusal copy, or null. */
  private async folderAiRefusal(): Promise<string | null> {
    const profile = this.cachedProfile ?? (await this.ensureProfile().catch(() => null));
    if (!profile) return null;
    try { await folderConsentProfile(this.context, profile, this.folderConsentOpts()); return null; }
    catch (error) { if (error instanceof FolderConsentRefusal) return error.message; throw error; }
  }
  /**
   * REQ-STUDIO-MISSING-TASK-FOLDER — the personal task's folder when it is gone, cannot be read and
   * written, or no longer resolves to the activity's recorded folder; else null. Class and lesson
   * seats, the instructor surface and seats without personal tasks never get the notice: their
   * folder is the class's, and they keep the existing refusal. Checked again on every send.
   */
  private missingFolderApplies(): boolean {
    return !!this.currentTaskStore?.() && folderConsentApplies(this.cachedProfile, this._instructorMode?.isInstructor === true);
  }
  private async missingTaskFolderPath(): Promise<string | null> {
    const record = activityConnections(this.context)?.current;
    return missingTaskFolder({
      applies: this.missingFolderApplies(),
      folder: vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? record?.workspace,
      recorded: record?.workspace,
      canonical: canonicalRoot,
    });
  }
  private async postMissingTaskFolder(note?: string): Promise<void> {
    await this.post({ type: "missingTaskFolder", notice: missingTaskFolderNotice(await this.missingTaskFolderPath(), note) });
  }
  /**
   * REQ-KNOW-35 (CGP-KNOW-R-019) — measure free space on the volume holding the work folder and post the
   * bar (or null) when the state changed. Every seat gets it, the instructor surface too: any seat's turn
   * can write files. The bar only informs: it holds no send and changes no file. A folder change while
   * the measurement runs drops the stale answer. Concurrent calls share one measurement.
   */
  private lowDiskPosted: string | undefined;
  private lowDiskRun: Promise<void> | undefined;
  /** Test seam: the statfs used to measure (undefined = node's fs.promises.statfs). */
  lowDiskStatfs: Statfs | undefined;
  /** The coach's working folder (resolveCoachCwd's answer) without its "no folder" console warning. */
  private lowDiskFolder(): string | undefined {
    const opened = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    if (opened) return opened;
    const root = this.cachedProfile?.workspace_root;
    return (root ? resolveWorkspaceRoot(root) : null) ?? undefined;
  }
  refreshLowDisk(): Promise<void> {
    if (this.lowDiskRun) return this.lowDiskRun;
    let rerun = false;
    const run = (async () => {
      try {
        const folder = this.lowDiskFolder();
        let notice: LowDiskNotice | null = null;
        if (folder) {
          const threshold = lowDiskThresholdBytes(vscode.workspace.getConfiguration('hypeproofChat').get<unknown>(LOW_DISK_SETTING));
          const free = threshold > 0 ? await freeBytesAt(folder, this.lowDiskStatfs) : null;
          // The folder changed while measuring: this answer is about the old one; measure the new one.
          if (this.lowDiskFolder() !== folder) { rerun = true; return; }
          // Unknown (statfs error or timeout) keeps whatever the panel shows: a slow volume must not make the
          // bar flap away while space is still low. With nothing shown yet, unknown shows nothing.
          if (threshold > 0 && free === null && this.lowDiskPosted !== undefined) return;
          notice = lowDiskNotice({ free, threshold, platform: process.platform, classroom: this._instructorMode?.isInstructor !== true && this.getSeatAudience() === 'classroom' });
        }
        const key = lowDiskKey(notice);
        if (key === this.lowDiskPosted) return;
        if (await this.post({ type: "lowDisk", notice }) !== false) this.lowDiskPosted = key;
      } catch (error) {
        console.warn('[lowDisk] measurement failed', error);
      }
    })();
    this.lowDiskRun = run;
    void run.finally(() => { if (this.lowDiskRun === run) this.lowDiskRun = undefined; if (rerun) void this.refreshLowDisk(); });
    return run;
  }
  /**
   * CGP-AGENT-R-031 — the Service's busy signal for the banner above the composer. Asked only for a
   * signed-in participant seat on the Service: a local coach has no Service to ask, and an instructor or issuer
   * seat would only get the route's 401. An unchanged state is not re-posted; concurrent asks share one request.
   */
  private serviceStatusPosted: string | undefined;
  private serviceStatusRun: Promise<void> | undefined;
  /** Not before this time (normal minute, or backoff after errors). */
  private serviceStatusNextAt = 0;
  private serviceStatusErrors = 0;
  /** The Service and token a 404 came back for: that Service has no such route, so this seat is not asked again. */
  private serviceStatusUnserved: string | undefined;
  /** Test seams: the fetch used to ask (undefined = the global fetch) and the clock. */
  serviceStatusFetch: Parameters<typeof askServiceStatus>[0] | undefined;
  serviceStatusNow: (() => number) | undefined;
  /** The last answer, re-posted to a remounted panel without asking the Service again. */
  private serviceStatusLast: boolean | undefined;
  /**
   * The learner closed the banner for THIS busy episode. Kept here, not in the panel, so a remount (a task switch) does
   * not bring it back. It ends when the Service reads not busy, so the next busy episode shows the banner again.
   */
  private serviceStatusDismissed = false;
  /**
   * A remount (a task switch, the panel coming back) re-posts the last state and never adds a Service request of its
   * own: it asks only once the interval has passed. A seat the route does not serve is asked again only after its token
   * or the Service address changes.
   */
  resetServiceStatus(): void { this.serviceStatusPosted = undefined; }
  private async postServiceStatus(busy: boolean): Promise<void> {
    const dismissed = busy && this.serviceStatusDismissed === true;
    const key = JSON.stringify([busy, dismissed]);
    if (key === this.serviceStatusPosted) return;
    if (await this.post({ type: "serviceStatus", busy, dismissed }) !== false) this.serviceStatusPosted = key;
  }
  /** The banner's close button: hidden for this busy episode, across remounts, until the Service reads not busy. */
  async dismissServiceStatus(): Promise<void> {
    if (this.serviceStatusLast !== true) return;
    this.serviceStatusDismissed = true;
    await this.postServiceStatus(true);
  }
  refreshServiceStatus(): Promise<void> {
    if (this.serviceStatusRun) return this.serviceStatusRun;
    const run = (async () => {
      try {
        const repost = async () => { if (this.serviceStatusLast !== undefined) await this.postServiceStatus(this.serviceStatusLast); };
        const now = (this.serviceStatusNow ?? Date.now)();
        const proxyUrl = this.proxyUrl();
        const local = (() => { try { return !!localRuntimeConfig(vscode.env.appName, proxyUrl); } catch { return false; } })();
        const token = local ? undefined : await this.context.secrets.get(TOKEN_KEY);
        // An instructor or issuer seat: the route answers 401 to an issuer token every time, so asking would only back
        // off forever. Not a gate (the Service decides what a token may do); it only saves a request that cannot succeed.
        const staff = this._instructorMode?.isInstructor === true || looksLikeIssuerTokenUnverified(token);
        const seat = `${proxyUrl}\n${token ?? ""}`;
        if (this.serviceStatusUnserved === seat) { await repost(); return; }
        if (this.serviceStatusUnserved !== undefined) { this.serviceStatusUnserved = undefined; this.serviceStatusNextAt = 0; this.serviceStatusErrors = 0; }
        if (!staff && now < (this.serviceStatusNextAt ?? 0)) { await repost(); return; }
        const answer = staff ? { busy: false, outcome: 'skipped' as const } : await askServiceStatus(this.serviceStatusFetch ?? (fetch as unknown as Parameters<typeof askServiceStatus>[0]), { proxyUrl, token });
        // `?? 0`: a test harness built with Object.create skips the field initialisers.
        this.serviceStatusErrors = answer.outcome === 'error' ? (this.serviceStatusErrors ?? 0) + 1 : 0;
        if (answer.outcome === 'unserved') this.serviceStatusUnserved = seat;
        // No token yet, or a staff seat, is not a verdict on the seat: ask again on the next request.
        this.serviceStatusNextAt = answer.outcome === 'skipped' || answer.outcome === 'unserved' ? 0 : nextServiceStatusAt(now, answer.outcome, this.serviceStatusErrors - 1);
        this.serviceStatusLast = answer.busy;
        // Only a confirmed healthy answer ends the busy episode. An error (network, timeout, 5xx, 401, 403) reads as not busy
        // and hides the banner, but it is no verdict on the episode, so a closed banner stays closed when busy is seen again.
        if (answer.outcome === 'ok' && !answer.busy) this.serviceStatusDismissed = false;
        await this.postServiceStatus(answer.busy);
      } catch (error) {
        console.warn('[serviceStatus] check failed', error);
      }
    })();
    this.serviceStatusRun = run;
    void run.finally(() => { if (this.serviceStatusRun === run) this.serviceStatusRun = undefined; });
    return run;
  }
  /** A send while the folder is missing is held: the text goes back to the composer, the notice is shown, no turn starts. */
  private async holdSendForMissingFolder(text: string, images: string[] | undefined, toolMode: TurnToolMode): Promise<void> {
    await this.post({ type: "inputRejected", text, images, toolMode });
    await this.postHistory();
    await this.postMissingTaskFolder();
  }
  /**
   * The task store is scoped by activity and folder (taskWorkspaceScope), so a move to another
   * folder opens a different store. Before the move, the current store (with the draft just
   * flushed) is copied into the new folder's scope and read back from disk; the move goes ahead
   * only when the new scope holds the same active task, conversation and draft. The old scope is
   * never changed or deleted.
   */
  private async carryTaskStoreTo(folder: string): Promise<boolean> {
    const record = activityConnections(this.context)?.current;
    const from = this.currentTaskStore?.();
    if (!record || !from) return false;
    const scope = taskWorkspaceScope({ id: record.id, workspace: canonicalRoot(folder) });
    const root = taskWorkspaceRoot(this.context.globalStorageUri.fsPath);
    if (new TaskWorkspaceStore(root, scope).scope === from.scope) return true;
    try {
      await new TaskWorkspaceStore(root, scope).adoptFrom(from);
      const check = new TaskWorkspaceStore(root, scope);
      const id = from.getView().activeTaskId;
      return !!id && check.getView().activeTaskId === id &&
        JSON.stringify(check.getHistory(id)) === JSON.stringify(from.getHistory(id)) &&
        JSON.stringify(check.getDraft(id)) === JSON.stringify(from.getDraft(id));
    } catch { return false; }
  }
  private repickingFolder = false;
  /**
   * 다시 고르기 — the existing folder picker, then the same move "프로젝트 변경" uses (projectOpener:
   * activity commit under the canonical root, ensureWorkspace, reload). A folder outside the
   * activity's own asks folder consent first (REQ-STUDIO-FOLDER-CONSENT); "AI 안 씀" or closing the
   * question moves nothing. The draft is flushed and the task store carried to the new folder's
   * scope before the window moves; a pick that does not move the task keeps the notice with one
   * line why.
   */
  private async repickTaskFolder(): Promise<void> {
    if (this.repickingFolder || this.hasActiveStream()) return;
    this.repickingFolder = true;
    let note: string | undefined;
    try {
      if (!(await this.missingTaskFolderPath())) return;
      const picked = await vscode.window.showOpenDialog({ canSelectFiles: false, canSelectFolders: true, canSelectMany: false, openLabel: MISSING_TASK_FOLDER_PICK_LABEL, title: MISSING_TASK_FOLDER_PICK_TITLE });
      const choice = await repickedFolder(picked?.[0]?.fsPath, (p) => canonicalFolder(p));
      if (choice.kind === "cancel") return;
      if (choice.kind === "invalid") { note = MISSING_TASK_FOLDER_NOT_A_FOLDER; return; }
      const profile = this.cachedProfile ?? (await this.ensureProfile());
      if (!profile || !this.projectOpener) { note = MISSING_TASK_FOLDER_FAILED; return; }
      const folderExpiredBefore = this.folderConsentExpired;
      let consent: Awaited<ReturnType<typeof folderConsentForFolder>>;
      try { consent = await folderConsentForFolder(this.context, profile, this.folderConsentOpts(), choice.folder); }
      catch (error) { if (error instanceof FolderConsentRefusal) { note = error.message; return; } throw error; }
      if (!consent) { note = this.folderConsentExpired !== folderExpiredBefore ? FOLDER_CONSENT_TIMED_OUT : MISSING_TASK_FOLDER_UNDECIDED; return; }
      if (consent === "none") { note = MISSING_TASK_FOLDER_NO_AI; return; }
      try { await this.setConnectionChanging(true); }
      catch (error) { note = error instanceof ActivityConnectionError ? error.message : MISSING_TASK_FOLDER_FAILED; return; }
      try {
        if (!(await this.carryTaskStoreTo(choice.folder))) { note = MISSING_TASK_FOLDER_FAILED; return; }
        await this.projectOpener(choice.folder);
      }
      catch (error) { note = error instanceof ActivityConnectionError ? error.message : MISSING_TASK_FOLDER_FAILED; }
      finally { await this.setConnectionChanging(false); }
    } catch {
      note = MISSING_TASK_FOLDER_FAILED;
    } finally {
      this.repickingFolder = false;
      await this.postMissingTaskFolder(note);
    }
  }
  setProjectOpener(open: (folder: string) => Promise<void>): void {
    this.projectOpener = open;
  }

  /**
   * The model-only note for the first turn after a project switch, once, and only in the folder
   * the switch opened: the window reloads in between, so the note waits in globalState.
   */
  private async takeProjectSwitchBrief(): Promise<string | null> {
    const pending = this.context.globalState.get<{ folder?: string; repo?: string; at?: number }>(PROJECT_SWITCH_BRIEF_KEY);
    if (!pending?.folder || !pending.repo) return null;
    const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    if (!root || canonicalizeForCompare(root) !== canonicalizeForCompare(pending.folder)) return null;
    await this.context.globalState.update(PROJECT_SWITCH_BRIEF_KEY, undefined);
    if (Date.now() - (pending.at ?? 0) > PROJECT_SWITCH_BRIEF_TTL_MS) return null;
    return projectSwitchBrief(pending.repo, fs.existsSync(path.join(root, "agent.md")));
  }

  /** "프로젝트 변경" — the command and the chat sentence (isProjectSwitchRequest) both land here. */
  async switchProject(): Promise<void> {
    // REQ-ART-03: the window reload at the end of this move loses in-memory annotations, so the leave gate runs
    // before the clone/pull below touches the disk. A refusal leaves everything as it was.
    if (!(await this.confirmAnnotationLeave())) { this.postPageNotice('표시를 그대로 두었어요. 계속 고친 뒤 다시 프로젝트를 바꿔 주세요.'); return; }
    const profile = this.cachedProfile ?? (await this.ensureProfile());
    const served = this.servedWorkspaceRoot ?? profile?.workspace_root;
    const classRoot = served ? resolveWorkspaceRoot(served) ?? undefined : undefined;
    const switched = await this.sitePublisher().switchProject(classRoot);
    if (!switched) return;
    const how =
      switched.action === "clone" ? "새 폴더로 내려받았어요" : switched.action === "pull" ? "GitHub의 최신 내용으로 받아왔어요" : "이 컴퓨터에 있던 폴더를 그대로 열어요";
    const note = switched.backup ? `\n\n받기 전 폴더는 ${switched.backup} 에 그대로 남겨 뒀어요.` : "";
    await this.postAppReply(`프로젝트를 **${switched.repo}**(으)로 바꿨어요. ${how}. 이제 이 프로젝트에서 이어서 작업하면 돼요.${note}`).catch(() => undefined);
    if (!this.projectOpener) {
      this.postPageNotice(`폴더를 열지 못했어요: ${switched.folder}`);
      return;
    }
    await this.context.globalState.update(PROJECT_SWITCH_BRIEF_KEY, { folder: switched.folder, repo: switched.repo, at: Date.now() });
    try {
      await this.projectOpener(switched.folder);
    } catch (err) {
      this.voiceLogChannel().appendLine(`[switch] open ${switched.folder}: ${err instanceof Error ? err.message : String(err)}`);
      this.postPageNotice(err instanceof ActivityConnectionError ? err.message : `폴더를 열지 못했어요: ${switched.folder}`);
    }
  }

  /** "배포 등록 해제" — forget a persisted publish registration. */
  async unregisterSitePublish(): Promise<void> {
    await this.sitePublisher().unregisterFromCommand();
  }

  /** The "홈페이지 올리기" command. The manifest hides it; this re-checks (a command can run without its menu). */
  async publishSite(): Promise<void> {
    await this.sitePublisher().runFromButton();
  }

  /**
   * An app-written reply bubble in the transcript, the same channel the team-brain answers use:
   * the webview shows it and the next turn's history carries it, so the coach can continue
   * from the button's outcome instead of asking what happened.
   */
  private async postAppReply(text: string, deferCompletion?: (streamId: string) => void, onStart?: (streamId: string) => void): Promise<void> {
    const sid = randomId();
    const aid = randomId();
    // handleSend owns deferred replies. Button/command replies must retain
    // their own ownership until persistence settles, including its failure path.
    const ownsCompletion = !deferCompletion;
    if (ownsCompletion) this.pendingSends++;
    let failed = false;
    try {
      onStart?.(sid);
      void this.post({ type: "streamStart", streamId: sid, messageId: aid });
      void this.post({ type: "streamChunk", streamId: sid, delta: text });
      await this.appendHistory([{ id: aid, role: "assistant", content: text, createdAt: Date.now(), assistantName: this.coachDisplayName() }]);
      deferCompletion?.(sid);
    } catch (error) {
      failed = true;
      throw error;
    } finally {
      if (ownsCompletion) {
        this.pendingSends--;
        await this.post(failed
          ? { type: "streamError", streamId: sid, retryable: false, error: "답변을 기록에 저장하지 못했어요. 화면의 내용을 확인해 주세요." }
          : { type: "streamEnd", streamId: sid });
      }
    }
  }
  /** #751 G2 — the step on screen and the learner's help choice, checked against the lesson; read ONCE per turn at turn start. */
  private lessonFocus: LessonFocus | null = null;
  /**
   * AE-01 (#554) — goal saves run one after another: the answers come back in the order the saves were sent, and each
   * save reads, checks and writes as one step. What refuses a second save made from the same revision is the revision
   * check in `acceptGoalSave`, not this queue.
   */
  private goalWrites: Promise<void> = Promise.resolve();
  private profileFetchPromise: Promise<ResolvedProfile | null> | null = null;
  /**
   * #381 — why the last profile fetch failed (null when it succeeded or was
   * never attempted). Read by the token-entry command so a rejected paste gets
   * a cause-specific sentence instead of one generic failure message.
   */
  private lastProfileFailure: ProfileFailure | null = null;
  // #278 — browser-page context queued by "페이지를 코치에게", prepended to the
  // NEXT turn's prompt only (history keeps the user's clean text).
  private pendingPageContext: string | null = null;
  // #278 Phase 2 — screenshot of the current browser page (data: URL), sent as
  // an image with the NEXT turn so the coach can *see* the page. image_paste-
  // gated; consumed once, like pendingPageContext.
  private pendingPageImage: string | null = null;
  /** CGP-ART-R-007 — what the learner sees for the queued page text (null when none). */
  private pendingPageAttachment: PageAttachmentPreview | null = null;
  /** CGP-CHAT-R-011 — the work-folder file queued for the next message: what the learner sees, what the model gets, and from which folder. */
  private pendingFileAttachment: { preview: import("./protocol").FileAttachmentPreview; modelText: string; root: string } | null = null;
  /** CGP-CHAT-R-011 — user turns of this window that carried a file (a retry of one says the file was not resent). */
  private fileTurnIds?: Set<string>;
  // #308 — inline "붙였어요" notice queued for the webview. post() silently
  // drops messages while the view is unresolved, and extension.ts calls
  // attachPageContext() BEFORE panel.focus creates the view — so the notice
  // must survive until the webview signals "ready". Also re-flushed on every
  // remount: WebviewView does not support retainContextWhenHidden, so React
  // state (pageNotice) resets whenever the panel is hidden and re-shown.
  // Cleared alongside pendingPageContext when the queued context is consumed.
  private pendingPageNotice: string | null = null;
  // #320 — AI disclosure at session start (REQ-C14). Host-side gate because
  // the webview forgets everything on hide/show remounts; see AiDisclosureGate.
  private readonly aiDisclosure = new AiDisclosureGate();
  private accuracyStore(): AccuracyEducationStore {
    return new AccuracyEducationStore(path.join(this.context.globalStorageUri.fsPath, 'accuracy-education'));
  }
  private async accuracyOwner(): Promise<string> {
    const token = await this.context.secrets.get(TOKEN_KEY);
    return crBytesOwner(token) ?? createHash('sha256').update(token || this.turnRequestScope()).digest('hex');
  }
  private async postAccuracyEducation(requestId?: string): Promise<void> {
    if (!requestId) { await this.post({ type: 'accuracyEducationChanged' }); return; }
    const scope = this.turnRequestScope(), token = await this.context.secrets.get(TOKEN_KEY);
    const owner = crBytesOwner(token) ?? createHash('sha256').update(token || scope).digest('hex');
    const currentToken = await this.context.secrets.get(TOKEN_KEY);
    if (scope !== this.turnRequestScope() || token !== currentToken) return;
    // A store that cannot be built or read means no card, never a thrown host error.
    let offer: AccuracyOffer | null = null;
    if (!this._instructorMode.isInstructor) { try { offer = accuracyOffer(this.accuracyStore(), owner, scope); } catch { offer = null; } }
    await this.post({ type: 'accuracyEducation', requestId, offer });
  }

  // CGP-SHELL-R-035 — the notes id this window has drawn and the learner has not closed yet, so a
  // panel remount (hide/show) keeps it; a reload or the next launch does not bring it back.
  private whatsNewOpen: string | null = null;
  private whatsNewClosed: string | null = null;
  // CGP-CHAT-R-004 — "먼저 계획 보기": per-task mode and the plan waiting for the learner. Host state is authoritative.
  private planFirstSession?: PlanFirstSession;
  private get planFirst(): PlanFirstSession {
    return this.planFirstSession ??= new PlanFirstSession({
      newId: () => randomId(),
      restore: (() => { try { return this.context.workspaceState.get<Partial<import("./planFirst").PlanFirstSnapshot>>("hps.planFirst.v1") ?? null; } catch { return null; } })(),
      onChange: snapshot => { try { void this.context.workspaceState.update("hps.planFirst.v1", snapshot); } catch { /* the mode simply starts off next time */ } },
    });
  }
  private planTaskKey(): string | null { return this.currentTaskStore?.()?.getView().activeTaskId ?? null; }
  private async postPlanFirst(): Promise<void> {
    // DEC-10 — a class that switched the mode off hides the toggle and turns a learner's own "on" off, visibly, once.
    const view: PlanFirstView = this._instructorMode.isInstructor === true ? { on: false, plan: null } : this.planFirst.viewFor(this.planTaskKey(), planFirstAvailable(this.cachedProfile));
    await this.post({ type: "planFirstState", ...view });
  }
  private planFirstServedOff = false;
  /** The profile just changed: tell the webview when the switch is (or was) off. Nothing is posted for a class that never switched it. */
  private syncPlanFirstWithProfile(): void {
    const off = !planFirstAvailable(this.cachedProfile);
    if (!off && !this.planFirstServedOff) return;
    this.planFirstServedOff = off;
    void this.postPlanFirst();
  }
  private async handlePlanFirst(msg: Extract<WebviewMessage, { type: "planFirstSet" | "planFirstApprove" | "planFirstRedo" | "planFirstDecline" | "planFirstRequest" }>): Promise<void> {
    if (ChatPanelProvider.learnerClosed(this)) return;
    const task = this.planTaskKey();
    // DEC-10 — with the class switch off nothing here may turn the mode on or run an approval: a stale chip press or a
    // plan left waiting when the profile changed resolves to "mode off, no plan" and nothing is sent.
    if (msg.type === "planFirstRequest" || !planFirstAvailable(this.cachedProfile)) { await this.postPlanFirst(); return; }
    if (msg.type === "planFirstSet") {
      if (msg.on !== true && msg.on !== false) return;
      this.planFirst.setOn(task, msg.on);
      await this.postPlanFirst();
      return;
    }
    if (typeof msg.planId !== "string") return;
    if (msg.type === "planFirstDecline") {
      this.planFirst.decline(task, msg.planId);
      this.spool?.recordWorkflow({ turnId: msg.planId, event: "plan_first_declined", payload: {} });
      await this.postPlanFirst();
      return;
    }
    const action = msg.type === "planFirstApprove" ? this.planFirst.approve(task, msg.planId, msg.text) : this.planFirst.redo(task, msg.planId, msg.text);
    await this.postPlanFirst();
    if (!action.ok) return;
    // DEC-10 — the class switch is served by the Service and can flip in the instant after the learner approved (or asked
    // for a redo). Re-check right before the send: with it off the minted approval is dropped, one status line is shown
    // (postPlanFirst retires the held mode) and nothing is sent or run.
    if (!planFirstAvailable(this.cachedProfile)) { await this.postPlanFirst(); return; }
    if (msg.type === "planFirstApprove") {
      const approved = this.planFirst.approvedFor(task);
      // Only the learner's own approval and edit are evidence (AE-35); the plan text stays in the local task record.
      this.spool?.recordWorkflow({ turnId: msg.planId, event: "plan_first_approved", payload: { revision: approved?.revision ?? 1, edited: approved?.edited === true } });
    }
    await this.handleSend(action.sendText, [], undefined, undefined, undefined, undefined, undefined, undefined, undefined, false);
  }
  // REQ-QUEST-* (#4283) — intent → at most N key questions → "퀘스트 생성하기" → quest. The host owns the
  // state (questIntake.ts); the webview only draws it and posts the learner's click.
  private questIntakeSession?: QuestIntakeSession;
  private get questIntake(): QuestIntakeSession {
    return this.questIntakeSession ??= new QuestIntakeSession({
      newId: () => randomId(),
      restore: (() => { try { return this.context.workspaceState.get<Partial<QuestIntakeSnapshot>>("hps.questIntake.v1") ?? null; } catch { return null; } })(),
      onChange: snapshot => { try { void this.context.workspaceState.update("hps.questIntake.v1", snapshot); } catch { /* the flow simply starts fresh next time */ } },
    });
  }
  /**
   * Adult personal seats only: not a lesson (its curriculum leads), not a minor seat, not the instructor surface, not a
   * "기록 없이 묻기" task (it keeps nothing), and not a seat with the email automation flow (it has its own quest).
   */
  private questIntakeEligible(profile: ResolvedProfile | null | undefined): { eligible: boolean; maxQuestions: number } {
    const policy = questIntakePolicy(profile);
    const eligible = !!profile && policy.enabled && !!this.currentTaskStore?.() && !profile.lesson && !profile.lesson_binding?.enforced && !isMinorProfile(profile)
      && this._instructorMode.isInstructor !== true && !this.inTemporaryTask() && profile.automations?.enabled !== true;
    return { eligible, maxQuestions: policy.maxQuestions };
  }
  private async postQuestIntake(start?: { id: string; text: string }): Promise<void> {
    const view = this.questIntakeEligible(this.cachedProfile).eligible ? this.questIntake.viewFor(this.planTaskKey()) : { phase: null };
    await this.post({ type: "questIntakeState", view: start && view.phase === "quest" ? { ...view, start } : view });
  }
  private async showQuestCanvas(task: string | null): Promise<void> {
    const quest = this.questIntake.questFor(task);
    if (quest) await this.preview.showAutomation(renderQuestHtml(quest, LEARNER_QUEST_COPY));
  }
  /**
   * The one structured call of the flow: non-streaming, on the coach route, with no model id so the Service's seat
   * policy picks it (free seats run Haiku). It carries the same token, funding choice and lesson binding as a coach turn.
   */
  private async questGenerationCall(prompt: string): Promise<{ text: string | null; model: string | null }> {
    const folderRefusal = await this.folderAiRefusal();
    if (folderRefusal) { this.postPageNotice(folderRefusal, "folder"); return { text: null, model: null }; }
    const token = await this.context.secrets.get(TOKEN_KEY);
    if (!token) return { text: null, model: null };
    const profile = await this.ensureProfile().catch(() => null);
    const binding = lessonBindingHeader(profile?.lesson_binding?.enforced ? profile.lesson_binding.key : undefined);
    const funding = this.accessState?.selected;
    const baseHeaders = { ...buildProxyHeaders({ token }), ...(funding && /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,159}$/.test(funding) ? { "x-hps-funding-source": funding } : {}) };
    const result = await completeSkillRequest(fetch, { proxyUrl: this.proxyUrl(), baseHeaders, binding, prompt, headers: {}, sdkOnly: profileRequiresSdk(profile) });
    return { text: result.ok ? result.text ?? null : null, model: result.model ?? null };
  }
  private async handleQuestIntake(msg: Extract<WebviewMessage, { type: "questIntakeRequest" | "questIntakeCreate" | "questIntakeDismiss" | "questIntakeStep" | "questIntakeShow" }>): Promise<void> {
    const task = this.planTaskKey();
    if (msg.type === "questIntakeRequest" || !this.questIntakeEligible(this.cachedProfile).eligible) { await this.postQuestIntake(); return; }
    if (msg.type === "questIntakeShow") { await this.showQuestCanvas(task); return; }
    if (msg.type === "questIntakeDismiss") {
      if (typeof msg.offerId === "string" && this.questIntake.dismiss(task, msg.offerId)) this.spool?.recordWorkflow({ event: "quest_offer_dismissed", payload: {} });
      await this.postQuestIntake();
      return;
    }
    if (msg.type === "questIntakeStep") {
      if (typeof msg.stepId !== "string") return;
      const quest = this.questIntake.completeStep(task, msg.stepId);
      if (quest) {
        this.spool?.recordWorkflow({ event: "quest_step_checked", payload: { step: msg.stepId, done: quest.nodes.filter(node => node.status === "succeeded").length, total: quest.nodes.length } });
        await this.showQuestCanvas(task);
      }
      await this.postQuestIntake();
      return;
    }
    if (typeof msg.offerId !== "string") return;
    const prompt = this.questIntake.startGeneration(task, msg.offerId);
    if (!prompt) { await this.postQuestIntake(); return; }
    await this.postQuestIntake();
    const started = Date.now();
    let reply: { text: string | null; model: string | null } = { text: null, model: null };
    try { reply = await this.questGenerationCall(prompt); } catch { /* the offer comes back with its retry line */ }
    const made = this.questIntake.finishGeneration(task, msg.offerId, reply.text);
    // Cost-first: every paid call records its model and why it ran.
    this.spool?.recordWorkflow({ event: "quest_generated", payload: { ok: !!made, model: reply.model, reason: "quest_create_click", steps: made?.quest.nodes.length ?? 0, ms: Date.now() - started } });
    if (!made) { await this.postQuestIntake(); return; }
    await this.showQuestCanvas(task);
    // The conversation continues on the first step as the learner's own message, sent by the webview through its
    // ordinary send path so the bubble, queueing and history behave like any other send.
    await this.postQuestIntake(this.planTaskKey() === task ? { id: msg.offerId, text: `「${made.first}」 단계부터 시작할게요.` } : undefined);
  }
  private async postWhatsNew(requestId?: string): Promise<void> {
    if (!requestId) { await this.post({ type: 'whatsNewChanged' }); return; }
    const notes = learnerNotes(LEARNER_RELEASE_NOTES);
    let show = false;
    try { show = whatsNewOffer(this.context.globalState, notes, { instructor: this._instructorMode.isInstructor === true, open: this.whatsNewOpen }); } catch { show = false; }
    if (notes && this.whatsNewClosed === notes.id) show = false; // closed here even if the record could not be written
    await this.post({ type: 'whatsNew', requestId, notes, show });
  }

  private activeCohortId: string | null = null;
  /**
   * CGP-AGENT-R-004 (REQ-E1) — exact shell commands the participant allowed "이번 작업 동안".
   * Scoped to one task (cohort, activity, task, folder, folder consent, instructor) and in memory
   * only: any scope change forgets them, and a reload starts empty. Destructive and chained
   * commands are never remembered (taskCommandExact returns null), so `rm` can never be remembered.
   */
  private readonly taskCommandAllows = new TaskCommandAllows();
  /** The current task scope for `taskCommandAllows`, and the folder-consent refusal for shell (null = may run). */
  private taskCommandAllowState(): { key: string; refusal: string | null } {
    const folder = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? this.cachedProfile?.workspace_root ?? null;
    const { tag: consent, at: consentAt } = folderConsentState(this.context, this.cachedProfile, this.folderConsentOpts());
    const key = taskCommandAllowScopeKey({
      cohort: this.activeCohortId ?? null,
      activity: activityConnections(this.context)?.scope ?? this.nativeHistoryScope ?? null,
      task: this.currentTaskStore?.()?.getView().activeTaskId ?? null,
      folder,
      consent,
      consentAt,
      instructor: this._instructorMode?.isInstructor === true,
    });
    // "AI 안 씀" and a seat with no activity keep their own copy; read-only says 명령 실행, undecided says nothing was chosen.
    const refusal = shellAllowedByFolderConsent(consent) ? null
      : consent === "none" ? folderNoAiCopy()
      : consent === "ask" ? folderShellUndecidedNotice()
      : consent === "refuse" ? (folder ? this.folderWriteRefusalFor(folder) : null) ?? folderShellRefusalNotice()
      : folderShellRefusalNotice();
    return { key, refusal };
  }
  private lastAllowInstructor?: boolean;
  /** Ends every task allow now (task create / select, sign-in, instructor flip, the folder-consent command). */
  // Optional chaining: test harnesses build the host with Object.create, without field initializers.
  endTaskCommandAllows(): void { this.taskCommandAllows?.clear(); this.commandApprovalRequest?.cancel(); }
  /**
   * Origins the participant pressed "이 사이트는 항상 허용" on. The same discipline as
   * the shell allow (which is now per task) — session-scoped, never persisted. It is per origin, so a
   * different site is asked again.
   */
  private readonly approvedBrowserOrigins = new Set<string>();
  /** #457 — the CDP executor for the SDK path's inspection tools. Created on first use. */
  private mcpBrowser?: BrowserControl;
  /** CR-10 — Experiment Browser results the SDK path produced, matched to their tool_result (crHostWiring). */
  private readonly crSdkResults = new SdkCrResults();
  /**
   * CR-10 — the local measurement-core record (`hps-local-record/1`, the store the local
   * review uses) that holds a browser result's screenshot and trace bytes by digest.
   * Opened on first use; writes are serialized here and run under the record's file lock.
   */
  private crRecord: { store: FileRecordStorage; record: LocalRecord } | null = null;
  private crBlobWrites: Promise<unknown> = Promise.resolve();
  private crRecordHandle(): { store: FileRecordStorage; record: LocalRecord } {
    if (!this.crRecord) {
      const store = new FileRecordStorage(path.join(this.context.globalStorageUri.fsPath, LOCAL_RECORD_DIR));
      this.crRecord = { store, record: new LocalRecord(store) };
    }
    return this.crRecord;
  }
  /**
   * CR-10 — where one turn's result bytes go, recorded as `owner`'s (crBytesOwner of the
   * turn's token). Signed out (no owner): nothing is stored, so no bytes exist that nobody
   * can count or delete.
   */
  private crBlobSinkFor(owner: string | null): BlobSink | undefined {
    if (!owner) return undefined;
    return (blobs) => {
      const next = this.crBlobWrites.then(async () => {
        try {
          const { store, record } = this.crRecordHandle();
          // One lock for the result's screenshot and trace together.
          return await store.exclusive(async () => {
            const out: Array<string | null> = [];
            for (const blob of blobs) out.push(await record.putBlob(blob, { owner }).catch(() => null));
            return out;
          });
        } catch {
          // Busy (a local review in another window holds the lock) or failed: the event
          // then carries no digest for these bytes, never a dangling one.
          return blobs.map(() => null);
        }
      });
      this.crBlobWrites = next;
      void next.then((digests) => { if (digests.some((d) => d !== null)) void this.noteCrBytes(owner, true); });
      return next;
    };
  }
  /** Remember whether `owner` has bytes stored (CR_BYTES_OWNERS_STATE), then refresh the context key. */
  private async noteCrBytes(owner: string, has: boolean): Promise<void> {
    const list = this.context.globalState.get<unknown>(CR_BYTES_OWNERS_STATE);
    await this.context.globalState.update(CR_BYTES_OWNERS_STATE, crBytesOwnersAfter(list, owner, has));
    await this.refreshCrBytesContext();
  }
  /**
   * CR-10 — mirror "the signed-in person has browser-result bytes stored" to
   * CR_BYTES_CONTEXT_KEY, which shows the delete command whatever the CR switch says
   * (MC-27). Reads only the owners list in globalState, never the record: it runs at
   * start-up and on every sign-in for every seat, so it does no disk I/O.
   */
  async refreshCrBytesContext(): Promise<void> {
    const owner = crBytesOwner(await this.context.secrets.get(TOKEN_KEY));
    const list = this.context.globalState.get<unknown>(CR_BYTES_OWNERS_STATE);
    const flagged = !!owner && Array.isArray(list) && list.includes(owner);
    void vscode.commands.executeCommand("setContext", CR_BYTES_CONTEXT_KEY, flagged);
  }
  /**
   * CR-10 — how many browser-result bytes the signed-in person stored, counted on the record
   * (keys only, so an unrelated corrupt review record cannot hide them). Corrects the owners
   * list. null when the record cannot be read: the delete is still offered if the list says
   * bytes may be stored, so a read failure never makes stored screens undeletable.
   */
  private async crStoredCount(owner: string | null): Promise<number | null> {
    if (!owner) return 0;
    try {
      const n = await this.crRecordHandle().record.blobCount({ owner });
      await this.noteCrBytes(owner, n > 0);
      return n;
    } catch {
      const list = this.context.globalState.get<unknown>(CR_BYTES_OWNERS_STATE);
      return Array.isArray(list) && list.includes(owner) ? null : 0;
    }
  }
  /** CR-09 — the element the student picked for the NEXT turn, until sent or removed. */
  private readonly elementQueue = new ElementQueue();
  private _annotationBatch?: AnnotationBatch;
  private get annotationBatch(): AnnotationBatch { return this._annotationBatch ??= new AnnotationBatch(); }
  private annotationBoundScope?: string;
  private annotationPreviewTabs?: Map<vscode.BrowserTab, string>;
  private annotationLeavePending = false;
  private _annotationLeaveRequest?: AnnotationLeaveRequest;
  private get annotationLeaveRequest(): AnnotationLeaveRequest {
    return this._annotationLeaveRequest ??= new AnnotationLeaveRequest({
      scope: () => JSON.stringify([this.annotationScope(), this.annotationBatch.revision]),
      id: () => crypto.randomUUID(),
      present: prompt => this.post({ type: 'annotationLeavePrompt', prompt }),
    });
  }
  /** REQ-ART-03: no action or dismissed dialog is permission to discard unsent work. */
  async confirmAnnotationLeave(): Promise<boolean> {
    this.syncAnnotationScope();
    if (!this.annotationBatch.size) return true;
    if (this.annotationLeavePending) return false;
    this.annotationLeavePending = true;
    const scope = this.annotationScope(), revision = this.annotationBatch.revision;
    try {
      const discard = (this.editorChat?.visible || this.view?.visible)
        ? await this.annotationLeaveRequest.confirm(this.annotationBatch.size)
        : (await vscode.window.showWarningMessage(
          `보내지 않은 표시가 ${this.annotationBatch.size}개 있어요`, { modal: true },
          { title: '계속 고치기', isCloseAffordance: true }, { title: '버리기' },
        ))?.title === '버리기';
      if (!discard || scope !== this.annotationScope() || !this.annotationBatch.discard(revision)) return false;
      await this.mcpBrowser?.clearAnnotationMarkers?.().catch(() => {});
      this.annotationPreviewTabs?.clear();
      this.postAnnotations();
      return true;
    } finally { this.annotationLeavePending = false; }
  }
  private async annotationPreviewClosed(tab: vscode.BrowserTab): Promise<void> {
    const scope = this.annotationPreviewTabs?.get(tab);
    this.annotationPreviewTabs?.delete(tab);
    if (!scope || scope !== this.annotationScope() || !this.annotationBatch.size) return;
    // The browser API reports an already closed tab; keep the draft even when closure cannot be vetoed.
    await this.confirmAnnotationLeave();
    this.postAnnotations();
  }

  private syncAnnotationScope(): void {
    const scope = this.annotationScope();
    if (scope !== this.annotationBoundScope) {
      void this.mcpBrowser?.clearAnnotationMarkers?.().catch(() => {});
      this.annotationBoundScope = scope;
    }
    this.annotationBatch.bind(scope);
  }
  private annotationScope(): string {
    return `${activityConnections(this.context)?.scope ?? ''}:${this.currentTaskStore?.()?.getView().activeTaskId ?? ''}`;
  }
  /** CGP-ART-R-001 — the flag (machine scope, default off) plus the served CR and image grants and a
   * non-local runtime. Every one is read fresh; any missing piece means no annotations go. */
  private annotationFlag(): boolean {
    return vscode.workspace.getConfiguration("hypeproofChat").get<boolean>("annotationBatchEnabled", false) === true;
  }
  private annotationsAllowed(): boolean {
    return this.annotationFlag() && this.isCurriculumRuntimeEnabled() && this.isImagePasteEnabled() && this.annotationRuntimeAvailable();
  }
  /** The annotations each sent turn carried, by user message id, so an error retry resends them. */
  private annotationTurns?: Map<string, import('./annotationBatch').Annotation[]>;
  private rememberAnnotationTurn(userId: string, annotations: import('./annotationBatch').Annotation[]): void {
    if (!annotations.length) return;
    const turns = (this.annotationTurns ??= new Map());
    turns.set(userId, annotations);
    while (turns.size > 20) turns.delete(turns.keys().next().value!);
  }
  /** Re-checks a page identity for `annotations`: the same document generation, artifact version and refs. */
  private async annotationsStillValid(annotations: import('./annotationBatch').Annotation[]): Promise<boolean> {
    const identity = await this.mcpBrowser?.annotationIdentity().catch(() => null);
    if (!identity || !this.mcpBrowser?.annotationRefsValid(annotations.flatMap(a => a.contexts))) return false;
    return annotations.every(a => a.contexts.every(c => c.documentGeneration === identity.generation && c.artifact.id === identity.artifactId));
  }
  private async takeAnnotationBatch(retrySourceId: string | undefined, revision: number, scope: string, pinnedCount = 0): Promise<import('./annotationBatch').Annotation[]> {
    this.syncAnnotationScope();
    // An error retry is the same request: it carries the annotations the failed turn carried, when the
    // page is still the one they were marked on, and says so plainly when it is not. It never takes
    // the new draft (that rides the next fresh message).
    if (retrySourceId !== undefined) {
      const prior = this.annotationTurns?.get(retrySourceId);
      if (!prior?.length) return [];
      if (this.annotationsAllowed() && scope === this.annotationScope() && await this.annotationsStillValid(prior) && scope === this.annotationScope()) return prior;
      this.postPageNotice(ANNOTATION_RETRY_DROPPED);
      return [];
    }
    // The activity or task changed during this send: a draft pinned at its start went with the old
    // task (the sync above parked it), so the send is refused and says so, never sent without it.
    if (scope !== this.annotationScope()) { if (pinnedCount > 0) throw new AnnotationRefusal(ANNOTATION_REFUSAL.activity); return []; }
    if (!this.annotationBatch.size) return [];
    const identity = await this.mcpBrowser?.annotationIdentity().catch(() => null);
    if (scope !== this.annotationScope()) throw new AnnotationRefusal(ANNOTATION_REFUSAL.activity);
    const refsValid = this.mcpBrowser?.annotationRefsValid(this.annotationBatch.contexts());
    const valid = this.annotationBatch.validate(refsValid ? identity?.generation ?? '' : '', identity?.artifactId ?? '');
    this.postAnnotations();
    if (!this.annotationsAllowed()) throw new AnnotationRefusal(ANNOTATION_REFUSAL.gate);
    if (!valid) throw new AnnotationRefusal(ANNOTATION_REFUSAL.stale);
    return this.annotationBatch.take(revision);
  }
  /** After the batch is taken for a turn: the tray shows the empty draft and the page markers go. */
  private finishAnnotationSend(annotations: import('./annotationBatch').Annotation[]): void {
    if (!annotations.length) return;
    this.postAnnotations();
    for (const a of annotations) void this.mcpBrowser?.annotationMarker(a.number, null).catch(() => {});
  }
  private annotationRuntimeAvailable(): boolean {
    // Fail closed: a host that cannot say which app it is cannot prove it is not the local runtime.
    const appName = (vscode as { env?: { appName?: unknown } }).env?.appName;
    if (typeof appName !== 'string') return false;
    const cfg = vscode.workspace.getConfiguration('hypeproofChat');
    return !localRuntimeConfig(appName, cfg.get<string>('proxyUrl', 'https://api.hypeproof-ai.xyz/v1'));
  }
  /** Last state sent to the webview, so a seat that never had the feature gets no message at all. */
  private annotationsShown = false;
  private postAnnotations(): void {
    this.syncAnnotationScope();
    const enabled = this.annotationsAllowed();
    const annotations = this.annotationBatch.preview();
    if (!enabled && !annotations.length && !this.annotationsShown) return;
    this.annotationsShown = enabled || annotations.length > 0;
    void this.post({ type: 'annotations', enabled, annotations });
  }

  // ── AI Verify (cr-verify, #1392) ──────────────────────────────────────────
  /** "Test my product": the session over the record, the preview and the CR executor. */
  private readonly verifySession = new VerifySession({
    switchOn: () => this.isCurriculumRuntimeEnabled(),
    audience: () => this.getSeatAudience(),
    recorder: () => this.verifyRecorder(),
    startUrl: () => this.liveServer.currentUrl() ?? null,
    allowedOrigins: () => this.crBrowserOptions().allowedOrigins(),
    executor: () => {
      this.mcpBrowser ??= new BrowserControl(this.crBrowserOptions());
      return this.mcpBrowser.crExecutor();
    },
    currentVersion: async () => {
      const root = this.liveServer.currentRoot();
      const base = this.liveServer.currentUrl();
      if (!root || !base) return null;
      return (await artifactVersionFor(root, new URL(base).pathname || "/")).id;
    },
    storeScreenshot: async (base64, mimeType) => {
      const sink = this.crBlobSinkFor(crBytesOwner(await this.context.secrets.get(TOKEN_KEY)));
      if (!sink) return null;
      const [digest] = await sink([{ media_type: mimeType === "image/png" ? "image/png" : "image/jpeg", base64 }]);
      return digest ?? null;
    },
    // CR-68, chat-panel half: the panel shows the run while it acts on the page.
    onRun: (running) => {
      // CGP-ART-R-017 — while a run acts on the page, 따라 보기 neither scrolls nor reads input.
      this.liveServer.setAutomation?.("verify", running);
      void this.postVerifyState();
    },
    release: () => { this.verifyRunRecorder = null; },
  });

  /**
   * The recorder of the turn now streaming, captured by `handleSend` and cleared when the
   * turn ends. Other webview handlers may replace `this.nativeObservation` mid-turn
   * (`prepareObservation`), and the turn later persists its own recorder over the same key,
   * so verdicts written anywhere else during the turn would be overwritten.
   */
  private verifyTurnRecorder: NativeObservationRecorder | null = null;
  /**
   * The recorder a re-test writes to, held from its first recorder call until it ends
   * (`release`). Meanwhile `prepareObservation` hands this one out instead of building
   * another, so a drawer write during a re-test lands on the same record.
   */
  private verifyRunRecorder: NativeObservationRecorder | null = null;

  /**
   * The record a verify action writes to. Inside a turn this is the turn's own recorder
   * (`verifyTurnRecorder`), so the turn's later writes never overwrite the verdicts;
   * outside a turn it is prepared from the saved batch. Learning events need `/2`.
   */
  private async verifyRecorder(): Promise<VerifyRecorderPort | null> {
    // During a re-test every verify action (the panel's view included) uses the re-test's
    // recorder; outside one, nothing is held.
    const retest = this.verifySession.retestActive;
    if (!retest) this.verifyRunRecorder = null;
    const recorder = (retest ? this.verifyRunRecorder : null) ?? this.verifyTurnRecorder ?? (this.nativeObservation?.batch.format === 'hps-observation/2' ? this.nativeObservation : await this.currentLearningRecorder());
    if (!recorder) return null;
    if (retest) this.verifyRunRecorder = recorder;
    const profile = await this.ensureProfile();
    const task = this.learningTaskId(profile?.lesson?.sha256, activityConnections(this.context)?.current?.id);
    const context = verifyContext({
      week: profile?.lesson?.content?.learning?.week,
      stepId: profile?.lesson?.content?.steps?.[0]?.id,
      task,
      moduleVersion: profile?.lesson?.version,
    });
    return {
      events: () => recorder.batch.events,
      record: (kind, text, extra) => recordChecked(recorder.batch, (b) => validateObservation(withoutCutMarks(b as ObservationBatch)), () => recorder.record(task, kind, text, extra)),
      recordLearning: (draft) => recordChecked(recorder.batch, (b) => validateObservation(withoutCutMarks(b as ObservationBatch)), () => recorder.recordLearningEvent({ ...draft, context })),
      persist: () => this.persistObservation(recorder),
    };
  }

  /** Post the panel state; `sendText` is the student's sentence the panel sends next. */
  private async postVerifyState(extra: { sendText?: string; requestId?: string; error?: string } = {}): Promise<void> {
    if (!this.isCurriculumRuntimeEnabled()) {
      await this.post({ type: "verifyState", view: null });
      return;
    }
    await this.post({ type: "verifyState", view: await this.verifySession.view(), ...extra });
    this.postPageCards();
  }

  /** CR-12 — the "Test my product" command: re-checks the served switch, then opens the panel. */
  async testMyProduct(): Promise<void> {
    if (!this.isCurriculumRuntimeEnabled()) {
      this.postPageNotice(refusalText("switch_off", this.getSeatAudience()), "lesson");
      return;
    }
    await vscode.commands.executeCommand("hypeproof-chat.panel.focus");
    await this.postVerifyState();
  }

  /** One verify action from the panel, each behind the served switch (a message can be posted without the panel). */
  private async handleVerifyMessage(msg: { type: "verifyOpen" } | { type: "verifyStart"; requestId: string; criteria: unknown } | { type: "verifyRetest" } | { type: "verifyFix"; requestId: string; criterionId: string; text: string } | { type: "verifyPark" } | { type: "verifyResume"; requestId: string }): Promise<void> {
    if (!this.isCurriculumRuntimeEnabled()) {
      await this.postDenialNotice("lesson");
      await this.post({ type: "verifyState", view: null, error: refusalText("switch_off", this.getSeatAudience()) });
      return;
    }
    if (msg.type === "verifyOpen") return this.postVerifyState();
    // CGP-SHELL-R-011 N1 — never refused as busy: an unsendable handed-back turn must leave the live slots.
    if (msg.type === "verifyPark") { this.verifySession.park(); return; }
    // A run or re-test while the coach is answering would share the tab and the record with that turn.
    if (this.pendingSends > 0 || this.activeStreams.size > 0) return this.postVerifyState({ error: refusalText("turn_running") });
    if (msg.type === "verifyStart") {
      const r = await this.verifySession.start(msg.criteria);
      return this.postVerifyState(r.ok ? { sendText: r.sendText, requestId: String(msg.requestId ?? "") } : { error: refusalText(r.code) });
    }
    if (msg.type === "verifyResume") {
      const r = this.verifySession.resume();
      return this.postVerifyState(r.ok ? { sendText: r.sendText, requestId: String(msg.requestId ?? "") } : { error: refusalText(r.code) });
    }
    if (msg.type === "verifyFix") {
      const r = await this.verifySession.fix(msg.criterionId, msg.text);
      return this.postVerifyState(r.ok ? { sendText: r.sendText, requestId: String(msg.requestId ?? "") } : { error: refusalText(r.code) });
    }
    const pending = this.verifySession.retest();
    await this.postVerifyState();
    const r = await pending;
    await this.postVerifyState(r.ok ? {} : { error: refusalText(r.code) });
  }

  // ── Publish for User Test (cr-publish, #1393) ─────────────────────────────
  /** The signed-in person's Project id and test origin, keyed by crBytesOwner (a digest, never the identity). */
  private readonly crProjectMemory = new CrProjectMemory(
    {
      get: () => this.context.workspaceState.get<unknown>(CR_PROJECTS_STATE),
      update: (value) => this.context.workspaceState.update(CR_PROJECTS_STATE, value),
    },
    async () => (await this.context.secrets.get(TOKEN_KEY)) ?? null,
  );
  /** "사용자 테스트용으로 공개": the session over the preview's files, the record and the Service. */
  private readonly publishSession = new PublishSession({
    previewVisitor: showVisitorPreview,
    confirmOutbound,
    // Per learner (owner digest, never the identity) per notice version, kept across workspaces.
    publishNotice: new PublishNoticeLedger(
      {
        get: () => this.context.globalState.get<unknown>(PUBLISH_NOTICE_STATE),
        update: (value) => this.context.globalState.update(PUBLISH_NOTICE_STATE, value),
      },
      (token) => crBytesOwner(token),
    ),
    scopeKey: () => String(this.profileGeneration),
    privateDirectories: () => this.cachedProfile?.learning_wiki?.plan?.dir ? [this.cachedProfile.learning_wiki.plan.dir] : [],
    switchOn: () => this.isCurriculumRuntimeEnabled(),
    audience: () => this.getSeatAudience(),
    token: () => this.crProjectMemory.refresh(),
    base: () => curriculumBase(vscode.workspace.getConfiguration("hypeproofChat").get<string>("proxyUrl", "https://api.hypeproof-ai.xyz/v1")),
    root: () => this.liveServer.currentRoot() ?? null,
    entry: () => {
      const base = this.liveServer.currentUrl();
      return base ? new URL(base).pathname || "/" : null;
    },
    events: async () => (await this.verifyRecorder())?.events() ?? [],
    projectId: () => this.crProjectMemory.projectId(),
    setProjectId: (id) => this.crProjectMemory.set(id ? { id } : { id: undefined, origin: null }),
    rememberedOrigin: () => this.crProjectMemory.origin(),
    rememberOrigin: (origin) => this.crProjectMemory.set({ origin }),
    week: () => {
      const w = this.cachedProfile?.lesson?.content?.learning?.week;
      return typeof w === "number" ? w : null;
    },
    defaultTitle: () => vscode.workspace.workspaceFolders?.[0]?.name ?? "내 제품",
    qr: qrDataUrl,
    // CGP-ART-R-013: background counts arrived; redraw only while the panel is open (the read gate decides).
    statsChanged: () => { if (!masDistribution() && this.isCurriculumRuntimeEnabled() && this.publishReadGate.canRefresh) void this.postPublishState(); },
  });

  private readonly publishReadGate = new PublishReadGate();

  /** Post the publish panel state (null hides it with the switch off). */
  private async postPublishState(extra: { error?: string; errorLines?: string[]; shareUrl?: string } = {}): Promise<void> {
    if (masDistribution() || !this.isCurriculumRuntimeEnabled()) {
      await this.post({ type: "publishState", view: null, ...extra });
      return;
    }
    await this.publishReadGate.read(() => this.readPublishView(), async view => { await this.post({ type: "publishState", view, ...extra }); });
  }

  /** The last read that answered, kept per scope: a failed read shows it marked stale, never as current. */
  private lastGoodPublish: { scope: string; at: number; view: import("./publishView").PublishView } | null = null;

  /** One sharing read. A read that failed keeps the last good rows (same scope) with `read_failed` and the time they were read. */
  private async readPublishView(): Promise<import("./publishView").PublishView> {
    const scope = this.publishSession.readScope();
    const view = await this.publishSession.view();
    if (view.available) { this.lastGoodPublish = { scope, at: Date.now(), view }; return view; }
    const last = this.lastGoodPublish;
    if (!view.read_failed || !last || last.scope !== scope) { if (!view.read_failed) this.lastGoodPublish = null; return view; }
    return { ...last.view, read_failed: true, stale_at: last.at, reason: view.reason, notice: view.notice, publish_notice: view.publish_notice ?? null };
  }

  /** CR-17 — the "Publish for user test" command: re-checks the served switch, then opens the panel. */
  async publishTestVersion(): Promise<void> {
    if (!this.isCurriculumRuntimeEnabled()) {
      this.postPageNotice(lessonFeatureOff("사용자 테스트 공개", this.getSeatAudience()), "lesson");
      return;
    }
    const refusal = masRefusal("publish");
    if (refusal) { this.postPageNotice(refusal, "lesson"); return; }
    await vscode.commands.executeCommand("hypeproof-chat.panel.focus");
    this.publishReadGate.open();
    await this.postPublishState();
  }

  /** One publish action from the panel, each behind the served switch (a message can be posted without the panel). */
  private async handlePublishMessage(msg: { type: "publishRefresh" } | { type: "publishClose" } | { type: "publishOpen"; manifest?: string[] } | { type: "publishSubmit"; form: import("./publishView").PublishForm } | { type: "publishLink"; experimentId: string; channel?: string; expiresInDays?: number; noticeVersion?: string } | { type: "publishRevoke"; linkId: string } | { type: "publishCopy"; versionId: string }): Promise<void> {
    if (!this.isCurriculumRuntimeEnabled()) {
      await this.postDenialNotice("lesson");
      await this.post({ type: "publishState", view: null, error: lessonFeatureOff("사용자 테스트 공개", this.getSeatAudience()) });
      this.publishReadGate.close();
      return;
    }
    const refusal = masRefusal("publish");
    if (refusal) {
      await this.post({ type: "publishState", view: null, error: refusal });
      this.publishReadGate.close();
      return;
    }
    if (msg.type === "publishClose") { this.publishReadGate.close(); return; }
    if (msg.type === "publishRefresh") {
      if (this.publishReadGate.canRefresh) await this.postPublishState();
      return;
    }
    if (msg.type === "publishOpen") this.publishReadGate.open();
    this.publishReadGate.beginAction();
    try {
      if (msg.type === "publishOpen") {
        if (msg.manifest !== undefined) this.publishSession.setManifest(msg.manifest);
        return this.postPublishState();
      }
      if (msg.type === "publishCopy") {
        const error = await this.publishSession.copyLink(String(msg.versionId ?? ""), url => vscode.env.clipboard.writeText(url));
        return this.postPublishState(error ? { error } : {});
      }
      if (msg.type === "publishSubmit") {
        const r = await this.publishSession.submit(msg.form ?? ({} as import("./publishView").PublishForm));
        return this.postPublishState(r.ok ? { shareUrl: r.share_url } : { error: r.message, ...(r.lines ? { errorLines: r.lines } : {}) });
      }
      if (msg.type === "publishLink") {
        const r = await this.publishSession.link(String(msg.experimentId ?? ""), { channel: msg.channel, expires_in_days: msg.expiresInDays, ...(typeof msg.noticeVersion === "string" ? { notice_version: msg.noticeVersion } : {}) });
        return this.postPublishState(r.ok ? { shareUrl: r.share_url } : { error: r.message });
      }
      const r = await this.publishSession.revoke(String(msg.linkId ?? ""));
      return this.postPublishState(r.ok ? {} : { error: r.message });
    } finally { this.publishReadGate.endAction(); }
  }

  // ── Experiment evidence (cr-evidence, #1394) ──────────────────────────────
  /** The evidence panel over the same Project the publish panel remembers; reads and writes go to the Service. */
  private readonly evidenceSession = new EvidenceSession({
    switchOn: () => this.isCurriculumRuntimeEnabled(),
    audience: () => this.getSeatAudience(),
    token: () => this.crProjectMemory.refresh(),
    base: () => curriculumBase(vscode.workspace.getConfiguration("hypeproofChat").get<string>("proxyUrl", "https://api.hypeproof-ai.xyz/v1")),
    projectId: () => this.crProjectMemory.projectId(),
  });

  /** Post the evidence panel state (null hides it with the switch off). */
  private async postEvidenceState(extra: { error?: string; done?: string } = {}, select?: string): Promise<void> {
    if (!this.isCurriculumRuntimeEnabled()) {
      await this.post({ type: "evidenceState", view: null, ...extra });
      return;
    }
    await this.post({ type: "evidenceState", view: await this.evidenceSession.view(select), ...extra });
  }

  /** CR-24–CR-27 — the "실험 증거 보기" command: re-checks the served switch, then opens the panel. */
  async experimentEvidence(): Promise<void> {
    if (!this.isCurriculumRuntimeEnabled()) {
      this.postPageNotice(lessonFeatureOff("실험 증거", this.getSeatAudience()), "lesson");
      return;
    }
    await vscode.commands.executeCommand("hypeproof-chat.panel.focus");
    await this.postEvidenceState();
  }

  /** One evidence action from the panel, each behind the served switch (a message can be posted without the panel). */
  private async handleEvidenceMessage(
    msg:
      | { type: "evidenceOpen"; experimentId?: string }
      | { type: "evidenceNote"; experimentId: string; note: import("./evidenceView").NoteForm }
      | { type: "evidenceDraft"; experimentId: string }
      | { type: "evidenceReview"; experimentId: string; draftId: string; revision: number; actions: Array<{ item: string; action: "accept" | "edit" | "reject"; text?: string }> }
      | { type: "evidenceDelete"; experimentId: string; sessionId?: string },
  ): Promise<void> {
    if (!this.isCurriculumRuntimeEnabled()) {
      await this.postDenialNotice("lesson");
      await this.post({ type: "evidenceState", view: null, error: lessonFeatureOff("실험 증거", this.getSeatAudience()) });
      return;
    }
    if (msg.type === "evidenceOpen") return this.postEvidenceState({}, msg.experimentId);
    const exp = String(msg.experimentId ?? "");
    if (msg.type === "evidenceNote") {
      const r = await this.evidenceSession.addNote(exp, msg.note ?? ({} as import("./evidenceView").NoteForm));
      return this.postEvidenceState(r.ok ? { done: "기록을 남겼어요." } : { error: r.message });
    }
    if (msg.type === "evidenceDraft") {
      const r = await this.evidenceSession.makeDraft(exp);
      return this.postEvidenceState(r.ok ? { done: "기록에서 초안을 만들었어요. 읽어 보고 받아들이거나 고쳐 주세요." } : { error: r.message });
    }
    if (msg.type === "evidenceReview") {
      const r = await this.evidenceSession.review(exp, String(msg.draftId ?? ""), Number(msg.revision), Array.isArray(msg.actions) ? msg.actions : []);
      return this.postEvidenceState(r.ok ? {} : { error: r.message });
    }
    // CR-69 — deleting participant records is the person's explicit act, behind a modal.
    const what = msg.sessionId ? "이 참가 세션의 기록" : "이 실험의 참가 기록 · 메모 · 초안 전부";
    const pick = await vscode.window.showWarningMessage(`${what}을 지울까요? 지운 기록은 되돌릴 수 없고, 그 기록을 근거로 쓴 초안도 함께 지워져요.`, { modal: true }, "지우기");
    if (pick !== "지우기") return this.postEvidenceState();
    const r = await this.evidenceSession.delete(exp, msg.sessionId ? String(msg.sessionId) : undefined);
    return this.postEvidenceState(r.ok ? { done: "지웠어요. 지운 기록의 영수증이 남았어요." } : { error: r.message });
  }

  // ── Venture Memory (cr-memory, #1395) ──────────────────────────────────────
  /** The memory panel over the same Project the publish panel remembers; it reads the Service only, never chat history (CR-36). */
  private readonly memorySession = new MemorySession({
    switchOn: () => this.isCurriculumRuntimeEnabled(),
    audience: () => this.getSeatAudience(),
    token: () => this.crProjectMemory.refresh(),
    base: () => curriculumBase(vscode.workspace.getConfiguration("hypeproofChat").get<string>("proxyUrl", "https://api.hypeproof-ai.xyz/v1")),
    projectId: () => this.crProjectMemory.projectId(),
  });

  /** Post the memory panel state (null hides it with the switch off). */
  private async postMemoryState(extra: { error?: string; done?: string } = {}): Promise<void> {
    if (!this.isCurriculumRuntimeEnabled()) {
      await this.post({ type: "memoryState", view: null, ...extra });
      return;
    }
    await this.post({ type: "memoryState", view: await this.memorySession.view(), ...extra });
  }

  /** CR-35/CR-36 — the "프로젝트 기억 보기" command: re-checks the served switch, then opens the panel. */
  async ventureMemory(): Promise<void> {
    if (!this.isCurriculumRuntimeEnabled()) {
      this.postPageNotice(lessonFeatureOff("프로젝트 기억", this.getSeatAudience()), "lesson");
      return;
    }
    await vscode.commands.executeCommand("hypeproof-chat.panel.focus");
    await this.postMemoryState();
  }

  // ── Learning wiki and deck generator (generic skills; a cohort specializes them via learning_wiki.plan) ──

  /** Is the learning wiki on for the served profile? Re-read at every use. */
  isLearningWikiEnabled(): boolean {
    return this.cachedProfile?.learning_wiki?.enabled === true;
  }

  private learningWikiPlan(): LearningWikiPlan | undefined {
    return this.cachedProfile?.learning_wiki?.plan;
  }

  /** The command "팀 브레인에 정리하기": always asks which session (the palette is where any session can be picked). */
  async wikiIngest(): Promise<void> {
    const run = await this.runWikiIngest({ ask: true });
    if (run) await this.showBrainRun(run);
  }

  /** The command "팀 브레인으로 덱 만들기": the student picks the slides (the latest session's focus is preselected). */
  async deckDraft(): Promise<void> {
    const run = await this.runDeckDraft({ ask: true });
    if (run) await this.showBrainRun(run);
  }

  /**
   * REQ-STUDIO-DECK-PDF (CGP-ART-R-023) — the command "덱 PDF로 저장": the served deck.html in a background browser
   * tab, one page per drafted slide (deckPdf.ts), written next to it as deck.pdf. Progress and the result are
   * in-chat notices; the first one is posted before anything is awaited. One export at a time; nothing is written
   * unless every slide was captured and deck.html is byte-identical before and after.
   */
  private deckPdfBusy = false;
  /** CGP-ART-R-023 — the last saved deck PDF (memory only): the served root it was written in and its path there. */
  private deckPdfSaved: { taskKey: string; root: string; rel: string } | null = null;
  /** Test seam: the OS reveal. */
  deckPdfRevealInOS: (abs: string) => Promise<unknown> = async (abs) => vscode.commands.executeCommand("revealFileInOS", vscode.Uri.file(abs));
  /**
   * 폴더에서 보기 on the saved notice. The file is walked again under the served root with the page card's checks (every
   * segment lstat-checked, no link, a regular file, inside the root, the same inode twice) right before the OS call; any
   * other task, a missing record or a failed walk is a refusal line and no OS call.
   */
  async deckPdfReveal(): Promise<void> {
    const saved = this.deckPdfSaved;
    if (!saved || saved.taskKey !== this.turnRestoreTaskKey()) { this.postPageNotice(DECK_PDF_COPY.revealGone); return; }
    // saved.root was stored canonical: a root swapped for a link since then is refused (exactRoot), never followed.
    const checked = recheckFileInFolder(saved.root, saved.rel, { exactRoot: true });
    if (!checked.ok) { this.postPageNotice(DECK_PDF_COPY.revealGone); return; }
    try { await this.deckPdfRevealInOS(checked.abs); } catch { /* the press passed the gate; a failed OS call adds no claim */ }
  }
  /** Test seam: the CDP channel to a tab. Production attaches a CdpSession. */
  deckPdfAttach: (tab: vscode.BrowserTab) => Promise<{ send: CdpSend; close(): Promise<void> }> = async (tab) => {
    const session = await CdpSession.attach(tab);
    return { send: (method, params) => session.send(method, params ?? {}, 20_000), close: () => session.close() };
  };
  async deckPdf(): Promise<void> {
    if (this.deckPdfBusy) { this.postPageNotice(DECK_PDF_COPY.busy); return; }
    if (!this.isLearningWikiEnabled()) { await this.postDenialNotice("lesson"); return; }
    const plan = this.learningWikiPlan();
    const folder = vscode.workspace.workspaceFolders?.[0];
    if (!folder || !plan?.deck) { this.postPageNotice("이 수업에는 덱 템플릿이 없어요."); return; }
    const workRoot = folder.uri.fsPath;
    const dir = wikiDir(workRoot, plan);
    const state = loadState(dir);
    const drafted = state ? plan.deck.slides.filter((t) => state.deck[String(t.no)]).length : 0;
    // The preview server that will serve the deck: the running one when it already serves a folder holding the
    // deck (never replaced), otherwise one started on the work folder.
    const active = this.liveServer.currentRoot();
    let root: string;
    try {
      const deckReal = canonicalFolder(path.join(dir, "deck.html"));
      if (active && isInsideFolder(deckReal, canonicalFolder(active))) root = active;
      else if (active) { this.postPageNotice(DECK_PDF_COPY.otherPreview); return; }
      else root = workRoot;
    } catch { this.postPageNotice(DECK_PDF_COPY.noDeck); return; }
    const rel = path.relative(canonicalFolder(root), canonicalFolder(path.join(dir, "deck.html"))).split(path.sep).join("/");
    const deck = resolvePageInFolder(root, rel);
    if (!deck.ok) { this.postPageNotice(DECK_PDF_COPY.noDeck); return; }
    if (!drafted) { this.postPageNotice(DECK_PDF_COPY.empty); return; }
    const target = path.join(path.dirname(deck.abs), "deck.pdf");
    const blocked = this.folderWriteRefusalFor(target);
    if (blocked) { this.postPageNotice(blocked); return; }
    this.deckPdfBusy = true;
    this.postPageNotice(DECK_PDF_COPY.started(drafted));
    let tab: vscode.BrowserTab | undefined;
    let channel: { send: CdpSend; close(): Promise<void> } | undefined;
    try {
      const before = createHash("sha256").update(fs.readFileSync(deck.abs)).digest("hex");
      const base = await this.liveServer.ensure(root);
      const url = new URL(rel.split("/").map(encodeURIComponent).join("/"), base).href;
      try {
        tab = await openStudioTab(url, { viewColumn: this.editorChat ? vscode.ViewColumn.Two : vscode.ViewColumn.One, preserveFocus: true, background: true });
        channel = await this.deckPdfAttach(tab);
      } catch { this.postPageNotice(DECK_PDF_COPY.openFailed); return; }
      const result = await exportDeckPdf(channel.send, {
        expectedUrl: url, token: randomId(),
        onProgress: (done, total) => this.postPageNotice(DECK_PDF_COPY.progress(done, total)),
      });
      if (!result.ok) {
        this.postPageNotice(result.reason === "slide" ? DECK_PDF_COPY.slideFailed(result.file) : result.reason === "changed" ? DECK_PDF_COPY.changed : result.reason === "empty" ? DECK_PDF_COPY.empty : DECK_PDF_COPY.notLoaded);
        return;
      }
      const again = resolvePageInFolder(root, rel);
      const after = again.ok ? createHash("sha256").update(fs.readFileSync(again.abs)).digest("hex") : null;
      if (after !== before) { this.postPageNotice(DECK_PDF_COPY.changed); return; }
      if (this.folderWriteRefusalFor(target)) { this.postPageNotice(this.folderWriteRefusalFor(target)!); return; }
      // Write beside, then rename over: a link left at deck.pdf is replaced, never followed.
      const tmp = path.join(path.dirname(target), `.deck.pdf.${randomId()}.tmp`);
      try {
        fs.writeFileSync(tmp, result.pdf, { flag: "wx" });
        fs.renameSync(tmp, target);
      } catch {
        try { fs.rmSync(tmp, { force: true }); } catch { /* nothing to clean */ }
        this.postPageNotice(DECK_PDF_COPY.writeFailed);
        return;
      }
      noteHostWrite([{ absPath: target, data: result.pdf }], "studio");
      // CGP-ART-R-023 (REQ-ART-23 (2)) — 폴더에서 보기 on the result: the file as written, inside the served root.
      const shown = path.relative(workRoot, target).split(path.sep).join("/");
      // The reveal walks with exactRoot, so the root is recorded in canonicalFolder's form, and the file's path is taken
      // relative to that same form (the deck was resolved under it). A root that cannot be resolved now still keeps the
      // saved file and its notice, without the action; the log says so, without paths.
      let saved: { taskKey: string; root: string; rel: string } | null = null;
      try { const rec = recordedRoot(root); saved = { taskKey: this.turnRestoreTaskKey(), root: rec, rel: path.relative(rec, target).split(path.sep).join("/") }; }
      catch { this.logChannel?.appendLine("[deck-pdf] served root could not be resolved; 폴더에서 보기 not offered"); }
      this.deckPdfSaved = saved;
      this.postPageNotice(DECK_PDF_COPY.saved(shown, result.pages), undefined, saved ? { kind: "deckPdfReveal", label: DECK_PDF_COPY.reveal, name: shown } : undefined);
    } catch {
      this.postPageNotice(DECK_PDF_COPY.notLoaded);
    } finally {
      try { await channel?.close(); } catch { /* the tab may be gone already */ }
      try { await tab?.close(); } catch { /* as above */ }
      this.deckPdfBusy = false;
    }
  }

  /**
   * #3221 part 2 — "PDF로 저장" for an HTML page in the work folder, printed by Studio's own browser (pagePdf.ts)
   * instead of running another app's program. Served by the preview server in a background tab, written next to
   * the page as <name>.pdf. Progress and the result are in-chat notices, like the deck export.
   */
  private pagePdfBusy = false;
  async savePagePdf(target?: vscode.Uri): Promise<{ ok: boolean; text: string }> {
    const done = (text: string, ok = false) => { this.postPageNotice(text); return { ok, text }; };
    if (this.pagePdfBusy || this.deckPdfBusy) return done(PAGE_PDF_COPY.busy);
    const file = target?.fsPath ?? vscode.window.activeTextEditor?.document.uri.fsPath;
    const workRoot = this.resolveCoachCwd() ?? vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    if (!file || !pdfNameFor(path.basename(file))) return done(PAGE_PDF_COPY.notHtml);
    if (!workRoot) return done(PAGE_PDF_COPY.outside);
    // The preview server that will serve it: the running one when it already serves a folder holding the page
    // (never replaced), otherwise one started on the work folder.
    const active = this.liveServer.currentRoot();
    let root: string;
    try {
      const real = canonicalFolder(file);
      if (!isInsideFolder(real, canonicalFolder(workRoot))) return done(PAGE_PDF_COPY.outside);
      root = active && isInsideFolder(real, canonicalFolder(active)) ? active : workRoot;
      if (active && root !== active) return done(DECK_PDF_COPY.otherPreview);
    } catch { return done(PAGE_PDF_COPY.notLoaded); }
    const rel = path.relative(canonicalFolder(root), canonicalFolder(file)).split(path.sep).join("/");
    const page = resolvePageInFolder(root, rel);
    if (!page.ok) return done(PAGE_PDF_COPY.notLoaded);
    const out = path.join(path.dirname(page.abs), pdfNameFor(path.basename(page.abs))!);
    const blocked = this.folderWriteRefusalFor(out);
    if (blocked) return done(blocked);
    this.pagePdfBusy = true;
    this.postPageNotice(PAGE_PDF_COPY.started(path.basename(page.abs))); // progress, not the result
    let tab: vscode.BrowserTab | undefined;
    let channel: { send: CdpSend; close(): Promise<void> } | undefined;
    try {
      const base = await this.liveServer.ensure(root);
      const url = new URL(rel.split("/").map(encodeURIComponent).join("/"), base).href;
      try {
        tab = await openStudioTab(url, { viewColumn: this.editorChat ? vscode.ViewColumn.Two : vscode.ViewColumn.One, preserveFocus: true, background: true });
        channel = await this.deckPdfAttach(tab);
      } catch { return done(PAGE_PDF_COPY.openFailed); }
      const result = await exportPagePdf(channel.send, { expectedUrl: url });
      if (!result.ok) return done(PAGE_PDF_COPY.notLoaded);
      const again = this.folderWriteRefusalFor(out);
      if (again) return done(again);
      // Write beside, then rename over: a link left at the target is replaced, never followed.
      const tmp = path.join(path.dirname(out), `.${path.basename(out)}.${randomId()}.tmp`);
      try {
        fs.writeFileSync(tmp, result.pdf, { flag: "wx" });
        fs.renameSync(tmp, out);
      } catch {
        try { fs.rmSync(tmp, { force: true }); } catch { /* nothing to clean */ }
        return done(PAGE_PDF_COPY.writeFailed);
      }
      noteHostWrite([{ absPath: out, data: result.pdf }], "studio");
      const shown = path.relative(workRoot, out).split(path.sep).join("/");
      return done(result.method === "print" ? PAGE_PDF_COPY.saved(shown) : PAGE_PDF_COPY.savedAsImages(shown, result.pages), true);
    } catch {
      return done(PAGE_PDF_COPY.notLoaded);
    } finally {
      try { await channel?.close(); } catch { /* the tab may be gone already */ }
      try { await tab?.close(); } catch { /* as above */ }
      this.pagePdfBusy = false;
    }
  }

  /** A command's result: in-chat, not a toast (a notification pauses the integrated browser over the weekly pack). */
  private async showBrainRun(run: BrainRun): Promise<void> {
    this.postPageNotice(run.lines.join(" "));
    if (run.open) await this.openBrainFile(run.open);
  }

  private async openBrainFile(file: string): Promise<void> {
    await vscode.commands.executeCommand(file.endsWith(".html") ? "hypeproof-chat.previewActiveFile" : "vscode.open", vscode.Uri.file(file));
  }

  /**
   * The wiki called by name in the chat ("팀 브레인에 정리해 줘", "팀 브레인으로 덱 만들어 줘",
   * "팀 브레인에 뭐 있어?"). The skill runs here instead of a coach turn and its report is the reply
   * bubble; the stream stays open while it works, so the chat shows it is busy. The student's sentence
   * and the reply are recorded like the other answers the App writes itself (show intent, guest list),
   * and neither goes to the spool, so the next ingest reads only the class conversation.
   */
  private async answerBrainCall(text: string, intent: BrainIntent, deferCompletion: (streamId: string) => void, onStart: (streamId: string) => void, userMessageId?: string): Promise<void> {
    const name = brainName(this.learningWikiPlan());
    const uid = randomId();
    const aid = randomId();
    onStart(uid);
    void this.post({ type: "streamStart", streamId: uid, messageId: aid, ...(userMessageId ? { userMessageId } : {}) });
    let run: BrainRun | undefined;
    try {
      run = intent.kind === "show" ? this.brainShow() : intent.kind === "deck" ? await this.runDeckDraft({ ask: false }) : await this.runWikiIngest({ ask: false, session: intent.session });
      run ??= { lines: [intent.kind === "deck" ? "덱 초안은 쓰지 않았어요." : `정리하지 않았어요. ${josa(name, "은", "는")} 그대로예요.`] };
    } catch (err) {
      this.coachLine(`[learning-wiki] ${err instanceof Error ? err.message : String(err)}`);
      run = { lines: [`${name} 작업이 중간에 멈췄어요. 잠시 뒤 다시 해 주세요.`] };
    }
    // Markdown hard breaks: one short sentence per line in one bubble.
    const reply = run.lines.join("  \n");
    void this.post({ type: "streamChunk", streamId: uid, delta: reply });
    await this.appendHistory([
      { id: randomId(), role: "user", content: text, createdAt: Date.now() },
      { id: aid, role: "assistant", content: reply, createdAt: Date.now(), assistantName: this.coachDisplayName() },
    ]);
    if (run.open) await this.openBrainFile(run.open);
    deferCompletion(uid);
  }

  /** "팀 브레인에 뭐 있어?": the summary from the wiki state; no model call, nothing opened. */
  private brainShow(): BrainRun {
    const plan = this.learningWikiPlan();
    const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    const dir = root ? wikiDir(root, plan) : null;
    return { lines: brainSummary(dir ? loadState(dir) : null, plan, dir ? path.basename(dir) : "") };
  }

  /**
   * The wiki skill on this session's conversation (the spool's events.jsonl) and the notes in
   * <wiki>/notes/, then, when the plan names slides for that session, the deck skill on those slides.
   * Each skill is one non-streaming coach-route request; only cited items are kept. Nothing is stored
   * on the Service. Returns what to tell the student, or undefined when the student closed the pick.
   */
  private async runWikiIngest(opts: { ask: boolean; session?: number }): Promise<BrainRun | undefined> {
    const plan = this.learningWikiPlan();
    const name = brainName(plan);
    if (!this.isLearningWikiEnabled()) { await this.postDenialNotice("lesson"); return { lines: [lessonFeatureOff(name, this.getSeatAudience())] }; }
    const folder = vscode.workspace.workspaceFolders?.[0];
    if (!folder) return { lines: ["작업 폴더를 먼저 열어 주세요."] };
    const label = sessionLabel(plan);
    const dir = wikiDir(folder.uri.fsPath, plan);
    const folderBlocked = this.folderWriteRefusalFor(dir);
    if (folderBlocked) return { lines: [folderBlocked] };
    const state = initWiki(dir, productTitle(folder.uri.fsPath) ?? folder.name, plan);
    const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Seoul" });
    const session = await this.ingestSession(state, plan, today, opts);
    if (session === undefined) return undefined;
    try { await this.spool?.flush(); } catch {}
    const sessionDir = this.spool?.currentSessionDir() ?? null;
    let events = "";
    try { if (sessionDir) events = fs.readFileSync(path.join(sessionDir, "events.jsonl"), "utf8"); } catch {}
    const sources = { turns: turnsFromEvents(events), notes: readNotes(dir) };
    if (!sources.turns.length && !Object.keys(sources.notes).length) return { lines: ["정리할 대화나 메모가 아직 없어요."] };
    const sid = sessionHash(session, sources);
    if (state.sessions_ingested.includes(sid)) return { lines: [`${session}${label} 이 대화는 이미 정리했어요.`] };
    const answer = await vscode.window.withProgress(
      { location: vscode.ProgressLocation.Window, title: `HypeProof: ${name}에 정리하는 중` },
      () => this.completeSkill(wikiPrompt(state, session, sources, plan), {}),
    );
    const proposal = answer.ok ? jsonFromText<WikiProposal>(answer.text) : null;
    if (!proposal) return { lines: [`정리하지 못했어요. ${josa(name, "은", "는")} 그대로예요. 잠시 뒤 다시 해 주세요.`] };
    const r = applyWikiProposal(state, session, sources, proposal, sid, today, plan);
    writeWiki(dir, r.state, plan);
    archiveNotes(dir, sources.notes);
    const focus = sessionFocus(plan, session);
    const deck = plan?.deck && focus.length ? await this.draftDeck(dir, r.state, plan, focus, session) : null;
    const info = { session, turns: sources.turns.length, notes: Object.keys(sources.notes).length };
    return {
      lines: ingestReport(state, r, info, plan, { deck: deck ? deckReport(deck) : undefined, opened: plan?.deck ? "덱 미리보기를 열었어요." : "index.md를 열었어요." }),
      open: path.join(dir, plan?.deck ? "deck.html" : "index.md"),
    };
  }

  /** CGP-KNOW-R-004 — "팀 브레인에 정리하기" on one finished answer; the result is an in-chat notice like the command's. */
  private async handleAnswerToWiki(msg: unknown): Promise<void> {
    if (this.answerToWikiBusy) return;
    this.answerToWikiBusy = true;
    try {
      const run = await this.runAnswerToWiki(msg);
      if (run) await this.showBrainRun(run);
    } catch (err) {
      this.coachLine(`[learning-wiki] ${err instanceof Error ? err.message : String(err)}`);
      this.postPageNotice(`${brainName(this.learningWikiPlan())} 작업이 중간에 멈췄어요. 잠시 뒤 다시 해 주세요.`);
    } finally {
      this.answerToWikiBusy = false;
    }
  }
  private answerToWikiBusy?: boolean;

  /**
   * The write question's refusal for the one-answer filing, worded for the choice made: "AI 안 씀"
   * reads as its own copy here (folderWriteRefusal words every non-full choice as read-only).
   */
  private answerToWikiRefusalCopy(refusal: string | null): string | null {
    if (!refusal) return null;
    return folderNoAiRefusal(this.context, this.cachedProfile, this.folderConsentOpts()) ?? refusal;
  }

  /**
   * CGP-KNOW-R-004 (REQ-STUDIO-ANSWER-TO-WIKI) — files ONE finished answer and the question that
   * prompted it. The seat gate is the session ingest's (the served learning_wiki switch and the folder
   * consent), narrowed to where the answer's action row exists: personal task chat, never a lesson or
   * instructor mode (as handleAnswerVerdict). The proposal is the session ingest's (wikiPrompt and
   * applyWikiProposal over a one-turn source; the prompt shows it as t1 and its citations are mapped
   * back to the answer's message id); applyWikiProposal is
   * pure, so the learner sees exactly what it would add and nothing is written until they confirm.
   * The write is the session ingest's writer (writeWiki), which reports every file to the
   * provenance hook. Undefined: nothing to say (a request the action row would not have offered).
   */
  private async runAnswerToWiki(msg: unknown): Promise<BrainRun | undefined> {
    const messageId = (msg as { messageId?: unknown } | null)?.messageId;
    const store = this.currentTaskStore?.();
    const taskId = store?.getView().activeTaskId;
    if (typeof messageId !== "string" || !store || !taskId || ChatPanelProvider.learnerClosed(this) || this.cachedProfile?.lesson) return undefined;
    const plan = this.learningWikiPlan();
    const name = brainName(plan);
    if (!this.isLearningWikiEnabled()) { await this.postDenialNotice("lesson"); return { lines: [lessonFeatureOff(name, this.getSeatAudience())] }; }
    // The saved conversation holds finished turns only, so a streaming answer is not found here.
    const sources = answerSources(store.getHistory(taskId), messageId);
    if (!sources) return undefined;
    const folder = vscode.workspace.workspaceFolders?.[0];
    if (!folder) return { lines: ["작업 폴더를 먼저 열어 주세요."] };
    const dir = wikiDir(folder.uri.fsPath, plan);
    // Before the model call: 읽기만, AI 안 씀 and an undecided folder (fail closed, never asked here) refuse.
    const folderBlocked = this.answerToWikiRefusalCopy(this.folderWriteRefusalFor(dir));
    if (folderBlocked) return { lines: [folderBlocked] };
    // No initWiki before the confirmation: it would create the folder and its pages.
    const existing = loadState(dir);
    const state = existing ?? newState(productTitle(folder.uri.fsPath) ?? folder.name);
    const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Seoul" });
    const session = await this.ingestSession(state, plan, today, { ask: false });
    if (session === undefined) return undefined;
    const sid = sessionHash(session, sources);
    if (state.sessions_ingested.includes(sid)) return { lines: [`이 답은 이미 ${name}에 정리했어요.`] };
    const answer = await vscode.window.withProgress(
      { location: vscode.ProgressLocation.Window, title: `HypeProof: ${name}에 정리하는 중` },
      () => this.completeSkill(wikiPrompt(state, session, answerPromptSources(sources), plan), {}),
    );
    const raw = answer.ok ? jsonFromText<WikiProposal>(answer.text) : null;
    if (!raw) return { lines: [`정리하지 못했어요. ${josa(name, "은", "는")} 그대로예요. 잠시 뒤 다시 해 주세요.`] };
    // The prompt numbered the turn t1 (its own id rule); citations of t1 are this answer's message id.
    const r = applyWikiProposal(state, session, sources, answerProposal(raw, sources.turns[0].id), sid, today, plan);
    const preview = proposalPreview(state, r.state);
    if (!preview.length) return { lines: [`이 답에서 새로 정리할 내용을 찾지 못했어요. ${josa(name, "은", "는")} 그대로예요.`] };
    const pick = await vscode.window.showInformationMessage(
      `${name}에 이렇게 정리할까요?`,
      { modal: true, detail: [...preview, "", `이 답과 질문만 읽었어요 (${session}${sessionLabel(plan)}).`].join("\n") },
      "정리하기",
    );
    if (pick !== "정리하기") return { lines: [`정리하지 않았어요. ${josa(name, "은", "는")} 그대로예요.`] };
    // Re-checked after the modal: the seat or the folder may have changed, or another run filed meanwhile.
    if (ChatPanelProvider.learnerClosed(this) || this.cachedProfile?.lesson || !this.isLearningWikiEnabled()) { await this.postDenialNotice("lesson"); return { lines: [lessonFeatureOff(name, this.getSeatAudience())] }; }
    const lateRefusal = this.answerToWikiRefusalCopy(this.folderWriteRefusalFor(dir));
    if (lateRefusal) return { lines: [lateRefusal] };
    if (JSON.stringify(loadState(dir)) !== JSON.stringify(existing)) return { lines: [`그사이 ${josa(name, "이", "가")} 바뀌었어요. 다시 해 주세요.`] };
    if (!existing) initWiki(dir, state.team, plan);
    writeWiki(dir, r.state, plan);
    return { lines: ingestReport(state, r, { session, turns: 1, notes: 0 }, plan) };
  }

  /**
   * Which session an ingest files under. The command always asks. A chat call takes the session the
   * student named ("2주차 …"), else the next session without a click, and asks only when the latest
   * session was already filed today (defaultIngestSession).
   */
  private async ingestSession(state: WikiState, plan: LearningWikiPlan | undefined, today: string, opts: { ask: boolean; session?: number }): Promise<number | undefined> {
    const label = sessionLabel(plan);
    if (opts.session !== undefined && opts.session >= 1 && opts.session <= sessionCount(plan)) return opts.session;
    if (opts.ask || opts.session !== undefined) return this.pickSession(state, plan, `몇 ${label} 수업을 정리할까요?`);
    const d = defaultIngestSession(state, plan, today);
    if (!d.ambiguous) return d.session;
    return this.pickSession(state, plan, `오늘 ${d.last}${josa(label, "을", "를")} 이미 정리했어요. 어느 ${label}에 정리할까요?`, [d.last, d.session]);
  }

  /** The deck skill on the latest session's slides: the plan's focus in the chat, the student's pick from the command (or when there is no focus). */
  private async runDeckDraft(opts: { ask: boolean }): Promise<BrainRun | undefined> {
    const plan = this.learningWikiPlan();
    const name = brainName(plan);
    if (!this.isLearningWikiEnabled()) { await this.postDenialNotice("lesson"); return { lines: [lessonFeatureOff("덱 초안", this.getSeatAudience())] }; }
    const folder = vscode.workspace.workspaceFolders?.[0];
    if (!folder || !plan?.deck) return { lines: ["이 수업에는 덱 템플릿이 없어요."] };
    const dir = wikiDir(folder.uri.fsPath, plan);
    const folderBlocked = this.folderWriteRefusalFor(dir);
    if (folderBlocked) return { lines: [folderBlocked] };
    const state = loadState(dir);
    if (!state || !state.sessions.length) return { lines: [`먼저 수업 내용을 ${name}에 정리해 주세요. "${name}에 정리해 줘"라고 말하면 돼요.`] };
    const last = Math.max(...state.sessions);
    let slides = sessionFocus(plan, last);
    if (opts.ask || !slides.length) {
      const focus = new Set(slides);
      const picked = await vscode.window.showQuickPick(
        plan.deck.slides.map((x) => ({ label: `${x.no} · ${x.title}`, description: x.question, picked: focus.has(x.no), no: x.no })),
        { canPickMany: true, placeHolder: "초안을 쓸 장을 고르세요" },
      );
      if (!picked?.length) return undefined;
      slides = picked.map((x) => x.no);
    }
    const d = await this.draftDeck(dir, state, plan, slides, last);
    return { lines: [deckReport(d), "덱 미리보기를 열었어요."], open: path.join(dir, "deck.html") };
  }

  /**
   * The command "덱 장 다듬기" (CGP-ART-R-016, REQ-STUDIO-DECK-SLIDE-SUGGEST; panel CGP-ART-D-016): a panel shows
   * the drafted slides as thumbnails with at most three suggestion chips under the selected one. A chip is one
   * model request for a patch to that slide only; slideSuggestion.ts gates it, and the proposal is shown side by
   * side (지금 / 바꾼 안) with 반영 and 그대로. Nothing is written unless the student picks 반영, and then only
   * while that slide is still the one the patch was computed from. One run at a time; the panel stays open for
   * the next chip until it is closed.
   */
  async deckSlideSuggest(): Promise<void> {
    if (this.slideSuggestBusy) { this.slideStudio?.reveal(); this.postPageNotice("장을 다듬는 중이에요. 끝난 뒤 다시 골라 주세요."); return; }
    this.slideSuggestBusy = true;
    try {
      const run = await this.runSlideSuggest();
      if (run) await this.showBrainRun(run);
    } finally {
      this.slideStudio?.dispose();
      this.slideStudio = undefined;
      this.slideSuggestBusy = false;
    }
  }
  private slideSuggestBusy = false;
  private slideStudio: SlideStudioUi | undefined;
  /** The panel factory (a seam for the host smoke). */
  private openSlideStudio: () => SlideStudioUi = openSlideStudio;

  /** The deck the panel works on, re-read and re-gated on every step; `lines` is the refusal to show. */
  private slideSuggestDeck(): { plan: LearningWikiPlan; template: DeckTemplate; dir: string; state: WikiState } | { lines: string[] } {
    const plan = this.learningWikiPlan();
    if (!this.isLearningWikiEnabled()) return { lines: [lessonFeatureOff("덱 다듬기", this.getSeatAudience())] };
    const folder = vscode.workspace.workspaceFolders?.[0];
    if (!folder || !plan?.deck) return { lines: ["이 수업에는 덱 템플릿이 없어요."] };
    const dir = wikiDir(folder.uri.fsPath, plan);
    const folderBlocked = this.folderWriteRefusalFor(dir);
    if (folderBlocked) return { lines: [folderBlocked] };
    const state = loadState(dir);
    if (!state || !plan.deck.slides.some((x) => state.deck[String(x.no)])) return { lines: ["아직 초안을 쓴 장이 없어요. 먼저 덱 초안을 만들어 주세요."] };
    return { plan, template: plan.deck, dir, state };
  }

  private async runSlideSuggest(): Promise<BrainRun | undefined> {
    if (!this.isLearningWikiEnabled()) await this.postDenialNotice("lesson");
    const first = this.slideSuggestDeck();
    if ("lines" in first) return first;
    const ui = (this.slideStudio = this.openSlideStudio());
    let selected: number | undefined;
    let status = "";
    // Each outcome goes to the panel's status line and to the chat notice.
    const report = (lines: string[]) => { status = lines.join(" "); this.postPageNotice(status); };
    for (let req = 1; ; req++) {
      const deck = this.slideSuggestDeck();
      if ("lines" in deck) return deck;
      const { plan, template, dir, state } = deck;
      const pick = await ui.pick(slideStudioView(state, template, plan, selected, status));
      if (!pick) return undefined;
      selected = pick.no;
      if (!slideChips(state, pick.no).some((c) => c.id === pick.chip)) { report(["고를 수 없는 제안이에요."]); continue; }
      const answer = await vscode.window.withProgress(
        { location: vscode.ProgressLocation.Window, title: "HypeProof: 덱 장 다듬는 중" },
        () => this.completeSkill(slideSuggestionPrompt(state, template, pick.no, pick.chip, plan), {}),
      );
      if (ui.closed) return undefined;
      const checked = checkSlidePatch(state, template, pick.no, pick.chip, answer.ok ? jsonFromText<DeckProposal>(answer.text) : null);
      if (!checked.ok) { report([checked.reason, "덱은 그대로예요."]); continue; }
      const choice = await ui.propose(slideStudioProposal(state, template, checked.patch, `${pick.no}-${req}`));
      if (choice === undefined) return undefined;
      if (!choice) { report(["그대로 두었어요. 덱은 바뀌지 않았어요."]); continue; }
      // The switch and the folder may have changed while the proposal was open: check again before writing.
      if (!this.isLearningWikiEnabled()) return { lines: [lessonFeatureOff("덱 다듬기", this.getSeatAudience())] };
      const lateBlocked = this.folderWriteRefusalFor(dir);
      if (lateBlocked) return { lines: [lateBlocked] };
      const fresh = loadState(dir);
      const next = fresh ? applySlidePatch(fresh, checked.patch) : null;
      if (!next) { report(["그 사이 이 장이 바뀌어서 반영하지 않았어요. 다시 골라 주세요."]); continue; }
      saveState(dir, next);
      writeFiles(dir, { ...renderWikiPages(next, plan), ...renderDeck(next, template, plan) }, "ai");
      report([`${pick.no}번 장에 반영했어요. 덱 미리보기에도 바뀌었어요.`]);
    }
  }

  /** One deck-skill run; writes deck/ and deck.html and returns what happened (deckReport words it). */
  private async draftDeck(dir: string, state: WikiState, plan: LearningWikiPlan, slides: number[], session: number): Promise<DeckRun> {
    const template = plan.deck!;
    const answer = await vscode.window.withProgress(
      { location: vscode.ProgressLocation.Window, title: "HypeProof: 덱 초안 쓰는 중" },
      () => this.completeSkill(deckPrompt(state, template, slides, plan), {}),
    );
    const proposal = answer.ok ? jsonFromText<DeckProposal>(answer.text) : null;
    if (!proposal) {
      writeFiles(dir, renderDeck(state, template, plan));
      return { written: [], drafted: Object.keys(state.deck).length, total: template.slides.length, refused: 0, failed: true };
    }
    let r = applyDeckProposal(state, template, slides, proposal, session);
    // One repair round for slides the gate refused (no resolvable citation, or a number the evidence lacks).
    const refused = refusedSlides(r.dropped);
    if (refused.length) {
      const again = await this.completeSkill(deckRepairPrompt(r.state, template, refused, plan), {});
      const fix = again.ok ? jsonFromText<DeckProposal>(again.text) : null;
      if (fix) {
        const r2 = applyDeckProposal(r.state, template, refused.map((x) => x.no), fix, session);
        r = { state: r2.state, dropped: r2.dropped, written: [...r.written, ...r2.written] };
      }
    }
    // The humanizer skill on what was written (quotes stay verbatim; a rewrite that adds a number is refused).
    const texts = slideTextItems(r.state, r.written);
    if (texts.length) {
      const h = await this.completeSkill(humanizePrompt(texts, "발표 슬라이드 문장"), {});
      const fixed = applyHumanized(texts, h.ok ? jsonFromText<HumanizeProposal>(h.text) : null);
      r = { ...r, state: applySlideText(r.state, fixed.items) };
    }
    saveState(dir, r.state);
    writeFiles(dir, { ...renderWikiPages(r.state, plan), ...renderDeck(r.state, template, plan) }, "ai");
    return { written: r.written, drafted: Object.keys(r.state.deck).length, total: template.slides.length, refused: r.dropped.length, failed: false };
  }

  /** Every session, or only `only` ([the session filed today, the next one]) when a chat call was ambiguous. */
  private async pickSession(state: WikiState, plan: LearningWikiPlan | undefined, placeHolder: string, only?: number[]): Promise<number | undefined> {
    const label = sessionLabel(plan);
    const count = sessionCount(plan);
    const last = state.sessions.length ? Math.max(...state.sessions) : 0;
    const next = Math.min(last + 1, count);
    const describe = (n: number) => (only ? (n === last ? `오늘 정리한 ${label}에 더하기` : `다음 ${ro(label)} 새로 정리`) : n === next ? `이번 ${label}` : undefined);
    const pick = await vscode.window.showQuickPick(
      (only ?? Array.from({ length: count }, (_, i) => i + 1)).map((n) => ({ label: `${n}${label}`, description: describe(n), n })),
      { placeHolder },
    );
    return pick?.n;
  }

  // ── Curriculum skills (cr-skills, #1396) ────────────────────────────────────
  /**
   * The skills panel over the same Project the publish panel remembers. The skill list and every
   * contract come from the Service; the model call goes through the existing coach route with the
   * run's skill tag and capability (CR-45), never a model id; the Service gates the answer (CR-44).
   */
  private readonly skillSession = new SkillSession({
    switchOn: () => this.isCurriculumRuntimeEnabled(),
    audience: () => this.getSeatAudience(),
    token: () => this.crProjectMemory.refresh(),
    base: () => curriculumBase(this.proxyUrl()),
    projectId: () => this.crProjectMemory.projectId(),
    complete: (prompt, headers) => this.completeSkill(prompt, headers),
  });

  private proxyUrl(): string {
    return vscode.workspace.getConfiguration("hypeproofChat").get<string>("proxyUrl", "https://api.hypeproof-ai.xyz/v1");
  }

  /**
   * One non-streaming request on the coach route, carrying only the run's metadata headers and no
   * model. On a lesson seat it names the lesson binding the profile serves, as a coach turn does
   * (#751 U3), so a switched lesson version admits the request instead of refusing it.
   */
  private async completeSkill(prompt: string, headers: Record<string, string>): Promise<SkillCompletion> {
    if (aiConsentRequired() && !await ensureAiConsent()) { this.postPageNotice(AI_CONSENT_REFUSED); return { ok: false }; }
    const folderRefusal = await this.folderAiRefusal();
    if (folderRefusal) { this.postPageNotice(folderRefusal, "folder"); return { ok: false }; }
    const token = await this.crProjectMemory.refresh();
    if (!token) return { ok: false };
    const profile = await this.ensureProfile().catch(() => null);
    const binding = lessonBindingHeader(profile?.lesson_binding?.enforced ? profile.lesson_binding.key : undefined);
    return completeSkillRequest(fetch, { proxyUrl: this.proxyUrl(), baseHeaders: buildProxyHeaders({ token }), binding, prompt, headers });
  }

  /** Post the skills panel state (null hides it with the switch off). */
  private async postSkillsState(extra: { error?: string; done?: string } = {}): Promise<void> {
    if (!this.isCurriculumRuntimeEnabled()) {
      await this.post({ type: "skillsState", view: null, ...extra });
      return;
    }
    await this.post({ type: "skillsState", view: await this.skillSession.view(), running: this.skillSession.isRunning(), ...extra });
  }

  /** CR-43 — the "커리큘럼 스킬" command: re-checks the served switch, then opens the panel. */
  async curriculumSkills(): Promise<void> {
    if (!this.isCurriculumRuntimeEnabled()) {
      this.postPageNotice(lessonFeatureOff("커리큘럼 스킬", this.getSeatAudience()), "lesson");
      return;
    }
    await vscode.commands.executeCommand("hypeproof-chat.panel.focus");
    await this.postSkillsState();
  }

  /** One skills action from the panel, behind the served switch (a message can be posted without the panel). */
  private async handleSkillsMessage(msg: { type: "skillsOpen" } | { type: "skillRun"; skill: string; form: import("./skillView").SkillForm }): Promise<void> {
    if (!this.isCurriculumRuntimeEnabled()) {
      await this.postDenialNotice("lesson");
      await this.post({ type: "skillsState", view: null, error: lessonFeatureOff("커리큘럼 스킬", this.getSeatAudience()) });
      return;
    }
    if (msg.type === "skillsOpen") return this.postSkillsState();
    const f = msg.form ?? {};
    const form: import("./skillView").SkillForm = {
      ...(typeof f.experiment_id === "string" ? { experiment_id: f.experiment_id } : {}),
      ...(typeof f.decision_id === "string" ? { decision_id: f.decision_id } : {}),
      ...(Array.isArray(f.evidence_refs) ? { evidence_refs: f.evidence_refs.map(String) } : {}),
      ...(typeof f.text === "string" ? { text: f.text } : {}),
      ...(typeof f.notes === "string" ? { notes: f.notes } : {}),
    };
    void this.post({ type: "skillsState", view: await this.skillSession.view(), running: true });
    const r = await this.skillSession.run(String(msg.skill ?? ""), form);
    return this.postSkillsState(r.ok ? { done: "AI의 답이 규칙을 지켰어요." } : { error: r.message });
  }

  // ── Weekly Review (cr-review, #1398) ────────────────────────────────────────
  /**
   * The student's "주간 리뷰" over the same Project the publish panel remembers, and, with the
   * issuer token, the director's overview, pack and decision. The model call goes through the
   * existing coach route with the Experiment skill's tag and capability (CR-45), never a model
   * id, and only for a stale model section (CR-49); opening never calls a model (CR-50).
   */
  private readonly reviewSession = new ReviewSession({
    switchOn: () => this.isCurriculumRuntimeEnabled(),
    audience: () => this.getSeatAudience(),
    token: () => this.crProjectMemory.refresh(),
    directorToken: async () => (await resolveInstructorTokenFromSecrets(this.context.secrets)) ?? null,
    base: () => curriculumBase(this.proxyUrl()),
    projectId: () => this.crProjectMemory.projectId(),
    complete: (prompt, headers) => this.completeSkill(prompt, headers),
  });

  /** CR_DIRECTOR_CONTEXT_KEY as last answered, per issuer token. */
  private crDirector: { token: string | null; on: boolean; at: number } = { token: null, on: false, at: 0 };

  /**
   * CR-02 for the director (cr-review): mirror "the stored issuer token directs a cohort whose
   * profile has the switch on" to CR_DIRECTOR_CONTEXT_KEY, from the Service's answer (a director
   * has no served student profile). Asked again when the token changes, after five minutes, or
   * when `force`d, and, while the key is on, every five minutes by the constructor's timer, so the
   * palette entry goes within five minutes of the Service's switch going off; false without an
   * issuer token or with any refusal.
   */
  async refreshCrDirectorContext(force = false): Promise<boolean> {
    const token = (await resolveInstructorTokenFromSecrets(this.context.secrets)) ?? null;
    if (!force && token === this.crDirector.token && Date.now() - this.crDirector.at < 5 * 60_000) return this.crDirector.on;
    const on = token ? await directorAvailable({ base: curriculumBase(this.proxyUrl()), token }) : false;
    this.crDirector = { token, on, at: Date.now() };
    void vscode.commands.executeCommand("setContext", CR_DIRECTOR_CONTEXT_KEY, on);
    return on;
  }

  /** Post the review panel state, the student's or the director's (null hides it with the switch off). */
  private async postReviewState(mode: "student" | "director", extra: { error?: string; done?: string } = {}, week?: number): Promise<void> {
    if (mode === "student") {
      if (!this.isCurriculumRuntimeEnabled()) {
        await this.post({ type: "reviewState", view: null, ...extra });
        return;
      }
      await this.post({ type: "reviewState", view: await this.reviewSession.studentView(week), ...extra });
      return;
    }
    if (!(await this.refreshCrDirectorContext())) {
      await this.post({ type: "reviewState", view: null, ...extra });
      return;
    }
    await this.post({ type: "reviewState", view: await this.reviewSession.directorView(), ...extra });
  }

  /** CR-49 — "주간 리뷰" (the student's): re-checks the served switch, then opens the panel. */
  async weeklyReview(): Promise<void> {
    if (!this.isCurriculumRuntimeEnabled()) {
      this.postPageNotice(lessonFeatureOff("주간 리뷰", this.getSeatAudience()), "lesson");
      return;
    }
    await vscode.commands.executeCommand("hypeproof-chat.panel.focus");
    await this.postReviewState("student");
  }

  /** CR-50, CR-53 — "주간 리뷰 (디렉터)": re-checks the switch through the Service for the issuer token, then opens the overview. */
  async weeklyReviewDirector(): Promise<void> {
    if (!(await this.refreshCrDirectorContext(true))) {
      this.postPageNotice(DIRECTOR_REVIEW_UNAVAILABLE, "unknown");
      return;
    }
    this.reviewSession.select(null);
    await vscode.commands.executeCommand("hypeproof-chat.panel.focus");
    await this.postReviewState("director");
  }

  /** The student's review actions, behind the served switch (a message can be posted without the panel). */
  private async handleReviewMessage(msg: { type: "reviewOpen"; week?: number } | { type: "reviewPrepare"; week?: number }): Promise<void> {
    if (!this.isCurriculumRuntimeEnabled()) {
      await this.postDenialNotice("lesson");
      await this.post({ type: "reviewState", view: null, error: lessonFeatureOff("주간 리뷰", this.getSeatAudience()) });
      return;
    }
    const week = Number.isInteger(msg.week) ? msg.week : undefined;
    if (msg.type === "reviewOpen") return this.postReviewState("student", {}, week);
    void this.post({ type: "reviewState", view: { ...(await this.reviewSession.studentView(week)), running: true } });
    const r = await this.reviewSession.prepare(week);
    if (!r.ok) return this.postReviewState("student", { error: r.message }, week);
    const refused = this.reviewSession.lastRefusal() !== null;
    const done = r.unchanged
      ? "바뀐 기록이 없어서 다시 만들지 않았어요. 지금 리뷰가 최신이에요."
      : refused
        ? r.regenerated.length
          ? "바뀐 부분은 다시 준비했어요. 다음 실험 제안은 만들지 못했어요."
          : "다음 실험 제안을 만들지 못했어요. 다시 준비해 주세요."
        : "주간 리뷰를 준비했어요.";
    return this.postReviewState("student", { done }, week);
  }

  /** The director's review actions, behind the switch as the Service answers the issuer token. */
  private async handleReviewDirectorMessage(
    msg: { type: "reviewDirectorOpen"; projectId?: string | null; week?: number } | { type: "reviewDecision"; projectId: string; week: number; revision: number; form: import("./reviewView").DirectorDecisionForm },
  ): Promise<void> {
    if (!(await this.refreshCrDirectorContext())) {
      await this.post({ type: "reviewState", view: null, error: DIRECTOR_REVIEW_UNAVAILABLE });
      return;
    }
    if (msg.type === "reviewDirectorOpen") {
      this.reviewSession.select(typeof msg.projectId === "string" && msg.projectId ? msg.projectId : null, Number.isInteger(msg.week) ? msg.week : undefined);
      return this.postReviewState("director");
    }
    const f = msg.form ?? ({} as import("./reviewView").DirectorDecisionForm);
    const n = f.next;
    const r = await this.reviewSession.decide(String(msg.projectId ?? ""), { week: Number(msg.week), revision: Number(msg.revision) }, {
      statement: String(f.statement ?? ""),
      evidence_refs: Array.isArray(f.evidence_refs) ? f.evidence_refs.map(String) : [],
      assumption_refs: Array.isArray(f.assumption_refs) ? f.assumption_refs.map(String) : [],
      affected_deck_slides: Array.isArray(f.affected_deck_slides) ? f.affected_deck_slides.map(Number) : [],
      next: n
        ? {
            ...(typeof n.hypothesis_id === "string" && n.hypothesis_id ? { hypothesis_id: n.hypothesis_id } : { hypothesis: String(n.hypothesis ?? "") }),
            question: String(n.question ?? ""),
            method: String(n.method ?? ""),
            success_criteria: Array.isArray(n.success_criteria) ? n.success_criteria.map(String) : [],
          }
        : null,
    });
    // A second press while the first decision is being written sent nothing; the first one's answer redraws the panel.
    if (!r.ok && r.busy) return;
    return this.postReviewState("director", r.ok ? { done: r.reused ? "이미 기록된 결정이에요. 다시 저장하지 않았어요." : "결정과 다음 실험을 프로젝트 기억에 기록했어요." } : { error: r.message });
  }

  /** One memory action from the panel, behind the served switch (a message can be posted without the panel). */
  private async handleMemoryMessage(
    msg: { type: "memoryOpen" } | { type: "memoryDiff"; from: string; to: string } | { type: "memoryDecision"; form: import("./memoryView").DecisionForm },
  ): Promise<void> {
    if (!this.isCurriculumRuntimeEnabled()) {
      await this.postDenialNotice("lesson");
      await this.post({ type: "memoryState", view: null, error: lessonFeatureOff("프로젝트 기억", this.getSeatAudience()) });
      return;
    }
    if (msg.type === "memoryOpen") return this.postMemoryState();
    if (msg.type === "memoryDiff") {
      const r = await this.memorySession.compare(String(msg.from ?? ""), String(msg.to ?? ""));
      return this.postMemoryState(r.ok ? {} : { error: r.message });
    }
    const f = msg.form ?? ({} as import("./memoryView").DecisionForm);
    const r = await this.memorySession.decide({
      statement: String(f.statement ?? ""),
      evidence_refs: Array.isArray(f.evidence_refs) ? f.evidence_refs.map(String) : [],
      assumption_refs: Array.isArray(f.assumption_refs) ? f.assumption_refs.map(String) : [],
      affected_deck_slides: Array.isArray(f.affected_deck_slides) ? f.affected_deck_slides.map(Number) : [],
      resulting_version_id: typeof f.resulting_version_id === "string" && f.resulting_version_id ? f.resulting_version_id : null,
    });
    return this.postMemoryState(r.ok ? { done: "결정을 기록했어요." } : { error: r.message });
  }

  /** A coach call of a verify tool (both runtimes): the same session, the same answer (CR-03). */
  private async runVerifyTool(name: string, input: Record<string, unknown>): Promise<{ content: Array<{ type: "text"; text: string }>; isError: boolean; observation?: undefined }> {
    const short = name.replace(/^mcp__hypeproof__/, "");
    const answer = !this.isCurriculumRuntimeEnabled()
      ? { isError: true, text: `알 수 없는 도구: ${short}` }
      : short === "verify_criterion"
        ? await this.verifySession.runTool(input ?? {})
        : await this.verifySession.propose(input ?? {});
    void this.postVerifyState();
    return verifyToolResult(answer);
  }
  /** CR-09 — a pick is waiting for the student's click; a second one is refused, not stacked. */
  private pickInProgress = false;
  // Stashed for the bug-report flow (#64). Updated whenever a stream errors
  // or completes — the Worker's request-id middleware (PR #49) plumbs an
  // x-request-id header on every response we can correlate against in tail.
  private lastRequestId: string | undefined;
  /** REQ-STUDIO-PROBLEM-REPORT — this session's failures (memory only) and the open in-panel report form. */
  private readonly problemTracker = new ProblemTracker();
  private lastProblem?: { diagnostic: ProblemDiagnostic; at: number };
  private problemForm?: { id: string; finish(answer: ProblemReportAnswer | null): void };
  /** REQ-STUDIO-DOCTOR — Studio 진단 (studioDoctorHost.ts). Absent on hosts assembled without the constructor. */
  doctor?: StudioDoctorHost;
  /** The quiet doctor line now on screen; its fix runs only from this host copy, never from an id the webview sends. */
  private doctorShown: DoctorNotice | null = null;
  /** The surface that drew the line. A collapsed one keeps drawing, so the line counts when that surface can be looked at. */
  private doctorLineDrawn?: { id: string; by: vscode.Webview | undefined };
  private countDoctorLine(): void {
    const drawn = this.doctorLineDrawn;
    const surface = drawn?.by && [this.editorChat, this.view].find(s => s?.webview === drawn.by);
    if (!drawn || drawn.id !== this.doctorShown?.id || !surface?.visible) return;
    this.doctorLineDrawn = undefined;
    this.doctor?.lineSeen?.();
  }
  /** REQ-STUDIO-REPORT-LOGS — the webview crashed in this app session (the log box starts ticked). */
  private webviewCrashedThisSession = false;
  /**
   * Task E (docs/plan/dag.yaml) — liveness. `lastActivityAt` is bumped by any
   * webview message; the pinger turns it into an idle_ms the instructor board
   * can read. Deliberately NOT tied to the chat path: a seat that is reading,
   * and a seat whose app died, are the two cases the board must tell apart.
   */
  private lastActivityAt = Date.now();
  private heartbeat: HeartbeatPinger | null = null;
  /**
   * studio-funnel-events — App funnel events on the Service's grant-scoped POST /v1/trial/events.
   * Off until a GET probe of that route answers (Service flag HPS_OPEN_TRIAL); never /v1/trace/event.
   */
  private readonly funnel = new FunnelReporter({
    send: async (url, token, body) => {
      const version = this.context.extension?.packageJSON?.version;
      const res = await fetch(url, {
        method: "POST",
        headers: {
          authorization: `Bearer ${token}`,
          "content-type": "application/json",
          ...(typeof version === "string" && version ? { "x-hps-client-version": version } : {}),
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(10_000),
      });
      return res.status;
    },
    log: (line) => this.coachLine(line),
  });
  /** The seat token found at the first profile read of this process (entry outcome `reused` vs `granted`). */
  private funnelStartupToken: string | null | undefined = undefined;
  /** Free start — the claim's own outcome for the token it issued (a rotated reuse is still "reused"). */
  private funnelClaimHint: { token: string; outcome: "granted" | "reused" } | null = null;
  /** The token whose /v1/trial/events probe has run (or is running); null = none. */
  private funnelProbedToken: string | null = null;
  /**
   * CONV-FUNNEL-R-003 — the token the free end card was last drawn for. The card's buttons count
   * as end_card offer clicks/dismissals only while it is still the probed funnel seat: a message
   * from a card that was never drawn (code-issued trial, pass) or from an older seat sends nothing.
   */
  private endCardOfferToken: string | null = null;
  private personalContinuationPane?: vscode.Disposable;
  private personalContinuationOpening = false;
  private readonly artifactGate = new ArtifactChangeGate();
  private spoolSink?: SessionSpool;
  /**
   * #580 — the local session-log spool. CGP-KNOW-R-029: a "기록 없이 묻기" task has none, so no event of it is written
   * (or later uploaded on a cohort with `analytics.upload_session_logs`).
   */
  private get spool(): SessionSpool | undefined { return this.inTemporaryTask() ? undefined : this.spoolSink; }
  private set spool(value: SessionSpool | undefined) { this.spoolSink = value; }
  /** CGP-KNOW-R-029 — the open task is a temporary one (held in memory by the task store, never written). */
  private inTemporaryTask(): boolean {
    const store = this.currentTaskStore?.();
    return !!store && store.isTemporary?.(store.getView().activeTaskId) === true;
  }
  /**
   * CGP-KNOW-R-029 (REQ-KNOW-47) — "기록 없이 묻기" is offered only on an adult personal seat: a personal activity (the
   * record's kind, and a served `activity_kind` that is absent or personal; never a trial) with a task workspace, not
   * instructor mode, no lesson, and a profile `isMinorProfile` calls adult (it fails closed: a minor cohort, any tier
   * outside the adult workshop tiers, or no profile at all is not adult).
   */
  private temporaryTaskAllowed(profile: ResolvedProfile | null | undefined = this.cachedProfile): boolean {
    if (!this.currentTaskStore?.() || this.decidedSeat !== "learner" || !profile) return false;
    const record = activityConnections(this.context)?.current;
    // A personal activity only (the lead's ruling, 2026-11-02): a trial seat's adult status cannot be told apart.
    if (record?.kind !== 'personal' || !(profile.activity_kind == null || profile.activity_kind === 'personal')) return false;
    if (profile.lesson || profile.lesson_binding?.enforced || record.lesson) return false;
    return !isMinorProfile(profile);
  }

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly preview: PreviewProvider,
    private readonly liveServer: LiveServer,
    /** #580 — the local session-log spool. Optional: tests and older callers run without recording. */
    spool?: SessionSpool,
  ) {
    // #3601: the local runner's stall watch reads the same setting as the SDK path (0 = off).
    setLocalStallTimeoutProvider(() => vscode.workspace.getConfiguration('hypeproofChat').get<number>('sdkStallTimeoutMs'));
    this.spoolSink = spool;
    // REQ-STUDIO-ARTIFACT-PROVENANCE — install the host-write hook before any write can happen.
    this.provenanceRecorder();
    context.subscriptions.push(setFolderConsentPresenter(folder => this.folderConsentRequest.ask(folder)));
    context.subscriptions.push(onFolderConsentChanged(() => { this.endTaskCommandAllows(); void this.postConfig().catch(() => {}); }));
    context.subscriptions.push({ dispose: () => this.folderConsentRequest.cancel() });
    // CGP-KNOW-R-028 follow-up (#4014) — the learner's editor saves of memory files (memoryEditorSaves.ts).
    const memorySaves = watchMemoryEditorSaves();
    if (memorySaves) context.subscriptions.push(memorySaves);
    // The quarantine's retention and caps are applied at activation too (a window closed for a week starts clean).
    try { void pruneQuarantine(this.memoryQuarantineBase()).catch(() => undefined); } catch { /* no global storage yet: the next guard run prunes */ }
    context.subscriptions.push(setOutboundPresenter((manifest,step)=>this.outboundApproval?.confirm(manifest,step) ?? Promise.resolve(null)));
    context.subscriptions.push(setProblemSink(facts => this.noteProblem(facts)));
    // REQ-STUDIO-DOCTOR — background checks: once ~60 s after startup, after failures, before a report is sent.
    this.doctor = new StudioDoctorHost(context, {
      workFolder: () => this.lowDiskFolder(),
      sdkRequired: () => profileRequiresSdk(this.cachedProfile),
      classSeat: () => this.classLearnerSeat(),
      classLogin: () => this.classLogin(),
      hasActiveStream: () => this.hasActiveStream(),
      refreshProfile: async () => !!(await this.refreshProfileAndConfig()),
      reopenSignIn: async () => { if (!this.checkupSignIn) return false; await this.checkupSignIn(); return true; },
      reseedSdk: () => this.doctorReseedSdk(),
      showNotice: (notice) => { this.doctorShown = notice; return this.post({ type: "doctorNotice", notice }); },
      token: () => Promise.resolve(this.context.secrets.get(TOKEN_KEY)),
    });
    context.subscriptions.push(this.doctor);
    this.doctor.scheduleStartup();
    context.subscriptions.push({ dispose: () => this.problemForm?.finish(null) });
    // cr-publish (CR-11 after a restart): know the signed-in person's published origin from
    // activation on, and follow every change of the stored token.
    void this.crProjectMemory.refresh().catch(() => undefined);
    this.registerSecretChanges(context);
    // REQ-N11 (Jay 2026-11-07) — a locked (minor or safe) seat's hardened-session settings are put back on
    // every change and at startup; the core patch reads the same lock, so the window in between stays locked.
    const lockSub = vscode.workspace.onDidChangeConfiguration?.((e) => { if (e.affectsConfiguration("hypeproof.browser")) void this.reassertBrowserSettings(); });
    if (lockSub) context.subscriptions.push(lockSub);
    void this.reassertBrowserSettings();
    // cr-review (CR-02) — the Service's switch can go off while the App stays open: while the
    // director's key is on, it is asked again every five minutes, so the palette entry outlives the
    // switch by at most that long. While the key is off the timer sends nothing, so an instructor
    // whose cohorts never use the runtime makes no standing request; the key turns on at activation,
    // when the issuer token changes, or when the panel's settings are sent (at most once per five
    // minutes, `refreshCrDirectorContext`). The command itself asks again on every use.
    const directorProbe = setInterval(() => {
      if (this.crDirector.on) void this.refreshCrDirectorContext(true).catch(() => undefined);
    }, CR_DIRECTOR_REPROBE_MS);
    context.subscriptions.push({ dispose: () => clearInterval(directorProbe) });
    // D-028 — staged photos that were never sent go with the window.
    context.subscriptions.push({ dispose: () => this.imageStaging?.dispose() });
    this.registerPreviewSurface(context);
    context.subscriptions.push({ dispose: () => this.finishNotice?.release() });
    // REQ-CGP-AGENT-60 — the live-server entry follows the server; hosts built without one (tests) skip it.
    const liveChange = this.liveServer?.onChange?.(() => this.observeLiveProcess());
    if (liveChange) context.subscriptions.push(liveChange);
    for (const surface of [this.liveServer, this.preview]) {
      if (!surface) continue;
      surface.onPageOpened = load => this.notePageOpened(load);
      surface.onPageError = error => this.notePageError(error);
    }
    // REQ-STUDIO-PREVIEW-RECOVERY — a browser tab opened, closed or changed address/title: measure the preview again.
    for (const event of [vscode.window.onDidChangeBrowserTabState, vscode.window.onDidOpenBrowserTab, vscode.window.onDidCloseBrowserTab]) {
      const d = event?.(() => this.schedulePreviewRecovery());
      if (d) context.subscriptions.push(d);
    }
    this.registerBrowserDownloads(context);
    this.registerBrowserLinkGuards(context);
    const annotationClose = vscode.window.onDidCloseBrowserTab?.(tab => { void this.annotationPreviewClosed(tab).catch(() => {}); });
    if (annotationClose) context.subscriptions.push(annotationClose);
    // The preview server stops when the last tab showing it closes; it is never stopped at turn end.
    const previewWatch = new PreviewTabWatch({
      tabUrls: () => (vscode.window.browserTabs ?? []).map((t) => t.url),
      previewUrl: () => this.liveServer?.currentUrl?.(),
      listening: () => !!this.liveServer?.isListening?.(),
      stop: async () => { await this.liveServer?.stop?.(); },
    });
    const previewClose = vscode.window.onDidCloseBrowserTab?.(() => previewWatch.tabClosed());
    if (previewClose) context.subscriptions.push(previewClose);
    context.subscriptions.push({ dispose: () => previewWatch.dispose() });
    context.subscriptions.push({ dispose: () => clearTimeout(this.previewRecoveryTimer) });
    context.subscriptions.push({dispose:()=>{this.pageCardWatch?.dispose();clearTimeout(this.pageCardRefreshTimer);this.pageCardRefreshEpoch++}});
  }

  /** Register the shared-storage listener used by both token refresh and account replacement. */
  private registerSecretChanges(context: vscode.ExtensionContext): void {
    const sub = context.secrets.onDidChange?.((e) => {
      this.noteWorksIdentityChange(e.key);
      if (e.key === ACCOUNT_SECRET_KEY) void this.accountMemory?.accountChanged(message => this.post(message));
      if (e.key === TOKEN_KEY) { this.outboundApproval?.cancel(); this.folderConsentRequest?.cancel(); this._annotationLeaveRequest?.cancel(); void this.crProjectMemory.refresh().catch(() => undefined); void this.reconcileSavedLinkSafety(); }
      // cr-review — the director's command follows the stored issuer token (set, replaced or forgotten).
      if (e.key === ISSUER_TOKEN_KEY) void this.refreshCrDirectorContext(true).catch(() => undefined);
    });
    if (sub) context.subscriptions.push(sub);
  }

  private registerPreviewSurface(context: vscode.ExtensionContext): void {
    const surface = new PreviewSurfaceRequests<vscode.BrowserTab>({
      select: url => {
        const tabs = this.coachBrowserTabs().filter(t => t.url === url && isLoopbackPreview(url) && !previewPagePath(url).startsWith('/__hp_viewport') && this.liveServer?.servedBefore(url));
        return tabs.length === 1 ? tabs[0] : undefined;
      },
      scope: () => this.annotationScope(), id: () => crypto.randomUUID(),
      measure: tab => measurePreview(tab.url, () => ({base:this.liveServer?.currentUrl(),listening:!!this.liveServer?.isListening()}), url => probePreviewPage(url)),
      run: async (tab, action, current) => {
        if (!current()) return false;
        if (action === 'show_files') { await vscode.commands.executeCommand('workbench.view.explorer'); return true; }
        let target = tab.url;
        if (action === 'restart_preview') {
          const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
          if (!root) return false;
          const base = await this.liveServer.ensure(root);
          if (!current() || root !== vscode.workspace.workspaceFolders?.[0]?.uri.fsPath) return false;
          const old = new URL(target);
          target = new URL(old.pathname + old.search + old.hash, base).href;
        }
        const pinned = new BrowserControl(); pinned.setTargetTab(tab);
        try { if (!current()) return false; await pinned.loadInPinnedTab(target); return true; }
        finally { await pinned.dispose(); }
      },
    });
    context.subscriptions.push(
      vscode.commands.registerCommand('_hps.previewRecovery.resolve', (url: unknown) => surface.resolve(url)),
      vscode.commands.registerCommand('_hps.previewRecovery.act', (id: unknown, url: unknown, action: unknown) => surface.act(id, url, action)),
      {dispose: () => surface.clear()},
    );
    const surfaceTokenChange = context.secrets.onDidChange?.(e => { if (e.key === TOKEN_KEY) surface.clear(); });
    if (surfaceTokenChange) context.subscriptions.push(surfaceTokenChange);
  }

  private previewRecoveryTimer: ReturnType<typeof setTimeout> | undefined;
  private previewRecoveryRunning = false;
  private schedulePreviewRecovery(): void {
    clearTimeout(this.previewRecoveryTimer);
    this.previewRecoveryTimer = setTimeout(() => { void this.postPreviewRecovery(); }, 600);
  }
  /**
   * REQ-STUDIO-PREVIEW-RECOVERY — the learner's preview tab: one on an address a Studio preview server has served
   * (this run or an earlier one, so a tab restored after a restart counts), never another localhost tool. The tab the
   * coach drives first, then the active one, then any.
   */
  private learnerPreviewTab(): vscode.BrowserTab | undefined {
    const tabs = this.coachBrowserTabs();
    const own = (t: vscode.BrowserTab | undefined): t is vscode.BrowserTab =>
      !!t && tabs.includes(t) && isLoopbackPreview(t.url) && !previewPagePath(t.url).startsWith("/__hp_viewport") && !!this.liveServer?.servedBefore(t.url);
    const pinned = this.mcpBrowser?.currentTab();
    if (own(pinned)) return pinned;
    const active = vscode.window.activeBrowserTab;
    if (own(active)) return active;
    return tabs.find(own);
  }
  /** Measured, never guessed: which server runs now (process state) and what the tab's page answered (HTTP status). */
  private async previewSignals(): Promise<PreviewSignals | null> {
    let tab: vscode.BrowserTab | undefined;
    try { tab = this.learnerPreviewTab(); } catch { return null; }
    if (!tab) return null;
    return measurePreview(tab.url, () => ({ base: this.liveServer?.currentUrl(), listening: !!this.liveServer?.isListening() }), (url) => probePreviewPage(url));
  }
  private async postPreviewRecovery(): Promise<void> {
    await this.post({ type: "previewRecovery", signals: await this.previewSignals() });
  }
  /** The webview's one action. The host measures again and refuses an action that no longer fits (previewActionFits). */
  private async runPreviewRecovery(action: unknown): Promise<void> {
    if (this.previewRecoveryRunning) return;
    this.previewRecoveryRunning = true;
    try {
      await runPreviewRecoveryAction(action, {
        signals: () => this.previewSignals(),
        restart: async () => !!(await this.startLivePreview()),
        showFiles: async () => { await vscode.commands.executeCommand("workbench.view.explorer"); },
        retry: async () => {
          const tab = this.learnerPreviewTab();
          if (!tab) return;
          const pinned = new BrowserControl(); pinned.setTargetTab(tab);
          try { await pinned.loadInPinnedTab(tab.url); } finally { await pinned.dispose(); }
        },
        post: async (signals, result) => { await this.post({ type: "previewRecovery", signals, result }); },
      });
    } finally { this.previewRecoveryRunning = false; }
  }

  /** REQ-STUDIO-PROBLEM-REPORT — the facts of a failed turn: codes and numbers only, never the error's text. */
  private noteSendFailure(err: unknown, current?: { profile: ResolvedProfile | null }): void {
    // A trial, free allowance or pass that ended is an account state the person was told about, not a fault.
    if (trialEnding(err, !!current?.profile?.pass) || freeDailyCapReached(err) || passSpentNotice(err) || accountAllowanceEnding(err) || (isFreeSeat(current?.profile) && freeProxyEnding(err))) return;
    // A safety stop is not a technical fault either: no signal, no repeat count, no report offer (REQ-H10, REQ-H12).
    if (moderationBlockOf(err)) return;
    const evidence = sendEvidence(err);
    const requestId = err instanceof ProxyAuthError || err instanceof ProxyTransportError || err instanceof SdkRequiredError ? err.requestId : undefined;
    if (err instanceof SdkRequiredError) { this.noteProblem({ step: "agent", code: "sdk_required", requestId }); return; }
    this.noteProblem({ step: err instanceof SdkGatewayAuthError ? "agent" : evidence.status === 401 || evidence.status === 403 ? "access" : "chat",
      status: evidence.status, code: evidence.code, type: evidence.type, kind: evidence.kind, requestId: requestId ?? undefined,
      ...(err instanceof TypeError && !evidence.status ? { code: "network_unreachable" } : {}) });
  }

  /** Records one failure; sends the content-free signal when the setting is on; offers the form on a repeat. */
  noteProblem(facts: FailureFacts): void {
    // Hosts assembled without the constructor (unit tests) have no tracker and record nothing.
    if (!this.problemTracker) return;
    const version = this.context?.extension?.packageJSON?.version;
    const diagnostic = problemDiagnostic(facts, { appVersion: typeof version === "string" ? version : "unknown", platform: process.platform, arch: process.arch });
    this.lastProblem = { diagnostic, at: Date.now() };
    this.coachLine(`[problem] ${diagnostic.step} ${diagnostic.code}${diagnostic.http_status ? ` http ${diagnostic.http_status}` : ""}${diagnostic.request_id ? ` request ${diagnostic.request_id}` : ""}`);
    const note = this.problemTracker.note(diagnostic);
    if (note.send && autoProblemReportEnabled(this.context?.globalState)) {
      void postAutoReport(vscode.workspace.getConfiguration("hypeproofChat").get<string>("proxyUrl", "https://api.hypeproof-ai.xyz/v1"), diagnostic);
    }
    if (note.offer) void this.offerProblemReport("repeat");
    this.doctor?.noteFailure();
  }

  /**
   * REQ-STUDIO-DOCTOR fix 「AI 작업 도구 다시 받기」: the REQ-M46 on-demand seed (its own confirm modal, pinned hash).
   * Returns false when the seed is not offered for this seat (switched off); the doctor host then opens the install page.
   */
  async doctorReseedSdk(): Promise<boolean> {
    const cfg = vscode.workspace.getConfiguration("hypeproofChat");
    if (!sdkSeedOnDemandEnabled({ setting: cfg.get<boolean>("sdkSeedOnDemand", false), profile: this.cachedProfile })) return false;
    // A click is a fresh request: an earlier 「아니요」 to the turn-time offer does not answer it.
    this.sdkSeedDeclined = false;
    // No turn here to carry the cause: a failure is one toast.
    const failure = await this.maybeOfferSdkSeed(this.cachedProfile, cfg.get<string>("sdkBinaryPath"), new AbortController().signal);
    if (failure?.closed) { await this.context.workspaceState.update(DOWNLOAD_PENDING_KEY, undefined); return true; }
    if (failure && !failure.shared) this.showSdkSeedFailureToast(failure.stage);
    return true;
  }

  /**
   * REQ-H17 — the sentence a child's seat shows in place of the report form, or null where the form stays. Without a
   * loaded profile this seat's saved copy decides, as it does for links (REQ-N11); without a code, this computer's last seat.
   */
  async reportInstead(profile: ResolvedProfile | null | undefined = this.cachedProfile): Promise<string | null> {
    if (profile) return reportInsteadFor(profile);
    const token = await this.context?.secrets?.get(TOKEN_KEY);
    const minor = token ? savedLinkSafetyFor(this.context?.globalState?.get(SAVED_LINK_SAFETY_KEY), linkSeatKey(token))?.minor
      : this.context?.globalState?.get(LAST_SEAT_CHILD_KEY) === true;
    // The profile may have loaded while the credential was read; it decides then.
    return reportInsteadFor(this.cachedProfile, minor);
  }

  /** REQ-STUDIO-EXTERNAL-INSTRUCTIONS — a minors' seat takes no external instructions; the instructor's own seat keeps them. */
  async externalInstructionsClosed(profile?: ResolvedProfile | null): Promise<boolean> {
    return !this.instructorSeat && (await this.reportInstead(profile ?? undefined)) !== null;
  }

  /** REQ-H17 — true when this seat has no report form; the sentence is shown instead. */
  async refuseReport(profile?: ResolvedProfile | null): Promise<boolean> {
    const line = await this.reportInstead(profile ?? undefined);
    if (line) void vscode.window.showInformationMessage(line);
    return line !== null;
  }

  /** Level 3 — the quiet offer line; on a child's seat the same place holds the sentence and no way to send. */
  private async offerProblemReport(reason: "repeat" | "frustration"): Promise<void> {
    const line = await this.reportInstead();
    await this.post({ type: "problemReportOffer", offer: { reason, ...(line ? { instead: line } : {}) } });
  }

  /**
   * Level 2 — the in-panel report form. Returns false when no chat panel can show it (the caller falls back to the
   * command's input boxes). Submitting goes through the same REQ-KNOW-09 confirmation as before; closing sends nothing.
   */
  async openProblemReport(reason: ProblemFormReason, entry: ProblemReportEntry = reason === "error" ? "error_card" : reason === "crash" ? "crash_screen" : reason === "manual" ? "command" : "offer"): Promise<boolean> {
    if (await this.refuseReport()) return true;
    if (this.problemForm) return true;
    if (!(this.editorChat?.visible || this.view?.visible)) {
      await vscode.commands.executeCommand("hypeproof-chat.panel.focus").then(undefined, () => undefined);
      if (!(this.editorChat?.visible || this.view?.visible)) return false;
    }
    const recent = this.lastProblem && Date.now() - this.lastProblem.at < 10 * 60_000 ? this.lastProblem.diagnostic : undefined;
    const diagnostic = reason === "frustration" || reason === "manual" ? recent : recent ?? this.lastProblem?.diagnostic;
    const version = this.context.extension?.packageJSON?.version;
    const appVersion = typeof version === "string" ? version : "unknown";
    const audience = this.getSeatAudience();
    const id = crypto.randomUUID();
    const turns = sanitizeRecentTurns(this.getHistorySnapshot());
    const webviewErrors = validWebviewErrors(this.context.globalState.get(WEBVIEW_ERRORS_KEY));
    const logDir = this.context.logUri?.fsPath;
    // #3426 — what was on screen when the form opened (kinds and codes only), read before the form takes focus.
    const uiState = problemReportUiState({
      entry,
      chatSurface: this.editorChat?.visible ? "editor" : this.view?.visible ? "sidebar" : "hidden",
      activeTab: activeTabKind(),
      lastProblem: this.lastProblem,
    });
    const crashed = reason === "crash" || this.webviewCrashedThisSession;
    const answer = await new Promise<ProblemReportAnswer | null>(resolve => {
      const timer = setTimeout(() => this.problemForm?.finish(null), 15 * 60_000);
      this.problemForm = { id, finish: value => { clearTimeout(timer); this.problemForm = undefined; void this.post({ type: "problemReportForm", form: null }); resolve(value); } };
      void this.post({ type: "problemReportForm", form: {
        id, reason, details: problemDetailRows(diagnostic, appVersion, problemOs(process.platform, process.arch)),
        contactPrompt: reportContactPrompt(audience), contactPlaceholder: reportContactPlaceholder(audience), recentTurns: turns.length,
        autoReport: autoProblemReportEnabled(this.context.globalState),
        logs: { available: logsAvailable(logDir, this.coachLog.text()), checked: crashed, errorCount: webviewErrors.length },
        // REQ-STUDIO-DOCTOR — 「진단 결과 첨부」, ticked by default: codes and versions only.
        doctor: { available: !!this.doctor, checked: true },
      } }).then(shown => { if (shown === false) this.problemForm?.finish(null); });
    });
    if (!answer) return true;
    // The seat may have changed while the form was open (another code, a profile that loaded late).
    if (await this.refuseReport()) return true;
    // REQ-STUDIO-DOCTOR — run before the report leaves, so the attachment describes this moment.
    const doctor = answer.includeDoctor && this.doctor ? await this.doctor.run().then(doctorAttachment, () => undefined) : undefined;
    const token = await this.context.secrets.get(TOKEN_KEY);
    const jti = token ? extractJtiUnverified(token) : undefined;
    const body = problemReportBody(answer, {
      diagnostic, recentTurns: turns, reason, requestId: this.lastRequestId, profileId: this.getProfileId(), uiState, doctor,
      logs: { webview_errors: webviewErrors, ...(answer.includeLogs ? await readSessionLogs(logDir, this.coachLog.text()) : {}) },
      metadata: collectReportMetadata(this.context, { requestId: this.lastRequestId, profileId: this.getProfileId(), jtiHash: jti ? await hashJti(jti) : undefined }),
    });
    const proxyUrl = vscode.workspace.getConfiguration("hypeproofChat").get<string>("proxyUrl", "https://api.hypeproof-ai.xyz/v1");
    const frozen = await confirmProblemReport(proxyUrl, body, confirmOutbound);
    if (frozen === null) return true;
    if (await this.refuseReport()) return true; // and once more, right before it leaves
    const result = await postProblemReport(proxyUrl, frozen, token);
    // Sent crash records are not sent again with the next report.
    if (result.ok && webviewErrors.length) await this.context.globalState.update(WEBVIEW_ERRORS_KEY, undefined);
    if (result.ok) void vscode.window.showInformationMessage(reportReceipt(audience, result.reportId));
    else void vscode.window.showWarningMessage(`문제를 보내지 못했어요: ${result.reason}`);
    return true;
  }

  /**
   * Public accessor for the #64 report-problem flow. Returns the most recent
   * request_id we've seen (from a stream error or successful response). Used
   * to auto-attach to bug reports without the user typing it.
   */
  getLastRequestId(): string | undefined {
    return this.lastRequestId;
  }

  /**
   * Public accessor for #64. Returns the cached profile_id if any. Used as
   * an auto-attached field on bug reports.
   */
  getProfileId(): string | undefined {
    return this.cachedProfile?.profile_id;
  }

  /** Trial diagnosis D3 — solo (trial/pass/personal) or classroom wording for host-side copy. */
  getSeatAudience(): SeatAudience {
    return profileAudience(this.cachedProfile);
  }

  /**
   * May this seat save a checkpoint: a decided learner, an adult on the website track, and not in a class activity.
   * The class condition holds until after 24 January 2027 (#5208): a class would meet an offer its material does not mention.
   */
  private checkpointSeat(): boolean {
    if (this.cachedProfile?.activity_kind === "classroom" || activityConnections(this.context)?.current?.kind === "classroom") return false;
    return checkpointApplies(this.cachedProfile, this.decidedSeat !== "learner");
  }

  /** A learner on a seat the Service named a class. An instructor, or a seat whose kind is not known (yet), is not one. */
  private classLearnerSeat(): boolean {
    const p = this.cachedProfile;
    return p?.activity_kind === "classroom" && !p.pass && !ChatPanelProvider.learnerClosed(this);
  }

  /**
   * Is the sign-in of this window a class seat? The Service refuses the profile of a class that is over or has not begun, so
   * the saved activity answers when there is no profile. Undefined: neither knows.
   */
  private classLogin(): boolean | undefined {
    if (ChatPanelProvider.learnerClosed(this)) return false;
    const p = this.cachedProfile, saved = activityConnections(this.context)?.current;
    if (p?.activity_kind) return p.activity_kind === "classroom" && !p.pass;
    return saved ? saved.kind === "classroom" && !saved.pass : undefined;
  }

  /** The class screen this seat sees now: from the last refused message, or from a refused profile. */
  private closedClassShown(): ActivityUnavailable | undefined {
    const saved = this.lastActivityStatus, failure = this.lastProfileFailure, activity = activityConnections(this.context)?.current;
    const shown = saved?.scope === this.turnRequestScope() ? saved.message.activityUnavailable
      : failure && !this.opsHold ? activityFailure(failure, activity ? seatAudience(activity) : profileAudience(this.cachedProfile)) : undefined;
    return classClosedScreen(shown) ? shown : undefined;
  }

  /**
   * REQ-KNOW-68 — '상태 다시 확인' on a class that is not open asks the Service. The screen stays until the Service says yes:
   * a refusal is shown again with its own start time, and no answer is not a yes.
   */
  private classCheck: Promise<void> | undefined;
  private async checkClassAgain(shown: ActivityUnavailable): Promise<void> {
    const connection = activityConnections(this.context)?.current, scope = this.turnRequestScope();
    const token = await this.context.secrets.get(TOKEN_KEY);
    const proxyUrl = connection?.service ?? vscode.workspace.getConfiguration("hypeproofChat").get<string>("proxyUrl", "https://api.hypeproof-ai.xyz/v1");
    const stale = async () => scope !== this.turnRequestScope() || this.connectionChanging || this.hasActiveStream() || await this.context.secrets.get(TOKEN_KEY) !== token;
    const answer = token ? await askSeat(proxyUrl, token, connection?.serverId) : { state: "unknown" as const };
    if (await stale()) return;
    let refusal = answer.state === "refused" ? activityFailure(answer.evidence, "classroom") : null;
    if (answer.state === "open") {
      // The seat's profile was refused with the class: read it again, and let its answer count too.
      if (this.lastProfileFailure || !this.cachedProfile) await this.ensureProfile(true);
      if (await stale()) return;
      const again = this.lastProfileFailure ? activityFailure(this.lastProfileFailure, "classroom") : null;
      if (classClosedScreen(again)) refusal = again;
      else {
        this.lastActivityStatus = undefined;
        await this.loadAccess(true);
        await this.postConfig();
        if (!(await stale())) await this.post({ type: "activityOpen" });
        return;
      }
    }
    if (answer.state === "refused" && !classClosedScreen(refusal)) {
      // Another reason, for example a pause of an open class: its own screen, or its own sentence above the message box.
      const other = refusal ?? { cause: "unknown" as const, audience: "classroom" as const };
      await this.post({ type: "streamError", streamId: "activity", error: answer.friendly, activityUnavailable: other, retry: false });
      await this.loadAccess(true);
      await this.postConfig();
      return;
    }
    const { checked: _before, ...same } = shown;
    const now: ActivityUnavailable = { ...withFiles(refusal ?? same, this.workFolder?.()), checked: { at: Date.now(), reached: !!refusal } };
    const saved = this.lastActivityStatus?.scope === scope ? this.lastActivityStatus.message : undefined;
    await this.post({ ...(saved ?? { type: "streamError" as const, retry: false }), streamId: "activity", error: ACTIVITY_CAUSE_HEADLINE[now.cause], activityUnavailable: now });
    await this.loadAccess(true);
    await this.postConfig();
  }

  /** REQ-STUDIO-PERF-TRACE: instructor, or a resolved non-minor profile (isMinorProfile fails closed on an unknown tier). */
  perfTraceSeatAllowed(): boolean {
    return perfTraceSeatAllowed({ instructor: this._instructorMode.isInstructor, hasProfile: !!this.cachedProfile, minor: !!this.cachedProfile && isMinorProfile(this.cachedProfile) });
  }

  /** REQ-STUDIO-PERF-TRACE: sees every host message before it is posted; set only while extension.ts owns a trace controller. */
  perfTraceObserver: ((msg: HostMessage) => void) | undefined;

  /** CGP-AGENT-D-026: the trace controller's state and its id-bound stop, for the chat panel's pill; set by extension.ts. */
  perfTracePanel: { state: () => { recording: boolean; id: string | null }; stop: (id: unknown) => unknown } | undefined;

  /** CGP-AGENT-D-026: show or hide the panel pill; the controller calls this on every start and stop. */
  postPerfTraceState(state: { recording: boolean; id: string | null }): void {
    // Straight to every chat view, not through post(): no activity or task stamp (the webview would drop it on a
    // task switch), and it is not a turn message, so it must not touch open prompts.
    const msg: HostMessage = { type: "perfTraceState", recording: state.recording === true, id: state.recording === true && typeof state.id === "string" ? state.id : null };
    for (const view of [this.editorChat?.webview, this.view?.webview]) if (view) void Promise.resolve(view.postMessage(msg)).catch(() => undefined);
  }

  /** #278 — is "페이지를 코치에게" allowed for this cohort? Default off (minor-safe). */
  isPageContextEnabled(): boolean {
    return this.cachedProfile?.input?.page_context === true;
  }

  /**
   * #306 — mirror the cohort's browser_session onto the two settings the fork
   * core patch reads (`hypeproof.browser.safeSession` / `.safeAllowlist`). Safe
   * cohorts (minors) get the hardened persist:hp-safe integrated-browser
   * session; every other cohort explicitly clears it, so switching cohorts in
   * one install self-corrects. Best-effort + feature-detecting: on a Studio
   * build without patches/62-hp-safe-session.patch these keys are unregistered
   * and `update` rejects — we swallow it, since there is no hardened session to
   * drive there and the panel must not crash on older builds.
   * REQ-N11 (2026-11-05): written only from a served profile. A failed fetch (no profile) keeps
   * the last served values: writing `false` then would turn a minor seat's persisted fallback
   * into the adult path now that `scripts/patches/core/hps-safe-session.patch` registers the keys.
   */
  private async applyBrowserSafety(profile: ResolvedProfile | null): Promise<void> {
    if (profile) {
      const { safeSession, safeAllowlist } = resolveBrowserSafety(profile);
      const cfg = vscode.workspace.getConfiguration("hypeproof.browser");
      // REQ-N11 (2026-11-07) — the lock first: the core patch follows it while the settings are written.
      const lock = browserSettingsLockFrom(profile, cfg.inspect?.<boolean>("hardenedSessionEnabled")?.defaultValue, Date.now());
      try { await this.context.globalState.update(BROWSER_SETTINGS_LOCK_KEY, lock ?? undefined); } catch { /* best-effort */ }
      try {
        await cfg.update("safeSession", safeSession, vscode.ConfigurationTarget.Global);
        await cfg.update("safeAllowlist", safeAllowlist, vscode.ConfigurationTarget.Global);
      } catch {
        /* setting not registered → build without the core patch; nothing to enforce */
      }
      await this.reassertBrowserSettings();
    }
    // CGP-KNOW-R-021 — the cohort (safe session) and workspace root decide where downloads go.
    await this.downloadWatcher?.reapply();
  }

  /** REQ-STUDIO-SEAT-EXTENSIONS — mark the seat for the editor's window (hps-seat-extensions.patch). No settings file is written. */
  private async markSeatExtensions(closed: boolean): Promise<void> {
    try { if (this.context.globalState.get(SEAT_EXTENSIONS_KEY) !== closed) await this.context.globalState.update(SEAT_EXTENSIONS_KEY, closed); } catch { /* best-effort: the next profile tries again */ }
  }

  /**
   * REQ-N11 (2026-11-05) — keep this seat's served link safety (minor, safe session, allowlist) in
   * extension-owned state, so a minor's link block holds while the profile loads, refetches or the
   * token has expired. Only a served profile writes it.
   */
  private async rememberLinkSafety(profile: ResolvedProfile, token: string): Promise<void> {
    // Not before the instructor check has answered where this computer holds an instructor's credential: it decides then.
    void (async () => { if (this.decidedSeat !== "undecided" || !(await resolveInstructorTokenFromSecrets(this.context.secrets))) await this.markSeatExtensions(!this.instructorSeat && reportInsteadFor(profile) !== null); })().catch(() => undefined);
    const seat = linkSeatKey(token);
    if (!seat) return;
    try { await this.context.globalState.update(SAVED_LINK_SAFETY_KEY, savedLinkSafetyFrom(profile, seat, Date.now())); } catch { /* best-effort */ }
    // REQ-H17 — outlives a disconnect; only the next served profile changes it.
    try { await this.context.globalState.update(LAST_SEAT_CHILD_KEY, profile.minor_cohort === true ? true : undefined); } catch { /* best-effort */ }
    // The menus follow as soon as a profile is served: the start page can stand open with no chat view to publish it (postConfig).
    void (async () => vscode.commands.executeCommand("setContext", "hypeproof-chat.reportInstead", reportInsteadFor(profile) !== null))().catch(() => undefined);
  }
  /**
   * REQ-N11 (Jay 2026-11-07) — put a locked seat's hardened-session settings back to what the served profile set
   * (`browserSettingsReverts`: looser values only; a stricter one stays). No lock (adult seat) → nothing.
   */
  /** REQ-N11 — when this window last wrote each hardened-session setting (`browserSettingsWritable`). */
  private browserSettingsWrites?: Map<string, number>;
  private browserSettingsRecheck?: ReturnType<typeof setTimeout>;
  private async reassertBrowserSettings(): Promise<void> {
    try {
      const lock = browserSettingsLockOf(this.context.globalState.get(BROWSER_SETTINGS_LOCK_KEY));
      if (!lock) return;
      const cfg = vscode.workspace.getConfiguration("hypeproof.browser");
      const reverts = browserSettingsReverts(lock, { hardenedSessionEnabled: cfg.get("hardenedSessionEnabled"), safeSession: cfg.get("safeSession"), safeAllowlist: cfg.get("safeAllowlist") });
      const writes = (this.browserSettingsWrites ??= new Map<string, number>());
      for (const [key, value] of reverts) {
        // Only the allowlist can ping-pong between two windows' locks (the booleans only ever go to true): a list this
        // window wrote under 5 s ago is not rewritten now, and is checked again once the window has passed.
        if (key === "safeAllowlist") {
          const last = writes.get(key);
          if (!browserSettingsWritable(last, Date.now())) {
            if (!this.browserSettingsRecheck) this.browserSettingsRecheck = setTimeout(() => { this.browserSettingsRecheck = undefined; void this.reassertBrowserSettings(); }, BROWSER_SETTINGS_REWRITE_MS - (Date.now() - (last ?? 0)) + 50);
            continue;
          }
          writes.set(key, Date.now());
        }
        try { await cfg.update(key, value, vscode.ConfigurationTarget.Global); } catch { /* not registered → build without the core patch */ }
      }
    } catch { /* best-effort: the core patch reads the same lock */ }
  }
  /** REQ-N11 — sign-out (no credential) or another seat: the saved copy is removed. */
  private async reconcileSavedLinkSafety(): Promise<void> {
    try {
      const seat = linkSeatKey(await this.context.secrets.get(TOKEN_KEY));
      if (savedLinkSafetyStale(this.context.globalState.get(SAVED_LINK_SAFETY_KEY), seat)) await this.context.globalState.update(SAVED_LINK_SAFETY_KEY, undefined);
    } catch { /* best-effort: a copy for another seat is never applied anyway (savedLinkSafetyFor) */ }
  }

  /** #278 Phase 2 — may we attach a page screenshot (image)? Worker enforces the same gate. */
  isImagePasteEnabled(): boolean {
    return this.cachedProfile?.input?.image_paste === true;
  }

  /**
   * #384 — hand the webview an image data URL to attach to the next turn. Used
   * by the "image opened in an editor tab" flow (extension.ts) so dropping a
   * screenshot onto the editor still reaches the coach. The webview downscales
   * + thumbnails it, same path as ⌘V paste. image_paste-gated by the caller.
   */
  attachImageDataUrl(dataUrl: string, name: string): void {
    void this.post({ type: "attachImage", dataUrl, name });
  }

  /**
   * #278 — stash captured browser-page context for the NEXT turn. The DOM text
   * is prepended to the prompt; the screenshot (if present, and if this cohort
   * has image_paste) rides along as an image so the coach can *see* the page
   * too. History keeps the user's clean text.
   */
  attachPageContext(ctx: { url: string; title: string; text: string; imageBase64?: string; textSource?: import("./pageContext").PageTextSource }): void {
    // capturePageContext returns raw JPEG base64 (no data: prefix). Only attach
    // when the cohort allows images — otherwise the worker would drop it anyway.
    this.pendingPageImage =
      ctx.imageBase64 && this.isImagePasteEnabled()
        ? `data:image/jpeg;base64,${ctx.imageBase64}`
        : null;
    // CGP-ART-R-007 — the model gets the page as quoted data, and the learner sees exactly that text.
    const page = buildPageAttachment(ctx, !!this.pendingPageImage);
    this.pendingPageContext = page.modelText;
    this.pendingPageAttachment = page.preview;
    this.removedPage.forget();
    void this.post({ type: "pageAttachment", attachment: page.preview });
    // #308 — announce inline in the chat panel, NOT via a VS Code toast (a toast
    // pauses the integrated browser). The webview clears it on the next send.
    const withShot = !!this.pendingPageImage;
    this.postPageNotice(pageAttachedNotice(this.coachDisplayName(), withShot, page.preview.title || page.preview.url, page.preview.textNote));
  }

  /**
   * kids-quest — a skeleton round ended (`hp:result`). Stash a one-line summary
   * for the NEXT turn so the coach can react in the guest's voice to what the
   * kid actually did, instead of guessing. Same consume-once channel as
   * attachPageContext (#278): history keeps the kid's clean text; only the
   * model sees the prepended line. Retries overwrite — the last round is the
   * one the kid is talking about — but the attempt count is kept so "got it on the
   * 3rd try" is visible to the coach.
   */
  attachQuestResult(result: Record<string, unknown>): void {
    const ok = result.ok === true;
    const attempts = ++this.questAttempts;
    if (ok) this.questAttempts = 0;
    // Spool record: the spool counts n per session (never reset on success, unlike the coach counter);
    // a spool failure must not stop the coach context below.
    try {
      this.spool?.recordQuestResult(result);
    } catch { /* recording is best-effort */ }
    const kv = Object.entries(result)
      .filter(([k]) => k !== "ok")
      .map(([k, v]) => `${k}=${String(v)}`)
      .join(" ");
    this.dropPageAttachment(); // CGP-ART-R-007: this slot now carries something else
    this.pendingPageContext =
      `[게스트 결과] ${ok ? "성공" : "실패"} · ${kv}` +
      (attempts > 1 ? ` · ${attempts}번째 시도` : "") +
      `\n위 결과를 게스트 목소리로 한 줄 반응한 뒤 아이에게 넘겨줘. 결과에 없는 숫자는 지어내지 마.`;
    this.pendingPageImage = null;
    // 2026-08-19 on a real device — the notification copy ("친구가 해봤어요 — 아직")
    // is noise to the child. The child just played it and already knows the result;
    // the guest reacting in the next message is enough. Attached quietly to the next
    // turn only, with no notification.
  }
  /**
   * CGP-CHAT-R-011 — "작업 폴더 파일 붙이기": a picker that starts in the work folder; the choice is
   * re-checked here (inside the folder, no links, no hidden paths, text only, size caps).
   * CGP-KNOW-R-015 passes `chosen` (a path relative to the work folder, or absolute) instead of
   * opening the picker; everything else is the same path. Resolves true when a file was queued.
   */
  private failedAttachmentReads = new Map<string, { scope: string; root: string; file: string; kind: 'text' | 'photo' | 'image'; reason: string; running?: boolean }>();
  private failAttachmentRead(file: string, kind: 'text' | 'photo' | 'image', reason: string, id = randomId()): void {
    this.failedAttachmentReads ??= new Map();
    for (const [key, value] of this.failedAttachmentReads) if (value.scope !== this.turnRequestScope() || value.root !== (this.resolveCoachCwd() ?? '')) this.failedAttachmentReads.delete(key);
    if (this.failedAttachmentReads.size >= 10 && !this.failedAttachmentReads.has(id)) return;
    this.failedAttachmentReads.set(id, { file, kind, root: this.resolveCoachCwd() ?? '', scope: this.turnRequestScope(), reason });
    void this.post({ type: 'attachmentFailure', failure: { id, name: attachmentDisplayName(path.basename(file)), reason } });
  }
  private async repickAttachment(id: string, name: string): Promise<void> {
    const root=this.resolveCoachCwd(), scope=this.turnRequestScope();
    const chosen=await vscode.window.showOpenDialog({canSelectFiles:true,canSelectFolders:false,canSelectMany:false,title:`${attachmentDisplayName(name)} 다시 선택`,openLabel:"이 파일로 다시 시도"});
    if(root!==this.resolveCoachCwd() || scope!==this.turnRequestScope())return;
    if(!chosen?.[0]) {void this.post({type:'attachmentFailure',failure:{id,name:attachmentDisplayName(name),reason:'파일을 선택하지 않았어요. 다시 선택하거나 첨부에서 빼 주세요.'}});return;}
    const file=chosen[0].fsPath, image=!!attachedImageExt(path.basename(file),'');
    const kind=image ? (this.isImageFilesEnabled() ? 'photo' : 'image') : 'text';
    this.failAttachmentRead(file,kind,'파일을 다시 읽는 중이에요.',id);
    await this.retryAttachmentRead(id);
  }
  private async retryAttachmentRead(id: string): Promise<void> {
    const failed = this.failedAttachmentReads.get(id);
    if (!failed || failed.running || failed.root !== (this.resolveCoachCwd() ?? '') || failed.scope !== this.turnRequestScope()) return;
    failed.running = true;
    if (failed.kind === 'text') {
      const ok = await this.attachWorkspaceFile(failed.file, id);
      if (ok) { this.failedAttachmentReads.delete(id); void this.post({ type: 'attachmentFailureResolved', id }); }
    } else {
      await this.attachNativeImageFile(failed.file, failed.kind === 'photo', id);
    }
  }
  /**
   * `voice` (CGP-VOICE-R-009 "보여주기"): the same path for the open editor file; `verify` runs after the
   * read and before queueing, the model text carries the editor revision, and the outcome is reported back.
   */
  private async attachWorkspaceFile(chosen?: string, retryId?: string, voice?: { revision: string; verify(preview: import("./protocol").FileAttachmentPreview): string | null; error?: string; preview?: import("./protocol").FileAttachmentPreview }): Promise<boolean> {
    const profile = this.cachedProfile ? accessProfile(this.cachedProfile, this.accessState?.view?.choices.find(c => c.id === this.accessState?.selected)) : null;
    const refuse = (error: string) => {
      // Voice reports its refusal in the voice panel only; the composer's file chip row stays as it is.
      if (voice) { voice.error = error; return false; }
      if (retryId && chosen) this.failAttachmentRead(chosen, 'text', error, retryId);
      else void this.post({ type: "fileAttachment", attachment: this.pendingFileAttachment?.preview ?? null, error });
      return false;
    };
    if (!fileAttachAllowed(profile, ChatPanelProvider.learnerClosed(this))) {
      if (!voice) await this.postDenialNotice("lesson");
      return refuse(denialCopy({ source: "lesson", feature: "작업 폴더 파일 붙이기" }, "neutral"));
    }
    const root = this.resolveCoachCwd();
    if (!root) return refuse(FILE_REFUSAL_COPY["no-workspace"]);
    // REQ-STUDIO-FOLDER-CONSENT — "AI 안 씀" here: nothing from this folder is queued for the model.
    const noAi = folderNoAiRefusal(this.context, this.cachedProfile, this.folderConsentOpts());
    if (noAi) return refuse(noAi);
    const scope = this.turnRequestScope();
    let file = chosen === undefined ? undefined : path.resolve(root, chosen);
    if (file === undefined) {
      const picked = await vscode.window.showOpenDialog({
        defaultUri: vscode.Uri.file(root), canSelectFiles: true, canSelectFolders: false, canSelectMany: false,
        openLabel: "붙이기", title: "작업 폴더에서 붙일 파일 고르기",
      });
      if (!picked?.[0]) return false;
      // The folder may have changed while the dialog was open.
      if (this.resolveCoachCwd() !== root || this.turnRequestScope() !== scope) return refuse(FILE_REFUSAL_COPY.changed);
      file = picked[0].fsPath;
    }
    const read = readWorkspaceTextFile(root, file);
    if (!read.ok) { if (!voice) this.failAttachmentRead(file, 'text', read.reason, retryId); return refuse(read.reason); }
    const mismatch = voice?.verify(read.preview);
    if (mismatch) return refuse(mismatch);
    const modelText = voice ? withRevision(read.modelText, voice.revision) : read.modelText;
    if (modelText === null) return refuse(FILE_REFUSAL_COPY.unreadable);
    this.pendingFileAttachment = { preview: read.preview, modelText, root };
    if (voice) voice.preview = read.preview;
    this.removedFile.forget();
    void this.post({ type: "fileAttachment", attachment: read.preview });
    return true;
  }
  /**
   * CGP-CHAT-R-029 — 되돌리기 on a removed file chip puts back the exact snapshot the host kept (never
   * content from the webview), once, in the same task, same work folder and with the same gate.
   */
  private async restoreRemovedFile(undoId: unknown): Promise<void> {
    const profile = this.cachedProfile ? accessProfile(this.cachedProfile, this.accessState?.view?.choices.find(c => c.id === this.accessState?.selected)) : null;
    const file = this.pendingFileAttachment ? null : this.removedFile.take(undoId, this.turnRequestScope());
    const restored = !!file && file.root === this.resolveCoachCwd() && fileAttachAllowed(profile, ChatPanelProvider.learnerClosed(this)) && !folderNoAiRefusal(this.context, this.cachedProfile, this.folderConsentOpts());
    if (restored) {
      this.pendingFileAttachment = file;
      void this.post({ type: "fileAttachment", attachment: file.preview });
    }
    await this.post({ type: "removalUndoResult", undoId: validUndoId(undoId) ? undoId : "", restored });
  }
  private pageSnapshot() {
    return this.pendingPageAttachment ? { context: this.pendingPageContext, image: this.pendingPageImage, notice: this.pendingPageNotice, attachment: this.pendingPageAttachment } : null;
  }
  /** CGP-CHAT-R-029 — the same for a removed page chip: its text, screenshot and notice, exactly as they were. */
  private async restoreRemovedPage(undoId: unknown): Promise<void> {
    const kept = this.pendingPageAttachment || this.pendingPageContext ? null : this.removedPage.take(undoId, this.turnRequestScope());
    // The screenshot goes back only while the seat still allows images; without it the page would not be
    // the exact prior state, so nothing is restored.
    const page = kept && (!kept.image || this.isImagePasteEnabled()) ? kept : null;
    if (page) {
      this.pendingPageContext = page.context;
      this.pendingPageImage = page.image;
      this.pendingPageAttachment = page.attachment;
      void this.post({ type: "pageAttachment", attachment: page.attachment });
      if (page.notice) this.postPageNotice(page.notice);
    }
    await this.post({ type: "removalUndoResult", undoId: validUndoId(undoId) ? undoId : "", restored: !!page });
  }
  /**
   * CGP-CHAT-R-029 — a send makes every earlier removal final, whether or not anything is pending and on
   * every send path (fresh send, retry, a send held or refused before its turn starts). Both webviews
   * share this slot, so the other one is told to end its offer too.
   */
  private finalizeRemovals(): void {
    const file = this.removedFile.forget(), page = this.removedPage.forget(), rename = this.renameUndo !== null;
    this.renameUndo = null;
    if (file || page || rename) void this.post({ type: "removalsFinal" });
  }
  /**
   * CGP-KNOW-R-015 — "이 파일에 대해 묻기" (작업 자료 list, explorer context menu): attach that file
   * through attachWorkspaceFile, then move focus to the composer. The draft is left as it is and
   * nothing is sent; a refusal shows under the chip row like a picker refusal.
   */
  async askAboutFile(target: string): Promise<void> {
    if (await this.attachWorkspaceFile(target)) void this.post({ type: "focusInput" });
  }
  // ── CGP-VOICE-R-009 (REQ-CGPV-14) — voice "보여주기": one click attaches one chosen Studio artifact
  // (the open editor file at its revision, or the integrated preview tab) through the existing file
  // and page-context slots. There is no OS screen, window or desktop target (voiceShowThis.ts).
  private showThisLedgerSlot?: ShowThisLedger;
  private get showThisLedger() { return this.showThisLedgerSlot ??= new ShowThisLedger(); }
  private showThisEnv(): ShowThisEnv {
    const instructor = this._instructorMode?.isInstructor === true;
    const profile = this.cachedProfile ? accessProfile(this.cachedProfile, this.accessState?.view?.choices.find(c => c.id === this.accessState?.selected)) : null;
    const doc = vscode.window.activeTextEditor?.document;
    const tab = vscode.window.activeBrowserTab;
    return {
      instructor,
      fileAllowed: fileAttachAllowed(profile, instructor),
      folderRefusal: folderNoAiRefusal(this.context, this.cachedProfile, this.folderConsentOpts()) ?? null,
      root: this.resolveCoachCwd(),
      editor: doc ? { scheme: doc.uri.scheme, fsPath: doc.uri.fsPath, isUntitled: doc.isUntitled, isDirty: doc.isDirty, version: doc.version, text: doc.getText() } : null,
      pageContext: this.isPageContextEnabled(),
      imagePaste: this.isImagePasteEnabled(),
      previewTab: !tab || !(vscode.window.browserTabs ?? []).includes(tab) ? "none" : isOwnPreviewTab(tab.url, this.liveServer?.currentUrl()) ? "own" : "other",
      scope: this.turnRequestScope(),
    };
  }
  // ── Dictation (hps-voice-policy/1). One clip per seat at a time; the audio is an argument and nothing
  // else: no disk, no log line, no state kept after the answer. Metadata (kind, status) is all that leaves.
  private voiceInFlight = false;
  private voiceSeatKey(): string { return seatKeyOf(activityConnections(this.context)?.scope, this.cachedProfile?.profile_id); }
  private async postVoice(source: vscode.Webview | undefined, msg: Extract<HostMessage, { type: "voiceTranscribeResult" | "voiceMicSettingsResult" | "voiceDisclosureState" }>): Promise<void> {
    if (source) { try { await source.postMessage(msg); } catch { /* the panel closed */ } return; }
    await this.post(msg);
  }
  private async voiceTranscribe(msg: Extract<WebviewMessage, { type: "voiceTranscribe" }>, source: vscode.Webview | undefined): Promise<void> {
    const requestId = typeof msg.requestId === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(msg.requestId) ? msg.requestId : "";
    if (!requestId) return;
    const reply = (result: TranscribeResult) => this.postVoice(source, result.ok
      ? { type: "voiceTranscribeResult", requestId, ok: true, text: result.text }
      : { type: "voiceTranscribeResult", requestId, ok: false, kind: result.kind, message: result.message, retry: result.retry });
    if (this.voiceInFlight) { await reply({ ok: false, kind: "busy", message: "지금 다른 받아쓰기가 끝나길 기다리고 있어요. 잠시 뒤에 다시 해 주세요.", retry: false }); return; }
    // Only a seat the Service serves dictation to may send audio, even if a webview asks.
    const served = this.decidedSeat === "learner" ? readServedVoice(this.cachedProfile) : null;
    if (!served?.dictation) { await reply({ ok: false, kind: "class_off", message: "이 수업에서는 쓸 수 없어요", retry: false }); return; }
    const token = await this.context.secrets.get(TOKEN_KEY);
    if (!token) { await reply({ ok: false, kind: "auth", message: "연결이 끊어졌어요. 다시 로그인한 뒤 해 보세요. 글로는 계속 이야기할 수 있어요.", retry: false }); return; }
    const proxyUrl = vscode.workspace.getConfiguration("hypeproofChat").get<string>("proxyUrl", "https://api.hypeproof-ai.xyz/v1");
    this.voiceInFlight = true;
    try {
      // The clip stays in the panel's memory (retry), so agreeing later sends the same words.
      if (aiConsentRequired() && !await ensureAiConsent()) { await reply({ ok: false, kind: "other", message: AI_CONSENT_REFUSED, retry: true }); return; }
      await reply(await transcribeClip({ proxyUrl, token, request: { mime: msg.mime, seconds: msg.seconds, audio: msg.audio } }));
    } finally { this.voiceInFlight = false; }
  }

  private async postShowThis(source: vscode.Webview | undefined, msg: Extract<HostMessage, { type: 'voiceShowThisMenu' | 'voiceShowThisResult' }>): Promise<void> {
    if (!source) { await this.post(msg); return; }
    // A panel this provider does not know still gets an answer, or it would wait on "붙이는 중" forever.
    if (source !== this.editorChat?.webview && source !== this.view?.webview) { await this.post(msg); return; }
    try { await source.postMessage(msg); } catch { /* the panel closed */ }
  }
  private async voiceShowThis(requestId: unknown, target: unknown, source?: vscode.Webview): Promise<void> {
    const result = await runShowThis({ requestId, target }, {
      env: () => this.showThisEnv(),
      attachFile: async (file, revision, verify) => {
        const voice: { revision: string; verify: typeof verify; error?: string; preview?: import("./protocol").FileAttachmentPreview } = { revision, verify };
        const ok = await this.attachWorkspaceFile(file, undefined, voice);
        return ok && voice.preview ? { ok: true as const, preview: voice.preview } : { ok: false as const, error: voice.error ?? SHOW_THIS_COPY.changed };
      },
      capturePreview: async () => {
        const tab = vscode.window.activeBrowserTab;
        if (!tab) throw new Error("열린 미리보기가 없어요. 먼저 미리보기를 열어 주세요.");
        return capturePageContext(tab, () => this.liveServer?.currentUrl());
      },
      queuePage: (ctx) => this.attachPageContext(ctx),
    }, this.showThisLedger);
    if (result) await this.postShowThis(source, { type: "voiceShowThisResult", ...result });
  }
  /** CGP-CHAT-R-018 — one live mention search per requesting panel (sidebar or editor chat). */
  private fileMentionSearches = new Map<vscode.Webview | undefined, { requestId: string; root: string; scope: string; generation: number; files: string[]; source?: vscode.Webview }>();
  private mentionAllowed(): boolean {
    const profile = this.cachedProfile ? accessProfile(this.cachedProfile, this.accessState?.view?.choices.find(c => c.id === this.accessState?.selected)) : null;
    return fileMentionsAllowed(profile, ChatPanelProvider.learnerClosed(this)) && !folderNoAiRefusal(this.context, this.cachedProfile, this.folderConsentOpts());
  }
  private mentionCurrent(search: { requestId: string; root: string; scope: string; generation: number; source?: vscode.Webview }): boolean {
    return this.fileMentionSearches.get(search.source) === search && this.mentionAllowed() && this.resolveCoachCwd() === search.root && this.turnRequestScope() === search.scope && this.profileGeneration === search.generation;
  }
  /** Mention lists and pick results answer only the panel that asked; the other panel never sees them. */
  private async postMention(source: vscode.Webview | undefined, msg: Extract<HostMessage, { type: 'fileMentionResults' | 'fileMentionPicked' }>): Promise<void> {
    if (!source) { await this.post(msg); return; }
    if (source !== this.editorChat?.webview && source !== this.view?.webview) return;
    try { await source.postMessage({ ...msg, activityId: activityConnections(this.context)?.scope, taskId: this.currentTaskStore?.()?.getView().activeTaskId ?? undefined }); } catch { /* the panel closed */ }
  }
  private async searchFileMentions(requestId: string, query: string, source?: vscode.Webview): Promise<void> {
    if (!/^[A-Za-z0-9_.:-]{1,100}$/.test(requestId) || typeof query !== 'string' || query.length > 256) return;
    this.fileMentionSearches.delete(source);
    const root = this.resolveCoachCwd();
    if (!root || !this.mentionAllowed()) { await this.postMention(source, { type: 'fileMentionResults', requestId, files: [], limited: false, error: '현재 작업 폴더의 파일을 붙일 수 없어요.' });return; }
    const search = { requestId, root, scope: this.turnRequestScope(), generation: this.profileGeneration, files: [] as string[], source };
    this.fileMentionSearches.set(source, search);
    try {
      const result = await listMentionFiles(root, query);
      if (!this.mentionCurrent(search)) return;
      search.files = result.files.map(file => file.path);
      await this.postMention(source, { type: 'fileMentionResults', requestId, ...result });
    } catch {
      if (this.mentionCurrent(search)) await this.postMention(source, { type: 'fileMentionResults', requestId, files: [], limited: false, error: '파일 목록을 읽지 못했어요. 작업 폴더를 확인하고 다시 입력해 주세요.' });
    }
  }
  private async pickFileMention(requestId: string, file: string, source?: vscode.Webview): Promise<void> {
    const search = this.fileMentionSearches.get(source);
    const current = !!search && search.requestId === requestId && this.mentionCurrent(search) && search.files.includes(file);
    if (!current) { await this.postMention(source, { type: 'fileMentionPicked', requestId, ok: false });return; }
    this.fileMentionSearches.delete(source);
    const ok = await this.attachWorkspaceFile(file);
    await this.postMention(source, { type: 'fileMentionPicked', requestId, ok });
  }
  /** CGP-CHAT-R-011 — remove the queued file; nothing from it is sent. */
  private clearFileAttachment(): void {
    this.pendingFileAttachment = null;
    this.removedFile.forget();
    void this.post({ type: "fileAttachment", attachment: null });
  }
  /** CGP-CHAT-R-011 — hand the queued file text to the send that is starting, and stop showing it as going out. */
  private takeFileAttachment(): string | null {
    const file = this.pendingFileAttachment;
    this.removedFile.forget(); // CGP-CHAT-R-029 — the turn started: an earlier removal is final, pending or not.
    if (!file) return null;
    this.clearFileAttachment();
    return file.modelText;
  }
  // ── CGP-KNOW-R-003 (REQ-STUDIO-ACTIVITY-MATERIALS) — the activity's 자료 list (activityMaterials.ts).
  // The list is stored per work folder in the extension's storage; the selection is host-owned and
  // bound to the task scope and folder it was made in, and a fresh send takes it once.
  /**
   * `ids`: selected id → its title when selected, so an item that disappears before Send is still named.
   * An item that left the list stays selected (shown as unavailable above the composer) until the learner
   * takes it out: the send is held meanwhile, so nothing the learner chose drops without being named.
   */
  private materialSelection: { scope: string; root: string; ids: Map<string, string> } | null = null;
  private materialTurnIds?: Set<string>;
  /** A watcher on `<root>/자료/`: a file that is deleted or renamed there is named before the next Send. */
  private materialsWatch?: { root: string; dispose(): void };
  private materialsWatchTimer?: ReturnType<typeof setTimeout>;
  /** Same gate as a work-folder file (sdk_tools.read after pass narrowing, never the instructor surface). */
  private materialsAllowed(): boolean {
    const profile = this.cachedProfile ? accessProfile(this.cachedProfile, this.accessState?.view?.choices.find(c => c.id === this.accessState?.selected)) : null;
    return fileAttachAllowed(profile, ChatPanelProvider.learnerClosed(this));
  }
  private watchMaterials(root: string): void {
    if (this.materialsWatch?.root === root) return;
    this.materialsWatch?.dispose();
    this.materialsWatch = undefined;
    const ws = vscode.workspace as Partial<typeof vscode.workspace>;
    if (typeof ws.createFileSystemWatcher !== "function" || typeof vscode.RelativePattern !== "function") return;
    // The folder itself too: a 자료 folder that is removed or renamed takes every file with it.
    const watcher = ws.createFileSystemWatcher(new vscode.RelativePattern(vscode.Uri.file(root), "{자료,자료/*}"));
    const refresh = () => {
      if (this.materialsWatchTimer) clearTimeout(this.materialsWatchTimer);
      this.materialsWatchTimer = setTimeout(() => { this.materialsWatchTimer = undefined; void this.postMaterials(); }, 150);
    };
    const subs = [watcher.onDidCreate(refresh), watcher.onDidDelete(refresh), watcher.onDidChange(refresh)];
    this.materialsWatch = { root, dispose: () => { for (const d of subs) d.dispose(); watcher.dispose(); } };
    this.context?.subscriptions?.push({ dispose: () => this.materialsWatch?.dispose() });
  }
  private async materialsSnapshot(): Promise<{ root: string; file: string; view: MaterialsView; cards: import("./classroomInbox").InboxCard[]; dropped: string[] } | null> {
    const base = this.context?.globalStorageUri?.fsPath;
    const cwd = this.resolveCoachCwd();
    if (!base || !cwd || !this.materialsAllowed()) return null;
    let root: string;
    try { root = await fs.promises.realpath(cwd); } catch { return null; }
    this.watchMaterials(root);
    const file = materialsManifestFile(base, root);
    const cards = this.inboxSource ? (await this.inboxSource.inboxView().catch(() => null))?.cards ?? [] : [];
    let provenance: import("./artifactProvenanceView").ArtifactProvenanceView | null = null;
    try { provenance = await this.provenanceRecorder()?.view(root) ?? null; } catch { provenance = null; }
    const kinds = new Map((provenance?.entries ?? []).map(e => [e.path, e.kind as string]));
    const addedTimes = new Map((provenance?.entries ?? []).map(e => [e.path, e.createdAt]));
    const scope = this.turnRequestScope();
    const own = this.materialSelection;
    // A selection belongs to the task and folder it was made in: another task or folder never shows or sends it.
    let dropped: string[] = [];
    if (own && (own.scope !== scope || own.root !== root)) { dropped = [...own.ids.values()]; this.materialSelection = null; }
    const selected = this.materialSelection?.ids ?? new Map<string, string>();
    const listed = materialsView({ manifest: loadManifest(file), folderFiles: listMaterialFolder(root), provenance: rel => kinds.get(rel), provenanceAddedAt: rel => addedTimes.get(rel), inbox: cards, selected: new Set(selected.keys()), scope, sent: sentMaterialIds(this.getHistory(), this.materialMarks()) });
    const view: MaterialsView = { ...listed, unavailable: unavailableSelected(root, listed, selected) };
    return { root, file, view, cards, dropped };
  }
  private async postMaterials(extra?: { requestId?: string; error?: string; notice?: string }): Promise<void> {
    const snap = await this.materialsSnapshot().catch(() => null);
    const dropped = snap?.dropped.length && !extra?.error ? { error: MATERIALS_COPY.changed } : {};
    await this.post({ type: "materialsState", view: snap?.view ?? null, ...extra, ...dropped });
  }
  /** The refusal for a seat or folder that may not send work-folder content, or null. */
  private materialsRefusal(): string | null {
    if (!this.materialsAllowed()) return denialCopy({ source: "lesson", feature: "자료" }, "neutral");
    if (!this.resolveCoachCwd()) return FILE_REFUSAL_COPY["no-workspace"];
    // REQ-STUDIO-FOLDER-CONSENT — "AI 안 씀": nothing from this folder is queued for the model.
    return folderNoAiRefusal(this.context, this.cachedProfile, this.folderConsentOpts());
  }
  private async addMaterial(requestId: string, url?: string, dropped?: { name: string; size: number; base64: string }): Promise<void> {
    const refusal = this.materialsRefusal();
    if (refusal) { await this.postMaterials({ requestId, error: refusal }); return; }
    const snap = await this.materialsSnapshot();
    if (!snap) { await this.postMaterials({ requestId, error: FILE_REFUSAL_COPY["no-workspace"] }); return; }
    const scope = this.turnRequestScope();
    // A full list refuses a file before anything is copied, so no unlisted copy is left in 자료/.
    if (url === undefined && "full" in withLearnerItem(loadManifest(snap.file), { kind: "file", ref: "\u0000" }, Date.now(), listMaterialFolder(snap.root))) { await this.postMaterials({ requestId, error: MATERIALS_COPY.tooManyItems }); return; }
    let item: { kind: "file" | "url"; ref: string; title: string };
    if (url !== undefined) {
      const checked = checkMaterialUrl(url);
      if (!checked.ok) { await this.postMaterials({ requestId, error: checked.reason }); return; }
      item = { kind: "url", ref: checked.url, title: checked.host };
    } else if (dropped) {
      // #2641 — a drop on the open 자료 panel: the picker's checks on the bytes, then the same list.
      const added = addMaterialDrop(snap.root, dropped);
      if (!added.ok) { await this.postMaterials({ requestId, error: added.reason }); return; }
      noteHostWrite([{ absPath: path.join(snap.root, ...added.rel.split("/")), data: added.bytes }], "learner_upload");
      item = { kind: "file", ref: added.rel, title: added.rel.slice(added.rel.indexOf("/") + 1) };
    } else {
      const picked = await vscode.window.showOpenDialog({ canSelectFiles: true, canSelectFolders: false, canSelectMany: false, openLabel: "자료에 넣기", title: "자료에 넣을 파일 고르기" });
      if (!picked?.[0]) { await this.postMaterials({ requestId }); return; }
      // The folder or task may have changed while the dialog was open.
      if (this.turnRequestScope() !== scope || (await fs.promises.realpath(this.resolveCoachCwd() ?? "").catch(() => "")) !== snap.root) { await this.postMaterials({ requestId, error: MATERIALS_COPY.changed }); return; }
      const added = addMaterialFile(snap.root, picked[0].fsPath);
      if (!added.ok) { await this.postMaterials({ requestId, error: added.reason }); return; }
      // REQ-STUDIO-ARTIFACT-PROVENANCE — the copy is the learner's upload.
      if (added.copied) noteHostWrite([{ absPath: path.join(snap.root, ...added.rel.split("/")), data: added.bytes }], "learner_upload");
      item = { kind: "file", ref: added.rel, title: added.rel.slice(added.rel.indexOf("/") + 1) };
    }
    const next = withLearnerItem(loadManifest(snap.file), item, Date.now(), listMaterialFolder(snap.root));
    if ("full" in next) { await this.postMaterials({ requestId, error: MATERIALS_COPY.tooManyItems }); return; }
    try { saveManifest(snap.file, next.manifest); } catch { await this.postMaterials({ requestId, error: FILE_REFUSAL_COPY.unreadable }); return; }
    await this.postMaterials({ requestId, notice: MATERIALS_COPY.added(item.title) });
  }
  private async selectMaterial(msg: { requestId: string; scope: string; id: string; selected: boolean }): Promise<void> {
    const refusal = msg.selected ? this.materialsRefusal() : null;
    if (refusal) { await this.postMaterials({ requestId: msg.requestId, error: refusal }); return; }
    const snap = await this.materialsSnapshot();
    if (!snap || snap.view.scope !== msg.scope) { await this.postMaterials({ requestId: msg.requestId, error: MATERIALS_COPY.changed }); return; }
    // Taking out an unavailable item is how the learner agrees to send without it.
    if (!msg.selected && this.materialSelection?.ids.has(msg.id)) { this.materialSelection.ids.delete(msg.id); await this.postMaterials({ requestId: msg.requestId }); return; }
    if (!snap.view.items.some(i => i.id === msg.id)) { await this.postMaterials({ requestId: msg.requestId, error: MATERIALS_COPY.gone }); return; }
    // AE-02: a material taken out of the conversation is put back first; it is never selected while out.
    if (msg.selected && snap.view.items.find(i => i.id === msg.id)?.excluded) { await this.postMaterials({ requestId: msg.requestId, error: CONTEXT_EXCLUSION_COPY.excludedSelect }); return; }
    const own = this.materialSelection ??= { scope: snap.view.scope, root: snap.root, ids: new Map() };
    if (msg.selected && !own.ids.has(msg.id) && own.ids.size >= MATERIALS_MAX_SELECTED) { await this.postMaterials({ requestId: msg.requestId, error: MATERIALS_COPY.tooManySelected }); return; }
    if (msg.selected) own.ids.set(msg.id, snap.view.items.find(i => i.id === msg.id)!.title); else own.ids.delete(msg.id);
    await this.postMaterials({ requestId: msg.requestId });
  }
  private async removeMaterial(msg: { requestId: string; scope: string; id: string }): Promise<void> {
    const snap = await this.materialsSnapshot();
    if (!snap || snap.view.scope !== msg.scope) { await this.postMaterials({ requestId: msg.requestId, error: MATERIALS_COPY.changed }); return; }
    if (!snap.view.items.some(i => i.id === msg.id)) { await this.postMaterials({ requestId: msg.requestId, error: MATERIALS_COPY.gone }); return; }
    // withoutItem is the one place that decides what may be removed: an instructor item never.
    const next = withoutItem(loadManifest(snap.file), msg.id);
    if ("refused" in next) { await this.postMaterials({ requestId: msg.requestId, error: next.refused === "instructor" ? MATERIALS_COPY.notRemovable : MATERIALS_COPY.gone }); return; }
    try { saveManifest(snap.file, next.manifest); } catch { await this.postMaterials({ requestId: msg.requestId, error: FILE_REFUSAL_COPY.unreadable }); return; }
    this.materialSelection?.ids.delete(msg.id);
    await this.postMaterials({ requestId: msg.requestId, notice: next.kind === "file" ? MATERIALS_COPY.removed(next.title) : MATERIALS_COPY.removedUrl(next.title) });
  }
  /**
   * AE-02 / AE-41 (#555) — take a sent text material out of the conversation (`excluded: true`) or put it back. Only an item the
   * view offers as excludable, in this folder's list; the choice is stored with the folder's material list, so another
   * activity's is untouched and it survives a reopen. Taking one out also drops it from the next message's selection.
   */
  private async excludeMaterial(msg: { requestId: string; scope: string; id: string; excluded: boolean }): Promise<void> {
    const snap = await this.materialsSnapshot();
    if (!snap || snap.view.scope !== msg.scope) { await this.postMaterials({ requestId: msg.requestId, error: MATERIALS_COPY.changed }); return; }
    const item = snap.view.items.find(i => i.id === msg.id);
    if (!item) { await this.postMaterials({ requestId: msg.requestId, error: MATERIALS_COPY.gone }); return; }
    if (!item.excludable) { await this.postMaterials({ requestId: msg.requestId }); return; }
    const manifest = loadManifest(snap.file);
    try { saveManifest(snap.file, { ...manifest, excluded: withExclusion(manifest.excluded, msg.id, msg.excluded) }); } catch { await this.postMaterials({ requestId: msg.requestId, error: FILE_REFUSAL_COPY.unreadable }); return; }
    if (msg.excluded) this.materialSelection?.ids.delete(msg.id);
    await this.postMaterials({ requestId: msg.requestId, ...(msg.excluded ? { notice: CONTEXT_EXCLUSION_COPY.excludedNote } : {}) });
  }
  /** AE-41 — the rebuilt context after a cut: the fixed head, the learner's confirmed goal and the kept materials, read again. */
  private async rebuiltExclusionContext(profile: ResolvedProfile | null | undefined, kept: string[]): Promise<string> {
    const goal = learnerGoalText(goalViewOf(profile?.lesson, activityConnections(this.context)?.current?.id ?? null, this.context.workspaceState.get<unknown>(STUDENT_GOAL_KEY)));
    const snap = kept.length && this.materialsAllowed() ? await this.materialsSnapshot().catch(() => null) : null;
    const text = snap ? selectedMaterialsText(snap.root, snap.view, new Set(kept), snap.cards).text : null;
    return rebuiltContext(goal, text);
  }
  /** AE-02 — the material ids taken out of the conversation for the current work folder (empty when there is no list). */
  private excludedMaterials(): Set<string> {
    const base = this.context?.globalStorageUri?.fsPath, cwd = this.resolveCoachCwd();
    if (!base || !cwd) return new Set();
    let root = "";
    try { root = fs.realpathSync(cwd); } catch { return new Set(); }
    return new Set(loadManifest(materialsManifestFile(base, root)).excluded ?? []);
  }
  /**
   * Part of a fresh send's preflight, before anything of the turn is consumed. The selection must be
   * this task's and folder's, and every selected item readable now; otherwise the send is held (the
   * draft goes back, the items are named) and nothing is sent. Returns the items read now, which the
   * model turn takes once (`takeMaterials`). Nothing unselected is read; a seat without the gate or a
   * folder set to "AI 안 씀" reads nothing here (REQ-STUDIO-FOLDER-CONSENT holds that turn itself).
   */
  private async prepareMaterials(): Promise<{ own: NonNullable<ChatPanelProvider["materialSelection"]>; key: string; text: string | null; sent: string[] } | null> {
    const own = this.materialSelection;
    if (!own || own.ids.size === 0 || this.materialsRefusal()) return null;
    const root = await fs.promises.realpath(this.resolveCoachCwd() ?? "").catch(() => "");
    if (own.scope !== this.turnRequestScope() || own.root !== root) {
      const titles = [...own.ids.values()];
      this.materialSelection = null;
      await this.postMaterials({ error: MATERIALS_COPY.heldChanged(titles) });
      throw new ActivityConnectionError(MATERIALS_COPY.heldChanged(titles));
    }
    const snap = await this.materialsSnapshot();
    if (!snap) return null;
    const out = selectedMaterialsText(snap.root, snap.view, new Set(own.ids.keys()), snap.cards);
    const blocked = [...new Set([...(snap.view.unavailable ?? []).map(u => u.title), ...out.skipped])];
    if (blocked.length) {
      await this.post({ type: "materialsState", view: snap.view, error: MATERIALS_COPY.held(blocked) });
      throw new ActivityConnectionError(MATERIALS_COPY.held(blocked));
    }
    return { own, key: [...own.ids.keys()].join("\n"), text: out.text, sent: out.sent };
  }
  /**
   * The model turn takes the prepared selection once and clears it, whether or not it goes (a later
   * refusal in the send does not restore it). It goes only when it is still the selection that was
   * checked, on the same task and folder, and the seat still has the gate; otherwise it is named.
   */
  private async takeMaterials(prepared: Awaited<ReturnType<ChatPanelProvider["prepareMaterials"]>>, allowed: boolean): Promise<{ text: string; sent: string[] } | null> {
    const own = this.materialSelection;
    if (!own) return null;
    this.materialSelection = null;
    const root = await fs.promises.realpath(this.resolveCoachCwd() ?? "").catch(() => "");
    const same = prepared && prepared.own === own && prepared.key === [...own.ids.keys()].join("\n") && own.scope === this.turnRequestScope() && own.root === root;
    if (same && allowed) { await this.postMaterials(); return prepared.text ? { text: prepared.text, sent: prepared.sent } : null; }
    await this.postMaterials(own.ids.size ? { error: MATERIALS_COPY.skipped([...own.ids.values()]) } : undefined);
    return null;
  }
  /** CGP-ART-R-007 — remove queued page text, screenshot and notice; nothing from the page is sent. */
  private clearPageAttachment(): void {
    this.removedPage.forget();
    if (!this.pendingPageAttachment) return;
    this.pendingPageContext = null;
    this.pendingPageImage = null;
    this.pendingPageNotice = null; this.pendingPageNoticeAction = undefined;
    void this.post({ type: "pageAttached", label: "" });
    this.dropPageAttachment();
  }
  /** CGP-ART-R-007 — the queued page text is replaced or gone; stop showing it as going out. */
  private dropPageAttachment(): void {
    this.removedPage.forget();
    if (!this.pendingPageAttachment) return;
    this.pendingPageAttachment = null;
    void this.post({ type: "pageAttachment", attachment: null });
  }
  /** Rounds since the last success (a success resets it). */
  private questAttempts = 0;
  /** JSON of the last pulled `__hpLast` — so a round is folded in once. */
  private lastPulledQuestResult = "";

  /**
   * kids-quest, live_server path — the skeleton runs in the native browser tab
   * (no parent window, so `hp:result` postMessage has nowhere to go). Every
   * skeleton also leaves the last round on `window.__hpLast`; pull it over CDP
   * right before a turn goes out. Cheap (one Runtime.evaluate) and pull-based,
   * so "됐어?" always sees the freshest round. Silent on any failure — a
   * missing result just means the coach says "한번 해보고 알려주세요".
   */
  private async pullQuestResultFromPreview(): Promise<void> {
    if (this.cachedProfile?.game?.template_tier !== "kids-quest") return;
    const tabs = vscode.window.browserTabs ?? [];
    const tab =
      this.mcpBrowser?.currentTab() ??
      tabs.find((t) => /^https?:\/\/(127\.0\.0\.1|localhost)[:/]/i.test(t.url ?? "")) ??
      vscode.window.activeBrowserTab;
    if (!tab) return;
    let json = "";
    try {
      const session = await CdpSession.attach(tab);
      try {
        const res = await session.send(
          "Runtime.evaluate",
          { expression: "JSON.stringify(window.__hpLast || null)", returnByValue: true },
          3_000,
        );
        json = typeof res?.result?.value === "string" ? res.result.value : "";
      } finally {
        await session.close();
      }
    } catch {
      return;
    }
    if (!json || json === "null" || json === this.lastPulledQuestResult) return;
    this.lastPulledQuestResult = json;
    let parsed: unknown;
    try { parsed = JSON.parse(json); } catch { return; }
    this.attachQuestResult(sanitizeQuestResult(parsed));
  }

  /**
   * #308 — show an inline notice line in the chat panel (toast replacement;
   * a visible toast pauses the integrated browser). The label is stashed in
   * pendingPageNotice and flushed on webview "ready", because at call time the
   * view may not exist yet (attachPageContext runs before panel.focus) or may
   * be recreated later (WebviewView has no retainContextWhenHidden). Posting
   * is idempotent: the webview reducer replaces pageNotice, never appends.
   */
  postPageNotice(label: string, source?: import("./denialSource").DenialSource, action?: import("./protocol").PageNoticeAction): void {
    if (source) { void this.postDenialNotice(source); return; }
    this.pendingPageNotice = label;
    this.pendingPageNoticeAction = action;
    void this.post(action ? { type: "pageAttached", label, action } : { type: "pageAttached", label });
  }
  private pendingPageNoticeAction: import("./protocol").PageNoticeAction | undefined;

  private denialWrites?: Promise<void>;

  /** Capture the destination before awaiting disk IO; a later task switch must not receive this row. */
  private postDenialNotice(source: import("./denialSource").DenialSource): Promise<void> {
    const store = this.currentTaskStore?.();
    const taskId = store?.getView().activeTaskId ?? undefined;
    const activityId = activityConnections(this.context)?.scope;
    const historyKey = this.historyKey();
    const id = `denial-${randomId()}`;
    const label = denialNoticeLabel(denialNotice(source, this.getSeatAudience() === 'classroom'));
    const message: ChatMessage = { id, role: 'tool', content: '', createdAt: Date.now(), tool: { icon: '🔒', label, state: 'error' } };
    const write = async () => {
      if (store) {
        if (!taskId) throw Error('missing task');
        await store.appendDenial(taskId, message);
      } else {
        const current = this.context.workspaceState.get<ChatMessage[]>(historyKey, []);
        await this.context.workspaceState.update(historyKey, clampTimeline([...current, message], HISTORY_MAX));
      }
      if (this.historyKey() !== historyKey || activityConnections(this.context)?.scope !== activityId || this.currentTaskStore?.()?.getView().activeTaskId !== taskId) return;
      await this.post({ type: 'denialNotice', id, label, at: message.createdAt, activityId, taskId });
    };
    const operation = (this.denialWrites ?? Promise.resolve()).then(write);
    this.denialWrites = operation.catch(async () => {
      if (this.historyKey() === historyKey && activityConnections(this.context)?.scope === activityId && this.currentTaskStore?.()?.getView().activeTaskId === taskId)
        await this.post({ type: 'taskWorkspaceError', error: '차단 안내를 대화에 저장하지 못했어요. 다시 시도해 주세요.', historySaveFailed: true });
    });
    return this.denialWrites;
  }

  // ── Browser downloads (CGP-KNOW-R-021, REQ-STUDIO-BROWSER-DOWNLOADS) ─────────

  private downloadWatcher?: BrowserDownloadWatcher<vscode.BrowserTab, DownloadDestination>;

  /**
   * Every integrated browser tab gets a CDP session that sends downloads to the activity's
   * `downloads/` folder (or denies them for a safe-session cohort / without a workspace) and
   * reports how each one ended as a line in the chat timeline. Nothing is opened afterwards.
   */
  private registerBrowserDownloads(context: vscode.ExtensionContext): void {
    if (!vscode.window.onDidOpenBrowserTab) return; // build without the `browser` proposal
    const watcher = new BrowserDownloadWatcher<vscode.BrowserTab, DownloadDestination>({
      policy: () => this.browserDownloadPolicy(),
      capture: () => this.downloadDestination(),
      notify: (notice, dest) => { void this.postDownloadNotice(notice, dest); },
      isOpen: (tab) => (vscode.window.browserTabs ?? []).includes(tab),
    });
    this.downloadWatcher = watcher;
    for (const tab of vscode.window.browserTabs ?? []) void watcher.watch(tab);
    const subs = [
      vscode.window.onDidOpenBrowserTab((tab) => { void watcher.watch(tab); }),
      vscode.window.onDidCloseBrowserTab?.((tab) => { void watcher.unwatch(tab); }),
      vscode.workspace.onDidChangeWorkspaceFolders?.(() => { void watcher.reapply(); }),
    ];
    for (const d of subs) if (d) context.subscriptions.push(d);
    context.subscriptions.push({ dispose: () => { void watcher.dispose(); } });
  }

  /**
   * Safe-session cohorts get no downloads. Without a loaded profile the cohort is unknown and
   * downloads are denied too: the persisted safeSession setting is not used here, because
   * applyBrowserSafety(null) writes `false` to it when a profile fetch fails.
   */
  private browserDownloadPolicy() {
    const safeSession = sessionForCohort(cohortOfProfile(this.cachedProfile)) === SAFE_PARTITION;
    return downloadPolicy({ profileKnown: !!this.cachedProfile, safeSession, workspaceRoot: this.resolveCoachCwd() });
  }

  private downloadDestination(): DownloadDestination {
    const store = this.currentTaskStore?.();
    return { store, taskId: store?.getView().activeTaskId ?? undefined, activityId: activityConnections(this.context)?.scope, historyKey: this.historyKey() };
  }

  /**
   * Same delivery as a denial notice: persisted in the task where the download began, posted only if it is still open.
   * CGP-KNOW-D-021: a running line is posted only (never stored) under the id its final line will take, so the
   * webview replaces it in place; a reload or a task switch drops it until the final line arrives.
   */
  private postDownloadNotice(notice: DownloadNotice, dest: DownloadDestination): Promise<void> {
    const id = this.downloadLineId(notice);
    const createdAt = Date.now();
    const sameView = () => this.historyKey() === dest.historyKey && activityConnections(this.context)?.scope === dest.activityId && this.currentTaskStore?.()?.getView().activeTaskId === dest.taskId;
    if (notice.state === 'running') {
      const show = async () => { if (sameView()) await this.post({ type: 'downloadNotice', id, icon: '📄', label: notice.label, state: 'running', at: createdAt }); };
      this.downloadWrites = (this.downloadWrites ?? Promise.resolve()).then(show).catch(() => undefined);
      return this.downloadWrites;
    }
    const message: ChatMessage = { id, role: 'tool', content: '', createdAt, tool: { icon: '📄', label: notice.label, state: notice.state } };
    const write = async () => {
      if (dest.store) {
        if (!dest.taskId) throw Error('missing task');
        await dest.store.appendDownloadNotice(dest.taskId, message);
      } else {
        const current = this.context.workspaceState.get<ChatMessage[]>(dest.historyKey, []);
        await this.context.workspaceState.update(dest.historyKey, clampTimeline([...current, message], HISTORY_MAX));
      }
      if (!sameView()) return;
      await this.post({ type: 'downloadNotice', id, icon: '📄', label: notice.label, state: notice.state, at: message.createdAt });
    };
    const operation = (this.downloadWrites ?? Promise.resolve()).then(write);
    this.downloadWrites = operation.catch(async () => {
      if (this.historyKey() === dest.historyKey && activityConnections(this.context)?.scope === dest.activityId && this.currentTaskStore?.()?.getView().activeTaskId === dest.taskId)
        await this.post({ type: 'taskWorkspaceError', error: '다운로드 안내를 대화에 저장하지 못했어요. downloads 폴더를 확인해 주세요.', historySaveFailed: true });
    });
    return this.downloadWrites;
  }

  private downloadWrites?: Promise<void>;
  /** CGP-KNOW-D-021 — the row id of each download still running (its key from the tracker), bounded. */
  private downloadLineIds = new Map<string, string>();

  private downloadLineId(notice: DownloadNotice): string {
    const ids = (this.downloadLineIds ??= new Map());
    const key = notice.key;
    const id = (key && ids.get(key)) || `download-${randomId()}`;
    if (key && notice.state === 'running') {
      ids.set(key, id);
      while (ids.size > 64) ids.delete(ids.keys().next().value as string);
    } else if (key) ids.delete(key);
    return id;
  }

  /**
   * CGP-KNOW-D-021 — 열기 opens the downloaded file in a Studio editor tab (never the OS default app, never run);
   * 폴더에서 보기 shows it in the OS file manager. Only a stored "다운로드 완료" line of the open task counts, and
   * the file is re-checked against the folder in force now (browserDownloads resolveDownloadedFile).
   */
  private async handleDownloadLineAction(msg: { id?: unknown; action?: unknown }): Promise<void> {
    const id = msg.id, action = msg.action;
    if (typeof id !== 'string' || !id.startsWith('download-') || id.length > 80 || (action !== 'open' && action !== 'reveal')) return;
    const line = this.getHistory().find((m) => m.id === id && m.role === 'tool' && m.tool?.state === 'done');
    if (!line?.tool) return;
    const file = resolveDownloadedFile(this.browserDownloadPolicy(), line.tool.label);
    if (!file.ok) {
      await this.post({ type: 'downloadLineNotice', id, notice: file.cause === 'denied' ? DOWNLOAD_ACTION_COPY.denied : DOWNLOAD_ACTION_COPY.missing });
      return;
    }
    await this.post({ type: 'downloadLineNotice', id, notice: null });
    try {
      await vscode.commands.executeCommand(action === 'open' ? 'vscode.open' : 'revealFileInOS', vscode.Uri.file(file.abs));
    } catch { /* the press passed the check; a failed open adds no claim */ }
  }

  // ── Curriculum Runtime (cr-browser, #1391) ────────────────────────────────

  /** Is the CR switch on for the served profile (CR-02)? Re-read at every use. */
  isCurriculumRuntimeEnabled(): boolean {
    return isCurriculumRuntimeEnabled(this.cachedProfile);
  }

  /**
   * CR hooks for the coach's BrowserControl. The switch is read on every tool call, the
   * allowed origin is the live server's (CR-11), and the artifact version is computed
   * from the served root (CR-10, recon R4).
   */
  private crBrowserOptions(): CrBrowserOptions {
    return {
      enabled: () => this.isCurriculumRuntimeEnabled(),
      // CR-11 — the live preview, plus the published test origin of the student's own Project (cr-publish).
      allowedOrigins: () => crAllowedOrigins(this.liveServer.currentUrl(), this.publishSession.publishedOrigins()),
      // CGP-ART-R-017 — the page half of CR-68 is on: 따라 보기 pauses (no scroll, no toggle, input not the learner's).
      onIndicator: (visible: boolean) => this.liveServer.setAutomation?.("browser", visible),
      artifactVersion: async (url: string) => {
        // cr-publish — a page on the Project's published test origin is the version its link pins.
        const published = this.publishSession.publishedArtifactVersion(url);
        if (published) return published;
        const root = this.liveServer.currentRoot();
        if (!root) throw new Error("미리보기 서버가 꺼져 있어요");
        const u = new URL(url);
        // CR-10 — only a page served from the student's own root has a version; an
        // external page whose path collides with a local file is not that file.
        const base = this.liveServer.currentUrl();
        if (!base || u.origin !== new URL(base).origin) throw new Error(`미리보기 주소가 아니에요: ${u.origin}`);
        const entry = u.pathname === "/__hp_viewport" ? (u.searchParams.get("path") || "/") : u.pathname;
        return artifactVersionFor(root, entry.split(/[?#]/)[0] || "/");
      },
    };
  }

  /**
   * CR-09 — the student picks an element in the Experiment Browser and asks about it.
   *
   * Re-checks the served switch (a command runs without its menu), reveals the pinned
   * preview tab and refuses with a reason when the editor tab state does not show it as
   * the visible tab of its group (recon R2: a covered tab loses the first pick, and page
   * visibility cannot tell). Never waits silently.
   */
  async pickElement(kind: "element" | "rectangle" = "element"): Promise<void> {
    if (!this.isCurriculumRuntimeEnabled()) {
      this.postPageNotice(lessonFeatureOff("요소 고르기", this.getSeatAudience()), "lesson");
      return;
    }
    // CGP-ART-R-001 — a rectangle exists only in the annotation batch (flag on).
    if (kind === "rectangle" && !this.annotationFlag()) return;
    // The switch above already requires a web-app workshop tier; age does not decide it (2026-10-05).
    if (!this.cachedProfile) {
      // No served profile yet: the app cannot tell which setting applies (source unknown).
      this.postPageNotice(denialCopy({ source: "unknown", feature: "요소 고르기", reason: "수업 정보를 아직 받지 못했어요" }, this.getSeatAudience()), "unknown");
      return;
    }
    if (this.annotationFlag() && (!this.isImagePasteEnabled() || !this.annotationRuntimeAvailable())) {
      this.postPageNotice("이 수업에서는 화면 표시를 보낼 수 없어요.");
      return;
    }
    this.syncAnnotationScope();
    if (this.annotationFlag() && this.annotationBatch.size >= ANNOTATION_LIMIT) { this.postPageNotice("표시는 10개까지 모을 수 있어요."); return; }
    if (this.pickInProgress) {
      this.postPageNotice("이미 요소를 고르는 중이에요. 미리보기에서 요소를 클릭하세요.");
      return;
    }
    this.pickInProgress = true;
    try {
      await this.pickElementOnce(kind);
    } finally {
      this.pickInProgress = false;
    }
  }

  private async pickElementOnce(kind: "element" | "rectangle"): Promise<void> {
    const base = this.liveServer.currentUrl();
    const previewOrigin = (() => {
      try {
        return base ? new URL(base).origin : null;
      } catch {
        return null;
      }
    })();
    const pinned = this.mcpBrowser?.currentTab();
    const onPreview = (t: vscode.BrowserTab | undefined) => {
      try {
        return !!t?.url && !!previewOrigin && new URL(t.url).origin === previewOrigin;
      } catch {
        return false;
      }
    };
    const tab = onPreview(pinned) ? pinned : this.coachBrowserTabs().find((t) => onPreview(t));
    if (!tab) {
      this.postPageNotice("먼저 미리보기를 연 뒤에 요소를 고를 수 있어요.");
      return;
    }
    this.mcpBrowser ??= new BrowserControl(this.crBrowserOptions());
    this.mcpBrowser.setTargetTab(tab);
    await this.revealBrowserTab(tab);
    const coverage = browserTabCoverage(
      (vscode.window.tabGroups?.all ?? []).map((g) => ({
        tabs: g.tabs.map((t, i) => ({ index: i, label: t.label, inputIsUndefined: t.input === undefined, isActive: t.isActive })),
      })),
      tab.title,
    );
    if (coverage !== "visible") {
      this.postPageNotice(
        coverage === "covered"
          ? "미리보기 탭이 다른 탭에 가려져 있어요. 미리보기 탭을 눌러 앞으로 가져온 뒤 다시 골라 주세요."
          : "어느 탭이 미리보기인지 확실하지 않아 요소 고르기를 시작하지 않았어요. 미리보기 탭을 눌러 앞으로 가져온 뒤 다시 골라 주세요.",
      );
      return;
    }
    this.postPageNotice(kind === 'element' ? "미리보기에서 물어볼 요소를 클릭하세요." : "미리보기에서 영역을 끌어서 골라 주세요. Escape로 취소해요.");
    const scope = this.annotationScope();
    const batchEnabled = this.annotationFlag();
    if (!batchEnabled) {
      // Flag off: the shipped CR-09 single pick, unchanged.
      let ctx: ElementContext;
      try {
        ctx = await this.mcpBrowser.pickElement({ root: this.liveServer.currentRoot() ?? null });
      } catch (err) {
        this.postPageNotice(`요소를 가져오지 못했어요: ${err instanceof Error ? err.message : String(err)}`);
        return;
      }
      this.attachElementContext(ctx);
      await vscode.commands.executeCommand("hypeproof-chat.panel.focus");
      return;
    }
    try {
      const captured = kind === 'element'
        ? await this.mcpBrowser.pickElement({ root: this.liveServer.currentRoot() ?? null }).then(ctx => ({ contexts: [ctx], crop: ctx.crop }))
        : await this.mcpBrowser.pickRectangle(this.liveServer.currentRoot() ?? null);
      if (scope !== this.annotationScope() || !this.annotationsAllowed()) return;
      const identity = await this.mcpBrowser.annotationIdentity();
      if (captured.contexts.some(c => c.documentGeneration !== identity.generation || c.artifact.id !== identity.artifactId)) throw new Error("화면이 바뀌었어요. 다시 골라 주세요.");
      const a = this.annotationBatch.add(kind, captured.contexts, captured.crop);
      const annotationTab = this.mcpBrowser.currentTab();
      if (annotationTab) (this.annotationPreviewTabs ??= new Map()).set(annotationTab, scope);
      await this.mcpBrowser.annotationMarker(a.number, a.crop!.clip, { comment: a.comment, kind, documentGeneration: a.contexts[0].documentGeneration, ...(kind === 'element' ? { backendNodeId: a.contexts[0].backendNodeId } : {}) });
      this.postAnnotations();
      await vscode.commands.executeCommand("hypeproof-chat.panel.focus");
    } catch (err) {
      this.postPageNotice(`표시를 가져오지 못했어요: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  /**
   * CR-10 — the Experiment Browser results stored on this seat's record, read back and
   * labelled with the version they were taken against: "현재 버전" when the page's files
   * are still at that version, "이전 버전" when they changed since, "버전 확인 안 됨" when
   * the preview is off. A result whose screenshot bytes are stored can be attached to the
   * next message, with a line saying which version it shows.
   */
  async showBrowserResults(): Promise<void> {
    if (!this.isCurriculumRuntimeEnabled()) {
      this.postPageNotice("지금 수업에서는 실험 브라우저 기록을 볼 수 없어요.");
      return;
    }
    const token = await this.context.secrets.get(TOKEN_KEY);
    const proxy = vscode.workspace.getConfiguration('hypeproofChat').get<string>('proxyUrl','https://api.hypeproof-ai.xyz/v1');
    const recorder = this.nativeObservation ?? await this.prepareObservation(proxy, token, await this.ensureProfile());
    const events = recorder?.snapshot().events ?? [];
    const root = this.liveServer.currentRoot();
    const current = new Map<string, string | null>();
    for (const entry of crResultEntries(events)) {
      try {
        current.set(entry, root ? (await artifactVersionFor(root, '/' + entry)).id : null);
      } catch {
        current.set(entry, null);
      }
    }
    const items = crResultHistory(events, (entry) => current.get(entry) ?? null);
    // What the record holds, so stored screenshots are never invisible (MC-27).
    const owner = crBytesOwner(token);
    const stored = await this.crStoredCount(owner);
    const menu = crResultsMenu({ items, stored });
    if (menu.notice) {
      this.postPageNotice(menu.notice);
      return;
    }
    type Pick = vscode.QuickPickItem & { item?: (typeof items)[number]; clear?: true };
    const rows: Pick[] = menu.rows.map((r): Pick =>
      r.kind === "separator" ? { label: "", kind: vscode.QuickPickItemKind.Separator }
      : r.kind === "clear" ? { label: r.label, description: r.description, detail: r.detail, clear: true }
      : { label: r.label, description: r.description, detail: r.detail, item: r.item });
    const picked = await vscode.window.showQuickPick(rows, { title: "실험 브라우저 결과 기록", placeHolder: "결과마다 어느 버전에서 본 것인지 함께 보여 줘요" });
    if (picked?.clear) {
      if (owner) await this.clearBrowserResultBytes(owner, stored);
      return;
    }
    if (!picked?.item?.screenshot_digest) return;
    if (!this.isImagePasteEnabled()) {
      this.postPageNotice("이 수업에서는 기록된 화면을 코치에게 보낼 수 없어요.");
      return;
    }
    let blob: Awaited<ReturnType<LocalRecord['getBlob']>> = null;
    try {
      blob = await this.crRecordHandle().record.getBlob(picked.item.screenshot_digest);
    } catch {
      blob = null;
    }
    if (!blob) {
      this.postPageNotice("기록된 화면을 찾지 못했어요.");
      return;
    }
    this.pendingPageImage = `data:${blob.media_type};base64,${Buffer.from(blob.bytes).toString('base64')}`;
    this.dropPageAttachment(); // CGP-ART-R-007: this slot now carries something else
    this.pendingPageContext =
      `[실험 브라우저 기록] 붙인 화면은 ${picked.item.label}에서 찍은 것이다 (${picked.item.description}). ` +
      (picked.item.state === "current" ? "지금 파일과 같은 버전이다." : "지금 파일과 다를 수 있다. 지금 화면처럼 말하지 마라.");
    this.postPageNotice(`${picked.item.label} 화면을 다음 메시지에 붙였어요.`);
  }

  /**
   * CR-10 — the delete command (CR_BYTES_CLEAR_COMMAND). Deliberately NOT gated on the CR
   * switch: it deletes what an earlier switch-on stored, so it must work after the switch
   * goes off (cohort or tier change). It shows nothing of the results, only the count.
   */
  async clearStoredBrowserResults(): Promise<void> {
    const owner = crBytesOwner(await this.context.secrets.get(TOKEN_KEY));
    const stored = await this.crStoredCount(owner);
    if (!owner || stored === 0) {
      this.postPageNotice("이 컴퓨터에 저장된 내 실험 브라우저 화면이 없어요.");
      return;
    }
    await this.clearBrowserResultBytes(owner, stored);
  }

  /**
   * CR-10 — the student deletes the browser-result bytes (screenshots, action traces) THEY
   * stored; another student's on the same PC are neither counted nor deleted.
   */
  private async clearBrowserResultBytes(owner: string, stored: number | null): Promise<void> {
    try {
      const out = await clearStoredResults(
        stored,
        (message) => Promise.resolve(vscode.window.showWarningMessage(message, { modal: true }, "지우기")),
        async () => {
          await this.crBlobWrites.catch(() => undefined);
          const { store, record } = this.crRecordHandle();
          return store.exclusive(() => record.deleteBlobs({ by: "user", at: Date.now(), owner }));
        },
      );
      if (out) this.postPageNotice(`저장된 화면·동작 기록 ${out.removed}개를 지웠어요.`);
    } catch {
      this.postPageNotice("기록을 지우지 못했어요. 다른 창에서 기록을 쓰는 중이면 잠시 뒤에 다시 해 주세요.");
    }
    await this.crStoredCount(owner);
  }

  /** Queue a picked element for the NEXT turn and show the student exactly what goes. */
  attachElementContext(ctx: ElementContext): void {
    // CGP-ART-R-006 — a new pick replaces the old one: its preview leaves the page first.
    this.restoreStyleTweakPreview();
    // The crop rides the page-image conduit when the cohort accepts images (recon R2).
    this.elementQueue.attach(ctx, { imagesAllowed: this.isImagePasteEnabled() });
    this.postElementPreview();
    void this.offerStyleTweak(ctx);
  }

  /** The student removed the element before sending: nothing of it is sent. */
  clearElementContext(): void {
    this.restoreStyleTweakPreview();
    if (this.elementQueue.clear()) this.postElementPreview();
  }

  /**
   * CGP-ART-R-006 — read the picked node once and offer the five rows. Reads only; a failed
   * read offers nothing (the element itself stays attached). Bound to this pick: a later pick
   * or a removal in the meantime makes `setTweak` refuse it.
   */
  private async offerStyleTweak(ctx: ElementContext): Promise<void> {
    const browser = this.mcpBrowser;
    if (!browser || !ctx.backendNodeId || !ctx.documentGeneration) return;
    const pick = this.elementQueue.pick;
    // The read waits behind any restore still queued, so it never reads a preview as the original.
    const read = this.styleTweakChain.then(() => browser.styleTweakRead(ctx.backendNodeId, ctx.documentGeneration));
    this.styleTweakChain = read.then(() => undefined, () => undefined);
    try {
      const state = buildStyleTweak(crypto.randomUUID(), ctx, await read);
      if (this.elementQueue.setTweak(state, pick)) this.postElementPreview();
    } catch {
      /* no offer: the chip keeps working without the tweak rows */
    }
  }

  /** Page writes for the tweak run one at a time, in the order the learner made them. */
  private styleTweakChain: Promise<void> = Promise.resolve();

  private applyStyleTweakPreview(state: StyleTweakState, values: Record<string, string>): Promise<void> {
    const browser = this.mcpBrowser;
    const run = this.styleTweakChain.then(async () => {
      if (!browser) throw new Error("no browser");
      await browser.styleTweakApply(state.backendNodeId, state.documentGeneration, state.styleAttr, values);
    });
    this.styleTweakChain = run.catch(() => undefined);
    return run;
  }

  /** Take the preview off the page (best effort: a reloaded page has already dropped it). */
  private restoreStyleTweakPreview(): void {
    const state = this.elementQueue.tweak;
    if (state && styleChanges(state).length) void this.applyStyleTweakPreview(state, {}).catch(() => undefined);
  }

  /** CGP-ART-R-006 — the learner chose (or reset) one offered value; the host validates, then previews. */
  private async handleStyleTweakMessage(msg: { id?: unknown; prop?: unknown; value?: unknown }): Promise<void> {
    if (!this.isCurriculumRuntimeEnabled()) {
      await this.postDenialNotice("lesson");
      this.clearElementContext();
      return;
    }
    // The state changes now, before any await, so a send right after this message carries it.
    const r = this.elementQueue.chooseStyle(msg.id, msg.prop, msg.value === undefined ? null : msg.value);
    if (!r.ok) {
      if (r.reason !== "stale") this.postPageNotice("고를 수 있는 값만 바꿔 볼 수 있어요.");
      this.postElementPreview();
      return;
    }
    this.postElementPreview();
    try {
      await this.applyStyleTweakPreview(r.state, previewValues(r.state));
    } catch {
      // The page changed under the preview: nothing chosen on it is sent.
      if (this.elementQueue.tweak?.id === r.state.id) {
        this.elementQueue.resetTweak();
        this.postPageNotice("화면이 바뀌어서 고른 스타일을 지웠어요. 요소를 다시 골라 주세요.");
        this.postElementPreview();
      }
    }
  }

  private postElementPreview(): void {
    void this.post({ type: "elementAttached", element: this.elementQueue.preview() });
  }

  /**
   * Public accessor for #64. Returns the persisted chat history (workspaceState).
   * The report flow takes only the tail (last 3) and only when the user
   * explicitly opts in.
   */
  getHistorySnapshot(): ChatMessage[] {
    return this.getHistory();
  }

  /**
   * AE-02 / AE-41 (#555, #2561) — the conversation the personal continuation hands over. It is the same replay every model
   * runtime reads: once a 자료 file is taken out of the conversation, the AI answers from the first message that carried it go
   * as the fixed line here too, so the handoff never carries what the learner took out (Jay, 2026-12-08). The learner's own
   * messages go as written. The rebuilt context (goal and kept materials) is model-only and is not added to the handoff.
   */
  private personalHandoffHistory(): Array<{ role: 'user' | 'assistant'; content: string }> {
    const lines = this.getHistory().filter((m): m is ChatMessage & { role: 'user' | 'assistant' } => m.role === 'user' || m.role === 'assistant');
    return replayHistory(lines, this.materialMarks(), this.excludedMaterials()).history.map(m => ({ role: m.role, content: m.content }));
  }

  /** Explicit personal text continuation; never alters the Service runtime or tool grants. */
  private async openPersonalClaude(draft: unknown): Promise<void> {
    // REQ-STUDIO-MAS-DISTRIBUTION — no personal Claude Code continuation in a Mac App Store build (it runs a local CLI).
    if (masDistribution()) return;
    if (this.personalContinuationOpening || this.taskChanging || this.connectionChanging || this.activeStreams.size || !this.currentTaskStore?.()?.getView().activeTaskId || this.cachedProfile?.lesson || !endCardAdvertised(this.cachedProfile) || this.cachedProfile?.minor_cohort === true || ChatPanelProvider.learnerClosed(this) || !this.endCardOfferToken || typeof draft !== 'string' || draft.length > 24000) return;
    this.personalContinuationOpening = true;
    const token = this.endCardOfferToken;
    const scope = () => JSON.stringify([this.profileGeneration, activityConnections(this.context)?.scope, this.currentTaskStore?.()?.getView().activeTaskId, this.resolveCoachCwd()]);
    const bound = scope();
    const current = () => scope() === bound && this.endCardOfferToken === token && endCardAdvertised(this.cachedProfile) && !this.cachedProfile?.lesson && !this.activeStreams.size && this.cachedProfile?.minor_cohort !== true && !ChatPanelProvider.learnerClosed(this) && !this.taskChanging && !this.connectionChanging;
    try {
      if (await this.context.secrets.get(TOKEN_KEY) !== token || !current()) return;
      const history = this.personalHandoffHistory();
      const lastRequest = this.lastRequestText();
      this.personalContinuationPane?.dispose();
      this.personalContinuationPane = openPersonalContinuation({
        projectLabel: path.basename(this.resolveCoachCwd() ?? '') || '현재 작업',
        draft: draft || lastRequest,
        history,
        isCurrent: current,
        commitReply: async result => {
          if (!current()) throw new Error('activity_changed');
          await this.appendHistory([
            { id: `personal-${result.id}-user`, role: 'user', content: result.prompt, createdAt: Date.now() },
            { id: `personal-${result.id}-assistant`, role: 'assistant', content: result.text, createdAt: Date.now(), assistantName: result.source === 'manual' ? 'Claude Code · 직접 가져온 답변' : 'Claude Code · 개인 계정' },
          ]);
          if (current()) await this.post({ type: 'history', messages: this.getHistory() });
        },
      });
      this.context.subscriptions.push(this.personalContinuationPane);
    } finally { this.personalContinuationOpening = false; }
  }

  /**
   * Just before the lesson log is sealed, leave the work folder's real index.html as
   * the last piece of evidence. If the child edited the file by hand after the last
   * AI response, that change disappears when only the chat text is kept. A failure or
   * a missing file is a fail-soft path that never blocks the upload itself.
   */
  async captureFinalArtifactForSpool(): Promise<boolean> {
    if (!this.spool?.currentSessionDir()) return false;
    const root = vscode.workspace.workspaceFolders?.[0]?.uri;
    if (!root) return false;
    try {
      const target = vscode.Uri.joinPath(root, "index.html");
      const bytes = await vscode.workspace.fs.readFile(target);
      const content = Buffer.from(bytes).toString("utf8");
      if (!/<html[\s>]/i.test(content) && !/<!doctype html/i.test(content)) return false;
      this.spool.recordArtifactSnapshot({
        source: "session_end",
        path: "index.html",
        content,
      });
      return true;
    } catch {
      return false;
    }
  }

  // -------------------------------------------------------------------------
  // Public API used by extension.ts
  // -------------------------------------------------------------------------

  extractLastRenderableCode(): string | null {
    const messages = this.getHistory();
    for (let i = messages.length - 1; i >= 0; i--) {
      const m = messages[i];
      if (m.role !== "assistant") continue;
      const html = extractRenderableHtml(m.content, { wrapJs: true });
      if (html && pieceOverPage(html)) {
        // The newest code is only a piece: show the page as it is now, never an older one from the conversation.
        const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath, pages = root ? pagesInFolder(root) : "unknown";
        return pages === "unknown" ? null : pages.index;
      }
      if (html) return html;
    }
    return null;
  }

  resolveWebviewView(view: vscode.WebviewView): void {
    this.view = view;
    const webviewDist = vscode.Uri.joinPath(this.context.extensionUri, "webview-ui", "dist");
    view.webview.options = {
      enableScripts: true,
      localResourceRoots: [webviewDist],
    };
    view.webview.html = this.renderHtml(view.webview, webviewDist);

    const sidebarWebview=view.webview;
    view.webview.onDidReceiveMessage((msg: WebviewMessage) => this.handleMessage(msg, view.webview));
    watchChatSurface(view, this.finishNotifier);
    this.onCoachSurfaceChanged?.();
    view.onDidChangeVisibility(() => { this.onCoachSurfaceChanged?.(); if (!view.visible && !this.editorChat?.visible) { this.folderConsentRequest?.cancel(); this.commandApprovalRequest?.cancel(); } else void this.flushLessonLinesShown(); });
    view.onDidDispose(() => {
      this.writeApprovalRequest.cancel(); this.browserApprovalRequest?.cancel(); this.commandApprovalRequest?.cancel();
      this.outboundApproval?.cancel(); this.folderConsentRequest?.cancel();
      this._annotationLeaveRequest?.cancel();
      if (this.draftSource===sidebarWebview) this.draftSource=undefined;
      this.queuedSources.delete(sidebarWebview);
      this.draftSources?.delete(sidebarWebview);
      if (this.view === view) this.view = undefined;
      if (!this.editorChat) abortAllStreams(this.activeStreams);
    });
  }

  /** Hand the entry canvas to the conversation instead of leaving a landing
   * page beside a narrow sidebar. The same provider owns auth, history and tools. */
  async openInEditor(entry: vscode.WebviewPanel): Promise<void> {
    if (this.editorChat) {
      this.editorChat.reveal(vscode.ViewColumn.One);
      if (entry !== this.editorChat) entry.dispose();
    } else {
      this.editorChat = entry;
      entry.title = 'AI와 작업';
      const dist = vscode.Uri.joinPath(this.context.extensionUri, 'webview-ui', 'dist');
      entry.webview.onDidReceiveMessage((msg: WebviewMessage) => this.handleMessage(msg, entry.webview));
      watchChatSurface(entry, this.finishNotifier);
      entry.onDidChangeViewState(() => { if (!entry.visible && !this.view?.visible) { this.folderConsentRequest?.cancel(); this.commandApprovalRequest?.cancel(); } else void this.flushLessonLinesShown(); });
      const editorWebview=entry.webview;
      entry.onDidDispose(() => {
        this.writeApprovalRequest.cancel(); this.browserApprovalRequest?.cancel(); this.commandApprovalRequest?.cancel();
        this.outboundApproval?.cancel(); this.folderConsentRequest?.cancel();
        this._annotationLeaveRequest?.cancel();
        if(this.draftSource===editorWebview)this.draftSource=undefined;
        this.queuedSources.delete(editorWebview);
        this.draftSources?.delete(editorWebview);
        if (this.editorChat === entry) {
          this.editorChat = undefined;
          abortAllStreams(this.activeStreams);
          this.onCoachSurfaceChanged?.();
        }
      });
      entry.webview.html = this.renderHtml(entry.webview, dist);
      entry.reveal(vscode.ViewColumn.One);
      this.onCoachSurfaceChanged?.();
    }
  }

  focusEditor(): boolean {
    if (!this.editorChat) { this.focusDiagnostic('editor_absent'); return false; }
    const editor = this.editorChat;
    editor.reveal(vscode.ViewColumn.One);
    this.focusDiagnostic('editor_revealed');
    // Revealing a retained webview focuses its document, not its composer.
    // Only this explicit command sends the request; passive restore stays quiet.
    const scope = activityConnections(this.context)?.scope;
    this.focusDiagnostic('message_send', {scope_present:!!scope});
    try {
      const sent = editor.webview.postMessage({type:'focusInput',activityId:scope} satisfies HostMessage);
      if (process.env.HPS_TEST_E2E === '1') void Promise.resolve(sent).then(delivered=>this.focusDiagnostic('message_delivery',{delivered:delivered===true}),()=>this.focusDiagnostic('message_rejected'));
      else void sent;
    } catch(error) { this.focusDiagnostic('message_threw'); throw error; }
    return true;
  }

  /** Keep the automation canvas visible beside an editor-hosted conversation. */
  automationPreviewColumn(): vscode.ViewColumn {
    return this.editorChat ? vscode.ViewColumn.Two : vscode.ViewColumn.One;
  }

  private connectionChanging = false;
  private draftWrites: Promise<void> = Promise.resolve();
  private draftSource?: vscode.Webview;
  private draftFlush?: {nonce:string;source:vscode.Webview;resolve:()=>void;reject:(e:Error)=>void;capture?:(draft:ActivityDraft)=>void};
  async setConnectionChanging(value: boolean, capture?: (draft: ActivityDraft) => void, leaving = true): Promise<void> {
    if (value && leaving && !await this.confirmAnnotationLeave()) throw new ActivityConnectionError(ANNOTATION_LEAVE_KEPT);
    this.connectionChanging = value;
    if (value) { this.personalContinuationPane?.dispose(); this.personalContinuationPane = undefined; }
    if (!activityConnections(this.context)) return;
    await this.post({type:'activityFreeze',frozen:value});
    if (!value) return;
    const source=this.draftSource;
    const activityId=activityConnections(this.context)?.scope;
    // Expired credentials unmount the composer; it cannot acknowledge a scoped flush.
    if (source && activityId) {
      const nonce=crypto.randomUUID();
      await new Promise<void>((resolve,reject)=>{
        const timer=setTimeout(()=>{this.draftFlush=undefined;reject(new Error('입력 저장을 확인하지 못했습니다. 활동을 유지하고 다시 시도해 주세요.'));},8000);
        this.draftFlush={nonce,source,capture,resolve:()=>{clearTimeout(timer);this.draftFlush=undefined;resolve();},reject:e=>{clearTimeout(timer);this.draftFlush=undefined;reject(e);}};
        void source.postMessage({type:'activityFreeze',frozen:true,nonce,activityId});
      });
    }
    await this.draftWrites;
    if (this.interruptedHistory) await this.retryInterruptedHistory();
  }

  /** #751 — metadata-only observer for remote classroom operations; null unless the learner connected. */
  opsObserver: (import("./classroomOpsHost").ClassroomOpsObserver & Partial<Pick<import("./classroomOpsHost").ClassroomOpsHost, "switchPendingSetting" | "confirmSettingBound" | "knownBindingKey" | "holdsLessonSetting" | "approvalScope">>) | null = null;
  /** #751 U2 — set by extension.ts. The provider only relays: every answer is read from disk by the host adapter. */
  inboxSource: { inboxView(): Promise<import("./classroomInbox").InboxView>; inboxOpened(objectId: string, generation: number): Promise<void>; inboxLink(objectId: string, url: string, generation: number): Promise<string | null>; inboxAnswer?(objectId: string, revision: number, generation: number, answer: unknown): Promise<void> } | null = null;
  private currentClassNoticeId: string | undefined;
  classWindowSource: (() => import("./classWindow").ClassConnection | null) | null = null;
  async postInbox(): Promise<void> {
    if (this.inboxSource) await this.post({ type: "inboxState", inbox: await this.inboxSource.inboxView() });
    if (this.classWindowSource) await this.postConfig();
  }
  /** #751 native help — set by extension.ts. The provider only relays; the host adapter re-checks the learner on every call. */
  helpSource: import("./classroomHelpHost").ClassroomHelpHost | null = null;
  // #4501 — subscription rehearsal turns the Service has not accepted yet (turn_id → upload body). Host memory only.
  private rehearsalUploadUnsent = new Map<string, Record<string, unknown>>();
  private rehearsalUploadHeldOnce = false;
  private rehearsalCodeNoticeShown = false;
  // The last refused upload (403/404/409/410/429) — the report shows its sentence instead of the pending count.
  private rehearsalUploadRejected: { status: number; reason?: string } | undefined;
  // Turns the Service rejected as malformed (400/413): dropped, never retried; the report says how many.
  private rehearsalUploadDropped = 0;
  // #19 — the coach text of a subscription rehearsal, per (rehearsal, step, help). Host memory only (rehearsalCoach.ts).
  private rehearsalCoachHeld = new RehearsalCoachMemory();
  // #1298 — called when the auto-read whoami path gets a rejected result (401/403).
  // Extension sets this to delete the issuer token and show the student start page once.
  onIssuerAutoRejected?: () => void;
  // #4934 — 학생으로 돌아가기 from the instructor band; set by extension.ts (the same action as the command).
  returnToLearnerSource?: () => Promise<{ ok: boolean; reason?: string }>;
  // #4936 — 강사 모드 열기 from the student 대화 메뉴, and the local sign-in state that decides whether it is shown.
  openInstructorSource?: () => Promise<void>;
  accountSignedInSource?: () => boolean;
  // #117 — the silent renewal for an issuer the app stored from the account. True when a new issuer was stored;
  // the fallback (onIssuerAutoRejected) runs only when it is false.
  issuerRenewal?: () => Promise<boolean>;
  /** The help light of a children's class (helpLight.ts). The Service decides who may use it; an adult seat never asks. */
  private readonly helpLight = new HelpLightSeat({
    call: (method, body) => this.callHelpLight(method, body),
    post: (view) => void this.post({ type: "helpLight", view }),
    newId: () => crypto.randomUUID(),
    now: () => Date.now(),
    setTimeout: (fn, ms) => setTimeout(fn, ms),
    clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
  });
  private async callHelpLight(method: "GET" | "POST", body?: { on: boolean; id?: string }): Promise<{ status: number; body: unknown }> {
    const token = await this.context.secrets.get(TOKEN_KEY);
    if (!token) return { status: 0, body: null };
    const base = vscode.workspace.getConfiguration("hypeproofChat").get<string>("proxyUrl", "https://api.hypeproof-ai.xyz/v1").replace(/\/$/, "");
    const res = await fetch(`${base}/trace/help`, {
      method,
      headers: { authorization: `Bearer ${token}`, ...(body ? { "content-type": "application/json" } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(10_000),
    });
    return { status: res.status, body: await res.json().catch(() => null) };
  }
  postHelp(help: import("./classroomHelp").HelpView): void {
    // #1298 — instructor has no student help-request surface; suppress even if ClassroomHelpHost pushes.
    if (this._instructorMode.isInstructor) return;
    void this.post({ type: "helpState", help });
  }
  /** Shared with the start page: one rule for what a click on an instructor link may do. */
  async handleInboxLink(msg: { objectId: string; url: string; generation: number; action: "open" | "copy" }): Promise<void> {
    const url = await this.inboxSource?.inboxLink(msg.objectId, msg.url, msg.generation); if (!url) return;
    if (msg.action === "copy") await vscode.env.clipboard.writeText(url); else await this.openLearnerLink(url);
  }
  /** CGP-SHELL-R-026 — the confirm dialog (LinkConfirmDialog in the chat webview); one prompt at a time per seat scope. */
  private linkConfirmRequestInstance?: LinkConfirmRequest;
  private get linkConfirmRequest(): LinkConfirmRequest {
    return (this.linkConfirmRequestInstance ??= new LinkConfirmRequest({
      scope: () => JSON.stringify([this.writeApprovalScope(), this.profileGeneration]),
      present: async (prompt) => {
        if (!prompt) return this.post({ type: "linkConfirmPrompt", prompt: null });
        // The chat is where the dialog is drawn: bring it forward first (a link from the preview or the browser panel).
        if (!(this.editorChat?.visible || this.view?.visible)) await Promise.resolve(vscode.commands.executeCommand("hypeproof-chat.panel.focus")).catch(() => undefined);
        if (!(this.editorChat?.visible || this.view?.visible)) return false;
        return this.post({ type: "linkConfirmPrompt", prompt });
      },
    }));
  }
  /** CGP-SHELL-R-026 — a page in the preview may ask to open at most one link per 2 s (the host is the boundary). */
  private previewLinkLimiterInstance?: LinkOpenLimiter;
  private get previewLinkLimiter(): LinkOpenLimiter { return (this.previewLinkLimiterInstance ??= new LinkOpenLimiter(2000)); }
  /**
   * CGP-ART-R-008 / CGP-SHELL-R-026 — the one exit for every link a learner opens: chat links and citations, instructor
   * inbox links, Chalk runtime links, links clicked in the preview and navigations the browser panel holds.
   * `routeExternalLink` decides: loopback opens in the integrated browser with no dialog; a minor (safe session) seat
   * stays in the integrated browser, with no dialog only for a link the trusted lesson allowlist admits; an adult opens
   * the system browser, asking first only with `hypeproofChat.confirmExternalLinks`; a link from the preview always asks
   * (rate-limited here, whatever the page sent). The dialog's 취소, Esc, a timeout or a chat that cannot show it open
   * nothing. Supersedes CGP-ART-D-008's block for this scope (Jay, 2026-11-14, #4090).
   */
  async openLearnerLink(raw: unknown, source: LinkSource = "chat"): Promise<"opened" | "copied" | "cancelled" | "refused" | "failed"> {
    if (source === "preview" && !this.previewLinkLimiter.take()) return "refused";
    const route = await this.learnerLinkRoute(raw, source);
    if (route.kind === "refuse") return "refused";
    if (route.kind === "integrated" || route.kind === "system") return this.openRoute(route.kind, route.url);
    // One dialog at a time: a second request while one is open is refused (it does not stack or replace the open one).
    if (this.linkConfirmRequest.open) { void vscode.window.showInformationMessage(LINK_CONFIRM_COPY.busy); return "refused"; }
    const shown = linkHostDisplay(route.host, domainToUnicode);
    // The id is a single-use random nonce: only the answer to this exact prompt can open it (LinkConfirmRequest).
    const prompt: LinkConfirmPrompt = { id: crypto.randomUUID(), host: shown.ascii, unicodeHost: shown.unicode, warning: shown.warning, url: route.url, where: route.where, source };
    const choice = await this.linkConfirmRequest.confirm(prompt);
    if (choice === "open") return this.openRoute(route.where, route.url);
    if (choice === "copy") { await vscode.env.clipboard.writeText(route.url); return "copied"; }
    if (!this.linkConfirmRequest.open && !(this.editorChat?.visible || this.view?.visible)) void vscode.window.showInformationMessage(LINK_CONFIRM_COPY.unavailable);
    return "cancelled";
  }
  /**
   * CGP-SHELL-R-026 — every browser-panel tab gets a LinkNavigationGuard over its own CDP session, so a link the page
   * asks to follow to another site goes through the same route and dialog as a chat link. Optional calls: hosts without
   * the browser API (tests, older builds) get no guard. A tab whose CDP session cannot attach keeps today's behaviour.
   */
  private registerBrowserLinkGuards(context: vscode.ExtensionContext): void {
    const guards = new Map<unknown, { dispose(): void }>();
    const attach = async (tab: vscode.BrowserTab, isNew: boolean) => {
      if (guards.has(tab)) return;
      guards.set(tab, { dispose: () => undefined });
      // A minor seat fails closed on the two ways round the guard: a tab a page opened (window.open, target=_blank),
      // and a tab whose page moved to another site before the guard attached. Either is closed and its address goes
      // through the confirm dialog; 열기 opens it again as a Studio tab. Adults: known gap (decisions/README.md).
      // A popup the guard is deciding right now (its dialog is open): wait for that answer before judging the tab.
      for (let i = 0; isNew && this.linkConfirmRequest.open && i < 1300; i++) await new Promise((r) => setTimeout(r, 100));
      if (isNew && studioTabs.refused(tab.url)) { void Promise.resolve(tab.close()).catch(() => undefined); guards.delete(tab); return; }
      if (isNew && !studioTabs.opened(tab.url) && (await this.minorLinkSeat())) { void this.reopenThroughConfirm(tab, tab.url); guards.delete(tab); return; }
      try {
        const cdp = await CdpSession.attach(tab as unknown as CdpTab);
        // The page's own events, plus its auto-attached popups' (child sessions), each tagged with its session.
        const port = {
          send: (method: string, params?: Record<string, unknown>) => cdp.send(method, params),
          sendIn: (sid: string, method: string, params?: Record<string, unknown>) => cdp.sendIn(sid, method, params),
          sendRoot: (method: string, params?: Record<string, unknown>) => cdp.sendRoot(method, params),
          targetId: cdp.targetId,
          onEvent: (l: (e: { method: string; params: Record<string, any>; sessionId?: string; root?: boolean }) => void) => {
            const own = cdp.onEvent((e) => l(e)), kids = cdp.onChildEvent((e, sid) => l({ ...e, sessionId: sid })), root = cdp.onRootEvent((e) => l({ ...e, root: true }));
            return { dispose: () => { own.dispose(); kids.dispose(); root.dispose(); } };
          },
        };
        // A popup the guard let run is a confirmed tab: record it so the new-tab check does not ask again; a refused
        // one was failed before its first request and closed. On a minor seat the page's popup paths are replaced
        // first (no popup is created; an allowed address opens as a Studio tab).
        const minor = await this.minorLinkSeat();
        // Fail closed (coordinator, 2026-11-14): on a minor seat whose tab session cannot hold requests or start popups
        // paused, the tab falls back to the allowlist block: a cross-site navigation or popup the list does not admit
        // is refused, never confirmed; without even the network hold, a committed move off the list closes the tab.
        let strict = false, formLineAt = -Infinity, frameClosed = false, outboundLineAt = -Infinity;
        const guard = new LinkNavigationGuard(port, (url) => (strict ? this.allowlistOnly(url) : this.confirmBrowserNavigation(url)), {
          onPopup: (url, allowed) => { if (allowed) studioTabs.note(url); else studioTabs.refuse(url); },
          interceptPopups: minor,
          // Existing-window fix: a tab Studio just opened may load its own first page undecided, once (verify-r027).
          studioFirstDocument: isNew && studioTabs.takeFirstLoad(tab.url) ? tab.url : undefined,
          // #4128: on a minor seat a cross-site iframe loads only when the lesson list (or loopback) admits it; no dialog.
          decideFrame: minor ? (url) => this.frameAllowed(url) : undefined,
          // Jay, 2026-11-15: on a minor seat an AI-made (loopback) page may not send fetch/XHR/beacon/EventSource to a site
          // off the lesson list; one quiet line per tab per 10 s, no dialog.
          outbound: minor ? {
            allowed: (url) => this.frameAllowed(url),
            onBlocked: () => {
              const t = Date.now();
              if (t - outboundLineAt < OUTBOUND_NOTICE_MS) return;
              outboundLineAt = t; void vscode.window.showInformationMessage(LINK_CONFIRM_COPY.outbound);
            },
          } : undefined,
          // Without the network hold a frame off the list is sent back to about:blank; one that cannot be, or that went
          // out of process unwatched, closes the tab (fail closed, verify-3928 on #4128).
          onFrameUnheld: () => { if (frameClosed) return; frameClosed = true; void Promise.resolve(tab.close()).catch(() => undefined); void vscode.window.showInformationMessage(LINK_CONFIRM_COPY.blocked); },
          openPopup: (url) => { void openStudioTab(url, { viewColumn: vscode.ViewColumn.Beside, preserveFocus: false }).then(undefined, () => undefined); },
          // A form aimed at another window was stopped (verify-r026 F4): off the lesson list, say so with the same line
          // as any refused address (the route `allowlistOnly` refuses); on the list, the stop stays silent (a known gap).
          onFormStopped: (url) => {
            // The cap counts only lines the learner is shown (verify-r027): a silent on-list stop spends nothing.
            void this.learnerLinkRoute(url, "browser").then((route) => {
              if (route.kind !== "confirm") return;
              const t = Date.now();
              if (t - formLineAt < FORM_NOTICE_MS) return;
              formLineAt = t; void vscode.window.showInformationMessage(LINK_CONFIRM_COPY.blocked);
            }, () => undefined);
          },
          onCommit: (url) => {
            if (!strict || guard.capabilities.fetch || !/^https?:/i.test(url)) return;
            void this.allowlistOnly(url).then((ok) => { if (!ok) { void Promise.resolve(tab.close()).catch(() => undefined); void vscode.window.showInformationMessage(LINK_CONFIRM_COPY.blocked); } });
          },
        });
        await guard.start();
        const caps = guard.capabilities;
        strict = minor && !(caps.fetch && caps.autoAttach && caps.page);
        guards.set(tab, { dispose: () => { guard.dispose(); void cdp.close().catch(() => undefined); } });
        if (minor && !caps.page && /^https?:/i.test(tab.url) && !(await this.allowlistOnly(tab.url))) {
          // No navigation events at all: a tab off the list cannot be watched, so it is closed.
          void Promise.resolve(tab.close()).catch(() => undefined); void vscode.window.showInformationMessage(LINK_CONFIRM_COPY.blocked);
        }
        const now = guard.currentUrl;
        if (isNew && /^https?:/i.test(now) && !studioTabs.opened(now) && (await this.minorLinkSeat()) && (await this.learnerLinkRoute(now, "browser")).kind === "confirm") {
          guards.get(tab)?.dispose(); guards.delete(tab);
          void this.reopenThroughConfirm(tab, now);
        }
      } catch {
        guards.delete(tab);
        // No CDP session at all: on a minor seat a tab off the list cannot be guarded, so it is closed (fail closed).
        if (/^https?:/i.test(tab.url) && (await this.minorLinkSeat().catch(() => false)) && !(await this.allowlistOnly(tab.url))) void Promise.resolve(tab.close()).catch(() => undefined);
      }
    };
    for (const tab of vscode.window.browserTabs ?? []) void attach(tab, false);
    const opened = vscode.window.onDidOpenBrowserTab?.((tab) => { void attach(tab, true); });
    const closed = vscode.window.onDidCloseBrowserTab?.((tab) => { guards.get(tab)?.dispose(); guards.delete(tab); });
    if (opened) context.subscriptions.push(opened);
    if (closed) context.subscriptions.push(closed);
    context.subscriptions.push({ dispose: () => { for (const g of guards.values()) g.dispose(); guards.clear(); } });
  }
  /**
   * CGP-SHELL-R-026 fail-closed fallback — the old allowlist block: true only for an address the route opens with no
   * dialog (loopback or the trusted lesson allowlist). Used for a minor tab whose session cannot hold requests or
   * start popups paused; such a tab never shows a confirm, it refuses.
   */
  private async allowlistOnly(url: string): Promise<boolean> {
    const route = await this.learnerLinkRoute(url, "browser");
    if (route.kind === "integrated") return true;
    if (route.kind === "confirm") void vscode.window.showInformationMessage(LINK_CONFIRM_COPY.blocked);
    return false;
  }
  /**
   * #4128 — a cross-site iframe on a minor seat: the same admission as `allowlistOnly` (loopback or the trusted lesson
   * allowlist), with no line to the learner, who did not ask for the frame (an embedded ad would bring one per load).
   */
  private async frameAllowed(url: string): Promise<boolean> {
    return (await this.learnerLinkRoute(url, "browser")).kind === "integrated";
  }
  /** CGP-SHELL-R-026 — a minor (safe-session) seat, by the same policy the link route uses. */
  private async minorLinkSeat(): Promise<boolean> {
    const route = await this.learnerLinkRoute("https://studio.invalid/", "browser");
    return route.kind === "confirm" && route.where === "integrated";
  }
  /** Close a tab that got round the guard and offer its address through the dialog instead (nothing is lost: 열기 reopens it). */
  private async reopenThroughConfirm(tab: vscode.BrowserTab, url: string): Promise<void> {
    await Promise.resolve(tab.close()).catch(() => undefined);
    if (/^https?:\/\//i.test(url)) await this.openLearnerLink(url, "browser");
  }
  /**
   * CGP-SHELL-R-026 — a link the page in a browser-panel tab asked to follow, held by LinkNavigationGuard. True lets the
   * navigation go on in that tab. Same route as a chat link: loopback, an admitted allowlist link and an adult without
   * the confirm setting go on with no dialog; otherwise the dialog decides (링크 복사 copies and stays).
   */
  async confirmBrowserNavigation(url: string): Promise<boolean> {
    const route = await this.learnerLinkRoute(url, "browser");
    if (route.kind === "refuse") return false;
    if (route.kind !== "confirm") return true;
    if (this.linkConfirmRequest.open) { void vscode.window.showInformationMessage(LINK_CONFIRM_COPY.busy); return false; }
    const shown = linkHostDisplay(route.host, domainToUnicode);
    const choice = await this.linkConfirmRequest.confirm({ id: crypto.randomUUID(), host: shown.ascii, unicodeHost: shown.unicode, warning: shown.warning, url: route.url, where: "integrated", source: "browser" });
    if (choice === "copy") await vscode.env.clipboard.writeText(route.url);
    return choice === "open";
  }
  /** The two ways a link opens. A safe session never falls back to the system browser. */
  private async openRoute(where: "integrated" | "system", url: string): Promise<"opened" | "failed"> {
    if (where === "integrated") {
      try { await openStudioTab(url, { viewColumn: vscode.ViewColumn.Beside, preserveFocus: true }); return "opened"; }
      catch { void vscode.window.showInformationMessage("이 링크를 Studio 브라우저에서 열 수 없어요. 강사에게 알려 주세요."); return "failed"; }
    }
    return (await vscode.env.openExternal(vscode.Uri.parse(url)).then((ok) => ok, () => false)) ? "opened" : "failed";
  }
  /**
   * CGP-ART-R-008 / D-008: one route for every learner link; the served profile turns the minor allowlist block on, the machine
   * setting can only force it off. REQ-N11 (2026-11-05): without a loaded profile this seat's saved copy decides.
   */
  private async learnerLinkRoute(raw: unknown, source: LinkSource = "chat"): Promise<ExternalLinkRoute> {
    const browser = vscode.workspace.getConfiguration("hypeproof.browser");
    const profile = this.cachedProfile;
    const saved = profile ? null : savedLinkSafetyFor(this.context.globalState.get(SAVED_LINK_SAFETY_KEY), linkSeatKey(await this.context.secrets.get(TOKEN_KEY)));
    // REQ-N11 (2026-11-07) — the settings lock outranks the settings file as the last fallback (sign-out or a seat
    // change keeps the lock but drops the saved copy): a lock that says safe stays safe with the served list.
    const lock = browserSettingsLockOf(this.context.globalState.get(BROWSER_SETTINGS_LOCK_KEY));
    const { safety, enforceAllowlist } = learnerLinkPolicy({ profile: profile ?? this.cachedProfile, saved, persistedSafeSession: lock?.safeSession ? true : browser.get<boolean>("safeSession"), persistedAllowlist: lock ? lock.allowlist : browser.get<string[]>("safeAllowlist"), setting: vscode.workspace.getConfiguration("hypeproofChat").get<boolean>("safeLinkAllowlistEnabled") });
    const confirmAdult = vscode.workspace.getConfiguration("hypeproofChat").get<boolean>("confirmExternalLinks") === true;
    return routeExternalLink(raw, safety, { enforceAllowlist, confirmAdult, source });
  }
  private opsLastArtifact: string | undefined;
  // #751 R3 — why new AI runs are held. Local editing, saving, Stop and export never consult this.
  private lastActivityStatus?: { scope: string; message: Extract<HostMessage, {type:'streamError'}> };
  private localFileBusy = false;
  private opsHold: "paused" | "stop_unconfirmed" | null = null;
  private opsGeneration = 0;
  opsSetHold(hold: "paused" | "stop_unconfirmed" | null): void { this.opsHold = hold; }
  opsRuntimeGeneration(): number { return this.opsGeneration; }
  /** Ask every running turn and pending approval to end. Entries leave the maps through their normal finally paths — that is the confirmation. */
  opsRequestStop(): void {
    this.writeApprovalRequest?.cancel(); this.browserApprovalRequest?.cancel(); this.commandApprovalRequest?.cancel();
    for (const [streamId, ctrl] of [...this.activeStreams]) { try { ctrl.abort(); } catch { /* best-effort */ } void this.post({ type: "streamStopped", streamId, by: "instructor" }); }
    for (const resolve of [...this.pendingApprovals.values()]) resolve(false);
    this.observationAssessment?.abort();
  }
  /** Freeze + confirmed draft save, reusing the activity-switch path. */
  async opsFreezeInput(frozen: boolean): Promise<void> { await this.setConnectionChanging(frozen, undefined, false); }
  /** Digests only — the conversation itself never leaves this process. Reads; never writes or clears. */
  async opsPreservation(): Promise<{ history_count: number; history_sha256: string; draft_sha256: string | null; spool_session: string | null; spool_flushed: boolean }> {
    const history = this.getHistory();
    const scope = activityConnections(this.context)?.scope;
    const draft = scope ? this.context.workspaceState.get<unknown>("hps.activity.draft." + scope) : undefined;
    const digest = (v: unknown) => createHash("sha256").update(JSON.stringify(v)).digest("hex");
    let flushed = true;
    try { await this.spool?.flush(); } catch { flushed = false; }
    const dir = this.spool?.currentSessionDir() ?? null;
    return { history_count: history.length, history_sha256: digest(history), draft_sha256: draft === undefined ? null : digest(preservedDraftContent(draft)), spool_session: dir ? path.basename(dir) : null, spool_flushed: flushed };
  }
  /**
   * #751 R4 — the allowlisted spool files of the current session plus the spool's sequence state, read under the
   * spool's own write queue so the counter matches the bytes. Reads only: the live spool is not sealed, truncated or moved.
   */
  async opsReadSpool(sinceMs: number): Promise<import("./sessionSpool").SpoolSnapshotSource | null> {
    try { return (await this.spool?.readForSnapshot(sinceMs)) ?? null; } catch { return null; }
  }
  /** #751 U1b — this learner's sessions in the class window for a kinds collection. Reads only; the live spool is not sealed or moved. */
  async opsReadCollection(sinceMs: number, identity: { u: string; c: string; p: string }): Promise<import("./sessionSpool").SpoolCollectionSource | null> {
    try { return (await this.spool?.readForCollection(sinceMs, identity)) ?? null; } catch { return null; }
  }
  /**
   * #751 U1b — the learner marks the CURRENT artifact version (workspace index.html) as their class result, or withdraws that
   * mark. Only versions marked here travel in an "approved artifacts" collection; nothing is sent by this command itself.
   */
  async approveArtifactInteractively(): Promise<void> {
    const spool = this.spool;
    if (!spool) { void vscode.window.showInformationMessage("이 창에서는 결과물을 표시할 수 없습니다."); return; }
    const outcome = await approveArtifact({
      owner: () => spool.owner(),
      classroom: () => this.opsObserver?.approvalScope?.() ?? "",
      readPage: async () => { const root = vscode.workspace.workspaceFolders?.[0]?.uri; try { return root ? Buffer.from(await vscode.workspace.fs.readFile(vscode.Uri.joinPath(root, "index.html"))).toString("utf8") : null; } catch { return null; } },
      ask: async (page) => (await vscode.window.showQuickPick(approvalChoices(page), { title: "수업 결과물 승인", placeHolder: APPROVAL_PLACEHOLDER }))?.approved,
      record: (owner, e) => spool.recordArtifactApprovalFor(owner, e),
    });
    const msg = approvalMessage(outcome); if (msg) void vscode.window.showInformationMessage(msg);
  }
  /** New execution generation on the same files: cached runtime handles are dropped, nothing stored is touched. */
  async opsNewGeneration(): Promise<number> {
    // Reached only after the stop was confirmed, so there is no run state to force-clear here.
    await this.ensureProfile(true);
    return ++this.opsGeneration;
  }
  /**
   * #751 U4 — bring the learner's preview back and report what the learner's OWN tabs then hold. Touches no file. Only tabs
   * on the preview server as it was before the action are re-loaded (each at its own path) — any other localhost tool or
   * site is left exactly as it was. The re-load goes through a tab-pinned CDP session that never falls back to another tab.
   */
  async opsRecoverPreview(): Promise<{ state: "no_preview" | "reloaded" | "restarted"; artifact: ArtifactState; tabs: PreviewTabsState }> {
    const answers = async (url: string) => { try { return (await fetch(url, { signal: AbortSignal.timeout(4000) })).status < 500; } catch { return false; } };
    const column = () => (this.editorChat ? vscode.ViewColumn.Two : vscode.ViewColumn.One);
    const driven = this.mcpBrowser?.currentTab();
    return recoverLearnerPreview<vscode.BrowserTab>({
      tabs: () => this.coachBrowserTabs(),
      serverUrl: () => this.liveServer.currentUrl(),
      recover: () => this.liveServer.recover(answers),
      fetchPage: async (url) => { const res = await fetch(url, { signal: AbortSignal.timeout(4000) }); return { status: res.status, contentType: res.headers.get("content-type") }; },
      load: async (tab, url) => { const pinned = new BrowserControl(); pinned.setTargetTab(tab); try { return await pinned.loadInPinnedTab(url); } finally { await pinned.dispose(); } },
      close: async (tab) => { await tab.close(); },
      open: async (url) => {
        const opened = await openStudioTab(url, { viewColumn: column(), preserveFocus: true });
        this.mcpBrowser ??= new BrowserControl(this.crBrowserOptions()); this.mcpBrowser.setTargetTab(opened);
        return opened;
      },
    }, driven);
  }
  /** #751 — approval wait is reported as such, never as a failure or as "running". */
  opsRuntime(): { idleMs: number; status: "idle" | "running" | "waiting_approval" } {
    const status = ((this.pendingApprovals?.size ?? 0) > 0 || this.automationConversation?.isWaiting()) ? "waiting_approval" : this.hasActiveStream() ? "running" : "idle";
    return { idleMs: Date.now() - this.lastActivityAt, status };
  }
  private emailAutomationHost?: () => Promise<import('./googleAutomationMcp').GoogleAutomationMcpHost | undefined>;
  setEmailAutomationHost(getHost: () => Promise<import('./googleAutomationMcp').GoogleAutomationMcpHost | undefined>): void { this.emailAutomationHost = getHost; }

  private automationConversation?: {
    answer(answer: import('./automationProtocol').AutomationAnswer): Promise<void>;
    cancel(): void;
    isWaiting(): boolean;
  };
  setAutomationConversationHandlers(handlers: NonNullable<ChatPanelProvider['automationConversation']>): void { this.automationConversation = handlers; }
  async showAutomationQuestion(question: import('./automationProtocol').AutomationQuestion | null): Promise<void> { await this.post({ type: 'automationQuestion', question }); }

  /** Public intent answers belong to the conversation; private setup never does. */
  recordAutomationAnswer(question: import('./automationProtocol').AutomationQuestion, answer: import('./automationProtocol').AutomationAnswer): void {
    if (question.private || answer.cancelled) return;
    const text = answer.text?.trim() || question.choices?.find(choice => choice.id === answer.choiceId)?.label;
    const streamId = [...this.activeStreams.keys()].at(-1);
    const timeline = streamId ? this.turnTimelines.get(streamId) : undefined;
    if (!text || !streamId || !timeline) return;
    const closed = timelineEnd(timeline, Date.now());
    this.turnTimelines.set(streamId, { ...closed, baseId: timeline.baseId, seg: timeline.seg, items: [...closed.items,
      { id: randomId(), role: 'assistant', content: question.title, createdAt: Date.now() },
      { id: randomId(), role: 'user', content: text, createdAt: Date.now() },
    ] });
  }

  /** Opening the workspace is free; the learner's first message starts onboarding. */
  /**
   * Epic #3418 D2 — the task that runs an installed store skill. Turns of that task only carry
   * `x-hps-store-run`; the Service composes the seller's private layer, which never reaches this App.
   */
  private storeRunTasks?: Map<string, string>;
  /** Tasks bound to an installed skill, kept across restarts (item ids and versions only, nothing of the skill). */
  private storeRuns(): Map<string, string> {
    if (!this.storeRunTasks) {
      const saved = this.context.globalState.get<Record<string, string>>(STORE_RUN_TASKS_KEY) ?? {};
      this.storeRunTasks = new Map(Object.entries(saved).filter(([id, run]) => typeof id === 'string' && /^ski_[0-9a-f]{32}@[1-9]\d{0,5}$/.test(String(run))));
    }
    return this.storeRunTasks;
  }
  /** Opens a new task bound to an installed store skill (agent runtime only: the Service composes on /v1/messages). */
  async beginStoreRun(skill: { itemId: string; version: number; title: string }): Promise<void> {
    const run = `${skill.itemId}@${skill.version}`;
    if (!/^ski_[0-9a-f]{32}@[1-9]\d{0,5}$/.test(run)) throw new Error('스킬 정보를 확인하지 못했어요. 스토어에서 다시 열어 주세요.');
    if (this.hasActiveStream()) throw new Error('진행 중인 AI 작업이 끝난 뒤 다시 실행해 주세요.');
    if (!this.focusEditor()) await vscode.commands.executeCommand('hypeproof-chat.focus');
    const store = this.currentTaskStore?.();
    const before = store?.getView().activeTaskId;
    if (!store || !before) throw new Error('작업 목록을 연 뒤 다시 실행해 주세요.');
    await this.handleTaskMessage({ type: 'taskCreate', taskId: before } as WebviewMessage);
    const taskId = this.currentTaskStore?.()?.getView().activeTaskId;
    if (!taskId || taskId === before) throw new Error('새 작업을 열지 못했어요. 다시 실행해 주세요.');
    // The task is named after the skill, so the buyer can tell it runs one (a naming failure never stops the run).
    await this.currentTaskStore?.()?.rename(taskId, skill.title.slice(0, 60)).then(view => this.post({ type: 'taskWorkspaceState', view }), () => undefined);
    const runs = this.storeRuns();
    runs.set(taskId, run);
    // Bounded: the oldest binding goes first, and its task then runs as an ordinary chat without the skill.
    while (runs.size > 50) runs.delete(runs.keys().next().value!);
    await this.context.globalState.update(STORE_RUN_TASKS_KEY, Object.fromEntries(runs));
  }
  /** The store skill the open task runs, or undefined. */
  storeRunFor(taskId: string | null | undefined): string | undefined {
    return taskId ? this.storeRuns().get(taskId) : undefined;
  }

  async beginAutomationConversation(): Promise<void> {
    if (!this.focusEditor()) await vscode.commands.executeCommand('hypeproof-chat.focus');
  }

  /** Compatibility entry: continue the same conversation without producing a manual JSON file. */
  async authorAutomationRecipe(_recipe: import('./automationProtocol').AutomationRecipe, goal: string): Promise<void> {
    if (this.hasActiveStream()) throw new Error('진행 중인 AI 작업이 끝난 뒤 다시 시작해 주세요.');
    if (/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}|(?:sk-|ghp_|xox[baprs]-)[A-Za-z0-9_-]{12,}/i.test(goal)) throw new Error('실제 이메일 주소나 비밀값을 지운 뒤 AI에게 요청해 주세요.');
    if (!this.focusEditor()) await vscode.commands.executeCommand('hypeproof-chat.focus');
    await this.handleSend('다음 업무를 자동화하고 싶어요. 필요한 의도를 먼저 파악한 뒤 스킬을 저장하고, 연결과 실행은 하나씩 질문해 주세요. 실제 계정과 명단은 비공개 질문으로 받아 주세요.\n\n' + goal.slice(0, 2000), []);
  }

  /**
   * REQ-STUDIO-PAGE-ERROR — the last page opened in the preview, and the first error it threw. A newer page takes both
   * away. While the coach works nothing is shown: a half-written page may throw and be whole a moment later.
   */
  private openPageLoad: string | null = null;
  private pageError: PageError | null = null;
  private countedPageError = "";
  private notePageOpened(load: string | null): void {
    this.openPageLoad = load;
    this.pageFileSaver?.clear();
    if (this.pageError && this.pageAsk?.ask.id === this.pageError.load) this.setPageAsk(null);
    this.pageError = null;
  }
  private notePageError(error: PageError): void {
    if (error.load !== this.openPageLoad || this.pageError) return;
    this.pageError = error;
    this.showPageError();
  }
  private showPageError(): void {
    const error = this.pageError;
    if (!error || this.activeStreams.size > 0 || this.instructorSeat) return;
    // One line at a time: a piece the coach just gave comes first, this one after the next answer.
    if (this.pageAsk && this.pageAsk.scope === this.turnRequestScope() && this.pageAsk.ask.id !== error.load) return;
    this.setPageAsk(pageErrorAsk(error));
    // The count carries no page text. The same error on a page opened again is one problem, not two.
    const same = JSON.stringify([error.name, error.text, error.file, error.line]);
    if (same === this.countedPageError) return;
    this.countedPageError = same;
    this.spool?.recordWorkflow({ event: "page_error_shown", payload: { preview: error.load.split(":")[0], name: error.name } });
  }

  /** CGP-ART-R-017 — the live preview follows file changes (따라 보기) only while a coach turn runs. */
  private syncCoachEditing(): void {
    this.liveServer?.setCoachEditing?.(this.activeStreams.size > 0);
    // A new message: the learner has read the answer to the button. The end of a turn takes only "코치가 아직 고치고 있어요" away.
    this.pageFileSaver?.clear(this.activeStreams.size > 0 ? undefined : "busy");
    this.showPageError();
  }

  hasActiveStream(): boolean { return !!this.attemptWrite || this.pendingSends > 0 || this.activeStreams.size > 0 || !!this.worldOpening || !!this.observationAssessment || (this.pendingApprovals?.size ?? 0) > 0; }
  /** REQ-STUDIO-QUIT-GUARD — chat surfaces that last reported a queued, unsent message. */
  private queuedSources = new Set<vscode.Webview>();
  quitGuardActivity(): QuitGuardActivity { return { turnRunning: this.hasActiveStream(), queuedUnsent: this.queuedSources.size > 0, previewBuilding: workPower.isHeld("preview-build") }; }
  /** #3411 — chat surfaces whose last saved composer state still holds unsent input. */
  private draftSources = new Set<vscode.Webview>();
  /** #3411 — everything an automatic idle restart could interrupt (see autoUpdate.idleApplyBlocker). */
  autoUpdateActivity(): { turnRunning: boolean; queuedUnsent: boolean; unsentDraft: boolean; processRunning: boolean; previewRunning: boolean; classHeld: boolean; chatIdleMs: number } {
    const processRunning = [...(this.processScopes?.values() ?? [])].some(registry => registry.list().length > 0);
    return {
      ...this.quitGuardActivity(),
      unsentDraft: (this.draftSources?.size ?? 0) > 0,
      processRunning,
      previewRunning: !!this.liveServer?.isListening?.(),
      classHeld: this.isClassUpdateHeld(),
      chatIdleMs: Date.now() - this.lastActivityAt,
    };
  }

  /**
   * CGP-SHELL-R-019 — the 팁 보기 choice of the seat the chat currently belongs to, for the start page's
   * settings row (CGP-SHELL-R-014), which has no lesson context of its own. One seat derivation, here.
   */
  lessonTipsState(): { on: boolean; seat: string } {
    return { on: this.lessonTips.on(this.context.globalState?.get(LESSON_TIPS_KEY)), seat: this.lessonTips.currentSeat };
  }

  /**
   * CGP-SHELL-R-019 — turn this seat's tips on or off and refresh the chat. The result says what happened, so a
   * caller can tell the learner: `stored` (kept for this seat), `memory-only` (no seat is known yet, e.g. before
   * the first config, or an empty seat: it lasts only for this window) or `refused` (not a boolean: nothing changes).
   */
  async setLessonTips(on: unknown): Promise<"stored" | "memory-only" | "refused"> {
    if (typeof on !== "boolean") return "refused";
    const next = this.lessonTips.write(this.context.globalState.get(LESSON_TIPS_KEY), on);
    if (next) await this.context.globalState.update(LESSON_TIPS_KEY, next);
    await this.postConfig();
    this.emitLessonTipsChanged();
    return next ? "stored" : "memory-only";
  }

  /** CGP-VOICE-R-018 — turn this seat's start and end sounds on or off and refresh the chat. Same results as setLessonTips. */
  async setVoiceSounds(on: unknown): Promise<"stored" | "memory-only" | "refused"> {
    if (typeof on !== "boolean") return "refused";
    const next = this.voiceSounds.write(this.context.globalState.get(VOICE_SOUNDS_KEY), on);
    if (next) await this.context.globalState.update(VOICE_SOUNDS_KEY, next);
    await this.postConfig();
    return next ? "stored" : "memory-only";
  }

  /** CGP-SHELL-R-014 — the start page's 팁 보기 row follows this choice; any press (either surface) or a seat switch fires. */
  // Created on first use, so a provider built without its constructor (test harnesses) still accepts a listener.
  private lessonTipsListeners?: Set<() => void>;
  onLessonTipsChanged(listener: () => void): () => void {
    (this.lessonTipsListeners ??= new Set()).add(listener);
    return () => { this.lessonTipsListeners?.delete(listener); };
  }
  private emitLessonTipsChanged(): void { for (const l of [...(this.lessonTipsListeners ?? [])]) { try { l(); } catch { /* a listener never breaks the chat */ } } }

  refreshConfig(): Promise<void> {
    return (async () => {
      await this.postConfig();
      await this.postHistory();
    })();
  }

  get isInstructor(): boolean | null {
    return this._instructorMode.isInstructor;
  }

  /**
   * The last instructor decision for this seat, whatever the instructor runtime (the decision is the whoami verdict
   * InstructorModeManager keeps per issuer token). postConfig sets it before the chalk-extension branch resets
   * `_instructorMode`: that reset stops Studio from running instructor turns and leaves `isInstructor` null.
   * invalidateProfile clears it until the next postConfig decides again.
   */
  private instructorSeat = false;
  /**
   * The same decision with its third answer (instructorSeatChoice.ts decidedSeat). `_instructorMode` is emptied after
   * every refresh, so its `isInstructor` cannot say "a learner, for sure". Functions that need a clear no read this.
   */
  private decidedSeat: DecidedSeat = "undecided";
  /** postConfig runs overlap (whoami waits up to 5 s); only the latest run, or a later clear, decides the seat. */
  private instructorSeatGen = 0;

  /**
   * Learner-only surfaces and learner record writes stay closed for an instructor seat. With the legacy runtime this
   * equals `isInstructor === true` after postConfig; with chalk-extension `isInstructor` is null and the seat decides.
   */
  learnerSurfaceClosed(): boolean { return ChatPanelProvider.learnerClosed(this); }
  /** Static, so a harness that calls a prototype method on a plain object (no instance fields) reads the same gate. */
  private static learnerClosed(p: ChatPanelProvider): boolean {
    return p._instructorMode?.isInstructor === true || p.instructorSeat === true;
  }

  get lastWhoamiStatus() {
    return this._instructorMode.lastWhoamiStatus;
  }

  private clearingHistory = false;
  async clearHistory(): Promise<void> {
    if (this.clearingHistory || this.taskChanging || this.connectionChanging || this.hasActiveStream()) return;
    this.clearingHistory = true;
    if (this.pendingPageAttachment) this.clearPageAttachment(); // CGP-ART-R-007 — a new conversation starts without the old page
    if (this.pendingFileAttachment) this.clearFileAttachment(); // CGP-CHAT-R-011 — and without the old file
    const key = this.historyKey();
    const taskStore = this.currentTaskStore?.();
    const taskId = taskStore?.getView().activeTaskId;
    try {
      // REQ-STUDIO-CLEAR-CHAT-WORDS: this empties the chat window only, so the dialog says what stays on the computer.
      const choice = await vscode.window.showWarningMessage(
        CLEAR_CHAT_QUESTION,
        { modal: true, detail: clearChatDetail(this.inTemporaryTask?.() === true) },
        "대화 지우기",
      );
      if (choice !== "대화 지우기" || this.hasActiveStream() || key !== this.historyKey()) return;
      if (this.taskChanging || this.connectionChanging || taskStore !== this.currentTaskStore?.() || taskId !== taskStore?.getView().activeTaskId) return;
      if (taskStore && taskId) {
        await taskStore.clearHistory(taskId);
        await this.post({ type: 'taskWorkspaceState', view: taskStore.getView() });
      }
      await this.context.workspaceState.update(key, []);
      await this.forgetStoppedMessages?.(taskId ?? undefined);
      await this.postStoppedMessages?.();
      if (this.interruptedHistory && this.interruptedHistory.scope === this.turnRequestScope()) {
        this.interruptedHistory = undefined;
        await this.post({ type: 'taskWorkspaceError', error: null, historySaveFailed: true });
      }
      // A5 — a new conversation starts the orchestrator session over (A4 report §9).
      this.orchestratorState = undefined;
      await this.forgetPageCards?.(taskId ?? "default");
      void this.post({ type: "history", messages: [] });
      void this.post({ type: "contextTrim", boundaryId: null });
      // A cleared chat starts a new conversation, not a new trial allowance.
      void this.post({ type: "aiDisclosure", text: this.aiDisclosure.noticeForHistoryClear() });
    } catch {
      const message = "대화 삭제를 완료하지 못했어요. 현재 기록을 확인하고 잠시 뒤 다시 시도해 주세요.";
      if (taskStore) await this.post({ type: 'taskWorkspaceError', error: message });
      else void vscode.window.showErrorMessage(message);
    } finally { this.clearingHistory = false; }
  }

  /**
   * #751 U3 — the turn-start preflight of a targeted lesson setting. Switch (owner window) or learn of a switch (any other
   * window), fetch the profile as a CANDIDATE, and adopt it only when the Service serves exactly that binding.
   */
  private async lessonBindingPreflight(): Promise<void> {
    const ops = this.opsObserver; if (!ops?.switchPendingSetting || !ops.knownBindingKey) return;
    let current = await this.ensureProfile(); if (!current?.lesson) return;
    const token = await this.context.secrets.get(TOKEN_KEY), base = tokenLessonSha(token); if (!token || !base) return;
    if (shouldRecheckEnforcement(current.lesson_binding, (await ops.holdsLessonSetting?.()) === true)) {
      const fresh = await this.fetchCandidateProfile(token);
      if (fresh?.lesson_binding?.enforced) { await this.adoptPreflightProfile(fresh, token); current = fresh; }
    }
    if (!current.lesson_binding?.enforced) return;
    const sw = await ops.switchPendingSetting(base);
    const plan = planPreflight(current.lesson_binding, sw, sw.state === "switched" ? null : await ops.knownBindingKey());
    if (plan.action === "proceed") { if (sw.state === "switched") await ops.confirmSettingBound?.(sw); return; }
    const candidate = await this.fetchCandidateProfile(token);
    if (!candidateMatches(plan, candidate)) {
      // Switched at the Service but not verified here: sending this turn with the old key would only be refused, and with a
      // guessed key it would run under a tool policy this window does not hold. Nothing is sent.
      if (plan.confirm) throw new LessonBindingPreflightError("수업 설정을 확인하지 못했습니다. 입력한 글과 첨부는 그대로입니다 — 잠시 뒤 다시 보내 주세요.");
      return;
    }
    const from = current.lesson_binding!, fromVersion = current.lesson?.version;
    await this.adoptPreflightProfile(candidate!, token);
    if (sw.state === "switched") await ops.confirmSettingBound?.(sw);
    this.spool?.recordLessonBinding({ from: { key: from.key, version: fromVersion }, to: { key: candidate!.lesson_binding!.key, version: candidate!.lesson?.version, source: candidate!.lesson_binding!.source, object_id: candidate!.lesson_binding!.object_id, revision: candidate!.lesson_binding!.revision } });
  }
  private async fetchCandidateProfile(token: string): Promise<ResolvedProfile | null> {
    const proxyUrl = vscode.workspace.getConfiguration("hypeproofChat").get<string>("proxyUrl", "https://api.hypeproof-ai.xyz/v1");
    const r = await fetchProfileResult({ proxyUrl, token }).catch(() => null);
    if (!r?.ok) return null;
    const connections = activityConnections(this.context);
    if (connections?.current) return r.profile.activity_id !== connections.current.serverId ? null : { ...r.profile, workspace_root: connections.current.workspace };
    return r.profile;
  }
  /**
   * TUX-SP-13 — re-read only the trial block after a trial turn so the header's passive line follows the Service (CU-13).
   * The profile read spends no attempt. Any failure keeps the last confirmed value; the turn's own error says what ended.
   */
  private async refreshTrialStatus(proxyUrl: string, token: string): Promise<void> {
    const r = await fetchProfileResult({ proxyUrl, token }).catch(() => null);
    const current = this.cachedProfile;
    if (!r?.ok || !r.profile.trial || r.profile.pass || !current?.trial || current.activity_id !== r.profile.activity_id) return;
    if (await this.context.secrets.get(TOKEN_KEY) !== token || this.cachedProfile !== current) return;
    this.cachedProfile = { ...current, trial: r.profile.trial };
    await this.postConfig();
  }
  /**
   * CGP-SHELL-R-024 — U3 switches a setting at the start of the learner's next turn, before that turn takes its profile.
   * The change line is posted now, placed before this turn's messages, instead of waiting for the turn to end.
   */
  private async adoptPreflightProfile(p: ResolvedProfile, token: string): Promise<void> {
    this.lessonPreflightAdopting = true;
    try { await this.adoptProfile(p, token); } finally { this.lessonPreflightAdopting = false; }
  }
  /** Same token, same activity: only what the lesson version decides changes (steps, AI name, model list, tool policy). */
  private async adoptProfile(p: ResolvedProfile, token: string): Promise<void> {
    if (await this.context.secrets.get(TOKEN_KEY) !== token) return;
    this.cachedProfile = p; this.profileFetchPromise = null;
    this.syncPlanFirstWithProfile();
    await this.rememberLinkSafety(p, token);
    await this.postConfig();
  }
  /** A turn refused under the lesson-binding contract. The Service's record decides how it ends; nothing is re-sent automatically. */
  private async endRefusedTurn(o: { code: string; streamId: string; proxyUrl: string; token: string | undefined; text: string; images?: string[]; toolMode?: TurnToolMode }): Promise<void> {
    const ending = refusedTurnEnding(o.token ? await fetchTurnState({ proxyUrl: o.proxyUrl, token: o.token, turnId: o.streamId }) : null);
    console.warn(`[lesson-binding] turn ${o.streamId} refused: ${o.code} → ${ending}`);
    if (ending === "restore_input") await this.post({ type: "inputRejected", text: o.text, images: o.images, toolMode: o.toolMode });
    await this.post({ type: "streamError", streamId: o.streamId, error: REFUSAL_COPY[ending] });
    // The next turn must start from what the Service runs now; a profile that cannot be verified stays as it is.
    if (o.token) { const candidate = await this.fetchCandidateProfile(o.token); if (candidate?.lesson_binding && candidate.lesson_binding.key !== this.cachedProfile?.lesson_binding?.key) await this.adoptProfile(candidate, o.token); }
  }

  /** Force re-fetch on next config push (e.g. after token change). */
  invalidateProfile(): void {
    this.personalContinuationPane?.dispose(); this.personalContinuationPane = undefined;
    this.writeApprovalRequest?.cancel(); this.browserApprovalRequest?.cancel(); this.commandApprovalRequest?.cancel();
    this.outboundApproval?.cancel(); this.folderConsentRequest?.cancel();
    this._annotationLeaveRequest?.cancel();
    this.profileGeneration++;
    this.observationAssessment?.abort();
    this.nativeObservation=null;
    this.nativeLearningPath=null;
    this.cachedProfile = null;
    this.servedWorkspaceRoot = null;
    this.profileFetchPromise = null;
    this.lastProfileFailure = null;
    void this.downloadWatcher?.reapply(); // CGP-KNOW-R-021 — no profile: downloads are denied until one loads
    this.activeCohortId = null;
    this.nativeHistoryScope = null;
    // CGP-AGENT-R-004 — a sign-in, sign-out or token change ends every "이번 작업 동안" allow.
    this.endTaskCommandAllows();
    this.preview?.forgetPageEntries?.(); // REQ-STUDIO-PREVIEW-STORAGE: left the class, or another person or activity
    this.doctor?.withdrawLine?.(); // its words and its button belong to the seat that is leaving
    // CGP-SHELL-R-024 — lines drawn while hidden belong to the seat that drew them; another seat must not count them.
    this.lessonLinesDrawnHidden?.clear();
    // CR-10 — the token changed: the delete command follows the new identity.
    void this.refreshCrBytesContext();
    // The profile is gone, and with it the publish button (token gate).
    this.refreshSitePublishContext();
    // The instructor seat goes with the profile until the next postConfig decides again; a run started
    // before this point cannot write its older decision (instructorSeatGen).
    this.instructorSeatGen = (this.instructorSeatGen ?? 0) + 1;
    this.instructorSeat = false;
    this.decidedSeat = "undecided";
    publishInstructorSeatContext(false);
    // #1298 — re-check instructor status + brief after token change.
    this._instructorMode.reset();
    // REQ-N11 — sign-out or another seat drops the saved link safety.
    void this.reconcileSavedLinkSafety();
  }

  /** #381 — cause of the most recent failed profile fetch, if any. */
  profileFailure(): ProfileFailure | null {
    return this.lastProfileFailure;
  }

  /**
   * Public so extension.ts can drive the naming flow at first launch /
   * when the user clicks the coach name in the header.
   */
  async runCoachNamingRitual(opts: { force?: boolean } = {}): Promise<void> {
    const profile = await this.ensureProfile();
    const mode = profile?.ux.coach.naming_mode ?? "fixed";
    if (mode === "fixed" && !opts.force) {
      // Nothing to ask — fixed name is server-driven (or fallback).
      return;
    }

    const namingPrompt = profile?.ux.coach.naming_prompt_md ?? "코치의 이름";
    const personalityPrompt = profile?.ux.coach.personality_prompt_md ?? "";
    const fallback = profile?.ux.coach.fallback_name ?? "코치";

    const existing = this.getCoach();
    const name = await vscode.window.showInputBox({
      title: stripMd(namingPrompt),
      prompt: "비워두면 기본 이름을 사용해요",
      placeHolder: fallback,
      value: opts.force ? existing.name : "",
      ignoreFocusOut: true,
    });
    if (name === undefined) return;       // user pressed Escape

    let personality = existing.personality;
    if (personalityPrompt) {
      const ans = await vscode.window.showInputBox({
        title: stripMd(personalityPrompt),
        prompt: "건너뛰어도 괜찮아요",
        placeHolder: "예: 친절하고 엉뚱한 친구",
        value: opts.force ? existing.personality : "",
        ignoreFocusOut: true,
      });
      // ans === undefined means user dismissed; preserve existing if force, clear otherwise
      personality = ans ?? (opts.force ? existing.personality : "");
    }

    const sanitized = sanitizeCoachInput(name.trim() || "", personality, fallback);
    const next: CoachInfo = { ...sanitized, configured: true };
    await this.context.globalState.update(this.coachKey(), next);
    await this.context.globalState.update(this.coachRitualDoneKey(), true);
    await this.postConfig();
  }

  /** Should extension.ts pop the naming ritual on this launch? */
  shouldOfferNamingRitual(profile: ResolvedProfile | null): boolean {
    const mode = profile?.ux.coach.naming_mode ?? "fixed";
    if (mode === "fixed") return false;
    const done = this.context.globalState.get<boolean>(this.coachRitualDoneKey(), false);
    if (!done) return true;
    return !!profile?.ux.coach.revisit_on_entry;
  }

  /**
   * A forced profile re-read that also republishes the panel config, so what the re-read changed
   * (CGP-SHELL-R-024: what the AI can do) reaches the chat before the next model call.
   */
  async refreshProfileAndConfig(): Promise<ResolvedProfile | null> {
    const profile = await this.ensureProfile(true);
    // A failed republish must not stop the caller (it did not post before); the next postConfig retries.
    await this.postConfig().catch((err) => console.warn("[capability-change] config republish after refresh failed:", err));
    return profile;
  }

  /** Eager profile fetch — called by extension.ts on activation. */
  async ensureProfile(forceRefresh = false): Promise<ResolvedProfile | null> {
    if (forceRefresh) {
      await this.profileFetchPromise;
      this.cachedProfile = null;
    }
    const connections=activityConnections(this.context);
    if (connections && !connections.matchesService) return null;
    if (this.cachedProfile) return this.cachedProfile;
    if (this.profileFetchPromise) return this.profileFetchPromise;

    const cfg = vscode.workspace.getConfiguration("hypeproofChat");
    const proxyUrl = cfg.get<string>("proxyUrl", "https://api.hypeproof-ai.xyz/v1");
    const token = await this.context.secrets.get(TOKEN_KEY);
    if (this.funnelStartupToken === undefined) this.funnelStartupToken = token ?? null;
    if (!token) {
      this.lastProfileFailure = null;
      // No seat yet (open entry before a grant): funnel events wait in memory.
      this.funnel.setTarget(undefined);
      this.helpLight?.setSeat(null);
      return null;
    }

    const generation=this.profileGeneration;
    this.profileFetchPromise = fetchProfileResult({ proxyUrl, token }).then(
      async (r) => {
        if(generation!==this.profileGeneration || await this.context.secrets.get(TOKEN_KEY)!==token)return null;
        // #381 — remember WHY, so the token-entry flow can say something the
        // participant can act on instead of one generic "확인이 안 돼요".
        this.lastProfileFailure = r.ok ? null : r.failure;
        this.opsObserver?.profileResult(r.ok ? { ok: true } : { ok: false, status: r.failure.status, code: r.failure.reason === "expired" ? "expired" : undefined, requestId: r.failure.requestId, network: r.failure.reason === "network" }, token);
        let p = r.ok ? r.profile : null;
        this.servedWorkspaceRoot = p?.workspace_root ?? null;
        if (connections?.current && p) {
          if (p.activity_id!==connections.current.serverId) p=null;
          else p={...p,workspace_root:connections.current.workspace};
        }
        this.cachedProfile = p;
        this.profileFetchPromise = null;
        this.syncPlanFirstWithProfile();
        // #278 — gate the "페이지를 코치에게" toolbar button to opted-in cohorts.
        void vscode.commands.executeCommand(
          "setContext",
          "hypeproof-chat.pageContextEnabled",
          p?.input?.page_context === true,
        );
        // CR-02 (recon R3) — mirror the Curriculum Runtime switch; CR commands are gated on it.
        void vscode.commands.executeCommand("setContext", CR_CONTEXT_KEY, crContextKeyValue(p));
        // Learning wiki and deck generator commands follow the cohort's own switch.
        void vscode.commands.executeCommand("setContext", "hypeproof-chat.learningWikiEnabled", p?.learning_wiki?.enabled === true);
        // One-click publish: the button shows only where the served profile allows it.
        this.refreshSitePublishContext();
        if (!isCurriculumRuntimeEnabled(p)) this.clearElementContext();
        // CR-10 — the delete command follows whoever is signed in now (no disk I/O).
        void this.refreshCrBytesContext();
        // #306 — mirror the cohort's browser_session onto the hardened-session
        // settings the fork core patch reads (minor cohorts → persist:hp-safe).
        await this.applyBrowserSafety(p);
        if (p) await this.rememberLinkSafety(p, token);
        this.activeCohortId = extractCohortIdUnverified(token) ?? null;
        this.nativeHistoryScope=(p?.access_identity?.kind==='account')?p.access_identity.scope:(p?.observation||this.activeCohortId==='studio-native-trial')?'native-'+(p?.observation?.scope??createHash('sha256').update(token).digest('hex')):null;
        // Task E — a resolved profile means we have a usable token; start the
        // chat-independent ping. Failures back off inside the pinger.
        // studio-funnel-events — a trial grant never posts to the session-only /v1/trace/event,
        // whatever the funnel probe says; everything else keeps its liveness exactly as before.
        if(p?.access_identity?.kind!=='account' && usesTraceRoute(decodeTokenPayloadUnverified(token)))this.startLiveness();else this.stopLiveness();
        // A failed profile read keeps the seat: a light that is on must not vanish with a short loss of the network.
        if (p) this.helpLight?.setSeat(p.minor_cohort === true && !this._instructorMode.isInstructor && usesTraceRoute(decodeTokenPayloadUnverified(token))
          ? createHash('sha256').update(token).digest('hex') : null);
        void this.refreshFunnelTarget(p, token, proxyUrl);
        await this.migrateLegacyStateForActiveCohort();
        // Apply tone-appropriate labels to the preview panel (#159).
        const labels = labelsForProfile(p);
        this.preview.setLabels({
          title: labels.previewTitle,
          placeholder: labels.previewPlaceholder,
          emoji: labels.namingEmoji,
        });
        return p;
      },
      () => {
        this.profileFetchPromise = null;
        return null;
      },
    );
    return this.profileFetchPromise;
  }

  // -------------------------------------------------------------------------
  // Internal
  // -------------------------------------------------------------------------

  private getCoach(): CoachInfo {
    return this.context.globalState.get<CoachInfo>(this.coachKey(), {
      name: "",
      personality: "",
      configured: false,
    });
  }

  /**
   * #747 — the AI's display name for THIS seat: the lesson/cohort-fixed name
   * (ux.coach fixed precedence, #140 / ADR-0005), else the student's stored
   * name, else "코치". Every host-side sentence that names the AI (approval
   * modals, degraded notice, page-attach notice, start page) uses this, so a
   * lesson called "제작 파트너" is "제작 파트너" everywhere, not only in the header.
   */
  coachDisplayName(profile: ResolvedProfile | null = this.cachedProfile): string {
    return resolveCoach(this.getCoach(), profile).name;
  }

  /**
   * #747 — true when the displayed name was actually chosen: fixed by the
   * cohort/lesson, or named by this student. False means a `user_names_it`
   * seat that has not been through the naming step, where the start page
   * should describe the mode instead of showing the placeholder as a name.
   */
  coachNameIsChosen(profile: ResolvedProfile | null = this.cachedProfile): boolean {
    return profile?.ux.coach.naming_mode === "fixed" || this.getCoach().configured;
  }

  /**
   * Save the latest game to the workspace root as index.html so it persists
   * and is GitHub-Pages-ready. No approval modal — this is the kid saving
   * their own game in their own workspace (the core flow), not an AI-initiated
   * arbitrary file write.
   */
  /**
   * #371 — persist the coach's ```agent-md handoff fence to workspace/agent.md
   * (same sanctioned workspace-write pattern as index.html, REQ-D5). Surfaced
   * as a toolLog line so the participant knows the file exists.
   */
  private async saveAgentMdIfPresent(text: string, streamId?: string): Promise<void> {
    const md = extractAgentMd(text);
    if (!md) return;
    const folders = vscode.workspace.workspaceFolders;
    if (!folders || folders.length === 0) return;
    if (this.folderWriteBlocked(path.join(folders[0].uri.fsPath, "agent.md"), streamId)) return;
    try {
      const target = vscode.Uri.joinPath(folders[0].uri, "agent.md");
      await vscode.workspace.fs.writeFile(target, Buffer.from(md, "utf8"));
      noteHostWrite([{ absPath: target.fsPath, data: md }], "ai"); // the coach's own fence
      if (streamId) {
        this.postToolLog(streamId, {
          id: randomId(),
          icon: "📝",
          label: "agent.md 저장됨 — 작업 폴더에서 확인하세요",
          state: "done",
        });
      }
    } catch {
      // Non-fatal: the coach's reply already tells the user to copy manually.
    }
  }

  // ── Task E — liveness (heartbeat + artifactChanged) ───────────────────────

  /**
   * POST one liveness event to the worker. Never throws and never surfaces to
   * the participant: telemetry that can interrupt a kid mid-turn is worse than
   * telemetry that is missing.
   *
   * `x-hps-client-version` is what lets the instructor board say "this seat is
   * still on last week's build". It is optional on the worker side on purpose —
   * the worker deploys in 30 seconds, the app takes 1–2 hours plus a reinstall,
   * so an old client sending none of this is the normal path.
   */
  private async postLivenessEvent(
    ev: LivenessEvent,
  ): Promise<{ ok: boolean; status: number }> {
    const cfg = vscode.workspace.getConfiguration("hypeproofChat");
    const proxyUrl = cfg.get<string>("proxyUrl", "https://api.hypeproof-ai.xyz/v1");
    const token = await this.context.secrets.get(TOKEN_KEY);
    // No token yet (the participant hasn't pasted one) is TRANSIENT, not a
    // rejection — status 0 makes the pinger back off and retry rather than
    // stopping for good.
    if (!token) return { ok: false, status: 0 };
    // studio-funnel-events — the trace route refuses a trial grant (403 session_inactive); do not send.
    if (!usesTraceRoute(decodeTokenPayloadUnverified(token))) return { ok: false, status: 0 };
    const version = this.context.extension?.packageJSON?.version;
    try {
      const res = await fetch(`${proxyUrl.replace(/\/$/, "")}/trace/event`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${token}`,
          "content-type": "application/json",
          ...(typeof version === "string" && version ? { "x-hps-client-version": version } : {}),
        },
        body: JSON.stringify(ev),
      });
      this.opsObserver?.traceResult(res.status);
      return { ok: res.ok, status: res.status };
    } catch {
      return { ok: false, status: 0 };
    }
  }

  /** Start the 45 s ping. Idempotent — a second call is a no-op. */
  startLiveness(): void {
    if (this.heartbeat) return;
    this.heartbeat = startHeartbeat({
      send: (ev) => this.postLivenessEvent(ev),
      idleMs: () => Date.now() - this.lastActivityAt,
      setInterval: (fn, ms) => setInterval(fn, ms),
      clearInterval: (h) => clearInterval(h as ReturnType<typeof setInterval>),
      log: (line) => this.coachLine(line),
      onStopped: () => {
        this.heartbeat = null;
      },
    });
    this.context.subscriptions.push({ dispose: () => { this.stopLiveness(); this.helpLight?.dispose(); } });
  }

  /** studio-funnel-events — one App funnel event; validated, whitelisted and fire-and-forget. */
  funnelEmit(event: unknown): void {
    this.funnel.emit(event);
  }

  /** Free start (SPEC iteration 4 §1.5) — `trial_entry` reports the claim's outcome for this token. Memory only. */
  noteFreeClaim(token: string, outcome: "granted" | "reused"): void {
    this.funnelClaimHint = { token, outcome };
  }

  /**
   * studio-funnel-events — point the reporter at the Service route for this seat.
   * Not a trial grant → off. A trial grant → GET /v1/trial/events once per token; only a
   * `hps-trial-funnel/1` answer turns it on (404 while the Service flag is off). A network
   * failure leaves it "unknown" so the next profile read probes again. A failed profile read keeps
   * an already-probed token's target (see funnelProfileStep). Never throws.
   */
  private async refreshFunnelTarget(p: ResolvedProfile | null, token: string, proxyUrl: string): Promise<void> {
    try {
      const payload = decodeTokenPayloadUnverified(token);
      const step = funnelProfileStep({ profileOk: !!p, trialGrant: isTrialGrantToken(payload), token, probedToken: this.funnelProbedToken });
      if (step === "keep") return;
      if (step === "unknown") { this.funnelProbedToken = null; this.funnel.setTarget(undefined); return; }
      if (step === "off") { this.funnelProbedToken = null; this.funnel.setTarget(null); return; }
      if (!p) return;
      this.funnelProbedToken = token;
      const url = trialEventsUrl(proxyUrl);
      let probe: ReturnType<typeof parseTrialEventsProbe>;
      try {
        const res = await fetch(url, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(10_000) });
        probe = parseTrialEventsProbe(res.status, res.status === 200 ? await res.json().catch(() => null) : null);
      } catch {
        this.funnelProbedToken = null;
        return;
      }
      if (await this.context.secrets.get(TOKEN_KEY) !== token) return;
      if (!probe) { this.funnel.setTarget(null); return; }
      this.funnel.setTarget({ url, token, events: probe.events });
      if (p.access_identity?.kind !== 'account') this.stopLiveness();
      const version = this.context.extension?.packageJSON?.version;
      this.funnel.emit({
        type: "trial_entry",
        outcome: this.funnelClaimHint?.token === token ? this.funnelClaimHint.outcome
          : entryOutcome({ account: p.access_identity?.kind === 'account' || typeof payload?.personal_account === "string", token, startupToken: this.funnelStartupToken }),
        app_version: typeof version === "string" ? version : undefined,
        os: funnelOs(process.platform),
      });
    } catch (err) {
      this.coachLine(`[funnel] target not set: ${err instanceof Error ? err.message : "unknown"}`);
    }
  }

  stopLiveness(): void {
    const h = this.heartbeat;
    this.heartbeat = null;
    h?.stop(); // onStopped nulls the field too — idempotent either way.
  }

  /**
   * Report that the participant's artifact changed — a digest and a length,
   * nothing else. Silent when the bytes are identical to the last report
   * (see ArtifactChangeGate).
   */
  private emitArtifactChanged(content: string): void {
    const ev = this.artifactGate.next(content);
    if (!ev) return;
    void this.postLivenessEvent(ev);
  }

  /** REQ-STUDIO-ARTIFACT-PROVENANCE — who the next page/engine save is recorded as (revealBuilt sets it). */
  private revealWriter: HostWriteActor = "studio";

  /** False only when the folder choice kept it off disk (the reply still renders from memory). */
  private async saveGameToWorkspace(html: string, streamId?: string): Promise<boolean> {
    const folders = vscode.workspace.workspaceFolders;
    if (!folders || folders.length === 0) return true;
    if (this.folderWriteBlocked(path.join(folders[0].uri.fsPath, "index.html"), streamId)) return false;
    try {
      const root = folders[0].uri;
      const target = vscode.Uri.joinPath(root, "index.html");
      await vscode.workspace.fs.writeFile(target, Buffer.from(html, "utf8"));
      // Task E — "the coach ran for four minutes; did anything change?"
      noteHostWrite([{ absPath: target.fsPath, data: html }], this.revealWriter);
      this.emitArtifactChanged(html);
    } catch {
      // Non-fatal: preview still works even if the save fails.
    }
    return true;
  }

  /** Developer record of an SdkUnavailableError, verbatim (REQ-M30 ③; REQ-M45 keeps it when no fallback runs). */
  private logSdkUnavailable(reason: string): void {
    this.ensureLogChannel().appendLine(sdkFallbackLogLine(reason, new Date()));
  }

  /**
   * #476 — records the agent-sdk → proxy fallback for **three audiences**.
   *
   * 1. The developer — a dedicated output channel. The previous `console.warn` left
   *    nothing even in `exthost.log`, because the extension had `createOutputChannel`
   *    nowhere at all; on the day of the incident the string `[coach]` appeared 0
   *    times across every session. Checking after the fact was simply impossible. The
   *    raw reason is carried verbatim — the `SdkUnavailableError` message already
   *    lists the 4 candidate interpretations.
   * 2. The participant — one line in the conversation timeline (once per session). It
   *    says both what no longer works and what does.
   * 3. The instructor — no separate channel was built. That one line on the student's
   *    screen is the real thing an instructor walking the room can see, and it stays
   *    in the conversation record (REQ-C17), so it is visible after the fact too.
   *    Signalling the worker as well, to see it per classroom in `/console`, is left
   *    as separate work.
   *
   * Telling the coach itself is the **worker's** job — `degradedRuntimeNoticeFor`
   * (translate.ts). The runtime's ground truth is the route and the prompt's owner is
   * the worker, so it lands with a deploy and needs no app release.
   */
  private noteSdkFallback(reason: string, streamId: string): void {
    this.logSdkUnavailable(reason);

    // Once per session. The fallback keeps happening on that machine (without the
    // seed the next turn is the same), so attaching it every turn means nobody reads
    // it from the second one on and the record gets buried under warnings.
    if (this.fallbackNoticeShown) return;
    this.fallbackNoticeShown = true;
    // CGP-AGENT-R-003: the capability card now follows the proxy runtime.
    void this.postConfig();
    // A class seat gets the sentence of the line above the chat (REQ-STUDIO-DOCTOR); the chat view draws it only while that line is away.
    this.postToolLog(streamId, {
      id: degradedLineId(streamId),
      icon: "",
      label: this.classLearnerSeat() ? DOCTOR_CLASS_SDK_TEXT : coachDegradedNotice(this.coachDisplayName(), profileAudience(this.cachedProfile)),
      state: "done",
    });
  }

  /** D-028 — this panel's staging folder, created on the first attached photo. */
  private imageStaging: ImageStaging | null = null;
  private imageStagingScope: string | undefined;
  private webPhotoRequests?: Map<string, (base64?: string) => void>;

  /** Chromium owns decoding/rotation/encoding; this host owns the strict per-photo deadline. */
  private async prepareWebPhoto(stageId: string): Promise<boolean> {
    const staging = this.imageStaging;
    const scope = this.turnRequestScope(), root = this.resolveCoachCwd();
    if (!staging) return false;
    const current = () => this.imageStaging === staging && scope === this.turnRequestScope()
      && root === this.resolveCoachCwd() && this.isImageFilesEnabled();
    const prepared = await staging.prepareWebPhoto(stageId, (name, bytes) => new Promise<Buffer | undefined>(resolve => {
      const requestId = randomId();
      const started = performance.now();
      const requests = this.webPhotoRequests ??= new Map();
      const finish = (base64?: string) => {
        if (!requests.delete(requestId)) return;
        clearTimeout(timer);
        const timely = performance.now() - started < 15000;
        const bounded = typeof base64 === 'string' && base64.length <= Math.ceil(bytes.length / 3) * 4;
        resolve(current() && timely && bounded ? Buffer.from(base64!, 'base64') : undefined);
      };
      const timer = setTimeout(() => finish(), 15000);
      requests.set(requestId, finish);
      const ext = attachedImageExt(name, '') ?? 'jpeg';
      const mime = ext === 'jpg' ? 'image/jpeg' : `image/${ext}`;
      void Promise.resolve().then(() => this.post({ type: 'convertWebPhoto', requestId, name,
        dataUrl: `data:${mime};base64,${bytes.toString('base64')}` })).then(sent => {
        if (sent === false) finish();
      }).catch(() => finish());
    }));
    return prepared && current();
  }
  private ensureAttachmentStaging(): ImageStaging {
    const scope = `${this.turnRequestScope()}|${this.resolveCoachCwd() ?? ''}`;
    if (this.imageStaging && this.imageStagingScope !== scope) { this.imageStaging.dispose(); this.imageStaging=null; this.nativePhotos?.clear(); }
    if (!this.imageStaging) {
      const location=stagingRootFor(os.tmpdir(),process.pid,randomId());
      this.imageStaging=new ImageStaging(location.rootParent,location.root);this.imageStaging.purgeLeftovers();
    }
    this.imageStagingScope=scope;return this.imageStaging;
  }


  /**
   * D-028 — keep a photo dropped or pasted into the chat until the message is sent. Only a
   * cohort with `input.image_files` takes photos this way; a refusal goes back to the panel
   * so a failed chip remains available for targeted retry.
   */
  private async stageAttachedImage(stageId: string, name: string, mime: string, base64: string): Promise<void> {
    const refusal = this.stageImageBytes(stageId, name, mime, Buffer.from(base64, "base64"));
    if (refusal) void this.post({ type: "imageStageRefused", stageId, reason: refusal });
    else if (await this.prepareWebPhoto(stageId)) {
      void this.post({ type: "imageStagedByHost", stageId, name: this.imageStaging!.name(stageId) });
    }
  }

  /** Keep the bytes in the staging folder; returns the refusal shown to the participant, or null. */
  private stageImageBytes(stageId: string, name: string, mime: string, bytes: Buffer): string | null {
    if (!this.isImageFilesEnabled()) return "이 수업에서는 사진을 붙일 수 없어요.";
    // CGP-KNOW-R-029 — a photo would be kept in the staging folder; a temporary task takes none.
    if (this.inTemporaryTask()) return TEMPORARY_TASK_NO_IMAGES;
    this.ensureAttachmentStaging();
    const refusal = attachedImageRefusal({ name, mime, bytes: bytes.length, alreadyStaged: this.imageStaging?.has(stageId) ? 0 : this.imageStaging?.count() ?? 0 });
    if (refusal) return refusal;
    try {
      this.ensureAttachmentStaging();
      this.imageStaging!.stage(stageId, safeAttachedImageName(name, attachedImageExt(name, mime) ?? "jpg"), bytes);
      return null;
    } catch (err) {
      console.warn("[attached-images] staging failed:", err);
      return "사진을 잠시 보관하지 못했어요. 다시 끌어다 놓아 주세요.";
    }
  }

  /** D-028 — does this cohort take photos into the chat as files? */
  isImageFilesEnabled(): boolean {
    return this.cachedProfile?.input?.image_files === true;
  }

  /** D-028 — is this file already inside the class folder (an existing photo being viewed)? */
  isInsideWorkspace(fsPath: string): boolean {
    const roots = [this.resolveCoachCwd(), ...(vscode.workspace.workspaceFolders ?? []).map((f) => f.uri.fsPath)].filter(
      (r): r is string => !!r,
    );
    return roots.some((r) => {
      const rel = path.relative(r, fsPath);
      return !!rel && !rel.startsWith("..") && !path.isAbsolute(rel);
    });
  }

  /**
   * D-028 — a photo dropped onto Studio from Finder. VS Code takes such a drop before the
   * chat webview sees it and opens the file as an editor tab (see #384), so extension.ts
   * hands the opened file here: it is staged like a dropped photo and its chip appears in
   * the chat. Returns false when it was not taken (the reason is shown in the chat).
   */
  private editorPhotoCompletions?: Map<string, () => Promise<void>>;
  // Keep native attachments until send/discard, including when the only chat is closed.
  private nativePhotos?: Map<string, {
    message: Extract<HostMessage, { type: 'imageStagedByHost' }>;
    staging: ImageStaging; scope: string; root: string | undefined; file: string; retryId?: string; deliveryId?: string;
  }>;
  private currentNativePhoto(stageId: string) {
    const photo = this.nativePhotos?.get(stageId);
    if (!photo) return;
    if (this.imageStaging !== photo.staging || !photo.staging.has(stageId)
      || photo.scope !== this.turnRequestScope() || photo.root !== this.resolveCoachCwd() || !this.isImageFilesEnabled()
      || (photo.retryId && !this.failedAttachmentReads.has(photo.retryId))) {
      this.nativePhotos?.delete(stageId);
      return;
    }
    return photo;
  }
  private async deliverNativePhoto(stageId: string): Promise<boolean> {
    const photo = this.currentNativePhoto(stageId);
    if (!photo) return false;
    // Transport acceptance is not evidence that React has displayed the attachment.
    // Each replay gets its own receipt so an older webview cannot complete it.
    const deliveryId = photo.deliveryId = randomId();
    const sent = await this.post({ ...photo.message, deliveryId }).catch(() => false);
    if (!sent && photo.deliveryId === deliveryId) photo.deliveryId = undefined;
    return !!sent;
  }
  private async nativePhotoVisible(stageId: string, deliveryId: string): Promise<void> {
    const photo = this.currentNativePhoto(stageId);
    if (!photo || !deliveryId || photo.deliveryId !== deliveryId) return;
    photo.deliveryId = undefined;
    if (photo.retryId) {
      this.failedAttachmentReads.delete(photo.retryId);
      void this.post({ type: 'attachmentFailureResolved', id: photo.retryId });
      photo.retryId = undefined;
    }
    const attached = this.editorPhotoCompletions?.get(photo.file);
    this.editorPhotoCompletions?.delete(photo.file);
    try { await attached?.(); } catch { /* focus/close failure does not undo attachment */ }
  }
  async stageImageFromFile(fsPath: string, attached?: () => Promise<void>): Promise<boolean> {
    if (attached) (this.editorPhotoCompletions ??= new Map()).set(fsPath, attached);
    return this.attachNativeImageFile(fsPath, true);
  }
  async attachNativeImageFile(fsPath: string, asFile: boolean, retryId?: string): Promise<boolean> {
    const scope = this.turnRequestScope(), root = this.resolveCoachCwd();
    const allowed = () => asFile ? this.isImageFilesEnabled() : this.isImagePasteEnabled();
    if (!allowed()) { if (retryId) this.failAttachmentRead(fsPath, asFile ? 'photo' : 'image', '지금은 이 파일을 붙일 수 없어요. 파일을 빼거나 활동 권한을 확인해 주세요.', retryId); return false; }
    const name = attachmentDisplayName(path.basename(fsPath));
    const ext = attachedImageExt(name, '') ?? '';
    const mime = ext === 'jpg' || ext === 'jpeg' ? 'image/jpeg' : ext ? `image/${ext}` : '';
    try {
      const bytes = Buffer.from(await withAttachmentDeadline(Promise.resolve(vscode.workspace.fs.readFile(vscode.Uri.file(fsPath)))));
      if (retryId && !this.failedAttachmentReads.has(retryId)) return false;
      if (scope !== this.turnRequestScope() || root !== this.resolveCoachCwd()) { if (retryId) this.failedAttachmentReads.delete(retryId); return false; }
      if (!allowed()) { if (retryId) this.failAttachmentRead(fsPath, asFile ? 'photo' : 'image', '권한이 바뀌었어요. 파일을 빼거나 권한을 확인해 주세요.', retryId); return false; }
      const stageId = randomId().replace(/[^A-Za-z0-9_-]/g, '');
      const refusal = asFile ? this.stageImageBytes(stageId, name, mime, bytes)
        : bytes.length === 0 ? FILE_REFUSAL_COPY.empty : null;
      if (refusal) { this.failAttachmentRead(fsPath, asFile ? 'photo' : 'image', refusal, retryId); return false; }
      const dataUrl = `data:${mime};base64,${bytes.toString('base64')}`;
      if (asFile) {
        if (!await this.prepareWebPhoto(stageId)) return false;
        if (retryId && !this.failedAttachmentReads.has(retryId)) { this.imageStaging?.discard(stageId); return false; }
        (this.nativePhotos ??= new Map()).set(stageId, {
          message: { type: 'imageStagedByHost', stageId, name: this.imageStaging!.name(stageId), ...(bytes.length <= 8 * 1024 * 1024 ? { dataUrl } : {}) },
          staging: this.imageStaging!, scope, root, file: fsPath, retryId,
        });
        if (!await this.deliverNativePhoto(stageId)) {
          // ready will replay the retained attachment before completing the editor drop.
          await vscode.commands.executeCommand('hypeproof-chat.panel.focus');
        }
        return true;
      }
      else this.attachImageDataUrl(dataUrl, name);
      if (retryId) { this.failedAttachmentReads.delete(retryId); void this.post({ type: 'attachmentFailureResolved', id: retryId }); }
      return true;
    } catch (error) {
      if ((!retryId || this.failedAttachmentReads.has(retryId)) && scope === this.turnRequestScope() && root === this.resolveCoachCwd()) this.failAttachmentRead(fsPath, asFile ? 'photo' : 'image', attachmentReadFailure(error), retryId);
      return false;
    }
  }

  /** Actual safe writes before optimistic UI send; retries use cached successful destinations. */
  private prepareAttachments(files: Array<{ id: string; stageId?: string; dataUrl?: string }>, sketch = false): { relPaths: string[]; pastedPaths: string[]; failures: import("./attachmentFailure").AttachmentFailure[]; stageIds: string[] } {
    const relPaths: string[] = [], pastedPaths: string[] = [], failures: import("./attachmentFailure").AttachmentFailure[] = [], stageIds: string[] = [];
    if (!Array.isArray(files) || files.length > 14 || files.some(f=>!f || typeof f.id!=="string" || f.id.length>128) || files.filter(f=>f.dataUrl!==undefined).length>4 || files.filter(f=>f.stageId!==undefined).length>10) return { relPaths, pastedPaths, failures: [{id:"limit",name:"첨부 파일",reason:ATTACHMENT_FAILURE_COPY.tooMany,final:true}], stageIds };
    const root = this.resolveCoachCwd();
    if (sketch) {
      const parsed = files.length === 1 && !files[0].stageId && typeof files[0].dataUrl === 'string' && files[0].dataUrl.length <= 12 * 1024 * 1024 ? parsePastedImage(files[0].dataUrl) : null;
      const validPng = parsed?.mime === 'image/png' && Buffer.from(parsed.base64, 'base64').subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]));
      if (!root || !validPng || !this.isImagePasteEnabled()) return { relPaths, pastedPaths, stageIds, failures: [{id:files[0]?.id ?? 'sketch',name:'그림',reason:!root ? '작업 폴더를 연 뒤 그림을 붙여 주세요.' : '지금은 이 그림을 저장할 수 없어요. 이미지 권한과 그림을 확인해 주세요.'}] };
    }
    if (files.length) this.ensureAttachmentStaging();
    for (const file of files) {
      const name = file.stageId ? this.imageStaging?.name(file.stageId) ?? "사진" : "붙인 이미지";
      // As on main (savePastedImages): with no work folder a pasted image has no save target and still
      // rides inline to the model, so it is not a preparation failure. Staged photo files still fail.
      if (!root && file.dataUrl !== undefined) continue;
      try {
        if (!root || this.connectionChanging || this.taskChanging || (file.dataUrl ? !this.isImagePasteEnabled() : !this.isImageFilesEnabled())) throw new Error("attachment_unavailable");
        const refusal = this.folderWriteRefusalFor(path.join(root, file.dataUrl ? PASTED_IMAGE_DIR : ATTACHED_IMAGE_DIR));
        if (refusal) { failures.push({id:file.id,name,reason:refusal}); continue; }
        let stageId = file.stageId;
        if (file.dataUrl !== undefined) {
          if (typeof file.dataUrl !== "string" || file.dataUrl.length > 12 * 1024 * 1024) throw new Error("attachment_too_large");
          const parsed = parsePastedImage(file.dataUrl);
          if (!parsed) throw new Error("attachment_format");
          stageId = `paste-${createHash("sha256").update(file.dataUrl).digest("hex").slice(0,40)}`;
          const staging=this.ensureAttachmentStaging();
          if (!staging.has(stageId)) staging.stage(stageId, sketch ? pastedImageName(new Date(), 1, "png") : `붙인-이미지.${parsed.ext}`, Buffer.from(parsed.base64,"base64"));
        }
        if (!stageId || !this.imageStaging) throw new Error("missing_stage");
        const result = this.imageStaging.commit([stageId], root, file.dataUrl ? PASTED_IMAGE_DIR : ATTACHED_IMAGE_DIR);
        stageIds.push(stageId);
        if (result.failed) failures.push({id:file.id,name,reason:result.failures[0]?.reason ?? "사진을 저장하지 못했어요. 다시 시도해 주세요."});
        else (file.dataUrl ? pastedPaths : relPaths).push(...result.relPaths);
      } catch (error) { failures.push({id:file.id,name,reason:attachmentReadFailure(error)}); }
    }
    return { relPaths, pastedPaths, failures, stageIds };
  }

  /** #278 Phase 1 — does this cohort's profile request the native live-server preview? */
  private isLiveServerPreview(): boolean {
    return this.cachedProfile?.preview?.type === "live_server";
  }

  /**
   * **Before** a new world is written to index.html, archive the current one as
   * '이전 세상/<title>.html'.
   *
   * 2026-08-20 (#649) — it used to skip the whole thing when
   * `lastPrebuiltWorld === nextId`. That rule caused a real incident: "water instead
   * of fire in 초코's world" fetched 초코's world again, and because it was the same
   * world the archive was skipped and the index.html the child had spent a long time
   * editing was overwritten. The criterion is now **content**, not id — if the
   * current file differs from the HTML about to be written, it is always archived,
   * even when the same world was clicked again. A failed archive does not block
   * opening the world (the child's screen comes first).
   */
  private async archiveCurrentWorld(nextHtml: string, streamId?: string): Promise<string | null> {
    const cwd = this.resolveCoachCwd();
    if (!cwd) return null;
    let html: string;
    try {
      const bytes = await vscode.workspace.fs.readFile(vscode.Uri.file(path.join(cwd, "index.html")));
      html = Buffer.from(bytes).toString("utf8");
    } catch {
      return null; // no file means there is nothing to archive
    }
    if (!shouldArchiveWorld(html, nextHtml)) return null;
    if (this.folderWriteBlocked(path.join(cwd, WORLD_ARCHIVE_DIR), streamId)) return null;
    try {
      const dir = vscode.Uri.file(path.join(cwd, WORLD_ARCHIVE_DIR));
      await vscode.workspace.fs.createDirectory(dir);
      let taken: string[] = [];
      try {
        taken = (await vscode.workspace.fs.readDirectory(dir)).map(([name]) => name);
      } catch {
        /* the empty folder we just created */
      }
      const name = worldArchiveFileName(worldArchiveTitle(html), taken);
      // 2026-08-20 review — putting the source in as-is means the archived copy
      // **does not open**: a world's HTML calls `<script src="engine.js">` by relative
      // path, and since it is saved under '이전 세상/' it went looking for
      // `이전 세상/engine.js` → 404 → S_* ReferenceError → a black screen. On top of
      // that the engine now differs per world (#644) — keeping one copy in the folder
      // is not enough either. So the archived copy **inlines** that world's engine and
      // is complete in itself.
      const body = await this.inlineEngineIfNeeded(html);
      await vscode.workspace.fs.writeFile(
        vscode.Uri.file(path.join(cwd, WORLD_ARCHIVE_DIR, name)),
        Buffer.from(body, "utf8"),
      );
      // An archive that happens silently is the same as no archive — the child does
      // not know a backup was made and asks "where did the one from before go?". An
      // archive that happened inside a turn leaves one line.
      if (streamId) {
        this.postToolLog(streamId, {
          id: randomId(),
          icon: "📦",
          label: `고치던 세상을 「${WORLD_ARCHIVE_DIR}」 폴더에 넣어 뒀어요 — ${name}`,
          state: "done",
        });
      }
      return name;
    } catch (e) {
      console.warn(`[world] 이전 세상 보관 실패: ${String(e).slice(0, 120)}`);
      return null;
    }
  }


  /**
   * "갤러리에 올리기" — sends the current world to the lab gallery.
   *
   * ## What is uploaded
   *
   * Not the last HTML on the chat screen but **the work folder's `index.html`**. The
   * child also edits the file directly without going through the coach (that is one
   * of this lesson's goals), and what was edited that way is what has to go up.
   * `engine.js` is inlined to make it **one single page** — the gallery takes exactly
   * one file, and the relative `<script src="engine.js">` 404s there
   * (`archiveCurrentWorld` does the same thing for the same reason).
   *
   * ## Whose it is is NOT decided here
   *
   * Only the token is sent. The name and seat number are looked up by the server on
   * the distribution board — the child never retypes their own name, and there is no
   * room to write someone else's.
   *
   * ## Failures are not swallowed
   *
   * It is a button pressed explicitly, so the result has to be visible on screen. The
   * Korean sentence the server produced is handed to the webview as it is
   * (`publishResult`). A VS Code toast is not used because the integrated browser
   * stops on a notification (the same reason as #308).
   */
  private galleryPublishing = false;
  private async publishToGallery(): Promise<void> {
    if (this.galleryPublishing) return;
    this.galleryPublishing = true;
    const generation = this.profileGeneration;
    try {
    const fail = (message: string) =>
      void this.post({ type: "publishResult", state: "error", message });

    // #748 — the profile owns the publishing policy. This check comes **before** the
    // world / token / folder ones: a seat that is not permitted must not be handed a
    // next-step hint like "open a world first". That reads as something that would
    // work if they did it.
    const allowed = galleryPublishAllowed(this.cachedProfile?.publishing);
    if (!allowed.ok) return fail(allowed.message);

    const worldId = this.lastPrebuiltWorld;
    if (!worldId) return fail("먼저 친구를 눌러 세상을 열어주세요.");

    const token = await this.context.secrets.get(TOKEN_KEY);
    if (!token) return fail(TOKEN_MISSING_FRIENDLY);

    const cwd = this.resolveCoachCwd();
    if (!cwd) return fail("작업 폴더를 찾지 못했어요.");

    let html: string;
    try {
      const bytes = await vscode.workspace.fs.readFile(vscode.Uri.file(path.join(cwd, "index.html")));
      html = Buffer.from(bytes).toString("utf8");
    } catch {
      return fail("아직 만든 세상이 없어요.");
    }

    const body = await this.inlineEngineIfNeeded(html);
    const cfg = vscode.workspace.getConfiguration("hypeproofChat");
    // The spool session directory's name IS the session_id (sessionSpool builds it
    // that way). Null when the spool is off — publishing still goes ahead. Getting the
    // work itself up comes before keeping the logs joined up.
    const sessionDir = this.spool?.currentSessionDir() ?? null;
    const sessionId = sessionDir ? path.basename(sessionDir) : null;

    const siteBase = resolveSiteBase(cfg.get<string>("siteBase"));
    const title = extractTitle(body);
    const current = async () => { const activeToken = await this.context.secrets.get(TOKEN_KEY); return token === activeToken && generation === this.profileGeneration && cwd === this.resolveCoachCwd() && worldId === this.lastPrebuiltWorld && galleryPublishAllowed(this.cachedProfile?.publishing).ok; };

    // Publish succeeded → a log snapshot of the in-flight session goes up **without sealing it** (2026-08-21 operations
    // decision: guardian pre-survey consent secured). The "this far" at publish time survives on the server even when the
    // learner misses "기록 보내기"; the complete upload at the end of the lesson overwrites the same key (the header comment
    // on uploadSessionSnapshot is the canonical one). REQ-KNOW-09 / DEC-KNOW-09: the snapshot is read once here and listed
    // as its own block (recipient, files, sizes) in the publish confirmation; exactly those bytes are sent afterwards.
    let record: GalleryRecord | null = null;
    if (sessionDir && sessionId && this.cachedProfile?.analytics?.upload_session_logs === true) {
      const read = readSessionSnapshot({ dir: sessionDir, day: path.basename(path.dirname(sessionDir)), sessionId });
      if (read.ok) {
        const proxyUrl = cfg.get<string>("proxyUrl", "https://api.hypeproof-ai.xyz/v1");
        const session = { dir: sessionDir, day: path.basename(path.dirname(sessionDir)), sessionId };
        record = {
          recipient: snapshotRecipient(proxyUrl),
          items: snapshotItems(read.entries).map((i) => ({ name: `이번 활동 기록 ${i.name}`, bytes: i.bytes })),
          send: () => sendSessionSnapshot({ session, baseUrl: proxyUrl, token, current: async () => await this.context.secrets.get(TOKEN_KEY) === token }, read.entries).then((r) => {
            console.log(
              r.ok
                ? `[gallery] 로그 스냅샷 업로드 완료 (${r.keys.length}개 파일)`
                : `[gallery] 로그 스냅샷 실패 (${r.failedAt}: ${r.message}) — 수업 끝 완결 업로드가 대신한다`,
            );
          }),
        };
      }
    }
    const result = await publishWorldConfirmed({
      previewVisitor: showVisitorPreview,
      siteBase,
      token,
      worldId,
      title,
      html: body,
      sessionId,
    }, confirmOutbound, current, record);

    if (!result.ok) {
      console.error(`[gallery] 발행 실패 (${result.status}): ${result.message}`);
      return fail(result.message);
    }
    void this.post({ type: "publishResult", state: "done", url: result.url });

    } finally { this.galleryPublishing = false; }
  }

  /** Saves engine.js into the work folder (beside the world HTML). A failure is rescued by the preview's inlining. */
  private async saveEngineToWorkspace(js: string, streamId?: string): Promise<void> {
    const cwd = this.resolveCoachCwd();
    if (!cwd) return;
    if (this.folderWriteBlocked(path.join(cwd, "engine.js"), streamId)) return;
    try {
      await vscode.workspace.fs.writeFile(vscode.Uri.file(path.join(cwd, "engine.js")), Buffer.from(js, "utf8"));
      noteHostWrite([{ absPath: path.join(cwd, "engine.js"), data: js }], this.revealWriter);
    } catch { /* the fallback rescues it by inlining */ }
  }

  /** For the srcdoc fallback — replaces `<script src="engine.js">` with the file's contents. */
  private async inlineEngineIfNeeded(html: string): Promise<string> {
    if (!html.includes('<script src="engine.js"></script>')) return html;
    const cwd = this.resolveCoachCwd();
    if (!cwd) return html;
    try {
      const buf = await vscode.workspace.fs.readFile(vscode.Uri.file(path.join(cwd, "engine.js")));
      return html.replace('<script src="engine.js"></script>', `<script>\n${Buffer.from(buf).toString("utf8")}\n</script>`);
    } catch {
      return html;
    }
  }

  /** Debounce timer for consecutive saves (preview once, after the last save). */
  private revealTimer: ReturnType<typeof setTimeout> | undefined;

  /**
   * The id of the pre-built world currently on screen. Since #649 it does NOT mean
   * "do not fetch it again" (re-clicking the same world fetches it again, archiving
   * first) — it is used to restore the friend strip's highlight when the webview
   * remounts.
   */
  private get lastPrebuiltWorld(): string | null {
    return this.context.workspaceState.get<string>(openWorldKeyForCohort(this.activeCohortId), "") || null;
  }
  /**
   * 2026-08-20 review — while this was an in-memory field, reopening the window
   * (Reload Window, or closing and reopening the laptop) left index.html holding the
   * world the child had edited while the app alone went back to "no world open": the
   * strip highlight disappeared, the runner ran as ✨, and the world notice on the
   * first send after a Clear never attached again. The value is a single id, so
   * storing it costs nothing.
   */
  private set lastPrebuiltWorld(id: string | null) {
    void this.context.workspaceState.update(openWorldKeyForCohort(this.activeCohortId), id ?? undefined);
  }

  /** revealPrebuiltWorld re-entry guard — a child's rapid clicking must not overlap index.html writes. */
  private worldOpening = false;

  /** The name of the file archived this time (if any). Used to tell the coach "what to roll back to is here". */
  private lastArchivedWorldFile: string | null = null;

  /**
   * 2026-08-19 — fetches the worker's pre-built world (GET /v1/worlds/:id) and shows
   * it through revealBuilt. False on failure — the coach then builds it itself as
   * before (slow, but it works).
   */
  /**
   * The pre-built world shortcut: a message naming a guest saves that world into index.html. CGP-CHAT-R-004 — a planning
   * turn writes no file, so the shortcut is skipped there and the message goes to the coach as a plan request.
   */
  /**
   * CGP-CHAT-R-004 — one turn's view of the plan-first mode. The mode is stored per workspace, so a seat that cannot
   * switch it (the instructor console has no chip) must never be gated by a flag a learner left on: the gate and
   * `planning` read the instructor flag only when the mode is on, and an instructor turn is never a planning turn.
   */
  private beginPlanTurn(text: string): { readonly planning: boolean; readonly gate: PlanFirstGate | undefined; ready(answer: string): PlanFirstView | null } {
    // DEC-10 — a class that switched the mode off makes every turn ordinary, even one a learner had left on.
    if (!planFirstAvailable(this.cachedProfile) && this.planFirst.retire(this.planTaskKey())) void this.postPlanFirst();
    const handle = this.planFirst.beginTurn(this.planTaskKey(), text);
    const active = (): boolean => handle.mode === 'planning' && this._instructorMode?.isInstructor !== true;
    return { get planning() { return active(); }, get gate() { return active() ? handle.gate : undefined; }, ready: (answer: string) => (active() ? handle.ready(answer) : null) };
  }
  private async openPrebuiltWorldForTurn(a: { text: string; worlds: Parameters<typeof matchWorldRef>[1]; token: string | undefined; proxyUrl: string; planning: boolean }): Promise<{ world: NonNullable<ReturnType<typeof matchWorldRef>>; shown: boolean } | null> {
    if (a.planning) return null;
    const world = matchWorldRef(a.text, a.worlds);
    if (!world || !a.token) return null;
    this.lastArchivedWorldFile = null; // only tell the coach about an archive made this turn
    return { world, shown: await this.revealPrebuiltWorld(world.id, a.proxyUrl, a.token) };
  }
  private async revealPrebuiltWorld(id: string, proxyUrl: string, token: string): Promise<boolean> {
    // 2026-08-20 review — when a child hammers the friend buttons (초코, then 나비
    // within a second) this function ran overlapped and the archive and the index.html
    // write raced. It is blocked in two layers, together with the webview's pending
    // guard — the second call opens no world and is passed on as a coach turn.
    if (this.worldOpening) return false;
    this.worldOpening = true;
    try {
      const base = proxyUrl.replace(/\/$/, "");
      const res = await fetch(base + "/worlds/" + encodeURIComponent(id), {
        headers: { authorization: `Bearer ${token}` },
      });
      if (!res.ok) return false;
      const html = await res.text();
      if (!/<!doctype html/i.test(html)) return false;
      // #629 — a world's HTML calls the engine with <script src="engine.js">. It has
      // to be saved into the same folder first for the live server to serve it 200.
      //
      // #644 (2026-08-20, real device) — **that world's own engine** is fetched first
      // now. The shared copy carries all 9 worlds' sprites (S_PENG penguin, S_ICE
      // ice…), so one read by the coach produced ice talk in 초코's world. A per-world
      // engine holds only that world's art, so there is nothing to bleed even if it is
      // read. On a 404 or a failure it falls back to the shared one — with no engine
      // the screen does not come up at all, and that is worse than contamination.
      //
      // 2026-08-20 review — this used to carry on **even when both candidates
      // failed**. Then index.html alone became the new world while engine.js was the
      // previous world's (or missing entirely), so the S_* constants the new HTML
      // calls were undefined → ReferenceError → a black screen — while the coach was
      // told "it is already up" (this is exactly the path when the classroom wifi
      // drops). So the engine is secured **first**, and when it cannot be fetched the
      // child's files are left untouched and false is returned, handing over to the
      // coach-generation path — slow, but the screen does come up.
      let engineJs: string | null = null;
      for (const url of worldEngineUrls(base, id)) {
        try {
          const eng = await fetch(url, { headers: { authorization: `Bearer ${token}` } });
          if (!eng.ok) continue;
          engineJs = await eng.text();
          break;
        } catch {
          /* on to the next candidate (the shared one) — throwing here means the world never opens */
        }
      }
      if (!engineJs) return false;
      // Swapping the engine and writing index.html are one unit, so revealBuilt owns
      // the whole ordering: archive the old world (inlining the engine.js of that
      // moment) → save the new engine → save the new index.html. Swapping the engine
      // in here first would inline **the NEXT world's** engine into the archived copy
      // and misalign its sprites, and if the structure guard then blocks, index.html
      // is left on the old world while engine.js alone is the new one.
      const ok = await this.revealBuilt(html, { artifactSource: "prebuilt", engineJs });
      if (!ok) return false;
      this.lastPrebuiltWorld = id;
      // Tell the webview so its friend strip can highlight the currently open world (#649).
      const w = this.cachedProfile?.worlds?.find((x) => x.id === id);
      void this.post({ type: "worldOpened", id, guest: w?.guest ?? "", emoji: w?.emoji ?? "" });
      return true;
    } catch {
      return false;
    } finally {
      this.worldOpening = false;
    }
  }

  /** Preview the page the SDK coach saved. Only an explicit index.html edit takes the home-page build path. */
  private async revealWrittenHtml(filePath: string, streamId?: string): Promise<void> {
    try {
      const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
      if (!root) return;
      const abs = path.resolve(this.resolveCoachCwd() ?? root, filePath);
      const fromRoot = path.relative(root, abs);
      // The SDK can return a canonical absolute path even when the folder was opened through a symlink.
      const rel = (relativeEscapes(fromRoot) ? path.relative(canonicalFolder(root), abs) : fromRoot).split(path.sep).join("/");
      const page = readPageInFolder(root, rel);
      if (!page.ok || (!/<html[\s>]/i.test(page.text) && !/<!doctype html/i.test(page.text))) return;
      await this.revealBuilt(page.text, {
        streamId,
        artifactSource: "assistant_tool",
        writtenPage: rel === "index.html" ? undefined : { path: rel, abs: page.abs },
      });
    } catch {
      if (streamId) {
        this.postToolLog(streamId, { id: randomId(), icon: "🖼️", label: "미리보기를 열지 못했어요.", state: "error" });
      }
    }
  }

  /**
   * A5 (orchestrator spec §6.3) — before revealBuilt saves index.html on an adult orchestrator
   * seat whose roster lists `archive_before_overwrite`, keep the current page in
   * .hypeproof/history (A3 archiveBeforeOverwrite: identical content is skipped, the newest 20
   * are kept), with one timeline line. The same file saveGameToWorkspace writes: the first
   * workspace folder's index.html. No model call, no modal, never throws: an archive that fails
   * does not stop the save.
   */
  private archiveAdultPage(nextHtml: string, streamId?: string): void {
    try {
      const roster = orchestratorRosterFor(this.cachedProfile);
      if (!roster?.checks.includes("archive_before_overwrite")) return;
      const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
      if (!root) return;
      if (this.folderWriteBlocked(path.join(root, ".hypeproof", "history"), streamId)) return;
      const outcome = archiveBeforeOverwrite({
        seat: { profile: this.cachedProfile, orchestrator: true },
        workspaceRoot: root,
        file: "index.html",
        nextContent: nextHtml,
      });
      if (!outcome.archived || !outcome.path || !streamId) return;
      const label = outcome.timeline ?? adultArchiveTimelineLabel(outcome.path);
      this.postToolLog(streamId, { id: randomId(), icon: "🗂", label: label.replace(/^🗂\s*/, ""), state: "done" });
    } catch {
      /* the learner's save comes first */
    }
  }

  /** The one line above the conversation that offers a ready sentence; it belongs to the task it came up in. */
  private pageAsk: { ask: PageAsk; scope: string } | null = null;
  private setPageAsk(ask: Omit<PageAsk, "id"> & { id?: string } | null): void {
    if (!ask && !this.pageAsk) return;
    this.pageAsk = ask && { ask: { ...ask, id: ask.id ?? randomId() }, scope: this.turnRequestScope() };
    void this.post({ type: "pageAsk", ask: this.pageAsk?.ask ?? null });
  }

  /** Render the build in the live browser or sandbox. Only a home-page build saves to index.html. */
  async revealBuilt(
    html: string,
    opts?: {
      streamId?: string;
      /** #580 — for callers that leave the UI alone and need only spool attribution (the browser loop). */
      spoolTurnId?: string;
      /** Distinguishes a pre-built copy from the student's/AI's edited one, even for identical HTML. */
      artifactSource?: SpoolArtifactSource;
      /** An existing file already written by the coach. The preview must never save over it or the home page. */
      writtenPage?: { path: string; abs: string };
      /**
       * The world engine paired with this HTML (#644). When given, it is swapped in
       * **after the archive and just before the save** — reverse the order and the
       * archived copy gets the NEXT world's engine, and when the structure guard
       * blocks, index.html (old world) and engine.js (new world) are left mismatched.
       */
      engineJs?: string;
      /** false = save the page only; no preview opens and no "미리보기" line or event is recorded. */
      openPreview?: boolean;
      /** The coach changed files itself in this turn: its code is an explanation, so a kept-away piece says nothing. */
      quietPiece?: boolean;
    },
  ): Promise<boolean> {
    // Every way to the preview and to index.html passes here (answer, browser loop, run button, "보여줘").
    if (!opts?.writtenPage && pieceOverPage(html)) {
      if (!opts?.quietPiece) this.setPageAsk(PIECE_ASK);
      return false;
    }
    const releasePower = workPower.acquire("preview-build");
    const openPreview = opts?.openPreview !== false;
    try {
    // #359 — structural guard: auto-repair the known comment-close typo, and
    // refuse to reveal a still-broken document as if it succeeded. Returns
    // false when blocked so the streaming caller can let a corrected block retry.
    const checked = validateAndRepairHtml(html);
    // #580 — "preview open" is one of the 5 MVP events in #552. Every reveal path
    // (stream auto · ▶ Run · show-intent · browser loop) funnels into this method, so
    // it is recorded here, in one place. **After** the structure guard — a blocked
    // reveal never reached the screen, and recording it would overcount "preview
    // opened".
    if (!checked.blocked && openPreview) {
      const spoolTurn = opts?.streamId ?? opts?.spoolTurnId;
      this.spool?.recordWorkflow({
        ...(spoolTurn ? { turnId: spoolTurn } : {}),
        event: "preview_reveal",
      });
    }
    if (checked.issues.length > 0) this.surfaceStructureIssues(checked, opts?.streamId);
    if (checked.blocked) return false;

    const spoolTurn = opts?.streamId ?? opts?.spoolTurnId;
    this.spool?.recordArtifactSnapshot({
      ...(spoolTurn ? { turnId: spoolTurn } : {}),
      source: opts?.artifactSource ?? (spoolTurn ? "assistant_response" : "manual_preview"),
      path: opts?.writtenPage?.path ?? "index.html",
      content: checked.html,
    });
    // #751 F4 — the class board follows the approved home page and gets only its digest.
    // CGP-KNOW-R-029 — not for a temporary task's page.
    if (!opts?.writtenPage && !this.temporaryWrite?.(spoolTurn)) { const after = createHash("sha256").update(checked.html, "utf8").digest("hex"); this.opsObserver?.artifactChanged(this.opsLastArtifact, after); this.opsLastArtifact = after; }

    // 2026-08-17, Windows real device — the screen stayed blank for a long time
    // **even after** the coach said "완성됐어요!". Between the stream ending and the
    // preview actually coming up sit the live-server startup and opening a tab, and
    // with nothing shown across that stretch it simply looks stopped to the child
    // ("완성된거 안보여").
    //
    // That gap is filled with one timeline line. It turns done when it really comes
    // up and error when it fails, so the state "said it was up but it was not" never
    // stays on screen (R0).
    // D-027 — a summary cohort sees the line only while the preview opens: a `pending-` id is
    // hidden once done. Five Edits in one turn used to leave five "미리보기를 열었어요".
    const summaryActivity = toolActivityMode(this.cachedProfile) === "summary";
    const revealLogId = summaryActivity ? `pending-reveal-${randomId()}` : randomId();
    const logReveal = (state: "running" | "done" | "error", label: string): void => {
      if (!opts?.streamId || !openPreview) return;
      const shown = summaryActivity && state === "running" ? PREVIEW_PHRASE.label : label;
      this.postToolLog(opts.streamId, { id: revealLogId, icon: "🖼️", label: shown, state });
    };

    logReveal("running", "미리보기 여는 중");
    if (opts?.writtenPage) {
      const page = opts.writtenPage;
      const scope = this.turnRequestScope();
      // If the structural guard repaired the HTML in memory, the disk file still holds the original.
      if (checked.html !== html || !this.isLiveServerPreview() || !(await this.openInLiveServer(page.path))) {
        if (scope !== this.turnRequestScope()) return false;
        await this.preview.show(checked.html, vscode.Uri.file(path.dirname(page.abs)), undefined, false, undefined, this.previewPageName(page.abs));
      }
      logReveal("done", "미리보기를 열었어요");
      return true;
    }
    // 2026-08-20 review — the point that actually overwrites the work folder's
    // index.html funnels into this one place (pre-built world · ▶ Run · "보여줘" ·
    // coach fence). With the archive living only inside revealPrebuiltWorld,
    // "보여줘" / ▶ Run overwrote the file the child had edited, with no archive, using
    // an **old fence** out of the history — the loss #649 blocked was still there
    // through another door.
    // Kids track only — an '이전 세상' folder appearing in an adult's work folder
    // would be stranger still.
    // When the content is identical, shouldArchiveWorld filters it out so archived
    // copies do not pile up.
    if (isWorldCohort(this.cachedProfile)) {
      this.lastArchivedWorldFile = await this.archiveCurrentWorld(checked.html, opts?.streamId);
    }
    // A5 (orchestrator spec §6.3, FO-10) — adults on an orchestrator seat get the same safety
    // before this same overwrite: the page about to be replaced is copied to .hypeproof/history.
    // Kids never reach it (their worlds archive above; the gate fails closed for minors and
    // unknown tiers), and neither does a seat without the roster's archive check.
    this.archiveAdultPage(checked.html, opts?.streamId);
    // Swap the engine in **after** the archive is done (the archived copy takes the
    // old engine inlined).
    // REQ-STUDIO-ARTIFACT-PROVENANCE — the coach's own output (this turn's answer or tool) is the AI's;
    // a prebuilt world, a re-shown or a clicked-to-run page is Studio's write (its bytes' author is not recorded).
    const writer: HostWriteActor = opts?.artifactSource === "assistant_response" || opts?.artifactSource === "assistant_tool" ? "ai" : "studio";
    this.revealWriter = writer;
    if (opts?.engineJs !== undefined) await this.saveEngineToWorkspace(opts.engineJs, opts?.streamId);
    // REQ-STUDIO-FOLDER-CONSENT — not saved (읽기만): the live server would show the old file, so the reply renders from memory.
    const saved = await this.saveGameToWorkspace(checked.html, opts?.streamId);
    if (!openPreview) return true;
    if (saved && this.isLiveServerPreview() && (await this.openInLiveServer())) {
      logReveal("done", "미리보기를 열었어요");
      return true;
    }
    // #629 — the srcdoc preview (fallback) cannot read the relative
    // <script src="engine.js">. This path is taken only when the live server did not
    // come up, so the engine is inlined here and only here.
    await this.preview.show(await this.inlineEngineIfNeeded(checked.html));
    logReveal("done", "미리보기를 열었어요");
    return true;
    } finally { releasePower(); }
  }

  /**
   * #359 — surface a one-line structural note for a build. In-stream we reuse
   * the existing toolLog channel (a corrected/blocked build reads like any
   * other build step); off-stream (e.g. the ▶ Run button) we fall back to a
   * VS Code warning toast.
   */
  private surfaceStructureIssues(r: HtmlStructureResult, streamId?: string): void {
    const label = `생성물 점검: ${r.issues.join(" · ")}`;
    if (streamId) {
      this.postToolLog(streamId, {
        id: randomId(),
        icon: r.blocked ? "🚫" : "⚠️",
        label,
        state: r.blocked ? "error" : "done",
      });
    } else {
      void vscode.window.showWarningMessage(label);
    }
  }

  /**
   * Ensure the live server is up for the workspace root and open (or refresh)
   * the native browser at its URL. Returns false on any failure so the caller
   * falls back to the iframe preview.
   */
  private async openInLiveServer(pagePath = "index.html"): Promise<boolean> {
    return (await this.startLivePreview(pagePath)) !== null;
  }

  /**
   * Ensure the live server is up for the workspace root and open (or refresh)
   * the native browser at its URL. Returns the server URL, or null on failure
   * (no workspace / server error) so callers can fall back or report.
   * Shared by the live_server preview path and the coach's
   * `live_preview_start` MCP tool (#282 P2 slice 2).
   */
  private processScopes = new Map<string, RunningProcesses>();
  private get runningProcesses(): RunningProcesses {
    const scope = activityConnections(this.context)?.scope ?? this.nativeHistoryScope ?? '';
    const scopes = this.processScopes ??= new Map<string, RunningProcesses>();
    let registry = scopes.get(scope);
    if (!registry) {
      registry = new RunningProcesses(() => {
        if (scope === (activityConnections(this.context)?.scope ?? this.nativeHistoryScope ?? ''))
          void this.post({ type: 'runningProcesses', entries: registry!.list() });
      });
      scopes.set(scope, registry);
    }
    return registry;
  }
  private liveProcessRegistry: RunningProcesses | undefined;
  private liveProcessId: string | undefined;
  private liveProcessKey: string | undefined;
  private observeLiveProcess(): void {
    if (this.openPageLoad?.startsWith("live:") && !this.liveServer?.isListening?.()) this.notePageOpened(null);
    const url = this.liveServer?.currentUrl?.();
    const listening = !!url && !!this.liveServer.isListening?.();
    if (listening && this.liveProcessId === url) return;
    // The server this entry tracked is gone or now serves another address (LiveServer runs one
    // server at a time), so the old entry settles before a new one is added.
    if (this.liveProcessKey) this.liveProcessRegistry?.finish(this.liveProcessKey, 'done');
    this.liveProcessId = undefined;
    this.liveProcessKey = undefined;
    if (!listening) return;
    this.liveProcessId = url;
    const id = `live:${randomId()}`;
    this.liveProcessKey = id;
    const registry = this.runningProcesses;
    this.liveProcessRegistry = registry;
    // Jay 2026-10-29: "라이브 서버 · 폴더: ." read as a turn still running. The entry says it is the preview
    // server, what it serves in words and its address; it keeps running while the preview tab shows it.
    const cwd = this.resolveCoachCwd();
    const served = previewServedPlace(shellFolder(cwd, this.liveServer.currentRoot()), cwd ? path.basename(cwd) : undefined);
    registry.add(id, '미리보기 서버', served, async () => {
      // A stale handle never stops whichever server is running now; it only settles its own entry.
      if (this.liveProcessKey !== id || this.liveServer.currentUrl() !== url) { registry.finish(id, 'done'); return; }
      await this.liveServer.stop();
      registry.finish(id, 'stopped');
    }, { address: previewAddress(url) });
  }

  async startLivePreview(pagePath?: string): Promise<string | null> {
    const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    if (!root) return null;
    try {
      const base = await this.liveServer.ensure(root);
      if (root !== vscode.workspace.workspaceFolders?.[0]?.uri.fsPath) return null;
      const url = pagePath && pagePath !== "index.html"
        ? previewPageUrl(base, pagePath.split("/").map(encodeURIComponent).join("/"))
        : base;
      // Reuse the requested page's tab, or any current preview when no page was requested.
      // A restarted server gets a new port. Close only stale tabs owned by this session.
      const tabs = this.coachBrowserTabs();
      const isPreviewTab = (u?: string): boolean =>
        !!u && /^https?:\/\/(127\.0\.0\.1|localhost)[:/]/i.test(u);
      const onServer = (t: vscode.BrowserTab) => t.url?.startsWith(base);
      const current = tabs.find((t) => {
        if (!onServer(t)) return false;
        if (!pagePath) return true;
        const pathname = previewPagePath(t.url).split("?")[0];
        return pathname === previewPagePath(url) || (pagePath === "index.html" && pathname === "/index.html");
      });
      // #519 — below, the preview tab is pinned as the coach's drive target. Leaving
      // it as `?.` means that when live_preview_start is the first tool call (no
      // instance yet) the pin is silently lost and the screenshot that follows falls
      // back to depending on activeBrowserTab.
      this.mcpBrowser ??= new BrowserControl(this.crBrowserOptions());
      if (current) {
        this.liveServer.reload();
        // #519 — pin this tab so that it is the target when the coach calls
        // screenshot/read next. This path opens with `preserveFocus: true`, so
        // activeBrowserTab may not be set, and when that happened the inspection tools
        // failed with "열린 탭이 없어요".
        this.mcpBrowser.setTargetTab(current);
        // #525 — this is the flow where the participant said "미리보기 띄워줘". If the
        // already-open tab is in the background, only a reload happens and the screen
        // is unchanged, so it looks like "nothing happened". Bring it forward.
        await this.revealBrowserTab(current);
      } else {
        // REQ-STUDIO-PREVIEW-RECOVERY — only tabs on an address this process's own server served are closed; another
        // localhost tool's tab (or one on a port Studio used in an earlier run) is never touched.
        for (const t of tabs) {
          if (!onServer(t) && isPreviewTab(t.url) && this.liveServer.servedThisSession(t.url)) {
            try {
              await t.close();
            } catch {
              /* best-effort — a tab we can't close shouldn't block the preview */
            }
          }
        }
        // Open in the FIRST editor column (not Beside): this cohort edits via the
        // coach, so the editor area is otherwise an empty welcome group. Beside
        // would open the preview next to that empty group, leaving a blank pane
        // between the chat sidebar and the preview. ViewColumn.One fills the main
        // editor area so the layout is just: chat sidebar | preview.
        const opened = await openStudioTab(url, {
          viewColumn: this.editorChat ? vscode.ViewColumn.Two : vscode.ViewColumn.One,
          preserveFocus: true,
        });
        this.mcpBrowser.setTargetTab(opened);
      }
      return url;
    } catch {
      return null;
    }
  }

  /**
   * #507 — corrects the proxy path's (#278) `browser_navigate` right before it runs.
   *
   * When the coach does not know the live server's address it reflexively types a
   * common port such as `127.0.0.1:3000` (3000 appears nowhere in the code — it is
   * the model's guess). The live server takes a random port via `listen(0)` on every
   * run, so that address is always empty and it ends in `ERR_CONNECTION_REFUSED`. The
   * Run button receives the URL directly so it was fine; only the coach failed,
   * because it did not have this path (#470 recurrence).
   *
   * Nothing is corrected when the server is not up — it is never fixed by guessing
   * (if we do not know, leave it as it is).
   */
  /** #3425 — does a server answer at this loopback address (any HTTP status)? The proxy loop's one probe boundary. */
  private async loopbackAnswers(url: string): Promise<boolean> {
    if (!isLoopbackUrl(url)) return false;
    try {
      const head = await fetch(url, { method: "HEAD", signal: AbortSignal.timeout(2000) });
      return head.status > 0;
    } catch {
      return false; // nothing listens: the #507 correction stands
    }
  }

  private async retargetLoopbackNavigation(call: BrowserToolCall): Promise<{
    call: BrowserToolCall;
    note?: string;
  }> {
    if (call.name !== "browser_navigate") return { call };
    const requested = String(call.input?.url ?? "");
    const target = resolveLivePreviewUrl(requested, this.liveServer.currentUrl());
    if (!target?.redirected) return { call };
    // #3425 — a port that answers is a server the learner started (e.g. on 9000), not a guess: keep it.
    if (await this.loopbackAnswers(target.requested ?? requested)) return { call };
    return {
      call: { ...call, input: { ...call.input, url: target.url } },
      note:
        `참고: ${target.requested} 은(는) 이 Studio 의 주소가 아니라 실제 라이브 서버 주소 ` +
        `${target.url} 로 이동했어요. 라이브 서버 포트는 실행할 때마다 달라지니 ` +
        `추측하지 말고 이 주소를 쓰세요.`,
    };
  }

  /**
   * #282 P2 slice 2 — host capabilities behind the "hypeproof" MCP browser
   * tools. Registered by runSdkCoach only when the profile grants
   * sdk_tools.browser (adults; minors are stripped). Silent by design: MCP
   * failures become isError tool results the coach can react to in-chat —
   * a toast here would pause the integrated browser (#308).
   */
  /**
   * Brings an already-open browser tab **to the front of the participant's screen**
   * (#525).
   *
   * The proposed API's `BrowserTab` has no `show()`/`reveal()`, and calling
   * `openBrowserTab` again makes a new tab, undoing #519. So the **plain editor
   * path** is used: activate the group, put that tab in front with
   * `openEditorAtIndex`, and bounce back if the participant was in an editor.
   *
   * Measured on 2026-08-02 (installed 0.1.16, isolated profile):
   *   - a browser tab that was in the background really does come forward
   *   - after the bounce, `activeTextEditor` **and the selection are preserved
   *     exactly**
   *   - that column keeps showing the browser (it does not revert)
   *
   * Two disciplines — both of them "if we are not sure, do not touch the
   * participant's screen":
   *   ① Tab identification is the intersection of `pickRevealTabIndex`'s three
   *      conditions. With two candidates it does nothing (labels were seen tying in
   *      the measurements).
   *   ② With no `activeTextEditor` the bounce is skipped — with no cursor to return
   *      to, the risk of disturbing an IME composition is 0 (when the coach uses a
   *      tool, the participant's focus is usually in the chat sidebar).
   *
   * All of it is best-effort. It never throws on failure — turning the tool result
   * into an error would be the worse state of "it opened but it looks like it
   * failed".
   */
  private async revealBrowserTab(tab: vscode.BrowserTab): Promise<void> {
    try {
      if (!tab.url) return;
      const column = coachTabSlot(tab.url) === "preview" ? 1 : 2;
      const group = (vscode.window.tabGroups?.all ?? []).find((g) => g.viewColumn === column);
      if (!group) return;
      const index = pickRevealTabIndex(
        group.tabs.map((t, i) => ({
          index: i,
          label: t.label,
          inputIsUndefined: t.input === undefined,
          isActive: t.isActive,
        })),
        tab.title,
      );
      if (index === null) return;

      // Grab the bounce target **before** firing the command — after firing it has
      // already moved.
      const restore = vscode.window.activeTextEditor;
      const focusGroup = column === 1 ? FOCUS_FIRST_GROUP : FOCUS_SECOND_GROUP;
      await vscode.commands.executeCommand(focusGroup);
      await vscode.commands.executeCommand(OPEN_EDITOR_AT_INDEX, index);
      if (restore) {
        // Restore the cursor and the selection too. showTextDocument can name the
        // column explicitly, which is more precise than a focus{N}EditorGroup
        // combination (the participant may be in column 3).
        await vscode.window.showTextDocument(restore.document, {
          viewColumn: restore.viewColumn,
          selection: restore.selection,
          preserveFocus: false,
        });
      }
    } catch {
      /* failing to bring it forward does not make the tool itself fail — pass over quietly */
    }
  }

  /**
   * A5 (orchestrator spec §6.1) — the site check's own browser tabs, while a check holds one.
   * The coach's tab plans (browser_open, live_preview_start, the duplicate check) never see them,
   * so a check tab is neither reused as the preview nor closed under a running check.
   */
  private readonly siteCheckTabs = new Set<vscode.BrowserTab>();
  private siteCheckPages?: SiteCheckViewports<vscode.BrowserTab>;

  /** The browser tabs the coach's tab logic works on: every tab but the site check's. */
  private coachBrowserTabs(): readonly vscode.BrowserTab[] {
    const tabs = vscode.window.browserTabs ?? [];
    return this.siteCheckTabs.size ? tabs.filter((t) => !this.siteCheckTabs.has(t)) : tabs;
  }

  /**
   * The page a site check measures in (BrowserMcpHost.viewportPage; browserMcp.ts
   * SiteCheckViewports): the learner's own 화면 크기 검수 tab for this page when one is open,
   * otherwise a background tab opened without focus and closed after the check. The learner's
   * preview tab is never navigated.
   */
  private siteCheckViewports(): SiteCheckViewports<vscode.BrowserTab> {
    this.siteCheckPages ??= new SiteCheckViewports<vscode.BrowserTab>({
      tabs: () => this.coachBrowserTabs(),
      urlOf: (tab) => tab.url,
      open: async (url) => {
        const tab = await openStudioTab(url, {
          viewColumn: this.editorChat ? vscode.ViewColumn.Two : vscode.ViewColumn.One,
          preserveFocus: true,
          background: true,
        });
        this.siteCheckTabs.add(tab);
        return tab;
      },
      close: async (tab) => {
        try {
          await tab.close();
        } finally {
          this.siteCheckTabs.delete(tab);
        }
      },
      attach: (tab) => CdpSession.attach(tab),
    });
    return this.siteCheckPages;
  }

  private buildBrowserMcpHost(userText = ""): BrowserMcpHost {
    return {
      generalBrowserRequest: isGeneralBrowserOpenRequest(userText),
      // A5 — the site check's page (spec §6.1). Asked only on an orchestrator turn whose roster
      // lists site_check; the live server is never started for it (livePreviewUrl below).
      viewportPage: (wrapperUrl: string) => this.siteCheckViewports().page(wrapperUrl),
      openBrowser: async (url: string) => {
        // #519 — **this navigates; it does not open.**
        //
        // `openBrowserTab` makes a new editor on every call (mainThreadBrowsers draws
        // a fresh UUID each time) — the platform has no URL reuse at all. There used
        // to be a "close then open" layer on top of that, but loopback (the
        // participant's own artifact) was left out of the cleanup, so tabs piled up
        // every time a sub-page was visited. Now one tab is held per slot (artifact /
        // reference) and navigated with CDP: neither tabs nor columns multiply, the
        // page history (browser_back) survives, and the other slot the participant was
        // looking at is left alone.
        // CR-11 — with the switch on, the coach opens only the student's own preview.
        const crOn = this.isCurriculumRuntimeEnabled();
        if (crOn) {
          const v = checkAgentOrigin(url, this.crBrowserOptions().allowedOrigins());
          if (!v.ok) throw new Error(v.reason);
        }
        const tabs = this.coachBrowserTabs();
        const plan = planCoachBrowserTabs(tabs.map((t) => t.url), url);
        // Clean up only the surplus tabs already stacked in the same slot (the legacy pile-up).
        for (const i of plan.close) {
          try {
            await tabs[i]?.close();
          } catch {
            /* a tab we cannot close must not block the navigation */
          }
        }
        this.mcpBrowser ??= new BrowserControl(this.crBrowserOptions());
        if (plan.reuse !== null) {
          // #526 — grab what this tab was showing **before** navigating. Read it after
          // the navigation and it is already the new address, so there is no way to
          // know "what got pushed out".
          const reused = tabs[plan.reuse];
          const replaced = reused?.url ? { url: reused.url, title: reused.title } : undefined;
          // Pin the reused tab, then CDP navigate — riding the very executor the
          // proxy path (#278) uses. Two copies of the same behaviour means only one of
          // them ever gets fixed (the same reason as #457).
          this.mcpBrowser.setTargetTab(reused);
          const r = await this.mcpBrowser.execute({
            id: "mcp-browser_open",
            name: "browser_navigate",
            input: { url },
          });
          if (!r.isError) {
            // #525 — the navigation succeeded, but with that tab in the background the
            // participant's screen is unchanged. This is the flow where the
            // participant said "열어줘", so bring it forward.
            if (reused) await this.revealBrowserTab(reused);
            return { replaced };
          }
          // CR-11 — with the switch on the CR executor's refusal is the answer; opening a
          // new tab here would take a path that ignores its scope.
          if (crOn) throw new Error(r.content.map((b) => (b.type === "text" ? b.text : "")).join(" ").trim() || "미리보기를 열지 못했어요.");
          // A failed navigation (the tab was just closed, say) falls back to opening a
          // new one — to the student it must never become "it did not open".
          this.mcpBrowser.setTargetTab(undefined);
        }
        // Open a new one when the slot is empty. Why the column is named
        // **explicitly**: `Beside` (SIDE_GROUP) looks for the neighbour to the right of
        // the active group and makes a new group when there is none. If the browser
        // tab just opened is the active one (= rightmost), every following call splits
        // off another column and the workspace narrows. preserveFocus prevents that
        // activation in the first place, and the tab handle drives it without focus.
        const opened = await openStudioTab(url, {
          viewColumn:
            this.editorChat ? vscode.ViewColumn.Two : coachTabSlot(url) === "preview" ? vscode.ViewColumn.One : vscode.ViewColumn.Two,
          preserveFocus: true,
        });
        this.mcpBrowser.setTargetTab(opened);
      },
      screenshot: async () => {
        // #519 — the fallback path also looks at the tab being driven first (the same
        // reason as currentPage above).
        const tab = this.mcpBrowser?.currentTab() ?? vscode.window.activeBrowserTab;
        if (!tab) return null;
        try {
          const ctx = await capturePageContext(tab);
          if (!ctx.imageBase64) {
            // Leave the cause behind. `catch { return null }` swallowed the reason
            // whole, so the 2026-07-26 measurements could not establish why the
            // screenshot was failing.
            console.warn(`[coach] screenshot: empty image for ${tab.url ?? "(no url)"}`);
            return null;
          }
          return {
            imageBase64: ctx.imageBase64,
            mimeType: "image/jpeg",
            url: ctx.url,
            title: ctx.title,
          };
        } catch (e) {
          console.warn(`[coach] screenshot failed for ${tab.url ?? "(no url)"}: ${String(e)}`);
          return null;
        }
      },
      startLivePreview: () => this.startLivePreview(),
      // #3221 — the coach's page_pdf_save: a path relative to the work folder; savePagePdf re-checks containment.
      savePagePdf: async (rel: string) => {
        const workRoot = this.resolveCoachCwd() ?? vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
        if (!workRoot) return { ok: false, text: PAGE_PDF_COPY.outside };
        return this.savePagePdf(vscode.Uri.file(path.resolve(workRoot, rel)));
      },
      // CR-02/CR-11 — the served switch and the agent scope, read per call.
      crEnabled: () => this.isCurriculumRuntimeEnabled(),
      // cr-verify — the same session the proxy path runs (CR-03).
      verify: async (name: string, input: Record<string, unknown>) => toMcpToolResult(await this.runVerifyTool(name, input)),
      // One-click publish: the same pipeline and lock as the toolbar button.
      publishSite: (input) => this.sitePublisher().runForTool(input),
      crScope: (url: string) => checkAgentOrigin(url, this.crBrowserOptions().allowedOrigins()),
      // #507 — the address of the live server currently up. It does not start one
      // (giving a lookup a side effect would mean "what is the address?" turns the
      // server on). This is the only truth, and anything that does not read it is
      // guessing — that guess was 127.0.0.1:3000.
      livePreviewUrl: async () => this.liveServer.currentUrl() ?? null,
      // #415 — the cheapest path to read the page currently up. BrowserTab already
      // holds url/title as they are, so neither a CDP connection nor a screenshot is
      // needed (taking an image just to learn one URL wastes tokens and time alike).
      //
      // #519 — looking only at `activeBrowserTab` here is wrong. That value is set
      // only when the active editor is a browser, so the moment the participant
      // clicked a code tab it became "no page open" and the duplicate guard silently
      // switched off (the same page opens again and the approval modal appears again).
      // Look at the tab the coach is driving first, and fall back to the active tab
      // only when there is none.
      currentPage: async () => {
        const tab = this.mcpBrowser?.currentTab() ?? vscode.window.activeBrowserTab;
        if (!tab?.url) return null;
        return { url: tab.url, title: tab.title };
      },
      // #519 — for the duplicate check. There are two slots, so "the page currently
      // on screen" alone misses the other slot that is already up and raises an
      // unnecessary approval modal.
      openPages: async () =>
        this.coachBrowserTabs()
          .filter((t) => !!t.url)
          .map((t) => ({ url: t.url, title: t.title })),
      // #523 — pins the tab judged "already open" as the drive target. openPages
      // passes URLs only (a tab handle never crosses this boundary), so it is looked
      // up again here — it has to be found with the **same comparison function** as
      // the judgment, or the judged tab and the pinned tab diverge.
      //
      // #525 — pinning alone is invisible to the participant. With that tab in the
      // background the screen is unchanged. It brings it forward as well
      // (revealBrowserTab — a failure is silently ignored).
      focusOpenPage: async (url: string) => {
        const tab = this.coachBrowserTabs().find(
          (t) => !!t.url && isSameBrowserUrl(t.url, url),
        );
        if (!tab?.url) return null;
        this.mcpBrowser ??= new BrowserControl(this.crBrowserOptions());
        this.mcpBrowser.setTargetTab(tab);
        await this.revealBrowserTab(tab);
        return { url: tab.url, title: tab.title };
      },
      // #457 — delegates the 3 inspection tools (read/click/type) straight to the CDP
      // executor. It reuses the BrowserControl the proxy path (#278) was using —
      // implementing the same behaviour twice produces the bug where only one of the
      // two gets fixed. The instance is made lazily here and the panel cleanup path
      // owns its dispose.
      fetchHead: async (url: string) => {
        try {
          const res = await fetch(url, { method: "HEAD", signal: AbortSignal.timeout(2000) });
          return { ok: res.ok, status: res.status };
        } catch {
          return { ok: false, status: 0 };
        }
      },
      // #3425 — which folder and entry file a loopback server serves, for the coach's tool results.
      previewServerFacts: (url: string) => describeLoopbackServer(url, {
        liveUrl: this.liveServer.currentUrl() ?? null,
        liveRoot: this.liveServer.currentRoot() ?? null,
        workRoot: this.resolveCoachCwd() ?? vscode.workspace.workspaceFolders?.[0]?.uri.fsPath,
        fetchRoot: async (origin: string) => {
          try {
            const res = await fetch(`${origin}/`, { signal: AbortSignal.timeout(2000) });
            const body = (await res.text()).slice(0, 1_000_000);
            return { status: res.status, contentType: res.headers.get("content-type") ?? "", body };
          } catch {
            return null;
          }
        },
      }),
      inspect: async (name, input) => {
        try {
          this.mcpBrowser ??= new BrowserControl(this.crBrowserOptions());
          const r = await this.mcpBrowser.execute({ id: `mcp-${name}`, name, input });
          // CR-10 — a CR result is recorded against its artifact version when the SDK
          // reports this call's tool_result (onActivity takes it from this queue).
          this.crSdkResults.onInspect(name, input, r.observation);
          // BrowserToolResult(content: text | image_url) → McpToolResult(text | image), the
          // same conversion the CR-03 adapter parity check runs.
          return toMcpToolResult(r);
        } catch (e) {
          return {
            content: [{ type: "text" as const, text: `브라우저 조작 실패: ${String(e)}` }],
            isError: true,
          };
        }
      },
    };
  }

  /**
   * REQ-M46 (studio-sdk-seed-on-demand) — offer to fetch the public native SDK
   * seed when no binary resolves. Default off: `hypeproofChat.sdkSeedOnDemand`
   * or a profile that advertises `sdk_seed: { fetch: true }`. Nothing is
   * downloaded without the user's confirmation, and a seed is installed only
   * when its sha256 matches the release and its sha512 the value pinned in this
   * App (sdkSeedHelpers). Never throws: the turn goes on either way.
   */
  private async maybeOfferSdkSeed(profile: unknown, settingPath: string | undefined, signal: AbortSignal): Promise<SdkSeedFailure | null> {
    try {
      const cfg = vscode.workspace.getConfiguration("hypeproofChat");
      const enabled = sdkSeedOnDemandEnabled({ setting: cfg.get<boolean>("sdkSeedOnDemand", false), profile });
      if (!enabled) return null;
      // #4810 — a question left open by a closed app is reported before this turn may ask it again
      // (the ready path reports it at start; this covers a turn that came first). The send path stays unchanged.
      await this.recoverUnfinishedDownload();
      if (this.sdkSeedInFlight) {
        // A turn that waited on another turn's download sees the same failure, and leaves the toast to its owner.
        const failure = await this.sdkSeedInFlight;
        return failure && !signal.aborted ? { ...failure, shared: true } : null;
      }
      const platformKey = sdkSeedPlatformKey(process.platform, process.arch);
      const appVersion = String((this.context.extension.packageJSON as { version?: unknown }).version ?? "");
      const urls = platformKey ? sdkSeedUrls({ appVersion, platformKey }) : null;
      const decision = sdkSeedOfferDecision({
        enabled,
        resolution: resolveSdkBinaryForHost({ settingPath }),
        platformKey,
        urls,
        declined: this.sdkSeedDeclined,
        inFlight: false,
      });
      if (decision !== "offer" || !platformKey) {
        if (decision === "unsupported-platform" || decision === "no-release") console.warn(`[coach] SDK seed not offered: ${decision}`);
        return null;
      }
      const megabytes = Math.round((SDK_BINARY_MANIFEST[platformKey]?.unpackedSize ?? 0) / (1024 * 1024));
      const download = "내려받기";
      // #4810 — while the question is open the chat says Studio waits for the answer. The saved mark is
      // cleared only when the question is answered; an app that closes first leaves it for the next start.
      this.downloadMarkWritten = true;
      await this.context.workspaceState.update(DOWNLOAD_PENDING_KEY, { at: Date.now() });
      await this.post({ type: "downloadQuestion", pending: true });
      await recordSecurityQuestion(this.context.globalState, { kind: "runtime-download" });
      // The Cancel button is ours (isCloseAffordance: Escape picks it too), so a person who says no always answers
      // "취소". Only a question that ends with no answer at all (its window or the app closed) gives undefined.
      const cancel = "취소";
      let choice: string | undefined;
      let answered = false;
      try {
        const picked: vscode.MessageItem | string | undefined = await vscode.window.showInformationMessage<vscode.MessageItem>(
          "AI 실행 도구를 내려받을까요?",
          {
            modal: true,
            detail:
              `이 컴퓨터에는 AI 코치가 쓰는 실행 도구가 아직 없습니다. HypeProof Studio 공개 릴리스에서 내려받아 ` +
              `파일이 맞는지 확인한 뒤 설치합니다. 디스크 공간이 약 ${megabytes} MB 필요합니다.`,
          },
          { title: download },
          { title: cancel, isCloseAffordance: true },
        );
        choice = typeof picked === "string" ? picked : picked?.title;
        answered = true;
      } finally {
        await this.post({ type: "downloadQuestion", pending: false });
        // An answer clears the mark. A question that ended with no answer keeps it until this turn has saved the
        // "not finished" note, so an app that closes before that still shows the note at its next start.
        if (choice !== undefined || !answered) await this.context.workspaceState.update(DOWNLOAD_PENDING_KEY, undefined);
      }
      if (choice === undefined) return { stage: "closed", shared: false, closed: true };
      if (choice !== download) {
        this.sdkSeedDeclined = true;
        return null;
      }
      const destBinary = seededSdkBinaryPath({ platform: process.platform, homeDir: os.homedir(), env: process.env });
      const run = (async () => {
        const result = await vscode.window.withProgress(
          { location: vscode.ProgressLocation.Notification, title: "AI 실행 도구를 내려받는 중…" },
          (progress) => {
            let reported = 0;
            return fetchSdkSeed({
              appVersion,
              platformKey,
              destBinary,
              signal,
              onProgress: (received, total) => {
                const pct = Math.floor((received / total) * 100);
                if (pct > reported) {
                  progress.report({ increment: pct - reported, message: `${pct}%` });
                  reported = pct;
                }
              },
            });
          },
        );
        if (result.ok) {
          console.info(`[coach] SDK seed installed at ${result.path} (${result.size} bytes)`);
          return null;
        }
        console.warn(`[coach] SDK seed ${result.stage} failed: ${result.reason}`);
        if (signal.aborted) return null;
        return { stage: result.stage, shared: false };
      })();
      this.sdkSeedInFlight = run;
      try {
        return await run;
      } finally {
        this.sdkSeedInFlight = null;
      }
    } catch (err) {
      console.warn("[coach] SDK seed offer failed:", err);
      return null;
    }
  }

  /** The one-line toast for a seed failure that has no turn to carry it (settings reseed, or a turn that goes on). */
  private showSdkSeedFailureToast(stage: string): void {
    void vscode.window.showWarningMessage(
      stage === "verify"
        ? "내려받은 파일이 확인값과 달라 설치하지 않았습니다. 다음 메시지를 보낼 때 다시 시도할 수 있습니다."
        : "AI 실행 도구를 내려받지 못했습니다. 인터넷 연결을 확인하고 다음 메시지를 보낼 때 다시 시도해 주세요.",
    );
  }

  /**
   * #457 — the work folder the coach stands in. The opened folder, then the profile's
   * workspace_root. With neither it returns undefined, but it **does not pass over
   * silently**: that state means the coach cannot find files, and with no log the
   * cause cannot be established after the fact.
   */
  // AE-15 / CGP-ART-R-002 / CGP-AGENT-R-026 (#673) — per-turn restore points of the work folder (turnRestore.ts).
  // The copies live in the extension's storage, per work folder and task, so the coach's tools never see them and every
  // seat (minors too) gets them. One review bar at a time: the next turn replaces it.
  private turnReview: { view: TurnReviewView; store: string; root: string; point: RestoreManifest; taskKey: string; measuredDigest?: string; restored?: string[] } | null = null;
  /** #3427 — the copy-on-first-write tracker of each running turn on a folder too large for a whole-folder point. */
  private readonly turnWriteTrackers = new Map<string, TurnWriteTracker>();
  private turnRestoreBusy = false;
  private artifactHistoryEnabled(): boolean {
    return !!this.cachedProfile && this.decidedSeat === "learner"
      && !this.connectionChanging && !this.taskChanging
      && vscode.workspace.getConfiguration("hypeproofChat").get<boolean>("artifactHistoryEnabled", false);
  }
  /** Capture an observed editor save without guessing whether a learner, formatter or tool authored it. */
  async recordArtifactSave(abs: string): Promise<void> {
    const cwd = this.resolveCoachCwd();
    if (!cwd || !this.artifactHistoryEnabled()) return;
    const generation = this.profileGeneration, task = this.turnRestoreTaskKey();
    const current = () => this.artifactHistoryEnabled() && this.resolveCoachCwd() === cwd && this.profileGeneration === generation && this.turnRestoreTaskKey() === task;
    try {
      const root = await fs.promises.realpath(cwd), rel = path.relative(root, abs).split(path.sep).join("/");
      await captureArtifactVersion(artifactHistoryStore(this.context.globalStorageUri.fsPath, root, rel), root, rel, "unknown", undefined, current);
    } catch { /* A history failure never interrupts the editor save. */ }
  }

  /** DES-KNOW-30: the existing command opens a side panel for every known learner seat. */
  async openArtifactHistoryPanel(abs: string): Promise<void> {
    const cwd = this.resolveCoachCwd(), task = this.turnRestoreTaskKey(), generation = this.profileGeneration;
    const idle = () => !this.hasActiveStream() && this.pendingSends === 0 && !this.taskChanging && !this.connectionChanging && !this.clearingHistory && !this.verifySession?.running;
    const current = () => this.artifactHistoryEnabled() && idle() && this.profileGeneration === generation && this.resolveCoachCwd() === cwd && this.turnRestoreTaskKey() === task;
    if (!cwd || !current() || this.turnRestoreBusy) {
      void vscode.window.showInformationMessage(this.artifactHistoryEnabled() ? "진행 중인 작업이 끝난 뒤에 이전 버전을 볼 수 있어요." : "이전 버전 보관은 설정에서 켠 활동에서 사용할 수 있어요.");
      return;
    }
    try {
      const root = await fs.promises.realpath(cwd), rel = path.relative(root, abs).split(path.sep).join('/');
      if (!current()) return;
      const panel = new ArtifactHistoryPanel({
        root, rel, store: artifactHistoryStore(this.context.globalStorageUri.fsPath, root, rel), current,
        writeAllowed: () => !this.folderWriteRefusalFor(abs) && !vscode.workspace.textDocuments.some(d => d.uri.scheme === 'file' && d.uri.fsPath === abs && d.isDirty),
        canStart: () => !this.turnRestoreBusy,
        busy: value => { this.turnRestoreBusy = value; },
        restored: async () => { await this.provenanceRecorder()?.unobserved(root); },
        attest: async () => { if (current()) await this.showArtifactHistory(abs); },
      });
      await panel.open();
    } catch { void vscode.window.showInformationMessage('이전 버전을 열지 못했어요.'); }
  }

  /** REQ-KNOW-30: native history works for every learner seat, including class seats without TaskWorkspace. */
  async showArtifactHistory(abs: string): Promise<void> {
    const cwd = this.resolveCoachCwd();
    if (!cwd || !this.artifactHistoryEnabled() || this.turnRestoreBusy) {
      void vscode.window.showInformationMessage("이전 버전 보관은 설정에서 켠 활동에서 사용할 수 있어요."); return;
    }
    const idle = () => !this.hasActiveStream() && this.pendingSends === 0 && !this.taskChanging && !this.connectionChanging && !this.clearingHistory && !this.verifySession?.running;
    if (!idle()) { void vscode.window.showInformationMessage("진행 중인 작업이 끝난 뒤에 이전 버전을 볼 수 있어요."); return; }
    const task = this.turnRestoreTaskKey(), generation = this.profileGeneration;
    this.turnRestoreBusy = true;
    try {
      const root = await fs.promises.realpath(cwd), rel = path.relative(root, abs).split(path.sep).join("/");
      const store = artifactHistoryStore(this.context.globalStorageUri.fsPath, root, rel);
      const current = await captureArtifactVersion(store, root, rel, "unknown", undefined, () => this.artifactHistoryEnabled() && idle() && this.profileGeneration === generation && this.resolveCoachCwd() === cwd && this.turnRestoreTaskKey() === task);
      if (!current) { void vscode.window.showInformationMessage("이 파일은 이전 버전을 보관할 수 없어요."); return; }
      const expected = current.files[0].sha256;
      const points = await listRestorePoints(store);
      const selected = await vscode.window.showQuickPick(points.map(p => ({ label: `${p.turnId === "artifact-ai" ? "AI" : p.turnId === "artifact-learner" ? "나" : "기록 없음"} · ${new Date(p.createdAt).toLocaleString("ko-KR")}`, description: p.id === current.id ? "현재 버전" : "보관된 버전", detail: p.turnId === "artifact-learner" ? "내가 확인한 수정·업로드·복원 기록" : p.turnId === "artifact-ai" ? "AI 작업에서 기록한 버전" : "작성자를 확인하지 않은 버전 · 현재 버전은 내 수정을 확인해 기록할 수 있어요", point: p })), { title: `${path.basename(abs).replace(/[\u0000-\u001f\u007f\u2028-\u202e\u2066-\u2069]/g, "�").slice(0, 120)} · 이전 버전`, placeHolder: "복원할 버전을 골라 주세요. 현재 내용도 보관해요." });
      if (!selected) return;
      const stillCurrent = () => this.artifactHistoryEnabled() && idle() && this.profileGeneration === generation && this.resolveCoachCwd() === cwd && this.turnRestoreTaskKey() === task && !vscode.workspace.textDocuments.some(d => d.uri.scheme === "file" && d.uri.fsPath === abs && d.isDirty);
      if (selected.point.id === current.id) {
        if (current.turnId !== "artifact-unknown") return;
        const answer = await vscode.window.showWarningMessage("이 내용을 직접 수정했나요?", { modal: true, detail: "직접 고친 내용이 맞으면 이 버전을 ‘나’로 기록해요. 파일 내용은 바뀌지 않아요." }, "내 수정으로 기록");
        if (answer !== "내 수정으로 기록") return;
        if (!stillCurrent()) { void vscode.window.showInformationMessage("파일이 바뀌었어요"); return; }
        const recorded = await captureArtifactVersion(store, root, rel, "learner", expected, stillCurrent);
        void vscode.window.showInformationMessage(recorded?.turnId === "artifact-learner" ? "내가 확인한 수정으로 기록했어요." : "파일이 바뀌었어요");
        return;
      }
      const answer = await vscode.window.showWarningMessage(`${new Date(selected.point.createdAt).toLocaleString("ko-KR")} 버전으로 복원할까요?`, { modal: true, detail: "현재 파일을 먼저 보관한 뒤 이 파일만 바꿔요." }, "복원하기");
      if (answer !== "복원하기") return;
      if (!stillCurrent() || this.folderWriteRefusalFor(abs)) { void vscode.window.showInformationMessage("파일이 바뀌었어요"); return; }
      const result = await restoreArtifactVersion({ store, root, rel, id: selected.point.id, expected, stillCurrent });
      if (result.ok) { await this.provenanceRecorder()?.unobserved(root); }
      void vscode.window.showInformationMessage(result.ok ? "이전 버전을 복원했어요. 복원 전 내용도 보관했어요." : result.reason === "changed" ? "파일이 바뀌었어요" : "파일을 복원하지 못했어요. 이전 버전을 다시 확인해 주세요.");
    } catch { void vscode.window.showInformationMessage("이전 버전을 읽지 못했어요."); }
    finally { this.turnRestoreBusy = false; }
  }

  // REQ-STUDIO-ARTIFACT-PROVENANCE — per-file provenance ledger beside the restore stores (artifactProvenance.ts).
  private provenance: ArtifactProvenanceRecorder | null = null;
  private provenanceRecorder(): ArtifactProvenanceRecorder | null {
    const base = this.context?.globalStorageUri?.fsPath;
    if (!base) return null;
    if (!this.provenance) {
      const recorder = new ArtifactProvenanceRecorder(base, Date.now, () => this.artifactHistoryEnabled());
      this.provenance = recorder;
      // The one host-write hook (noteHostWrite) lands in this recorder, for the folder the coach stands in.
      setHostWriteSink({
        wrote: (writes, actor) => { const cwd = this.resolveCoachCwd(); if (cwd) void recorder.hostWrote(cwd, writes, actor); },
        replaced: (folder) => { void recorder.folderReplaced(folder); },
      });
    }
    return this.provenance;
  }

  /** REQ-STUDIO-ARTIFACT-PROVENANCE — this send's pasted (#421) and attached (D-028) photos, committed by the host, are the learner's uploads. */
  private recordLearnerUploads(pastedRelPaths: readonly string[], attachedNote: string): void {
    const root = this.resolveCoachCwd();
    const rels = [...pastedRelPaths, ...imagePathsFromNotes(attachedNote)];
    if (root && rels.length) noteHostWrite(rels.map((rel) => ({ absPath: path.join(root, ...rel.split("/")) })), "learner_upload");
  }

  /** REQ-STUDIO-ARTIFACT-PROVENANCE — the work folder's provenance list; `observe` rescans when no turn runs. Never throws. */
  private async postArtifactProvenance(observe: boolean): Promise<void> {
    const recorder = this.provenanceRecorder();
    const cwd = this.currentTaskStore() && this._instructorMode?.isInstructor !== true ? this.resolveCoachCwd() : undefined;
    let view: import("./artifactProvenanceView").ArtifactProvenanceView | null = null;
    try {
      if (recorder && cwd) {
        const root = await fs.promises.realpath(cwd);
        const idle = () => !this.hasActiveStream() && this.pendingSends === 0 && !this.turnRestoreBusy && !this.taskChanging && !this.verifySession?.running;
        let scan: Awaited<ReturnType<typeof scanFolder>> | undefined;
        // Only files whose size, mtime or inode changed since the last list are read again.
        // Anything recorded while the scan runs (a host write, a pull, a whole turn) moves the
        // generation; the recorder then does not apply this scan's possibly older bytes.
        const generation = recorder.generation();
        if (observe && idle()) scan = await scanFolder(root, { cache: recorder.scanCache(root) });
        // An incomplete scan (past the entry cap) is passed on: the recorder marks the window unmeasured.
        view = await recorder.view(root, scan && idle() ? scan : undefined, generation);
      }
    } catch { view = null; }
    // CGP-KNOW-R-011: the paths this list showed are the only ones a 내 작품 row may open.
    this.worksListed = { seat: this.worksSeat(), cwd: cwd ?? "", paths: new Set((view?.entries ?? []).map((entry) => entry.path)) };
    await this.post({ type: "artifactProvenance", view });
  }
  private worksListed: { seat: string; cwd: string; paths: Set<string> } | undefined;
  /**
   * CGP-KNOW-R-011 (verify-r027): any change of who is signed in (a token, an issuer token, an account, a rehearsal
   * seat) drops the 내 작품 list; nothing opens until a list is shown for the new identity. The keys are read here,
   * not at module load: TOKEN_KEY comes from extension.ts, which imports this module.
   */
  private noteWorksIdentityChange(key: string): void {
    if ([TOKEN_KEY, ISSUER_TOKEN_KEY, ACCOUNT_SECRET_KEY, REHEARSAL_SEAT_KEY].includes(key)) this.worksListed = undefined;
  }
  /** The seat a 내 작품 list belongs to (activity scope and profile); a list from another seat opens nothing. */
  private worksSeat(): string { try { return this.voiceSeatKey(); } catch { return ""; } }
  /**
   * CGP-KNOW-R-011 (REQ-KNOW-20) — open one 내 작품 row, on the same seats as the list. Only a path the last list
   * showed, for the same seat and work folder, checked again now (`resolveMyWorksFile`). An HTML page opens in
   * Studio's preview, an allowlisted image in VS Code's image preview, anything else in the default text editor
   * (`vscode.openWith(uri, "default")`: no custom editor or notebook). Never the OS default app. A refusal posts the
   * one drawer line. Never throws.
   */
  private async openMyWorksFile(msg: Extract<WebviewMessage, { type: "myWorksOpen" }>): Promise<void> {
    if (typeof msg.requestId !== "string" || !/^[A-Za-z0-9_-]{1,100}$/.test(msg.requestId)) return;
    const refuse = () => this.post({ type: "myWorksOpened", requestId: msg.requestId, ok: false, error: MY_WORKS_OPEN_REFUSED });
    const cwd = this.currentTaskStore() && this._instructorMode?.isInstructor !== true ? this.resolveCoachCwd() : undefined;
    const listed = this.worksListed;
    if (!cwd || !listed || listed.cwd !== cwd || listed.seat !== this.worksSeat()) { await refuse(); return; }
    const target = resolveMyWorksFile(cwd, msg.path, listed.paths);
    if (!target.ok) { await refuse(); return; }
    try {
      const uri = vscode.Uri.file(target.absPath);
      if (target.via === "preview") await vscode.commands.executeCommand("hypeproof-chat.previewActiveFile", uri);
      // Never vscode.open: it would let a custom editor or a notebook renderer take the file (verify-r027).
      else await vscode.commands.executeCommand("vscode.openWith", uri, MY_WORKS_EDITOR[target.via], { preview: false });
    } catch { await refuse(); return; }
    await this.post({ type: "myWorksOpened", requestId: msg.requestId, ok: true });
  }
  /** CGP-KNOW-D-011 (DES-KNOW-20) — one 내 작품 thumbnail, on the same seats as the provenance list. Never throws. */
  private async postArtifactThumbnail(msg: Extract<WebviewMessage, { type: "artifactThumbnailRequest" }>): Promise<void> {
    if (typeof msg.requestId !== "string" || !/^[A-Za-z0-9_-]{1,100}$/.test(msg.requestId) || typeof msg.path !== "string") return;
    const cwd = this.currentTaskStore() && this._instructorMode?.isInstructor !== true ? this.resolveCoachCwd() : undefined;
    const src = cwd ? readWorkspaceThumbnail(cwd, msg.path) : null;
    await this.post({ type: "artifactThumbnail", requestId: msg.requestId, path: msg.path, src });
  }

  /**
   * CGP-KNOW-D-016 (DES-KNOW-29) — 종류, 크기, 만든 대화, 마지막으로 바꾼 대화 for one listed file, read
   * from the saved ledger. The turn links are resolved against the task store now, so a cleared,
   * edited-away, moved or archived turn comes back as plain text instead of a dead link. Never throws.
   */
  private async postArtifactInfo(requestId: unknown, filePath: unknown): Promise<void> {
    if (typeof requestId !== "string" || !requestId || requestId.length > 100 || typeof filePath !== "string" || !filePath || filePath.length > 4096) return;
    const recorder = this.provenanceRecorder();
    const store = this.currentTaskStore();
    const cwd = store && this._instructorMode?.isInstructor !== true ? this.resolveCoachCwd() : undefined;
    let info: import("./artifactProvenanceView").ArtifactInfo | null = null;
    try {
      if (recorder && store && cwd) {
        const root = await fs.promises.realpath(cwd);
        info = await recorder.info(root, filePath, (ref) => store.findTurnRow(ref.taskId, ref.messageId));
      }
    } catch { info = null; }
    await this.post({ type: "artifactInfo", requestId, info });
  }
  // CGP-KNOW-D-013 (DES-KNOW-24) — the activity trash at the bottom of 내 작품. The store, its gates
  // and native confirms live in activityTrashCommands.ts; this only routes the panel's requests.
  private activityTrashPanel?: import("./activityTrashCommands").ActivityTrashPanelApi;
  setActivityTrashPanel(api: import("./activityTrashCommands").ActivityTrashPanelApi): void { this.activityTrashPanel = api; }
  /** The 내 작품 panel exists only on a task workspace (personal, trial); activityTrashBinding admits learners only. */
  private activityTrashSeat(): boolean { return !!this.currentTaskStore(); }
  private async postActivityTrash(extra?: { requestId: string; result: import("./activityTrashView").ActivityTrashResult }): Promise<void> {
    const view = this.activityTrashPanel && this.activityTrashSeat() ? await this.activityTrashPanel.view() : null;
    await this.post({ type: "activityTrashState", view, ...extra });
  }
  private async runActivityTrashAction(msg: Extract<WebviewMessage, { type: "activityTrashAction" }>): Promise<void> {
    const requestId = typeof msg.requestId === "string" && /^[A-Za-z0-9_-]{1,100}$/.test(msg.requestId) ? msg.requestId : null;
    if (!requestId) return;
    const action = msg.action === "move" || msg.action === "restore" || msg.action === "purge" ? msg.action : null;
    const panel = this.activityTrashPanel;
    let result: import("./activityTrashView").ActivityTrashResult;
    if (!action || !panel || !this.activityTrashSeat() || typeof msg.target !== "string" || typeof msg.scope !== "string") {
      result = { action: action ?? "move", error: "작업 상태가 바뀌었어요. 목록을 다시 확인한 뒤 시도해 주세요." };
    } else if (this.hasActiveStream() || this.turnRestoreBusy || this.taskChanging || this.verifySession?.running) {
      // A turn may be writing the same files; the learner retries once it ends.
      result = { action, error: "AI가 일하는 동안에는 파일을 옮길 수 없어요. 끝난 뒤 다시 시도해 주세요." };
    } else {
      // Reserves the folder like a turn restore: a send during the native confirm is refused, not raced.
      this.turnRestoreBusy = true;
      try { result = await panel.act(action, msg.target, msg.scope); }
      finally { this.turnRestoreBusy = false; }
    }
    await this.postActivityTrash({ requestId, result });
    if (!result.error && !result.cancelled) await this.postArtifactProvenance(true);
  }
  // REQ-STUDIO-ACTIVITY-MEMORY-FILES (CGP-KNOW-R-030) — the activity's memory files in 내 작품. Always on
  // (DEC-01, DEC-02); the store and its native confirm live in activityMemoryHost.ts.
  private activityMemoryPanel?: import("./activityMemoryHost").ActivityMemoryPanelApi;
  setActivityMemoryPanel(api: import("./activityMemoryHost").ActivityMemoryPanelApi): void { this.activityMemoryPanel = api; }
  /**
   * The learner's activity folder on a task workspace (personal, trial); none for instructors or mid-switch.
   * REQ-STUDIO-ACTIVITY-MEMORY-SCOPE (CGP-KNOW-R-005) — none in a class or lesson activity either: this binding is the
   * only way to the store, so a class seat never reads or writes the learner's personal memory.
   */
  /**
   * CGP-KNOW-D-022 (DES-KNOW-40) — the memory state line's content for this seat: present exactly where the memory store
   * binding exists (personal and trial activities, minors included; never an instructor, a class or a lesson). No profile
   * field is read: memory is always on (DEC-01, DEC-02), so there is nothing to vary.
   */
  get memoryStateView(): { folder: string } | undefined {
    return this._instructorMode?.isInstructor === false && this.activityMemoryBinding ? { folder: MEMORY_FOLDER_LABEL } : undefined;
  }
  get activityMemoryBinding(): { root: string; scope: string } | undefined {
    // GRD-19 / Q10 — no on-device memory on a child seat (no view, no recall into a turn).
    if (isChildSeat(this.cachedProfile)) return undefined;
    if (!this.currentTaskStore() || !personalMemoryActivity(activityConnections(this.context)?.current, this.cachedProfile)) return undefined;
    // Its own gate: memory does not open together with the trash.
    return this._instructorMode?.isInstructor === false ? this.settledFolder() : undefined;
  }
  /**
   * REQ-STUDIO-MEMORY-OVERVIEW (CGP-KNOW-R-025) — the task names the memory overview may group by, or null where there is
   * no overview: a minor cohort, or a profile whose tier is unknown (isMinorProfile fails closed), or no profile.
   */
  get activityMemoryOverviewTasks(): Array<{ id: string; title: string }> | null {
    const profile = this.cachedProfile;
    const store = this.currentTaskStore();
    if (!profile || isMinorProfile(profile) || !store || !this.activityMemoryBinding) return null;
    const view = store.getView();
    return [...view.tasks, ...(view.archived ?? [])].map(({ id, title }) => ({ id, title }));
  }
  /**
   * REQ-STUDIO-MEMORY-MANAGER (CGP-KNOW-R-023) — the activity's tasks, listed and archived, so each memory file can name
   * and link the task it was kept from. Every seat that has the memory view (minors included, DEC-02).
   */
  get activityMemoryTasks(): Array<{ id: string; title: string; archived: boolean }> | null {
    const store = this.currentTaskStore();
    if (!store || !this.activityMemoryBinding) return null;
    const view = store.getView();
    // The open task is always listed, even when archived, and opens as it is; other archived tasks open only from 보관함.
    return [...view.tasks.map(({ id, title }) => ({ id, title, archived: false })), ...(view.archived ?? []).map(({ id, title }) => ({ id, title, archived: true }))];
  }
  private async postActivityMemory(extra?: { requestId: string; result: import("./activityMemoryView").ActivityMemoryResult }): Promise<void> {
    const view = this.activityMemoryPanel && this.activityMemoryBinding ? await this.activityMemoryPanel.view() : null;
    await this.post({ type: "activityMemoryState", view, ...extra });
  }
  private async runActivityMemoryAction(msg: Extract<WebviewMessage, { type: "activityMemoryAction" }>): Promise<void> {
    const requestId = typeof msg.requestId === "string" && /^[A-Za-z0-9_-]{1,100}$/.test(msg.requestId) ? msg.requestId : null;
    if (!requestId) return;
    const action = msg.action === "open" || msg.action === "delete" || msg.action === "correct" || msg.action === "deleteAll" || msg.action === "deleteOld" ? msg.action : null;
    const panel = this.activityMemoryPanel;
    // REQ-STUDIO-MEMORY-OVERVIEW — a correction carries the learner's words; any other press carries none.
    const text = action === "correct" ? msg.text : undefined;
    // REQ-STUDIO-MEMORY-MANAGER — 모두 지우기 carries the names the learner's list showed, and only that press does.
    // REQ-STUDIO-MEMORY-CAPACITY — 오래된 기억 정리 carries the learner's pick of listed names the same way.
    const names = action === "deleteAll" || action === "deleteOld" ? msg.names : undefined;
    // CGP-KNOW-D-023 — a delete the learner confirmed in the chat's own dialog names the identity it was listed with.
    const confirmedPin = action === "delete" && typeof msg.confirmedPin === "string" && /^[0-9a-f]{32}$/.test(msg.confirmedPin) ? msg.confirmedPin : undefined;
    const result: import("./activityMemoryView").ActivityMemoryResult = !action || !panel || !this.activityMemoryBinding || typeof msg.name !== "string" || msg.name.length > 200 || typeof msg.scope !== "string"
      || (action === "correct" && (typeof text !== "string" || text.length > 8_000))
      || ((action === "deleteAll" || action === "deleteOld") && (!Array.isArray(names) || names.length > 200 || names.some(item => typeof item !== "string" || item.length > 200)))
      ? { action: action ?? "open", error: "작업 상태가 바뀌었어요. 목록을 다시 확인한 뒤 시도해 주세요." }
      : await panel.act(action, msg.name, msg.scope, text, names, confirmedPin);
    await this.postActivityMemory({ requestId, result });
  }
  // REQ-STUDIO-MEMORY-NOTICE (CGP-KNOW-R-031 / REQ-KNOW-49) — the one-time memory notice. Due on the R-005 binding only
  // (personal and trial activities; never an instructor, a class or a lesson), minor cohorts included (DEC-02), once the
  // store holds something a request would use. 확인 writes the record REQ-KNOW-44 reads before memory rides a request.
  // Answered to the asking view only: post() would invalidate an open approval prompt.
  private async memoryNoticeView(): Promise<MemoryNoticeView | null> {
    if (this._instructorMode?.isInstructor !== false) return null;
    const binding = this.activityMemoryBinding;
    const activity = activityConnections(this.context)?.scope;
    if (!binding || !activity) return null;
    const items = await new ActivityMemory(binding.root).contextItems().catch(() => null);
    // A task or activity switch while reading answers nothing stale: the next request asks again.
    const after = this.activityMemoryBinding;
    if (!items || !after || after.root !== binding.root || after.scope !== binding.scope || activityConnections(this.context)?.scope !== activity) return null;
    return memoryNoticeDue({ activity, bound: true, stored: this.context.workspaceState.get(MEMORY_NOTICE_KEY), items: items.length });
  }
  private async answerMemoryNotice(msg: Extract<WebviewMessage, { type: "memoryNoticeRequest" | "memoryNoticeAck" }>, source?: vscode.Webview): Promise<void> {
    if (msg.type === "memoryNoticeAck") {
      // Only the notice due now, for the activity open now: a press from another activity, a seat without this memory or
      // a notice that was never due marks nothing.
      const due = await this.memoryNoticeView();
      const next = due && typeof msg.activity === "string" && msg.activity === due.activity
        ? markMemoryNoticeSeen(this.context.workspaceState.get(MEMORY_NOTICE_KEY), due.activity) : null;
      if (next) await Promise.resolve(this.context.workspaceState.update(MEMORY_NOTICE_KEY, next)).catch(() => undefined);
    }
    const reply = { type: "memoryNoticeState", notice: await this.memoryNoticeView(),
      activityId: activityConnections(this.context)?.scope, taskId: this.currentTaskStore?.()?.getView().activeTaskId ?? undefined } satisfies HostMessage;
    if (source) await source.postMessage(reply); else await this.post(reply);
  }
  // REQ-STUDIO-MEMORY-USE (CGP-KNOW-R-026 / REQ-KNOW-44) — the memory a request carries, the "기억 사용 N" count on its
  // answer and the learner's per-task exclusions. The ledger (memoryUse.ts) holds digests only, beside the task file.
  private memoryTurns?: Map<string, { scope: string; used: MemoryUseItem[] }>;
  /** CGP-KNOW-R-029 — a temporary task's ledger lives here only, for that task, and goes with it. */
  private temporaryMemoryLedger?: { taskId: string; ledger: ReturnType<typeof acceptMemoryUse> };
  private memoryLedger() {
    if (this.inTemporaryTask()) {
      const taskId = this.currentTaskStore?.()?.getView().activeTaskId ?? '';
      if (this.temporaryMemoryLedger?.taskId !== taskId) this.temporaryMemoryLedger = { taskId, ledger: acceptMemoryUse(null) };
      return this.temporaryMemoryLedger.ledger;
    }
    try { return acceptMemoryUse(this.context.workspaceState.get(MEMORY_USE_KEY)); } catch { return acceptMemoryUse(null); }
  }
  private async saveMemoryLedger(next: ReturnType<typeof acceptMemoryUse>): Promise<void> {
    if (this.inTemporaryTask()) { this.temporaryMemoryLedger = { taskId: this.currentTaskStore?.()?.getView().activeTaskId ?? '', ledger: next }; return; }
    await this.context.workspaceState.update(MEMORY_USE_KEY, next);
  }
  /**
   * The memory for this turn's request, read now through the R-005 binding: a personal or trial activity, never an
   * instructor, a class or a lesson seat (checked again on the turn's own profile), and only after the activity's
   * first-use notice (REQ-KNOW-49). A task or activity switch while reading drops it: nothing is sent.
   */
  private async takeMemoryContext(profile: ResolvedProfile | null | undefined): Promise<{ text: string; scope: string; used: MemoryUseItem[] } | null> {
    if (this._instructorMode.isInstructor !== false) return null;
    const binding = this.activityMemoryBinding;
    const activity = activityConnections(this.context)?.scope;
    if (!binding || !personalMemoryActivity(activityConnections(this.context)?.current, profile)) return null;
    if (!memoryNoticeSeen(this.context.workspaceState.get(MEMORY_NOTICE_KEY), activity)) return null;
    // CGP-KNOW-R-028 — "이 작업에서 기억 쓰기" off: this task's requests carry no memory at all.
    if (!this.taskMemorySwitches(binding.scope, this.activeTaskId()).use) return null;
    const items = await new ActivityMemory(binding.root).contextItems().catch(() => null);
    const after = this.activityMemoryBinding;
    if (!items || !after || after.scope !== binding.scope || after.root !== binding.root || activityConnections(this.context)?.scope !== activity) return null;
    const built = memoryUseContext(items, excludedIds(this.memoryLedger(), binding.scope));
    return built.text ? { text: built.text, scope: binding.scope, used: built.used.map(({ id, text }) => ({ id, text })) } : null;
  }
  /** Records the items on the answer the turn ended with (the last assistant line), then shows the count. */
  private async rememberMemoryTurn(streamId: string, items: ChatMessage[]): Promise<void> {
    const turn = this.memoryTurns?.get(streamId);
    const answer = items.filter(item => item.role === "assistant").at(-1);
    if (!turn || !answer) return;
    this.memoryTurns!.delete(streamId);
    try { await this.saveMemoryLedger(rememberMemoryUse(this.memoryLedger(), turn.scope, answer.id, turn.used)); }
    catch { /* display-only: the request carried the items either way; the chip is missing after a failed save */ }
    await this.postMemoryUseMarks();
  }
  // REQ-STUDIO-MEMORY-WRITE-LINE (CGP-KNOW-R-027 / D-027) — the one entry a coach turn (any runtime) uses to write or
  // change a memory item. It writes through the ledger and leaves the timeline line with its 되돌리기 in the same turn:
  // a write with no line cannot happen through this path. Personal and trial seats only (the R-005 binding), minors
  // included; a class or lesson seat has no binding, so nothing is written and null comes back.
  private memoryWriteLedgers = new Map<string, { root: string; ledger: MemoryWriteLedger; streams: Map<string, string> }>();
  async recordTurnMemoryWrite(streamId: string, text: string, opts: { task?: string | null; replacing?: string } = {}): Promise<{ id: string; name: string } | null> {
    const binding = this._instructorMode?.isInstructor === false ? this.activityMemoryBinding : undefined;
    // A temporary task or a read-only work folder writes nothing, whatever the caller (REQ-KNOW-47).
    if (!binding || this.memoryWriteRefusal(binding, streamId)) return null;
    let held = this.memoryWriteLedgers.get(binding.scope);
    if (!held || held.root !== binding.root) {
      held = { root: binding.root, ledger: new MemoryWriteLedger(new ActivityMemory(binding.root), () => randomId()), streams: new Map() };
      this.memoryWriteLedgers.set(binding.scope, held);
    }
    const receipt = await held.ledger.write(text, opts);
    // The turn that caused this write: its undone line is drawn there, whatever turn runs later.
    held.streams.set(receipt.id, streamId);
    while (held.streams.size > 64) held.streams.delete(held.streams.keys().next().value as string);
    this.postToolLog(streamId, { id: receipt.id, icon: "🔖", label: memoryWriteLabel("written", receipt.item), state: "done" });
    return { id: receipt.id, name: receipt.name };
  }
  /**
   * REQ-STUDIO-MEMORY-REMEMBER-TOOL — the host behind the coach's `remember` tool for one turn, or undefined where the
   * seat has no personal memory (instructor, class, lesson) or may not write at all (a "기록 없이 묻기" task, a work folder
   * the learner set to read-only): then the tool is not offered. The host pins the store (root and scope) it was made for
   * and every call re-checks both the pin and the write refusal, so a switch to a class or another folder, a temporary
   * task or a read-only choice refuses and writes nothing. At most MEMORY_REMEMBER_TURN_CAP writes per turn, and `item`
   * may only name a file this tool wrote in this window: a file the learner wrote is never replaced by the coach.
   */
  private rememberedNames = new Map<string, Set<string>>();
  private rememberTurnWrites = new Map<string, number>();
  private memoryWriteRefusal(binding: { root: string; scope?: string }, streamId: string): string | null {
    const folder = this.folderWriteRefusalFor(path.join(binding.root, ".hypeproof", "memory"), streamId);
    if (folder) return folder;
    // CGP-KNOW-R-028 — "이 작업을 기억에 남기기" off for the task the turn began in (or, read again now, for that task):
    // no memory write from it, whatever the runtime. Turning it off mid-turn stops the next write too.
    const scope = binding.scope ?? this.activityMemoryBinding?.scope;
    const task = this.taskMemoryStreams?.get(streamId) ?? this.activeTaskId();
    if (scope && !this.taskMemorySwitches(scope, task).keep) return TASK_MEMORY_COPY.keepRefusal;
    return null;
  }
  /**
   * CGP-KNOW-R-028 — the coach's own file tools (Write, Edit, MultiEdit, NotebookEdit) writing into the activity's
   * `.hypeproof/memory/`, and any shell command that names `.hypeproof`, while this task's keep switch is off: refused
   * like the remember tool. The shell check is a string check (see the requirement's "not covered").
   */
  memoryFolderWriteRefusal(streamId: string, toolName: string, input: unknown): string | null {
    const writeTool = ["Write", "Edit", "MultiEdit", "NotebookEdit"].includes(toolName);
    const readTool = ["Read", "Grep", "Glob", "NotebookRead"].includes(toolName);
    const shell = toolName === "Bash";
    if (!writeTool && !readTool && !shell) return null;
    const binding = this._instructorMode?.isInstructor === false ? this.activityMemoryBinding : undefined;
    if (!binding || !input || typeof input !== "object") return null;
    const fields = input as Record<string, unknown>;
    const sw = this.taskMemorySwitches(binding.scope, this.taskMemoryStreams?.get(streamId) ?? this.activeTaskId());
    if (sw.keep && sw.use) return null;
    if (shell) {
      // Coarse and deny-only: a shell command that names `.hypeproof` (any case) is refused while keep is off (writes)
      // or use is off (reads such as cat). Quote or escape splitting, interpreters and names built at run time are not
      // caught here (the requirement's status); the turn-end folder check covers the write side.
      if (typeof fields.command !== "string" || !/\.hypeproof/i.test(fields.command)) return null;
      return !sw.keep ? TASK_MEMORY_COPY.keepRefusal : TASK_MEMORY_COPY.useRefusal;
    }
    const folder = path.join(binding.root, ".hypeproof", "memory");
    const targets = [fields.file_path, fields.notebook_path, fields.path].filter((v): v is string => typeof v === "string" && path.isAbsolute(v));
    // A search's own pattern may aim at the folder from an ancestor (`path` the work folder, glob `.hypeproof/**`).
    const aims = readTool && [fields.pattern, fields.glob].some(v => typeof v === "string" && /\.hypeproof/i.test(v));
    if (!aims && !targets.some(t => insideFolder(folder, t))) return null;
    if (writeTool && !sw.keep) return TASK_MEMORY_COPY.keepRefusal;
    if (readTool && !sw.use) return TASK_MEMORY_COPY.useRefusal;
    return null;
  }
  /**
   * CGP-KNOW-R-028 follow-up (#4014) — a turn that begins in a task whose keep switch is off takes a snapshot of the
   * activity's memory folder; at its end whatever it added, changed or deleted, except Studio's own changes, is put back
   * (`revertTurnChanges`), the turn's versions kept in the extension's global storage, and one line says so in that turn.
   */
  private memoryFolderGuards?: Map<string, { root: string; scope: string; task: string | null; at: number; snap: Snapshot }>;
  private memoryQuarantineBase(): string {
    return path.join(this.context.globalStorageUri.fsPath, "memory-quarantine");
  }
  private memoryQuarantineScope(scope: string): string {
    return createHash("sha256").update(`hps-memory-quarantine/1\0${scope}`).digest("hex").slice(0, 24);
  }
  async startMemoryFolderGuard(streamId: string): Promise<void> {
    const binding = this._instructorMode?.isInstructor === false ? this.activityMemoryBinding : undefined;
    const task = this.taskMemoryStreams?.get(streamId) ?? this.activeTaskId();
    if (!binding || this.taskMemorySwitches(binding.scope, task).keep) return;
    const at = Date.now();
    const snap = await snapshotMemoryFolder(binding.root).catch(() => null);
    if (snap) (this.memoryFolderGuards ??= new Map()).set(streamId, { root: binding.root, scope: binding.scope, task, at, snap });
  }
  async endMemoryFolderGuard(streamId: string): Promise<{ reverted: number; kept: number; failed: number; unchecked: boolean } | null> {
    const guard = this.memoryFolderGuards?.get(streamId);
    if (!guard) return null;
    this.memoryFolderGuards!.delete(streamId);
    const lines: Array<[string, "done" | "error"]> = [];
    const base = this.memoryQuarantineBase();
    const quarantine = path.join(base, this.memoryQuarantineScope(guard.scope), guard.task && /^[A-Za-z0-9_-]{1,128}$/.test(guard.task) ? guard.task : "no-task");
    const result = await revertTurnChanges(guard.root, guard.snap, guard.at, quarantine);
    await pruneQuarantine(base).catch(() => undefined);
    if (result.reverted) lines.push([FOLDER_GUARD_COPY.reverted(result.reverted), "done"]);
    if (result.failed) lines.push([FOLDER_GUARD_COPY.failed(result.failed), "error"]);
    if (result.unchecked) lines.push([FOLDER_GUARD_COPY.unchecked, "error"]);
    // Counts only, never content or file names. Shown in the turn and kept with it (its items were saved before this ran).
    for (const [label, state] of lines) {
      const id = randomId();
      this.postToolLog(streamId, { id, icon: "🔒", label, state });
      await this.appendHistory([{ id, role: "tool", content: "", createdAt: Date.now(), tool: { icon: "🔒", label, state } }]).catch(() => undefined);
    }
    return result;
  }
  /**
   * The quarantine of one task goes with it: archived or moved to another activity (a refused move throws before this,
   * so it keeps it). The handler does not wait for the delete, but the task folder is renamed away before this returns control
   * (purgeTaskQuarantine), so a new turn in a restored task writes into a fresh folder. It never throws or rejects:
   * the archive or move has already happened, and the task handler's own flow (its result, the rename undo, the
   * switch) must run exactly as without it (task-workspace-host). A host without global storage has nothing to purge.
   */
  private async purgeTaskMemoryQuarantine(taskId: unknown): Promise<void> {
    try {
      const scope = this.activityMemoryBinding?.scope ?? activityConnections(this.context)?.scope;
      if (typeof taskId !== "string" || !scope) return;
      await purgeTaskQuarantine(this.memoryQuarantineBase(), this.memoryQuarantineScope(scope), taskId);
    } catch { /* nothing to purge */ }
  }
  /** CGP-KNOW-R-028 — the task each turn began in, so a task switch mid-turn cannot move its writes. */
  private taskMemoryStreams?: Map<string, string | null>;
  private activeTaskId(): string | null {
    return this.currentTaskStore?.()?.getView().activeTaskId ?? null;
  }
  private taskMemoryLedger() {
    try { return acceptTaskMemory(this.context.workspaceState.get(TASK_MEMORY_KEY)); } catch { return acceptTaskMemory(null); }
  }
  private taskMemorySwitches(scope: string, taskId: string | null) {
    return switchesFor(this.taskMemoryLedger(), scope, taskId);
  }
  /**
   * CGP-KNOW-R-028 / DES-KNOW-46 — the two switches for the open task, where the memory store exists (the R-005
   * binding) and the task is an ordinary one: a temporary task keeps its own rule (nothing written, R-029).
   */
  taskMemoryView(): TaskMemoryView | undefined {
    if (this._instructorMode?.isInstructor !== false || this.inTemporaryTask()) return undefined;
    const binding = this.activityMemoryBinding;
    const view = this.currentTaskStore?.()?.getView();
    const taskId = view?.activeTaskId;
    const task = taskId ? view?.tasks.find(t => t.id === taskId) : undefined;
    if (!binding || !taskId || !task) return undefined;
    const sw = this.taskMemorySwitches(binding.scope, taskId);
    return { taskId, use: sw.use, keep: sw.keep, useLocked: useLocked(task.messageCount) };
  }
  private async setTaskMemory(msg: { taskId?: unknown; use?: unknown; keep?: unknown }): Promise<void> {
    const view = this.taskMemoryView();
    const binding = this.activityMemoryBinding;
    // Only the open task, only where the switches are drawn; the lock is the host's, from the task's own messages.
    if (!view || !binding || msg.taskId !== view.taskId) { await this.postConfig(); return; }
    const change: { use?: boolean; keep?: boolean } = {};
    if (msg.use !== undefined) change.use = msg.use as boolean;
    if (msg.keep !== undefined) change.keep = msg.keep as boolean;
    const result = setSwitches(this.taskMemoryLedger(), binding.scope, view.taskId, change, view.useLocked);
    if (result.ok) await this.context.workspaceState.update(TASK_MEMORY_KEY, result.ledger);
    await this.postConfig();
  }
  memoryRememberHostFor(streamId: string): MemoryRememberHost | undefined {
    const pinned = this._instructorMode?.isInstructor === false ? this.activityMemoryBinding : undefined;
    if (!pinned || this.memoryWriteRefusal(pinned, streamId)) return undefined;
    return {
      write: async (note, item) => {
        const now = this._instructorMode?.isInstructor === false ? this.activityMemoryBinding : undefined;
        if (!now || now.root !== pinned.root || now.scope !== pinned.scope || this.memoryWriteRefusal(now, streamId)) return { ok: false as const, reason: "unavailable" as const };
        const mine = this.rememberedNames.get(now.scope) ?? new Set<string>();
        if (item && !mine.has(item)) return { ok: false as const, reason: "invalid" as const };
        // The slot is taken before the first await: parallel calls in one turn all pass this check in the same tick, so a
        // count raised only after the write would let every one of them through. A refused or failed write gives it back.
        const reserved = this.rememberTurnWrites.get(streamId) ?? 0;
        if (reserved >= MEMORY_REMEMBER_TURN_CAP) return { ok: false as const, reason: "limit" as const };
        this.rememberTurnWrites.set(streamId, reserved + 1);
        if (this.rememberTurnWrites.size > 64) this.rememberTurnWrites.delete(this.rememberTurnWrites.keys().next().value as string);
        const release = () => {
          const held = this.rememberTurnWrites.get(streamId);
          if (held === undefined) return;
          if (held <= 1) this.rememberTurnWrites.delete(streamId); else this.rememberTurnWrites.set(streamId, held - 1);
        };
        try {
          const written = await this.recordTurnMemoryWrite(streamId, note, { task: this.currentTaskStore?.()?.getView().activeTaskId ?? null, ...(item ? { replacing: item } : {}) });
          if (!written) { release(); return { ok: false as const, reason: "unavailable" as const }; }
          // Read the set again: a parallel call may have created it while this write was in flight.
          const names = this.rememberedNames.get(now.scope) ?? new Set<string>();
          if (item) names.delete(item);
          names.add(written.name);
          this.rememberedNames.set(now.scope, names);
          return { ok: true as const, item: note };
        } catch (error) {
          release();
          const code = error instanceof MemoryStoreError ? error.code : null;
          return { ok: false as const, reason: code === "full" ? "full" as const : code === "invalid" || code === "empty" || code === "missing" || code === "not_file" ? "invalid" as const : "failed" as const };
        }
      },
    };
  }
  /** The undone label goes into the stored turn too, so a reload does not offer 되돌리기 for a write already undone. */
  private async persistMemoryWriteLine(id: string, label: string): Promise<void> {
    const stored = this.getHistory().find(message => message.id === id && message.tool);
    if (!stored?.tool || stored.tool.label === label) return;
    await this.appendHistory([{ ...stored, tool: { ...stored.tool, label, state: "done" } }]).catch(() => undefined);
  }
  private async runMemoryWriteUndo(msg: { id?: unknown }): Promise<void> {
    const id = msg.id;
    if (!isMemoryWriteId(id)) return;
    const reply = (state: "undone" | "restored" | "refused", notice: string | null) => this.post({ type: "memoryWriteResult", id, state, notice });
    const binding = this._instructorMode?.isInstructor === false ? this.activityMemoryBinding : undefined;
    const held = binding ? this.memoryWriteLedgers.get(binding.scope) : undefined;
    // A task or activity switch since the write: the write belongs to another scope, nothing is touched.
    if (!binding || !held || held.root !== binding.root) { await reply("refused", MEMORY_WRITE_COPY.unknown); return; }
    const result = await held.ledger.undo(id).catch(() => ({ ok: false as const, reason: "failed" as const }));
    if (!result.ok) { await reply("refused", result.reason === "changed" ? MEMORY_WRITE_COPY.changed : result.reason === "unknown" ? MEMORY_WRITE_COPY.unknown : MEMORY_WRITE_COPY.failed); return; }
    const undoneLabel = memoryWriteLabel(result.kind, result.item);
    this.postToolLog(held.streams.get(id) ?? '', { id, icon: "🔖", label: undoneLabel, state: "done" });
    await this.persistMemoryWriteLine(id, undoneLabel);
    await reply(result.kind, null);
    await this.postActivityMemory();
  }
  private async postMemoryUseMarks(): Promise<void> {
    // Instructor mode (or a host not yet told the seat) has no memory view and no marks.
    const binding = this._instructorMode?.isInstructor === false ? this.activityMemoryBinding : undefined;
    await this.post({ type: "memoryUseMarks", marks: binding ? memoryUseMarks(this.memoryLedger(), binding.scope) : {} });
  }
  /** The items of one answer, read fresh, or the learner's exclude / bring-back press on one of them (this task only). */
  private async runMemoryUse(msg: Extract<WebviewMessage, { type: "memoryUseRequest" }>): Promise<void> {
    const requestId = typeof msg.requestId === "string" && /^[A-Za-z0-9_-]{1,100}$/.test(msg.requestId) ? msg.requestId : null;
    if (!requestId) return;
    const messageId = typeof msg.messageId === "string" && msg.messageId.length <= 256 ? msg.messageId : "";
    const binding = this.activityMemoryBinding;
    // Every press is answered, so the chip never waits on a refusal.
    const reply = (items: import("./memoryUseView").MemoryUseEntry[] | null) => this.post({ type: "memoryUseItems", requestId, messageId: typeof msg.messageId === "string" ? msg.messageId.slice(0, 256) : "", items });
    if (!messageId || !binding || this._instructorMode.isInstructor !== false) { await reply(null); return; }
    if (msg.exclude !== undefined) {
      const next = typeof msg.id === "string" && typeof msg.exclude === "boolean" ? setMemoryExcluded(this.memoryLedger(), binding.scope, messageId, msg.id, msg.exclude) : null;
      if (!next) { await reply(null); return; }
      try { await this.saveMemoryLedger(next); } catch { await reply(null); return; }
    }
    const current = await new ActivityMemory(binding.root).contextItems().catch(() => null);
    const after = this.activityMemoryBinding;
    if (!current || !after || after.scope !== binding.scope || after.root !== binding.root) { await reply(null); return; }
    await reply(memoryUseItems(this.memoryLedger(), binding.scope, messageId, current));
  }
  // REQ-STUDIO-PAGE-CARD (CGP-ART-R-010) — the page cards this session issued, per task. The transcript stores nothing new
  // for them; the last few of a task are kept beside it and come back after a restart (REQ-STUDIO-PAGE-REOPEN).
  private pageCardRegistry: PageCardRegistry | undefined;
  private pageCardActivityScope: string | undefined;
  private pageCardScope(): string { return activityConnections(this.context)?.scope ?? ''; }
  private get pageCards(): PageCardRegistry {
    const scope = this.pageCardScope();
    if (scope !== this.pageCardActivityScope) {
      this.pageCardActivityScope = scope;
      this.pageCardRegistry = new PageCardRegistry();
      this.pageCardsRestored = undefined;
      this.watchPageCardRoot(undefined);
    }
    return (this.pageCardRegistry ??= new PageCardRegistry());
  }

  /** Look-ups of saved cards, by person, activity, task and folder: one each, so a card is not brought back twice. */
  private pageCardsRestored: Map<string, Promise<boolean>> | undefined;
  /** REQ-STUDIO-PAGE-REOPEN — whose cards: a digest of the signed-in person with the activity and task. Undefined keeps nothing. */
  private async pageCardPlace(): Promise<PageCardPlace | undefined> {
    const scope = this.pageCardScope(), taskKey = this.turnRestoreTaskKey();
    if (!scope || ChatPanelProvider.learnerClosed(this)) return undefined;
    const owner = crBytesOwner(await this.context.secrets.get(TOKEN_KEY));
    return owner && scope === this.pageCardScope() && taskKey === this.turnRestoreTaskKey() ? { owner, scope, taskKey } : undefined;
  }
  /** After a restart the task's own page cards are offered again. It opens nothing. True when it brought some back. */
  private async restorePageCards(): Promise<boolean> {
    try {
      const place = await this.pageCardPlace(), cwd = this.resolveCoachCwd();
      if (!place || !cwd) return false;
      const root = recordedRoot(cwd), key = JSON.stringify([place, root]), cards = this.pageCards;
      const known = this.pageCardsRestored?.has(key);
      if (!known) (this.pageCardsRestored ??= new Map()).set(key, (async () => {
        const views = savedPageCards(this.context.workspaceState.get(SAVED_PAGE_CARDS_KEY), place, root).filter((v) => !cards.entry(place.taskKey, v.turnId));
        for (const view of views) cards.add(place.taskKey, root, view);
        return views.length > 0;
      })());
      return await this.pageCardsRestored!.get(key)! && !known;
    } catch { return false; /* the folder is not there: nothing to offer */ }
  }
  private async savePageCard(taskKey: string, root: string, view: Parameters<PageCardRegistry["add"]>[2]): Promise<void> {
    try {
      const place = await this.pageCardPlace();
      // Cleared meanwhile: the card is gone from this window, so it is not kept either.
      if (!place || place.taskKey !== taskKey || !this.pageCards.entry(taskKey, view.turnId)) return;
      await this.context.workspaceState.update(SAVED_PAGE_CARDS_KEY, withSavedPageCard(this.context.workspaceState.get(SAVED_PAGE_CARDS_KEY), place, root, view));
    } catch { /* the card stays for this window only */ }
  }
  /** A cleared conversation or a deleted task takes its cards along; the page files stay. */
  private async forgetPageCards(taskKey: string): Promise<void> {
    this.pageCards.forgetTask(taskKey);
    this.postPageCards(false);
    try { await this.context.workspaceState.update(SAVED_PAGE_CARDS_KEY, withoutSavedPageCards(this.context.workspaceState.get(SAVED_PAGE_CARDS_KEY), this.pageCardScope(), taskKey)); }
    catch { /* nothing kept to remove */ }
  }

  private turnRestoreTaskKey(): string {
    return this.currentTaskStore()?.getView().activeTaskId ?? "default";
  }

  private postTurnReview(): void {
    const review = this.turnReview;
    // A bar belongs to the task it was taken in; another open task sees none.
    let view = review && review.taskKey === this.turnRestoreTaskKey() ? review.view : null;
    // CGP-AGENT-R-027 — the checkpoint offer and its history go only to a seat that qualifies now: a seat
    // that became a minor, moved to another track, became the instructor or lost its profile never sees
    // them again (a remount re-posts this view through turnReviewRequest).
    if (view?.checkpoint && !this.checkpointSeat()) {
      const { checkpoint: _withheld, ...rest } = view;
      view = rest;
    }
    void this.post({ type: "turnReviewState", view });
    // CGP-ART-D-002 — the preview's bar mirrors the same review; the instructor surface has none (as in chat).
    this.preview?.setReviewBar?.(ChatPanelProvider.learnerClosed(this) ? null : previewReviewBar(view), review?.restored);
  }

  /** CGP-ART-D-002 — a press on the preview's review bar runs the chat review's own keep, revert or show. */
  async handlePreviewReviewAction(a: PreviewReviewAction): Promise<void> {
    const review = this.turnReview;
    // A dropped press re-sends the current review, so the preview never keeps a bar it disabled.
    if (!review || review.view.turnId !== a.turnId || review.taskKey !== this.turnRestoreTaskKey() || ChatPanelProvider.learnerClosed(this)) { this.postTurnReview(); return; }
    if (a.action === "show") {
      await vscode.commands.executeCommand("hypeproof-chat.focus");
      const v = review.view;
      const path = v.state === "open" ? [...v.added, ...v.changed, ...v.deleted][0] ?? null : null;
      void this.post({ type: "turnReviewShow", turnId: v.turnId, path });
      return;
    }
    await this.handleTurnReviewMessage({ type: a.action === "revert" ? "turnRevert" : "turnKeep", turnId: a.turnId });
  }

  private async enrichPageCard(taskKey:string, root:string, turnId:string):Promise<void> {
    const entry=this.pageCards.entry(taskKey,turnId),scope=this.annotationScope();
    const current=()=>!!entry&&this.pageCards.entry(taskKey,turnId)===entry&&this.turnRestoreTaskKey()===taskKey&&this.annotationScope()===scope;
    if(!entry||!current())return;
    const recorder=await this.verifyRecorder().catch(()=>null);if(!current())return;
    for(const page of entry.view.pages.slice(0,3)) {
      if(!current())return;
      await capturePageResult(root,page.path,{
        current,events:()=>recorder?.events()??[],
        publish:presentation=>{if(current()){this.pageCards.setPresentation(taskKey,turnId,page.path,presentation);this.postPageCards(false)}},
        capture:async(entryPath,signal)=>{
          const activeRoot=this.liveServer.currentRoot();
          if(activeRoot && activeRoot!==root)return null;
          const base=await this.liveServer.ensure(root);
          if(signal.aborted||!current()||this.liveServer.currentRoot()!==root)return null;
          const capture=await vscode.commands.executeCommand<{title:string;dataUrl:string}|null>('_hps.pageThumbnail.capture',new URL(entryPath,base).href);
          if(signal.aborted||!current())return null;
          return capture??null;
        },
      }).catch(()=>{});
    }
  }
  private pageCardWatch: vscode.FileSystemWatcher | undefined;
  private pageCardWatchRoot: string | undefined;
  private pageCardRefreshTimer: ReturnType<typeof setTimeout> | undefined;
  private watchPageCardRoot(root:string|undefined):void {
    if(root===this.pageCardWatchRoot)return;
    this.pageCardWatch?.dispose();this.pageCardWatch=undefined;this.pageCardWatchRoot=root;
    clearTimeout(this.pageCardRefreshTimer);this.pageCardRefreshEpoch++;
    if(!root||typeof vscode.workspace.createFileSystemWatcher!=='function'||typeof vscode.RelativePattern!=='function')return;
    const watcher=vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(vscode.Uri.file(root),'**/*'));
    const changed=(uri:vscode.Uri)=>{
      if(this.pageCardWatch!==watcher)return;
      const rel=path.relative(root,uri.fsPath);
      if(rel==='..'||rel.startsWith('..'+path.sep)||path.isAbsolute(rel))return;
      for(const card of this.pageCards.forTask(this.turnRestoreTaskKey()))for(const page of card.pages){
        if(page.presentation?.status==='verified')this.pageCards.setPresentation(this.turnRestoreTaskKey(),card.turnId,page.path,{...page.presentation,status:'unchecked'});
      }
      this.postPageCards(false);clearTimeout(this.pageCardRefreshTimer);
      this.pageCardRefreshTimer=setTimeout(()=>void this.refreshPageCardStates(),200);
    };
    watcher.onDidChange(changed);watcher.onDidCreate(changed);watcher.onDidDelete(changed);this.pageCardWatch=watcher;
  }
  private pageCardRefreshEpoch=0;
  private async refreshPageCardStates():Promise<void> {
    const epoch=++this.pageCardRefreshEpoch,taskKey=this.turnRestoreTaskKey(),scope=this.annotationScope();
    const current=()=>epoch===this.pageCardRefreshEpoch&&taskKey===this.turnRestoreTaskKey()&&scope===this.annotationScope();
    const recorder=await this.verifyRecorder().catch(()=>null);if(!current())return;
    for(const card of this.pageCards.forTask(taskKey)) {
      const entry=this.pageCards.entry(taskKey,card.turnId);if(!entry)continue;
      for(const page of card.pages) {
        if(!page.presentation)continue;
        const version=await artifactVersionFor(entry.root,'/'+page.path.split('/').map(encodeURIComponent).join('/')).catch(()=>null);
        if(!current())return;
        if(this.pageCards.entry(taskKey,card.turnId)!==entry)continue;
        const latest=entry.view.pages.find(p=>p.path===page.path)?.presentation;
        if(!latest)continue;
        const status=pageResultState(latest.versionId,version?.id??null,recorder?.events()??[]);
        this.pageCards.setPresentation(taskKey,card.turnId,page.path,{...latest,status});
      }
    }
    if(current())this.postPageCards(false);
  }
  /** REQ-STUDIO-PREVIEW-STORAGE: a page of this activity; the same file in another activity is another page. */
  private previewPageName(abs: string): string { return `${this.pageCardScope()}|${abs}`; }
  private postPageCards(refresh=true): void {
    void this.restorePageCards().then(found => { if (found) this.postPageCards(false); });
    const newest=this.pageCards.forTask(this.turnRestoreTaskKey()).at(-1);
    this.watchPageCardRoot(newest?this.pageCards.entry(this.turnRestoreTaskKey(),newest.turnId)?.root:undefined);
    void this.post({ type: "pageCardsState", cards: this.pageCards.forTask(this.turnRestoreTaskKey()) });
    if(refresh&&this.pageCards.forTask(this.turnRestoreTaskKey()).some(c=>c.pages.some(p=>p.presentation)))void this.refreshPageCardStates();
  }

  /** REQ-STUDIO-PAGE-CARD — 열기 opens the page in the Studio preview; 폴더에서 보기 shows it in the OS file manager. */
  private async handlePageCardMessage(msg: PageCardMessage): Promise<void> {
    const out = await handlePageCardAction(this.pageCards, this.turnRestoreTaskKey(), msg, {
      // The bytes come from the checked inode (pageCardHost readPageInFolder), never a second read by name.
      open: async (abs, html, reload) => {
        const task = this.turnRestoreTaskKey();
        const root = this.resolveCoachCwd();
        // The page follows its file only while its own activity, task and folder are the open ones (REQ-STUDIO-PAGE-WAY-BACK).
        const scope = this.annotationScope();
        const here = () => scope === this.annotationScope() && task === this.turnRestoreTaskKey() && root === this.resolveCoachCwd();
        await this.preview.show(html, vscode.Uri.file(path.dirname(abs)), async () => {
          if (task !== this.turnRestoreTaskKey() || root !== this.resolveCoachCwd()) return;
          await vscode.commands.executeCommand("hypeproof-chat.panel.focus");
          if (task !== this.turnRestoreTaskKey() || root !== this.resolveCoachCwd()) return;
          await this.askAboutFile(abs);
        }, false, undefined, this.previewPageName(abs));
        this.preview.watchForReload(vscode.Uri.file(abs), async () => {
          if (!here()) return null;
          const next = await reload();
          return here() ? next : null;
        }, here);
      },
      reveal: async (abs) => { await vscode.commands.executeCommand("revealFileInOS", vscode.Uri.file(abs)); },
      currentRoot: () => this.resolveCoachCwd(),
    });
    // A refusal is a notice on the card; clearing an earlier notice needs a redraw too.
    if (out.ok === false && out.notice === undefined) return;
    this.postPageCards();
  }

  /** REQ-STUDIO-PAGE-FILE — created on first use, like removedFile: the test harness skips field initializers. */
  private pageFileSaver?: PageFileSaver;
  private get pageFiles(): PageFileSaver {
    return this.pageFileSaver ??= new PageFileSaver({
      page: (turnId, rel) => cardPage(this.pageCards, this.turnRestoreTaskKey(), turnId, rel, this.resolveCoachCwd()),
      busy: () => this.hasActiveStream(),
      scope: () => this.turnRequestScope(),
      inClass: () => this.getSeatAudience() === "classroom",
      held: async () => {
        const token = activityConnections(this.context)?.current?.token ?? await this.context.secrets.get(TOKEN_KEY), account = this.reflectionAccounts?.view().account;
        const person = [token && decodeTokenPayloadUnverified(token)?.u, account?.display_name, account?.email, this.storedLearnerNickname()];
        return { secrets: await this.heldCredentials(), person: person.filter((v): v is string => typeof v === "string") };
      },
      post: (view, saving) => void this.post({ type: "pageFileState", view, saving }),
    });
  }

  /** Before a coach turn: record the work folder. Never throws; a failure is one visible line and the turn runs without a revert. */
  private async beginTurnRestore(streamId: string): Promise<TurnRestoreHandle | null> {
    const pageCardScope = this.pageCardScope();
    if (this.turnReview) { this.turnReview = null; this.postTurnReview(); }
    if (ChatPanelProvider.learnerClosed(this)) {
      // The instructor surface draws no bar and records no turn; what its coach changes must not
      // read as confirmed if the seat leaves instructor mode in this session (REQ-STUDIO-ARTIFACT-PROVENANCE).
      const cwd = this.resolveCoachCwd();
      if (cwd) await fs.promises.realpath(cwd).then((root) => this.provenanceRecorder()?.unobserved(root)).catch(() => undefined);
      return null;
    }
    let root: string;
    try {
      const cwd = this.resolveCoachCwd();
      if (!cwd) return null;
      root = await fs.promises.realpath(cwd);
      if (!(await fs.promises.stat(root)).isDirectory()) return null;
    } catch { return null; }
    const base = this.context?.globalStorageUri?.fsPath;
    if (!base) return null;
    let taskKey: string;
    let store: string;
    try {
      taskKey = this.turnRestoreTaskKey();
      store = turnRestoreStoreDir(base, root, taskKey);
    } catch { return null; }
    try {
      // #3427 — a folder past the whole-folder bounds is not copied: the turn records each file its
      // file tools write, on first write (TurnWriteTracker). Undo stays on, whatever the folder's size.
      if (!(await folderFitsRestoreLimits(root))) return await this.beginTrackedTurnRestore(streamId, store, root, taskKey, pageCardScope);
      const { point } = await takeRestorePoint({ store, root, id: streamId, turnId: streamId, kind: "turn" });
      if (!point.complete) {
        // The folder grew past the bounds during the walk: same fallback.
        await dropRestorePoint(store, point.id);
        return await this.beginTrackedTurnRestore(streamId, store, root, taskKey, pageCardScope);
      }
      await this.provenanceRecorder()?.turnStart(root, point);
      return { store, root, point, taskKey, pageCardScope };
    } catch {
      await this.provenanceRecorder()?.unobserved(root);
      this.postToolLog(streamId, { id: `turn-restore-${streamId}`, icon: "⚠️", label: "이번 요청 전 상태를 보관하지 못해서 이번에는 되돌리기를 쓸 수 없어요.", state: "error" });
      return null;
    }
  }

  /**
   * #3427 — the tracked restore point of a turn on a large folder. The folder is not walked, so the
   * provenance window is unmeasured (as before); the revert itself covers every file the turn's
   * file tools write.
   */
  private async beginTrackedTurnRestore(streamId: string, store: string, root: string, taskKey: string, pageCardScope: string | undefined): Promise<TurnRestoreHandle> {
    const tracker = await TurnWriteTracker.start({ store, root, id: streamId, turnId: streamId });
    this.turnWriteTrackers.set(streamId, tracker);
    await this.provenanceRecorder()?.unobserved(root);
    return { store, root, point: tracker.point(), taskKey, pageCardScope, tracker };
  }

  /**
   * #3427 — an approved write of a turn with a tracked point: record each target's pre-write state
   * before the tool runs. A file past the per-file or per-turn byte bound is named right away.
   * It runs inside every tool's approval callback, so it never throws: a non-write tool returns
   * before touching any restore state, and a failed capture never blocks the write (the path then
   * reads as not covered at the turn's end).
   */
  private async captureTurnWrite(streamId: string, action: { toolName: string; input: unknown }, approved: boolean): Promise<void> {
    if (!approved || !isWriteToolName(action.toolName)) return;
    try {
      const tracker = this.turnWriteTrackers?.get(streamId);
      if (!tracker) return;
      const captured: TrackedCapture[] = await tracker.capture(writeScopeKeys(action.toolName, action.input, tracker.root));
      const tooBig = captured.filter((c) => c.reason === "too_large" || c.reason === "total_cap");
      if (tooBig.length) this.postToolLog(streamId, { id: `turn-restore-big-${streamId}-${tooBig[0].path}`, icon: "⚠️", label: trackedTooLargeLine(tooBig.map((c) => c.path)), state: "error" });
    } catch { /* not covered at the turn's end */ }
  }

  /** After a coach turn: compare the folder with the turn's restore point and offer the review bar when anything changed. Never throws. */
  private async endTurnRestore(handle: TurnRestoreHandle | null, streamId: string, messageId: string, assistantText = ""): Promise<void> {
    if (!handle) return;
    // #3427 — a tracked point: every write was recorded by now; compare only its own paths.
    const tracker = handle.tracker;
    if (tracker) { this.turnWriteTrackers.delete(streamId); handle = { ...handle, point: tracker.point() }; }
    const shellUntracked = !!tracker?.shellRan();
    if (shellUntracked) this.postToolLog(streamId, { id: `turn-restore-shell-${streamId}`, icon: "⚠️", label: TRACKED_SHELL_NOTICE, state: "error" });
    try {
      const now = tracker ? await scanForPoint(handle.root, handle.point) : await scanFolder(handle.root);
      if (!now.complete) {
        await this.provenanceRecorder()?.unobserved(handle.root);
        this.postToolLog(streamId, { id: `turn-restore-end-${streamId}`, icon: "⚠️", label: "작업 폴더에 파일이 너무 많아져서 이번 요청은 되돌릴 수 없어요.", state: "error" });
        return;
      }
      const changes = diffRestorePoint(handle.point, now);
      // CGP-KNOW-D-016 — the turn's task and assistant row, so the file's info popover can open this turn.
      // A tracked turn saw only its own writes, not the folder: that window stays unmeasured (#3427).
      if (tracker) await this.provenanceRecorder()?.unobserved(handle.root);
      else await this.provenanceRecorder()?.turnEnd(handle.root, handle.point, changes, now, { taskId: handle.taskKey, messageId });
      void this.postArtifactProvenance(false);
      if (changeCount(changes) === 0) { await dropRestorePoint(handle.store, handle.point.id); return; }
      // REQ-STUDIO-PAGE-CARD — the same diff (a stopped turn included) names the pages; the card sits under the
      // turn's last transcript row. `pending-` lines are hidden once done, so they cannot carry it. A card that
      // cannot be built never costs the review bar below.
      try {
        const timeline = this.turnTimelines?.get(streamId);
        const items = timeline ? timelineEnd(timeline, Date.now()).items : [];
        const anchorId = [...items].reverse().find((m) => !m.id.startsWith("pending-"))?.id ?? messageId;
        const card = buildPageCard({ root: handle.root, turnId: handle.point.turnId, anchorId, changes });
        // The gate walks with exactRoot, so the card's root is recorded in canonicalFolder's form (#4066 round 2: the turn
        // root is JS realpath, which keeps a Windows `c:` and the opened case). A root that cannot be resolved makes no card.
        let cardRoot: string | null = null;
        try { cardRoot = recordedRoot(handle.root); } catch { this.logChannel?.appendLine("[page-card] turn root could not be resolved; no card"); }
        if (card && cardRoot) await this.restorePageCards(); // the kept ones first: they are older
        if (card && cardRoot && handle.pageCardScope === this.pageCardScope()) { this.pageCards.add(handle.taskKey, cardRoot, card); void this.savePageCard(handle.taskKey, cardRoot, card); this.postPageCards(); void this.enrichPageCard(handle.taskKey,handle.root,card.turnId); }
      } catch { /* no card */ }
      this.turnReview = {
        ...handle, measuredDigest: now.digest,
        view: { files: await reviewTurnFiles(handle.store, handle.root, handle.point, now), turnId: handle.point.turnId, state: "open", added: changes.added, changed: changes.changed, deleted: changes.deleted, notCovered: changes.notCovered.map((n) => n.path), ...(tracker ? { trackedOnly: true } : {}), ...(shellUntracked ? { notice: TRACKED_SHELL_NOTICE } : {}) },
      };
      // CGP-AGENT-R-027 — adult website tracks may save this state as a checkpoint; the AI's answer
      // for this turn prefills the message the learner reviews. Never a new model request.
      const base = this.context?.globalStorageUri?.fsPath;
      // A checkpoint is a whole-folder save point; a folder too large for one gets none (#3427).
      if (base && !tracker && this.checkpointSeat()) {
        const suggestion = suggestCheckpointMessage(assistantText, changes);
        const history = await listCheckpoints(checkpointStoreDir(base, handle.root, handle.taskKey)).catch(() => []);
        this.turnReview.view = { ...this.turnReview.view, checkpoint: { suggestion: suggestion.message, source: suggestion.source, history } };
      }
      this.postTurnReview();
    } catch {
      // The folder could not be read after the turn: no bar; the point stays until pruned.
      await this.provenanceRecorder()?.unobserved(handle.root);
    }
  }

  /**
   * AE-15 — a revert is rewriting the work folder: a send waits for it, its text going back to the composer.
   * Callers test `turnRestoreBusy` synchronously first, so an ordinary send reaches handleSend with no extra tick.
   */
  private async refuseSendWhileRestoring(text: string, images: string[] | undefined, requestedMode: TurnToolMode | undefined): Promise<void> {
    await this.post({ type: "inputRejected", text, images, toolMode: turnToolMode(requestedMode) });
    await this.post({ type: "streamError", streamId: "activity", error: "파일을 되돌리는 중이에요. 끝난 뒤에 보내 주세요." });
  }

  /**
   * CGP-AGENT-R-027 / REQ-CGP-AGENT-53 — save the work folder as a checkpoint with the message the learner
   * reviewed. Bound to the open review's turn, task, folder and profile; refused while anything runs; the
   * point is dropped when a turn, task or folder change lands during the walk. Local only: the store is
   * outside the work folder, nothing is committed, published or sent.
   */
  private checkpointSaving = false;
  private async handleCheckpointSave(msg: { turnId?: unknown; message?: unknown }): Promise<void> {
    const review = this.turnReview;
    if (!review || typeof msg.turnId !== "string" || review.view.turnId !== msg.turnId || review.taskKey !== this.turnRestoreTaskKey()) return;
    const checkpoint = review.view.checkpoint;
    const base = this.context?.globalStorageUri?.fsPath;
    if (!checkpoint || !base || review.view.state !== "open" || checkpoint.saving || this.checkpointSaving) return;
    const set = (patch: Partial<NonNullable<TurnReviewView["checkpoint"]>>) => {
      if (this.turnReview !== review || !review.view.checkpoint) return;
      review.view = { ...review.view, checkpoint: { ...review.view.checkpoint, ...patch } };
      this.postTurnReview();
    };
    if (!this.checkpointSeat()) {
      review.view = { ...review.view, checkpoint: undefined };
      this.postTurnReview();
      return;
    }
    const busy = () => this.hasActiveStream() || this.pendingSends > 0 || this.turnRestoreBusy || this.taskChanging || this.connectionChanging || !!this.verifySession?.running;
    if (busy()) { set({ notice: "진행 중인 작업이 끝난 뒤에 저장 지점을 남길 수 있어요." }); return; }
    const cleaned = cleanCheckpointMessage(msg.message, Infinity);
    if (!cleaned) { set({ notice: "저장 지점 메시지를 적어 주세요." }); return; }
    if (Array.from(cleaned).length > CHECKPOINT_MESSAGE_MAX) { set({ notice: `저장 지점 메시지는 ${CHECKPOINT_MESSAGE_MAX}자까지 쓸 수 있어요.` }); return; }
    const generation = this.profileGeneration;
    const current = () => {
      if (this.turnReview !== review || generation !== this.profileGeneration || review.taskKey !== this.turnRestoreTaskKey() || busy()) return false;
      if (!this.checkpointSeat()) return false;
      try { return fs.realpathSync(this.resolveCoachCwd() ?? "") === review.root; } catch { return false; }
    };
    if (!current()) return;
    const store = checkpointStoreDir(base, review.root, review.taskKey);
    this.checkpointSaving = true;
    set({ saving: true, notice: undefined });
    try {
      const out = await saveCheckpoint({ store, root: review.root, turnId: review.point.turnId, message: msg.message, stillCurrent: current });
      const history = await listCheckpoints(store).catch(() => checkpoint.history);
      if (out.ok) {
        const message = cleaned;
        // REQ-Q1 — local evidence: ids, digest and counts only; never the message or any path.
        this.spool?.recordWorkflow({ turnId: review.point.turnId, event: "checkpoint_save", payload: { checkpoint: out.id, digest: out.digest, files: out.fileCount, not_covered: out.notCovered, message_length: Array.from(message).length, edited: message !== checkpoint.suggestion, suggestion_source: checkpoint.source } });
        set({ saving: false, savedId: out.id, history, notice: "저장 지점을 남겼어요. 이 컴퓨터에만 보관했고 웹에 올리지 않았어요." });
      } else {
        const notice = out.error === "folder_too_large" ? "작업 폴더에 파일이 너무 많아서 저장 지점을 남기지 못했어요."
          : out.error === "stale" ? "작업이 바뀌어서 저장 지점을 남기지 않았어요."
          : out.error === "empty_message" ? "저장 지점 메시지를 적어 주세요."
          : out.error === "too_long" ? `저장 지점 메시지는 ${CHECKPOINT_MESSAGE_MAX}자까지 쓸 수 있어요.`
          : "저장 지점을 남기지 못했어요.";
        set({ saving: false, history, notice });
      }
    } catch {
      set({ saving: false, notice: "저장 지점을 남기지 못했어요." });
    } finally {
      this.checkpointSaving = false;
    }
  }

  private async handleTurnReviewMessage(msg: { type: "turnRevert" | "turnKeep" | "turnReviewClose"; turnId: string; path?: string }): Promise<void> {
    const review = this.turnReview;
    if (!review || review.view.turnId !== msg.turnId || review.taskKey !== this.turnRestoreTaskKey()) return;
    if (msg.type === "turnReviewClose") {
      if (review.view.state === "restored" || review.view.state === "failed") { this.turnReview = null; this.postTurnReview(); }
      return;
    }
    if (review.view.state !== "open") return;
    const counts = { added: review.view.added.length, changed: review.view.changed.length, deleted: review.view.deleted.length, not_covered: review.view.notCovered.length };
    if (msg.type === "turnKeep" && this.checkpointSaving) {
      // CGP-AGENT-R-027 — a keep while a checkpoint is being saved would silently drop that save.
      review.view = { ...review.view, notice: "저장 지점을 남기는 중이에요. 끝난 뒤에 골라 주세요." };
      this.postTurnReview();
      return;
    }
    if (msg.type === "turnKeep") {
      // Accept the decision before awaiting evidence; a second click cannot undo it.
      this.turnReview = null;
      this.postTurnReview();
      let afterDigest: string | undefined;
      try { afterDigest = (await scanForPoint(review.root, review.point)).digest; } catch { /* recorded without it */ }
      // REQ-Q1 — local evidence: digests and counts only, never paths or contents.
      this.spool?.recordWorkflow({ turnId: review.point.turnId, event: "turn_review_keep", payload: { restore_point: review.point.id, before_digest: review.point.digest, ...(afterDigest ? { after_digest: afterDigest } : {}), ...counts } });
      return;
    }
    if (this.hasActiveStream() || this.pendingSends > 0 || this.turnRestoreBusy || this.checkpointSaving || this.taskChanging || this.verifySession?.running) {
      review.view = { ...review.view, notice: "진행 중인 작업이 끝난 뒤에 되돌릴 수 있어요." };
      this.postTurnReview();
      return;
    }
    const paths = [...review.view.added, ...review.view.changed, ...review.view.deleted];
    if (msg.path !== undefined && (typeof msg.path !== "string" || !paths.includes(msg.path))) return;
    const selected = msg.path === undefined ? paths : [msg.path];
    if (!selected.length) return;
    const generation = this.profileGeneration;
    const current = () => {
      if (this.turnReview !== review || generation !== this.profileGeneration || review.taskKey !== this.turnRestoreTaskKey() || this.connectionChanging || this.hasActiveStream() || this.taskChanging || this.verifySession?.running || ChatPanelProvider.learnerClosed(this)) return false;
      try { if (fs.realpathSync(this.resolveCoachCwd() ?? "") !== review.root) return false; } catch { return false; }
      return !vscode.workspace.textDocuments.some(d => d.uri.scheme === "file" && d.isDirty && selected.some(p => { try { return fs.realpathSync(d.uri.fsPath) === fs.realpathSync(path.join(review.root, p)); } catch { return path.resolve(d.uri.fsPath) === path.join(review.root, p); } }));
    };
    this.turnRestoreBusy = true;
    review.view = { ...review.view, state: "restoring", notice: undefined };
    this.postTurnReview();
    try {
      const now = await scanForPoint(review.root, review.point);
      if (!now.complete || !current() || (review.measuredDigest && review.measuredDigest !== now.digest)) {
        review.view = { ...review.view, state: "open", notice: "파일이나 작업이 바뀌었어요. 변경 내용을 다시 확인한 뒤 되돌려 주세요." };
        if (current() && now.complete) {
          const changes = diffRestorePoint(review.point, now);
          review.measuredDigest = now.digest;
          review.view = { ...review.view, ...changes, notCovered: changes.notCovered.map(n => n.path), files: await reviewTurnFiles(review.store, review.root, review.point, now) };
        }
        return;
      }
      const answer = await vscode.window.showWarningMessage(
        `파일 ${selected.length}개를 이번 요청 전으로 되돌릴까요?`,
        { modal: true, detail: "지금 상태를 먼저 보관해요. 웹 게시와 작업 폴더 밖의 변경은 되돌리지 않아요." }, "되돌리기");
      if (answer !== "되돌리기" || !current()) {
        review.view = { ...review.view, state: "open", notice: "되돌리지 않았어요." };
        return;
      }
      const out = await restoreToPoint({ store: review.store, root: review.root, point: review.point, paths: selected, sweepDirs: msg.path === undefined, expectedDigest: now.digest, stillCurrent: current, beforeRestoreId: `${review.point.id}-before-restore-${Date.now()}` });
      review.restored = [...out.restored, ...out.removed].map((f) => path.join(review.root, f));
      if (out.touched) {
        // A tracked point's scan is not the folder: the ledger then only drops the reverted events (#3427).
        const after = review.point.scope === "tracked" ? null : await scanFolder(review.root).catch(() => null);
        await this.provenanceRecorder()?.reverted(review.root, review.point, after?.complete ? after : null, [...out.restored, ...out.removed]);
      }
      review.view = {
        ...review.view,
        state: out.ok ? "restored" : "failed",
        restoredCount: out.restored.length + out.removed.length,
        failed: out.failed.map((f) => f.path),
        beforeRestoreKept: !!out.beforeRestore,
        nothingChanged: !out.touched,
        tooLarge: out.error === "folder_too_large",
        notCovered: out.notCovered.map((n) => n.path),
      };
      if (out.ok && msg.path !== undefined) {
        const after = await scanForPoint(review.root, review.point);
        const changes = diffRestorePoint(review.point, after);
        if (changeCount(changes)) {
          review.measuredDigest = after.digest;
          review.view = { ...review.view, state: "open", ...changes, notCovered: changes.notCovered.map(n => n.path), files: await reviewTurnFiles(review.store, review.root, review.point, after), notice: "파일 1개를 되돌렸어요. 나머지는 그대로 두었어요." };
        }
      }
      this.spool?.recordWorkflow({
        turnId: review.point.turnId,
        event: "turn_review_revert",
        payload: {
          restore_point: review.point.id, target_digest: review.point.digest,
          ...(out.beforeRestore ? { before_restore_point: out.beforeRestore.id, before_digest: out.beforeRestore.digest } : {}),
          ...(out.afterDigest ? { after_digest: out.afterDigest } : {}),
          ok: out.ok, restored: out.restored.length, removed: out.removed.length, failed: out.failed.length,
          ...counts, ...(out.error ? { error: out.error.split(":")[0] } : {}),
        },
      });
    } catch {
      // Nothing is claimed: an unexpected failure reads as a partial failure with no list.
      // Unknown whether anything was written, so neither "nothing changed" nor "kept" is claimed.
      review.view = { ...review.view, state: "failed", failed: [], beforeRestoreKept: false, nothingChanged: false, tooLarge: false };
      this.spool?.recordWorkflow({ turnId: review.point.turnId, event: "turn_review_revert", payload: { restore_point: review.point.id, target_digest: review.point.digest, ok: false, error: "unexpected", ...counts } });
    } finally {
      this.turnRestoreBusy = false;
      this.postTurnReview();
    }
  }

  /** Browser tools for the instructor local runner, shared by the legacy and the Chalk contract turns (#3464). */
  private instructorBrowserTools(userText: string, workspaceRoot: string | null): BrowserToolsForLocal | undefined {
    const host = this.buildBrowserMcpHost(userText);
    return withBrowserOpenApproval(instructorLocalBrowserTools(() => host), { host, workspaceRoot });
  }

  attachChalkContract(host: ChalkContractHost): void {
    this.chalkContract = host;
  }

  private syncChalkContract(s: { isInstructor: boolean; panelMode: string; issuerToken: string | undefined; proxyUrl: string; cohorts?: string[] }): void {
    const host = this.chalkContract;
    if (!host) return;
    let local: LocalRuntimeConfig | null = null;
    try { local = (localRuntimeConfig(vscode.env.appName, s.proxyUrl) ?? instructorLocalRuntime(s.isInstructor, this.releaseRuntime)); } catch { local = null; }
    const connection = connectionFor(local?.provider, local !== null);
    // chalk#25: the contract list is the allowlist (instructorModelChoices). The legacy panel keeps localModelSelection.
    const models = local ? contractModels(instructorModelChoices(local)) : undefined;
    const want = { isInstructor: s.isInstructor, panelMode: s.panelMode, issuerToken: s.issuerToken, url: s.proxyUrl, connection, models, cohorts: s.cohorts };
    this.contractSync = this.contractSync
      .then(async () => { this.contractView = await syncInstructorSession(host, this.contractView, want); })
      .catch(() => undefined);
  }

  /**
   * The release learner rehearsal runner for a subscription rehearsal turn. Opens only inside a rehearsal seat
   * (learnerRehearsalRuntime) and never for an instructor seat. It reads the seat and the return key, never the issuer.
   */
  private async learnerRehearsalLocal(rehearsal: boolean): Promise<LocalRuntimeConfig | null> {
    // #4659 — the seat decision, not `_instructorMode` alone: the Chalk path resets `_instructorMode` after the contract takes the verdict.
    if (!rehearsal || this.learnerSurfaceClosed()) return null;
    const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    let folder = root;
    try { if (root) folder = canonicalRoot(root); } catch { folder = root; }
    try {
      const inside = await rehearsalInsideFor(this.context.secrets, folder);
      const gate = await learnerRehearsalRuntime({ rehearsal, inside }, {
        locate: (provider) => locateCli(provider),
        loginOk: (executable, provider) => cliLoginOk(executable, provider),
      });
      return gate.ok ? gate.config : null;
    } catch { return null; }
  }

  chalkRunner(): LocalRunner {
    const proxyUrl = () => vscode.workspace.getConfiguration('hypeproofChat').get<string>('proxyUrl', 'https://api.hypeproof-ai.xyz/v1');
    const local = (): LocalRuntimeConfig | null => {
      try { return (localRuntimeConfig(vscode.env.appName, proxyUrl()) ?? instructorLocalRuntime(!!this.contractView.token, this.releaseRuntime)); } catch { return null; }
    };
    return {
      available: () => local() !== null,
      executorModel: (requested) => {
        const l = local();
        return l ? executorModelFor(l, requested) : undefined;
      },
      run: async (input) => {
        // #3608 — a Chalk turn re-checks a gate closed for no CLI or a failed login, so a CLI installed since then is used.
        if (!!this.contractView.token && shouldRecheckRelease(this.releaseGateReason)) await refreshReleaseGate(this as unknown as ReleaseGateHost, this.releaseGateInputs.isInstructor, this.releaseGateInputs.panelMode, true);
        // chalk#25: the turn runs on the requested model only when it is in the allowlist (withTurnModel).
        const l = local();
        return this.runContractTurn(input, l ? withTurnModel(l, input.model) : null);
      },
      previewOpen: (webPath) => this.contractPreviewOpen(webPath),
    };
  }

  private async runContractTurn(input: RunTurnInput, local: LocalRuntimeConfig | null): Promise<void> {
    if (!local) throw new Error(NO_LOCAL_RUNTIME_MESSAGE);
    const cwd = this.resolveCoachCwd();
    if (!cwd) throw new Error('개발 작업 폴더를 먼저 여세요.');
    const last = input.messages[input.messages.length - 1];
    if (!last || last.role !== 'user') throw new Error('보낼 질문이 없습니다.');
    const emit = (event: TurnEvent) => { void input.emit(event).catch(() => undefined); };
    let seq = 0;
    const extraTools = {
      definitions: input.tools,
      call: async (name: string, toolInput: unknown): Promise<string> => {
        const reply = await input.emit({ kind: 'toolCall', callId: `${input.turnId}:${++seq}`, name, input: toolInput }) as { result?: unknown; isError?: unknown } | undefined;
        const text = typeof reply?.result === 'string' ? reply.result : '';
        if (reply?.isError === true) throw new Error(text || '도구 실행에 실패했습니다.');
        return text;
      },
    };
    await runLocalCoach({
      config: local,
      profile: INSTRUCTOR_TOOL_PROFILE,
      cwd,
      browserTools: this.instructorBrowserTools(last.content, cwd),
      history: input.messages.slice(0, -1).map((m) => ({ role: m.role, content: m.content })),
      userText: last.content,
      systemPrompt: input.systemBrief,
      extraTools,
      signal: input.signal,
      humanWait: input.humanWait,
      coachName: this.coachDisplayName(),
      onDelta: (text) => emit({ kind: 'delta', text }),
      onRefusal: () => emit({ kind: 'refusal' }),
      onActivity: (activity) => emit({ kind: 'activity', activity }),
      requestApproval: async (action) => {
        const req = sdkToolToActionRequest(action);
        const required = vscode.workspace.getConfiguration('hypeproofChat').get<string[]>('requireApprovalFor', ['executeShell', 'openBrowser', 'delegateAgent', 'browserType']);
        if (needsChalkPrompt(req.kind, required)) {
          const approved = await input.askApproval({
            kind: req.kind,
            toolName: action.toolName,
            input: action.input,
            title: req.description,
            verb: '쓰기',
            files: writeTargetsFromPayload(req.payload).map(t => t.path),
          });
          return { approved, actor: 'user' as const };
        }
        let prompted = false;
        const approved = await this.resolveActionApprovalTracked({ requestId: randomId(), ...sdkToolToActionRequest(action) }, () => { prompted = true; });
        return { approved, actor: prompted ? 'user' : 'policy' };
      },
    });
  }

  chalkOps(): ContractOps {
    return {
      openExternal: async (url) => {
        // CGP-SHELL-R-026: the same exit and dialog as a chat link; only an open counts as ok.
        const outcome = await this.openLearnerLink(url);
        return outcome === "opened" ? { ok: true } : { ok: false, reason: outcome };
      },
      openReport: async () => {
        await vscode.commands.executeCommand("hypeproof-chat.reportProblem");
        return { ok: true };
      },
      inboxView: async () => (await this.inboxSource?.inboxView().catch(() => null)) ?? null,
      inboxOpened: async (objectId, generation) => { await this.inboxSource?.inboxOpened(objectId, generation); },
      inboxLink: async (objectId, url, generation, action) => {
        await this.handleInboxLink({ objectId, url, generation, action });
        return { ok: true };
      },
      reviewPrepare: async (week) => {
        if (!this.isCurriculumRuntimeEnabled()) return { ok: false, message: "off" };
        const r = await this.reviewSession.prepare(week);
        return r.ok ? { ok: true } : { ok: false, message: r.message };
      },
    };
  }

  private async contractPreviewOpen(webPath: string): Promise<{ ok: boolean; error?: string }> {
    const cwd = this.resolveCoachCwd();
    if (!cwd) return { ok: false, error: 'no-folder' };
    const root = path.resolve(cwd) + path.sep;
    const target = path.resolve(cwd, webPath);
    if (!target.startsWith(root)) return { ok: false, error: 'outside-folder' };
    await vscode.commands.executeCommand('hypeproof-chat.previewActiveFile', vscode.Uri.file(target));
    return { ok: true };
  }

  private resolveCoachCwd(): string | undefined {
    const opened = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    if (opened) return opened;

    const root = this.cachedProfile?.workspace_root;
    const resolved = root ? resolveWorkspaceRoot(root) : null;
    if (resolved) {
      console.warn(
        `[coach] no folder open — falling back to profile workspace_root: ${resolved}`,
      );
      return resolved;
    }
    console.error(
      "[coach] cwd is UNKNOWN (no folder open, no usable profile workspace_root). " +
        "The coach will not receive a working directory and file tools will fail.",
    );
    return undefined;
  }

  async editImage(): Promise<void> {
    if (this.hasActiveStream()) {
      void vscode.window.showWarningMessage("진행 중인 작업을 마친 뒤 이미지를 편집해 주세요.");
      return;
    }
    this.pendingSends++;
    let releaseActivity: (() => void) | undefined;
    try {
      const connections = activityConnections(this.context);
      if (connections) {
        releaseActivity = connections.acquire();
        const token = await connections.token();
        if (!token || !connections.current) throw new Error("활동 연결을 먼저 확인해 주세요.");
        await verifyActivity({ token, proxyUrl: connections.current.service }, connections.current.serverId);
      }
      const profile = await this.refreshProfileAndConfig();
      const token = await this.context.secrets.get(TOKEN_KEY);
      const cwd = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
      if (!profile || !token || !cwd) {
        void vscode.window.showWarningMessage("활동에 연결하고 작업 폴더를 연 뒤 이미지를 편집해 주세요.");
        return;
      }
      // REQ-STUDIO-FOLDER-CONSENT — image editing calls the model and saves its result into the folder.
      const folderRefusal = (await this.folderAiRefusal()) ?? this.folderWriteRefusalFor(cwd);
      if (folderRefusal) { void vscode.window.showWarningMessage(folderRefusal); return; }
      await runImageEdit(this.context, { profile, token, cwd, proxyUrl: this.proxyUrl(),
        onSelected: async (relativePath) => {
          await this.postAppReply(`선택한 이미지: ${relativePath}. 다음 요청에 ‘선택한 이미지’라고 적으면 이 파일을 참고합니다. 원본은 그대로 보존됩니다.`);
        },
      });
    } catch {
      void vscode.window.showWarningMessage("활동 연결을 확인하지 못해 이미지 편집을 시작하지 않았어요. 원본은 보존됩니다.");
    } finally {
      try { releaseActivity?.(); } finally { this.pendingSends--; this.releaseDeferredLessonLine(); }
    }
  }

  /** Persist coach info chosen via the in-panel naming card. */
  private async saveCoachFromWebview(name: string, personality: string): Promise<void> {
    const profile = await this.ensureProfile();
    const fallback = profile?.ux.coach.fallback_name ?? "코치";
    const sanitized = sanitizeCoachInput(name, personality, fallback);
    const next: CoachInfo = { ...sanitized, configured: true };
    await this.context.globalState.update(this.coachKey(), next);
    await this.context.globalState.update(this.coachRitualDoneKey(), true);
    await this.postConfig();
  }

  private async handleMessage(msg: WebviewMessage, source?: vscode.Webview): Promise<void> {
    // Account memory has no activity/task store dependency. Replies go only to the requesting
    // surface, outside the conversation trace and persistence path.
    if (msg.type === 'memoryRecall') {
      const client = this.accountMemory ??= new MemoryClient(() => this.reflectionAccounts);
      const reply = await client.handle(msg);
      const answer: HostMessage = { type: 'memoryRecallState', requestId: msg.requestId, action: msg.action, reply };
      if (source) await source.postMessage(answer);
      else await this.post(answer);
      return;
    }
    if ((msg.type === 'sendMessage' || msg.type === 'retryMessage') && this.attemptWrite) await this.attemptWrite;
    // REQ-STUDIO-QUIT-GUARD: handled before the activity/task checks, which would answer a
    // task-less report with a task error. It only records the flag for this surface.
    if (msg.type === 'queueState') {
      if (source) { if (msg.queued === true) this.queuedSources.add(source); else this.queuedSources.delete(source); }
      return;
    }
    // REQ-STUDIO-DOCTOR: the view reports by itself that the line is on the screen, also before it knows its task.
    if (msg.type === 'doctorNoticeSeen') { this.doctorLineDrawn = { id: msg.id, by: source }; this.countDoctorLine(); return; }
    // CGP-AGENT-D-026 — the 느려요 기록 pill. A recording belongs to the machine, not to an activity or task,
    // so it is answered before those gates (a press from a panel on another task still stops it).
    if (msg.type === 'perfTraceStateRequest') { this.postPerfTraceState(this.perfTracePanel?.state() ?? { recording: false, id: null }); return; }
    if (msg.type === 'perfTraceStop') {
      // The state is re-sent after the press settles, so a pill drawn for a stale id is corrected rather than left waiting.
      const panel = this.perfTracePanel;
      void Promise.resolve().then(() => panel?.stop(msg.id)).catch(() => undefined).finally(() => this.postPerfTraceState(this.perfTracePanel?.state() ?? { recording: false, id: null }));
      return;
    }
    const connections=activityConnections(this.context);
    if (connections && msg.activityId && msg.activityId!==connections.scope) {
      if(msg.type==='selectFunding'){
        this.logChannel?.appendLine('[access] funding_selection stale_activity');
        if(this.accessState)this.accessState={...this.accessState,notice:'이전 활동 화면에서 선택했어요. 현재 활동의 이용권을 다시 선택해 주세요.'};
        await this.postConfig();
      }
      if (msg.type === 'taskMove' || msg.type === 'taskDelete') await this.refuseTaskMove(msg);
      return;
    }
    // CGP-CHAT-R-026 — read-only local search: answered to the asking view only, before the task gate
    // (a stale task id is not an error here) and without post(), which would invalidate open prompts.
    if (msg.type === 'taskSearch') {
      const store = this.currentTaskStore?.();
      if (!store || !source || typeof msg.requestId !== 'string' || msg.requestId.length > 100 || typeof msg.query !== 'string') return;
      await source.postMessage({ type: 'taskSearchResult', requestId: msg.requestId, scope: store.scope, results: store.search(msg.query),
        activityId: connections?.scope, taskId: store.getView().activeTaskId ?? undefined } satisfies HostMessage);
      return;
    }
    const taskStore = this.currentTaskStore?.();
    if (taskStore && msg.type !== 'ready') {
      const task = taskStore.getView();
      if (task.error || !msg.taskId || msg.taskId !== task.activeTaskId) {
        await this.post({ type: 'taskWorkspaceError', error: task.error?.message ?? '작업이 바뀌었습니다. 현재 작업에서 다시 시도해 주세요.' });
        if (msg.type === 'taskMove' || msg.type === 'taskDelete') await this.refuseTaskMove(msg);
        return;
      }
    }
    // REQ-0713..0719 — Studio's server card in this conversation; the task gate above already tied it to the open task.
    if ((msg.type as string) === 'serverCardRequest' || (msg.type as string) === 'serverCardAct') { await this.handleServerCard(msg as unknown as { type: string; taskId?: string; binding?: unknown; key?: unknown; action?: unknown; answer?: unknown }); return; }
    if ((msg.type === 'sendMessage' || msg.type === 'retryMessage') && this.readingTask && this.readingTask.store === taskStore
      && this.readingTask?.ownerTaskId === taskStore?.getView().activeTaskId && this.hasActiveStream()) {
      await this.post({ type: 'taskWorkspaceError', error: '다른 작업의 응답이 끝난 뒤 보내 주세요. 입력은 그대로 유지됩니다.' });
      return;
    }
    // CGP-CHAT-R-029 — every send in this task, before any refusal or hold, makes earlier removals final.
    if (msg.type === 'sendMessage' || msg.type === 'retryMessage') this.finalizeRemovals();
    if (msg.type === 'openPersonalReflection') { await vscode.commands.executeCommand('hypeproof-chat.personalReflection'); return; }
    if (msg.type === 'beginPersonalMaking') {
      try { await this.beginPersonalMaking(); }
      catch (error) { await this.post({ type: 'taskWorkspaceError', error: error instanceof Error ? error.message : '제작 초안을 열지 못했어요.' }); }
      return;
    }
    if (['taskCreate', 'taskCreateTemporary', 'taskRecoverDraft', 'taskSelect', 'taskRename', 'taskRenameUndo', 'taskAppearance', 'taskArchive', 'taskRestore', 'taskMove', 'taskDelete', 'taskSourceSelection', 'taskOpenSource', 'taskReturnFromSource'].includes(msg.type)) {
      await this.handleTaskMessage(msg, source); return;
    }
    if (msg.type==='saveActivityDraft') {
      if (!connections?.scope || msg.activityId!==connections.scope || !validActivityDraft(msg.draft)) return;
      if (source) { if (draftHasContent(msg.draft)) (this.draftSources ??= new Set()).add(source); else this.draftSources?.delete(source); }
      const flush = this.draftFlush;
      if (msg.nonce && flush?.nonce === msg.nonce && flush.source === source && msg.imagePreparationFailed) {
        flush.reject(new Error('이미지를 준비하지 못해 작업을 바꾸지 않았어요. 현재 입력은 그대로입니다. 이미지를 다시 붙이거나 작업 이동을 다시 선택해 주세요.'));
        return;
      }
      if (msg.nonce && flush?.nonce === msg.nonce && flush.source === source && flush.capture) {
        flush.capture(msg.draft);
        flush.resolve();
        return;
      }
      if (source && !msg.nonce) this.draftSource=source;
      const key='hps.activity.draft.'+msg.activityId;
      const save=this.draftWrites.then(async () => {
        if (taskStore && msg.taskId) await taskStore.saveDraft(msg.taskId, msg.draft);
        else await this.context.workspaceState.update(key,msg.draft);
      });
      this.draftWrites=save.catch(()=>{});
      try {
        await save;
        if (taskStore) await this.post({ type: 'taskWorkspaceError', error: this.interruptedHistoryError(), historySaveFailed: !!this.interruptedHistoryError() });
        if (msg.nonce && this.draftFlush?.nonce===msg.nonce && this.draftFlush.source===source) this.draftFlush.resolve();
      } catch (failure) {
        const conflict = failure instanceof TaskWorkspaceStoreError && failure.code === 'stale';
        const error=new Error(taskStore
          ? conflict
            ? '다른 창의 변경과 충돌해 입력을 저장하지 못했습니다. 이 입력은 현재 화면에만 있습니다. 현재 대화와 입력을 새 작업에 보관해 이어갈 수 있습니다.'
            : '입력을 저장하지 못했습니다. 이 입력은 현재 화면에만 있습니다. 저장 공간을 확인한 뒤 작업을 다시 선택해 주세요.'
          : '입력을 저장하지 못했습니다. 기존 활동을 유지합니다.');
        if (msg.nonce && this.draftFlush?.nonce===msg.nonce) this.draftFlush.reject(error);
        if (taskStore) await this.post({ type: 'taskWorkspaceError', error: error.message, draftSaveFailed: true });
        else await this.post({type:'activityDraftError',error:'입력을 저장하지 못했습니다. 활동을 바꾸기 전에 내용을 복사해 두세요.'});
      }
      return;
    }
    if (connections && (msg.type==='sendMessage'||msg.type==='retryMessage') && msg.activityId!==connections.scope) {
      await this.post({type:'streamError',streamId:'connection',error:'활동이 바뀌었습니다. 현재 활동에서 요청을 다시 확인해 주세요.'});return;
    }
    if (msg.type === 'automationAnswer') {
      if (this.connectionChanging || !connections?.scope || msg.activityId !== connections.scope) { this.automationConversation?.cancel(); return; }
      this.lastActivityAt = Date.now();
      await this.automationConversation?.answer(msg);
      return;
    }
    let requestedMode: TurnToolMode = 'auto';
    if (msg.type === 'sendMessage' || msg.type === 'retryMessage') {
      try {
        // #5030 — a question-conversation retry runs no tools and may repeat a line the service never stored
        // (the banner's 다시 보내기 after a lost send), so it is not matched against the stored history.
        requestedMode = msg.type === 'retryMessage' && !this.reflectionBinding() ? retryTurnToolMode(this.retryMessages(), msg) : turnToolMode(msg.toolMode);
        if (msg.type === 'sendMessage' && msg.editOf !== undefined) this.requireEditTarget(msg.editOf);
        if (this.interruptedHistoryError()) throw new Error('중단한 대화가 아직 저장되지 않았습니다. 작업을 다시 선택해 저장을 재시도한 뒤 보내 주세요.');
      } catch (error) {
        await this.post({ type: 'inputRejected', text: msg.type === 'sendMessage' ? msg.text : msg.prompt, images: msg.images,
          ...(validTurnToolMode(msg.toolMode) ? { toolMode: msg.toolMode } : {}) });
        await this.post({ type: 'streamError', streamId: 'tools', error: error instanceof Error ? error.message : '도구 선택을 확인하지 못했습니다.' });
        return;
      }
    }
    // Any message from the panel is evidence of a human. See `lastActivityAt`.
    this.lastActivityAt = Date.now();
    // D-028 — a send that is turned away here never reaches handleSend, so its staged photos
    // are deleted now; they are not part of the text handed back to the input box.
    if ((this.opsHold || this.connectionChanging) && msg.type === "sendMessage") {
      for (const id of msg.attachments ?? []) { this.imageStaging?.discard(id); this.nativePhotos?.delete(id); }
    }
    if (this.opsHold && (msg.type === "sendMessage" || msg.type === "retryMessage")) {
      // #751 — only a NEW AI run is held; the typed text goes back into the box, nothing is lost.
      await this.post({type:"inputRejected",text:msg.type==="sendMessage"?msg.text:msg.prompt,images:msg.images,toolMode:requestedMode});
      void this.post({ type: "streamError", streamId: "connection", activityUnavailable: { cause: this.opsHold === "paused" ? "paused" : "forbidden", audience: "classroom" }, error: this.opsHold === "paused" ? "강사가 새 AI 실행을 잠시 멈췄습니다. 입력은 그대로 남겨 두었고, 파일 편집·저장·내보내기는 계속 할 수 있습니다." : "이전 AI 실행이 끝났는지 확인하지 못해 새 실행을 잠시 막았습니다. 입력은 그대로 남겨 두었습니다. 강사에게 알려 주세요." });
      return;
    }
    if (this.connectionChanging && (msg.type === "sendMessage" || msg.type === "retryMessage")) {
      await this.post({type:"inputRejected",text:msg.type==="sendMessage"?msg.text:msg.prompt,images:msg.images,toolMode:requestedMode});
      void this.post({ type: "streamError", streamId: "connection", error: "활동 전환이 끝난 뒤 다시 보내세요. 입력은 초안에 남겨 두었습니다." });
      return;
    }
    switch (msg.type) {
      case 'observationCancel':
        this.observationAssessment?.abort();
        return;
      case 'observationAssess':
      case 'observationCorrect': {
        const token=await this.context.secrets.get(TOKEN_KEY);
        const proxy=vscode.workspace.getConfiguration('hypeproofChat').get<string>('proxyUrl','https://api.hypeproof-ai.xyz/v1');
        const recorder=await this.prepareObservation(proxy,token,await this.ensureProfile());
        if(!recorder||recorder.batch.scope!==msg.scope){await this.post({type:'observationState',learningPath:this.nativeLearningPath,batch:null,error:'수업 연결이 바뀌었습니다. 기록을 다시 확인하세요.'});return;}
        if(msg.type==='observationCorrect'){
          if(typeof msg.text==='string'&&msg.text.trim()&&msg.text.length<=2000){recorder.record(crypto.randomUUID(),'correction',msg.text);this.persistObservation(recorder);await this.observationWrites;}
          await this.post({type:'observationState',learningPath:this.nativeLearningPath,guidance:recorder.guidance,batch:recorder.snapshot(),error:null});return;
        }
        const snapshot=recorder.snapshot();
        // Only a round whose sole loss is cut events with recorded ranges can still be assessed with a limited scope;
        // events dropped at the cap (or a failed record/copy) refuse it even when a cut event is also present.
        if((snapshot.incomplete&&!recorder.limitedScopeOnly)||recorder.lostOtherThanCut||recorder.missing.length){await this.post({type:'observationState',learningPath:this.nativeLearningPath,guidance:recorder.guidance,batch:snapshot,error:'빠진 기록이 있어 관찰을 요청할 수 없습니다. 작업 파일은 보존돼 있습니다.'});return;}
        if(this.observationAssessment){await this.post({type:'observationState',learningPath:this.nativeLearningPath,guidance:recorder.guidance,batch:snapshot,error:'이미 관찰 중입니다. 완료하거나 취소한 뒤 다시 요청하세요.'});return;}
        if(JSON.stringify(msg.eventIds)!==JSON.stringify(snapshot.events.map(e=>e.id))){await this.post({type:'observationState',learningPath:this.nativeLearningPath,guidance:recorder.guidance,batch:snapshot,error:'새 작업 기록이 추가됐습니다. 보낼 내용을 다시 확인해 주세요.'});return;}
        if(aiConsentRequired()&&!await ensureAiConsent()){await this.post({type:'observationState',learningPath:this.nativeLearningPath,guidance:recorder.guidance,batch:snapshot,error:AI_CONSENT_REFUSED});return;}
        const controller=new AbortController();this.observationAssessment=controller;
        try{
          const scope = this.writeApprovalScope();
          const frozen = JSON.stringify(snapshot);
          // REQ-KNOW-09: the ticked box in the panel is the learner's choice; the host still lists recipient, items and sizes
          // for exactly this body and sends nothing on Cancel. `snapshot` is a structuredClone and assessmentBatch is pure,
          // so the confirmed items and the body below are the same bytes (CR-10 pins the body expression literally).
          if(!await confirmOutbound({recipient:`관찰 평가 API (원문은 저장하지 않음) · ${new URL(proxy).host}`,items:observationOutboundItems(assessmentBatch(snapshot).events)})||await this.context.secrets.get(TOKEN_KEY)!==token){await this.post({type:'observationState',learningPath:this.nativeLearningPath,guidance:recorder.guidance,batch:snapshot,error:'보내지 않았습니다. 기록은 그대로 있습니다.'});return;}
          if (controller.signal.aborted || scope !== this.writeApprovalScope()
              || proxy !== vscode.workspace.getConfiguration('hypeproofChat').get<string>('proxyUrl','https://api.hypeproof-ai.xyz/v1')
              || frozen !== JSON.stringify(this.nativeObservation?.snapshot()) || frozen !== JSON.stringify(recorder.snapshot())) {
            await this.post({ type: 'observationState', learningPath: this.nativeLearningPath, batch: null,
              error: '보내지 않았습니다. 현재 작업의 기록과 연결을 다시 확인해 주세요.' });
            return;
          }
          assertAiConsent();
          const response=await fetch(proxy.replace(/\/$/,'')+'/observations/assess',{method:'POST',headers:{...observationHeaders(token),'content-type':'application/json'},body:JSON.stringify(assessmentBatch(snapshot)),signal:AbortSignal.any([controller.signal,AbortSignal.timeout(65000)])});
          if(!response.ok){const failure=await response.json() as {error?:{code?:string}};throw Error(/^[a-z_0-9]{1,80}$/.test(failure.error?.code??'')?failure.error!.code:'assessment_failed');}
          const result=await response.json() as {findings:unknown;capability_model?:unknown};
          // Against the model the SERVICE says it wrote them in, not a constant. The
          // whole record — including `capability_model` — is what gets persisted two
          // lines down, so a reload validates against the same model.
          const findings=validateFindings(result.findings,snapshot,asCapabilityModel(result.capability_model));
          if(this.nativeObservation?.batch.scope!==snapshot.scope || await this.context.secrets.get(TOKEN_KEY)!==token)return;
          await this.context.workspaceState.update('hps.observation.result.'+snapshot.scope+'.'+snapshot.program,{...result,at:Date.now(),event_ids:snapshot.events.map(e=>e.id)});
          await this.post({type:'observationState',learningPath:this.nativeLearningPath,guidance:recorder.guidance,batch:snapshot,error:null,findings,capabilityModel:asCapabilityModel(result.capability_model),assessedEventCount:snapshot.events.length});
        }catch(error){const code=error instanceof Error&&/^[a-z_0-9]{1,80}$/.test(error.message)?error.message:'assessment_failed';if(await this.context.secrets.get(TOKEN_KEY)===token)await this.post({type:'observationState',learningPath:this.nativeLearningPath,guidance:recorder.guidance,batch:snapshot,error:controller.signal.aborted?'관찰을 취소했습니다. 작업과 기록은 보존돼 있습니다.':'관찰 결과를 확인하지 못했습니다. 작업과 기록은 보존돼 있습니다. ('+code+')'});}finally{if(this.observationAssessment===controller)this.observationAssessment=null;}
        return;
      }
      case 'observationOpen': {
        const token=await this.context.secrets.get(TOKEN_KEY);
        const proxy=vscode.workspace.getConfiguration('hypeproofChat').get<string>('proxyUrl','https://api.hypeproof-ai.xyz/v1');
        const recorder=await this.prepareObservation(proxy,token,await this.ensureProfile());
        const saved=recorder?this.context.workspaceState.get<{findings:unknown;event_ids:string[];capability_model?:unknown}>('hps.observation.result.'+recorder.batch.scope+'.'+recorder.batch.program):undefined;
        let findings;try{if(saved&&recorder&&saved.event_ids.every(id=>recorder.batch.events.some(e=>e.id===id)))findings=validateFindings(saved.findings,recorder.batch,asCapabilityModel(saved.capability_model));}catch{this.nativeObservationError='이전 관찰 근거를 확인하지 못했습니다.';}
        await this.post({type:'observationState',learningPath:this.nativeLearningPath,guidance:recorder?.guidance,batch:recorder?.snapshot()??null,error:this.nativeObservationError,findings,capabilityModel:asCapabilityModel(saved?.capability_model),assessedEventCount:saved?.event_ids.length});
        return;
      }
      case 'learningEvent': {
        // SX-45 rule 2 — the **only** place where a learning event is made. The coach
        // stream callback (`recordObservation`) does not call this function.
        const recorder = await this.currentLearningRecorder();
        if (!recorder) { await this.postLearningState(); return; }
        const profile = await this.ensureProfile();
        const step = this.learningStep(profile, msg.stepId);
        const made = learningEventRequest(msg.draft, {
          week: Number(profile?.lesson?.content?.learning?.week ?? 1),
          step_id: step?.id ?? '',
          task: this.learningTaskId(profile?.lesson?.sha256, activityConnections(this.context)?.current?.id),
          module_version: String(profile?.lesson?.version ?? ''),
          sender: 'webview-form',
          stepEvidenceType: step?.evidence as never,
        });
        // A refusal is not swallowed silently — if what the student wrote disappears,
        // they will not write it again.
        if (!made.ok) { this.nativeObservationError = '남긴 내용을 저장하지 못했어요 ('+made.code+'). 다시 한 번 눌러 주세요.'; }
        else {
          try {
            recorder.recordLearningEvent(made.event); this.persistObservation(recorder); this.nativeObservationError = null;
            // SX-55 — the student's first learning event starts the task (assigned → working).
            await this.runTaskFlow({ kind: 'work' }, recorder, profile);
          }
          catch (error) { this.nativeObservationError = '남긴 내용을 저장하지 못했어요 ('+(error as Error).message+').'; }
        }
        await this.postLearningState();
        return;
      }
      case 'learningDrawer':
        // A view state. The host only records it and never uses it in a verdict.
        this.learningDrawerOpen = msg.open;
        return;
      case 'submitTask': {
        // SX-14's negative condition — the webview's disabled state is not evidence.
        // Run the same gate again.
        const recorder = await this.currentLearningRecorder();
        const profile = await this.ensureProfile();
        const completion = this.learningCompletion(profile);
        // SX-55 — the submit names the task on screen. The gate is judged on that task's
        // events and the record moves that task, so a different name is not this task's submit.
        const current = this.learningTaskId(profile?.lesson?.sha256, activityConnections(this.context)?.current?.id);
        if (msg.task !== current) { await this.postLearningState(); return; }
        const verdict = acceptSubmit({
          task: msg.task,
          events: recorder?.batch.events ?? [],
          completion,
        });
        if (!verdict.ok) {
          this.nativeObservationError = '아직 완료할 수 없어요: ' + verdict.reasons.join(' · ');
          await this.postLearningState();
          return;
        }
        this.nativeObservationError = null;
        // SX-55 — the gate held, so the task is submitted (working → submitted). Before any work
        // the record refuses by name and runTaskFlow says so beside the button: a button alone
        // does not skip `working`.
        if (recorder) await this.runTaskFlow({ kind: 'submit' }, recorder, profile);
        await this.postLearningState();
        return;
      }
      case "inboxRequest": await this.postInbox(); return;
      case "returnToLearnerSeat": await this.returnToLearnerSource?.(); return;
      case "openInstructorMode": await this.openInstructorSource?.(); return;
      case "turnReviewRequest": this.postTurnReview(); return;
      case "missingTaskFolderRequest": await this.postMissingTaskFolder(); return;
      case "lowDiskRequest": if (msg.mount === true) this.lowDiskPosted = undefined; await this.refreshLowDisk(); return;
      case "serviceStatusRequest": if (msg.mount === true) this.resetServiceStatus(); await this.refreshServiceStatus(); return;
      case "serviceStatusDismiss": await this.dismissServiceStatus(); return;
      case "missingTaskFolderRepick": await this.repickTaskFolder(); return;
      case "previewRecoveryRequest":
        if (this.pageAsk?.scope === this.turnRequestScope()) void this.post({ type: "pageAsk", ask: this.pageAsk.ask });
        this.pageFileSaver?.repost();
        await this.postPreviewRecovery(); return;
      case "previewRecoveryAction": await this.runPreviewRecovery(msg.action); return;
      case "activityTrashRequest": await this.postActivityTrash(); return;
      case "activityTrashAction": await this.runActivityTrashAction(msg); return;
      case "activityMemoryRequest": await this.postActivityMemory(); return;
      case "tendencies": void this.handleTendencies(msg.requestId, msg.action, msg.patch); return;
      case "memoryWriteUndo": await this.runMemoryWriteUndo(msg); return;
      case "taskMemorySet": await this.setTaskMemory(msg); return;
      case "activityMemoryAction": await this.runActivityMemoryAction(msg); return;
      case "memoryNoticeRequest": case "memoryNoticeAck": await this.answerMemoryNotice(msg, source); return;
      case "memoryUseRequest": await this.runMemoryUse(msg); return;
      case "artifactProvenanceRequest": await this.postArtifactProvenance(true); return;
      case "artifactThumbnailRequest": await this.postArtifactThumbnail(msg); return;
      case "myWorksOpen": await this.openMyWorksFile(msg); return;
      case "artifactInfoRequest": await this.postArtifactInfo(msg.requestId, msg.path); return;
      case "pageCardsRequest": this.postPageCards(); return;
      case "deckPdfReveal": await this.deckPdfReveal(); return;
      case "pageCardOpen":
      case "pageCardReveal":
        await this.handlePageCardMessage(msg);
        return;
      case "pageFileSave": if (!ChatPanelProvider.learnerClosed(this)) await this.pageFiles.save(msg.turnId, msg.path); return;
      case "pageFilePress": await this.pageFileSaver?.press(msg.id, msg.action); return;
      case "downloadLineAction": await this.handleDownloadLineAction(msg); return;
      case "turnRevert":
      case "turnKeep":
      case "turnReviewClose":
        await this.handleTurnReviewMessage(msg);
        return;
      case "checkpointSave": await this.handleCheckpointSave(msg); return;
      case "inboxOpen": await this.inboxSource?.inboxOpened(msg.objectId, msg.generation); return;
      case "inboxLink": await this.handleInboxLink(msg); return;
      case "inboxAnswer": await this.inboxSource?.inboxAnswer?.(msg.objectId, msg.revision, msg.generation, msg.answer); return;
      case "helpRequest": await this.helpSource?.refresh(); return;
      case "helpLightRequest": this.helpLight?.draw(); return;
      case "helpLightPress": await this.helpLight?.press(); return;
      case "helpLightClear": await this.helpLight?.clear(); return;
      case "artifactApprove": await this.approveArtifactInteractively(); return;
      case "helpDraft": await this.helpSource?.draft(msg.key, msg.draft); return;
      case "helpPreview": await this.helpSource?.preview(msg.key, msg.draft); return;
      case "helpCancel": await this.helpSource?.cancel(msg.key, msg.requestId); return;
      case "helpSend": await this.helpSource?.send(msg.key, msg.requestId, msg.consent === true); return;
      case "helpRetry": await this.helpSource?.retry(msg.key); return;
      case "helpDiscard": await this.helpSource?.discard(msg.key, msg.requestId); return;
      case "helpConfirm": await this.helpSource?.confirm(msg.key, msg.id, msg.revision); return;
      case "helpWithdraw": await this.helpSource?.withdraw(msg.key, msg.id); return;
      case "helpDecide": await this.helpSource?.decide(msg.key, msg.id, { revision: msg.revision, decision: msg.decision, reason: msg.reason }); return;
      case "helpAudit": await this.helpSource?.readAudit(msg.key, msg.id); return;
      case "browserApprovalAnswer": this.browserApprovalRequest.respond(msg.id,msg.choice); return;
      case "linkConfirmAnswer": this.linkConfirmRequest.respond(msg.id, msg.choice); return;
      case "commandApprovalAnswer": this.commandApprovalRequest.respond(msg.id,msg.choice); return;
      case "annotationLeaveAnswer": this._annotationLeaveRequest?.respond(msg.id,msg.discard); return;
      case "writeApprovalAnswer": this.writeApprovalRequest.respond(msg.id,msg.approved); return;
      case "writeApprovalDiff": await this.openWriteApprovalDiff(msg.id,msg.index); return;
      case "folderConsentAnswer":
        if (!(this.editorChat?.visible || this.view?.visible)) this.folderConsentRequest?.cancel();
        else this.folderConsentRequest?.respond(msg.id,msg.level);
        return;
      case "outboundAnswer": this.outboundApproval?.respond(msg.id,msg.selected); return;
      case "accuracyEducationRequest": if (typeof msg.requestId === "string" && msg.requestId.length <= 100) await this.postAccuracyEducation(msg.requestId); return;
      case "accuracyEducationDismiss": {
        const scope = this.turnRequestScope(), owner = await this.accuracyOwner();
        if (scope !== this.turnRequestScope() || ChatPanelProvider.learnerClosed(this)) return;
        try { await dismissAccuracy(this.accuracyStore(), owner, scope, msg.messageId); } catch { /* best effort; the card stays until a dismissal can be stored */ }
        await this.postAccuracyEducation();
        return;
      }
      case "planFirstRequest": case "planFirstSet": case "planFirstApprove": case "planFirstRedo": case "planFirstDecline": await this.handlePlanFirst(msg); return;
      case "questIntakeRequest": case "questIntakeCreate": case "questIntakeDismiss": case "questIntakeStep": case "questIntakeShow": await this.handleQuestIntake(msg); return;
      case "whatsNewRequest": if (typeof msg.requestId === "string" && msg.requestId.length <= 100) await this.postWhatsNew(msg.requestId); return;
      case "voiceTipRequest": if (typeof msg.requestId === "string" && msg.requestId.length <= 100) await this.postVoiceTip(msg.requestId, msg.taskEmpty === true); return;
      case "voiceTipShown": await this.noteVoiceTip(true); return;
      case "voiceTipDismiss": await this.noteVoiceTip(false); return;
      case "whatsNewShown": {
        if (this._instructorMode.isInstructor) return;
        const notes = learnerNotes(LEARNER_RELEASE_NOTES);
        if (!notes || msg.notesId !== notes.id || this.whatsNewClosed === notes.id) return;
        this.whatsNewOpen = notes.id;
        try { await markWhatsNewShown(this.context.globalState, notes, msg.notesId); } catch { /* the panel stays for this window either way */ }
        return;
      }
      case "whatsNewDismiss": {
        const notes = learnerNotes(LEARNER_RELEASE_NOTES);
        if (!notes || msg.notesId !== notes.id) return;
        this.whatsNewOpen = null; this.whatsNewClosed = notes.id;
        try { await markWhatsNewShown(this.context.globalState, notes, msg.notesId); } catch { /* closed for this window */ }
        await this.postWhatsNew();
        return;
      }
      case "stopRunningProcess": await this.runningProcesses.stop(msg.id); return;
      case "ready":
        this.observeLiveProcess();
        this.writeApprovalRequest.cancel(); this.browserApprovalRequest?.cancel(); this.commandApprovalRequest?.cancel();
        this.outboundApproval?.cancel(); this.folderConsentRequest?.cancel();
        this._annotationLeaveRequest?.cancel();
        await this.postInbox();
        // AE-15 — a remount must still show the open review bar (it never auto-dismisses).
        this.postTurnReview();
        this.postPageCards();
        await this.postConfig();
        this.doctor?.chatOpened?.();
        await this.recoverUnfinishedDownload();
        await this.postHistory();
        await this.postAccuracyEducation();
        await this.postLearningState();
        // #308 — flush the pending inline notice. The webview may have just
        // been created for the first time (attachPageContext ran before
        // panel.focus) or recreated after hide/show (no retainContextWhenHidden
        // for WebviewView → React state reset). Re-posting is idempotent: the
        // reducer replaces pageNotice rather than appending.
        if (this.pendingPageNotice) {
          const action = this.pendingPageNoticeAction;
          void this.post(action ? { type: "pageAttached", label: this.pendingPageNotice, action } : { type: "pageAttached", label: this.pendingPageNotice });
        }
        // CR-09 — a remount must still show the picked element that is queued to go.
        this.postAnnotations();
        if (this.elementQueue.queued) this.postElementPreview();
        // CGP-ART-R-007 — and the page text that is queued to go.
        if (this.pendingPageAttachment) void this.post({ type: "pageAttachment", attachment: this.pendingPageAttachment });
        // CGP-CHAT-R-011 — and the work-folder file that is queued to go.
        if (this.pendingFileAttachment) void this.post({ type: "fileAttachment", attachment: this.pendingFileAttachment.preview });
        for (const id of this.nativePhotos?.keys() ?? []) await this.deliverNativePhoto(id);
        for (const [id, failed] of this.failedAttachmentReads ?? []) {
          if (failed.scope === this.turnRequestScope() && failed.root === (this.resolveCoachCwd() ?? '')) void this.post({ type: 'attachmentFailure', failure: { id, name: attachmentDisplayName(path.basename(failed.file)), reason: failed.reason } });
          else this.failedAttachmentReads.delete(id);
        }
        // #320 — AI disclosure at session start (REQ-C14). First "ready" of
        // a session shows the notice; hide/show remounts within the same
        // session return null here and stay silent. A history clear resets
        // the session (see clearHistory), so the next conversation start is
        // disclosed again.
        {
          const savedStatus = this.lastActivityStatus;
          if (savedStatus?.scope === this.turnRequestScope() && !this.hasActiveStream()) await this.post({...savedStatus.message, streamId:'activity'});
          const disclosure = this.aiDisclosure.noticeForReady();
          if (disclosure) void this.post({ type: "aiDisclosure", text: disclosure });
        }
        return;
      case 'workTakeaway': await this.takeMyWork(); return;
      case 'exportMyWork': await this.exportMyWork(); return;
      case 'activityLocalFile': {
        if (msg.action !== 'open' && msg.action !== 'export') return;
        if (this.localFileBusy) return;
        this.localFileBusy = true;
        const scope = this.turnRequestScope();
        try {
          await activityLocalFile<vscode.Uri>(msg.action, {
            current: () => scope === this.turnRequestScope(),
            choose: async () => (await vscode.window.showOpenDialog({ canSelectFiles: true, canSelectFolders: false, canSelectMany: false, title: '내 컴퓨터의 파일 선택', openLabel: '선택' }))?.[0],
            destination: async source => {
              const file = path.parse(source.fsPath);
              return vscode.window.showSaveDialog({ defaultUri: vscode.Uri.file(path.join(file.dir, file.name + '-copy' + file.ext)), title: '내 파일을 다른 위치에 내보내기', saveLabel: '내보내기' });
            },
            open: async source => { if (source.scheme === 'file') await vscode.commands.executeCommand('vscode.open', source); },
            copy: async (source, destination) => {
              if (source.scheme !== 'file' || destination.scheme !== 'file' || source.toString() === destination.toString()) return;
              // Never overwrite silently, including a destination changed while the picker was open.
              await vscode.workspace.fs.copy(source, destination, { overwrite: false });
              void vscode.window.showInformationMessage('내 파일을 내보냈습니다.');
            },
          });
        } catch { void vscode.window.showWarningMessage('파일을 열거나 내보내지 못했습니다. 접근 권한을 확인하고, 내보내기는 새 파일 이름을 선택해 주세요.'); }
        finally { this.localFileBusy = false; }
        return;
      }
      case 'refreshAccess': {
        const closed = this.closedClassShown()
          ?? (msg.classClosed === 'class_over' || msg.classClosed === 'class_closed' ? { cause: msg.classClosed, audience: 'classroom' as const } : undefined);
        if (closed) { await (this.classCheck ??= this.checkClassAgain(closed).finally(() => { this.classCheck = undefined; })); return; }
        this.lastActivityStatus = undefined;
        // #3302 — a free seat whose next day has begun: the start page claims it, once (REQ-STUDIO-FREE-DAILY-REFILL).
        if (isFreeSeat(this.cachedProfile) || this.lastProfileFailure?.refillsAt !== undefined) {
          const seat = await this.ensureProfile(true);
          const refill = freeSeatRefill(seat ? { seat: isFreeSeat(seat) && !seat.pass ? seat.trial : undefined } : { failure: this.lastProfileFailure });
          if (refill?.state === 'due') { await vscode.commands.executeCommand('hypeproof-chat.start'); return; }
        }
        await this.loadAccess(true);await this.postConfig();return;
      }
      case 'carryoverDecision':
        await this.decideCarryover(msg.decision);
        return;
      case 'selectFunding': {
        this.logChannel?.appendLine(`[access] funding_selection received pending_sends=${this.pendingSends} streams=${this.activeStreams.size} approvals=${this.pendingApprovals?.size??0} world=${!!this.worldOpening} observation=${!!this.observationAssessment}`);
        const activityScope=activityConnections(this.context)?.scope;
        const accessScope=this.accessScope;
        const service=vscode.workspace.getConfiguration('hypeproofChat').get<string>('proxyUrl','https://api.hypeproof-ai.xyz/v1');
        await this.loadAccess();
        if(activityScope!==activityConnections(this.context)?.scope||accessScope!==this.accessScope||service!==vscode.workspace.getConfiguration('hypeproofChat').get<string>('proxyUrl','https://api.hypeproof-ai.xyz/v1')||this.connectionChanging){this.logChannel?.appendLine('[access] funding_selection connection_changed');if(this.accessState)this.accessState={...this.accessState,notice:'연결이 바뀌었어요. 활동 전환이 끝난 뒤 이용권을 다시 선택해 주세요.'};}
        else if(this.accessState?.view?.choices.some(c=>c.id===msg.id&&c.active)){
          this.pendingFundingSelection={id:msg.id,accessScope:this.accessScope,activityScope,service};
          this.accessState={...this.accessState,pendingSelection:msg.id,notice:'현재 작업이 끝나면 선택한 이용권을 적용합니다. 진행 중인 작업의 이용권은 바뀌지 않아요.'};
          this.applyPendingFundingSelection();
          if(this.pendingFundingSelection)this.logChannel?.appendLine('[access] funding_selection queued');
        }else {this.logChannel?.appendLine('[access] funding_selection unavailable');if(this.accessState)this.accessState={...this.accessState,notice:'이 이용권을 선택할 수 없어요. 사용량을 새로고침한 뒤 사용 가능한 이용권을 골라 주세요.'};}
        await this.postConfig();return;
      }
      case 'requestBudget':{
        const token=await this.context.secrets.get(TOKEN_KEY),selected=this.accessState?.selected;
        if(token&&selected){try{const sent=await sendBudgetRequest(vscode.workspace.getConfiguration('hypeproofChat').get<string>('proxyUrl','https://api.hypeproof-ai.xyz/v1'),token,selected,{note:typeof msg.note==='string'?msg.note:undefined,reason:typeof msg.reason==='string'?msg.reason:undefined},async(m)=>await confirmOutbound(m)&&await this.context.secrets.get(TOKEN_KEY)===token&&this.accessState?.selected===selected,fetch,this.accessState?.view?.choices.find(c=>c.id===selected)?.request_policy);await this.loadAccess(true);if(this.accessState)this.accessState.notice=sent?'강사에게 추가 사용 요청을 보냈습니다.':'보내지 않았습니다.';}catch(error){if(this.accessState)this.accessState.notice=error instanceof Error?error.message:'요청을 보내지 못했습니다.';}}
        await this.postConfig();return;
      }
      case "refreshEffort":
        await this.refreshEffortResult();
        return;
      case "selectEffort": {
        const profile = await this.ensureProfile();
        const cfg = vscode.workspace.getConfiguration('hypeproofChat');
        const selection = availableModelSelection(profile,cfg.get<'proxy'|'agent-sdk'>('coachRuntime','proxy'));
        if (profile && selection) {
          const model = selectedModel(profile,selection,this.context.workspaceState.get<SavedModelChoice>('hps.modelChoice'),cfg.get<string>('model','hypeproof-default'));
          const effort = selectedEffort(profile,selection,model);
          if (effort?.allowed.includes(msg.value)) {
            await this.context.workspaceState.update('hps.effortChoice',{scope:modelSelectionScope(profile),model,value:msg.value});
            this.effortNotice = '다음 요청부터 적용돼요';
          }
        }
        await this.postConfig();
        return;
      }
      case "selectModel": {
        const profile = await this.ensureProfile();
        const cfg = vscode.workspace.getConfiguration('hypeproofChat');
        const selection = availableModelSelection(profile, cfg.get<'proxy' | 'agent-sdk'>('coachRuntime', 'proxy'));
        if (profile && selection?.choices.some(c => c.alias === msg.alias)) {
          const previous = selectedModel(profile,selection,this.context.workspaceState.get<SavedModelChoice>('hps.modelChoice'),cfg.get<string>('model','hypeproof-default'));
          await this.context.workspaceState.update('hps.modelChoice', { scope: modelSelectionScope(profile), alias: msg.alias });
          if (previous !== msg.alias) {
            await this.context.workspaceState.update('hps.effortChoice',undefined);
            this.effortNotice = selection.choices.find(c=>c.alias===msg.alias)?.effort
              ? '모델이 바뀌어 수업 기본 처리 수준을 사용해요' : '이 모델은 처리 수준 조절을 지원하지 않아요';
          }
        }
        await this.postConfig();
        return;
      }
      case "sendMessage":
        if (this.reflectionBinding()) { await this.sendPersonalReflection(msg); return; }
        // REQ-STUDIO-PROBLEM-REPORT level 3 — a frustrated message offers the report form; it sends nothing.
        if (typeof msg.text === "string" && this.problemTracker?.frustration(msg.text)) void this.offerProblemReport("frustration");
        // REQ-STUDIO-MISSING-TASK-FOLDER — no turn starts in a folder that is gone; the draft stays. Other seats
        // pass without an await, so their send still reaches its first await exactly as before.
        if (this.missingFolderApplies() && await this.missingTaskFolderPath()) { await this.holdSendForMissingFolder(msg.text, msg.images, requestedMode); return; }
        if (this.turnRestoreBusy) { await this.refuseSendWhileRestoring(msg.text, msg.images, requestedMode); return; }
        await this.handleSend(msg.text, msg.history, msg.images, promptRefs(msg.imports), msg.attachments, requestedMode, msg.userMessageId, undefined, msg.editOf, !(this.mobileTurn && this.mobileTurn.id === msg.userMessageId), !!this.mobileTurn && this.mobileTurn.id === msg.userMessageId); // CGP-CHAT-R-011 — a fresh send may carry the attached file
        return;
      case "prepareAttachments": {
        const result = this.prepareAttachments(msg.files, msg.sketch === true);
        await this.post({type:"attachmentsPrepared",requestId:msg.requestId,failures:result.failures}); return;
      }
      case "nativePhotoVisible":
        await this.nativePhotoVisible(msg.stageId, msg.deliveryId);
        return;
      case "webPhotoResult":
        this.webPhotoRequests?.get(msg.requestId)?.(msg.base64);
        return;
      case "stageImage":
        await this.stageAttachedImage(msg.stageId, msg.name, msg.mime, msg.base64);
        return;
      case "discardStagedImage":
        this.imageStaging?.discard(msg.stageId);
        this.nativePhotos?.delete(msg.stageId);
        return;
      case "selectAnswerAttempt": {
        if(this.reflectionBinding())return;
        if (this.hasActiveStream() || this.pendingSends || this._instructorMode.isInstructor ||
            msg.activityId !== activityConnections(this.context)?.current?.id ||
            msg.taskId !== (this.currentTaskStore?.()?.getView().activeTaskId ?? undefined)) return;
        const scope = this.turnRequestScope();
        const selected = selectAttempt(this.getHistory(), msg.rootId, msg.attemptId, msg.choose === true);
        if (!selected) return;
        const write = (async () => {
          await this.appendHistory([selected]);
          if (msg.choose === true) {
            const key = `answer-attempt-events:${scope}`;
            const events = this.context.globalState.get<unknown[]>(key, []);
            await this.context.globalState.update(key, [...events, { event: 'answer_attempt_chosen',
              rootId: msg.rootId, attemptId: msg.attemptId, actor: 'learner', at: Date.now() }]);
          }
          if (scope === this.turnRequestScope()) await this.post({type:'answerAttemptSelected',root:selected,scope});
        })();
        this.attemptWrite = write;
        try { await write; } finally { if (this.attemptWrite === write) this.attemptWrite = undefined; }
        return;
      }
      case "retryMessage":
        // #5030 — in a question conversation 다시 받기 asks for a different question and the error banner's
        // 다시 보내기 (resend) sends the failed text again; the person's last text is never put back into the input.
        // A send still held as pending (an uncertain earlier POST) goes out again as itself: same id, no duplicate, no refusal.
        {const held=this.reflectionBinding();if(held){
          // 다시 받기 never sends the held human text: the screen draws the request for another question.
          const text=msg.resend?(held.pending?.text??(msg.prompt.trim()?msg.prompt:DIFFERENT_QUESTION_REQUEST)):DIFFERENT_QUESTION_REQUEST;
          await this.sendPersonalReflection({type:'sendMessage',text,history:[],userMessageId:msg.userMessageId});return;
        }}
        // #358 — carry the failed turn's image(s) through the retry so the
        // coach actually re-receives the screenshot (was text-only → "스크린샷을
        // 아직 못 받았어요").
        if (this.missingFolderApplies() && await this.missingTaskFolderPath()) { await this.holdSendForMissingFolder(msg.prompt, msg.images, requestedMode); return; }
        if (this.turnRestoreBusy) { await this.refuseSendWhileRestoring(msg.prompt, msg.images, requestedMode); return; }
        await this.handleSend(msg.prompt, msg.history, msg.images, undefined, undefined, requestedMode, msg.userMessageId, msg.sourceMessageId);
        return;
      case "voiceTranscribe":
        await this.voiceTranscribe(msg, source);
        return;
      case "voiceOpenMicSettings":
        // The pane is chosen from the platform (voiceMicSettings.ts); the webview names nothing.
        await this.postVoice(source, { type: "voiceMicSettingsResult", ok: await openMicrophoneSettings() });
        return;
      case "voiceDisclosureRead":
        await this.postVoice(source, { type: "voiceDisclosureState", acknowledged: readAcknowledged(this.context.globalState.get<unknown>(VOICE_DISCLOSURE_KEY), this.voiceSeatKey()) });
        return;
      case "voiceDisclosureAck":
        if (typeof msg.policyVersion === "string" && (VOICE_POLICY_VERSIONS as readonly string[]).includes(msg.policyVersion)) {
          await this.context.globalState.update(VOICE_DISCLOSURE_KEY, withAcknowledged(this.context.globalState.get<unknown>(VOICE_DISCLOSURE_KEY), this.voiceSeatKey(), msg.policyVersion));
        }
        await this.postVoice(source, { type: "voiceDisclosureState", acknowledged: readAcknowledged(this.context.globalState.get<unknown>(VOICE_DISCLOSURE_KEY), this.voiceSeatKey()) });
        return;
      case "voiceCapabilityProbeResult": {
        // #897 — hand the raw observation to whoever is waiting for it. No verdict
        // is made here.
        const pending = this.voiceProbes.get(msg.probeId);
        if (pending) {
          this.voiceProbes.delete(msg.probeId);
          pending(msg.observations);
        }
        return;
      }
      case "stopDelegations": {
        if(this.reflectionStreams?.has(msg.streamId)){await this.stopPersonalReflection(msg.streamId);return;}
        const control=this.delegationControls.get(msg.streamId);
        if(!this.activeStreams.has(msg.streamId))return;
        if(control?.scope===JSON.stringify([this.turnRequestScope(),this.profileGeneration]))control.stop();
        else if(!control){
          // Older/local runtimes keep their existing whole-turn cancel, without claiming SDK acknowledgement.
          await this.post({type:'delegationStopState',streamId:msg.streamId,state:'unconfirmed'});
          this.activeStreams.get(msg.streamId)?.abort();
          await this.post({type:'streamStopped',streamId:msg.streamId});
        }
        return;
      }
      case "cancelStream":
        if(this.reflectionStreams?.has(msg.streamId)){await this.stopPersonalReflection(msg.streamId);return;}
        this.activeStreams.get(msg.streamId)?.abort();
        this.automationConversation?.cancel();
        // #497 — abort() alone tells the webview NOTHING. handleSend and
        // handleSendError both skip their posts on an aborted signal, each
        // citing "the webview already ended the stream" — a premise no code
        // ever satisfied. The panel therefore stayed in the streaming state
        // forever: Stop and the spinner never cleared, and every later message
        // parked in the #416 queue whose flush only fires on the streaming →
        // idle edge. Say it explicitly here, where we know it was user-initiated.
        void this.post({ type: "streamStopped", streamId: msg.streamId });
        return;
      case "requestAction":
        if(this.reflectionBinding()){void vscode.window.showInformationMessage('만들거나 실행할 작업은 새 작업에서 시작해 주세요. 이곳에서는 내 이야기를 이어가요.');return;}
        await this.handleActionRequest(msg.action);
        return;
      case "setTextSize":
        await this.context.globalState.update(TEXT_SIZE_KEY, normalizeTextSize(msg.size));
        await this.postConfig();
        return;
      case "setVoiceSounds":
        // CGP-VOICE-R-018 — a personal sensory choice, kept per seat like 팁 보기; an empty seat keeps it in memory only.
        if (typeof msg.on !== "boolean") return;
        await this.setVoiceSounds(msg.on);
        return;
      case "setLessonTips":
        // CGP-SHELL-R-019 — one learner's choice, kept per seat on this computer (shared classroom PCs); an
        // empty seat keeps it in memory only. Written only from a boolean; nothing leaves this computer.
        if (typeof msg.on !== "boolean") return;
        await this.setLessonTips(msg.on);
        return;
      case "setVoiceConversationMode": {
        // CGP-VOICE-R-026 — kept per computer like the microphone; the default (automatic) is no record. A refused value changes nothing.
        const next = writeConversationMode(msg.mode);
        if (next === undefined) return;
        await this.context.globalState.update(VOICE_CONVERSATION_MODE_KEY, next ?? undefined);
        await this.postConfig();
        return;
      }
      case "readAloudVoicePicked": {
        // Read-aloud voice: one read-only diagnostic line per change of the voice that reads. Nothing is stored here.
        const pick = acceptVoicePick(msg);
        if (!pick) return;
        this.coachLine(voicePickLine(pick));
        return;
      }
      case "setReadAloudVoice": {
        // 읽어 주기 목소리 (Jay, 2026-11-16): kept per computer (the voices are the PC's); null goes back to the recommended
        // voice. A refused value changes nothing. Never synced and never sent to the Service.
        const uri = acceptVoiceChoice(msg.uri);
        if (uri === undefined) return;
        await this.context.globalState.update(READ_ALOUD_VOICE_KEY, uri ?? undefined);
        await this.postConfig();
        return;
      }
      case "readAloudVoiceHintShown":
        await this.context.globalState.update(READ_ALOUD_VOICE_HINT_KEY, true);
        await this.postConfig();
        return;
      case "setMicInput": {
        // CGP-VOICE-R-019 — kept per computer (the microphone is the PC's), an id and a label only. The label can
        // name a person, so it stays here: never logged, never sent. A refused value changes nothing.
        const next = writeMicChoice(msg.choice);
        if (next === undefined) return;
        await this.context.globalState.update(MIC_INPUT_KEY, next ?? undefined);
        await this.postConfig();
        return;
      }
      case "setLearnerNickname": {
        // CGP-KNOW-R-032 — the host's check is the authoritative one: the seat must offer the field
        // and the value must pass the same screen the field ran. A refused value changes nothing.
        if (typeof msg.nickname !== "string" || msg.nickname.length > 200) return;
        // The key is the activity the message came from; an activity switch during the profile read drops it.
        const nicknameKey = this.learnerNicknameKey(), nicknameScope = activityConnections(this.context)?.scope;
        const seat = await this.ensureProfile();
        if (activityConnections(this.context)?.scope !== nicknameScope || this.learnerNicknameKey() !== nicknameKey) return;
        if (!nicknameSeat(seat, ChatPanelProvider.learnerClosed(this))) return;
        const screened = screenNickname(msg.nickname);
        if (!screened.ok) return;
        await this.context.globalState.update(nicknameKey, screened.value || undefined);
        await this.postConfig();
        return;
      }
      case "openSettings":
        void vscode.commands.executeCommand("workbench.action.openSettings", "hypeproofChat");
        return;
      case "openChalkInstructorPanel":
        void this.openChalkInstructorTab();
        return;
      case "setToken":
        void vscode.commands.executeCommand("hypeproof-chat.setToken");
        return;
      case "openReportModal":
        // REQ-STUDIO-PROBLEM-REPORT — the error card's 문제 보내기 opens the in-panel form with that failure's diagnostic.
        if (!(await this.openProblemReport(msg.source === "error" ? "error" : msg.source === "crash" ? "crash" : "manual", msg.source === "error" ? "error_card" : msg.source === "crash" ? "crash_screen" : "chat_panel"))) void vscode.commands.executeCommand("hypeproof-chat.reportProblem");
        return;
      case "problemReportAnswer":
        if (this.problemForm && msg.id === this.problemForm.id) this.problemForm.finish(parseProblemAnswer(msg.answer));
        return;
      case "problemReportAutoSetting":
        // The form's own toggle is the only place this switch changes (REQ-H10); it sends nothing by itself.
        if (this.problemForm && typeof msg.enabled === "boolean") await this.context.globalState.update(AUTO_PROBLEM_REPORT_KEY, msg.enabled);
        return;
      case "doctorNoticeAnswer": {
        // REQ-STUDIO-DOCTOR — the quiet line's button runs the fix this host chose; 닫기 only hides the line.
        const shown = this.doctorShown;
        if (!shown || msg.id !== shown.id) return;
        // Repairing the tool is for the adult at an own computer. The seat may be read again right now: ask for the present one first.
        if (msg.fix === true && shown.fix?.id === "reseed_sdk") {
          await this.ensureProfile();
          if (this.doctorShown !== shown) return;
          if (this.classLearnerSeat()) { this.doctor?.syncSeat?.(); return; }
        }
        this.doctorShown = null;
        this.doctor?.lineAnswered?.();
        void this.post({ type: "doctorNotice", notice: null });
        if (msg.fix === true && shown.fix) await this.doctor?.fix(shown.fix.id);
        return;
      }
      case "runDoctor":
        // The error card's 「진단하기」: the full list (same as the command).
        await this.doctor?.showList();
        return;
      case "problemReportOfferAnswer":
        void this.post({ type: "problemReportOffer", offer: null });
        if (msg.accept === true && (msg.reason === "repeat" || msg.reason === "frustration")) await this.openProblemReport(msg.reason);
        return;
      case "trialEndCardDismiss":
        // The card's escape (오늘은 여기까지). The webview closes the card itself; offers are not measured.
        return;
      case "trialEndCardClaude":
        await this.openPersonalClaude(msg.draft);
        return;
      case "dataDeletion":
        // CGP-SHELL-R-027 — read or send the seat's deletion request. Recorded by the Service, never executed here.
        void this.handleDataDeletion(msg.action);
        return;
      case "notifyOptinSubmit":
      case "notifyOptinWithdraw":
        // TUX-COND-08 — the optional email on the end card. Never stored; only a submitted flag is.
        void this.handleNotifyOptin(msg.type === "notifyOptinSubmit" ? msg.email : null);
        return;
      case "installUpdate":
        // #72. User clicked "Install Now" on the update banner.
        void vscode.commands.executeCommand("hypeproof-chat.installUpdate");
        return;
      case "dismissUpdate":
        // #72. User clicked "Later" — silence this version for 7 days.
        void vscode.commands.executeCommand("hypeproof-chat.dismissUpdate", msg.version);
        return;
      case "acknowledgeLessonCapabilities": {
        const cfg = vscode.workspace.getConfiguration("hypeproofChat");
        const token = await this.context.secrets.get(TOKEN_KEY);
        const service = cfg.get<string>("proxyUrl", "https://api.hypeproof-ai.xyz/v1");
        const id = lessonCapabilityEntryId(this.cachedProfile, token, service,
          !!localRuntimeConfig(vscode.env.appName, service) || this.lastAllowInstructor === true);
        // A stale view can acknowledge only the exact seat and lesson it drew.
        if (!id || msg.id !== id) return;
        try { await this.context.globalState.update(entryReceiptKey(id), true); }
        catch { return; } // Keep the card open if its receipt could not be stored.
        await this.postConfig();
        return;
      }
      case "dismissClassWindow": {
        // Refresh the seat/window before accepting an old webview's dismissal.
        await this.postConfig();
        const id = this.currentClassNoticeId;
        if (!id || msg.id !== id) return;
        try { await this.context.globalState.update(classWindowReceiptKey(id), true); }
        catch { return; } // Keep the notice if persistence failed.
        await this.postConfig();
        return;
      }
      case "lessonSettingsChangeSeen":
        if (typeof msg.id === "string" && msg.id.length <= 64) await this.lessonSettingsLineShown(msg.id);
        return;
      case "dismissCapabilityChange":
        (this.capChanges ??= new CapabilityChangeTracker()).dismiss(msg.id);
        void this.postConfig();
        return;
      case "namingRitual":
        void this.runCoachNamingRitual({ force: true });
        return;
      case "saveCoach":
        await this.saveCoachFromWebview(msg.name, msg.personality);
        return;
      case "repickAttachment":
        if(typeof msg.id==='string' && msg.id.length<=128 && typeof msg.name==='string') await this.repickAttachment(msg.id,msg.name); return;
      case "retryAttachment":
        if (typeof msg.id === "string") await this.retryAttachmentRead(msg.id);
        return;
      case "discardAttachmentFailure":
        this.failedAttachmentReads.delete(msg.id);
        return;
      case "fileMentionSearch": await this.searchFileMentions(msg.requestId, msg.query, source); return;
      case "fileMentionPick": if (typeof msg.path === 'string') await this.pickFileMention(msg.requestId, msg.path, source); return;
      case "fileMentionCancel": if (this.fileMentionSearches.get(source)?.requestId === msg.requestId) this.fileMentionSearches.delete(source); return;
      case "attachWorkspaceFile":
        await this.attachWorkspaceFile();
        return;
      case "voiceShowThisMenu":
        if (isShowThisRequestId(msg.requestId)) await this.postShowThis(source, { type: "voiceShowThisMenu", requestId: msg.requestId, items: showThisMenu(this.showThisEnv()) });
        return;
      case "voiceShowThis":
        await this.voiceShowThis(msg.requestId, msg.target, source);
        return;
      case "askAboutFile":
        if (typeof msg.path === "string") await this.askAboutFile(msg.path);
        return;
      case "removeFileContext": {
        // CGP-CHAT-R-011 — removed before sending: nothing from the file goes with the next turn.
        const removed = this.pendingFileAttachment;
        this.clearFileAttachment();
        // CGP-CHAT-R-029 — kept, unsent, for 되돌리기 (this task only).
        if (removed) this.removedFile.keep(msg.undoId, this.turnRequestScope(), removed);
        return;
      }
      case "restoreFileContext": await this.restoreRemovedFile(msg.undoId); return;
      case "restorePageContext": await this.restoreRemovedPage(msg.undoId); return;
      // CGP-KNOW-R-003 — the 자료 list; the host re-checks the seat, folder and scope on every press.
      case "materialsRequest": await this.postMaterials(); return;
      case "materialAddFile": await this.addMaterial(String(msg.requestId)); return;
      case "materialAddUrl": await this.addMaterial(String(msg.requestId), typeof msg.url === "string" ? msg.url : ""); return;
      case "materialAddDrop": await this.addMaterial(String(msg.requestId), undefined, { name: typeof msg.name === "string" ? msg.name : "",
        size: typeof msg.size === "number" ? msg.size : Number.POSITIVE_INFINITY, base64: typeof msg.base64 === "string" ? msg.base64 : "" }); return;
      case "materialExclude": if (typeof msg.id === "string" && typeof msg.scope === "string" && typeof msg.excluded === "boolean") await this.excludeMaterial({ requestId: String(msg.requestId), scope: msg.scope, id: msg.id, excluded: msg.excluded }); return;
      case "materialSelect": if (typeof msg.id === "string" && typeof msg.scope === "string") await this.selectMaterial({ requestId: String(msg.requestId), scope: msg.scope, id: msg.id, selected: msg.selected === true }); return;
      case "materialRemove": if (typeof msg.id === "string" && typeof msg.scope === "string") await this.removeMaterial({ requestId: String(msg.requestId), scope: msg.scope, id: msg.id }); return;
      case "removePageContext": {
        // CGP-ART-R-007 — removed before sending: nothing from the page goes with the next turn.
        const removed = this.pageSnapshot();
        this.clearPageAttachment();
        void this.post({ type: "pageAttachment", attachment: null });
        // CGP-CHAT-R-029 — kept, unsent, for 되돌리기 (this task only).
        if (removed) this.removedPage.keep(msg.undoId, this.turnRequestScope(), removed);
        return;
      }
      case "annotationAction":
        this.syncAnnotationScope();
        if (msg.action === 'remove' && Number.isInteger(msg.number)) {
          if (this.annotationBatch.remove(msg.number!)) await this.mcpBrowser?.annotationMarker(msg.number!, null).catch(() => {});
        } else if (msg.action === 'comment' && Number.isInteger(msg.number) && typeof msg.comment === 'string') {
          this.annotationBatch.edit(msg.number!, msg.comment);
          await this.mcpBrowser?.annotationComment(msg.number!, msg.comment).catch(() => {});
        } else if (msg.action === 'element' || msg.action === 'rectangle') await this.pickElement(msg.action);
        this.postAnnotations();
        return;
      case "removeElementContext":
        // CR-09 — the student removed the picked element; a CR-only message (CR-T02 inventory).
        this.clearElementContext();
        break;
      case "styleTweakSet":
        // CGP-ART-R-006 — a CR-only message: the handler re-checks the switch first.
        await this.handleStyleTweakMessage(msg);
        return;
      case "verifyOpen":
      case "verifyStart":
      case "verifyRetest":
      case "verifyFix":
      case "verifyPark":
      case "verifyResume":
        // cr-verify — CR-only messages (CR-T02 inventory); the handler re-checks the switch first.
        await this.handleVerifyMessage(msg);
        break;
      case "publishRefresh":
      case "publishClose":
      case "publishOpen":
      case "publishSubmit":
      case "publishLink":
      case "publishCopy":
      case "publishRevoke":
        // cr-publish — CR-only messages (CR-T02 inventory); the handler re-checks the switch first.
        await this.handlePublishMessage(msg);
        break;
      case "evidenceOpen":
      case "evidenceNote":
      case "evidenceDraft":
      case "evidenceReview":
      case "evidenceDelete":
        // cr-evidence — CR-only messages (CR-T02 inventory); the handler re-checks the switch first.
        await this.handleEvidenceMessage(msg);
        break;
      case "memoryOpen":
      case "memoryDiff":
      case "memoryDecision":
        // cr-memory — CR-only messages (CR-T02 inventory); the handler re-checks the switch first.
        await this.handleMemoryMessage(msg);
        break;
      case "skillsOpen":
      case "skillRun":
        // cr-skills — CR-only messages (CR-T02 inventory); the handler re-checks the switch first.
        await this.handleSkillsMessage(msg);
        break;
      case "reviewOpen":
      case "reviewPrepare":
        // cr-review — CR-only messages (CR-T02 inventory); the handler re-checks the switch first.
        await this.handleReviewMessage(msg);
        break;
      case "reviewDirectorOpen":
      case "reviewDecision":
        // cr-review — the director's messages (CR-T02 inventory); the handler re-checks the switch through the Service first.
        await this.handleReviewDirectorMessage(msg);
        break;
      case "clearHistory":
        void this.clearHistory();
        return;
      case "answerVerdict":
        await this.handleAnswerVerdict(msg);
        return;
      case "answerToWiki":
        await this.handleAnswerToWiki(msg);
        return;
      case "runCode":
        void this.revealBuilt(msg.html, { artifactSource: "manual_preview" });
        return;
      case "previewReady":
        return;
      case "savePagePdf": {
        // #3221 part 2 — a path relative to the work folder, from the AI가 한 일 list; savePagePdf re-checks containment.
        const workRoot = this.resolveCoachCwd() ?? vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
        if (typeof msg.path === "string" && msg.path && msg.path.length <= 300 && workRoot) void this.savePagePdf(vscode.Uri.file(path.resolve(workRoot, msg.path)));
        return;
      }
      case "openMacPrivacySettings":
        // #3221 — fixed URL, macOS only; the webview never supplies it.
        void openMacPrivacySettings();
        return;
      case "openExternal":
        // #173 citation chip click. routeExternalLink keeps the http(s)-only guard against a
        // hostile scheme from a compromised upstream; CGP-ART-R-008 adds the cohort-aware exit.
        void this.openLearnerLink(msg.url);
        return;
      case "publishToGallery":
        void this.publishToGallery();
        return;
      case "switchProject":
        void this.switchProject();
        return;
      case "publishSite":
        // The visible "Studio button": HP shell defaults hide editor/view title actions (#725),
        // so the chat header is where a participant can actually press it.
        void this.publishSite();
        return;
      case "webviewError":
        // S-04 (#48). Log to output channel so the trace survives a panel
        // reload; don't crash the host.
        console.error(
          `[hypeproof-chat] webview error: ${msg.message}\n` +
          (msg.messageId && /^[A-Za-z0-9_.:#-]{1,128}$/.test(msg.messageId)
            ? `messageId: ${msg.messageId}; turnId: ${this.answerTurns?.get(msg.messageId.split("#")[0]) ?? "unknown"}\n` : "") +
          `stack:\n${msg.stack}\n` +
          `componentStack:\n${msg.componentStack}`,
        );
        // REQ-STUDIO-REPORT-LOGS — keep the last few crashes (redacted, bounded) for the next problem report.
        this.webviewCrashedThisSession = true;
        if (this.context?.globalState) {
          const version = this.context.extension?.packageJSON?.version;
          const record = webviewErrorRecord(msg, { appVersion: typeof version === "string" ? version : "unknown", os: problemOs(process.platform, process.arch), home: os.homedir() });
          void this.context.globalState.update(WEBVIEW_ERRORS_KEY, rememberWebviewError(this.context.globalState.get(WEBVIEW_ERRORS_KEY), record));
        }
        return;
      // #580 — a trace event lands in the local spool first (spool-then-forward).
      // Real-time forwarding to the worker (#552, #9d follow-up) can later just read
      // this spool and send, so the two paths share one schema. The mapping is owned
      // by a vscode-free helper (traceMsgToWorkflowRecord), and agreement with
      // trace.ts's field names is pinned by test/trace-workflow-map.smoke.mjs.
      // #751 F4 — the learner's own step action in the lesson panel. Only a step of the CONFIRMED lesson this profile
      // carries is accepted; the record stays in the local spool first, then goes to the class board as ids only.
      case "lessonStep": {
        const signal = lessonStepSignal(this.cachedProfile?.lesson, msg);
        if (!signal) return;
        this.spool?.recordWorkflow({ event: "lesson_step", payload: signal });
        this.opsObserver?.lessonStep(signal.lesson_version, signal.step_id, signal.status);
        // SX-55 — starting a step makes it the task's current step when its gates allow
        // (recordStepStart). "Marked done" (`submitted`) is the learner's own report to the class
        // board and moves nothing in the task flow. Only a seat that runs the flow goes on: every
        // other seat keeps this handler exactly as it was, with no observation recorder prepared
        // and no Service request on a step start (runsTaskFlow).
        if (signal.status === "in_progress" && runsTaskFlow(this.cachedProfile)) void this.recordStepStart(signal.step_id).catch(() => undefined);
        return;
      }
      // #751 G2 — the learner's focus (step + help choice) for the NEXT turn. A turn already running keeps what it started with.
      case "lessonFocus": {
        const lesson = this.cachedProfile?.lesson;
        const focus = acceptFocus(lesson, msg);
        if (focus) this.lessonFocus = focus;
        if (lesson) await this.post({ type: "lessonWorkState", sha256: lesson.sha256, work: this.lessonWorkFor(lesson.sha256) });
        return;
      }
      // #751 G2 — a work-surface save. Kept on this device per lesson digest; it travels with the next turn of that step.
      case "lessonWork": {
        const lesson = this.cachedProfile?.lesson;
        const saved = acceptWork(lesson, msg, Date.now());
        if (!lesson || !saved) return;
        const all = this.context.workspaceState.get<Record<string, Record<string, StepWork>>>("hps.lessonWork") ?? {};
        await this.context.workspaceState.update("hps.lessonWork", { ...all, [lesson.sha256]: { ...(all[lesson.sha256] ?? {}), [saved.stepId]: saved.work } });
        this.spool?.recordWorkflow({ event: "lesson_work_saved", payload: { lesson_version: lesson.version, step_id: saved.stepId, kind: saved.work.kind } });
        await this.post({ type: "lessonWorkState", sha256: lesson.sha256, work: this.lessonWorkFor(lesson.sha256) });
        return;
      }
      // CGP-LEARN-R-011 — "자료가 틀린 것 같아요". Only a block the served lesson draws on that step, and one of three reasons;
      // it goes to the class board over the classroom-ops outbox (ids only, no text). The answer is the Service's own outcome.
      case "materialReport": {
        const lesson = this.cachedProfile?.lesson;
        const payload = materialReportPayload(lesson, msg);
        // "sent" only after the Service accepted it (or already holds the same report); a queued report is not sent.
        let outcome: string = "not_sent";
        if (payload) { try { outcome = (await this.opsObserver?.materialReport?.(payload)) ?? "not_sent"; } catch { outcome = "not_sent"; } }
        const state = outcome === "accepted" ? "sent" : outcome === "duplicate" ? "already" : outcome === "capped" ? "capped" : outcome === "unconfirmed" ? "unconfirmed" : outcome === "rejected" ? "rejected" : "not_sent";
        if (lesson) await this.post({ type: "materialReportResult", sha256: lesson.sha256, stepId: msg.stepId, state });
        return;
      }
      // AE-01 (#554) — the learner's own goal and completion criteria for this lesson revision. Kept on this device beside
      // the lesson's criteria, which this path never reads from the message or stores; it moves no task and records no event.
      case "goalSave": {
        const save = this.goalWrites.then(() => this.saveGoal(msg));
        this.goalWrites = save.catch(() => undefined);
        await save;
        return;
      }
      // #751 G2 — rehearsal only: send what the panel drew, with this App's identity, under the rehearsal code.
      case "rehearsalSend": {
        await this.sendRehearsalReport(msg.steps, msg.mission, msg.checklist);
        return;
      }

      // #4048 / #5485 — the band's button: a sent report returns at once; otherwise the panel asks once in itself (no
      // fading notification), and only its 돌아가기 (confirmed) leaves.
      case "rehearsalSeatEnd": {
        if (await leaveRehearsalFromBandInPanel(msg.confirmed === true) === "confirm") await this.post({ type: "rehearsalLeaveConfirm" });
        return;
      }

      case "traceTrialStart":
      case "traceTrialEnd":
      case "traceValidationRun":
      case "traceHumanAction":
        this.spool?.recordWorkflow(traceMsgToWorkflowRecord(msg));
        return;
    }
  }

  /**
   * #580 — proxy-path usage → spool mapping. The single turn and the browser loop had
   * inlined the same shape twice; this brings it into one place. The field names match
   * SpoolUsageRecord, so it ends in a spread.
   */
  /**
   * #897 H-13 — while recording usage, also look at **whether the model requested and
   * the model that answered differ**.
   *
   * Observed 2026-09-11: echoing a different model back for the same request left the
   * whole screen's innerText completely identical. `usage.model` reached this far but
   * went only into the spool, and not one character of it reached the student — a
   * silent substitution was indistinguishable from success.
   *
   * The verdict is made by `modelEchoHelpers` (warn only on an explicit choice, a date
   * variant counts as a match, no echo means no verdict). Here that result is attached
   * to the turn's text exactly once — stacking only one notice per turn is the same
   * rule as REQ-M39 ④, and it structurally prevents the same sentence repeating on a
   * path like the browser loop where several requests go out within one turn. A seat
   * has only one coach turn at a time (REQ-M37 ③), so one turn-id slot is enough.
   */
  private proxyUsageRecorder(turnId: string, echo?: ModelEchoContext, onNotice?: (text: string) => void) {
    return (u: ProxyStreamUsage & { requestKey: string | null; model: string | null;
      serverSubstituted?: boolean; serverRequested?: string | null }): void => {
      this.spool?.recordUsage({ turnId, source: "proxy", ...u });
      if (!echo || !onNotice) return;
      // REQ-M42 — pass on the verdict the server stated itself. String comparison
      // alone does not distinguish "alias translation" from "the request was thrown
      // away", which is why the verdict layer had to choose silence here.
      const verdict = modelEchoVerdict({
        ...echo, resolved: u.model,
        ...(u.serverSubstituted === true
          ? { serverSubstituted: true, serverRequested: u.serverRequested ?? null }
          : {}),
      });
      this.coachLine(`[model] ${describeModelEcho(verdict)}`);
      const notice = modelEchoNotice(verdict);
      if (!notice || this.modelNoticeTurn === turnId) return;
      this.modelNoticeTurn = turnId;
      onNotice(notice);
    };
  }

  private async handleSend(
    text: string,
    rawHistory: ChatMessage[],
    images?: string[],
    instructorPromptRefs?: Array<{ object_id: string; revision: number }>,
    attachments?: string[],
    requestedMode?: TurnToolMode,
    userMessageId?: string,
    retrySourceId?: string,
    editOf?: string,
    /** CGP-CHAT-R-011 — a fresh send (never a retry) takes the attached file when its model turn starts. */
    carryFile = false,
    conversationOnly = false,
  ): Promise<void> {
    const mode = turnToolMode(requestedMode);
    // cr-verify — a re-test is driving the tab and writing the record: the turn waits for it.
    if (this.verifySession?.running) {
      await this.post({type:"inputRejected",text,images,toolMode:mode});
      await this.post({type:"streamError",streamId:"activity",error:"제품 테스트가 끝난 뒤에 보내 주세요."});
      return;
    }
    this.pendingSends++;
    // REQ-STUDIO-MAS-AI-CONSENT — the send holds its slot while the dialog is open, and a refusal hands the words back.
    // A build that does not ask (the direct download) reaches its first await exactly as before.
    if (aiConsentRequired() && !await ensureAiConsent()) {
      this.pendingSends--;
      const photos = (attachments ?? []).map(id => ({ id, name: this.imageStaging?.name(id) ?? "사진" }));
      await this.post({ type: "inputRejected", text, images, toolMode: mode, notice: AI_CONSENT_REFUSED, ...(photos.length ? { photos } : {}) });
      await this.postHistory();
      return;
    }
    // CGP-CHAT-R-004 — decided before the first await so an approval binds to exactly this send. A planning turn
    // runs no tool, no app shortcut and no file write on any runtime; an approved turn is an ordinary turn.
    const plan = conversationOnly ? {planning:true,gate:PLANNING_GATE,ready:(_answer:string):PlanFirstView|null=>null} : this.beginPlanTurn(text);
    // REQ-KNOW-35 — measure free space as the turn starts; awaited just before the runtime runs (below),
    // so the bar is up before the turn can write a file. Started here so earlier awaits keep their order.
    const lowDiskCheck = this.refreshLowDisk();
    // CGP-ART-R-001 — the draft this send may take, pinned before the first await: a later edit, a
    // task switch or another send makes the take refuse instead of sending a different batch.
    this.syncAnnotationScope();
    const annotationRevision = this.annotationBatch.revision;
    const annotationScope = this.annotationScope();
    const annotationCount = this.annotationBatch.size;
    // A message that carries annotations is always a coach turn: no app shortcut may answer it.
    const carriesAnnotations = this.annotationBatch.size > 0 || (retrySourceId !== undefined && !!this.annotationTurns?.get(retrySourceId)?.length);
    // REQ-STUDIO-STEER-NOW — a stopped turn posts streamStopped before it has saved its partial answer
    // and released the folder lock. This send owns its slot at once (pendingSends) and starts after the
    // previous turn released the lock (at most 15 s), so a send right after a stop is not refused as
    // "another window" and its history already holds the partial answer. No previous turn still
    // settling: no await at all, so the send stays synchronous up to its first real await.
    // #4099 — a subscription rehearsal turn runs no server model call and writes no class record.
    // Decided from the cached profile only, so the send stays synchronous (no await before the turn lock).
    // A first turn without a cached profile is decided again once the profile is resolved (see `rehearsalSubscription` below).
    // Allowed server reads for it: the profile (ensureProfile) and the prebuilt world (openPrebuiltWorldForTurn, GET /worlds, an authenticated static render).
    // On a first turn without a cached profile, verifyActivity may run once, as a read.
    // Blocked for it: loadAccess, prepareObservation, the learning-wiki brainCall, and the Service model routes (messages and chat completions).
    // Without a local runtime the turn stops here with the existing no-local-runtime sentence.
    const rehearsalSubscriptionEarly = mustStayLocal(this.cachedProfile?.rehearsal);
    if (rehearsalSubscriptionEarly && !(localRuntimeConfig(vscode.env.appName, vscode.workspace.getConfiguration('hypeproofChat').get<string>('proxyUrl', 'https://api.hypeproof-ai.xyz/v1')) ?? instructorLocalRuntime(this._instructorMode.isInstructor === true, this.releaseRuntime) ?? await this.learnerRehearsalLocal(rehearsalSubscriptionEarly))) throw new Error(NO_LOCAL_RUNTIME_MESSAGE);
    const previousTurn = this.turnSettling, settle = turnSettleSignal();
    this.turnSettling = settle.promise;
    const previousSettled = previousTurn ? await waitAtMost(previousTurn) : true;
    let releaseActivity: (()=>void) | undefined;
    // streamEnd lets the webview flush its queued follow-up. Announce readiness
    // only after persistence, stream cleanup and the activity lease have settled.
    let accuracyResult: { owner: string; offer: AccuracyOffer; text: string; instructor: boolean } | undefined;
    let completedStreamId: string | undefined;
    let responseStreamId: string | undefined;
    const responseStarted = (id: string) => { responseStreamId = id; };
    let completionSignal: AbortSignal | undefined;
    // REQ-STUDIO-TASK-RUN-STATE — a turn whose stream closed normally but whose result failed (#751 U4) ends as 오류, not 끝남.
    let completionFailed = false;
    const deferCompletion = (streamId: string, signal?: AbortSignal, failed = false) => { completedStreamId = streamId; completionSignal = signal; completionFailed = failed; };
    const attachmentNames = (attachments ?? []).map(id=>({id,name:this.imageStaging?.name(id) ?? "사진"}));
    // CGP-KNOW-R-029 — whether this turn belongs to a "기록 없이 묻기" task, taken once here: every writer below asks this
    // flag, not "the open task now".
    const temporaryTurn = this.inTemporaryTask();
    // REQ-CGP-LEARN-13 — and the conversation it was sent in: a stop is written there, whatever is open by then.
    const turnTaskStore = this.currentTaskStore?.(), turnTaskId = turnTaskStore?.getView().activeTaskId ?? undefined, turnHistoryKey = this.historyKey();
    let preflightComplete=false;
    const releasePower = workPower.acquire("coach-turn");
    try {
    // CGP-CHAT-R-002 — an error retry of an edited prompt (same id) stays a version of its group.
    const retryGroup = retrySourceId ? attemptGroups(this.editableHistory()).find(group => group.attempts.some(attempt => attempt.user.id === retrySourceId)) : undefined;
    const retryRoot = retryGroup?.root, shownAttemptId = retryGroup?.attempts[retryGroup.index]?.user.id;
    const versionOf = editOf ?? retryRoot?.editOf ?? (retrySourceId !== undefined && retrySourceId === userMessageId ? this.retryMessages().find(message => message.id === retrySourceId)?.editOf : undefined);
    const editedFrom = editOf ? latestUserTurn(visibleAttempts(this.editableHistory()).items) : null;
    const versions = editOf ? versionCount(visibleAttempts(this.editableHistory()).items, editOf) : 0;
    const userId = this.rememberTurnRequest(text, mode, userMessageId, retrySourceId, versionOf);
    const userLine = (content: string): ChatMessage => ({ id: userId, role: "user", content, createdAt: Date.now(), toolMode: mode, ...(versionOf ? { editOf: versionOf } : {}), ...(retryRoot && userId !== retryRoot.id ? { retryOf: retryRoot.id } : {}) });
    if (retryRoot) Object.assign(this.turnRequests.get(userId)!.message, { retryOf: retryRoot.id });
    // CGP-CHAT-R-023 — a re-sent id (retry, resend) loses its old step mark before this turn picks its path: only
    // the model path below stamps it again. An app shortcut answer or an unstamped seat (instructor) then shows
    // no boundary there rather than the step it was first served under. An open panel drops it at once.
    if (retrySourceId !== undefined || Object.prototype.hasOwnProperty.call(this.stepMarks(), userId)) await this.forgetStepMark(userId);
    const connections=activityConnections(this.context);
    // Instructor mode has no student activity connection — skip the acquire/verify gate.
    if (connections && !this._instructorMode.isInstructor) {
      // The wait ran out: the lock is still this window's own stopped turn, not "another window".
      if (!previousSettled) throw new ActivityConnectionError(TURN_SETTLING_REFUSAL);
      releaseActivity=connections.acquire();
      const token=await connections.token();
      // #4099 — the activity check is a server call; a subscription rehearsal turn skips it (it never reaches the server).
      if (!rehearsalSubscriptionEarly) await verifyActivity({token:token!,proxyUrl:connections.current!.service},connections.current!.serverId);
    }
    // #751 U3 — a lesson setting this device holds is switched HERE, before the turn consumes the input. A failure to
    // switch leaves the turn exactly as it would have been; only "switched but the new profile could not be verified"
    // stops it, and then the learner's text and attachments go straight back into the composer.
    if (this.opsObserver?.switchPendingSetting) await this.lessonBindingPreflight();
    // CGP-KNOW-R-029 — a photo or pasted image is saved into the work folder (#421); a "기록 없이 묻기" task keeps nothing,
    // so it takes none (the input and the photos go back to the composer, with the reason).
    if (temporaryTurn && ((images?.length ?? 0) > 0 || (attachments?.length ?? 0) > 0)) throw new TurnToolModeError(TEMPORARY_TASK_NO_IMAGES);
    const preparedAttachments = this.prepareAttachments([
      ...(attachments ?? []).map(id => ({id,stageId:id})),
      ...(images ?? []).map((dataUrl,index) => ({id:`pasted-${index}`,dataUrl})),
    ]);
    if (preparedAttachments.failures.length) throw new ActivityConnectionError(preparedAttachments.failures[0].reason);
    // CGP-KNOW-R-003 — a selected 자료 that is gone, unreadable or from another task or folder holds the send here, named.
    // No selection: no await at all, so a send without 자료 keeps its timing.
    const preparedMaterials = carryFile && this.materialSelection?.ids.size ? await this.prepareMaterials() : null;
    preflightComplete=true;
    // REQ-STUDIO-FOLDER-CONSENT — decided before anything in this turn calls the model (team brain included).
    if (this.cachedProfile) await folderConsentProfile(this.context, this.cachedProfile, this.folderConsentOpts());
    // DEC-08 — an edited resend is measured as its own event; the original attempt keeps its own turn record.
    if (editOf && editedFrom) this.spool?.recordWorkflow({ event: "edit_resend", payload: editResendPayload({
      editOf, fromMessageId: editedFrom.message.id, toMessageId: userId, versions,
      originalLength: editedFrom.message.content.length, editedLength: text.length, images: images?.length ?? 0, toolMode: mode,
    }) });
    // #503 — the webview's history now has tool lines (role:"tool") mixed in. This is
    // the only path out to the model, so they are filtered once right at the entrance.
    // The proxy/SDK gateway calls below are a contract that knows only user/assistant.
    // CGP-CHAT-R-002 — only the latest version of each prompt goes to the model. A turn that belongs to a
    // version group (an edit, or the error retry of one, which arrives without editOf) drops its whole group.
    // REQ-CGP-LEARN-13 — a stopped request is in neither list.
    const stoppedIds = this.stoppedTurns(), savedHistory = withoutStoppedTurns(this.getHistory(), stoppedIds);
    rawHistory = withoutStoppedTurns(rawHistory, stoppedIds);
    const conversation = activityConnections(this.context) || savedHistory.length ? savedHistory : rawHistory;
    const history = modelHistory(clampTimeline(modelConversation(attemptHistory(conversation, retrySourceId), versionOf), HISTORY_MAX));
    // AE-02 / AE-41 (#555) — a material taken out of the conversation stays out: from the first message that carried it, the
    // AI's answers go as one fixed line (contextExclusion.ts). Every runtime below reads modelLines, never history.
    // Synchronous, so a send keeps its timing (no await before the credential read).
    const replay = replayHistory(history, this.materialMarks(), this.excludedMaterials());
    const modelLines = replay.history;
    if (retryRoot && userId !== retryRoot.id) await this.appendHistory([{ ...retryRoot, visibleAttemptId: userId }, userLine(text)]);
    // Learning wiki called by name ("팀 브레인에 정리해 줘", "팀 브레인으로 덱 만들어 줘", "팀 브레인에
    // 뭐 있어?"): the App answers with the skill instead of a coach turn. Checked before the show
    // intent below, so "… 보여 줘" with the name never opens the game instead. A pasted image is
    // always a real turn. Reads the profile already held (no await before the turn's first one).
    const wikiSwitch = this.cachedProfile?.learning_wiki;
    const brainCall = mode === 'auto' && !plan.planning && wikiSwitch?.enabled === true && !rehearsalSubscriptionEarly && !carriesAnnotations && !images?.length ? brainIntent(text, brainName(wikiSwitch.plan), sessionLabel(wikiSwitch.plan)) : null;
    if (brainCall) {
      await this.answerBrainCall(text, brainCall, deferCompletion, responseStarted, userId);
      return;
    }
    // "Show me / open it / run it" — if the kid asks to see the game in plain
    // language and a game already exists, just open it. Don't make them hunt
    // for the ▶ Run button or burn an AI round-trip on a deflection. Skipped
    // when an image is attached — a pasted screenshot is always a real turn.
    if (mode === 'auto' && !plan.planning && !carriesAnnotations && isShowIntent(text) && (!images || images.length === 0)) {
      const lastGame = this.extractLastRenderableCode();
      if (lastGame) {
        const labels = labelsForProfile(this.cachedProfile);
        const reply = labels.showIntentReply;
        const uid = randomId();
        const aid = randomId();
        responseStarted(uid);
        void this.post({ type: "streamStart", streamId: uid, messageId: aid, userMessageId: userId });
        void this.post({ type: "streamChunk", streamId: uid, delta: reply });
        await this.appendHistory([
          userLine(text),
          {
            id: aid,
            role: "assistant",
            content: reply,
            createdAt: Date.now(),
            // #747 — an answer the app itself wrote is also labelled with the coach's
            // name on screen. It is stamped here too so it is not dragged along when
            // the name changes later.
            assistantName: this.coachDisplayName(),
          },
        ]);
        deferCompletion(uid);
        void this.revealBuilt(lastGame, { artifactSource: "existing" });
        return;
      }
      // No game yet → fall through to the AI, which will guide them to make one.
    }

    // 2026-10-15 — "프로젝트 변경" opens the project list (switchProject) instead of a coach turn:
    // the switch commits, pulls and reopens folders, which is the app's job, not the coach's.
    if (mode === 'auto' && !plan.planning && !carriesAnnotations && isProjectSwitchRequest(text) && (!images || images.length === 0) && this.sitePublisher().available()) {
      await this.appendHistory([userLine(text)]);
      await this.postAppReply("GitHub에 있는 프로젝트 목록을 열게요. 위에 뜨는 목록에서 이어서 작업할 프로젝트를 골라 주세요.", deferCompletion, responseStarted);
      // After this send settles: switchProject refuses while a send is pending (idle()).
      setTimeout(() => void this.switchProject(), 0);
      return;
    }

    // 2026-08-19 — "다른 친구도 있어?" is answered instantly from the profile's
    // worlds. This used to spend one LLM turn (10–40 s) — the app already holds the
    // list.
    if (mode === 'auto' && !carriesAnnotations && isGuestListRequest(text) && (!images || images.length === 0)) {
      const ws = this.cachedProfile?.worlds;
      if (ws?.length) {
        const shown = (this.cachedProfile?.ux?.suggestions?.initial ?? []).map((c) => c.text);
        const reply = guestListMessage(ws, shown);
        const uid = randomId();
        const aid = randomId();
        responseStarted(uid);
        void this.post({ type: "streamStart", streamId: uid, messageId: aid, userMessageId: userId });
        void this.post({ type: "streamChunk", streamId: uid, delta: reply });
        await this.appendHistory([
          userLine(text),
          {
            id: aid,
            role: "assistant",
            content: reply,
            createdAt: Date.now(),
            assistantName: this.coachDisplayName(),
          },
        ]);
        deferCompletion(uid);
        return;
      }
    }


    const cfg = vscode.workspace.getConfiguration("hypeproofChat");
    const proxyUrl = cfg.get<string>("proxyUrl", "https://api.hypeproof-ai.xyz/v1");
    let model = cfg.get<string>("model", "hypeproof-default");
    const token = await this.context.secrets.get(TOKEN_KEY);
    const coach = this.getCoach();
    // Fixed-naming cohorts must NOT inject a user-supplied coach name carried
    // over from a different cohort's user-data-dir into the LLM context (#140).
    const servedProfile = await this.ensureProfile();
    // CGP-KNOW-R-029 — a "기록 없이 묻기" turn: the seat is checked again on this turn's profile (a seat that turned
    // minor, class or lesson keeps the input and is told why), and the turn is chat only. Narrowed first: the access
    // choice and the folder choice below only narrow further.
    if (temporaryTurn && !this.temporaryTaskAllowed(servedProfile)) throw new TurnToolModeError(TEMPORARY_TASK_UNAVAILABLE);
    const resolvedProfile = temporaryTurn && servedProfile ? temporaryTaskProfile(servedProfile) : servedProfile;
    // #4099 — the late decision, from the resolved server profile (the same source as the cached one). A first turn without a cached profile is caught here.
    const rehearsalSubscription = rehearsalSubscriptionEarly || mustStayLocal(servedProfile?.rehearsal);
    if (rehearsalSubscription && !(localRuntimeConfig(vscode.env.appName, vscode.workspace.getConfiguration('hypeproofChat').get<string>('proxyUrl', 'https://api.hypeproof-ai.xyz/v1')) ?? instructorLocalRuntime(this._instructorMode.isInstructor === true, this.releaseRuntime) ?? await this.learnerRehearsalLocal(rehearsalSubscription))) throw new Error(NO_LOCAL_RUNTIME_MESSAGE);
    // #4099 — the access view chooses funding for server routes only; a subscription rehearsal turn does not read it.
    if (!rehearsalSubscription) await this.loadAccess();
    const fundingSource=this.accessState?.selected;
    const chosenAccess=this.accessState?.view?.choices.find(c=>c.id===fundingSource);
    // A stale/remounted view can submit before its funding choice reaches the
    // host. Stop before creating a stream: the SDK retries the Service's 409
    // selection_required response and otherwise looks like a silent AI turn.
    if (this.accessState?.view?.required && !localRuntimeConfig(vscode.env.appName, proxyUrl) && !chosenAccess?.active) {
      const notice='이번 작업에 사용할 이용권을 선택한 뒤 다시 보내 주세요. 입력 내용은 초안에 보관했어요.';
      this.accessState={...this.accessState,selected:undefined,notice};
      await this.post({type:'inputRejected',text,images,notice});
      await this.postConfig();
      return;
    }
    // REQ-STUDIO-FOLDER-CONSENT — a personal activity in a folder that is not its own asks once; the choice only narrows.
    const profile=resolvedProfile?await folderConsentProfile(this.context,accessProfile(resolvedProfile,chosenAccess),{servedRoot:this.servedWorkspaceRoot,instructor:this._instructorMode.isInstructor===true}):null;
    // CGP-AGENT-R-002 — the approval preset this turn runs under (the label and the SDK verdict use the same value).
    this.turnApprovalPreset = servedApprovalPreset(profile)?.id ?? null;
    // DEC-11 amended — `auto` needs both the turn's seat and the live one to be adult; no profile counts as minor.
    this.turnSeatMinor = profile ? isMinorProfile(profile) : true;
    this.turnPresetBlock = approvalPresetBlockServed(profile);
    // #751 U3 — captured ONCE for this turn: every request of the turn names the binding the turn started under.
    const bindingKey = profile?.lesson_binding?.enforced ? profile.lesson_binding.key : undefined;
    // #751 G2 — the step and help choice for THIS turn, from the focus at turn start against the turn's own lesson.
    const turnFocus = turnLesson(profile?.lesson, this.lessonFocus);
    // CGP-CHAT-R-023 — the step this turn is served under, stamped on its user message id for the chat's step divider.
    // Learner seats only: instructor mode draws no lesson rail, so it gets no step divider either.
    const stepMark = this._instructorMode.isInstructor === true ? undefined : servedStepMark(profile?.lesson, turnFocus.step);
    const selection = availableModelSelection(profile, cfg.get<'proxy' | 'agent-sdk'>('coachRuntime', 'proxy'));
    const runtime: 'proxy' | 'agent-sdk' = selection?.source === 'lesson' ? selection.runtime : resolveCoachRuntime({
      settingRuntime: cfg.get<'proxy' | 'agent-sdk'>('coachRuntime', 'proxy'), profileRuntime: profile?.coach_runtime, minorCohort: profile?.minor_cohort,
    });
    const toolSeat = { profile, runtime, local: !!(localRuntimeConfig(vscode.env.appName, proxyUrl) ?? instructorLocalRuntime(this._instructorMode.isInstructor === true, this.releaseRuntime)), instructor: this._instructorMode.isInstructor === true };
    const toolDenial = mode === 'web-search' ? turnToolsDenialSource(toolSeat) : undefined;
    if (toolDenial) await this.postDenialNotice(toolDenial);
    requireTurnTools(mode, turnToolsAvailability(toolSeat));
    const savedModel = this.context.workspaceState.get<SavedModelChoice>('hps.modelChoice');
    if (profile && selection) model = selectedModel(profile, selection, savedModel, model);
    const effort = profile && selection ? selectedEffort(profile,selection,model,this.context.workspaceState.get<SavedEffortChoice>('hps.effortChoice'))?.value : undefined;
    const { name: effectiveCoachName, personality: effectiveCoachPersonality } =
      resolveCoach(coach, profile);
    // CGP-KNOW-R-032 — the nickname is bound to this turn's activity, taken with its profile.
    const nicknameStored = nicknameSeat(profile, ChatPanelProvider.learnerClosed(this)) ? this.context.globalState?.get(this.learnerNicknameKey()) : undefined;

    // #278 — consume any queued browser-page context for THIS turn only. The
    // user message stored in history keeps their clean text; only the model
    // sees the prepended page context.
    // kids-quest — fold the latest round from the native preview tab (if any).
    await this.pullQuestResultFromPreview();
    const annotations = await this.takeAnnotationBatch(retrySourceId, annotationRevision, annotationScope, annotationCount);
    this.rememberAnnotationTurn(userId, annotations);
    const pageContext = this.pendingPageContext;
    this.pendingPageContext = null;
    // A page attached while this send was between its awaits is consumed now: clear its chip too.
    this.dropPageAttachment();
    // #308 — the notice describes the queued context; once consumed, stop
    // resurrecting it on webview remounts (webview clears its copy on userSent).
    this.pendingPageNotice = null; this.pendingPageNoticeAction = undefined;
    // CR-09 — the picked element goes with this turn only, and only while the switch is on.
    this.finishAnnotationSend(annotations);
    // CGP-ART-R-006 — the preview was only for choosing; it leaves the page as the request goes.
    this.restoreStyleTweakPreview();
    const element = this.elementQueue.take(this.isCurriculumRuntimeEnabled(), text);
    // CGP-CHAT-R-011 — the attached file rides in front of the learner's text, model-only, as quoted data.
    // It is taken only here, where the model turn starts: a send turned away earlier leaves the chip
    // (host-owned; the webview never clears it on its own) and the file pending.
    const fileContext = carryFile ? this.takeFileAttachment() : null;
    const withFile = fileContext && fileAttachAllowed(profile, ChatPanelProvider.learnerClosed(this)) ? `${fileContext}\n\n${text}` : text;
    if (withFile !== text) (this.fileTurnIds ??= new Set()).add(userId);
    // A retry of a turn that carried a file does not resend it; say so instead of implying it did.
    if (!carryFile && retrySourceId !== undefined && this.fileTurnIds?.has(retrySourceId)) {
      void this.post({ type: "fileAttachment", attachment: this.pendingFileAttachment?.preview ?? null, notice: FILE_RETRY_NOTICE });
    }
    // CGP-KNOW-R-003 — the 자료 items the learner selected for this message, read in the preflight; nothing
    // else from the list. The gate is checked again on this turn's narrowed profile. A retry takes none.
    const takenMaterials = carryFile ? await this.takeMaterials(preparedMaterials, fileAttachAllowed(profile, ChatPanelProvider.learnerClosed(this))) : null;
    const materialContext = takenMaterials?.text ?? null;
    // AE-02 — which materials went with this user message (ids only, never their text), kept beside the conversation history.
    if (takenMaterials?.sent.length) await this.rememberMaterialMark(userId, takenMaterials.sent);
    const withMaterials = materialContext ? `${materialContext}\n\n${withFile}` : withFile;
    if (materialContext) (this.materialTurnIds ??= new Set()).add(userId);
    if (!carryFile && retrySourceId !== undefined && this.materialTurnIds?.has(retrySourceId)) void this.postMaterials({ notice: MATERIALS_COPY.retryNotice });
    let userTextForModel = withElementText(pageContext ? `${pageContext}\n\n${withMaterials}` : withMaterials, element);
    // CGP-ART-R-001 — one envelope for the whole batch in front of the learner's text (quoted data).
    userTextForModel = withAnnotations(userTextForModel, undefined, annotations).text;
    // cr-verify — a test run or fix request rides with the student's own sentence, model-only, while the switch is on.
    const verifyContextText = this.verifySession.takeCoachContext();
    if (verifyContextText && this.isCurriculumRuntimeEnabled()) userTextForModel = `${verifyContextText}\n\n${userTextForModel}`;
    // 2026-10-15 — the first turn in a folder "프로젝트 변경" opened reads that project's agent.md first.
    const switchBrief = await this.takeProjectSwitchBrief();
    if (switchBrief) userTextForModel = `${switchBrief}\n\n${userTextForModel}`;
    // #751 G2 — what the learner saved on this step's work surface travels with the turn (their words, labelled).
    if (profile?.lesson && turnFocus.step) {
      const step = profile.lesson.content.steps.find((x) => x.id === turnFocus.step);
      const saved = workContext(step?.title ?? turnFocus.step, this.lessonWorkFor(profile.lesson.sha256)[turnFocus.step]);
      if (saved) userTextForModel = `${saved}\n\n${userTextForModel}`;
    }
    // CGP-KNOW-R-032 — the learner's nickname rides in front of every request on a seat that offers it,
    // model-only (the history keeps the learner's own words). Read at send time, so a change applies to
    // the next request; the stored value (read with the turn's profile above) is screened again here.
    const nickname = nicknameContext(nicknameStored);
    if (nickname) userTextForModel = `${nickname}\n\n${userTextForModel}`;
    // CGP-KNOW-R-026 — the activity's memory, model-only, read now minus this task's exclusions; the count goes on the answer.
    // It never joins userTextForModel: each runtime sends it beside the learner's message (memoryContext / contextText),
    // so the Service's last-user-message record (lastUserMessageText) carries none of it.
    const memoryTurn = await this.takeMemoryContext(profile);
    // CGP-SHELL-R-019 — after three failed runs on this lesson step, one model-only observation (a count, no error text) for
    // the coach to judge whether a hint helps; never with tips off (팁 그만 보기), without a `learning` block, for an
    // instructor or on a local runtime (runFailureHint.ts). It rides beside the learner's message like memory, so neither
    // the saved conversation nor the Service's last-user-message record holds it.
    const hintSeat = hintSeatFor({
      lesson: profile?.lesson, step: turnFocus.step, activityId: profile?.activity_id ?? undefined,
      taskId: this.currentTaskStore?.()?.getView().activeTaskId ?? undefined,
      tipsOn: this.lessonTips.on(this.context.globalState?.get(LESSON_TIPS_KEY)),
      instructor: this._instructorMode.isInstructor === true, local: toolSeat.local,
    });
    const hintObservation = this.runFailures.take(hintSeat);
    // AE-41 — after a cut, the turn rebuilds its context from the confirmed goal and the kept materials, model-only.
    const rebuiltText = replay.cut ? await this.rebuiltExclusionContext(profile, replay.kept) : undefined;
    const turnContext = joinTurnContext(memoryTurn?.text, hintObservation, rebuiltText);
    const localLead = joinTurnContext(memoryTurn?.text, rebuiltText);
    // 2026-08-19 — pre-built guest worlds. When a child picks a guest they are not
    // made to wait 30–40 s for the coach to produce 5 KB: the filled-in HTML is
    // fetched from the worker, saved and shown immediately, and the coach is told
    // "it is already up — just the opening line".
    let openedWorldThisTurn = false;
    {
      const opened = await this.openPrebuiltWorldForTurn({ text, worlds: profile?.worlds, token, proxyUrl, planning: plan.planning });
      const world = opened?.world;
      {
        if (world && opened?.shown) {
          openedWorldThisTurn = true;
          // 2026-08-20 review — archived copies ('이전 세상/…') are hidden from the
          // coach's file listing (to stop "another world" contamination, #644), so even
          // when the child said "give me 초코's from before back" the coach did not
          // know the path. That one line is given only when an archive actually
          // happened this turn — a rollback request can then Read that file and
          // restore it into index.html.
          const archived = this.lastArchivedWorldFile
            ? `직전에 고치던 세상은 '${WORLD_ARCHIVE_DIR}/${this.lastArchivedWorldFile}' 로 보관해 뒀다 — ` +
              `아이가 되돌려 달라고 하면 그 파일을 Read 해서 index.html 에 되살려라. `
            : "";
          userTextForModel =
            `[Studio 안내: 아이가 ${world.emoji} ${world.guest} 세상을 골랐고, Studio 가 그 세상(문제 상태 기본값)을 ` +
            `이미 작업 폴더 index.html 에 저장하고 오른쪽 화면에 띄웠다. ${archived}코드나 파일 도구 없이 — ` +
            `${world.guest}의 첫 대사 한 줄과 "한번 해보세요" 만 짧게 말해라. 이후 바꾸기 요청부터 index.html 을 Read 하고 고쳐라.]\n\n${userTextForModel}`;
        }
      }
    }
    // #644 (2026-08-20, real device) — clearing the conversation empties only the
    // coach's memory; the world on the right-hand screen stays up. In that state, when
    // a child said "water instead of fire" the coach did not know which world it was
    // and either asked back or made a new file. Only on the first send after a clear,
    // one line about the open world is laid in front of the model input to refill that
    // memory — it is not attached to the child's bubble (the history stores the
    // original `text`). When a world was opened this turn it is skipped, because the
    // notice above already says the same thing.
    if (!openedWorldThisTurn && history.length === 0 && this.lastPrebuiltWorld) {
      const open = profile?.worlds?.find((w) => w.id === this.lastPrebuiltWorld);
      const notice = openWorldNotice(open);
      if (notice) userTextForModel = `${notice}\n\n${userTextForModel}`;
    }
    // Learning wiki: on the first coach turn of a conversation (calls of the wiki by name, answered by
    // the App, do not count), the team's summary (and, from the cohort's plan, the next session's
    // question and deck focus) is laid in front of the model input, not the student's bubble, so the
    // coach can open with the last session's test. On an empty conversation, even with an empty wiki,
    // the coach is also told to mention the wiki by name once, so students know they can call it.
    if (this.isLearningWikiEnabled()) {
      const plan = this.learningWikiPlan();
      if (firstCoachTurn(history, brainName(plan), sessionLabel(plan))) {
        const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
        const wiki = root ? loadState(wikiDir(root, plan)) : null;
        const lead = [wiki?.sessions.length ? coachContext(wiki, plan) : "", history.length === 0 ? brainIntro(plan) : ""].filter(Boolean).join("\n\n");
        if (lead) userTextForModel = `${lead}\n\n${userTextForModel}`;
      }
    }
    // #278 Phase 2 — fold any queued page screenshot into this turn's images.
    // CR-09 — a picked element's crop joins the queued page screenshot; neither replaces the other.
    const pageImage = this.pendingPageImage;
    this.pendingPageImage = null;
    let effectiveImages = turnImages(images, pageImage, element);
    // CGP-ART-R-001 — and one crop per annotation after the turn's other images.
    effectiveImages = withAnnotations('', effectiveImages, annotations).images;

    // #580 — streamId becomes the spool's turn_id, and the later spool-then-forward
    // has to be able to resend it to the worker's trace. The worker validates turn_id
    // strictly as a UUID (routes/trace.ts), so a UUID is used instead of randomId().
    const streamId = crypto.randomUUID();
    this.runFailures.begin(streamId, hintSeat);
    if (temporaryTurn) (this.temporaryStreams ??= new Set()).add(streamId);
    // CGP-KNOW-R-028 — the task this turn belongs to, for the keep switch.
    this.taskMemoryStreams ??= new Map();
    this.taskMemoryStreams.set(streamId, this.activeTaskId());
    await this.startMemoryFolderGuard(streamId);
    while (this.taskMemoryStreams.size > 64) this.taskMemoryStreams.delete(this.taskMemoryStreams.keys().next().value as string);
    if (memoryTurn) { this.memoryTurns ??= new Map(); this.memoryTurns.set(streamId, { scope: memoryTurn.scope, used: memoryTurn.used }); }
    // A5 (spec §5.2) — an orchestrator seat reads the per-request record too, whatever its effort
    // policy: the details list is where each request's agent and model are shown.
    if (token && profile && (selection?.choices.some(c=>c.effort) || orchestratorRosterFor(profile))) {
      this.effortTurn = {id:streamId,url:proxyUrl,token,scope:modelSelectionScope(profile)};
      this.effortResult = {state:'loading',requests:[]};
      void this.postConfig();
    }
    // CGP-KNOW-R-029 — a temporary turn's profile carries no `observation` (temporaryTaskProfile), so no recorder is built.
    const observation = await this.prepareObservation(proxyUrl, token, profile);
    // cr-verify — the coach's verify calls in this turn write to this turn's recorder.
    this.verifyTurnRecorder = observation?.batch.format === 'hps-observation/2' ? observation : null;
    const recordObservation = (kind: import('./nativeObservationContract').ObservationKind, value: string, extra: Partial<import('./nativeObservationContract').ObservationEvent> = {}) => {
      if (!observation) return;
      try { observation.record(streamId,kind,value,extra);this.persistObservation(observation); }
      catch { observation.markIncomplete();this.persistObservation(observation);this.nativeObservationError='관찰 기록이 불완전합니다. 이 기록으로 수행 능력을 판단하지 않습니다.'; }
    };
    recordObservation('user',text);
    const observationFiles = new Map<string,string>();
    const observationCaptures: Promise<void>[] = [];
    // CR-10 — the element capture is a browser result bound to its artifact version; its
    // bytes are stored first, and the turn's end waits for it (observationCaptures).
    // Bytes are stored only when a recorder will write the event that names them.
    const turnBlobSink = roomGuardedSink(this.crBlobSinkFor(crBytesOwner(token)), observation ? (n) => observation.hasRoom(n) : undefined);
    if (element) observationCaptures.push(recordElementCapture(recordObservation, `pick-${crypto.randomUUID()}`, element, turnBlobSink));
    observationCaptures.push(...recordAnnotations(recordObservation, recordElementCapture, streamId, annotations, turnBlobSink));
    const messageId = randomId();
    const accuracyScope = this.turnRequestScope();
    const ctrl = new AbortController();
    this.activeStreams.set(streamId, ctrl);
    this.finishNotifier.release(); // a new turn is sent from the chat: the learner has seen it
    this.setPageAsk(null);
    this.syncCoachEditing();

    responseStarted(streamId);
    // Kept before it is announced, so a history post racing this turn already carries the mark.
    if (stepMark && !temporaryTurn) await this.rememberStepMark(userId, stepMark);
    void this.post({ type: "streamStart", streamId, messageId, userMessageId: userId, ...(stepMark ? { lessonStep: stepMark } : {}) });
    this.rememberAnswerTurn(messageId, streamId);
    // #503 — this turn's single timeline. It runs the same reducer as the webview, so
    // the history keeps exactly the on-screen order.
    this.turnTimelines.set(streamId, timelineStart(emptyTimeline(), messageId, Date.now()));

    // #421 — leave a pasted image in the work folder as a file, and lay its path onto
    // this turn's model input. Without saving it the coach has nothing to point
    // `<img src>` at, and it hands the job back to the participant with "could you
    // save it as a file?" (2026-07-24, a live class).
    //
    // Only `images` is saved — `pageImage` (#278 "이 페이지를 코치에게") is a browser
    // capture, not material the participant attached in order to keep it, and saving
    // it would fill the work folder with files the participant never asked for.
    const savedImages = {note:preparedAttachments.pastedPaths.length ? pastedImageNote(preparedAttachments.pastedPaths, this.resolveCoachCwd()!) : "",relPaths:preparedAttachments.pastedPaths};
    if (savedImages.note) userTextForModel = `${userTextForModel}\n\n${savedImages.note}`;
    // D-028 — photos attached as files move into images/ now, and the message carries their
    // paths. The same lines go into the saved history, so later turns can still name them.
    const attachedNote = attachedImagesNote(preparedAttachments.relPaths);
    for (const id of preparedAttachments.stageIds) { this.imageStaging?.discard(id); this.nativePhotos?.delete(id); }
    if (attachedNote) void this.post({ type:"attachedImagesSaved",note:attachedNote });
    if (attachedNote) userTextForModel = `${userTextForModel}\n\n${attachedNote}`;
    this.recordLearnerUploads(savedImages.relPaths ?? [], attachedNote);
    if (plan.planning && !conversationOnly) userTextForModel = planFirstTurnText(userTextForModel);
    // REQ-QUEST-ASK (#4283) — the intake line for this turn. The question cap is the host's (questIntake.ts afterReply):
    // the line only tells the coach how many questions are left.
    const questTask = this.planTaskKey();
    const questGuide = mode === 'auto' && !plan.planning && !conversationOnly && !carriesAnnotations
      ? this.questIntake.beginTurn(questTask, text, { ...this.questIntakeEligible(profile), firstTurn: history.length === 0, fresh: retrySourceId === undefined && !editOf, edited: !!editOf })
      : null;
    if (questGuide) userTextForModel = `${userTextForModel}\n\n${questGuide}`;
    const historyText = [text, savedImages.note, attachedNote].filter(Boolean).join("\n\n");
    const requestSnapshot = this.turnRequests.get(userId);
    if (requestSnapshot) requestSnapshot.message.content = historyText;
    // File attachments carry bytes on their first turn. A later explicit reference
    // re-reads this activity's files, so edits/deletions never resurrect old pixels.
    // HP-d89934a3 — an activity without image_paste takes photos as files only (D-028): the coach gets the
    // [첨부한 사진] paths and nothing is re-read as model images, so no "[참고 이미지 확인 실패]" line is drawn.
    const imageReading = profile?.input?.image_paste === true;
    const currentPaths = imageReading ? imagePathsFromNotes(attachedNote) : [];
    const priorReference = !imageReading || currentPaths.length || images?.length
      ? { requested: false, paths: [] as string[] }
      : selectReferencedImagePaths(text, history);
    const referencePaths = [...currentPaths, ...priorReference.paths];
    const referenceRoot = this.resolveCoachCwd();
    const referenceRead = referenceRoot
      ? readWorkspaceReferenceImages({ cwd: referenceRoot, paths: referencePaths, allowed: imageReading })
      : { images: [], assets: [], failures: referencePaths.map(p => ({ path: p, reason: "작업 폴더를 먼저 열어 주세요." })) };
    if (referenceRead.images.length) effectiveImages = [...(effectiveImages ?? []), ...referenceRead.images];
    if (referenceRead.assets.length) {
      userTextForModel += `\n\n[이번 요청에서 실제 읽은 참고 이미지]\n${referenceRead.assets.map(a => `${a.path} · ${a.mime} · sha256:${a.sha256}`).join("\n")}`;
    }
    const referenceFailure = referenceImageFailuresNote(referenceRead.failures, priorReference.requested && !priorReference.paths.length);
    if (referenceFailure) {
      userTextForModel += `\n\n${referenceFailure}`;
      this.postToolLog(streamId, { id: randomId(), icon: "⚠️", label: referenceFailure, state: "error" });
    }

    const generalBrowserRequest = isGeneralBrowserOpenRequest(text);
    let assistantText = "";
    // REQ-D2: auto-reveal as soon as a renderable HTML block completes in
    // the stream, NOT waiting for streamEnd. The block closes (```) often
    // arrives many seconds before the assistant's trailing prose. Showing
    // the game in that window is the strongest Taste "감탄" moment.
    let revealed = false;
    // #364 (Jay review) — the LAST html we attempted to reveal. On a blocked
    // reveal we reset `revealed` so a corrected block can retry, but without
    // this every subsequent delta re-extracts the SAME still-broken html and
    // re-surfaces a fresh toolLog warning (new randomId each chunk → warning
    // spam, no UI dedup). Retry ONLY when the extracted html actually changed.
    let lastAttemptedHtml = "";
    // REQ-STUDIO-ARTIFACT-PROVENANCE — reveal writes still in flight; the post-turn scan waits for them.
    const pendingReveals: Promise<unknown>[] = [];
    // UX W8 — mid-stream only a full document reveals: a js block that completes before an html fragment
    // behind it would otherwise save a page; the finished answer (`final`) may wrap a lone js block.
    const tryReveal = (text: string, final = false, quietPiece = false) => {
      if (generalBrowserRequest || revealed || plan.planning) return;
      const html = extractRenderableHtml(text, { wrapJs: final });
      if (!html) return;
      if (html === lastAttemptedHtml) return; // unchanged → don't re-warn
      lastAttemptedHtml = html;
      revealed = true; // optimistic — stop later chunks from re-revealing
      // The page is saved for the learner's 미리보기 press; no tab opens by itself (openPreview: false).
      pendingReveals.push(this.revealBuilt(html, { streamId, artifactSource: "assistant_response", openPreview: false, quietPiece }).then((ok) => {
        // #359 — a blocked (still-broken after repair) build didn't ship;
        // let a later, CORRECTED (different) HTML block in the same stream try.
        if (!ok) revealed = false;
      }).catch(() => undefined));
    };
    // #173 — accumulate citations across the stream so they persist to history.
    const assistantCitations: import("./protocol").Citation[] = [];
    const webActivity = new WebSearchActivity();
    // CGP-ART-R-020 — this turn's "AI가 한 일" entries, bound to the task and activity it started in.
    this.taskActivity.begin(streamId, { signal: ctrl.signal, cwd: this.resolveCoachCwd(), activityId: activityConnections(this.context)?.scope, taskId: this.currentTaskStore?.()?.getView().activeTaskId ?? undefined });
    // Freeze the visible conversation at cancellation. Runtime callbacks may settle
    // later; neither those bytes nor a later task belong to this interrupted turn.
    let interruptedItems: ChatMessage[] | undefined;
    let failedPartial = false;
    let runtimeSettled = false;
    // #4810 — the runtime download question of this turn ended with no answer (its window or the app closed).
    let downloadQuestionClosed = false;
    const captureInterrupted = () => {
      interruptedItems = this.finishTurnItems(streamId, messageId, assistantText, assistantCitations, effectiveCoachName);
      // CGP-KNOW-R-026 — a stopped or failed turn whose request carried memory: its partial answer gets the count.
      void this.rememberMemoryTurn(streamId, interruptedItems);
    };
    if (ctrl.signal.aborted) captureInterrupted();
    else ctrl.signal.addEventListener('abort', captureInterrupted, { once: true });

    // #580 — this turn's spool recording state. spoolRuntime is the runtime that
    // **actually ran**, reflecting an SDK→proxy fallback — quantifying the cause of a
    // turn with no usage requires the recorded runtime to match reality (no silent
    // caps).
    let spoolRuntime: "proxy" | "agent-sdk" | null = null;
    let spoolStatus: "ok" | "error" = "ok";
    let spoolErrorKind: string | undefined;
    // A safety stop ends the turn without a fault: the class board and the finish notice read it like a stop by a person.
    let safetyStop = false;
    let stopped: { message: StoppedMessage; shownAttemptId?: string } | undefined;
    // Why a holder: TS's CFA cannot see the reassignment inside the callback, so a
    // plain let is narrowed to null by the time finally runs.
    let opsSdkFallback = false;
    let opsFailure: { status?: number; code?: string; requestId?: string } = {};
    const sdkTurnTotal: {
      current: { usage: Record<string, unknown>; totalCostUsd: number | null } | null;
    } = { current: null };
    // AE-15 / CGP-ART-R-002 — the work folder as it was before this turn; the review bar compares against it.
    // CGP-KNOW-R-029 — a temporary turn takes no restore point (a copy of the work folder under globalStorage, keyed by
    // the task). It is chat only, so there is nothing of it to undo.
    const turnRestorePoint = temporaryTurn ? null : await this.beginTurnRestore(streamId);
    // REQ-STUDIO-DELEGATION-ROW — rows this turn left open are closed at its end (stop excepted).
    let delegations: DelegationTracker | null = null;
    const closeDelegations = (reason: string) => {
      for (const r of delegations?.takeOpen() ?? []) {
        this.postToolLog(streamId, { id: r.lineId, icon: DELEGATION_ICON, label: delegationResultLabel(r.header, undefined, { isError: true, reason }), state: "error" });
      }
    };
    try {
      if (effectiveImages?.length && profile?.input?.image_paste !== true) {
        throw new Error("이 활동은 이미지 분석을 허용하지 않아요.");
      }
      const instructionRoot = this.resolveCoachCwd();
      if (instructionRoot) {
        // The same user-turn content reaches SDK and proxy. Server-owned system
        // prompts, tool grants and curriculum metadata remain authoritative.
        const selected = await this.externalInstructionsClosed(profile) ? { text: "", provenance: [] } : await selectedExternalInstructions(this.context, instructionRoot);
        userTextForModel += await selectedImageEditContext(this.context, instructionRoot, text);
        if (selected.text) {
          userTextForModel += `\n\n${selected.text}`;
          this.postToolLog(streamId, { id: randomId(), icon: "📖", label: selected.provenance.map(s => `${s.name} · ${s.revision.slice(0, 12)}`).join(" · "), state: "done" });
        }
      }
      // #282 Phase 1 — route to the Agent SDK coach behind the flag. Default
      // "proxy" keeps the exact existing single-turn behavior; "agent-sdk"
      // runs runSdkCoach with the SAME callbacks so nothing downstream changes.
      // #371 — the cohort profile can request "agent-sdk" (worker already
      // force-pinned minors to "proxy"), OR the machine-scoped setting can
      // select it. Either opts in; the SDK path still gates every tool via
      // canUseTool and strips minor tools. Belt-and-suspenders: never honor a
      // profile agent-sdk request for a minor_cohort, even if the worker
      // somehow sent one.
      // The decision is owned by resolveCoachRuntime (chatPanelHelpers) — it was
      // pulled out as a pure function while fixing the asymmetry where the minor check
      // was missing from the setting path alone. Unit test, with controls:
      // test/coach-runtime.smoke.mjs
      // #580 — record the raw question plus the runtime this turn is headed for into
      // the spool. The identity comes from the token payload (u·c·p); with no token it
      // is recorded without an identity (the call below fails anyway and lands as
      // turn_end(status:error)).
      spoolRuntime = runtime;
      this.spool?.noteIdentity(spoolIdentityFromToken(token));
      this.spool?.recordPrompt({
        turnId: streamId,
        runtime,
        text,
        imagesCount: effectiveImages?.length ?? 0,
        model, // #1298 — record which model this turn ran on
        ...(instructorPromptRefs?.length ? { instructorPromptRefs } : {}),
      });
      const onRefusal = modelRefusalNotifier(ctrl.signal, () => runtimeSettled, () => {
        void this.post({ type: "streamRefusal", streamId });
      });
      const onDelta = (delta: string) => {
        if (ctrl.signal.aborted || runtimeSettled) return;
        if (pendingShown) clearPending();
        assistantText += delta;
        const t = this.turnTimelines.get(streamId);
        if (t) this.turnTimelines.set(streamId, timelineDelta(t, delta, Date.now()));
        void this.post({ type: "streamChunk", streamId, delta });
        // Cheap check; extractRenderableHtml regex returns null fast on
        // most chunks (no fence/doctype present yet).
        tryReveal(assistantText);
      };
      const onCitations = (cites: import("./protocol").Citation[]) => {
        if (ctrl.signal.aborted || runtimeSettled) return;
        for (const c of cites) assistantCitations.push(c);
        void this.post({ type: "streamCitations", streamId, citations: cites });
      };
      // SX-59 / SX-43 — no capability score, grade or badge appears on the working
      // screen. The worker still sends the `asset_score` SSE chunk so the parser has
      // to keep reading it, but the host **throws it away.** The status-bar sink
      // (`assetStatusBar.ts`) and the webview message (`streamAssetScore`) disappeared
      // in this commit.
      // Stopping the chunk itself is a separate Service change (design §디자인 시스템).
      // Why the callback is left as a no-op instead of removed: it is required by
      // `sdkCoach.ts`'s option type, and the `sdk-surface-drift` smoke locks that
      // surface.
      const onAssetScore = (_assetScore: import("./protocol").AssetScoreChunk) => {};
      // #414 — the SDK coach's real work, rendered through the same toolLog
      // lines the browser loop already uses. Deliberately NOT translated: the
      // model thinks in English and the tool names are the SDK's own, and a
      // Korean paraphrase of "Write(index.html)" would be a worse signal than
      // the thing itself. Shape follows Claude Code — one truncated line per
      // action (the CSS ellipsizes), plus a live token counter while thinking.
      let thinkingIndex = 0;
      // The webview replaces an entry wholesale by id, so a tool_result has to
      // re-send the label the tool_use showed — keep it per stream.
      const toolLabels = new Map<string, string>();
      // #2788 — what the learner reads for each call (learnerToolLine); toolLabels stays the raw record.
      const shownLabels = new Map<string, { icon: string; label: string }>();
      const shellRows = new Map<string, import("./shellPresentation").ShellPresentation>();
      const toolLineIds = new Map<string, string>();
      const funnelTools = new Map<string, ToolResultKind>();
      // The "building the next action" notice line (the silent stretch between a tool
      // result and the next call).
      let pendingShown = false;
      const PENDING_ID = `pending-${streamId}`;
      // D-027 — a "summary" cohort gets one Korean line per stretch of work in place of a line
      // per tool call (toolActivity.ts). The pending line below becomes that line.
      const work = toolActivityMode(profile) === "summary"
        ? new WorkLine(PENDING_ID, (entry) => this.postToolLog(streamId, entry))
        : null;
      // REQ-STUDIO-DELEGATION-ROW — a Task/Agent call draws one row bound to this stream; its
      // helper's calls group under it. A summary cohort (D-027) gets no row: its line stays as is.
      const tracker = new DelegationTracker(streamId, { rows: !work });
      // REQ-STUDIO-LONG-STEP-HINT — when each detailed tool line's clock starts (at its approval).
      const stepLines = new StepLines();
      const deniedCalls = new Map<string, DenialNotice>();
      // #3594 — one denial card for an approval that timed out or that the learner refused (one per tool call).
      const approvalDenialCard = (a: { id: string; denialSource?: unknown; denialDetail?: unknown }) => {
        const denial = denialNotice(a.denialSource, this.getSeatAudience() === 'classroom', a.denialDetail);
        deniedCalls.set(a.id, denial);
        tracker.settle(a.id);
        this.postToolLog(streamId, { id: toolLineIds.get(a.id) ?? a.id, icon: '🔒', label: '', state: 'error', denial, kind: 'tool' });
      };
      // #3221 — file-tool calls of this turn, so only their EPERM reads as macOS privacy (a shell's EPERM can be `kill`).
      const fileToolCalls = new Set<string>();
      delegations = tracker;
      // Between a tool result and the next tool call the stream is completely silent
      // (a call only arrives once complete, in one lump). On a real device that stretch
      // was 3 minutes and the last line was `Read ✓`, so children and adults alike
      // misread it as "still reading". That stretch is filled with one live line.
      const showPending = () => {
        if (work) {
          pendingShown = true;
          work.show(NEXT_STEP_PHRASE);
          return;
        }
        if (pendingShown) return;
        pendingShown = true;
        this.postToolLog(streamId, { id: PENDING_ID, icon: "…", label: "다음 단계를 준비하는 중…", state: "running" });
      };
      // Has a write tool **succeeded** during this turn? It is the only evidence for
      // writing "고쳤어요" when the notice line closes — without it, it becomes a lie
      // told to the child (R0).
      let wroteOk = false;
      const writeToolIds = new Set<string>();
      const clearPending = () => {
        const wasShown = pendingShown;
        // Reset first: a close that throws must not be retried by the next clearPending.
        pendingShown = false;
        closePendingLine({
          pendingShown: wasShown,
          wroteOk,
          work,
          postToolLog: (entry) => this.postToolLog(streamId, { id: PENDING_ID, ...entry }),
        });
      };
      // CR-10 — SDK tool ids of the delegated browser tools whose results carry an observation.
      this.crSdkResults.reset(turnBlobSink);
      this.mcpBrowser?.crNewTurn();
      const onActivity = (a: import("./sdkCoachHelpers").SdkActivity) => {
        webActivity.observe(a);
        // #3427 — a shell step on a tracked turn: its changes are not in the restore point.
        if (a.kind === 'approval' && a.allowed && (a.name === 'Bash' || a.name === 'PowerShell')) this.turnWriteTrackers?.get(streamId)?.noteShell();
        if (a.kind === 'tool_use') this.noteTaskActivity(streamId, { kind: 'use', id: a.id, name: a.name, input: a.input });
        else if (a.kind === 'approval' && !a.allowed) this.noteTaskActivity(streamId, { kind: 'deny', id: a.id });
        else if (a.kind === 'tool_result') this.noteTaskActivity(streamId, { kind: 'result', id: a.id, isError: a.isError });
        // studio-funnel-events — first write/edit/preview/publish result (kind + ok only).
        if (a.kind==='tool_use') { const k = funnelToolKind(a.name); if (k) funnelTools.set(a.id, k); }
        if (a.kind==='tool_use' && FILE_TOOL_NAMES.has(a.name)) fileToolCalls.add(a.id);
        if (a.kind==='tool_result' && funnelTools.has(a.id)) { this.funnel.emit({ type: "trial_tool_result", kind: funnelTools.get(a.id), ok: !a.isError }); funnelTools.delete(a.id); }
        if (a.kind==='tool_use') this.crSdkResults.onToolUse(a.id, a.name, this.isCurriculumRuntimeEnabled());
        if (observation && (a.kind==='tool_use' || a.kind==='approval')) {
          try { observation.toolRequest(streamId,a.id,`${a.name}(${summarizeToolInput(a.name,a.input,300,this.resolveCoachCwd())})`); this.persistObservation(observation); }
          catch { observation.markIncomplete();this.persistObservation(observation);this.nativeObservationError='도구 요청 기록이 불완전합니다.'; }
          const file=(a.input as {file_path?:unknown})?.file_path;
          if (['Write','Edit','MultiEdit'].includes(a.name) && typeof file==='string') {
            const absolute=path.resolve(this.resolveCoachCwd()??'',file);
            if (isInsideWorkspace(absolute)) observationFiles.set(a.id,absolute);
          }
        }
        if (a.kind==='approval') recordObservation('approval',a.denialSource==='timeout'?'승인 창을 시간 안에 고르지 않아 실행하지 않았습니다.':a.actor==='user'?'사용자가 승인 창에서 선택했습니다.':'런타임 정책이 처리했습니다.',{tool_id:a.id,actor:a.actor,outcome:a.allowed?'allowed':'denied'});
        if (a.kind==='tool_result') {
          const recordDefault = () => recordObservation('tool_result',a.isError?(a.reason??'도구 실패'):(toolLabels.get(a.id)??'도구 실행 완료'),{tool_id:a.id,outcome:a.isError?'error':'success'});
          const crResult = this.crSdkResults.onToolResult(a.id, a.isError);
          if (crResult) observationCaptures.push(crResult.then((r) => recordObservation('tool_result', r.text, { ...r.refs, tool_id: a.id, outcome: 'success' }), recordDefault));
          else recordDefault();
        }
        if (a.kind==='tool_result' && !a.isError && observationFiles.has(a.id)) {
          const file=observationFiles.get(a.id)!, toolId=a.id;
          observationCaptures.push((async()=>{
            try {
              if(!vscode.workspace.workspaceFolders?.length||!isInsideWorkspace(file))throw Error('artifact_outside_workspace');
              const stat=await fs.promises.stat(file);
              const name=path.relative(this.resolveCoachCwd() ?? vscode.workspace.workspaceFolders[0].uri.fsPath,file).split(path.sep).join('/');
              // An omitted file leaves its own record (name, size, reason) and is not a gap in the round; its content is never read.
              if(stat.size>FILE_COPY_LIMIT_BYTES) {const rec=omittedRecord(name,stat.size);recordObservation('tool_result',omissionText(rec),{tool_id:toolId,outcome:'success',file_record:rec} as never);return;}
              const bytes=await fs.promises.readFile(file);
              recordObservation('artifact',artifactText(name,bytes.toString('utf8'),OBSERVATION_TEXT_LIMIT),{sha256:createHash('sha256').update(bytes).digest('hex'),file_record:capturedRecord(name,stat.size)} as never);
            }catch {if(observation){observation.markIncomplete();this.persistObservation(observation);}this.nativeObservationError='산출물 사본을 확인하지 못했습니다.';}
          })());
        }
        const log = (id: string, icon: string, label: string, state: "running" | "done" | "error", kind?: "tool") =>
          // #503 — a.at: the SDK's own timestamp as it sent it. It becomes the persisted line's createdAt.
          // `kind: "tool"` only from the tool_use / tool_result cases below, never thinking (the status line reads it).
          this.postToolLog(streamId, { id, icon, label, state, ...(shellRows.has(id) ? { shell: shellRows.get(id) } : {}), ...(a.at ? { at: a.at } : {}), ...(kind ? { kind } : {}) });
        switch (a.kind) {
          case "thinking_tokens":
            if (work) {
              pendingShown = true;
              work.show(THINKING_PHRASE);
              break;
            }
            // One entry that ticks in place; the completed block replaces it.
            log(`think-${thinkingIndex}`, "💭", `응답 준비 중 · ${a.tokens} 토큰`, "running");
            break;
          case "thinking":
            // D-027 — a summary cohort sees that the coach is thinking, not what it thinks.
            if (work) {
              pendingShown = true;
              work.show(THINKING_PHRASE);
              break;
            }
            // 2026-08-20 — thinking is also "doing something". A child's inner
            // thoughts are hidden (below), so without this line the screen goes
            // completely quiet — 3 minutes of silence after Read ✓ on a real device.
            showPending();
            // 2026-08-19 — a child cohort is not shown the coach's inner thoughts (the
            // English original) as they are. "The user wants me to display the HTML
            // file…" came up verbatim on a child's screen (real device, the guest
            // worlds). The adult track (#414) is unchanged.
            if (profile?.minor_cohort === true) break;
            log(`think-${thinkingIndex}`, "💭", a.text, "done");
            thinkingIndex += 1;
            break;
          case "tool_use": {
            // Pass the workspace root so the path is shown relative to it. Leaving
            // only the filename makes "normal · relative path refused · outside the
            // workspace" all read as the same characters.
            const line = tracker.lineFor(a);
            toolLineIds.set(a.id, line.lineId);
            const shell = shellPresentation(a.name, a.input, !!work);
            if (shell) shellRows.set(line.lineId, shell);
            // A helper's call lands inside its row, so the main flow's notice line stays as it is.
            if (!work && line.kind !== "child") clearPending();
            // The raw `name(summary)` stays the observation record; the learner reads plain Korean (#2788).
            const rawLabel = `${a.name}(${summarizeToolInput(a.name, a.input, 60, this.resolveCoachCwd(), { urlHostOnly: true })})`;
            toolLabels.set(a.id, rawLabel);
            const shown = learnerToolLine(a.name, a.input, this.resolveCoachCwd());
            shownLabels.set(a.id, shown);
            const label = shown.label;
            // 2026-08-19 — when the SDK coach saves a .html with Write/Edit, that
            // result has to appear on screen. Before, only the chat's ```html fence
            // opened the preview, so on a turn where the coach fixed the file with a
            // tool the screen did not change even as it said "다 됐어요", and the coach
            // drifted into "press ▶ Run / open 127.0.0.1:<port>" (2026-08-19, real
            // device, guest worlds T1). Remember which file is being written.
            {
              const isWrite = (WRITE_TOOL_NAMES as readonly string[]).includes(a.name);
              // The "고쳤어요" verdict counts **every write tool** — editing engine.js or any
              // other file is still editing.
              if (isWrite) writeToolIds.add(a.id);
            }
            if (line.kind === "row") {
              const header = delegationHeader(a.input, this.resolveCoachCwd());
              tracker.setHeader(a.id, header);
              log(line.lineId, DELEGATION_ICON, header, "running", "tool");
              // REQ-STUDIO-LONG-STEP-HINT — no clock yet; it starts at the approval (case "approval").
              const started = stepLines.begin(a.id, { lineId: line.lineId, icon: DELEGATION_ICON, label: header, ...(a.at ? { at: a.at } : {}) }, workPhrase(a.name, a.input).label);
              if (started) this.postToolLog(streamId, { ...started, ...(shellRows.has(started.id) ? { shell: shellRows.get(started.id) } : {}) });
            } else if (work && shell) {
              // REQ-CGP-AGENT-60 — a summary seat still shows each shell row (collapsed), with its purpose.
              log(line.lineId, shown.icon, label, "running", "tool");
              const started = stepLines.begin(a.id, { lineId: line.lineId, icon: shown.icon, label, ...(a.at ? { at: a.at } : {}) }, workPhrase(a.name, a.input).label);
              if (started) this.postToolLog(streamId, { ...started, shell });
            } else if (work) {
              pendingShown = true;
              work.show(workPhrase(a.name, a.input));
            } else if (line.kind === "child") {
              // A helper's own call sits inside its row; the row is the step the hint times.
              log(line.lineId, shown.icon, label, "running", "tool");
            } else {
              log(line.lineId, shown.icon, label, "running", "tool");
              // The words come from the tool name (workPhrase), never from `label`.
              const started = stepLines.begin(a.id, { lineId: line.lineId, icon: shown.icon, label, ...(a.at ? { at: a.at } : {}) }, workPhrase(a.name, a.input).label);
              if (started) this.postToolLog(streamId, { ...started, ...(shellRows.has(started.id) ? { shell: shellRows.get(started.id) } : {}) });
            }
            break;
          }
          case "approval": {
            // REQ-STUDIO-LONG-STEP-HINT — every call passes canUseTool, which reports here once the
            // learner (modal) or the policy decided. The step's clock starts now, so time spent on
            // the approve/deny modal ("승인 기다리는 중") is never counted as running time.
            if (!a.allowed) {
              stepLines.end(a.id);
              if (a.actor === 'policy' || a.denialSource === 'declined') approvalDenialCard(a);
              break;
            }
            const startedAt = Date.now();
            if (work) {
              pendingShown = true;
              work.startStep(a.id, workPhrase(a.name, a.input), startedAt);
              break;
            }
            const started = stepLines.approved(a.id, startedAt);
            if (started) this.postToolLog(streamId, { ...started, ...(shellRows.has(started.id) ? { shell: shellRows.get(started.id) } : {}) });
            break;
          }
          case "tool_result": {
            stepLines.end(a.id);
            work?.endStep(a.id);
            const line = tracker.lineFor(a);
            // A denial is evidence even in summary mode. Runtime errors use unknown, never a guessed source.
            if (a.isError || deniedCalls.has(a.id)) {
              // #3221 — a file tool that macOS's privacy setting refused says so, with a button to that setting.
              const denial = deniedCalls.get(a.id) ?? (fileToolCalls.has(a.id) && macPrivacyBlocked(a.reason, process.platform)
                ? denialNotice('runtime', this.getSeatAudience() === 'classroom', 'macos_privacy')
                : denialNotice(taggedDenialSource(a.reason), this.getSeatAudience() === 'classroom'));
              deniedCalls.set(a.id, denial);
              tracker.settle(a.id);
              this.postToolLog(streamId, { id: line.lineId, icon: '🔒', label: '', state: 'error', denial, kind: 'tool' });
              break;
            }
            // A backgrounded helper's result is the SDK's placeholder, never its answer: the row
            // stays open and the turn's end closes it as 실패 (NO_ANSWER_REASON).
            if (line.kind === "row") {
              if (!a.launched) {
                tracker.settle(a.id);
                log(
                  line.lineId,
                  DELEGATION_ICON,
                  delegationResultLabel(tracker.header(a.id), a.content, { isError: a.isError, reason: a.reason, workspaceRoot: this.resolveCoachCwd() }),
                  a.isError ? "error" : "done",
                  "tool",
                );
              }
            }
            // A failure leaves a mark in the label — an icon alone disappears once the
            // scroll passes it. In real use a Write failure was missed and
            // "저장됐습니다" was believed as it stood (2026-07-26).
            // D-027 — a summary cohort gets no per-call line, failures included: the coach
            // retries on its own, and the turn's own text has to say what did not work (R0).
            else if (!work) log(
              line.lineId,
              shownLabels.get(a.id)?.icon ?? UNKNOWN_TOOL_LINE.icon,
              a.isError
                ? `${shownLabels.get(a.id)?.label ?? UNKNOWN_TOOL_LINE.label} — 실패${a.reason ? `: ${a.reason}` : ""}`
                : (shownLabels.get(a.id)?.label ?? UNKNOWN_TOOL_LINE.label),
              a.isError ? "error" : "done",
              "tool",
            );
            // REQ-CGP-AGENT-60 — a summary seat's shell row still settles (errors were settled above).
            else if (shellRows.has(line.lineId)) log(line.lineId, shownLabels.get(a.id)?.icon ?? UNKNOWN_TOOL_LINE.icon, shownLabels.get(a.id)?.label ?? UNKNOWN_TOOL_LINE.label, "done", "tool");
            // Only a **successful** write tool establishes the evidence for "it was
            // fixed". On a failure, or when it was never a write in the first place,
            // the notice line closes with "생각했어요".
            if (!a.isError && writeToolIds.has(a.id)) wroteOk = true;
            // A written page never opens a preview by itself: the learner presses 미리보기 on the turn's page card.
            if (work || line.kind !== "child") showPending();
            break;
          }
          case "compaction":
            // REQ-STUDIO-CONTEXT-TRIM-MARKER — earlier context was summarized in this turn. One line
            // per turn (the id is the turn's), drawn as a quiet note; summary cohorts get it too. As a
            // tool line it is kept in the timeline and modelHistory never sends it.
            this.postToolLog(streamId, { id: compactionLineId(streamId), icon: "", label: CONTEXT_COMPACT_NOTE, state: "done", ...(a.at ? { at: a.at } : {}) });
            break;
        }
      };
      // The non-SDK runtime: the agentic browser loop when the cohort opted
      // into browser_control (copyclone opens the reference URL / re-checks the
      // live preview), else the plain single-turn proxy. #371 — the SDK path's
      // SdkUnavailableError fallback MUST route here too; falling back to a bare
      // runProxy() drops the browser loop, so the coach only *narrates* "브라우저
      // 열게요" and never opens it (regression from the #380 SDK-runtime flip).
      // #897 H-13 — the context for comparing the model requested against the model
      // that answered. **Passing the source along is the point**: a model the student
      // picked themselves being changed and a lesson default or a legacy alias being
      // resolved on the server are different events, and warning about the latter too
      // means normal behaviour raises a warning every turn and buries the real
      // substitution. Both proxy paths (ordinary send, browser loop) use the same
      // value.
      const modelEcho: ModelEchoContext = {
        requestedAlias: model,
        source: !selection ? 'unknown'
          : profile && savedModel?.scope === modelSelectionScope(profile) ? 'explicit'
          : selection.source === 'lesson' ? 'course_default' : 'legacy_alias',
        choices: selection?.choices ?? [],
        seatProvider: selection?.provider ?? null,
      };
      const runProxyRuntime = async () => {
        if (profile?.browser_control?.enabled) {
          await this.runBrowserLoop({
            planGate: plan.gate,
            generalBrowserRequest,
            modelEcho,
            proxyUrl,
            model,
            effort,
            fundingSource,
            lessonBinding: bindingKey,
            lessonStep: turnFocus.step,
            helpMode: turnFocus.helpMode,

            token,
            history: modelLines,
            userText: userTextForModel,
            ...(turnContext ? { contextText: turnContext } : {}),
            images: effectiveImages,
            signal: ctrl.signal,
            streamId,
            coachName: effectiveCoachName,
            coachPersonality: effectiveCoachPersonality,
            onDelta,
            onRefusal,
            onCitations,
            recordObservation,
            blobSink: turnBlobSink,
            trackObservation: (q) => observationCaptures.push(q),
          });
        } else {
          await runProxy();
        }
      };
      const runProxy = () =>
        proxyChat({
          proxyUrl,
          model,
          effort,
          turnId: streamId,
            fundingSource,
          lessonBinding: bindingKey,
          lessonStep: turnFocus.step,
          helpMode: turnFocus.helpMode,

          token,
          history: modelLines,
          userText: userTextForModel,
          ...(turnContext ? { contextText: turnContext } : {}),
          images: effectiveImages,
          signal: ctrl.signal,
          coachName: effectiveCoachName,
          coachPersonality: effectiveCoachPersonality,
          audience: profileAudience(this.cachedProfile),
          // #507 — send the address of the live server that is up on every turn.
          // Omitted when there is none: the worker then says "it is not up yet + do
          // not guess the port" on our behalf.
          previewUrl: this.liveServer.currentUrl(),
          onDelta,
          // A long message goes out in parts; tell the student what was split.
          // It is a line beside the answer: not in assistantText, the saved turn or the next request's history.
          onNotice: (notice) => {
            if (ctrl.signal.aborted || runtimeSettled) return;
            void this.post({ type: "toolLog", streamId, id: randomId(), icon: "📏", label: notice, state: "done" });
          },
          onRefusal,
          onCitations,
          onAssetScore,
          // #580 — the usage of one request (the worker's hps_usage / the upstream
          // usage chunk).
          // #897 H-13 — when that usage's `model` differs from the request, say so to
          // the student. Passing the source along is the point: a model the student
          // **picked themselves** being changed and a lesson default or a legacy alias
          // being resolved on the server are different events, and warning about the
          // latter too means normal behaviour raises a warning every turn and buries
          // the real substitution.
          onUsage: this.proxyUsageRecorder(streamId, modelEcho, onDelta),
        });
      // #749 — a seat runs only one coach turn at a time. The lock has to be
      // **outside** the runtime: it started inside `runSdkCoach`, which left every
      // proxy cohort unprotected, and when the SDK dropped out with
      // `SdkUnavailableError` the lock was released first and then the fallback ran —
      // so **the duplicate turn it was meant to block ran on the other runtime**.
      // Taking it here puts both paths and the fallback inside one fence.
      //
      // The seat key is derived from the token and the profile (only a hash of the
      // token is used). With no token it is blocked below anyway, so the lock is left
      // best-effort.
      await lowDiskCheck;
      await withCoachSeatLock(coachSeatKeyFor({ token: token ?? undefined, profile: profile ?? undefined }), async () => {
      // #3608 — a learner turn never reads the release runner; an instructor turn re-checks a gate closed for no CLI or a failed login.
      if (this._instructorMode.isInstructor === true && shouldRecheckRelease(this.releaseGateReason)) await refreshReleaseGate(this as unknown as ReleaseGateHost, this.releaseGateInputs.isInstructor, this.releaseGateInputs.panelMode, true);
      const local = localRuntimeConfig(vscode.env.appName, proxyUrl) ?? instructorLocalRuntime(this._instructorMode.isInstructor === true, this.releaseRuntime) ?? (rehearsalSubscription ? await this.learnerRehearsalLocal(rehearsalSubscription) : null);
      // D2/D8: a store skill is composed by the Service on /v1/messages only, never on a local, instructor or proxy runtime.
      if (this.storeRunFor(this.currentTaskStore?.()?.getView().activeTaskId) && (local || this._instructorMode.isInstructor === true || runtime !== "agent-sdk")) throw new Error(STORE_RUN_NEEDS_SERVICE);
      if (local) {
        if (!profile) throw new Error(profileNotReadyNotice(this.coachDisplayName()));
        if (effectiveImages?.length) throw new Error('로컬 개발 연결의 이미지 입력은 아직 지원하지 않습니다. 텍스트로 요청하세요.');
        const cwd=this.resolveCoachCwd();
        if(!cwd) throw new Error('개발 작업 폴더를 먼저 여세요.');
        const emailAutomationHost = profile.automations?.enabled ? await this.emailAutomationHost?.() : undefined;
        // #4501 — what the subscription turn upload needs: whether text came back, and the tool names (never inputs).
        // #4547 — the offered names come from the turn's tool list (runLocalCoach reports them; plan-first: none).
        // The offered list stays undefined until the runtime reports it: an unknown list is not sent (offeredField).
        const rehearsalFacts = { answered: false, toolNames: [] as string[], offeredNames: undefined as string[] | undefined };
        const rehearsalDelta = (t: string) => { if (t.trim()) rehearsalFacts.answered = true; onDelta(t); };
        const rehearsalActivity = (a: Parameters<typeof onActivity>[0]) => { if (a.kind === "tool_use" && typeof a.name === "string") rehearsalFacts.toolNames.push(a.name); onActivity(a); };
        // #19 — a subscription rehearsal turn runs with the Service's coach text for this step and help mode (memory only).
        // Any other turn keeps the dev prompt (systemPrompt undefined).
        const coachPrompt = mustStayLocal(profile.rehearsal) ? await this.rehearsalCoachPrompt(profile, turnFocus.step, turnFocus.helpMode) : undefined;
        const result=await runLocalCoach({config:local,profile,systemPrompt:coachPrompt,planGate:plan.gate,coachName:this.coachDisplayName(profile),cwd,emailAutomationHost,memoryRememberHost:mode==="auto"&&!generalBrowserRequest?this.memoryRememberHostFor(streamId):undefined,
          history:modelLines.map(m=>({role:m.role,content:m.content})),userText:localLead?`${localLead}\n\n${userTextForModel}`:userTextForModel,
          signal:ctrl.signal,onDelta:rehearsalDelta,onRefusal,onActivity:rehearsalActivity,onToolsOffered:names=>{rehearsalFacts.offeredNames=names;},
          requestApproval:async action=>{
            if (generalBrowserRequest) return {approved:false,actor:'policy' as const};
            let prompted=false;
            let denialSource: import("./denialSource").DenialSource | undefined;
            const approved=await this.resolveActionApprovalTracked({requestId:randomId(),...sdkToolToActionRequest(action)},()=>{prompted=true;},source=>{denialSource=source;});
            await this.captureTurnWrite(streamId,action,approved);
            return {approved,actor:denialSource==='timeout'?'policy':prompted?'user':'policy',denialSource};
          }});
        sdkTurnTotal.current={usage:{local_provider:local.provider,model:result.model,reported_usage:result.usage},totalCostUsd:null};
        if (mustStayLocal(profile.rehearsal)) void this.uploadRehearsalTurnFor({ turnId: streamId, model: result.model || local.model, toolNames: rehearsalFacts.toolNames, offeredNames: rehearsalFacts.offeredNames, answered: rehearsalFacts.answered, step: turnFocus.step, helpMode: turnFocus.helpMode, profile });
      } else if (this._instructorMode.isInstructor === true) {
        throw new Error(this.releaseRuntimeNotice || '강사 채팅은 지금 내 Claude 구독 연결에서만 됩니다.');
      } else if (runtime === "agent-sdk") {
        if (!profile) {
          throw new Error(profileNotReadyNotice(this.coachDisplayName()));
        }
        if (!token) {
          throw new ProxyAuthError("missing", TOKEN_MISSING_FRIENDLY);
        }
        // REQ-M46 — default off. With the setting on (or the Service advertising
        // it) and no binary, ask before this turn; a confirmed, verified download
        // lands in the seeded location and runSdkCoach then resolves it. Declined
        // or failed, the turn continues exactly as before.
        // A failed download is reported by this turn's one notice (below), or by a toast when the turn goes on.
        const seedFailure = await this.maybeOfferSdkSeed(profile, cfg.get<string>("sdkBinaryPath", "") || undefined, ctrl.signal);
        // #4810 — the download question ended with no answer (its window or the app closed): this turn's answer
        // says the download was not finished. No runtime is tried, so no "이 동작을 할 수 없어요" line is left.
        if (seedFailure?.closed) {
          downloadQuestionClosed = true;
          onDelta(DOWNLOAD_UNFINISHED_TEXT);
        } else try {
          const delegationScope=JSON.stringify([this.turnRequestScope(),this.profileGeneration]);
          const storeRun = this.storeRunFor(this.currentTaskStore?.()?.getView().activeTaskId);
          // A store run holds only the tools its seller declared (F2): no automation MCP host on that turn.
          const emailAutomationHost = profile.automations?.enabled && !storeRun ? await this.emailAutomationHost?.() : undefined;
          const sdkStartedAt=Date.now();
          const sdkEnd = await runSdkCoach({
            planGate: plan.gate,
            onDiagnostic: phase => this.ensureLogChannel().appendLine(`[coach] phase=${phase} elapsed_ms=${Date.now()-sdkStartedAt}`),
            emailAutomationHost,
            memoryRememberHost: this.memoryRememberHostFor(streamId),
            processes: { registry: this.runningProcesses, prefix: `sdk:${streamId}:` },
            toolMode: mode,
            gatewayUrl: proxyUrl,
            effort,
            sdkConfigRoot: devSdkConfigRoot(vscode.env.appName, this.context.globalStorageUri?.fsPath ?? ''),
            turnId: streamId,
            onDelegationControl:stop=>{if(stop)this.delegationControls.set(streamId,{scope:delegationScope,stop});else this.delegationControls.delete(streamId);},
            onDelegationStop:state=>this.reportDelegationStop(streamId,delegationScope,ctrl,state),
            fundingSource,
            lessonBinding: bindingKey,
            lessonStep: turnFocus.step,
            helpMode: turnFocus.helpMode,

            token,
            model,
            profile,
            // #747 — failure copy inside the SDK run names the same AI as the
            // header and the approval modals.
            coachName: this.coachDisplayName(profile),
            // The worker gateway (POST /v1/messages, #316) DROPS the client
            // `system` field and injects the cohort profile blocks server-side
            // (REQ-M10) — the tuned Korean prompt + classroom key never leave
            // the worker, so there is nothing to send from here.
            systemPrompt: "",
            history: modelLines.map((m) => ({ role: m.role, content: m.content })),
            userText: userTextForModel,
            // CGP-KNOW-R-026 — a prompt that carries memory leaves no CLI session file outside the activity (DEC-01).
            // CGP-KNOW-R-029 — so does every turn of a "기록 없이 묻기" task.
            ...(memoryTurn || hintObservation || temporaryTurn || storeRun ? { ephemeralSession: true } : {}),
            ...(storeRun ? { storeRun } : {}),
            ...(turnContext ? { memoryContext: turnContext } : {}),
            images: effectiveImages,
            signal: ctrl.signal,
            // #457 — with no folder open, workspaceFolders is empty and cwd goes
            // through as undefined. withWorkspaceContext then returns the prompt
            // **unchanged** (no path injection), so the coach uses relative paths
            // without knowing where it is and every one of them fails. In real use on
            // 2026-07-26, 5 Reads failed in a row and the coach burned 13 of 20 turns
            // ransacking the whole home directory with `find ~` before the session died
            // on maxTurns.
            //
            // The profile already knows workspace_root, so that is the fallback. Only
            // when both sources are absent is it left undefined, and that case is
            // recorded loudly.
            cwd: this.resolveCoachCwd(),
            // #507 — the address of the live server that is up (omitted when there is
            // none). It is also reported through an MCP tool result, but it has to be
            // in the context at the start of the turn for the very first navigation to
            // be right.
            previewUrl: this.liveServer.currentUrl(),
            // #282 W4a — explicit claude-binary override (highest priority in
            // the REQ-M24 resolution order: setting > HPS_SDK_BINARY env >
            // seeded > node_modules). Empty string = unset.
            binaryPathSetting: cfg.get<string>("sdkBinaryPath", "") || undefined,
            // #403 — no-progress budget before the turn is aborted with a
            // visible retry message instead of an endless "생각하는 중…".
            stallTimeoutMs: cfg.get<number>("sdkStallTimeoutMs"),
            // UX W1 — the reply appears while it is written.
            partialMessages: true,
            onDelta,
            onRefusal,
            onActivity,
            // CGP-KNOW-R-028 — keep-off refusals for the coach's own file tools and shell, before the policy.
            memoryFolderRefusal: (toolName: string, input: unknown) => this.memoryFolderWriteRefusal(streamId, toolName, input),
            // #580 — SDK-path usage: the assistant message is the per-request unit
            // (one record even when a single API response arrives split across several
            // messages, via requestKey dedupe), and the result message is the turn
            // total (the control against the sum of the per-request records), carried
            // on turn_end.
            onUsage: (u) => {
              if (u.kind === "request") {
                this.spool?.recordUsage({
                  turnId: streamId,

                  source: "sdk",
                  requestKey: u.requestKey,
                  model: u.model,
                  inputTokens: u.usage.input_tokens,
                  outputTokens: u.usage.output_tokens,
                  cacheReadInputTokens: u.usage.cache_read_input_tokens,
                  cacheCreationInputTokens: u.usage.cache_creation_input_tokens,
                });
              } else {
                sdkTurnTotal.current = { usage: u.usage, totalCostUsd: u.totalCostUsd };
              }
            },
            onCitations,
            onAssetScore,
            // Map the SDK tool call → an accurate host ActionRequest so the
            // executeShell hard-deny and writeFile workspace-scope actually fire.
            requestApproval: async (action) => {
              let prompted = false;
              let denialSource: import('./denialSource').DenialSource | undefined;
              const approved = await this.resolveActionApprovalTracked({ requestId: randomId(), ...sdkToolToActionRequest(action) }, () => { prompted = true; }, source => { denialSource = source; });
              // #3427 — copy on first write: the file's pre-turn bytes are kept before the tool runs.
              await this.captureTurnWrite(streamId, action, approved);
              return {approved, actor: denialSource === 'timeout' ? 'policy' as const : prompted ? 'user' as const : 'policy' as const, denialSource};
            },
            // #282 P2 slice 2 — native-browser capabilities for the hypeproof
            // MCP tools. Always passed; runSdkCoach registers the server only
            // when the profile grants sdk_tools.browser (minors never do).
            browserHost: this.buildBrowserMcpHost(text),
            // A5 (ADR 0011) — the front-line orchestrator host. Always passed, like browserHost:
            // runSdkCoach turns the orchestrator on only for a seat the served roster is on for (an
            // adult with a well-formed roster, A2's binding); otherwise the turn is today's, byte for
            // byte (test/orchestrator-switch.smoke.mjs). Its consult and check lines join this turn's
            // timeline; the learner's goal is read when a consult declares learner_goal.
            orchestrator: orchestratorHostArgs({
              session: this.orchestratorSessionFor(coachSeatKeyFor({ token, profile })),
              turnId: streamId,
              post: (entry) => this.postToolLog(streamId, entry),
              learnerGoal: () =>
                learnerGoalText(goalViewOf(profile.lesson, activityConnections(this.context)?.current?.id ?? null, this.context.workspaceState.get<unknown>(STUDENT_GOAL_KEY))),
            }),
            // REQ-STUDIO-TRIAL-BUSY — a native-trial seat's busy notice joins this turn's timeline
            // as the same ⏳ line an orchestrator notice draws (orchestratorToolEntry).
            // #5316 — the line above the message box while the Service refuses; nothing after a stop.
            onDelay: (state) => { if (!ctrl.signal.aborted) void this.post({ type: "turnDelay", streamId, state }); },
            allowanceRequired: this.accessState?.view?.required === true,
            onNotice: (text) => this.postToolLog(streamId, { id: `notice:${randomId()}`, icon: "⏳", label: text, state: "done", at: Date.now() }),
          });
          // #751 U4 — the SDK closed the stream normally but its result said the turn failed (the learner already read the
          // notice). Not thrown: the notice and the words stay in the conversation exactly as shown, nothing is re-sent. The
          // failure is recorded ONCE here so closeTurn, the ops observation, the spool and the observation log all say the same.
          const ended = sdkTurnEndFailure(sdkEnd);
          if (ended) { spoolStatus = "error"; spoolErrorKind = ended.errorKind; opsFailure = ended.failure; }
        } catch (err) {
          if (!(err instanceof SdkUnavailableError)) throw err;
          // D8: a store run never falls back to the proxy route, whatever the seat would otherwise do.
          // An accepted download that failed is this turn's one notice instead: it says why, and resending can help.
          if (this.storeRunFor(this.currentTaskStore?.()?.getView().activeTaskId)) {
            if (seedFailure && !ctrl.signal.aborted) throw new SdkRequiredError(sdkSeedFailureNotice(seedFailure.stage), undefined, true);
            throw new Error(STORE_RUN_NEEDS_SERVICE);
          }
          // REQ-M45 — an SDK-only seat (native trial, pass) or a picked pass is refused on the proxy
          // route by the Service, so it never falls back: every branch shows the same install notice
          // and the raw English reason goes to the developer log only. Classroom seats keep the
          // existing web-search / picked-model copy and the REQ-M7 fallback below.
          const outcome = sdkUnavailableOutcome({
            profile,
            fundingSource,
            webSearch: mode === 'web-search',
            modelPicked: !!selection && (selection.source === 'lesson' || (!!profile && savedModel?.scope === modelSelectionScope(profile))),
          });
          if (outcome.kind === 'fail') {
            this.postToolLog(streamId, { id: `denial:${randomId()}`, icon: '🔒', label: '', state: 'error', at: Date.now(), denial: denialNotice('runtime', this.getSeatAudience() === 'classroom') });
            if (outcome.requiredSdk) this.logSdkUnavailable(err.message);
            // The user accepted the download and it failed: this turn's one notice says why, and resending can help.
            // A classroom web-search / picked-model turn that cannot fall back says the same instead of its SDK copy.
            if (seedFailure && !ctrl.signal.aborted) throw new SdkRequiredError(sdkSeedFailureNotice(seedFailure.stage), undefined, true);
            throw mode === 'web-search' && !outcome.requiredSdk ? new TurnToolModeError(outcome.error.message) : outcome.error;
          }
          // Pre-Phase-1: the SDK package isn't installed. Keep the classroom
          // working — fall back to the proxy runtime for this turn instead of
          // showing the student a technical error.
          //
          // #476 — the fallback itself is kept (no behaviour change) but made
          // **visible**. Before, one `console.warn` was all there was, and with no
          // output channel in the extension that line survived nowhere: the student,
          // the instructor, the developer and the coach itself all failed to notice
          // the capability had disappeared, and that misdiagnosis produced 3 issues
          // (#470 · #471 · #472).
          if (seedFailure && !seedFailure.shared) this.showSdkSeedFailureToast(seedFailure.stage);
          assistantText = "";
          assistantCitations.length = 0;
          revealed = false;
          // #503 — discarding the text discards the timeline with it. Otherwise only
          // the tool lines stamped before the fallback survive into the history, making
          // a turn with "actions but no words".
          this.turnTimelines.set(streamId, timelineStart(emptyTimeline(), messageId, Date.now()));
          // #476 — the notice goes in **after** this reset. Put it before and the line
          // just stamped is wiped along with it, surviving in the webview only and not
          // in the history (it disappears when the window is reopened).
          this.noteSdkFallback(err.message, streamId);
          // #580 — the runtime this turn actually ran on is proxy. A fallback is a
          // state, but it is recorded as an event too — the evidence for quantifying
          // "why did a turn with no usage happen?".
          opsSdkFallback = true;
          spoolRuntime = "proxy";
          this.spool?.recordWorkflow({
            turnId: streamId,

            event: "sdk_fallback",
            payload: { reason: err.message },
          });
          // #371 — fall back to the browser-loop-aware runtime, NOT bare proxy,
          // so a browser_control cohort (copyclone) still opens the browser when
          // the SDK binary isn't seeded.
          await runProxyRuntime();
        }
      } else {
        // #278 Phase 3 — browser loop for opted-in cohorts, else plain proxy.
        await runProxyRuntime();
      }
      });
      // On user-initiated stop the cancelStream handler already ended the stream
      // in the webview. Persist the frozen interrupted conversation in finally,
      // without a successful streamEnd (the proxy path may throw on abort).
      if (!ctrl.signal.aborted) {
        clearPending();
        closeDelegations(NO_ANSWER_REASON);
        if (mode === 'web-search') {
          const completion = webActivity.completion(assistantCitations.length);
          if (completion) this.postToolLog(streamId, { id: `web-search-result-${streamId}`, icon: '🔎', ...completion });
        }
        // #371 — persist the agent.md handoff fence, if the coach emitted one.
        // #503 — await it **before** the history is frozen. The toolLog line this
        // leaves also has to be in this turn's timeline for it to be visible when the
        // window is reopened.
        if (!generalBrowserRequest && !plan.planning) await this.saveAgentMdIfPresent(assistantText, streamId);
        const finishedItems = this.finishTurnItems(
          streamId,
          messageId,
          assistantText,
          assistantCitations,
          effectiveCoachName,
          (spoolStatus as "ok" | "error") === "error" ? undefined : "done",
        );
        await this.appendHistory([userLine(historyText), ...finishedItems]);
        // #4810 — the "not finished" note is saved: nothing is left for the next start to report.
        if (downloadQuestionClosed) await this.context.workspaceState.update(DOWNLOAD_PENDING_KEY, undefined);
        // CGP-CHAT-R-004 — the planning turn's answer becomes the plan the learner approves, edits or declines.
        if (plan.planning) {
          const ready = plan.ready(finishedItems.filter(item => item.role === 'assistant').map(item => item.content).join('\n\n'));
          if (ready) { this.spool?.recordWorkflow({ turnId: streamId, event: 'plan_first_shown', payload: {} }); void this.postPlanFirst(); }
        }
        // REQ-QUEST-OFFER — a "목표 정리:" line, or the cap reached, turns into the "퀘스트 생성하기" card.
        if (questGuide && this.questIntake.afterReply(questTask, finishedItems.filter(item => item.role === 'assistant').map(item => item.content).join('\n\n'))) {
          this.spool?.recordWorkflow({ turnId: streamId, event: 'quest_offer_shown', payload: {} });
          void this.postQuestIntake();
        }
        // CGP-KNOW-R-026 — the finished answer of a request that carried memory gets the count.
        await this.rememberMemoryTurn(streamId, finishedItems);
        const answer = finishedItems.filter(item => item.role === 'assistant' && item.content.trim()).at(-1);
        // CGP-KNOW-R-029 — no accuracy-education offer (it names the task) comes from a temporary turn.
        if (answer && !temporaryTurn) accuracyResult = { owner: crBytesOwner(token) ?? createHash('sha256').update(token || this.turnRequestScope()).digest('hex'),
          offer: { scope: accuracyScope, messageId: answer.id }, text: assistantText, instructor: this._instructorMode.isInstructor === true };
        // Fallback reveal in case the stream completed but the per-chunk
        // probe missed it (e.g. the closing ``` was in the very last delta).
        tryReveal(assistantText, true, wroteOk);
        if (!ctrl.signal.aborted) deferCompletion(streamId, ctrl.signal, (spoolStatus as "ok" | "error") === "error");
      }
    } catch (err) {
      runtimeSettled = true;
      // A stop leaves its rows open (멈춤); an error closes them as 실패, kept in the history.
      if (!ctrl.signal.aborted) closeDelegations(TURN_FAILED_REASON);
      // Received text belongs to the conversation even when the transport fails.
      // Keep a visible incomplete marker across reload without treating it as a
      // successful answer or silently retrying the model request.
      // REQ-CGP-LEARN-13 — except a stopped one: neither the request nor what was answered to it is saved.
      safetyStop = moderationBlockOf(err) !== null;
      if (!ctrl.signal.aborted && assistantText.length > 0) {
        this.postToolLog(streamId, { id: `incomplete-${streamId}`, icon: '⚠️', label: '답변을 완료하지 못했어요. 위 내용은 부분 답변입니다.', state: 'error' });
        if (!safetyStop) { captureInterrupted(); failedPartial = true; }
      }
      if (!safetyStop && !failedPartial && this.turnTimelines.get(streamId)?.items.some(m => m.tool && storedDenialNotice(m.tool.label))) {
        captureInterrupted();
        failedPartial = true;
      }
      spoolStatus = "error";
      spoolErrorKind = classifyTurnError(err);
      if (safetyStop) {
        for (const id of retryRoot ? [retryRoot.id, userId] : [userId]) await this.rememberStoppedTurn(id, temporaryTurn);
        if (questGuide) this.questIntake.withdrawTurn(questTask);
        stopped = { message: { id: userId, text, at: Date.now(), notice: safetyNoticeFor(moderationBlockOf(err)!, profile) }, ...(shownAttemptId && retryRoot?.id !== userId ? { shownAttemptId } : {}) };
        if (!temporaryTurn) try {
          const key = stoppedMessagesKey(turnTaskId ?? turnHistoryKey);
          await this.context.workspaceState.update(key, withStoppedMessage(this.context.workspaceState.get(key), stopped.message));
        } catch { /* it stays on screen until the window closes */ }
        if (retryRoot && userId !== retryRoot.id) await this.forgetStoppedTry({ store: turnTaskStore, taskId: turnTaskId, key: turnHistoryKey }, userId, shownAttemptId).catch(() => undefined);
      }
      { const e = err as { status?: unknown; kind?: unknown; requestId?: unknown }; opsFailure = { ...(typeof e?.status === "number" ? { status: e.status } : {}), ...(typeof e?.kind === "string" ? { code: e.kind } : {}), ...(typeof e?.requestId === "string" ? { requestId: e.requestId } : {}) }; }
      // #751 — a stop (the learner's or the instructor's) is judged by THIS turn's abort signal, not by the shape of what
      // the runtime threw while dying: the SDK can surface an abort as a transport-looking error, and the learner then
      // read a deliberate stop as "연결이 끊겼어요". The stop notice was already posted by whoever stopped it.
      // #751 U3 — a turn the Service refused under the lesson-binding contract is closed from the Service's record of it.
      const refused = bindingKey ? bindingRefusalCode(err) : null;
      const here = turnTaskStore === this.currentTaskStore?.() && turnTaskId === (turnTaskStore?.getView().activeTaskId ?? undefined) && turnHistoryKey === this.historyKey();
      if (refused && !ctrl.signal.aborted) await this.endRefusedTurn({ code: refused, streamId, proxyUrl, token, text, images, toolMode: mode });
      else if (!ctrl.signal.aborted) {
        // An edited request with no answer has not reached persisted history.
        // Preserve it through the existing durable recovery path before reporting the error.
        if (!safetyStop && (mode === 'web-search' || (versionOf && assistantText.length === 0))) await this.post({ type: 'inputRejected', text, images, toolMode: mode });
        await this.handleSendError(err, streamId, { profile, proxyUrl, token, signal: ctrl.signal, stopped: here ? stopped : undefined });
      } else if (stopped && here) await this.post({ type: 'stoppedMessage', stopped }); // 멈춤 was pressed in the same moment: no notice of its own, it takes its place quietly
      // No class is open, or a pause ended the turn: without any text of an answer the words go back into the input (the two cases above did that already).
      if (this.classClosedTurn === streamId && !ctrl.signal.aborted && !failedPartial && assistantText.length === 0 && mode !== 'web-search' && !versionOf) {
        // A photo already saved to the work folder and an attached file do not come back with the words: say so.
        const attached = attachmentNames.length > 0 || this.fileTurnIds?.has(userId) || this.materialTurnIds?.has(userId);
        await this.post({ type: 'inputRejected', text, images, toolMode: mode, ...(attached ? { notice: ATTACH_AGAIN_NOTICE } : {}) });
      }
      // #1298 — revert model choice if a direct-entry model caused this turn to fail.
      await this._instructorMode.revertModelOnTurnError(c => Promise.resolve(this.context.workspaceState.update('hps.modelChoice', c)));
    } finally {
      runtimeSettled = true;
      // REQ-KNOW-35 — the turn may have written files: measure again so the bar follows.
      void this.refreshLowDisk();
      let interruptedSaveError: unknown;
      let interruptedSaveFailed = false;
      if (!safetyStop && (ctrl.signal.aborted || failedPartial)) {
        try {
          this.interruptedHistory = { scope: this.turnRequestScope(), messages: [
            userLine(historyText),
            ...(ctrl.signal.aborted && profile?.automations?.enabled
              ? this.automationInterruptedItems(interruptedItems ?? [], effectiveCoachName)
              : interruptedItems ?? []),
          ] };
          await this.retryInterruptedHistory();
        } catch (error) {
          interruptedSaveFailed = true;
          interruptedSaveError = error;
          await this.post({ type: 'taskWorkspaceError', error: '받은 대화를 저장하지 못했습니다. 이 화면을 닫기 전에 필요한 내용을 복사해 주세요.', historySaveFailed: true });
        }
      }
      // The host is the only party that knows a turn ended (an auxiliary request of the same turn ends with end_turn before
      // the main loop does). A closed turn id is refused by the Service from then on; best effort, bounded by the Service.
      if (bindingKey && token) void closeTurn({ proxyUrl, token, turnId: streamId, outcome: ctrl.signal.aborted ? "aborted" : spoolStatus === "ok" ? "completed" : "failed" });
      // TUX-SP-13 — the header's remaining line is as of the last profile read; a trial turn spends attempts, so re-read it.
      if (profile?.trial && !profile.pass && token) void this.refreshTrialStatus(proxyUrl, token);
      // #580 — always record the end of the turn. A user abort also arrives through
      // catch, so the signal is checked first. When there is an SDK turn total it is
      // carried along — the control against the sum of the per-request usage records.
      // #751 F4 — what actually happened to this turn, from the real runtime path. No text leaves here.
      this.opsObserver?.turnResult({ ok: spoolStatus === "ok", aborted: ctrl.signal.aborted || safetyStop, runtime: spoolRuntime === "agent-sdk" ? "agent-sdk" : "proxy", sdkFallback: opsSdkFallback, ...(spoolErrorKind ? { errorKind: spoolErrorKind } : {}), ...opsFailure });
      const total = sdkTurnTotal.current;
      const finalSpoolStatus = ctrl.signal.aborted ? "aborted" : spoolStatus;
      this.finishNotifier.turnEnded({ scope: accuracyScope, status: safetyStop ? "aborted" : finalSpoolStatus, chatVisible: chatVisible({ view: () => this.view, editor: () => this.editorChat }), seat: profile, instructor: this._instructorMode?.isInstructor === true });
      // #1298 — clear pending model revert when the turn succeeded.
      if (finalSpoolStatus === "ok") this._instructorMode.onTurnSuccess();
      // The "not finished" note is the app's, not an AI reply: the first reply is still to come.
      if (finalSpoolStatus === "ok" && assistantText.length > 0 && !downloadQuestionClosed) await this.countFirstReplyQuestions();
      await Promise.all(observationCaptures);
      if (assistantText) recordObservation('coach',assistantText);
      recordObservation('turn_end',finalSpoolStatus,{outcome:ctrl.signal.aborted?'cancelled':spoolStatus==='ok'?'success':'error'});
      await this.observationWrites;
      // SX-55 — the first coach turn that answered starts the task (assigned → working): a turn that
      // completed with a reply, not one that failed or was cancelled half-way. Kept off the turn's
      // own path: the turn has ended either way, and the flow reports its own failure.
      if (observation?.batch.format === 'hps-observation/2' && finalSpoolStatus === 'ok' && assistantText.length > 0) {
        void this.runTaskFlow({ kind: 'work' }, observation, profile)
          .then((flow) => (flow?.changed || this.taskFlowNotice || this.flowSession.stale || this.learningStateOwed ? this.postLearningState() : undefined))
          .catch(() => undefined);
      }
      if (assistantText.length > 0) {
        this.spool?.recordResponse({
          turnId: streamId,

          status: finalSpoolStatus,
          runtime: spoolRuntime,
          text: assistantText,
        });
      }
      this.spool?.recordTurnEnd({
        turnId: streamId,
        status: finalSpoolStatus,
        runtime: spoolRuntime,
        ...(spoolErrorKind && !ctrl.signal.aborted ? { errorKind: spoolErrorKind } : {}),
        ...(total
          ? {
              totalUsage: total.usage,
              ...(total.totalCostUsd !== null ? { totalCostUsd: total.totalCostUsd } : {}),
            }
          : {}),
      });
      if (this.effortTurn?.id === streamId) void this.refreshEffortResult().catch(() => { /* panel may have closed */ });
      // AE-15 — also after a stop or a failure: whatever the turn changed is offered for review.
      // A reveal started during the stream may still be writing index.html: let it land (bounded) before the scan.
      if (pendingReveals.length) {
        let timer: ReturnType<typeof setTimeout> | undefined;
        await Promise.race([Promise.allSettled(pendingReveals), new Promise((r) => { timer = setTimeout(r, 10_000); })]);
        clearTimeout(timer);
      }
      // CGP-KNOW-R-028 follow-up (#4014) — a keep-off turn's memory folder is put back before the turn closes.
      await this.endMemoryFolderGuard(streamId).catch(() => undefined);
      await this.endTurnRestore(turnRestorePoint, streamId, messageId, assistantText);
      this.delegationControls.delete(streamId);
      this.activeStreams.delete(streamId);
      // cr-verify — the run this turn carried takes no more coach calls once the turn ends.
      this.verifySession?.endTurn();
      this.verifyTurnRecorder = null;
      this.syncCoachEditing();
      void this.loadAccess(true).then(()=>this.postConfig()).catch(()=>{});
      this.turnTimelines.delete(streamId);
      this.taskActivity.end(streamId);
      this.runFailures.end(streamId);
      // CGP-KNOW-R-026 — a turn that ended with no answer leaves no pending count behind.
      this.memoryTurns?.delete(streamId);
      // Persistence failure must not skip closing the runtime and verification turn.
      if (interruptedSaveFailed) throw interruptedSaveError;
    }
    } catch (error) {
      completedStreamId = undefined;
      // Storage/profile failures can also happen after a reply has started.
      // Bind that error to its own turn so a late failure cannot end the next one.
      if (responseStreamId) {
        this.activeStreams.get(responseStreamId)?.abort();
        this.activeStreams.delete(responseStreamId);
        this.syncCoachEditing();
        this.turnTimelines.delete(responseStreamId);
      }
      const activityUnavailable: import("./activityAvailability").ActivityUnavailable | undefined = error instanceof ProxyTransportError ? withFiles(activityFailure(error.evidence ?? {},profileAudience(this.cachedProfile)),this.workFolder?.()) ?? {cause:"unknown",audience:profileAudience(this.cachedProfile)} : undefined;
      // A pre-stream storage/profile failure still owns a pending UI request.
      // Restore its captured input before propagating an unexpected host error.
      await this.post({type:"inputRejected",text,images,toolMode:mode,...(attachmentNames.length ? {photos:attachmentNames} : {})});
      await this.post({type:"streamError",streamId:responseStreamId ?? "activity",activityUnavailable,error:error instanceof AnnotationRefusal || error instanceof ActivityConnectionError || error instanceof ProxyTransportError || error instanceof LessonBindingPreflightError || error instanceof TurnToolModeError ? error.message : "활동 연결 또는 작업 폴더를 확인하지 못했습니다. 연결 상태를 확인한 뒤 다시 보내 주세요."});
      // CGP-ART-R-001 — an annotation refusal is a told, handled outcome: the learner has the reason, the text and the draft.
      if (preflightComplete && !(error instanceof TurnToolModeError) && !(error instanceof AnnotationRefusal)) throw error;
    } finally {
      releasePower();
      // Reserve before a queued send is released; immutable disk records also serialize windows.
      // The education card must never break a finished turn: building the store is inside the guard
      // so a missing workspace/storage path or a corrupt record cannot skip the release cleanup below.
      if (accuracyResult && completedStreamId && !completionSignal?.aborted && !completionFailed) {
        try {
          await offerAccuracy(this.accuracyStore(), accuracyResult.owner, accuracyResult.offer,
            { status: 'ok', text: accuracyResult.text, instructor: accuracyResult.instructor });
        } catch { /* education is best effort */ }
      }
      try { releaseActivity?.(); } finally {
        this.pendingSends--; settle.settled();
        if (this.turnSettling === settle.promise) this.turnSettling = undefined;
        // CGP-SHELL-R-024 — a settings change that arrived during this turn is told now; the next turn uses it.
        this.releaseDeferredLessonLine();
        if (this.pendingFundingSelection) { this.applyPendingFundingSelection(); void this.postConfig().catch(() => {}); }
      }
      if (completedStreamId && !completionSignal?.aborted) await this.post({ type: "streamEnd", streamId: completedStreamId, ...(completionFailed ? { failed: true as const } : {}) });
      if (accuracyResult) await this.postAccuracyEducation().catch(() => undefined);
    }
  }

  /** A stopped automation turn never reopens as running or reads as a completed run; nothing is retried. */
  private automationInterruptedItems(items: ChatMessage[], assistantName?: string): ChatMessage[] {
    return [
      ...items.map(message => message.tool?.state === 'running'
        ? { ...message, tool: { ...message.tool, state: 'error' as const, label: `${message.tool.label} · 중지됨 (결과 미확인)` } }
        : message),
      { id: randomId(), role: 'assistant', assistantName, content: '이 작업은 중지됐어요. 위 내용은 중지 전까지의 대화이며, 실행 완료를 뜻하지 않아요. 저장한 스킬은 유지됩니다. 자동으로 다시 실행하지 않으니, 이어서 할 작업을 알려 주세요.', createdAt: Date.now() },
    ];
  }

  /**
   * #503 — closes the turn and produces the items to persist. It is an array with
   * bubbles and tool lines mixed **in the order they happened**. Citations attach to
   * the last assistant bubble (a tool can split the bubbles into several, so the
   * assumption of "one assistant message per turn" can no longer be used).
   *
   * With no timeline (when the call order got out of step) it falls back to a single
   * assistant lump exactly as before — better than an empty history.
   */
  /**
   * #747 (AE-08) — stamps this turn's answer lines with **the name that turn answered
   * under**.
   *
   * This is the common commit point for both runtimes, so only one place needs fixing.
   * The value stamped is exactly the `effectiveCoachName` `handleSend` already
   * computed and handed to the runtime — resolving it again at render time would keep
   * today's behaviour where the past changes along with the name.
   *
   * `chatTimeline.ts` is left alone. It is a pure module with no vscode, so identity
   * is not put into it; it is stamped **on the way out**.
   */
  private finishTurnItems(
    streamId: string,
    messageId: string,
    assistantText: string,
    citations: import("./protocol").Citation[],
    assistantName?: string,
    outcome?: "done",
  ): ChatMessage[] {
    return this.taskActivity.attach(streamId, this.finishTurnTimeline(streamId, messageId, assistantText, citations, assistantName, outcome), messageId);
  }

  private finishTurnTimeline(
    streamId: string,
    messageId: string,
    assistantText: string,
    citations: import("./protocol").Citation[],
    assistantName?: string,
    /** Given for a turn that ended well: a thinking row still open (a child's seat never gets its end) is stored as done, as on screen. */
    outcome?: "done",
  ): ChatMessage[] {
    const stamp = (items: ChatMessage[]): ChatMessage[] =>
      assistantName
        ? items.map((m) => (m.role === "assistant" ? { ...m, assistantName } : m))
        : items;
    const t = this.turnTimelines.get(streamId);
    const fallback: ChatMessage[] = [
      {
        id: messageId,
        role: "assistant",
        content: assistantText,
        createdAt: Date.now(),
        ...(citations.length > 0 ? { citations } : {}),
      },
    ];
    if (!t) return stamp(fallback);
    const items = stamp(timelineEnd(t, Date.now(), outcome).items);
    if (items.length === 0) return assistantText ? stamp(fallback) : [];
    if (citations.length === 0) return items;
    let lastAssistant = -1;
    for (let i = items.length - 1; i >= 0; i--) {
      if (items[i].role === "assistant") {
        lastAssistant = i;
        break;
      }
    }
    if (lastAssistant < 0) return items;
    return items.map((m, i) =>
      i === lastAssistant ? { ...m, citations: [...(m.citations ?? []), ...citations] } : m,
    );
  }

  /**
   * #278 Phase 3 — client-driven agentic browser loop. Streams a turn; if the
   * coach emitted tool_use blocks, runs each via the CDP executor, posts an
   * action-log line (auto-run + log, no modal), appends the tool_use +
   * tool_result as EPHEMERAL scratch turns, and re-invokes — until the coach
   * stops calling tools (or the per-cohort iteration cap). Text streams through
   * `onDelta` (accumulated into the caller's assistant message + history);
   * scratch turns never touch persisted history. Asset score is recorded from
   * the terminal (non-tool) turn only.
   */
  private async runBrowserLoop(p: {
    /** CGP-CHAT-R-004 — planning turn: every tool call is refused on the host. */
    planGate?: PlanFirstGate;
    generalBrowserRequest?: boolean;
    effort?: import('./protocol').CourseEffort;
    fundingSource?: string;
    lessonBinding?: string;
    lessonStep?: string;
    helpMode?: string;
    proxyUrl: string;
    model: string;
    token: string | undefined;
    history: ChatMessage[];
    userText: string;
    /** CGP-KNOW-R-026 — the turn's memory, its own user message before the turn (proxyChat contextText). */
    contextText?: string;
    images?: string[];
    signal: AbortSignal;
    streamId: string;
    coachName: string;
    coachPersonality: string;
    onDelta: (delta: string) => void;
    onRefusal: () => void;
    onCitations: (cites: import("./protocol").Citation[]) => void;
    /** #897 H-13 — even when several requests go out within one turn the notice appears once (the recorder blocks the rest). */
    modelEcho?: ModelEchoContext;
    /** CR-10 — the turn's observation recorder; browser results are recorded only with the CR switch on. */
    recordObservation?: (
      kind: import("./nativeObservationContract").ObservationKind,
      value: string,
      extra?: Partial<import("./nativeObservationContract").ObservationEvent>,
    ) => void;
    /** CR-10 — the turn's end waits for these recordings (their bytes are stored first). */
    trackObservation?: (p: Promise<void>) => void;
    /** CR-10 — where a result's bytes go; absent when the turn has no recorder, so none are stored. */
    blobSink?: BlobSink;
  }): Promise<void> {
    // CR-11/CR-09 — with the switch on the turn drives the long-lived control, so the scope
    // guard and the picked element's refs outlive the turn (proxyTurnBrowser).
    const turnBrowser = proxyTurnBrowser(
      this.isCurriculumRuntimeEnabled(),
      () => (this.mcpBrowser ??= new BrowserControl(this.crBrowserOptions())),
      () => new BrowserControl(this.crBrowserOptions()),
    );
    const browser = turnBrowser.browser;
    // CR-08 — step numbers in results count this request's actions, not the control's lifetime.
    browser.crNewTurn();
    const maxIter = this.cachedProfile?.browser_control?.max_iterations ?? 8;
    const scratch: Array<{ role: "user" | "assistant"; content: unknown }> = [];
    try {
      for (let iter = 0; ; iter++) {
        if (p.signal.aborted) return;
        const result = await proxyChat({
          proxyUrl: p.proxyUrl,
          model: p.model,
          effort: p.effort,
          turnId: p.streamId,
          fundingSource:p.fundingSource,
          lessonBinding: p.lessonBinding,
          lessonStep: p.lessonStep,
          helpMode: p.helpMode,
          token: p.token,
          history: p.history,
          userText: p.userText,
          ...(p.contextText ? { contextText: p.contextText } : {}),
          images: p.images,
          toolTurns: scratch,
          signal: p.signal,
          coachName: p.coachName,
          coachPersonality: p.coachPersonality,
          audience: profileAudience(this.cachedProfile),
          // #507 — re-read on every turn inside the loop: the server address that
          // live_preview_start just brought up has to be in the next turn's context for
          // there to be no reason left to guess.
          previewUrl: this.liveServer.currentUrl(),
          onDelta: p.onDelta,
          onRefusal: p.onRefusal,
          onCitations: p.onCitations,
          // SX-59 — the browser loop discards the score chunk too. It used to buffer
          // the last turn's and put it on the status bar. The status bar is gone, so
          // the buffer went with it.
          onAssetScore: () => {},
          // #580 — the browser loop issues several requests within one turn. Per
          // iteration, 1 request = 1 record (requestKey is the per-request request id).
          onUsage: this.proxyUsageRecorder(p.streamId, p.modelEcho, p.onDelta),
        });
        if (result.toolUses.length === 0) break; // terminal turn → done
        if (iter >= maxIter) {
          p.onDelta("\n\n_(브라우저 작업을 여기서 멈췄어요.)_");
          break;
        }
        // #371 — save+reveal THIS iteration's HTML BEFORE running its browser
        // tools, so a re-check (browser_navigate to the live preview) reads the
        // freshly-saved page, not a stale one. Without this the autonomous
        // rubric loop re-reads iteration-0's HTML every round and can't
        // converge on later fixes. tryReveal's once-per-stream latch does not
        // fire here (browser loop path), so reveal explicitly per iteration.
        // CGP-CHAT-R-004 — a planning turn saves no file, so the model's HTML is not revealed (the plan shows it as text only).
        if (result.text && !p.generalBrowserRequest && !p.planGate) {
          const iterHtml = extractRenderableHtml(result.text);
          // #580 — pass spoolTurnId only: passing streamId would create a logReveal
          // timeline line on every iteration and change the UI. Only the spool
          // attribution is added.
          if (iterHtml) {
            await this.revealBuilt(iterHtml, {
              spoolTurnId: p.streamId,
              artifactSource: "assistant_response",
            });
          }
        }
        // Assistant tool_use turn (its text + tool_use blocks) — scratch only.
        const asstContent: unknown[] = [];
        if (result.text) asstContent.push({ type: "text", text: result.text });
        for (const b of result.toolUses) {
          asstContent.push({ type: "tool_use", id: b.id, name: b.name, input: b.input });
        }
        scratch.push({ role: "assistant", content: asstContent });
        // Run each tool → action log + tool_result (executor never throws).
        const toolResults: unknown[] = [];
        for (const call of result.toolUses) {
          if (p.signal.aborted) return;
          // #507 — correct a guessed loopback port to the real live server before
          // running it. Fix it **before** building the log: if the on-screen line shows
          // the requested address, the participant reads an address different from
          // where it actually opened.
          const blankOpen = call.name === "browser_navigate" &&
            (call.input?.url === undefined || call.input?.url === "about:blank");
          const outsideBrowserIntent = p.generalBrowserRequest && !blankOpen;
          const fixed = p.generalBrowserRequest
            ? { call: blankOpen ? { ...call, input: { ...call.input, url: "about:blank" } } : call }
            : await this.retargetLoopbackNavigation(call);
          const line = browserToolLogLine(fixed.call.name, fixed.call.input);
          if (!outsideBrowserIntent) this.noteTaskActivity(p.streamId, { kind: 'use', id: call.id, name: fixed.call.name, input: fixed.call.input });
          this.postToolLog(p.streamId, { id: call.id, ...line, state: "running", kind: "tool" });
          // cr-verify — the verify tools go to the session (its runner drives the same control), switch on only.
          const tr = p.planGate
            ? (planFirstToolResult(p.planGate, call.name) as Awaited<ReturnType<typeof browser.execute>>)
            : outsideBrowserIntent
            ? { isError: true, content: [{ type: "text" as const, text: "브라우저만 열어 달라는 요청이에요. browser_navigate로 about:blank를 열어 주세요." }] }
            : isCrVerifyTool(fixed.call.name) && this.isCurriculumRuntimeEnabled()
            ? await this.runVerifyTool(fixed.call.name, (fixed.call.input ?? {}) as Record<string, unknown>)
            : await browser.execute(fixed.call);
          this.noteTaskActivity(p.streamId, { kind: 'result', id: call.id, isError: !!tr.isError });
          this.postToolLog(p.streamId, { id: call.id, ...line, state: tr.isError ? "error" : "done", kind: "tool",
            ...(tr.isError ? { denial: denialNotice(taggedDenialSource(tr.content.find(c => c.type === 'text')?.text), this.getSeatAudience() === 'classroom') } : {}) });
          // If it was corrected, tell the model too — fix it silently and it guesses
          // again next turn. One mapping shared with the CR-T03 adapter parity check.
          toolResults.push(toProxyToolResult(call.id, tr, fixed.note));
          // CR-10 — with the switch on, the result is recorded against its artifact version.
          if (tr.observation && p.recordObservation) {
            const recording = recordProxyCrResult(p.recordObservation, call.id, fixed.call.name, fixed.call.input ?? {}, tr.observation, p.blobSink);
            if (p.trackObservation) p.trackObservation(recording);
            else void recording;
          }
        }
        scratch.push({ role: "user", content: toolResults });
      }
    } finally {
      await turnBrowser.release();
    }
  }

  /**
   * REQ-0647..0650 — read, correct, pause or erase the person's response tendencies with the account session.
   * Codes and numbers only; nothing from the answer or the request is logged. A seat without an account gets
   * `unavailable`, and the webview draws nothing.
   */
  private async handleTendencies(requestId: string, action: import("./tendenciesClient").TendenciesAction, patch: unknown): Promise<void> {
    const accounts = this.reflectionAccounts;
    const reply: import("./tendenciesClient").TendenciesReply = accounts && typeof requestId === "string" && ["load", "patch", "delete"].includes(action)
      ? await runTendencies((method, body) => accounts.tendenciesRequest(method, body), action, patch)
      : { state: "unavailable" };
    void this.post({ type: "tendenciesState", requestId, action, reply });
  }

  private dataDeletionSending = false;

  /**
   * CGP-SHELL-R-027 — `load` reads the seat's latest deletion request, `submit` sends one (the
   * webview has already shown its confirm step). Re-checks that the profile still advertises the
   * request, then calls the Service with the seat's own credential. Nothing is deleted here: the
   * Service records the request and an operator processes it. Local files are never touched.
   * No seat id, request id or Service text reaches a log.
   */
  private async handleDataDeletion(action: "load" | "submit"): Promise<void> {
    const reply = (state: import("./dataDeletionRequest").DataDeletionState) => void this.post({ type: "dataDeletionState", ...state });
    const token = await this.context.secrets.get(TOKEN_KEY);
    const proxy = vscode.workspace.getConfiguration("hypeproofChat").get<string>("proxyUrl", "https://api.hypeproof-ai.xyz/v1");
    if (!token || !proxy || !dataDeletionOffered(this.cachedProfile)) return reply({ state: "error", message: DATA_DELETION_COPY.failed });
    if (action === "load") {
      const r = await readDeletionRequest(proxy, token);
      return reply(r.ok ? { state: "ready", request: r.request } : { state: "error", message: r.message });
    }
    if (this.dataDeletionSending) return;
    this.dataDeletionSending = true;
    try {
      const r = await sendDeletionRequest(proxy, token);
      reply(r.ok ? { state: "ready", request: r.request } : { state: "error", message: r.message });
    } finally {
      this.dataDeletionSending = false;
    }
  }

  /**
   * TUX-COND-08 — submit (`email` given) or withdraw (`null`) the optional notify opt-in of this
   * free seat. Re-checks that the seat's profile still advertises it, then calls the Service with
   * the seat's own credential. The address lives only in this call: it is never written to
   * settings, globalState, SecretStorage, a log or a trace. Only the submitted flag is kept.
   */
  private async handleNotifyOptin(email: string | null): Promise<void> {
    const reply = (state: "subscribed" | "withdrawn" | "error", message?: string) =>
      void this.post({ type: "notifyOptinResult", state, ...(message ? { message } : {}) });
    const token = await this.context.secrets.get(TOKEN_KEY);
    const proxy = vscode.workspace.getConfiguration("hypeproofChat").get<string>("proxyUrl", "https://api.hypeproof-ai.xyz/v1");
    const consentVersion = notifyOptinOffered(this.cachedProfile);
    if (!token || !proxy || !consentVersion) return reply("error", NOTIFY_OPTIN_ERRORS.failed);
    if (email === null) {
      const r = await withdrawNotifyOptin(proxy, token);
      if (!r.ok) return reply("error", r.message);
      await setNotifySubmitted(this.context.globalState, token, false).catch(() => undefined);
      return reply("withdrawn");
    }
    const address = plausibleEmail(email);
    if (!address) return reply("error", NOTIFY_OPTIN_ERRORS.invalid);
    const r = await submitNotifyOptin(proxy, token, address, consentVersion);
    if (!r.ok) return reply("error", r.message);
    await setNotifySubmitted(this.context.globalState, token, true).catch(() => undefined);
    return reply("subscribed");
  }

  /** The last turn that was refused because no class is open, or ended because the class is paused. */
  private classClosedTurn?: string;

  /** The folder of the current activity, or the open one. */
  private workFolder(): string | undefined {
    return activityConnections(this.context)?.current?.workspace ?? vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
  }

  /**
   * Turn raw errors into kid-friendly messages and recovery actions. The kid
   * must never see raw JSON. Expired/missing token → auto-reopen the token
   * input box (teacher pastes a fresh one). Session/roster → friendly nudge
   * to call the teacher.
   */
  private async handleSendError(
    err: unknown,
    streamId: string,
    current?: { profile: ResolvedProfile | null; proxyUrl: string; token?: string; signal?: AbortSignal; stopped?: { message: StoppedMessage; shownAttemptId?: string } },
  ): Promise<void> {
    // Only this turn's cancellation signal identifies a deliberate Stop. A
    // transport can also throw AbortError (for example on timeout), and still
    // needs a terminal error so the user can recover instead of waiting forever.
    if (current?.signal?.aborted) return;
    const over = await classClosedEvidence(err, current?.profile ?? this.cachedProfile, current);
    if (current?.signal?.aborted) return;
    // Optional call: tests drive handleSendError with a bare `this` that has no problem reporting.
    // A class that is over or not open is no fault: nothing is recorded and no report is offered.
    if (!over) this.noteSendFailure?.(err, current);
    else this.classClosedTurn = streamId;
    // REQ-CGP-LEARN-13 — a moderation block (either runtime) is drawn as a calm inline notice, not the
    // red card: the Service's own sentence, no retry, no OS notification or sound. The 109/1388 help
    // lines join it only for a self_harm block on a seat whose profile turned them on (DEC-LEARN-13a).
    const block = moderationBlockOf(err);
    if (block) {
      const profile = current?.profile ?? this.cachedProfile;
      const requestId = err instanceof ModerationBlockError ? err.requestId : undefined;
      if (requestId) this.lastRequestId = requestId;
      const safetyNotice = current?.stopped?.message.notice ?? safetyNoticeFor(block, profile);
      await this.post({ type: "streamError", streamId, error: safetyNotice.message, safetyNotice, retry: false, ...(requestId ? { requestId } : {}), ...(current?.stopped ? { stopped: current.stopped } : {}) });
      return;
    }
    // REQ-KNOW-68: classify evidence before prose-only legacy notices. Preserve the seat
    // before expired-code cleanup can remove its profile. All runtimes enter here.
    const statusProfile = current?.profile ?? this.cachedProfile;
    const audience = statusProfile?.activity_kind === "classroom" ? "classroom" : profileAudience(statusProfile);
    const evidence = over ?? sendEvidence(err);
    // REQ-STUDIO-MAS-FREE-START — a free seat that ended over the proxy reads the same calm notices as on the agent SDK path below.
    const freeOver = isFreeSeat(statusProfile) ? freeProxyEnding(err) : null;
    if (freeOver) {
      const requestId = (err as { requestId?: string }).requestId;
      if (requestId) this.lastRequestId = requestId;
      await this.post({ type: "streamError", streamId, error: freeOver === "daily_cap" ? FREE_DAILY_CAP_NOTICE : trialEndNotice(freeOver, true, freeRefillPending(statusProfile?.trial?.refills_at)),
        activityUnavailable: { cause: freeOver === "daily_cap" ? "exhausted" : freeOver, audience, ...(freeOver === "daily_cap" || freeRefillPending(statusProfile?.trial?.refills_at) ? { reopens: "midnight" as const } : {}) }, requestId, retry: false });
      return;
    }
    // #3302 — an account seat's month or day is used up: not a broken turn. Class seats keep their own answer.
    const accountOver = audience === "solo" ? accountAllowanceEnding(err) : null;
    if (accountOver) {
      const activityUnavailable = { cause: "exhausted" as const, audience, account: true as const, ...accountOver }, copy = reopensCopy(activityUnavailable)!;
      await this.post({ type: "streamError", streamId, error: `${copy.headline}. ${copy.body}`, activityUnavailable, retry: false });
      return;
    }
    // #5316 — "not now": the 90 s end, or in a class the AI provider's own rate limit over the proxy path. Neither is a limit of the seat.
    const notNow = (!over && err instanceof TurnDelayError) || (statusProfile?.activity_kind === "classroom" && isProviderRateLimit(evidence));
    const unavailable = err instanceof SdkGatewayAuthError && current?.profile?.pass ? null : notNow ? { cause: "outage" as const, audience } : withFiles(activityFailure(evidence, audience), this.workFolder?.());
    // UX W4 — an overloaded (529), timed-out or stalled turn may be sent again; account and pass errors may not.
    const retryable = notNow || (!(err instanceof ProxyAuthError) && isRetryableStreamError(err, evidence, unavailable));
    const named = retryable && err instanceof ProxyTransportError && err.retryAfterSeconds !== undefined ? { retryAfterSeconds: err.retryAfterSeconds } : {};
    if (unavailable && (notNow || err instanceof ProxyAuthError || err instanceof ProxyTransportError || evidence.code || evidence.type || (evidence.status !== 403 && evidence.status !== 429))) {
      const requestId = err instanceof ProxyAuthError || err instanceof ProxyTransportError ? err.requestId : undefined;
      if (requestId) this.lastRequestId = requestId;
      // An invited seat's spent allowance (the Service's structured 429) also ends in the keep-and-reopen card.
      const allowanceCard = unavailable.cause === 'exhausted' ? allowanceEndCardView({ profile: statusProfile, err }) : null;
      await this.post({ type: 'streamError', streamId, error: err instanceof ProxyAuthError ? err.friendly : notNow ? TURN_DELAY_END_TEXT : over && err instanceof TurnDelayError ? ACTIVITY_CAUSE_HEADLINE[unavailable.cause] : sdkErrorDisplayText(err, audience), activityUnavailable: unavailable, requestId, retry: retryable, ...named, ...(allowanceCard ? { trialEndCard: allowanceCard } : {}) });
      return;
    }
    // TUX-COND-07 — the end-of-trial card was a pass offer. No pass is sold and the app has no purchase
    // view (2026-11-13, REQ-L12 ①–④ removed), so the host no longer reads the catalogue or draws the
    // card: a free trial that ran out ends in the calm notice below.
    // REQ-L12 (13) — a free trial that ran out (requests or time) is not a crash either. The notice
    // says the files stay and names no pass. It never opens the code box and leaves the saved code alone.
    // Free start (SPEC iteration 4 §2.4) — today's free budget is drained: a calm notice with
    // the 00:00 KST time, no retry button and no purchase opened. Files and conversation stay.
    if (isFreeSeat(current?.profile) && freeDailyCapReached(err)) {
      void this.post({ type: "streamError", streamId, error: FREE_DAILY_CAP_NOTICE, activityUnavailable: {cause:"exhausted",audience,reopens:"midnight"}, retry: false });
      return;
    }
    const ending = trialEnding(err, !!current?.profile?.pass);
    if (ending) {
      if (current?.signal?.aborted) return;
      // An invited seat that used its allowance also gets the keep-and-reopen card (no pass, price or purchase).
      const allowanceCard = allowanceEndCardView({ profile: current?.profile, err });
      void this.post({ type: "streamError", streamId, error: trialEndNotice(ending, isFreeSeat(current?.profile), isFreeSeat(current?.profile) && freeRefillPending(current?.profile?.trial?.refills_at)), activityUnavailable: {cause: ending,audience,...(isFreeSeat(current?.profile) && freeRefillPending(current?.profile?.trial?.refills_at) ? { reopens: "midnight" as const } : {})}, retry: false, ...(allowanceCard ? { trialEndCard: allowanceCard } : {}) });
      return;
    }
    // REQ-L12 — a spent pass is not a crash: say what happened (no pass is sold, so no way to buy is named).
    const spent = passSpentNotice(err);
    if (spent) { void this.post({ type: "streamError", streamId, error: spent, activityUnavailable: {cause:"exhausted",audience}, retry: false }); return; }
    if (unavailable) {
      const requestId = err instanceof ProxyAuthError || err instanceof ProxyTransportError ? err.requestId : undefined;
      if (requestId) this.lastRequestId = requestId;
      await this.post({ type: 'streamError', streamId, error: err instanceof ProxyAuthError ? err.friendly : sdkErrorDisplayText(err, audience), activityUnavailable: unavailable, requestId, retry: retryable });
      return;
    }
    // REQ-L12 — the SDK's api_retry carries only 401, which is not enough to
    // call a code refunded or expired. For a profile already typed as a bought
    // pass, re-read the authenticated profile endpoint and trust only its exact
    // native-seat ending code. A valid profile, network failure, malformed code,
    // trial profile or any other answer continues through the generic 401 path.
    if (err instanceof SdkGatewayAuthError && current?.profile?.pass && current.token) {
      const refreshed = await fetchProfileResult({ proxyUrl: current.proxyUrl, token: current.token, signal: current.signal }).catch(() => null);
      // A Stop during the bounded profile read owns the final UI state. Do not
      // replace streamStopped with either paid-pass copy or generic auth recovery.
      if (current.signal?.aborted) return;
      const notice = refreshed && !refreshed.ok ? paidPassEndNotice(current.profile.pass, refreshed.failure) : null;
      if (notice) {
        void this.post({ type: "streamError", streamId, error: notice, activityUnavailable: {cause: refreshed && !refreshed.ok && refreshed.failure.code === "trial_revoked_or_reissued" ? "revoked" : "expired",audience}, retry: false });
        return;
      }
    }
    if (err instanceof ProxyAuthError) {
      if (err.requestId) this.lastRequestId = err.requestId;
      void this.post({
        type: "streamError",
        streamId,
        error: err.friendly,
        activityUnavailable: activityFailure({ ...err.evidence, kind: err.kind }, audience) ?? undefined,
        requestId: err.requestId,
        runbookUrl: err.runbookUrl,
        retry: false,
      });
      // #596 — the moment the session closes is the natural trigger for "send today's
      // records". It raises **a notice with one button**, not an automatic upload
      // (#580 AC: no upload of any kind without an explicit action). If the cohort has
      // not opted in, nothing is shown — the server refuses it anyway (fail closed).
      // Once per activation — if toasts stack up on every resend after the lesson
      // ends, nobody reads them from the second one on (the same judgment as the #476
      // fallback notice).
      if (
        err.kind === "session_window" &&
        !this.sessionEndUploadOffered &&
        this.cachedProfile?.analytics?.upload_session_logs === true
      ) {
        this.sessionEndUploadOffered = true;
        void vscode.window
          .showInformationMessage(
            "수업이 끝났어요 — 오늘 활동 기록을 남겨둘까요?",
            "기록 보내기",
          )
          .then((pick) => {
            if (pick === "기록 보내기") {
              void vscode.commands.executeCommand("hypeproof-chat.uploadSessionLogs");
            }
          });
      }
      return;
    }
    // REQ-M45 — the install notice: shown as is, with its request ID, and without "다시 보내기".
    if (err instanceof SdkRequiredError) {
      if (err.requestId) this.lastRequestId = err.requestId;
      void this.post({ type: "streamError", streamId, error: err.message, ...(err.requestId ? { requestId: err.requestId } : {}), retry: err.retry });
      return;
    }
    // REQ-M44 — the SDK's own error text ("Claude Code returned an error result: API Error: …") never reaches the
    // banner: the Service's sentence, or a Korean line by status. The App's own Korean errors pass through unchanged.
    const reason = sdkErrorDisplayText(err, profileAudience(this.cachedProfile));
    const requestId = err instanceof ProxyTransportError ? err.requestId : undefined;
    if (requestId) this.lastRequestId = requestId;
    void this.post({ type: "streamError", streamId, error: reason, requestId, activityUnavailable: {cause: err instanceof TypeError ? "outage" : "unknown", audience}, ...(retryable ? { retry: true } : {}) });
  }

  /**
   * REQ-STUDIO-TASK-RUN-STATE — tells the webview while a modal raised by this request is open, so the
   * task rail and the busy line say 승인 기다리는 중. `onPrompted` fires right before every modal below;
   * an auto-allowed or policy-refused request never shows one and never reports a wait.
   */
  async resolveActionApprovalTracked(req: ActionRequest, onPrompted?: () => void, onDenied?: (source: import("./denialSource").DenialSource) => void): Promise<boolean> {
    let prompted = false;
    const noticeScope = this.turnRequestScope();
    let cancelNotice: (() => void) | undefined;
    try {
      return await this.resolveActionApproval(req, () => {
        if (!prompted) { prompted = true; this.approvalWaits++; void this.post({ type: "approvalWait", waiting: true }); }
        cancelNotice ??= this.finishNotifier.approvalStarted({scope: noticeScope, chatVisible: chatVisible({view: () => this.view, editor: () => this.editorChat}), seat: this.cachedProfile, instructor: this._instructorMode?.isInstructor === true}, req.kind === "openBrowser");
        onPrompted?.();
      }, onDenied);
    } finally {
      cancelNotice?.();
      if (prompted) { this.approvalWaits = Math.max(0, this.approvalWaits - 1); void this.post({ type: "approvalWait", waiting: this.approvalWaits > 0 }); }
    }
  }

  private async handleActionRequest(req: ActionRequest): Promise<void> {
    // A webview-origin write never supplies the text the approval summarises (CGP-ART-R-021): only host-built
    // requests (sdkToolToActionRequest) do, so an existing file here reads "미리 알 수 없어요".
    if (req.kind === "writeFile" && req.payload && typeof req.payload === "object") {
      const { edit: _ignored, ...rest } = req.payload as Record<string, unknown>;
      req = { ...req, payload: rest };
    }
    const approved = await this.resolveActionApprovalTracked(req);
    void this.post({ type: "actionResult", requestId: req.requestId, approved });
  }

  /**
   * Resolve a manual-approve request from streamed assistant code.
   *
   * Policy tiers (#115 / epic #108):
   *   1. Hard-deny: `executeShell` is refused outright — no modal, info toast.
   *      Defense-in-depth on top of the worker's "셸 실행 금지" prompt rule.
   *   2. Path-scope: `writeFile` with an absolute path outside the active
   *      workspace is refused outright — warning toast, no modal.
   *   3. Modal-gated: anything else listed in `requireApprovalFor` triggers
   *      a Warning modal; Approve/Deny → boolean.
   *   4. Allow-by-default: not in the required set → return true.
   *
   * Public so e2e tests can synthesize requests without spinning through the
   * streamed-assistant path.
   */
  /** CGP-AGENT-R-001 — the lesson approval preset the current turn started under (handleSend). */
  private turnApprovalPreset: ApprovalPresetId | null = null;
  /** DEC-11 amended — the seat the current turn started under is a minor's (or unknown). */
  private turnSeatMinor = true;
  /** DEC-11 amended — the turn's profile carried an approval_preset block, understood or not (auto stays off). */
  private turnPresetBlock = false;

  /**
   * DEC-11e (Jay 2026-11-04) — under auto, an outward shell command (shellOutward.ts) asks ONCE per destination.
   * Destinations allowed before from this activity and work folder run without a modal (outwardMemory.ts); a new
   * one asks and is remembered when allowed. A destination this app cannot name asks every time and is never
   * remembered. Declining remembers nothing.
   * DEC-11f (Jay 2026-11-05) — remembered per repository: `shellCwd` is the folder the agent's shell is in when the
   * command starts (the SDK PreToolUse hook's `cwd`, sdkCoach.ts), so a push from a nested repository is resolved to
   * that repository and its remote and remembered as that (repository, destination) pair. Without it, only a work
   * folder with no other repository inside places a bare push.
   */
  private async approveOutwardCommand(command: string, reading: OutwardReading, destructive: boolean, onPrompted?: () => void, shellCwd?: string | null, onDenied?: (source: import("./denialSource").DenialSource) => void, reason?: string): Promise<boolean> {
    const cwd = this.resolveCoachCwd() ?? null;
    let folder: string | null = null;
    try { folder = cwd ? canonicalFolder(cwd) : null; } catch { folder = null; }
    let shell: string | null = null;
    try { shell = typeof shellCwd === "string" && path.isAbsolute(shellCwd) && fs.statSync(shellCwd).isDirectory() ? shellCwd : null; } catch { shell = null; }
    // The folder walk is needed only when the shell's folder is unknown and a push depends on where the shell is.
    const nestedRepo = shell === null && folder !== null && reading.targets.some((t) => t.kind === "git" && (t.dir === null || !path.isAbsolute(t.dir))) && hasNestedGitRepo(folder);
    const { destinations, pairs, unknown } = resolveOutwardDestinations(reading, folder, runGitQuietly, { nestedRepo, shellCwd: shell, cdpath: !!process.env.CDPATH });
    const scope = outwardScopeKey({ cohort: this.activeCohortId ?? null, activity: activityConnections(this.context)?.scope ?? this.nativeHistoryScope ?? null, folder });
    const memory = new OutwardMemory(this.context.globalState);
    const known = !unknown && pairs.length > 0;
    const keys = pairs.map(outwardPairKey);
    if (known && memory.remembersAll(scope, keys)) return true;
    onPrompted?.();
    const outwardPromptId = crypto.randomUUID();
    const pick = await this.commandApprovalRequest.confirm({
      id: outwardPromptId, purpose: "outward", command: describeCommandForApproval(command), destructive, rememberAllowed: false,
      outward: { destinations: known ? destinations : [], remembers: known && scope !== null },
      // #5034 — the AI turn's stated purpose (Bash description), as on the ordinary shell card; absent when none was given.
      ...(reason ? { reason } : {}),
    });
    if (pick !== "allow") { if (this.timedOutApprovals?.delete(outwardPromptId)) onDenied?.("timeout"); else if (this.declinedApprovals?.delete(outwardPromptId)) onDenied?.("declined"); return false; }
    if (known) await memory.remember(scope, keys);
    return true;
  }

  async resolveActionApproval(req: ActionRequest, onPrompted?: () => void, onDenied?: (source: import("./denialSource").DenialSource) => void): Promise<boolean> {
    // CGP-AGENT-R-001 — the lesson's approval preset only ever adds asks (approvalPreset.ts):
    // before_changes/always_ask put writes and every command behind the modal (Tier 3, and the SDK
    // verdict asks for every command); always_ask also ignores and never offers a remembered allow.
    // The stricter of the preset this turn started under and the live profile's: a refresh mid-turn
    // (cachedProfile is null while it refetches) or a looser lesson never loosens before the next turn.
    const preset = stricterPreset(this.turnApprovalPreset, servedApprovalPreset(this.cachedProfile)?.id ?? null);
    const forgetAllows = presetForgetsAllows(preset);
    // DEC-11 amended (Jay 2026-11-04) — with no preset, a personal or adult seat runs in `auto`. A minor seat, or a
    // moment with no live profile (a refresh), keeps today's tiers: auto never applies on a guess.
    const mode = approvalModeFor(preset, this.turnSeatMinor !== false || !this.cachedProfile || isMinorProfile(this.cachedProfile),
      this.turnPresetBlock === true || approvalPresetBlockServed(this.cachedProfile));
    // Tier 1 — shell (epic #431). No longer a hard deny: a cohort that set
    // `sdk_tools.shell` gets arbitrary commands, and THIS modal is the gate.
    // Four shapes, in order of how much they interrupt:
    //   folder consent not full → refused before any allow is read (CGP-AGENT-R-004);
    //   destructive → strong confirm every time, never remembered;
    //   allowed for this task → silent (the participant chose "이번 작업 동안 이 명령 허용" for this exact command);
    //   otherwise   → normal confirm + the option to allow this exact command for this task.
    if (req.kind === "executeShell") {
      const command = (req.payload as { command?: string } | null | undefined)?.command ?? "";
      // REQ-M4a: the flag is re-derived from the command here too and can only
      // be added, never dropped, so a request without the SDK verdict's flag
      // still gets the strong confirm.
      const { destructive } = shellApprovalFor(command, req.destructive === true);
      const scope = this.taskCommandAllowState();
      // Observed before refusing, so a read-only interlude (full → read → full) still ends the allow.
      this.taskCommandAllows.observe(scope.key);
      if (scope.refusal) {
        void vscode.window.showInformationMessage(scope.refusal);
        if (onDenied) onDenied("folder"); else await this.postDenialNotice("folder");
        return false;
      }
      // DEC-11 amended — auto: a command that only touches the work folder runs without a modal (the same reading as
      // the SDK verdict). A link-making or unreadable command, or one that reaches outside, still asks.
      if (mode === "auto" && !shellUnreadable(command) && !mentionsLinkTool(command) &&
          (!destructive || destructiveStaysInFolder(command, this.resolveCoachCwd() ?? null, canonicalizeExistingPath))) {
        // DEC-11e — a command that may send data off this computer asks once per destination, then remembers it.
        const outward = readOutward(command);
        const shellCwd = (req.payload as { shellCwd?: unknown } | null | undefined)?.shellCwd;
        return outward.outward ? this.approveOutwardCommand(command, outward, destructive, onPrompted, typeof shellCwd === "string" ? shellCwd : null, onDenied, commandApprovalReasonFor(req.payload)) : true;
      }
      const exact = destructive || forgetAllows ? null : taskCommandExact(command);

      if (exact && this.taskCommandAllows.has(scope.key, exact.key)) {
        return true;
      }
      const allowGeneration = this.taskCommandAllows.generation;

      onPrompted?.();
      const commandPromptId = crypto.randomUUID();
      const pick = await this.commandApprovalRequest.confirm({
        id: commandPromptId, purpose: commandApprovalPurposeFor(req.payload, destructive),
        command: describeCommandForApproval(command), destructive, rememberAllowed: Boolean(exact),
        ...(commandApprovalReasonFor(req.payload) ? { reason: commandApprovalReasonFor(req.payload) } : {}),
      });
      if (pick === 'deny') { if (this.timedOutApprovals?.delete(commandPromptId)) onDenied?.('timeout'); else if (this.declinedApprovals?.delete(commandPromptId)) onDenied?.('declined'); }
      if (pick === 'remember' && exact) {
        if (this.taskCommandAllows.generation === allowGeneration && this.taskCommandAllowState().key === scope.key) this.taskCommandAllows.remember(scope.key, exact.key);
        return true;
      }
      return pick === 'allow';
    }

    // Tier 1.5 — opening the browser. Asked once per origin.
    //
    // Measured (2026-07-26, real use): while the coach read the reference site's
    // sub-pages one after another, a modal appeared for every page — About ·
    // 첨단디지털 · 평생예방 · 시니어 … The judgment is finished after one answer to
    // "may the coach look around this site", and demanding the same answer five times
    // leaves only the habit of clicking without reading — the exact opposite of what
    // the approval gate was meant to train. It is the same device as the shell's
    // `항상 허용` (above) and, likewise, session-scoped.
    if (req.kind === "openBrowser") {
      // #3464 — one rule for every path that opens a browser for the coach (browserOpenDecision.ts).
      let browserPromptId: string | undefined;
      return decideBrowserOpen({
        rawUrl: (req.payload as {url?:unknown}|null|undefined)?.url,
        forget: forgetAllows,
        remembered: this.approvedBrowserOrigins,
        workspaceRoot: this.resolveCoachCwd() ?? null,
        onPrompted,
        confirm: (prompt) => { browserPromptId = crypto.randomUUID(); return this.browserApprovalRequest.confirm({
          id:browserPromptId, title:cleanName(browserApprovalTitle(this.coachDisplayName())), ...prompt,
        }); },
      }).then(opened => {
        if (!opened && browserPromptId !== undefined) { if (this.timedOutApprovals?.delete(browserPromptId)) onDenied?.('timeout'); else if (this.declinedApprovals?.delete(browserPromptId)) onDenied?.('declined'); }
        return opened;
      });
    }

    // Tier 1.6 — publishing the workspace to a public GitHub repository (publish_site).
    // Asked until the repository is REGISTERED (persisted per GitHub login + repository, shared
    // with the toolbar button — publishRegistry.ts), then never again until "배포 등록 해제".
    // Not configurable through requireApprovalFor (see the ActionRequest kind comment).
    // check_only never reaches here.
    if (req.kind === "publishSite") {
      const payload = (req.payload as { repo_name?: string; stage?: string } | null | undefined) ?? {};
      const publisher = this.sitePublisher();
      if (!publisher.allowed()) { if (onDenied) onDenied("unknown"); else await this.postDenialNotice("unknown"); return false; }
      const repo = publisher.repoNameFor({ repo_name: payload.repo_name || undefined });
      // #3594 — the publish modal answered no: the learner refused a coach tool window.
      const published = await publisher.approveForTool(repo, payload.stage === "save" ? "save" : "publish", onPrompted);
      if (!published) onDenied?.("declined");
      return published;
    }

    // Tier 2 — file access must target the active workspace (write and read).
    if (req.kind === "readFile") {
      const target = (req.payload as { path?: string } | null | undefined)?.path;
      if (typeof target === "string" && target.length > 0 && !isInsideWorkspace(target)) {
        if (onDenied) onDenied("safety"); else await this.postDenialNotice("safety");
        vscode.window.showWarningMessage(
          denialCopy({ source: classifyDenial("path_outside_workspace"), reason: `작업 폴더 밖의 경로예요: ${target}` }),
        );
        return false;
      }
    }
    // REQ-E1 / CGP-AGENT-R-005 — a write is checked for EVERY path it names (not only the first), canonically
    // (a `..` escape or a symlink that resolves outside counts as outside), and refused before any modal. The
    // notice names the path as the modal would (작업 폴더 밖 · <name>), never the full path.
    let writeEntries: WritePathEntry[] = [];
    const writeTargets = req.kind === "writeFile" ? writeTargetsFromPayload(req.payload) : [];
    if (writeTargets.length > 0) {
      const root = this.resolveCoachCwd() ?? vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? null;
      const targets = writeTargets;
      writeEntries = writePathEntries(targets, root);
      // With a work folder, its canonical containment decides; without one, the open workspace folders do (as before).
      const outside = writeEntries.filter((e, i) => (root ? e.outside : !isInsideWorkspace(targets[i].path)));
      if (outside.length > 0) {
        if (onDenied) onDenied("safety"); else await this.postDenialNotice("safety");
        vscode.window.showWarningMessage(
          // One 작업 폴더 밖 token per path; a solo seat (personal, trial, pass) is never told to ask a teacher.
          denialCopy({ source: classifyDenial("path_outside_workspace"), reason: `저장하려는 곳: ${outside.map((e) => e.display).join(", ")}` }, profileAudience(this.cachedProfile)),
        );
        return false;
      }
    }

    // Tier 3 — modal-gated.
    const cfg = vscode.workspace.getConfiguration("hypeproofChat");
    //
    // writeFile is **out** of this list (원장 decision 2026-07-27, reversing an
    // earlier decision).
    //
    // By the time this modal appears, the safety checks are already done: a path
    // outside the workspace is refused with no modal by evaluateSdkToolUse's
    // containment. So the only function left was not safety but teaching delegation
    // judgment — and in the measurements that teaching did not hold up.
    //
    //   07-27 turn 2: one file-save modal was left sitting for **174 seconds**. The
    //   원장 was not in front of the screen, and the coach was stuck doing nothing the
    //   whole time. The day before, a 42.2-second one was 77% of one turn's approval
    //   wait. There was also a day it appeared 8 times in one turn, and then it was
    //   clicked within 3–4 seconds — the rhythm of clicking without reading.
    //
    // So this modal becomes one of two things: missed, stopping the session; or
    // clicked by reflex, teaching nothing. Delegation judgment is taught on shell,
    // browser and subagents — those are genuinely hard to undo, or they reach outside.
    //
    // Reverting it is one line of settings: add "writeFile" to
    // hypeproofChat.requireApprovalFor.
    // browserClick is **not** in the list → auto-allowed.
    //
    // The delegation judgment was already made in the decision to open the page
    // (openBrowser). Clicking inside that page is verification, not a new outward act,
    // and browser_read on the same page is already auto-allowed. Measured (07-27): a
    // modal appeared on every loop where the coach "fixed it and clicked to check for
    // himself", and thanks to a missing mapping it even appeared **with the shell copy
    // and empty content**.
    // browserType stays — it can enter a value and go as far as submitting, which is a
    // different kind of act.
    //
    // The single source of the policy is `requireApprovalFor.default` in package.json.
    // When the manifest declares a default, **the manifest always wins** and the
    // second argument below is never reached. #499 was the drift caused by missing
    // that fact — only the code was fixed and not the manifest, so the writeFile modal
    // was still alive while browserType, absent from the list, was unconditionally
    // auto-allowed. To change the policy, edit `default` and `items.enum` in
    // package.json (a smoke test locks it).
    const required = presetRequiredKinds(cfg.get<string[]>("requireApprovalFor", [
      "executeShell",
      "openBrowser",
      "delegateAgent",
      "browserType",
    ]), preset);
    const needsApproval = required.includes(req.kind);
    if (!needsApproval) return true;

    // Ask in Korean. Shell (`코치가 명령을 실행하려고 해요`) and browser (`코치가
    // 브라우저를 열려고 해요`) were Korean, but file writing alone dropped into this
    // generic fallback and went out as `HypeProof Chat wants to writeFile:` /
    // `Deny·Cancel·Approve`.
    //
    // This is not about removing noise, it is about **speed** (measured 2026-07-27):
    // the Korean modals were clicked within 3–4 seconds while this one English modal
    // ate 42.2 seconds — that single instance was 77% of that turn's approval wait.
    // When English suddenly appears in front of an adult professional audience, it
    // takes time to read.
    //
    // The approval gate itself stays (원장 decision 2026-07-27): consciously approving
    // at every moment your own artifact changes IS this track's delegation-judgment
    // training.
    const coachName = this.coachDisplayName();
    // A5 — consult (orchestrator spec §5.1). Only a machine that added consultHelper to
    // requireApprovalFor reaches this line; the default never does. The modal names the helper
    // by its title and model (AE-27), not by its wire id.
    if (req.kind === "consultHelper") {
      const copy = consultApprovalCopy(coachName, orchestratorRosterFor(this.cachedProfile), req.payload);
      onPrompted?.();
      const pick = await vscode.window.showWarningMessage(copy.message, { modal: true }, copy.verb);
      // #3594 — a dismissed or other answer is the learner's refusal of a coach tool window.
      if (pick !== copy.verb) onDenied?.('declined');
      return pick === copy.verb;
    }
    const { title, verb } = approvalCopyFor(coachName)[req.kind] ?? {
      title: approvalFallbackTitle(coachName),
      verb: "허용",
    };
    // DES-CGP-AGENT-05 changes presentation only; the opt-in policy and path gates above remain.
    if (req.kind === "writeFile") {
      onPrompted?.();
      // #3586 — a timed-out window reports its own source; the answer stays a refusal either way.
      const approvalId=randomId();
      const approved=await this.confirmWriteFiles(approvalId,title,verb,writeEntries,req.payload);
      if(!approved && this.timedOutApprovals?.delete(approvalId)) onDenied?.('timeout');
      else if(!approved && this.declinedApprovals?.delete(approvalId)) onDenied?.('declined');
      return approved;
    }
    onPrompted?.();
    const pick = await vscode.window.showWarningMessage(
      `${title}\n\n${req.description}`,
      { modal: true },
      verb,
    );
    return pick === verb;
  }

  private lessonWorkFor(sha256: string): Record<string, StepWork> {
    return (this.context.workspaceState.get<Record<string, Record<string, StepWork>>>("hps.lessonWork") ?? {})[sha256] ?? {};
  }

  /**
   * AE-01 (#554) — one goal save, judged against the served lesson and the stored goal (`acceptGoalSave`), then
   * answered to every chat view with the id of the save it answers, so only the view that sent it shows the note. A
   * stored save carries the goal as stored. A refused or failed save stores nothing and carries no goal, so every view
   * keeps the goal and the typed text it shows (the host may have no lesson at hand while the screen still draws one);
   * only a `stale` refusal brings the newer goal the save lost to.
   */
  private async saveGoal(msg: unknown): Promise<void> {
    const lesson = this.cachedProfile?.lesson;
    const activity = activityConnections(this.context)?.scope ?? null;
    const all = this.context.workspaceState.get<unknown>(STUDENT_GOAL_KEY);
    const requestId = goalRequestIdOf(msg);
    const echo = requestId ? { requestId } : {};
    // Re-check at execution time: queued writes may outlive an activity or instructor switch.
    if (msg && typeof msg === "object" &&
        (!("activityId" in msg) || msg.activityId !== activity ||
          ("status" in msg && ChatPanelProvider.learnerClosed(this)))) {
      await this.post({ type: "goalState", error: GOAL_REFUSAL_SENTENCES.other_lesson, ...echo });
      return;
    }
    const saved = acceptGoalSave(lesson, activity, msg, all, Date.now());
    if (!saved.ok) {
      const newer = saved.code === "stale" ? goalViewOf(lesson, activity, all) : null;
      await this.post({ type: "goalState", ...(newer ? { view: newer } : {}), error: GOAL_REFUSAL_SENTENCES[saved.code], ...echo });
      return;
    }
    try {
      await this.context.workspaceState.update(STUDENT_GOAL_KEY, saved.all);
    } catch {
      await this.post({ type: "goalState", error: GOAL_REFUSAL_SENTENCES.not_stored, ...echo });
      return;
    }
    const view = goalViewOf(lesson, activity, saved.all);
    await this.post({ type: "goalState", ...(view ? { view } : {}), saved: true, ...echo });
  }

  /**
   * #751 G2 — the rehearsal report. The panel's own read-back of what it drew goes out unchanged (only steps of this lesson);
   * the Service compares it with the candidate AND with its own records of the requests made under this code.
   */
  /** #4048 — true only in a rehearsal seat: a return is held and this window is the rehearsal folder. */
  private async rehearsalSeatBand(): Promise<boolean> {
    const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    let folder = root;
    try { if (root) folder = canonicalRoot(root); } catch { folder = root; }
    try { return await rehearsalSeatActiveFor(this.context.secrets, folder); } catch { return false; }
  }

  /**
   * #4102 — what the rehearsal panel shows: the expected stucks of this seat, and the route difference. The rehearsal model
   * name is known only from the local subscription runner; otherwise null (the panel says 알 수 없음). Nothing is secret here.
   */
  private async rehearsalPanelFor(profile: ResolvedProfile | null, localModel: string | undefined): Promise<{ stucks: { id: string; expected_stuck: string }[]; route?: { rehearsalModel: string | null; lessonModel: string | null; minor: boolean } }> {
    const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    let folder = root;
    try { if (root) folder = canonicalRoot(root); } catch { folder = root; }
    const stucks = await rehearsalStucksAt(this.context.secrets, folder).catch(() => []);
    // The route band only for a subscription rehearsal; the checklist shows on both paths.
    const route = rehearsalRouteFor(profile, localModel);
    return {
      stucks: stucks.map((s) => ({ id: s.id, expected_stuck: s.expected_stuck })),
      ...(route ? { route } : {}),
    };
  }

  // #4501 — fire-and-forget after the turn result is drawn. A failure is counted for the report; the student is not blocked.
  // #19 — the coach system prompt for this turn (subscription rehearsal only). Not logged, not posted, not written to disk.
  // A failed download throws its student sentence before the turn starts, so the turn makes no model call and no upload.
  private async rehearsalCoachPrompt(profile: { rehearsal?: { id: string } | undefined }, step?: string, help?: string): Promise<string> {
    const rehearsalId = profile.rehearsal?.id;
    if (!rehearsalId) throw new Error(REHEARSAL_COACH_UNAVAILABLE);
    const held = this.rehearsalCoachHeld.get(rehearsalId, step, help);
    if (held !== undefined) return held;
    const code = await this.context.secrets.get(TOKEN_KEY);
    if (!code) throw new Error(REHEARSAL_COACH_CODE_MISSING);
    const base = vscode.workspace.getConfiguration("hypeproofChat").get<string>("proxyUrl", "https://api.hypeproof-ai.xyz/v1");
    const got = await downloadRehearsalCoach({ base, code, rehearsalId, step, help, log: l => this.ensureLogChannel().appendLine(l) });
    if (!got.ok) throw new Error(REHEARSAL_COACH_UNAVAILABLE);
    this.rehearsalCoachHeld.set(rehearsalId, step, help, got.system);
    return got.system;
  }

  private uploadRehearsalTurnFor(f: { turnId: string; model: string; toolNames: string[]; offeredNames?: string[]; answered: boolean; step?: string; helpMode?: string; profile: { rehearsal?: unknown; lesson?: { content: { steps: Array<{ id: string; help?: { default: string } }> } } | null } }): Promise<void> {
    if (!f.profile.rehearsal) return Promise.resolve();
    const step = f.profile.lesson?.content.steps.find(s => s.id === f.step);
    const body = rehearsalTurnBody({
      turnId: f.turnId, model: f.model, toolNames: f.toolNames, offeredNames: f.offeredNames, answered: f.answered, at: new Date().toISOString(),
      stepId: f.step ?? null, helpReceipt: helpReceiptFor(step, f.helpMode),
    });
    const cfgUp = vscode.workspace.getConfiguration("hypeproofChat");
    return uploadRehearsalTurn({ secrets: this.context.secrets, base: cfgUp.get<string>("proxyUrl", "https://api.hypeproof-ai.xyz/v1").replace(/\/$/, ""), body, log: l => this.ensureLogChannel().appendLine(l) })
      .then(o => this.noteRehearsalUpload(f.turnId, body, o), () => this.noteRehearsalUpload(f.turnId, body, undefined));
  }

  // A 2xx clears the turn. 400 and 413 mean the body itself is wrong: the turn is dropped, not retried, and counted.
  // 429 (turn_limit) repeats with the same body: not retried, its reason is kept for the report sentence.
  // Other refusals and 5xx/network stay unsent and are retried once before the report.
  private noteRehearsalUpload(turnId: string, body: Record<string, unknown>, o: UploadOutcome | undefined): void {
    const status = o && typeof o.status === "number" ? o.status : undefined;
    if (status !== undefined && status >= 200 && status < 300) {
      this.rehearsalUploadUnsent.delete(turnId);
      this.rehearsalUploadRejected = undefined;
      return;
    }
    if (status === 400 || status === 413) {
      this.rehearsalUploadUnsent.delete(turnId);
      this.rehearsalUploadDropped += 1;
      return;
    }
    if (status === 429) {
      this.rehearsalUploadUnsent.delete(turnId);
      this.rehearsalUploadRejected = { status, reason: o && "reason" in o ? o.reason : undefined };
      return;
    }
    this.rehearsalUploadUnsent.set(turnId, body);
    if (status !== undefined && [403, 404, 409, 410].includes(status)) this.rehearsalUploadRejected = { status, reason: o && "reason" in o ? o.reason : undefined };
  }

  private async sendRehearsalReport(steps:import("./lessonFocus").RenderedStep[], mission?: unknown, checklist?: unknown): Promise<void> {
    const profile = this.cachedProfile, lesson = profile?.lesson, token = await this.context.secrets.get(TOKEN_KEY);
    if (!profile?.rehearsal || !lesson || !token) { await this.post({ type: "rehearsalState", state: "error", message: "리허설 코드로 연 수업이 아닙니다." }); return; }
    // #4501 — a subscription rehearsal: the report waits for the turn uploads. The rehearsal code (checked above) is the credential.
    if (mustStayLocal(profile.rehearsal)) {
      const cfgUp = vscode.workspace.getConfiguration("hypeproofChat");
      const base = cfgUp.get<string>("proxyUrl", "https://api.hypeproof-ai.xyz/v1").replace(/\/$/, "");
      for (const [id, body] of [...this.rehearsalUploadUnsent]) {
        const o = await uploadRehearsalTurn({ secrets: this.context.secrets, base, body, log: l => this.ensureLogChannel().appendLine(l) });
        this.noteRehearsalUpload(id, body, o);
      }
      // The first press shows what is still unsent (or why the Service refused it); the second press sends the report anyway (the Service judges it).
      if (this.rehearsalUploadUnsent.size && !this.rehearsalUploadHeldOnce) {
        this.rehearsalUploadHeldOnce = true;
        const rej = this.rehearsalUploadRejected;
        const message = rej
          ? rehearsalReportRejectionSentence({ status: rej.status, reason: rej.reason, subscription: true })
          : rehearsalUploadPendingSentence(this.rehearsalUploadUnsent.size);
        await this.post({ type: "rehearsalState", state: "error", message });
        return;
      }
      this.rehearsalUploadHeldOnce = false;
      // Dropped turns are said once here and the report still goes out.
      if (this.rehearsalUploadDropped) await this.post({ type: "rehearsalState", state: "error", message: rehearsalUploadDroppedSentence(this.rehearsalUploadDropped) });
    }
    const cfg = vscode.workspace.getConfiguration("hypeproofChat");
    const pkg = this.context.extension.packageJSON as { version?: string; devDependencies?: Record<string, string> };
    // #4102 — the checklist is kept only for the stucks of this seat, and only what the person marked (nothing marked: no field).
    const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    let folder = root;
    try { if (root) folder = canonicalRoot(root); } catch { folder = root; }
    const marked = checklistForReport(checklist, await rehearsalStucksAt(this.context.secrets, folder).catch(() => []));
    const report = rehearsalReport(lesson, Array.isArray(steps) ? steps : [], {
      extension_version: String(pkg.version ?? "unknown"), host: `${vscode.env.appName} ${vscode.version}`.slice(0, 120),
      runtime: cfg.get<string>("coachRuntime", "proxy"), sdk: String(pkg.devDependencies?.["@anthropic-ai/claude-agent-sdk"] ?? "none").slice(0, 120),
      os: process.platform, arch: process.arch,
    }, mission, marked);
    await this.post({ type: "rehearsalState", state: "sending" });
    try {
      const base = cfg.get<string>("proxyUrl", "https://api.hypeproof-ai.xyz/v1").replace(/\/$/, "");
      const r = await fetch(base + "/classroom/rehearsal/report", { method: "POST", headers: { authorization: "Bearer " + token, "content-type": "application/json" }, body: JSON.stringify(report) });
      const j = await r.json().catch(() => ({})) as { verdict?: string; reasons?: string[]; reason?: string; error?: string };
      if (!r.ok) { await this.post({ type: "rehearsalState", state: "error", message: rehearsalReportRejectionSentence({ status: r.status, reason: j.reason, subscription: mustStayLocal(profile.rehearsal) }) }); return; }
      await this.post({ type: "rehearsalState", state: "sent", verdict: j.verdict, reasons: j.reasons ?? [] });
      // #4048 — only a report that was sent reaches the question whether to return. #4514 — the sent mark is stored first, so the band asks the same question later.
      await markRehearsalReportSent();
      await leaveRehearsalAfterReport();
    } catch { await this.post({ type: "rehearsalState", state: "error", message: rehearsalReportRejectionSentence({ subscription: mustStayLocal(profile.rehearsal) }) }); }
  }

  // #3563 — opens the Chalk instructor tab from the Studio notice. Without the Chalk extension, say so.
  private async openChalkInstructorTab(): Promise<void> {
    if (!vscode.extensions.getExtension(CHALK_EXTENSION_ID)) {
      void vscode.window.showWarningMessage("Chalk 확장이 설치되어 있지 않아요. Chalk 확장을 설치한 뒤 다시 눌러 주세요.");
      return;
    }
    await vscode.commands.executeCommand(CHALK_INSTRUCTOR_TAB_COMMAND);
  }

  /**
   * CGP-SHELL-R-024 / D-023 (ADM-11) — compare this classroom seat's served lesson settings with the ones the learner was
   * last told about (persisted per seat) and return the change lines to draw. The seat key is a hash of the Service and the
   * activity id (the token when there is none), so no credential is stored. While a turn runs, nothing new is shown and the
   * baseline stays: the running turn keeps the settings it started with, and the line is posted when it ends. A U3 switch
   * adopted by the turn-start preflight is the exception: it applies to the turn that is starting, so it is told before it.
   */
  private async observeLessonSettings(o: { profile: ResolvedProfile | null; token: string | undefined; proxyUrl: string; seatInputs: SeatInputs; instructor: boolean; local: boolean }): Promise<LessonSettingsNotice[]> {
    const store = this.context.globalState;
    if (!store || !o.token || !lessonSettingsChangeApplies(o.profile, o.instructor, o.local)) return [];
    const activity = /^[a-f0-9]{64}$/.test(o.profile?.activity_id ?? "") ? ["activity", o.profile!.activity_id] : ["credential", o.token];
    const seat = createHash("sha256").update(JSON.stringify(["lesson-settings", o.proxyUrl, activity])).digest("hex");
    let lastMessageId: string | null = null;
    try { lastMessageId = this.getHistory().at(-1)?.id ?? null; } catch { lastMessageId = null; }
    try {
      const result = await (this.lessonChanges ??= new LessonSettingsChangeTracker(store)).observe({
        seat, profile: o.profile, instructor: o.instructor, local: o.local,
        caps: lessonCapabilityRows(o.profile!, o.seatInputs),
        turnRunning: this.lessonPreflightAdopting !== true && this.lessonTurnRunning(),
        lastMessageId, task: this.planTaskKey(),
      });
      this.lessonChangeDeferred = result.deferred;
      // The turn may have ended while this post was being built (its end found no deferred line yet): post once more.
      if (result.deferred && !this.lessonTurnRunning()) void Promise.resolve().then(() => this.releaseDeferredLessonLine());
      return result.notices;
    } catch (err) {
      // A storage failure must never stop the config post; the line is simply not drawn this time.
      console.warn("[lesson-settings-change] observation failed:", err);
      return [];
    }
  }

  /**
   * CGP-SHELL-R-024 — the panel drew settings-change line `id`. It counts as seen (and the seat's baseline moves) only
   * while a chat surface is visible: the sidebar webview keeps rendering while collapsed, and its document does not
   * always say so. A line drawn while hidden is counted when a chat surface is shown.
   */
  /** A work slot (a turn, an image edit) ended: a settings change it held back is told now, before the next turn. */
  private releaseDeferredLessonLine(): void {
    if (!this.lessonChangeDeferred) return;
    this.lessonChangeDeferred = false;
    void this.postConfig().catch(() => {});
  }
  /** hasActiveStream, tolerant of the partial providers some host fixtures build (no activeStreams map): unknown = not running. */
  private lessonTurnRunning(): boolean {
    try { return this.hasActiveStream(); } catch { return false; }
  }
  private async lessonSettingsLineShown(id: string): Promise<void> {
    if (chatVisible({ view: () => this.view, editor: () => this.editorChat })) { await this.lessonChanges?.seen(id).catch(() => false); return; }
    (this.lessonLinesDrawnHidden ??= new Set()).add(id);
  }
  private async flushLessonLinesShown(): Promise<void> {
    this.countDoctorLine();
    const ids = [...(this.lessonLinesDrawnHidden ?? [])];
    if (!ids.length || !chatVisible({ view: () => this.view, editor: () => this.editorChat })) return;
    this.lessonLinesDrawnHidden?.clear();
    for (const id of ids) await this.lessonChanges?.seen(id).catch(() => false);
  }

  /**
   * CGP-SHELL-R-019 — the 팁 보기 choice of the seat the current config was built for. Created on first use, so a
   * provider made without the constructor (host test harnesses build one with Object.create) never throws in postConfig.
   */
  private lessonTipsPref: LessonTipsPreference | undefined;
  /**
   * CGP-VOICE-R-029 — the voice tip is due only for a known seat with 팁 보기 on, not yet shown on this computer,
   * at the start of a task, never for an instructor. Never throws.
   */
  private async postVoiceTip(requestId: string, taskEmpty: boolean): Promise<void> {
    let show = false;
    try {
      const seat = this.lessonTips.currentSeat;
      // A seat change closes a tip left open for the previous seat, even when no dismiss arrived (hidden panel).
      if (this.voiceTipOpenSeat !== undefined && this.voiceTipOpenSeat !== seat) this.voiceTipOpenSeat = undefined;
      show = voiceTipDue(this.context.globalState?.get(VOICE_TIP_KEY), {
        seat, taskEmpty, instructor: this._instructorMode?.isInstructor === true, openSeat: this.voiceTipOpenSeat,
        tipsOn: this.lessonTips.on(this.context.globalState?.get(LESSON_TIPS_KEY)),
      });
    } catch { show = false; }
    await this.post({ type: "voiceTip", requestId, show });
  }
  /** CGP-VOICE-R-029 — the seat whose tip is drawn in this window and not closed yet (memory only). */
  private voiceTipOpenSeat?: string;
  /**
   * CGP-VOICE-R-029 — drawn (`open`) or gone: either way this seat has seen the tip. A late "shown" after a close
   * cannot reopen it (the seat is already recorded). An empty seat stores nothing (it never shows).
   */
  private async noteVoiceTip(open: boolean): Promise<void> {
    // Any dismiss closes it, even one that arrives after a seat switch (the open seat may be the previous one).
    if (!open) this.voiceTipOpenSeat = undefined;
    const seat = this.lessonTips.currentSeat;
    if (!seat) return;
    const seen = voiceTipStore(this.context.globalState?.get(VOICE_TIP_KEY)).seen.includes(seat);
    if (open && !seen) this.voiceTipOpenSeat = seat;
    else if (open && this.voiceTipOpenSeat !== seat) this.voiceTipOpenSeat = undefined;
    if (seen) return;
    try { await this.context.globalState.update(VOICE_TIP_KEY, withVoiceTipSeen(this.context.globalState.get(VOICE_TIP_KEY), seat)); } catch { /* the tip stays closed here */ }
  }
  private get lessonTips(): LessonTipsPreference { return this.lessonTipsPref ??= new LessonTipsPreference(); }
  private voiceSoundsPref: VoiceSoundsPreference | undefined;
  /** CGP-VOICE-R-018 — lazy, like lessonTips, so a harness-built provider (Object.create) never throws. */
  private get voiceSounds(): VoiceSoundsPreference { return this.voiceSoundsPref ??= new VoiceSoundsPreference(); }
  /** CGP-SHELL-R-019 — failed runs per lesson step, this window only (memory; nothing stored or sent but the observation). */
  private runFailuresTracker: RunFailureTracker | undefined;
  private get runFailures(): RunFailureTracker { return this.runFailuresTracker ??= new RunFailureTracker(); }

  /**
   * #4548 — the instructor seat decision and the Chalk activation. postConfig calls it on the chat view path, and the
   * reopen path calls it once after a completed rehearsal return (refreshAfterReturn). It posts nothing to the webview.
   */
  private async refreshInstructorSeat(input: { token: string | null | undefined; issuerToken: string | undefined; profile: ResolvedProfile | null; seatGen: number; proxyUrl: string }): Promise<{ panelMode: ReturnType<typeof decideMode>; issuerToken: string | undefined; isInstructor: boolean; instructorSeat: boolean; chalkInstructorTab: ReturnType<typeof chalkInstructorTabField> }> {
    const { seatGen, proxyUrl, issuerToken } = input;
    const token = input.token;
    const profile = input.profile;
    // #1298 A-01 — student slot takes priority. If the student token is active
    // (present, not expired, not hard-rejected), skip the instructor check entirely
    // to prevent the instructor panel from flashing during a rehearsal.
    // profileFetched: ensureProfile() completed and recorded an answer (ok or failure).
    // Distinct from "token exists" to handle the connections.matchesService=false early-return.
    const profileFetched = !!token && (profile !== null || this.lastProfileFailure !== null);
    const studentProfileStatus = profileFailureToStatus(
      this.lastProfileFailure,
      !!token,
      profileFetched,
    );
    // #4934 — the seat decision (instructorSeatChoice.ts resolveInstructorSeat): the picked seat for this account, an
    // issuer in the slot, a held rehearsal return, and one silent renewal for a rejected issuer.
    const rehearsalHeld = await returnHeld(this.context.secrets);
    // #4936 — three account states. Unknown (the restore has not answered): the learner seat for this refresh, no
    // issuer use, no whoami, no writes. Otherwise a mismatched account-stored issuer is removed before any whoami.
    // No account host (accounts disabled, or a fixture without one): there is no session to wait for.
    const status: SeatAccountStatus = this.accountStatusSource?.() ?? { kind: "signedOut" };
    const accountId = status.kind === "signedIn" ? status.accountId : undefined;
    const outcome = await decideSeatForRefresh({
      status,
      studentToken: token ?? undefined,
      studentProfileStatus,
      rehearsalHeld,
      issuer: issuerToken,
      memento: this.context.globalState,
      secrets: this.context.secrets,
      seat: {
        whoami: async (issuer) => {
          if (seatGen === this.instructorSeatGen) this.decidedSeat = "undecided"; // no answer yet: an older "learner" must not stand while it waits
          // #5104 — this check's own answer: an overlapping refresh may reset the shared manager meanwhile.
          const answer = await this._instructorMode.checkWhoami?.(issuer, proxyUrl);
          if (answer && typeof answer === "object" && "ok" in answer) return answer;
          const ok = await this._instructorMode.checkInstructorMode(issuer, proxyUrl);
          return { ok, status: this._instructorMode.lastWhoamiStatus, cohorts: this._instructorMode.cohorts };
        },
        renew: async () => ((await this.issuerRenewal?.()) ? await resolveInstructorTokenFromSecrets(this.context.secrets) : undefined),
        setChoice: (choice) => writeSeatChoice(this.context.globalState, choice, this.accountIdSource?.()),
        dropIssuer: async () => { this.onIssuerAutoRejected?.(); },
      },
    });
    const panelMode = outcome.panelMode;
    let isInstructor = outcome.isInstructor;
    if (panelMode === "instructor") {
      // No issuer in the slot: the instructor check still runs as before (it answers for the missing issuer itself).
      if (!outcome.issuer) isInstructor = await this._instructorMode.checkInstructorMode(undefined, proxyUrl);
    } else {
      // Student slot active: clear any cached instructor state so that handleSend and other
      // callers checking this._instructorMode.isInstructor === true see false, not a stale true.
      this._instructorMode.reset();
      isInstructor = false;
    }
    // Set from the decision before any further await and before the chalk branch clears isInstructor:
    // learner-only surfaces below and in the handlers stay closed for this seat. A newer run or a clear wins.
    const instructorSeat = isInstructor;
    if (seatGen === this.instructorSeatGen) this.decidedSeat = decidedSeat(outcome, { instructor: isInstructor, issuerGiven: !!issuerToken, accountKnown: status.kind !== "unknown" });
    if (seatGen === this.instructorSeatGen && this.instructorSeat !== instructorSeat) {
      this.instructorSeat = instructorSeat;
      this.onCoachSurfaceChanged?.();
    }
    // #5479 — the palette's return command follows this decision. Here, not in postConfig: a start with a stored issuer
    // decides the seat with no chat view (decideInstructorSeatWithoutView), and the palette must have it there too.
    if (seatGen === this.instructorSeatGen) publishInstructorSeatContext(instructorSeat);
    if (seatGen === this.instructorSeatGen && (instructorSeat || this.cachedProfile)) void this.markSeatExtensions(!instructorSeat && reportInsteadFor(this.cachedProfile) !== null);
    this.doctor?.syncSeat?.();
    // #3597 — the release app's instructor CLI gate (re-checked only when its inputs change).
    await refreshReleaseGate(this as unknown as ReleaseGateHost, isInstructor, panelMode);
    // #3563 — decide the Chalk tab flag before the chalk branch clears isInstructor below.
    const chalkInstructorTab = chalkInstructorTabField(isInstructor);
    // C-5: the Chalk contract is the one instructor runtime. Studio keeps no legacy instructor turn.
    // #4936 — the contract takes the whoami cohorts for the Chalk tab's course list. #5198 — from this refresh's own
    // outcome: an overlapping refresh may have reset the shared manager, which would leave its field empty.
    this.syncChalkContract({ isInstructor, panelMode, issuerToken: outcome.issuer, proxyUrl: this._instructorMode.verifiedServerUrl ?? proxyUrl, cohorts: isInstructor ? outcome.cohorts : undefined });
    (this.whoamiRecord ??= new WhoamiDecisionRecord()).settle(this.decisionGeneration, outcome.whoami);
    this._instructorMode.reset();
    isInstructor = false;
    return { panelMode, issuerToken: outcome.issuer, isInstructor, instructorSeat, chalkInstructorTab };
  }

  /**
   * #4934 — the open verdict: whoami accepted the issuer and the Chalk session is active. It waits for the Chalk sync
   * that the last refresh queued, so the answer is the state after that refresh.
   */
  async instructorOpenVerdict(): Promise<InstructorOpenVerdict> {
    await this.contractSync;
    return instructorOpenVerdict({ whoami: (this.whoamiRecord ??= new WhoamiDecisionRecord()).read(), chalkActive: !!this.contractView.token });
  }

  // #4934 — the whoami verdict of the latest refresh, by generation (a refresh that returns early leaves none).
  private whoamiRecord?: WhoamiDecisionRecord;
  private decisionGeneration = 0;
  // #4934 — the account id the seat choice belongs to (null when signed out); set by extension.ts.
  accountIdSource?: () => string | undefined;
  // #4936 — the three-state account status for the seat decisions (local state only); set by extension.ts.
  accountStatusSource?: () => SeatAccountStatus;

  /**
   * #4548 — after a completed rehearsal return (activateAfterReturn), the instructor decision once, with no chat view.
   * It uses the same decision as postConfig and posts nothing to the webview.
   */
  async refreshAfterReturn(): Promise<void> {
    await this.decideInstructorSeatWithoutView();
  }

  /**
   * The instructor decision once, with no chat view (#4548 return, chalk#193 start with a stored issuer). The Chalk
   * contract activates only when the decision is the instructor seat. It posts nothing to the webview.
   * Returns whether the decision is the instructor seat.
   */
  async decideInstructorSeatWithoutView(): Promise<boolean> {
    const seatGen = this.instructorSeatGen = (this.instructorSeatGen ?? 0) + 1;
    const token = await this.context.secrets.get(TOKEN_KEY);
    const proxyUrl = vscode.workspace.getConfiguration("hypeproofChat").get<string>("proxyUrl", "https://api.hypeproof-ai.xyz/v1");
    const issuerToken = await resolveInstructorTokenFromSecrets(this.context.secrets);
    return (await this.refreshInstructorSeat({ token, issuerToken, profile: this.cachedProfile ?? null, seatGen, proxyUrl })).instructorSeat;
  }

  private async postConfig(): Promise<void> {
    const seatGen = this.instructorSeatGen = (this.instructorSeatGen ?? 0) + 1;
    this.decisionGeneration = (this.whoamiRecord ??= new WhoamiDecisionRecord()).begin();
    this.currentClassNoticeId = undefined;
    // CGP-KNOW-R-021 — profile and workspace root decide where browser downloads go.
    void this.downloadWatcher?.reapply();
    const activity=activityConnections(this.context)?.current;
    const scope=activity?.id;
    await this.draftWrites;
    await this.loadAccess();
    this.applyPendingFundingSelection();
    const cfg = vscode.workspace.getConfiguration("hypeproofChat");
    const token = await this.context.secrets.get(TOKEN_KEY);
    const profile = await this.ensureProfile();
    const selection = availableModelSelection(profile, cfg.get<'proxy' | 'agent-sdk'>('coachRuntime', 'proxy'));
    const settingModel = cfg.get<string>('model', 'hypeproof-default');
    const model = profile && selection ? selectedModel(profile, selection, this.context.workspaceState.get<SavedModelChoice>('hps.modelChoice'), settingModel) : settingModel;
    const effort = profile && selection ? selectedEffort(profile,selection,model,this.context.workspaceState.get<SavedEffortChoice>('hps.effortChoice')) : undefined;
    const effortScope = profile ? JSON.stringify([token, modelSelectionScope(profile)]) : undefined;
    if (this.effortScope !== effortScope) {
      this.effortScope = effortScope;
      this.effortTurn = undefined; this.effortResult = undefined; this.effortNotice = undefined;
    }
    if (scope!==activityConnections(this.context)?.scope) return;
    const local=(localRuntimeConfig(vscode.env.appName,cfg.get<string>('proxyUrl','https://api.hypeproof-ai.xyz/v1')) ?? instructorLocalRuntime(this._instructorMode.isInstructor === true, this.releaseRuntime));
    const proxyUrl = cfg.get<string>("proxyUrl", "https://api.hypeproof-ai.xyz/v1");
    // Instructor auth always uses the issuer token slot, never the student token. Read before the director call, as before the extraction.
    const issuerTokenRead = await resolveInstructorTokenFromSecrets(this.context.secrets);
    // cr-review — the director's Weekly Review command follows the switch as the Service answers this token.
    void this.refreshCrDirectorContext();
    const decision = await this.refreshInstructorSeat({ token, issuerToken: issuerTokenRead, profile, seatGen, proxyUrl });
    const { panelMode, issuerToken, chalkInstructorTab, instructorSeat } = decision;
    let isInstructor = decision.isInstructor;
    // CGP-AGENT-R-004 — an instructor flip ends every task allow, even with no shell request in between.
    if (this.lastAllowInstructor !== undefined && this.lastAllowInstructor !== isInstructor) this.endTaskCommandAllows();
    this.lastAllowInstructor = isInstructor;
    // #1298 — on the auto-read path (postConfig/refresh), act on the whoami result.
    // The setInstructorToken command has its own rejection handler; this covers the background refresh path.
    if (issuerToken) {
      const action = this._instructorMode.handleAutoReadResult();
      if (action === "rejected_delete_and_show") {
        if (await this.issuerRenewal?.()) void this.refreshConfig();
        else this.onIssuerAutoRejected?.();
      }
    }
    // #4936 — the learner-mode header: local state only (the stored choice), never a Lab call.
    // The 학생 모드 · 이용권 header names an account pass: a choice made with no account (#5424) does not draw it.
    const seatAccount = this.accountIdSource?.();
    const learnerSeatLabel = learnerSeatLabelFor({ studentSeat: panelMode === "student", storedChoice: seatAccount ? readSeatChoice(this.context.globalState, seatAccount) : undefined });
    await this.prepareTaskWorkspace?.(isInstructor);
    if (scope !== activityConnections(this.context)?.scope) return;
    const taskStore = this.currentTaskStore?.();
    const taskView = taskStore?.getView();
    const taskMove = taskView ? await this.taskMoveState() : undefined;
    // REQ-L12 ⑫ — flag off (no Service offer) reads nothing and changes nothing.
    const carryover = activity && carryoverAdvertised(profile) ? carryoverState(activity.id, true, this.carryoverStores()).view : null;
    const toolProfile = profile ? accessProfile(profile, this.accessState?.view?.choices.find(choice => choice.id === this.accessState?.selected)) : null;
    const toolRuntime = selection?.source === 'lesson' ? selection.runtime : resolveCoachRuntime({
      settingRuntime: cfg.get<'proxy' | 'agent-sdk'>('coachRuntime', 'proxy'), profileRuntime: toolProfile?.coach_runtime, minorCohort: toolProfile?.minor_cohort,
    });
    // REQ-M47 and CGP-SHELL-R-024 evaluate a served profile the same way: this access choice, this runtime setting, this fallback.
    const seatInputs: SeatInputs = { choice: this.accessState?.view?.choices.find(choice => choice.id === this.accessState?.selected), settingRuntime: cfg.get<'proxy' | 'agent-sdk'>('coachRuntime', 'proxy'), fallback: !!this.fallbackNoticeShown, requiredApprovals: presetRequiredKinds(cfg.get<string[]>("requireApprovalFor", []), servedApprovalPreset(this.cachedProfile)?.id) };
    // CGP-SHELL-R-024 — the remembered and the new served profile are both evaluated under seatInputs, so only a profile change shows.
    const capabilityChange = (this.capChanges ??= new CapabilityChangeTracker()).observe({ scope: JSON.stringify([token ?? null, scope ?? null]), profile, inputs: seatInputs, instructor: isInstructor, local: !!local });
    // CGP-SHELL-R-024 / D-023 (ADM-11) — a classroom seat is told what the instructor changed, once, before its next turn.
    const lessonSettingsChanges = await this.observeLessonSettings({ profile, token, proxyUrl, seatInputs, instructor: isInstructor, local: !!local });
    // CGP-KNOW-R-015 — the explorer's "이 파일에 대해 묻기" follows the file-attach gate. The host re-checks
    // the gate on every request, so a failed context update never holds up the config post.
    void (async () => vscode.commands.executeCommand("setContext", ASK_ABOUT_FILE_CONTEXT_KEY, fileAttachAllowed(toolProfile, instructorSeat)))().catch(() => undefined);
    this.preview.setAskAboutFileEnabled(fileAttachAllowed(toolProfile, instructorSeat));
    const classWindow = currentClassWindow(this.classWindowSource?.() ?? null, decodeTokenPayloadUnverified(token),
      !!profile && !instructorSeat && !local && (activity?.kind ?? profile.activity_kind) === 'classroom');
    const classNoticeId = classWindowNoticeId(classWindow, decodeTokenPayloadUnverified(token), proxyUrl);
    const visibleClassWindow = classWindow && classNoticeId && this.context.globalState?.get(classWindowReceiptKey(classNoticeId)) !== true
      ? { ...classWindow, noticeId: classNoticeId } : null;
    const entryId = lessonCapabilityEntryId(profile, token, proxyUrl, !!local || instructorSeat);
    // CGP-SHELL-R-019 — the seat the 팁 보기 choice belongs to (the same id as the collapsed learning blocks).
    // A different seat starts with tips on; an in-memory choice does not carry over to it.
    const tipsSeat = collapseSeat({ activityId: profile?.activity_id, entryId, localActivityId: activity?.id });
    const micInput = readMicChoice(this.context.globalState?.get(MIC_INPUT_KEY));
    const readAloudVoice = readStoredVoiceUri(this.context.globalState?.get(READ_ALOUD_VOICE_KEY));
    const readAloudVoiceHintShown = this.context.globalState?.get(READ_ALOUD_VOICE_HINT_KEY) === true;
    const voiceConversationMode = readConversationMode(this.context.globalState?.get(VOICE_CONVERSATION_MODE_KEY));
    if (token !== await this.context.secrets.get(TOKEN_KEY) || scope !== activityConnections(this.context)?.scope) return;
    // After the staleness check: a build that lost a race to a seat switch must not point the 팁 보기 choice at the old seat.
    const tipsSeatChanged = this.lessonTips.currentSeat !== tipsSeat;
    this.lessonTips.forSeat(tipsSeat);
    this.voiceSounds.forSeat(tipsSeat);
    if (tipsSeatChanged) this.emitLessonTipsChanged();
    this.currentClassNoticeId = visibleClassWindow?.noticeId;
    // #4048 — the rehearsal band and its palette item follow the same signal: a rehearsal seat only.
    const seatBand = await this.rehearsalSeatBand();
    // REQ-H17 — a child's seat: the sentence for the screens, and no report command in the palette.
    const reportInstead = await this.reportInstead(profile);
    if (reportInstead) this.problemForm?.finish(null); // a form opened before the seat was known sends nothing
    void (async () => vscode.commands.executeCommand("setContext", "hypeproof-chat.reportInstead", reportInstead !== null))().catch(() => undefined);
    void (async () => vscode.commands.executeCommand("setContext", "hypeproofChat.rehearsalSeat", seatBand))().catch(() => undefined);
    // #4501 — a subscription rehearsal seat in a window with no rehearsal code: say so once (uploads and the report need the code).
    const codeInWindow = !!(await this.context.secrets.get(TOKEN_KEY).then(v => v, () => undefined));
    if (rehearsalCodeNoticeNeeded({ seatBand, subscription: mustStayLocal(profile?.rehearsal), codeInWindow })) {
      if (!this.rehearsalCodeNoticeShown) { this.rehearsalCodeNoticeShown = true; await this.post({ type: "rehearsalState", state: "error", message: REHEARSAL_CODE_MISSING }); }
    } else this.rehearsalCodeNoticeShown = false;
    await this.post({
      type: "config",
      config: {
        ...chalkInstructorTab,
        classWindow: visibleClassWindow,
        folderRestricted: folderConsentState(this.context, profile, { servedRoot: this.servedWorkspaceRoot, instructor: instructorSeat }).tag === "read",
        ...(entryId ? { lessonCapabilityEntry: { id: entryId, seen: this.context.globalState?.get(entryReceiptKey(entryId)) === true } } : {}),
        turnTools: turnToolsAvailability({ profile: toolProfile, runtime: toolRuntime, local: !!local, instructor: instructorSeat }),
        ...(fileAttachAllowed(toolProfile, instructorSeat) ? { fileAttach: true } : {}),
        ...(fileMentionsAllowed(toolProfile, instructorSeat) ? { fileMentions: true } : {}),
        ...(fileAttachAllowed(toolProfile, instructorSeat) ? { materials: true } : {}),
        // After an agent-sdk → proxy fallback this session, turns run on proxy, so the card follows it.
        ...(profile && !local && !isInstructor ? { aiCapabilities: seatAiCapabilities(profile, seatInputs) } : {}),
        ...(capabilityChange && !isInstructor ? { capabilityChange } : {}),
        ...(lessonSettingsChanges.length && !isInstructor ? { lessonSettingsChanges } : {}),
        ...(seatBand ? { rehearsalSeat: true, rehearsalPanel: await this.rehearsalPanelFor(profile, local?.model) } : {}),
        proxyUrl,
        model:local?.model??model,
        hasToken: !!token,
        workTakeawayEnabled: vscode.workspace.getConfiguration('hypeproofChat').get<boolean>('workTakeawayEnabled', false),
        // GRD-24 — the always-visible guardian notice on a child seat.
        ...(reportInstead ? { reportInstead } : {}),
        ...(childGuardianNotice(profile) ? { guardianNotice: childGuardianNotice(profile) } : {}),
        ...(taskView ? { taskWorkspace: taskView } : {}),
        // CGP-KNOW-R-029 — whether this seat may open a "기록 없이 묻기" task (fail closed: adult personal seats only).
        ...(!isInstructor ? { temporaryTask: { allowed: this.temporaryTaskAllowed(profile) } } : {}),
        ...(taskView && taskMove ? { taskMove } : {}),
        ...(activity && carryover ? { carryover } : {}),
        ...(activity ? {activity:{id:activity.id,name:activity.name,kind:activity.kind,workspace:activity.workspace,verified:!!profile,...(profile?.pass?{pass:profile.pass}:{}),...(profile?.trial&&!profile.pass?{trial:profile.trial}:{}),...(isFreeSeat(profile)?{free:true}:{}),...(mayBeAccountSeatRecord(activity)?{accountSeat:true}:{})},
          activityDraft:taskStore && !taskView?.error ? taskStore.getDraft() : this.context.workspaceState.get('hps.activity.draft.'+activity.id,emptyActivityDraft())} : {}),
        // AE-01 (#554) — every mount and reconnect starts from the goal stored for THIS lesson revision and activity.
        studentGoal: goalViewOf(profile?.lesson, scope ?? null, this.context.workspaceState.get<unknown>(STUDENT_GOAL_KEY)),
        activityUnavailable: this.opsHold ? {cause:this.opsHold === 'paused' ? 'paused' : 'forbidden',audience:'classroom'} : this.lastProfileFailure ? withFiles(activityFailure(this.lastProfileFailure, activity ? seatAudience(activity) : profileAudience(profile)), this.workFolder?.()) ?? (this.lastProfileFailure.reason === 'network' ? {cause:'outage',audience:activity ? seatAudience(activity) : profileAudience(profile)} : undefined) : undefined,
        access:this.accessState,
        localSubscription:!!local,
        cohortSettings: !local && !isInstructor && profile &&
          (profile.activity_kind === 'classroom' || !!profile.lesson)
          ? { model: selection?.choices.length === 1, effort: effort?.allowed.length === 1 }
          : undefined,
        effort, effortNotice:this.effortNotice, effortResult:this.effortResult,
        reduceMotion: reduceMotionForced(vscode.workspace.getConfiguration("workbench").get("reduceMotion")),
        textSize: normalizeTextSize(this.context.globalState?.get(TEXT_SIZE_KEY)),
        lessonTips: this.lessonTips.on(this.context.globalState?.get(LESSON_TIPS_KEY)),
        voiceSounds: this.voiceSounds.on(this.context.globalState?.get(VOICE_SOUNDS_KEY)),
        // CGP-VOICE-R-019 — only when a microphone was chosen: the default config is unchanged.
        ...(micInput ? { micInput } : {}),
        // Read-aloud voice: present only once set, so the default config is unchanged.
        ...(readAloudVoice ? { readAloudVoice } : {}),
        ...(readAloudVoiceHintShown ? { readAloudVoiceHintShown: true as const } : {}),
        // CGP-VOICE-R-026 — only when push-to-talk was chosen: the default config is unchanged.
        ...(voiceConversationMode ? { voiceConversationMode } : {}),
        // CGP-KNOW-R-032 — present only on a seat that offers the nickname field.
        ...(nicknameSeat(profile, isInstructor) ? { learnerNickname: { value: this.storedLearnerNickname() } } : {}),
        // CGP-KNOW-D-022 — the memory state line, wherever this seat has the memory store (R-022's rule: no store, no line).
        ...(!isInstructor && this.memoryStateView ? { memoryState: this.memoryStateView } : {}),
        // CGP-KNOW-R-028 — the open task's two memory switches (absent: no store, a temporary task, an instructor).
        ...(!isInstructor && this.taskMemoryView?.() ? { taskMemory: this.taskMemoryView()! } : {}),
        coach: this.getCoach(),
        profile: profile ? { ...profile, model_selection: local?localModelSelection(local):selection } : null,
        // CGP-SHELL-R-003 — inside the cohort's freeze the banner is hidden unless the release is security-critical.
        update: local ? undefined : chatUpdateOffer(this.availableUpdate, profile, activity),
        ...(!local && updateFreeze(profile) ? { updateFreeze: updateFreeze(profile)! } : {}),
        // CGP-SHELL-R-027 — the deletion request row, only where the Service advertises it (default off).
        ...(!local && !isInstructor && dataDeletionOffered(profile) ? { dataDeletion: true as const } : {}),
        ...(this.sitePublisher().available() ? { sitePublish: true } : {}),
        // #4936 — the band comes from the seat decision: `isInstructor` is cleared before this config (C-5).
        ...(instructorSeat ? { instructorSeatLabel: SEAT_HEADER_INSTRUCTOR, instructorReturn: true as const } : {}),
        ...(learnerSeatLabel ? { learnerSeatLabel } : {}),
        accountSignedIn: openInstructorEntryVisible({ signedIn: this.accountSignedInSource?.() === true }),
      },
    });
    // CGP-ART-R-007 — a config for another activity or task resets the webview's state; queued page
    // text must stay visible for as long as it would be sent.
    if (this.pendingPageAttachment) void this.post({ type: "pageAttachment", attachment: this.pendingPageAttachment });
    // CGP-ART-R-001 — so does the annotation tray: re-post this task's annotation state (the tray and
    // its add buttons), and a changed task or activity clears the old task's numbered preview markers.
    this.postAnnotations();
    // CGP-CHAT-R-011 — a file from another work folder, or on a seat that lost the gate, is dropped; a pending one is re-shown.
    if (this.pendingFileAttachment) {
      if (this.pendingFileAttachment.root !== this.resolveCoachCwd() || !fileAttachAllowed(toolProfile, instructorSeat)) this.clearFileAttachment();
      else void this.post({ type: "fileAttachment", attachment: this.pendingFileAttachment.preview });
    }
    // #649 — when the webview remounts (panel hide → show, reload) the highlight
    // disappears. Announce the currently open world once more to restore the strip's
    // aria-pressed.
    if (this.lastPrebuiltWorld) {
      const w = profile?.worlds?.find((x) => x.id === this.lastPrebuiltWorld);
      void this.post({
        type: "worldOpened",
        id: this.lastPrebuiltWorld,
        guest: w?.guest ?? "",
        emoji: w?.emoji ?? "",
      });
    }
  }

  // ---- #72: auto-update banner state ---------------------------------------
  // The scheduler in updateChecker.ts pushes here whenever a check completes;
  // we relay through postConfig so the webview re-renders. Null clears.
  private availableUpdate: import("./protocol").UpdateOffer | null = null;

  /**
   * Test-only: post `webviewTestCrash` to the webview so the React tree
   * throws on next render and ChatErrorBoundary catches it. Called from
   * the env-gated `__test_crashWebview` command (REQ-C7).
   */
  postTestCrash(): void {
    void this.post({ type: "webviewTestCrash" });
  }

  setAvailableUpdate(info: import("./protocol").UpdateOffer | null): void {
    this.availableUpdate = info;
    // Best-effort push; if webview isn't ready yet, the next postConfig
    // (e.g., after panel reveal) picks it up.
    void this.postConfig();
    // REQ-STUDIO-START-UPDATE-NOTICE: the start page shows the same offer.
    for (const listener of this.updateListeners) { try { listener(); } catch { /* a surface must not break the banner */ } }
  }
  private readonly updateListeners = new Set<() => void>();
  /** Called after every change of the update offer (found, cleared, dismissed). Returns an unsubscribe. */
  onAvailableUpdateChanged(listener: () => void): () => void {
    this.updateListeners.add(listener);
    return () => { this.updateListeners.delete(listener); };
  }

  /** CGP-SHELL-R-001 — the active seat is a class, so no update installs now. */
  isClassUpdateHeld(): boolean {
    return classUpdateHold(this.cachedProfile, activityConnections(this.context)?.current);
  }

  /** CGP-SHELL-R-003 — the cohort's update freeze on the current seat, or null (personal seat, no or past range). */
  updateFreezeState(): { until: string } | null {
    return updateFreeze(this.cachedProfile);
  }
  /** CGP-SHELL-R-003 — the freeze holds this release (it is not security-critical). */
  isUpdateFrozen(info?: { securityCritical?: boolean } | null): boolean {
    return freezeHoldsUpdate(this.updateFreezeState(), info ?? this.availableUpdate);
  }

  getAvailableUpdate(): import("./protocol").UpdateOffer | null {
    return this.availableUpdate;
  }

  /**
   * CGP-CHAT-R-005 — answer bubble id (the turn's base id; later segments are `<id>#n`) → the turn's
   * id (streamId), for the answers of this window's session, stored on the verdict event. A reopened
   * task has no entry; its verdict event then carries the message and prompt ids only.
   */
  private answerTurns?: Map<string, string>;
  private rememberAnswerTurn(messageId: string, streamId: string): void {
    // Created on first use, like turnRequests: tests build the provider without running field initialisers.
    this.answerTurns ??= new Map();
    this.answerTurns.set(messageId, streamId);
    while (this.answerTurns.size > 256) this.answerTurns.delete(this.answerTurns.keys().next().value!);
  }

  private async postVerdicts(): Promise<void> {
    const store = this.currentTaskStore?.();
    const taskId = store?.getView().activeTaskId;
    if (!store || !taskId || store.getView().error) return;
    await this.post({ type: "answerVerdicts", taskId, verdicts: store.getVerdicts(taskId) });
  }

  /**
   * CGP-CHAT-R-005 (REQ-STUDIO-ANSWER-VERDICT, DEC-09) — the learner's verdict on a finished answer.
   * Personal task chat only (never a lesson, a classroom seat or instructor mode), and only for an
   * answer the verdict rules offer one on. DEC-09: the event is stored ONLY in the task's local verdict
   * file. It is deliberately NOT written to the session spool, because the spool is uploaded and
   * collected for class records. It never reaches the model: it is not a chat message and is not in
   * the history.
   */
  private async handleAnswerVerdict(msg: unknown): Promise<void> {
    const store = this.currentTaskStore?.();
    const taskId = store?.getView().activeTaskId;
    const activityId = activityConnections(this.context)?.scope;
    const request = parseVerdictRequest(msg);
    if (!store || !taskId || !request || this._instructorMode.isInstructor || this.cachedProfile?.lesson) { await this.postVerdicts(); return; }
    // The saved conversation holds finished turns only (a turn is saved when it ends), so a running
    // turn is not in it and an earlier answer stays judgeable while the next one streams.
    const history = store.getHistory(taskId);
    if (!verdictTargets(history, false).has(request.messageId)) {
      await this.post({ type: "answerVerdicts", activityId, taskId, requestId: request.requestId, messageId: request.messageId, verdicts: store.getVerdicts(taskId) });
      return;
    }
    const promptId = promptIdFor(history, request.messageId);
    const turnId = this.answerTurns?.get(request.messageId.split("#")[0]);
    const event: VerdictEvent = {
      messageId: request.messageId,
      ...(promptId ? { promptId } : {}),
      ...(turnId ? { turnId } : {}),
      verdict: request.verdict,
      ...(request.reason ? { reason: request.reason } : {}),
      ...(request.note ? { note: request.note } : {}),
      at: Date.now(),
    };
    try {
      const verdicts = await store.recordVerdict(taskId, event);
      if (this.currentTaskStore?.() !== store || activityConnections(this.context)?.scope !== activityId) return;
      await this.post({ type: "answerVerdicts", activityId, taskId, requestId: request.requestId, messageId: request.messageId, verdicts });
    } catch (error) {
      // A delayed failure belongs to the originating workspace, not the task now on screen.
      if (this.currentTaskStore?.() !== store || activityConnections(this.context)?.scope !== activityId) return;
      await this.post({ type: "answerVerdicts", activityId, taskId, requestId: request.requestId, messageId: request.messageId, verdicts: store.getVerdicts(taskId) });
      await this.post({ activityId, taskId, type: 'taskWorkspaceError', verdictRequestId: request.requestId, verdictMessageId: request.messageId, error: error instanceof Error ? error.message : '답변에 남긴 선택을 저장하지 못했습니다.' });
    }
  }

  /** AE-02 (#555) — material ids per user message id, beside the transcript like the step marks (the task file keeps its shape). */
  private materialMarks() { try { return acceptMaterialMarks(this.context.workspaceState.get(MATERIAL_MARKS_KEY)); } catch { return acceptMaterialMarks(null); } }
  private async rememberMaterialMark(messageId: string, ids: string[]): Promise<void> {
    try { await this.context.workspaceState.update(MATERIAL_MARKS_KEY, rememberMaterialMark(this.materialMarks(), messageId, ids)); } catch { /* the mark only narrows a later exclusion */ }
  }
  /** CGP-CHAT-R-023 — the step marks of the transcript on screen (beside it, never inside the task file). */
  private stepMarks() { try { return acceptStepMarks(this.context.workspaceState.get(STEP_MARKS_KEY)); } catch { return acceptStepMarks(null); } }
  private async rememberStepMark(messageId: string, mark: LessonStepMark): Promise<void> {
    try { await this.context.workspaceState.update(STEP_MARKS_KEY, rememberStepMark(this.stepMarks(), messageId, mark)); }
    catch { /* display-only: a mark that could not be kept leaves this turn without a divider after reload */ }
  }
  private async forgetStepMark(messageId: string): Promise<void> {
    try { await this.context.workspaceState.update(STEP_MARKS_KEY, forgetStepMarks(this.stepMarks(), [messageId])); }
    catch { /* display-only: the next stamp or history post replaces it */ }
    await this.post({ type: "lessonStepMarks", marks: {}, forget: [messageId] });
  }
  private async postStepMarks(messages: ChatMessage[]): Promise<void> {
    await this.post({ type: "lessonStepMarks", marks: marksFor(this.stepMarks(), messages.filter(m => m.role === "user").map(m => m.id)) });
  }

  private async postHistory(): Promise<void> {
    await this.denialWrites;
    const error = this.currentTaskStore?.()?.getView().error;
    if (error) { await this.post({ type: 'taskWorkspaceError', error: error.message }); return; }
    const saved = this.getHistory();
    const pending = this.interruptedHistory && this.interruptedHistory.scope === this.turnRequestScope() ? this.interruptedHistory : undefined;
    const ids = new Set(saved.map(message => message.id));
    const messages = pending ? [...saved, ...pending.messages.filter(message => !ids.has(message.id))] : saved;
    await this.post({ type: "history", messages });
    await this.postStoppedMessages?.();
    await this.postStepMarks(messages);
    await this.postContextTrim();
    await this.postVerdicts();
    await this.postMemoryUseMarks();
    if (pending) await this.post({ type: 'taskWorkspaceError', error: this.interruptedHistoryError(), historySaveFailed: true });
  }

  /**
   * REQ-STUDIO-CONTEXT-TRIM-MARKER — the clamp boundary from the SAVED history, the list the next
   * model call clamps (`conversation` in the turn). The webview's list also holds failed prompts
   * that were never saved, so only the host can say where the boundary is.
   */
  private async postContextTrim(): Promise<void> {
    await this.post({ type: "contextTrim", boundaryId: trimBoundaryId(this.getHistory()) });
  }

  private async forgetStoppedTry(sentIn: { store?: TaskWorkspaceStore; taskId?: string; key: string }, id: string, shownAttemptId?: string): Promise<void> {
    const change = (messages: ChatMessage[]) => withoutStoppedTry(messages, id, shownAttemptId);
    const { store, taskId, key } = sentIn;
    if (store && taskId) {
      await store.rewriteConversation(taskId, change);
      if (store === this.currentTaskStore?.()) await this.post({ type: 'taskWorkspaceState', view: store.getView() });
    } else await this.context.workspaceState.update(key, change(this.context.workspaceState.get<ChatMessage[]>(key) ?? []));
  }

  private async appendHistory(msgs: ChatMessage[]): Promise<void> {
    const taskStore = this.currentTaskStore?.();
    if (taskStore) {
      const taskId = taskStore.getView().activeTaskId;
      if (!taskId) throw new Error('작업 기록을 열지 못했습니다. 저장소 오류를 확인해 주세요.');
      await taskStore.append(taskId, msgs);
      await this.post({ type: 'taskWorkspaceState', view: taskStore.getView() });
      await this.postContextTrim();
      return;
    }
    const current = this.getHistory();
    // #503 — the cap is counted on 'what was said'. Counting tool lines inside the
    // same 200 lets a single SDK turn (dozens of lines) push the entire conversation
    // history out.
    // A retry reuses its user-message id. Preserve the original position rather
    // than appending the same question again after a failed partial response.
    const merged = new Map(current.map(message => [message.id, message]));
    for (const message of msgs) merged.set(message.id, message);
    const next = clampTimeline([...merged.values()], HISTORY_MAX);
    await this.context.workspaceState.update(this.historyKey(), next);
    await this.postContextTrim();
  }

  /**
   * REQ-L12 ⑫ exception (ot-conversation-carryover) — the stores behind the trial carry-over offer.
   * The trial transcript is read from the trial's own task store and never written into the pass
   * history; only the visible summary message is (trialCarryoverHelpers.ts, trialCarryoverSource.ts).
   */
  private carryoverStores(): CarryoverStores {
    // A trial keeps its conversation in its own TaskWorkspaceStore (prepareTaskWorkspace); the
    // workspaceState key holds only pre-migration history, read when no store file exists yet.
    return carryoverStoresFor({
      globalStoragePath: this.context.globalStorageUri.fsPath,
      offers: this.context.globalState,
      legacyHistory: (trialId) => this.context.workspaceState.get<ChatMessage[]>(historyKeyForCohort(trialId), []),
      passHistory: () => this.getHistory(),
    });
  }

  /**
   * The learner's explicit answer. Confirm posts the summary as a visible app message in the pass
   * conversation (the coach reads it from the next turn's history). No SDK session, credential or
   * runtime state from the trial seat is reused: the pass runs on its own grant from a fresh start.
   */
  private async decideCarryover(decision: 'confirm' | 'decline'): Promise<void> {
    const activity = activityConnections(this.context)?.current;
    if (activity && !this.hasActiveStream()) {
      const profile = await this.ensureProfile();
      if (activityConnections(this.context)?.current?.id === activity.id) {
        await applyCarryoverDecision({ passId: activity.id, advertised: carryoverAdvertised(profile), decision, stores: this.carryoverStores(),
          appendSeed: (text) => this.postAppReply(text), now: Date.now() });
      }
    }
    await this.postConfig();
  }

  private historyKey(): string {
    return historyKeyForCohort(activityConnections(this.context)?.scope ?? this.nativeHistoryScope??this.activeCohortId);
  }

  private coachKey(): string {
    return coachKeyForCohort(activityConnections(this.context)?.scope ?? this.activeCohortId);
  }

  /** CGP-KNOW-R-032 — per activity, like the coach name. */
  private learnerNicknameKey(): string {
    return nicknameKeyForScope(stateBucketId(activityConnections(this.context)?.scope ?? this.activeCohortId));
  }

  private coachRitualDoneKey(): string {
    return coachRitualDoneKeyForCohort(activityConnections(this.context)?.scope ?? this.activeCohortId);
  }

  private storedLearnerNickname(): string {
    const stored = this.context.globalState?.get<unknown>(this.learnerNicknameKey());
    const screened = typeof stored === "string" ? screenNickname(stored) : null;
    return screened?.ok ? screened.value : "";
  }

  /**
   * REQ-STUDIO-SHOW-WHAT-I-MADE (#3794 slice 1) — "내가 만든 것 보여주기", on by default (Jay, 2026-11-12)
   * and switchable off with `showWhatIMadeEnabled`. Local only: no Service call, no model call, nothing published.
   */
  async showWhatIMade(): Promise<void> {
    const enabled = () => vscode.workspace.getConfiguration('hypeproofChat').get<boolean>('showWhatIMadeEnabled', true);
    await runShowWhatIMade(this.context.extensionUri, {
      enabled,
      root: () => this.resolveCoachCwd() ?? vscode.workspace.workspaceFolders?.[0]?.uri.fsPath,
      refusal: (target) => this.folderWriteRefusalFor(target),
      capturePage: (root, abs) => this.captureShowPageImage(root, abs),
      noteWrite: (absPath, data) => noteHostWrite([{ absPath, data }], "studio"),
      // REQ-STUDIO-SHOW-LINK (#3794 slice 2): 링크로 보여주기, off by default until the Service ships it.
      share: {
        enabled: () => vscode.workspace.getConfiguration('hypeproofChat').get<boolean>('showLinkEnabled', false),
        request: () => { const a = this.reflectionAccounts; return a ? (p: string, b?: unknown) => a.showLinkRequest(p, b) : undefined; },
        production: vscode.workspace.getConfiguration('hypeproofChat').get<string>('proxyUrl', 'https://api.hypeproof-ai.xyz/v1') === 'https://api.hypeproof-ai.xyz/v1',
        copy: async (text) => { await vscode.env.clipboard.writeText(text); },
      },
    });
  }

  /** The person's HTML page as a 1920x1080 picture, served and shot by Studio's own browser like savePagePdf. */
  private async captureShowPageImage(workRoot: string, file: string): Promise<Uint8Array | null> {
    if (this.pagePdfBusy || this.deckPdfBusy) return null;
    const active = this.liveServer.currentRoot();
    let root: string;
    try {
      const real = canonicalFolder(file);
      root = active && isInsideFolder(real, canonicalFolder(active)) ? active : workRoot;
      if (active && root !== active) return null;
    } catch { return null; }
    const rel = path.relative(canonicalFolder(root), canonicalFolder(file)).split(path.sep).join("/");
    const page = resolvePageInFolder(root, rel);
    if (!page.ok) return null;
    let tab: vscode.BrowserTab | undefined;
    let channel: { send: CdpSend; close(): Promise<void> } | undefined;
    try {
      const base = await this.liveServer.ensure(root);
      const url = new URL(rel.split("/").map(encodeURIComponent).join("/"), base).href;
      tab = await openStudioTab(url, { viewColumn: vscode.ViewColumn.Beside, preserveFocus: true, background: true });
      channel = await this.deckPdfAttach(tab);
      return await captureShowPage(channel.send, { expectedUrl: url });
    } catch {
      return null;
    } finally {
      try { await channel?.close(); } catch { /* the tab may be gone already */ }
      try { await tab?.close(); } catch { /* as above */ }
    }
  }

  private takeawayBusy = false;
  /** Explicit local copy remains available when AI has ended; no model/Service call. */
  async takeMyWork(): Promise<boolean> {
    const activity = activityConnections(this.context)?.current;
    const enabled = () => vscode.workspace.getConfiguration('hypeproofChat').get<boolean>('workTakeawayEnabled', false);
    if (this.takeawayBusy || !activity || !['trial', 'personal', 'classroom'].includes(activity.kind ?? '')) return false;
    const root = this.resolveCoachCwd();
    if (!root || root !== activity.workspace) return false;
    const generation = this.profileGeneration;
    const scope = this.turnRequestScope();
    const current = () => enabled() && this.isInstructor === false && !this.hasActiveStream() && !this.taskChanging && !this.connectionChanging
      && this.profileGeneration === generation && this.turnRequestScope() === scope && activityConnections(this.context)?.current?.id === activity.id
      && this.resolveCoachCwd() === root;
    if (!current()) return false;
    this.takeawayBusy = true;
    try {
      const store = this.currentTaskStore();
      if (store?.getView().error) throw new Error('task_read_failed');
      const secrets = [activity.token].filter((value): value is string => typeof value === 'string' && !!value);
      // CGP-CHAT-R-025 — archived tasks are still the learner's work.
      const tasks = store ? [...store.getView().tasks, ...store.getView().archived ?? []].map(task => takeawayTask(task.title, store.getHistory(task.id), secrets))
        : [takeawayTask('이 활동의 대화', this.getHistory(), secrets)];
      const owned = takeawayOwnedFiles(await loadLedger(provenanceLedgerFile(this.context.globalStorageUri.fsPath, root)));
      if (!current()) return false;
      return await runWorkTakeaway({ root, secrets, tasks, owned, wikiDirectory: path.basename(wikiDir(root, this.cachedProfile?.learning_wiki?.plan)), current });
    } catch { await vscode.window.showWarningMessage('내 작업 가져가기를 완료하지 못했어요. 원본은 그대로 있어요. 위치와 권한을 확인해 주세요.'); return false; }
    finally { this.takeawayBusy = false; }
  }

  /**
   * Every credential the extension holds: the current and every saved activity's token, the personal account session,
   * classroom-ops credentials, pending orders and any other SecretStorage value. No file the learner takes along may carry one.
   */
  private async heldCredentials(): Promise<string[]> {
    const connections = activityConnections(this.context), activity = connections?.current;
    const held = await heldSecretValues([this.context.secrets, ...(connections ? [connections.heldSecrets()] : [])],
      [TOKEN_KEY, ISSUER_TOKEN_KEY, REHEARSAL_RETURN_KEY, REHEARSAL_SEAT_KEY, REHEARSAL_REPORT_SENT_KEY, ACCOUNT_SECRET_KEY, CLASSROOM_OPS_CREDENTIAL_KEY, PENDING_PURCHASE_KEY]);
    return [activity?.token, ...held, await resolveInstructorTokenFromSecrets(this.context.secrets)]
      .filter((value): value is string => typeof value === 'string' && !!value);
  }

  private exportBusy = false;
  /**
   * CGP-SHELL-R-028 — "내 작업 내보내기": a zip of the work folder and the local transcript.
   * Every seat with a work folder; no Service or token check, so it works offline and after a pass ends.
   * Refused while a turn runs; the turn scope and folder are bound before the picker opens.
   */
  async exportMyWork(written?: (leftOut: LeftOutFile[]) => void): Promise<string | undefined> {
    if (this.exportBusy) return undefined;
    const root = this.resolveCoachCwd();
    if (!root) { void vscode.window.showInformationMessage('내보낼 작업 폴더가 아직 없어요. 작업 폴더를 연 뒤 다시 눌러 주세요.'); return undefined; }
    if (this.hasActiveStream()) { void vscode.window.showInformationMessage('AI가 작업하는 중이에요. 답변이 끝난 뒤 다시 눌러 주세요.'); return undefined; }
    const scope = this.turnRequestScope();
    const current = () => !this.hasActiveStream() && this.turnRequestScope() === scope && this.resolveCoachCwd() === root;
    this.exportBusy = true;
    try {
      const secrets = await this.heldCredentials();
      const store = this.currentTaskStore();
      const view = store?.getView();
      const tasks = store && view && !view.error ? [...view.tasks, ...view.archived ?? []].map(task => ({ title: task.title, messages: store.getHistory(task.id) }))
        : [{ title: '이 활동의 대화', messages: this.getHistory() }];
      if (!current()) return undefined;
      return await runWorkExport({ root, secrets, tasks, current, written });
    } catch { void vscode.window.showWarningMessage('내 작업을 내보내지 못했어요. 원본은 그대로 있어요. 저장할 폴더와 권한을 확인해 주세요.'); return undefined; }
    finally { this.exportBusy = false; }
  }

  /**
   * REQ-STUDIO-CLEAR-CLASS-COMPUTER: 파일로 저장하기 for a class folder of this computer. The open folder takes the whole
   * export with its conversation; the conversations of the others live in stores that only their own window opens.
   * Says what the zip holds, because the originals are deleted next; undefined when no zip was written.
   */
  async exportClassFolder(folder: string): Promise<{ leftOut: LeftOutFile[]; chat: boolean } | undefined> {
    let saved: { leftOut: LeftOutFile[]; chat: boolean } | undefined;
    if (this.resolveCoachCwd() === folder) { await this.exportMyWork(leftOut => { saved = { leftOut, chat: true }; }); return saved; }
    if (this.exportBusy) return undefined;
    this.exportBusy = true;
    try { await runWorkExport({ root: folder, secrets: await this.heldCredentials(), tasks: [], current: () => true, written: leftOut => { saved = { leftOut, chat: false }; } }); }
    catch { void vscode.window.showWarningMessage('작업 폴더를 저장하지 못했어요. 원본은 그대로 있어요. 저장할 폴더와 권한을 확인해 주세요.'); }
    finally { this.exportBusy = false; }
    return saved;
  }

  private getHistory(): ChatMessage[] {
    const taskStore = this.currentTaskStore?.();
    if (taskStore) return taskStore.getHistory();
    return this.context.workspaceState.get<ChatMessage[]>(this.historyKey(), []);
  }

  private async migrateLegacyStateForActiveCohort(): Promise<void> {
    if(activityConnections(this.context) || this.nativeHistoryScope)return; // Legacy cohort-wide history has no participant provenance.
    const bucket = stateBucketId(this.activeCohortId);
    if (!bucket) return;

    const historyDone = this.context.globalState.get<boolean>(HISTORY_MIGRATION_DONE_KEY, false);
    if (!historyDone) {
      const targetKey = this.historyKey();
      const target = this.context.workspaceState.get<ChatMessage[]>(targetKey, []);
      const legacy = this.context.workspaceState.get<ChatMessage[]>(LEGACY_HISTORY_KEY, []);
      if (target.length === 0 && legacy.length > 0) {
        await this.context.workspaceState.update(targetKey, legacy);
      }
      await this.context.globalState.update(HISTORY_MIGRATION_DONE_KEY, true);
    }

    const coachDone = this.context.globalState.get<boolean>(COACH_MIGRATION_DONE_KEY, false);
    if (!coachDone) {
      const targetKey = this.coachKey();
      const target = this.context.globalState.get<CoachInfo | undefined>(targetKey, undefined);
      const legacy = this.context.globalState.get<CoachInfo | undefined>(LEGACY_COACH_KEY, undefined);
      if (!target && legacy) {
        await this.context.globalState.update(targetKey, legacy);
      }

      const targetDoneKey = this.coachRitualDoneKey();
      const targetDone = this.context.globalState.get<boolean | undefined>(targetDoneKey, undefined);
      const legacyDone = this.context.globalState.get<boolean>(LEGACY_COACH_RITUAL_DONE_KEY, false);
      if (targetDone === undefined && legacyDone) {
        await this.context.globalState.update(targetDoneKey, true);
      }
      await this.context.globalState.update(COACH_MIGRATION_DONE_KEY, true);
    }
  }

  /** CGP-ART-R-020 — one tool event of a turn; a successful result is shown at once (taskActivityHost.ts). */
  private noteTaskActivity(streamId: string, event: TaskActivityEvent): void {
    // CGP-SHELL-R-019 — the same tool events, both runtimes: which runs of this learner turn failed.
    this.runFailures.note(streamId, event);
    const msg = this.taskActivity.note(streamId, event);
    if (msg) void this.post(msg);
  }

  /**
   * #503 — sends one tool line to the webview and leaves **the same line in this
   * turn's timeline** as well. A toolLog that does not pass through this single point
   * becomes a line that shows on screen but is not in the history, and disappears when
   * the window is reopened — the very symptom this issue is meant to catch.
   */
  private postToolLog(streamId: string, entry: ToolEntry): void {
    // The denial line keeps the call's `kind` marker: a refused or failed call still ends its running line.
    if (entry.denial) entry = denialToolLine(entry);
    const t = this.turnTimelines.get(streamId);
    // `kind` is a live-channel marker only; the persisted line keeps its old shape.
    const { kind: _kind, ...persisted } = entry;
    if (t) this.turnTimelines.set(streamId, timelineTool(t, persisted, Date.now()));
    void this.post({ type: "toolLog", streamId, ...entry });
  }

  private async post(msg: HostMessage): Promise<boolean | void> {
    // Resets are account-wide, even if another panel shows a different activity or task.
    // Account memory content must not enter traces, prompt invalidation or local task stores.
    if (msg.type === 'memoryRecallState' || msg.type === 'memoryRecallReset') {
      const targets = [this.editorChat?.webview, this.view?.webview].filter((view): view is vscode.Webview => !!view);
      const results = await Promise.all(targets.map(view => view.postMessage(msg)));
      return results.some(Boolean);
    }
    if (msg.type === 'config') {
      const binding = this.reflectionBinding();
      const view = msg.config.taskWorkspace;
      const here = !!binding && !!view && binding.workspace === view.scope && binding.task === view.activeTaskId;
      msg = { ...msg, config: { ...msg.config, personalMaking: binding && this.reflectionAccounts
        && view && binding.workspace === view.scope && binding.task === view.activeTaskId
        ? { scope: binding.workspace, taskId: binding.task } : undefined,
        // The host's own verdict, independent of the account: the view hides edit and attach whenever the host would refuse them.
        questionConversation: here } };
    }
    if(this.mobileTurn && (['inputRejected','streamError','streamStopped'].includes(msg.type)||(msg.type==='streamEnd'&&msg.failed)))this.mobileTurn.failed=true;
    try { this.perfTraceObserver?.(msg); } catch { /* a trace never blocks the chat */ }
    if(msg.type!=='folderConsentPrompt')this.folderConsentRequest?.invalidateIfScopeChanged();
    if(msg.type!=='browserApprovalPrompt')this.browserApprovalRequest?.invalidate();
    if(msg.type!=='commandApprovalPrompt')this.commandApprovalRequest?.invalidate();
    if(msg.type!=='outboundPrompt')this.outboundApproval?.invalidateIfScopeChanged();
    if(msg.type!=='writeApprovalPrompt') {
      if(['streamStart','inputRejected','streamEnd','streamStopped','streamError'].includes(msg.type)){this.writeApprovalRequest?.cancel(); this.browserApprovalRequest?.cancel(); this.commandApprovalRequest?.cancel(); this.declinedApprovals?.clear(); this.timedOutApprovals?.clear();}
      else this.writeApprovalRequest?.invalidate();
    }
    if (msg.type === 'streamStart') this.lastActivityStatus = undefined;
    if (msg.type === 'streamError' && msg.activityUnavailable) this.lastActivityStatus = {scope:this.turnRequestScope(),message:msg};
    msg={...msg,activityId:msg.activityId ?? activityConnections(this.context)?.scope, taskId: msg.taskId ?? this.currentTaskStore?.()?.getView().activeTaskId ?? undefined} as HostMessage;
    const targets = [this.editorChat?.webview, this.view?.webview].filter((view): view is vscode.Webview => !!view);
    if (!targets.length) return;
    const results = await Promise.all(targets.map(view => view.postMessage(msg)));
    if (msg.type === 'config') await this.post({ type: 'runningProcesses', entries: this.runningProcesses.list() });
    return results.some(Boolean);
  }

  renderHtml(webview: vscode.Webview, distDir: vscode.Uri): string {
    const indexPath = path.join(distDir.fsPath, "index.html");
    if (!fs.existsSync(indexPath)) {
      return /* html */ `<!doctype html><html><body style="font-family:sans-serif;padding:20px">
        <h3>HypeProof Chat — webview not built</h3>
        <p>Run <code>npm run build:webview</code> in <code>extensions/hypeproof-chat/</code>.</p>
      </body></html>`;
    }
    let html = fs.readFileSync(indexPath, "utf8");
    // Rewrite asset URIs (`./assets/x`, `/assets/x`, `assets/x`) to
    // vscode-resource scheme so the sandboxed iframe can fetch them.
    html = html.replace(
      /(src|href)="(?!https?:|data:|vscode-|#)([^"]+)"/g,
      (_m, attr: string, raw: string) => {
        const cleaned = raw.replace(/^\.?\//, "");
        const onDisk = vscode.Uri.joinPath(distDir, cleaned);
        return `${attr}="${webview.asWebviewUri(onDisk)}"`;
      },
    );
    const nonce = randomId();
    const csp = buildChatPanelCsp({ cspSource: webview.cspSource, nonce });
    html = html.replace("<head>", `<head><meta http-equiv="Content-Security-Policy" content="${csp}">`);
    html = html.replace(/<script /g, `<script nonce="${nonce}" `);
    return withReducedMotionAttr(html, reduceMotionForced(vscode.workspace.getConfiguration("workbench").get("reduceMotion")));
  }
}

function randomId(): string {
  return Math.random().toString(36).slice(2) + Date.now().toString(36);
}

/**
 * Is `targetPath` inside any of the currently-open workspace folders? Used by
 * the writeFile path-scope check (#115). Resolves both sides to absolute paths
 * before comparison so `..` traversal can't sneak past.
 *
 * Returns true when no workspace is open — we don't want to block writes in
 * dev/test scenarios that haven't opened a folder yet. The production path
 * always has a workspace via ensureWorkspace().
 */
/**
 * Canonicalize a path for containment comparison. realpath the nearest
 * EXISTING ancestor (the target itself may not exist yet — new-file writes),
 * then re-append the non-existing tail. Resolves macOS /var → /private/var
 * style symlinks so a canonicalized SDK path still matches the workspace root
 * (#384: without this every coach Write in a symlinked workspace auto-denied).
 */
const canonicalizeForCompare = canonicalizeExistingPath;

function isInsideWorkspace(targetPath: string): boolean {
  const folders = vscode.workspace.workspaceFolders;
  if (!folders || folders.length === 0) return true;
  const resolved = canonicalizeForCompare(targetPath);
  for (const f of folders) {
    const root = canonicalizeForCompare(f.uri.fsPath);
    const rel = path.relative(root, resolved);
    if (rel === "" || !relativeEscapes(rel)) {
      return true;
    }
  }
  return false;
}

function stripMd(s: string): string {
  return s
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/\*([^*]+)\*/g, "$1")
    .replace(/`([^`]+)`/g, "$1");
}

export { extractRenderableHtml };

/** The folder's page: index.html as text, or else whether another page lies beside it or one folder below. */
function pagesInFolder(root: string): { index: string | null; other: boolean } | "unknown" {
  const isPage = (e: fs.Dirent) => e.isFile() && /\.html?$/i.test(e.name);
  try {
    let index: string | null = null;
    // Only "it is not there" means there is no page. A page that cannot be read is still the learner's page.
    try { index = fs.readFileSync(path.join(root, "index.html"), "utf8"); } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
    if (index?.trim()) return { index, other: false };
    const top = fs.readdirSync(root, { withFileTypes: true });
    const other = top.some(e => isPage(e) && e.name !== "index.html")
      || top.some(e => e.isDirectory() && !e.name.startsWith(".") && e.name !== "node_modules" && fs.readdirSync(path.join(root, e.name), { withFileTypes: true }).some(isPage));
    return { index: null, other };
  } catch { return "unknown"; }
}

/**
 * REQ-STUDIO-PIECE-KEEPS-PAGE: this is only a piece of a page, and the work folder has a page already (or it cannot be
 * told). A coach often answers "add a sound" with a piece; shown or saved, it would take the finished page's place.
 */
function pieceOverPage(html: string): boolean {
  const root = vscode.workspace?.workspaceFolders?.[0]?.uri.fsPath;
  if (!root || !isPagePiece(html)) return false;
  const pages = pagesInFolder(root);
  if (pages === "unknown") return true;
  return pages.index !== null ? pages.index !== html : pages.other;
}

/** #3426 — the active editor tab as a kind for a problem report: a file by its extension only, a webview by its view type. */
function activeTabKind(): { kind: "text"; fileName: string } | { kind: "webview"; viewType: string } | { kind: "other" } | undefined {
  try {
    const input = vscode.window.tabGroups?.activeTabGroup?.activeTab?.input;
    if (!input) return undefined;
    if (input instanceof vscode.TabInputText) return { kind: "text", fileName: input.uri.path };
    if (input instanceof vscode.TabInputWebview) return { kind: "webview", viewType: input.viewType };
    if (input instanceof vscode.TabInputCustom) return { kind: "webview", viewType: input.viewType };
    return { kind: "other" };
  } catch {
    return undefined;
  }
}
