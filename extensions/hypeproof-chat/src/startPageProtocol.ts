/** Start-page messages contain presentation state, never saved credentials. */
export interface ActivitySummary {
  ref: string;
  id: string;
  name: string;
  kind?: 'trial' | 'personal' | 'classroom';
  /** REQ-L12 — the activity was entered with a bought pass. */
  pass?: boolean;
  /** Free start (SPEC iteration 4 §2.4) — the free allowance; labelled 무료 사용, never 체험. */
  free?: boolean;
  /** CGP-KNOW-R-009 — entered with a served lesson (a class activity). Absent on records saved before. */
  lesson?: boolean;
  workspace: string;
}
export interface StartState {
  questionCard?: import('./accountCards').QuestionView;
  teamProduct?: import('./teamProductLoop').TeamProductView;
  memberApprovals?: import('./memberApproval').ApprovalView;
  automationsEnabled?: boolean;
  account?: import("./accountSession").AccountView;
  personalReflectionPending?: boolean;
  /** Epic #3418 — the Service answers the public store list; absent means no store entry. */
  skillStore?: boolean;
  /** REQ-STUDIO-MAS-DISTRIBUTION — `false` in a Mac App Store build: no code field, sign-in only. Absent: today's page. */
  codeEntry?: false;
  /** MAS v1 does not offer activation of externally obtained passes. */
  accountActivation?: false;
  /** REQ-STUDIO-MAS-AI-CONSENT, REQ-STUDIO-MAS-ACCOUNT-DELETION: present only in a Mac App Store build. */
  aiConsent?: "agreed" | "needed";
  activities?: ActivitySummary[];
  /** REQ-STUDIO-CLASS-SHARED-COMPUTER — a class seat was left and its folder is still open: nobody else starts before it is closed. */
  leaving?: true;
  legacyConnection?: boolean;
  legacyHistory?: boolean;
  checking: boolean;
  started?: boolean;
  candidate?: boolean;
  previousConnected?: boolean;
  error?: string;
  /**
   * DES-SHELL-04 — `error` is the refusal of the code the learner just submitted, so the start page
   * draws it under the code field. Absent: any other error, drawn in the card's error area.
   */
  errorAt?: "code";
  profile?: { kind?: "trial" | "personal" | "classroom"; pass?: import("./protocol").PassStatus; trial?: import("./protocol").TrialStatus; id: string; name: string; coach: string; series: string; workspace: string;
    /** Free start (SPEC iteration 4 §2.4) — the free allowance seat: labels say 무료 사용, never 체험. */
    free?: boolean };
  /** #747 — resolved AI display name for the connected seat; absent → "코치". */
  coachName?: string;
  workspace?: string;
  version: string;
  /** #751 U2 — instructor notices/materials of the connected class, read from disk by the host. */
  inbox?: import("./classroomInbox").InboxView;
  /** REQ-L12 — buying a pass. Presentation only: the order secret and the issued code never leave the host. */
  purchase?: import("./passPurchase").PurchaseView;
  /** TUX-SP-12 — the trial entry mode and allowance the Service advertises. Absent: not advertised. */
  trialOffer?: import("./trialOffer").TrialOffer;
  /** #4287 — the offer could not be read (no internet, Service down): the page shows the code field and says so. */
  offerUnreadable?: true;
  /** #4287 — no answer yet (slow network): the code field without that sentence, and no trial choice. */
  offerPending?: true;
  /** TUX-SP-15 — "under 14" was answered here and the offer has no answer (yet): still nothing leads to Google. */
  under14?: true;
  /**
   * TUX-SP-14/15/16 — free start, present only while the Service advertises it (and the local
   * setting is not "off"). Presentation only: the install id and the issued token stay in the host.
   */
  freeStart?: FreeStartView;
  /**
   * REQ-STUDIO-JOIN-LINK — a class join link brought the join form forward for this class.
   * Only the class id: a link never carries a code. `seq` changes on every link press so the
   * webview reopens and refocuses the empty code field.
   */
  joinLink?: { classId: string; seq: number };
  /**
   * REQ-STUDIO-START-UPDATE-NOTICE — the update offer the chat banner shows, on the start page too.
   * Absent: no newer version, or this version was dismissed (same 7-day rule as the banner).
   * `heldForClass`: a class seat is active, so nothing can be pressed (CGP-SHELL-R-001).
   */
  update?: { version: string; heldForClass?: boolean };
  /** CGP-SHELL-R-014 — the learner settings sheet behind the start page "설정". */
  settings?: import("./startSettings").StartSettingsView;
  /** REQ-H17 — a child's seat: this sentence stands where 의견·문제 보내기 would. */
  reportInstead?: string;
  /**
   * "GitHub에서 이어하기" while a code is being confirmed (candidate): what this seat's GitHub
   * holds. Absent when the cohort does not publish to GitHub.
   *   checking — looking; found — sites to continue (most recent first); none — nothing yet;
   *   signin — gh is not signed in, so it could not look; unavailable — the look failed.
   */
  github?: {
    status: "checking" | "found" | "none" | "signin" | "unavailable";
    repos?: Array<{ name: string; pushedAt: string }>;
    /** Basename of the folder "새로 하기" would create. */
    newFolder?: string;
    /** A sign-in or a download is running. */
    working?: "signin" | "download";
  };
}
export interface FreeStartView {
  /** The saved age answer; absent → ask the one question. */
  age?: "14+" | "under14";
  /** A claim is running. */
  claiming?: boolean;
  /** REQ-STUDIO-MAS-FREE-START — Mac App Store build: starting opens the folder panel first. */
  pickFolder?: true;
  /** The last claim's refusal (the Service's sentence, shown as given; `code` steers layout only). */
  refusal?: { code: string; message: string; resumesAt?: string };
  /** The Service said today's free start is not available (offer `available:false`). */
  unavailable?: "daily_cap" | "paused";
  /** "무료 AI 요청 30번 · 오늘 밤 12시까지", only from numbers the Service advertised. */
  allowance?: string;
  /** This build is below the Service's floor; the update button is drawn. */
  tooOld?: boolean;
  /**
   * The saved free seat's window is over and the Service refused its profile (403 `trial_expired`
   * with the free sentence). The card says so instead of offering a fresh start the Service would
   * not give (a reclaim answers `reused` and the seat stays expired; e2e D2).
   */
  ended?: "expired";
  /**
   * REQ-STUDIO-FREE-DAILY-REFILL — with `ended`: the install's next daily allowance (epoch ms), from
   * the Service's refusal. While it is ahead the card says it refills at midnight (KST).
   */
  refillsAt?: number;
}
export type StartRequest =
  | { type: 'teamProductConsent'; binding: string; granted: boolean }
  | { type: 'teamQuestionFocus'; binding: string; choice: import('./teamProductLoop').QuestionFocus }
  | { type: 'questionCardRefresh' }
  | { type: 'questionCardAct'; binding: string; key: string; action: import('./accountCards').CardAction; answer?: import('./accountCards').CardAnswer }
  | { type: 'memberApprovalRefresh' }
  | { type: 'memberApprovalDecision'; id: string; requestDigest: string; choice: import('./memberApproval').ApprovalChoice }
  | { type: "startReady" }
  /** MPER-02/04: explicit personal-question intent, never an AI turn. */
  | { type: "openPersonalReflection" }
  /** #117 — 강사 모드 열기 from the start page: the signed-in account asks the Lab; nothing is typed. */
  | { type: "openInstructorMode" }
  | { type: "cancelPersonalReflection" }
  /** REQ-STUDIO-START-UPDATE-NOTICE — the same commands the chat banner runs. */
  | { type: "startUpdateInstall" }
  | { type: "startUpdateDismiss"; version: string }
  | { type: "accountSignIn" }
  | { type: "accountCancel" | "accountReopen" | "accountCopyLink" | "accountRefresh" | "accountSignOut" | "accountManage" }
  /** Mac App Store build only; the host confirms in a native dialog before either one changes anything. */
  | { type: "accountDelete" | "aiConsentReview" }
  | { type: "accountActivate"; passId: string }
  | { type: "exportLegacyHistory" }
  | { type: "selectActivity"; ref: string }
  | { type: "chooseActivityFolder" }
  | { type: "openLocalReview" }
  | { type: "openEmailAutomation" }
  | { type: "openStudioFiles" }
  /** REQ-STUDIO-FEEDBACK-ENTRY — 의견·문제 보내기: runs `hypeproof-chat.reportProblem` (the chat panel's form). */
  | { type: "reportProblem" }
  /** Epic #3418 REQ-STORE-ENTRY — opens the skill store panel (`hypeproof-chat.skillStore`). Not offered on a classroom seat. */
  | { type: "openSkillStore" }
  | { type: "openAdvancedSettings" }
  /** CGP-SHELL-R-014 — the sheet's 내 작업 내보내기 row: runs the shipped export (CGP-SHELL-R-028). */
  | { type: "startExportMyWork" }
  /** REQ-STUDIO-CLEAR-CLASS-COMPUTER: the host asks twice before anything happens. */
  | { type: "startClearComputer" }
  | { type: "startSetting"; key: "textSize" | "theme" | "reduceMotion" | "notices" | "tips"; value: string | boolean }
  /** `joinClass`: sent only by the join form that shows a join link's class (REQ-STUDIO-JOIN-LINK). */
  | { type: "connectCourse"; token: string; joinClass?: string }
  | { type: "beginCourse" }
  | { type: "disconnectCourse" }
  | { type: "cancelCandidate" }
  | { type: "joinLinkDismiss" }
  | { type: "purchaseHide" }
  | { type: "openLocalFolder" }
  | { type: "freeStartAge"; answer: "14+" | "under14" }
  | { type: "freeStartClaim" }
  | { type: "freeStartGuardian" }
  /** A wrong tap on "under 14": the saved answer goes away and the question is asked again. */
  | { type: "freeStartAgeAgain" }
  | { type: "freeStartUpdate" }
  /** REQ-L12 ⑤ — recovery of an order an older build started. There is no intent that starts an order. */
  | { type: "purchaseReopen" }
  | { type: "purchaseRetry" }
  | { type: "purchaseCancel" }
  | { type: "githubSignIn" }
  | { type: "continueFromGithub"; repo: string }
  | { type: "startNew" }
  | { type: "inboxOpen"; objectId: string; generation: number }
  | { type: "inboxLink"; objectId: string; url: string; generation: number; action: "open" | "copy" }
  | { type: "inboxAnswer"; objectId: string; revision: number; generation: number; answer: import("./classroomInbox").InboxAnswer };
export type StartResponse = { type: "startState"; state: StartState };
