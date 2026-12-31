import SwiftUI
import AVFoundation

struct StudioRoot: View {
    private var classQuestions: [String]? {
#if DEBUG
        if NativeJourneyFixture.enabled { return NativeJourneyFixture.classQuestions }
#endif
        return nil
    }
    var body: some View {
        SharedConversationView(classQuestions: classQuestions).tint(StudioToken.tint)
#if DEBUG
            // XCTest's AppleInterfaceStyle launch preference does not change
            // iOS appearance reliably. Exercise the real SwiftUI environment.
            .preferredColorScheme(NativeJourneyFixture.enabled && ProcessInfo.processInfo.arguments.contains("--journey-dark") ? .dark : nil)
#endif
    }
}
private struct ConversationTimelineLayout: Equatable {
    let generation: UUID
    let conversation: String?
    let tail: SharedMessage?
    let localRequestID: String?
    let content: CGRect
    let viewportHeight: CGFloat
    var atLatest: Bool { content.maxY - viewportHeight <= 48 }
}
private struct ConversationTimelinePreference: PreferenceKey {
    static let defaultValue: ConversationTimelineLayout? = nil
    static func reduce(value: inout ConversationTimelineLayout?, nextValue: () -> ConversationTimelineLayout?) {
        value = nextValue() ?? value
    }
}

struct SharedConversationView: View {
    private enum SettingsDestination {
        case push, experience, tendencies, approvals, context, exportCache, clearCache, deleteAccount, notebook, privacy, feedback, teamInbox, teamRequests, login, memory
#if DEBUG
        case finishPlayback, advanceHistory, holdHistory, releaseHistory, releaseResponse, finishSecondSpeech
        case synthesisEOF, staleFinal, emptyCandidate, backchannelCandidate, priorRequestCallbacks, recognitionError, dictationResult
        case voiceV1Connect, voiceV1Question, voiceV1Chunk, voiceV1Correction, voiceV1RejectNext
#endif
    }
    @StateObject private var model: SharedConversationScreenModel
    init(classQuestions: [String]? = nil) {
        _model = StateObject(wrappedValue: SharedConversationScreenModel(classQuestions: classQuestions))
    }
    @StateObject private var voice = VoiceController()
    @State private var showQuestions = false
    @State private var quizTask: QuizTaskPresentation?
    @State private var observationImport: ObservationImportPresentation?
    @State private var showExperience = false
    @State private var showTendencies = false
    @State private var showPush = false
    @ObservedObject private var pushCenter = NativePushCenter.shared
    @State private var observedVoiceEvent = ""
    @State private var awaitingObservedVoiceResume = false
    @Environment(\.scenePhase) private var phase
    @Environment(\.openURL) private var openURL
    @FocusState private var focused: Bool
    @State private var choiceWidth: CGFloat = 240
    @State private var showContext = false
    @State private var showApprovals = false
    @State private var voiceRequestID: String?
    @State private var voiceCompletionWaitStarted: Date?
    @State private var speakAnswers = true
    @State private var reviewRecording = false
    @State private var exportURL: URL?
    @State private var clearCache = false
    @State private var deleteAccount = false
    @State private var showHistory = false
    @State private var showNotebook = false
    @State private var notebookAfterHistory = false
    @State private var showPrivacy = false
    @AppStorage(AIProviderConsent.storageKey) private var aiConsentVersion = ""
    @State private var showAIConsent = false
    @State private var showSettings = false
    @State private var showMemory = false
    @State private var showFeedback = false
    @State private var reportedReply: String?
    @State private var showTeamRequests = false
    @State private var showTeamInbox = false
    @State private var pendingTeamRequest: String?
    @State private var settingsDestination: SettingsDestination?
    @State private var timelineGeneration = UUID()
    @State private var timelineLayout: ConversationTimelineLayout?
    @State private var timelineFollowing = true
    @State private var timelineProgrammatic = false
    @GestureState private var timelineDragging = false
    @State private var timelineScrollPending = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.dynamicTypeSize) private var textSize
    @Environment(\.colorScheme) private var colorScheme
    /// The app's own words. They step back when a question card has arrived.
    @ViewBuilder private var greeting: some View {
        if model.visibleInlineQuestion == nil {
            Text(model.displayName.map { "안녕하세요, \($0)님." } ?? "안녕하세요.")
                .font(.subheadline).accessibilityIdentifier("accountGreeting")
        }
    }
    private var entries: some View {
        HStack {
            Button { voice.stop(); focused = false; Task { if !(await model.refreshInlineQuestion(forEntry: true)) { showQuestions = true } } } label: {
                Label("도착한 질문", systemImage: "text.bubble")
            }.accessibilityIdentifier("accountQuestionsEntry")
#if DEBUG
            if NativeJourneyFixture.quizChange {
                Button { voice.stop(); focused = false; quizTask = QuizTaskPresentation(taskID: "Q1", shownVersion: "v1", host: NativeJourneyFixture.makeQuizChangeHost(), observations: NativeJourneyFixture.quizObservations) } label: {
                    Label("퀴즈 과제", systemImage: "checklist").frame(minHeight: 44)
                }.accessibilityIdentifier("quizTaskEntry")
            }
#endif
            if model.approvalEntryVisible {
                Button { voice.stop(); focused = false; showApprovals = true } label: {
                    Label("확인 요청", systemImage: "checkmark.bubble")
                }.accessibilityIdentifier("accountApprovalsEntry")
            }
        }.buttonStyle(.studio(.quiet)).disabled(model.loggingOut)
    }
    private var navigationContent: some View {
        NavigationStack {
            Group {
                if !model.signedIn { welcome }
                else if model.selected == nil { waitingForConversation }
                else { timeline }
            }
            .safeAreaInset(edge: .bottom, spacing: 0) {
                VStack {
                    if model.questionDeletionFailed {
                        StudioNotice(text: QuestionAnswerErasure.failure, identifier: "questionDeletionError") {
                            Button("다시 시도") { model.retryQuestionDeletion() }.buttonStyle(.studio(.secondary)).accessibilityIdentifier("questionDeletionRetry")
                        }.padding(.horizontal, 16)
                    }
                    composer
                }
            }
            .safeAreaInset(edge: .top, spacing: 0) {
                if model.signedIn && model.isReflection && !focused && !voice.isActive {
                    // One line when it fits: greeting and entries are not two more beginnings above the question.
                    ViewThatFits(in: .horizontal) {
                        HStack(spacing: 8) { greeting; Spacer(minLength: 0); entries.padding(.trailing, -10) }
                        VStack(alignment: .leading, spacing: 4) { greeting; entries.padding(.leading, -10) }
                    }.padding(.top, 8).frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 16).padding(.bottom, 4)
                        .background(StudioToken.canvas).dynamicTypeSize(...DynamicTypeSize.accessibility1)
                }
            }
            .foregroundStyle(StudioToken.text)
            .background(StudioToken.canvas)
            .navigationTitle(!model.signedIn || model.isReflection ? "나의 질문" : model.title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Button { voice.stop(); focused = false; showHistory = true } label: {
                        Image(systemName: "sidebar.left").frame(minWidth: 44, minHeight: 44).contentShape(Rectangle())
                    }.buttonStyle(.plain).accessibilityLabel("대화 기록").accessibilityIdentifier("conversationHistory")
                }.withoutCapsule()
                if !model.signedIn || model.isReflection {
                    ToolbarItem(placement: .principal) {
                        StudioMark().frame(height: 22).accessibilityElement(children: .ignore)
                            .accessibilityLabel("나의 질문").accessibilityAddTraits(.isHeader)
                    }.withoutCapsule()
                }
                ToolbarItem(placement: .topBarTrailing) {
                    Button {
                        settingsDestination = nil; focused = false; showSettings = true
                    } label: { Image(systemName: "ellipsis").frame(minWidth: 44, minHeight: 44).contentShape(Rectangle()) }
                        .buttonStyle(.plain).accessibilityLabel("대화 설정").accessibilityIdentifier("conversationSettings")
                }.withoutCapsule()
            }
        }
    }
    private var lifecycleContent: some View {
        navigationContent
        .onAppear { model.setVisible(phase == .active) }
        .onDisappear { voice.stop(); model.setVisible(false) }
        .onChange(of: phase) { _, value in
            model.setVisible(value == .active)
            if value == .background { voice.stop(reason: .background) }
            else if value == .inactive, voice.turn.phase != .authorizing { voice.stop(reason: .background) }
            else if value == .active { voice.resumeIfActive() }
        }
        .onReceive(NotificationCenter.default.publisher(for: AVAudioSession.interruptionNotification).receive(on: RunLoop.main)) { _ in voice.stop(reason: .interrupted) }
        .onReceive(NotificationCenter.default.publisher(for: AVAudioSession.routeChangeNotification).receive(on: RunLoop.main)) { notification in
            if let reason = notification.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt,
               reason == AVAudioSession.RouteChangeReason.oldDeviceUnavailable.rawValue { voice.stop(reason: .routeChanged) }
        }
        .onReceive(voice.$timeline) { timeline in
            guard let entry = timeline.entries.last else { return }
            let key = "\(entry.milliseconds):\(entry.event.rawValue):\(entry.phase.rawValue)"
            guard key != observedVoiceEvent else { return }; observedVoiceEvent = key
            switch entry.event {
            case .playbackFinished: awaitingObservedVoiceResume = true; model.experience.controller?.record(.voiceFinished)
            case .captureStarted:
                if awaitingObservedVoiceResume { model.experience.controller?.record(.voiceResumed) }; awaitingObservedVoiceResume = false
            case .captureFailed, .failed, .noSpeechPaused: awaitingObservedVoiceResume = false; model.experience.controller?.record(.voiceFailed)
            case .stopped, .background, .interrupted, .scopeChanged, .routeChanged: awaitingObservedVoiceResume = false
            default: break
            }
        }
        .onReceive(pushCenter.$token) { token in if let token { Task { if await pushCenter.permits(token) { await model.push.controller?.register(token) } } } }
        .onChange(of: pushCenter.registrationFailed) { _, failed in if failed { model.push.controller?.unavailable("시스템 알림 등록을 확인하지 못했어요. 다시 시도해 주세요.") } }
        .onChange(of: pushCenter.reference) { _, reference in
            openPendingNotification()
#if DEBUG
            if reference != nil { NativeJourneyFixture.pendingPushObserved(busy: model.push.state.busy) }
#endif
        }
        .onReceive(model.push.$state) { state in
            guard !state.busy else { return }
            // @Published emits in willSet. Read the committed presentation state
            // on the next MainActor turn, retaining all current-session guards.
            Task { @MainActor in openPendingNotification() }
        }
        .task {
#if DEBUG
            TeamEntryFixture.deliverColdPush()
#endif
            openPendingNotification()
        }
        .sheet(isPresented: $showPush, onDismiss: drainTeamNotifications) { AccountPushView(model: model.push) }
        .sheet(isPresented: $showExperience, onDismiss: drainTeamNotifications) { ProductExperienceView(model: model.experience) }
        .sheet(isPresented: $showTendencies, onDismiss: drainTeamNotifications) { TendenciesView(model: model.tendencies) }
        .onChange(of: model.selected) { _, _ in voice.stop(reason: .scopeChanged) }
        .onChange(of: model.signedIn) { _, signedIn in voice.stop(reason: .scopeChanged); if !signedIn { showQuestions = false; quizTask = nil; showMemory = false; showExperience = false; showTendencies = false; showPush = false } else { openPendingNotification() } }
        .onChange(of: model.cache.request) { _, _ in reconcileVoiceReply() }
        .onChange(of: model.busy) { _, _ in reconcileVoiceReply() }
        .onChange(of: model.syncing) { _, syncing in
            if !syncing {
                reconcileVoiceReply()
#if DEBUG
                if model.signedIn && !model.loggingOut { NativeJourneyFixture.startPendingPushRegistration(model.push.controller) }
#endif
            }
        }
        .onChange(of: model.cache.messages.last) { _, _ in reconcileVoiceReply() }
        .onChange(of: speakAnswers) { _, enabled in
            if !enabled && voice.turn.phase == .speaking { voice.stop(); voiceRequestID = nil }
            else { reconcileVoiceReply() }
        }
        .onChange(of: reviewRecording) { _, enabled in if !enabled { voice.stop() } }
    }
    var body: some View {
        lifecycleContent
        .onChange(of: model.approvalEntryVisible) { _, visible in if !visible { showApprovals = false } }
        .sheet(isPresented: $showApprovals, onDismiss: drainTeamNotifications) { MemberApprovalView(model: model.approvals, push: model.push) }
        .sheet(isPresented: $showQuestions, onDismiss: drainTeamNotifications) { AccountQuestionView(model: model.questions) }
        .sheet(isPresented: Binding(get: { observationImport != nil }, set: { if !$0 { observationImport = nil } }), onDismiss: drainTeamNotifications) {
            if let observationImport { ObservationImportView(model: observationImport, onClose: { self.observationImport = nil }) }
        }
        .sheet(isPresented: Binding(get: { quizTask != nil }, set: { if !$0 { quizTask = nil } }), onDismiss: drainTeamNotifications) {
            if let quizTask { QuizTaskView(model: quizTask, onClose: { self.quizTask = nil }) }
        }
        .sheet(isPresented: $showMemory, onDismiss: drainTeamNotifications) { PersonMemoryView(model: model.memory).id(model.feedbackScope) }
#if DEBUG
        .overlay(alignment: .topLeading) { journeyDiagnostics }
#endif
        .sheet(isPresented: $showTeamInbox, onDismiss: { pendingTeamRequest = nil; openPendingNotification() }) { TeamInboxView(model: model.teamInbox, requests: model.teamRequests, initialRequest: pendingTeamRequest).id(model.feedbackScope) }
        .sheet(isPresented: $showTeamRequests, onDismiss: drainTeamNotifications) { TeamRequestsView(model: model.teamRequests).id(model.feedbackScope) }
        .sheet(isPresented: $showFeedback, onDismiss: { reportedReply = nil; drainTeamNotifications() }) { ProductFeedbackView(scope: model.feedbackScope, reportedReply: reportedReply).id(model.feedbackScope) }
        .onChange(of: model.feedbackScope) { _, _ in showFeedback = false; showTeamRequests = false; showTeamInbox = false; pendingTeamRequest = nil }
        .sheet(isPresented: $showSettings, onDismiss: finishSettingsDismissal) { settingsSheet }
        .sheet(isPresented: $showContext, onDismiss: drainTeamNotifications) { contextSheet }
        .sheet(isPresented: $showHistory, onDismiss: {
            if notebookAfterHistory { notebookAfterHistory = false; showNotebook = true }
            drainTeamNotifications()
        }) { historySheet }
        .sheet(isPresented: $showNotebook, onDismiss: drainTeamNotifications) {
            StudioHome(onReturnToConversation: { showNotebook = false })
        }
        .sheet(isPresented: $showPrivacy, onDismiss: drainTeamNotifications) {
            NavigationStack {
                List {
                    Text("보내기 전의 글은 이 기기에 보관해요. 로그인만으로 AI에 보내지 않아요.")
                    Text("직접 보낸 글과 AI 답변은 내 계정에 저장되어 같은 계정의 기기에서 이어집니다. 질문에 필요한 최근 글은 AI 제공자에게 전달돼요.")
                    Text("AI 제공자: " + AIProviderConsent.providers.map(\.name).joined(separator: ", ") + (AIProviderConsent.granted(aiConsentVersion) ? ". 보내기에 동의했어요." : ". 처음 보낼 때 동의를 물어요."))
                    Text("질문 대화에는 컴퓨터를 켜 둘 필요가 없어요. 만들고 싶은 것이 구체화되면 기존 데스크톱 HP Studio에서 이어갈 수 있어요.")
                }.navigationTitle("대화와 개인정보").navigationBarTitleDisplayMode(.inline)
                    .toolbar { Button("닫기") { showPrivacy = false } }
            }
        }
        .sheet(isPresented: $showAIConsent, onDismiss: drainTeamNotifications) { aiConsentSheet }
        .sheet(isPresented: Binding(get: { exportURL != nil }, set: { if !$0 { exportURL = nil } }), onDismiss: drainTeamNotifications) { if let exportURL { ShareSheet(url: exportURL) } }
        .onChange(of: clearCache) { _, shown in
            if !shown { Task { @MainActor in await Task.yield(); drainTeamNotifications() } }
        }
        .confirmationDialog("이 기기의 사본만 삭제할까요?", isPresented: $clearCache, titleVisibility: .visible) {
            Button("이 기기의 사본 삭제", role: .destructive) { voice.stop(); model.clearCache() }
        } message: { Text("서버의 계정 대화와 데스크톱의 기록은 남아요. 서버 기록은 계정의 데이터 관리 대상입니다.") }
        .onChange(of: deleteAccount) { _, shown in
            if !shown { Task { @MainActor in await Task.yield(); drainTeamNotifications() } }
        }
        .confirmationDialog("계정을 삭제할까요?", isPresented: $deleteAccount, titleVisibility: .visible) {
            Button("계정 영구 삭제", role: .destructive) { voice.stop(); voiceRequestID = nil; model.deleteAccount() }
                .accessibilityIdentifier("confirmAccountDeletion")
        } message: { Text("계정과 서버에 저장된 대화, 동의 기록, 연결된 기기가 모두 지워지고 되돌릴 수 없어요. 이 기기의 사본도 지워요." + (model.unreadOriginalWouldBeDeleted ? " 이 기기에서 읽지 못한 대화 파일의 원본도 지워지니, 남기려면 먼저 ‘이 기기의 연동 기록 내보내기’로 보관해 주세요." : "")) }
    }
    /// App Store 5.1.2(i): name the AI providers and ask before the first message leaves the device.
    private var aiConsentGranted: Bool {
#if DEBUG
        if NativeJourneyFixture.enabled && !ProcessInfo.processInfo.arguments.contains("--ai-consent-prompt") { return true }
#endif
        return AIProviderConsent.granted(aiConsentVersion)
    }
    private func sendWithConsent() {
        if aiConsentGranted { model.send() } else { showAIConsent = true }
    }
    private var aiConsentSheet: some View {
        NavigationStack {
            List {
                Section {
                    Text("보낸 글과 답에 필요한 최근 대화를 HypeProof 서버를 거쳐 아래 AI 제공자에게 보내요. 제공자는 답을 만드는 데만 써요.")
                }
                Section("AI 제공자") {
                    ForEach(AIProviderConsent.providers, id: \.name) { provider in
                        VStack(alignment: .leading, spacing: 2) {
                            Text(provider.name).font(.body.weight(.semibold))
                            Text(provider.use).font(.callout).foregroundStyle(.secondary)
                        }
                    }
                }
                Section {
                    Text("말로 적은 글은 이 기기에서 글자로 바꾸고, 음성은 보내지 않아요.")
                    Text("동의하지 않으면 글은 이 기기에만 남고 AI 답변은 받을 수 없어요. 설정의 대화와 개인정보에서 다시 볼 수 있어요.")
                    Link("개인정보 처리방침", destination: URL(string: "https://hypeproof-ai.xyz/privacy-policy#ai-providers")!)
                }
            }.navigationTitle("AI에 보내기 전에").navigationBarTitleDisplayMode(.inline)
                .safeAreaInset(edge: .bottom) {
                    VStack(spacing: 8) {
                        Button {
                            aiConsentVersion = AIProviderConsent.version
                            showAIConsent = false
                            model.send()
                        } label: {
                            let label = Text("동의하고 보내기").font(.body.weight(.semibold)).frame(maxWidth: .infinity, minHeight: 44)
                            // The system writes white on this fill, also on lime in dark. While off, the button keeps the system's grey.
                            if model.canSend { label.foregroundStyle(StudioToken.onTint) } else { label }
                        }.buttonStyle(.borderedProminent).disabled(!model.canSend).accessibilityIdentifier("aiConsentAccept")
                        Button { showAIConsent = false } label: {
                            Text("보내지 않기").frame(maxWidth: .infinity, minHeight: 44)
                        }.buttonStyle(.bordered).accessibilityIdentifier("aiConsentDecline")
                    }.padding(16).background(.bar)
                }
        }
    }
    private var settingsSheet: some View {
        NavigationStack {
            List {
#if DEBUG
                // A List renders only visible rows; keep the history fixture buttons above the growing account rows.
                if NativeJourneyFixture.logoutSync || NativeJourneyFixture.accessDenied || NativeJourneyFixture.retryHistory || NativeJourneyFixture.guestHistory || NativeJourneyFixture.pendingAnswer {
                    Section {
                        settingsButton("Hold next history read") { leaveSettings(for: .holdHistory) }.accessibilityIdentifier("nativeJourneyHoldHistory")
                        if NativeJourneyFixture.logoutSync || NativeJourneyFixture.retryHistory || NativeJourneyFixture.guestHistory || NativeJourneyFixture.pendingAnswer {
                            settingsButton("Finish held history read") { leaveSettings(for: .releaseHistory) }.accessibilityIdentifier("nativeJourneyReleaseHistory")
                        }
                    }
                }
#endif
                if model.signedIn {
                    Section {
                        settingsButton("팀 알림") { leaveSettings(for: .teamInbox) }.disabled(model.loggingOut).accessibilityIdentifier("teamInboxHomeEntry")
                        settingsButton("팀 요청·논의") { leaveSettings(for: .teamRequests) }.disabled(model.loggingOut).accessibilityIdentifier("teamRequestEntry")
                    }
                }
                Section("계정") {
                    Text(model.signedIn ? "로그인됨" : "로그인하지 않음")
                        .accessibilityIdentifier("accountSignInStatus")
                    if let accountID = model.visibleAccountID {
                        Text("계정 ID: " + accountID).textSelection(.enabled)
                            .accessibilityIdentifier("currentAccountID")
                    }
                    if !model.signedIn {
                        settingsButton("로그인") { leaveSettings(for: .login) }
                            .disabled(model.busy || !model.accountStorageReady)
                            .accessibilityIdentifier("settingsLogin")
                    } else {
                        // Beside the account it ends, so that it is found without scrolling on a small phone.
                        settingsButton("로그아웃") {
                            // Capture this explicit intent now, even while the
                            // sheet dismisses or the current history read ends.
                            showSettings = false; voice.stop(); voiceRequestID = nil; model.logout()
                        }.disabled(!model.canLogout)
                    }
                }
                if model.signedIn {
                    Section {
                        if model.approvalEntryVisible {
                            settingsButton("확인 요청") { leaveSettings(for: .approvals) }
                                .disabled(model.loggingOut).accessibilityIdentifier("memberApprovalInbox")
                        }
                        if model.selected != nil {
                            settingsButton("내 상황과 의도") { leaveSettings(for: .context) }.disabled(model.loggingOut)
                        }
                        settingsButton("Studio가 기억하는 나") { leaveSettings(for: .memory) }.disabled(model.loggingOut).accessibilityIdentifier("personMemoryEntry")
                        settingsButton("Studio가 배운 나의 대화 방식") { leaveSettings(for: .tendencies) }.disabled(model.loggingOut).accessibilityIdentifier("tendenciesSettings")
                        settingsButton("새로 고침") { showSettings = false; model.checkAgain() }
                        settingsButton("이 기기의 연동 기록 내보내기") { leaveSettings(for: .exportCache) }
                        settingsButton("이 기기의 사본 삭제") { leaveSettings(for: .clearCache) }
                        settingsButton("계정 삭제") { leaveSettings(for: .deleteAccount) }
                            .disabled(!model.canLogout).accessibilityIdentifier("deleteAccountEntry")
                    }
                }
                Section {
                    settingsButton("의견·문제 보내기") { leaveSettings(for: .feedback) }.accessibilityIdentifier("productFeedbackEntry")
                    settingsButton("이 기기의 기록") { leaveSettings(for: .notebook) }.accessibilityIdentifier("localNotebook")
                    settingsButton("대화와 개인정보") { leaveSettings(for: .privacy) }
                }
#if DEBUG
                if NativeJourneyFixture.dictationFailure {
                    settingsButton("Deliver dictation result") { leaveSettings(for: .dictationResult) }.accessibilityIdentifier("nativeDictationResult")
                }
                if NativeJourneyFixture.heldPlayback {
                    settingsButton("Deliver playback completion") { leaveSettings(for: .finishPlayback) }.accessibilityIdentifier("nativePlaybackFinish")
                    settingsButton("Deliver synthesis EOF") { leaveSettings(for: .synthesisEOF) }.accessibilityIdentifier("nativeSynthesisEOF")
                    settingsButton("Deliver empty candidate") { leaveSettings(for: .emptyCandidate) }.accessibilityIdentifier("nativeEmptyCandidate")
                    settingsButton("Deliver backchannel candidate") { leaveSettings(for: .backchannelCandidate) }.accessibilityIdentifier("nativeBackchannelCandidate")
                    settingsButton("Deliver recognition error") { leaveSettings(for: .recognitionError) }.accessibilityIdentifier("nativeRecognitionError")
                }
                if NativeJourneyFixture.voiceV1 {
                    settingsButton("Connect microphone") { leaveSettings(for: .voiceV1Connect) }.accessibilityIdentifier("nativeVoiceV1Connect")
                    settingsButton("Deliver question") { leaveSettings(for: .voiceV1Question) }.accessibilityIdentifier("nativeVoiceV1Question")
                    settingsButton("Play next sentence") { leaveSettings(for: .voiceV1Chunk) }.accessibilityIdentifier("nativeVoiceV1Chunk")
                    settingsButton("Deliver correction") { leaveSettings(for: .voiceV1Correction) }.accessibilityIdentifier("nativeVoiceV1Correction")
                    settingsButton("Refuse next send") { leaveSettings(for: .voiceV1RejectNext) }.accessibilityIdentifier("nativeVoiceV1RejectNext")
                }
                if NativeJourneyFixture.staleFinalEvents {
                    settingsButton("Deliver stale final") { leaveSettings(for: .staleFinal) }.accessibilityIdentifier("nativeStaleFinal")
                    settingsButton("Deliver earlier request callbacks") { leaveSettings(for: .priorRequestCallbacks) }.accessibilityIdentifier("nativePriorRequestCallbacks")
                }
                if NativeJourneyFixture.periodicVoice {
                    settingsButton("Deliver second speech result") { leaveSettings(for: .finishSecondSpeech) }.accessibilityIdentifier("nativeSecondSpeechFinish")
                }
                if NativeJourneyFixture.longHistory {
                    settingsButton("Simulate remote reply") { leaveSettings(for: .advanceHistory) }.accessibilityIdentifier("nativeJourneyAdvanceHistory")
                }
                if NativeJourneyFixture.pendingAnswer {
                    settingsButton("Finish held answer") { leaveSettings(for: .releaseResponse) }.accessibilityIdentifier("nativeJourneyReleaseResponse")
                }
#endif
                Section("음성") {
                    Toggle("음성 대화의 답변 읽기", isOn: $speakAnswers)
                    Toggle("내 목소리 다시 듣기", isOn: $reviewRecording)
                    if model.signedIn {
                        Button { leaveSettings(for: .push) } label: { Label("질문 알림 설정", systemImage: "bell").frame(minHeight: 44) }.tint(StudioToken.text).accessibilityIdentifier("openAccountPush")
                        Button { leaveSettings(for: .experience) } label: { Label("사용 경험 공유 설정", systemImage: "hand.raised").frame(minHeight: 44) }.tint(StudioToken.text)
                            .accessibilityIdentifier("productExperienceSettings")
                    }
                    if !voice.timeline.entries.isEmpty {
                        ShareLink(item: voice.timeline.export) { Label("음성 문제 확인 기록 공유", systemImage: "square.and.arrow.up") }.tint(StudioToken.text)
                    }
                }
            }
            .accessibilityIdentifier("conversationSettingsList")
            .environment(\.defaultMinListRowHeight, 44)
            .navigationTitle("대화 설정").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    if model.showsSyncProgress {
                        ProgressView().accessibilityLabel("대화 확인 중").accessibilityIdentifier("settingsSyncing")
                    }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("닫기") { showSettings = false }.accessibilityIdentifier("closeConversationSettings")
                }
            }
        }.presentationDetents([.large]).presentationDragIndicator(.visible)
    }
    private func settingsButton(_ title: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(title).frame(maxWidth: .infinity, minHeight: 44, alignment: .leading).contentShape(Rectangle())
        }.tint(StudioToken.text).listRowInsets(EdgeInsets(top: 0, leading: 16, bottom: 0, trailing: 16))
    }
    private func leaveSettings(for destination: SettingsDestination) {
        switch destination {
        case .push, .experience, .tendencies, .approvals, .context, .exportCache, .clearCache, .deleteAccount, .notebook, .privacy, .feedback, .teamInbox, .teamRequests, .login, .memory: voice.stop(); focused = false
#if DEBUG
        case .finishPlayback, .advanceHistory, .holdHistory, .releaseHistory, .releaseResponse, .finishSecondSpeech,
             .synthesisEOF, .staleFinal, .emptyCandidate, .backchannelCandidate, .priorRequestCallbacks, .recognitionError, .dictationResult,
             .voiceV1Connect, .voiceV1Question, .voiceV1Chunk, .voiceV1Correction, .voiceV1RejectNext: break
#endif
        }
        settingsDestination = destination; showSettings = false
    }
    private var teamNotificationModalOccupied: Bool { showSettings || settingsDestination != nil || showTeamRequests || showTeamInbox || showFeedback || showQuestions || quizTask != nil || observationImport != nil || showMemory || showApprovals || showExperience || showTendencies || showPush || showContext || showHistory || showNotebook || showPrivacy || showAIConsent || exportURL != nil || notebookAfterHistory || clearCache || deleteAccount }
    private func drainTeamNotifications() { showPendingTeamDestination(); openPendingNotification() }
    private func showPendingTeamDestination() {
        guard pendingTeamRequest != nil, model.signedIn, !model.loggingOut, !teamNotificationModalOccupied else { return }
        voice.stop(); focused = false; showTeamInbox = true
    }
    private func openPendingNotification() {
        guard model.signedIn, !model.loggingOut, model.push.controller?.enabled == true,
              !model.push.state.busy, let reference = pushCenter.reference else { return }
        if reference.kind == "team_request", teamNotificationModalOccupied { return }
        let scope = model.feedbackScope
        pushCenter.consume()
        Task { if let destination = await model.push.controller?.openDestination(reference), model.signedIn && !model.loggingOut {
            voice.stop(); focused = false
            if destination.kind == "team_request" {
                guard let target = destination.team, target.requestID == reference.id, target.eventSequence == reference.revision,
                      let request = await model.authorizedTeamPushRequest(target), model.feedbackScope == scope else { return }
                pendingTeamRequest = request; showPendingTeamDestination()
            } else if destination.kind == "approval" { model.approvals.focusID = reference.id; showApprovals = true }
            else {
                // A qe:question card returns to the conversation; any other card stays in the existing sheet.
                let inline = await model.inlineQuestionNotification()
                guard model.feedbackScope == scope else { return }
                if inline { if let conversation = model.questionConversation { model.choose(conversation) } }
                else { showQuestions = true }
            }
        } }
    }
    private func finishSettingsDismissal() {
        // Dismiss the first presentation before opening another one. Consume
        // the destination first; swipe/Close without a choice has no effect.
        guard let destination = settingsDestination else { drainTeamNotifications(); return }
        settingsDestination = nil
        switch destination {
        case .push:
            if model.signedIn && !model.loggingOut { showPush = true }
        case .experience:
            if model.signedIn && !model.loggingOut { showExperience = true }
        case .tendencies:
            // The sheet's one opening read belongs to this member choice, never to the sheet's view lifetime (#4851).
            if model.signedIn && !model.loggingOut { showTendencies = true; Task { await model.tendencies.controller?.refresh() } }
        case .approvals:
            if model.signedIn && model.approvalEntryVisible && !model.loggingOut { showApprovals = true }
        case .context:
            if model.signedIn && model.selected != nil && !model.loggingOut { showContext = true }
        case .exportCache:
            if model.signedIn && !model.loggingOut { exportURL = model.exportCache() }
        case .clearCache:
            if model.signedIn && !model.loggingOut { clearCache = true }
        case .deleteAccount:
            if model.signedIn && !model.loggingOut { deleteAccount = true }
        case .notebook: showNotebook = true
        case .privacy: showPrivacy = true
        case .feedback: showFeedback = true
        case .teamInbox: if model.signedIn && !model.loggingOut { pendingTeamRequest = nil; showTeamInbox = true }
        case .teamRequests: if model.signedIn && !model.loggingOut { showTeamRequests = true }
        case .memory: if model.signedIn && !model.loggingOut { showMemory = true }
        case .login:
            if !model.signedIn && !model.busy && model.accountStorageReady { startLogin() }
#if DEBUG
        case .finishPlayback: voice.finishFixturePlayback()
        case .synthesisEOF: voice.deliverFixtureSynthesisEOF()
        case .staleFinal: voice.deliverFixtureStaleFinal()
        case .emptyCandidate: voice.deliverFixtureCandidate("")
        case .backchannelCandidate: voice.deliverFixtureCandidate("음")
        case .priorRequestCallbacks: voice.deliverFixturePriorRequestCallbacks()
        case .recognitionError: voice.deliverFixtureRecognitionError()
        case .dictationResult: voice.deliverFixtureDictationResult()
        case .voiceV1Connect: voice.deliverVoiceV1("connect")
        case .voiceV1Question: voice.deliverVoiceV1("question")
        case .voiceV1Chunk: voice.deliverVoiceV1("chunk")
        case .voiceV1Correction: voice.deliverVoiceV1("correction")
        case .voiceV1RejectNext: NativeJourneyFixture.rejectNextVoiceSubmit()
        case .advanceHistory: NativeJourneyFixture.advanceHistory()
        case .holdHistory:
            NativeJourneyFixture.holdNextHistory()
            // The failed-draft journey observes the ordinary periodic GET.
            if !NativeJourneyFixture.accessDenied && !NativeJourneyFixture.retryHistory && !NativeJourneyFixture.guestHistory { model.refresh() }
        case .releaseHistory: NativeJourneyFixture.releaseHistory()
        case .releaseResponse: NativeJourneyFixture.releaseResponse()
        case .finishSecondSpeech: NativeJourneyFixture.finishSecondSpeech()
#endif
        }
        drainTeamNotifications()
    }
    private var welcome: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                openingQuestion
                if !model.accountStorageReady { Button("계정 저장소 다시 확인") { model.restoreAccount() }.buttonStyle(.studio(.secondary)).accessibilityIdentifier("retryAccountStorage") }
#if DEBUG
                if model.accountStorageVerified { Text("계정 저장소 확인됨").font(.subheadline).accessibilityIdentifier("accountStorageVerified") }
#endif
#if DEBUG
                if NativeJourneyFixture.approvalPushEnabled {
                    Button("Allow test notifications") {
                        Task { await NativeJourneyFixture.requestApprovalPushAuthorization() }
                    }.buttonStyle(.bordered).accessibilityIdentifier("approvalPushFixtureAuthorize")
                }
#endif
                status
                if textSize.isAccessibilitySize { answerChoices }
            }.padding(.horizontal, 16).padding(.top, 36).padding(.bottom, 20)
                .frame(maxWidth: 672, alignment: .leading).frame(maxWidth: .infinity)
        }.scrollDismissesKeyboard(.interactively).accessibilityIdentifier("conversationTimeline")
    }
    private var openingQuestion: some View {
        VStack(alignment: .leading, spacing: 20) {
            StudioQuestionText(text: model.signedIn ? model.opening : "요즘 어떤 일에 시간을 많이 쓰세요?", opening: true, writing: focused)
                .accessibilityIdentifier(model.signedIn ? "reflectionOpening" : "firstQuestion")
            Text("아직 정리되지 않아도 괜찮아요. 다른 이야기부터 시작해도 좋아요.")
                .font(.body).foregroundStyle(StudioToken.secondaryText).fixedSize(horizontal: false, vertical: true)
        }
    }
    private var waitingForConversation: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                openingQuestion
                status
                if !model.syncing { Button("대화 다시 불러오기") { model.refresh() }.buttonStyle(.studio(.secondary)) }
            }.padding(.horizontal, 16).padding(.vertical, 24).frame(maxWidth: 672, alignment: .leading).frame(maxWidth: .infinity)
        }
    }
    /// The last thing said is Studio's, nothing is on its way, and no question card stands below it.
    private func waitsForAnswer(_ id: String) -> Bool {
        model.isReflection && model.cache.messages.last?.id == id && model.visibleInlineQuestion == nil && model.cache.request?.outstanding != true
    }
    private var historySheet: some View {
        NavigationStack {
            List {
                if model.signedIn {
                    ForEach(model.conversations) { item in
                        Button { model.choose(item.id); showHistory = false } label: {
                            Label(item.title, systemImage: item.id == SharedConversationScreenModel.personalID ? "bubble.left.and.bubble.right" : "desktopcomputer")
                                .foregroundStyle(.primary).padding(.vertical, 8)
                        }
                    }
                    if model.conversations.isEmpty { Text("대화 기록을 아직 불러오지 못했어요.").foregroundStyle(.secondary); Button("다시 확인") { model.refresh() } }
                } else {
                    Text("로그인하면 같은 계정의 대화 기록을 볼 수 있어요.").foregroundStyle(.secondary)
                }
                Section { Button { notebookAfterHistory = true; showHistory = false } label: { Label("이 기기의 기록", systemImage: "book.closed") }.accessibilityIdentifier("historyLocalNotebook") }
            }
            .navigationTitle("대화 기록").navigationBarTitleDisplayMode(.inline)
            .toolbar { Button("닫기") { showHistory = false } }
        }
    }
    private var timeline: some View {
        GeometryReader { viewport in
        ScrollViewReader { scroll in
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 20) {
                    if model.isReflection && model.cache.messages.isEmpty {
                        openingQuestion.padding(.top, 16)
                    }
                    if model.isReflection && model.hasEarlierReflection { Text("최근 대화를 보여줘요. 이전 기록은 계정 내보내기에 남아 있어요.").font(.subheadline).foregroundStyle(StudioToken.secondaryText) }
                    questionBubbles(after: nil)
                    ForEach(model.cache.messages) { message in
                        if message.role == "user" {
                            HStack {
                                Spacer(minLength: 32)
                                Text(message.content).textSelection(.enabled).lineSpacing(4)
                                    .padding(.horizontal, 16).padding(.vertical, 12)
                                    .background(StudioToken.raised, in: CutShape(cut: StudioToken.cutMessage))
                                    .accessibilityIdentifier("sharedMessage")
                                    .accessibilityLabel("내 메시지. \(message.content)")
                            }
                            if model.cache.messages.last(where: { $0.role == "user" })?.id == message.id {
                                HStack {
                                    Spacer()
                                    Button {
                                        voice.stop(); model.press(.startEdit(message.id)); focused = true
                                    } label: {
                                        Label("메시지 수정", systemImage: "pencil")
                                    }
                                    .buttonStyle(.studio(.quiet)).padding(.trailing, -10)
                                    .disabled(!model.canEditMessage(message.id) || model.afterRead == .startEdit(message.id))
                                    .accessibilityIdentifier("editMessage")
                                }
                            }
                        } else {
                            // Long press opens only this menu. textSelection on the same Text
                            // also installs the system edit menu, and that menu's "복사" exists
                            // while its activation point is still invalid (main run 48290777159
                            // and #4091 run 48299159646: isHittable stayed false). "답변 복사"
                            // here copies the whole reply. The person's own message stays selectable.
                            let formatted = CoachReplyFormatter.format(message.content)
                            StudioReplyText(reply: formatted, waiting: waitsForAnswer(message.id))
                                .frame(maxWidth: .infinity, alignment: .leading).padding(.vertical, 4)
                                .accessibilityIdentifier("sharedReply")
                                .accessibilityLabel("HP Studio의 답변. \(String(formatted.characters))")
                                .contextMenu {
                                    Button("답변 복사", systemImage: "doc.on.doc") { copyReply(message.content) }
                                        .accessibilityIdentifier("copyReply")
                                    Button("소리 내어 읽기", systemImage: "speaker.wave.2") { readAloud(message.content) }
                                        .accessibilityIdentifier("readAloudReply")
                                    // App Review 1.2 / AI content: report one AI reply through the existing feedback form.
                                    Button("이 답변 신고", systemImage: "flag") { voice.stop(); focused = false; reportedReply = message.content; showFeedback = true }
                                        .accessibilityIdentifier("reportReply")
                                }
                                .accessibilityAction(named: "답변 복사") { copyReply(message.content) }
                                .accessibilityAction(named: "소리 내어 읽기") { readAloud(message.content) }
                                .accessibilityAction(named: "이 답변 신고") { voice.stop(); focused = false; reportedReply = message.content; showFeedback = true }
                        }
                        questionBubbles(after: message.id)
                    }
                    ConversationQuestionCard(model: model)
                    if let request = model.cache.request, !model.isReflection || request.status != "completed" {
                        VStack(alignment: .leading, spacing: 8) {
                            if request.status != "completed" && (!model.isReflection || !model.cache.messages.contains(where: { $0.id == request.id && $0.role == "user" && $0.content == request.text })) {
                                HStack {
                                    Spacer(minLength: 32)
                                    Text(request.text).textSelection(.enabled).lineSpacing(4)
                                        .padding(.horizontal, 16).padding(.vertical, 12)
                                        .background(StudioToken.raised, in: CutShape(cut: StudioToken.cutMessage))
                                        .accessibilityIdentifier("sharedMessage")
                                        .accessibilityLabel("내 메시지. \(request.text)")
                                }
                            }
                            // A locally queued Send is already in progress. Terminal
                            // status wins over busy so the answer and spinner never overlap.
                            let awaitingReply = model.isReflection && (
                                (request.status == "local" && model.sendingCurrentRequest)
                                || request.status == "pending" || request.status == "running")
                            if awaitingReply {
                                HStack(spacing: 10) {
                                    ProgressView().progressViewStyle(.circular)
                                        .frame(width: 24, height: 24)
                                        .accessibilityLabel("답변을 기다리는 중")
                                        .accessibilityIdentifier("sharedResponseProgress")
                                    Text("답변을 준비하고 있어요").font(.callout).foregroundStyle(StudioToken.secondaryText)
                                }
                            } else {
                                Text(model.isReflection ? request.reflectionStatusLabel : request.statusLabel).font(.subheadline).foregroundStyle(StudioToken.secondaryText)
                            }
                            if request.status == "local" && (!model.isReflection || !model.sendingCurrentRequest) {
                                problem {
                                    Button {
#if DEBUG
                                        NativeJourneyFixture.recordRetry("touch")
#endif
                                        model.retryFromUser()
                                    } label: { Text("다시 보내기") }
                                    .buttonStyle(.studio(.primary)).disabled(!model.canRetryLocalRequest).accessibilityIdentifier("sharedRetry")
                                }
                            }
                            if model.isReflection && request.status == "failed" {
                                // A recorded failure needs a fresh explicit Send, never
                                // replay of its terminal ID. Retry prepares the saved text.
                                problem {
                                    Button { voice.stop(); if model.restoreFailedReflectionDraft() { focused = true } } label: {
                                        Text("다시 보내기")
                                    }
                                    .buttonStyle(.studio(.primary))
                                    .disabled(!model.canRestoreFailedReflectionDraft)
                                    .accessibilityHint("입력란에 가져온 뒤 내용을 확인하고 보내 주세요.")
                                    .accessibilityIdentifier("sharedRetry")
                                }
                                Button { voice.stop(); if model.restoreFailedReflectionDraft() { focused = true } } label: {
                                    Text("입력란에 가져오기")
                                }
                                .buttonStyle(.studio(.quiet)).padding(.leading, -10)
                                .disabled(!model.canRestoreFailedReflectionDraft).accessibilityIdentifier("restoreFailedReflectionDraft")
                                if !model.draftText.isEmpty { Text("작성 중인 글을 먼저 확인해 주세요. 보낸 이야기는 그대로 남아 있어요.").font(.subheadline).foregroundStyle(StudioToken.secondaryText) }
                            }
                            if model.isReflection && request.outstanding {
                                Button {
                                    voice.stop(); voiceRequestID = nil; voiceCompletionWaitStarted = nil
                                    model.press(.stop(request.id))
                                } label: {
                                    // Nothing runs after a failed send: this press only puts the words back into the message box.
                                    if offersResend && !model.stoppingReflection { Text("입력란에 가져오기") }
                                    else { Label(model.stoppingReflection || model.afterRead == .stop(request.id) ? "중지 확인 중" : "답변 중지", systemImage: "stop.fill") }
                                }
                                .buttonStyle(.studio(offersResend ? .quiet : .secondary)).padding(.leading, offersResend ? -10 : 0).disabled(!model.canStopReflection || model.afterRead == .stop(request.id))
                                .accessibilityIdentifier("sharedResponseStop")
                            }
                            if !model.isReflection && request.status == "pending" { Button(model.afterRead == .cancelRequest(request.id) ? "취소하는 중" : "대기 중인 요청 취소") { model.press(.cancelRequest(request.id)) }.buttonStyle(.studio(.secondary)).disabled(model.busy || model.afterRead == .cancelRequest(request.id)) }
                        if model.isReflection && request.status == "running" && Date().timeIntervalSince1970 * 1000 - request.updated_at > 120000 {
                                Button(model.afterRead == .recover(request.id) ? "정리하는 중" : "완료되지 않은 요청 정리") { model.press(.recover(request.id)) }.buttonStyle(.studio(.secondary)).disabled(model.busy || model.afterRead == .recover(request.id))
                            }
                        }.padding(.vertical, 8)
                    }
                    status
                    // Not below a send that needs attention or a card that waits for an answer: those must stay in view.
                    if textSize.isAccessibilitySize && AccountQuestion.startersFollowConversation(card: model.visibleInlineQuestion, requestStatus: model.cache.request?.status) { answerChoices }
                    Color.clear.frame(height: 1).id("sharedBottom")
                }.padding(.horizontal, 16).padding(.vertical, 20).frame(maxWidth: 672).frame(maxWidth: .infinity)
                    .background {
                        GeometryReader { content in
                            Color.clear.preference(key: ConversationTimelinePreference.self, value: ConversationTimelineLayout(
                                generation: timelineGeneration, conversation: model.selected, tail: model.cache.messages.last,
                                localRequestID: model.cache.request?.status == "local" ? model.cache.request?.id : nil,
                                content: content.frame(in: .named("conversationTimelineViewport")), viewportHeight: viewport.size.height))
                        }
                    }
            }.coordinateSpace(name: "conversationTimelineViewport")
                .scrollDismissesKeyboard(.interactively).accessibilityIdentifier("conversationTimeline")
                .onAppear {
                    // Cached account data can precede the first layout. A new
                    // appearance also fences a later account with the same IDs.
                    timelineGeneration = UUID(); timelineLayout = nil
                    timelineFollowing = true; timelineProgrammatic = false
                    timelineScrollPending = false
                }
                .onPreferenceChange(ConversationTimelinePreference.self) { layout in
                    if let layout { positionTimeline(layout, scroll: scroll) }
                }
                .simultaneousGesture(DragGesture().updating($timelineDragging) { _, dragging, _ in
                    dragging = true
                }.onChanged { _ in
                    timelineProgrammatic = false; timelineFollowing = false
                }.onEnded { _ in
                    timelineFollowing = timelineLayout?.atLatest == true
                })
                .overlay(alignment: .bottomTrailing) {
                    if !startsWithQuestion, !timelineFollowing, timelineLayout?.atLatest == false {
                        Button { latestTimeline(scroll, animated: true) } label: {
                            Label("최신 메시지", systemImage: "arrow.down")
                        }.buttonStyle(.studio(.secondary)).accessibilityLabel("최신 메시지로")
                            .padding(.trailing, 16).padding(.bottom, 12).accessibilityIdentifier("conversationLatest")
                    }
                }
        }
        }
    }
    /// The person's confirmed answers or skips, drawn as user bubbles where the card was.
    private func questionBubbles(after anchor: String?) -> some View {
        let messageIDs = Set(model.cache.messages.map(\.id))
        let answers = model.questionAnswers.filter { answer in
            answer.conversation == model.selected && (anchor.map { answer.anchor == $0 } ?? !messageIDs.contains(answer.anchor))
        }
        return ForEach(answers) { answer in
            HStack {
                Spacer(minLength: 32)
                Text(answer.text).textSelection(.enabled).lineSpacing(4)
                    .padding(.horizontal, 16).padding(.vertical, 12)
                    .background(StudioToken.raised, in: CutShape(cut: StudioToken.cutMessage))
                    .accessibilityIdentifier("questionAnswer-" + answer.key)
                    .accessibilityLabel("내 메시지. \(answer.text)")
            }
        }
    }
    private func latestTimeline(_ scroll: ScrollViewProxy, animated: Bool = false) {
        timelineFollowing = true
        guard !timelineDragging, timelineLayout?.atLatest != true else {
            timelineProgrammatic = false
            return
        }
        guard !timelineScrollPending else { return }
        timelineScrollPending = true
        let generation = timelineGeneration, conversation = model.selected
        // Geometry preferences are delivered during layout. Coalesce requests
        // until the next turn instead of recursively scrolling from layout.
        DispatchQueue.main.async {
            guard generation == timelineGeneration else { return }
            timelineScrollPending = false
            guard conversation == model.selected else {
                if timelineFollowing { latestTimeline(scroll) }
                return
            }
            guard timelineFollowing, !timelineDragging, timelineLayout?.atLatest != true else { return }
            timelineProgrammatic = true
            var reduced = reduceMotion
#if DEBUG
            reduced = reduced || (NativeJourneyFixture.enabled && ProcessInfo.processInfo.arguments.contains("--journey-reduce-motion"))
#endif
            withAnimation(animated && !reduced ? .easeOut(duration: 0.2) : nil) {
                scroll.scrollTo("sharedBottom", anchor: .bottom)
            }
        }
    }
    /// Only the opening question is there. A question card or its answer stands below it without being a message:
    /// then the end is followed and offered as always.
    private var startsWithQuestion: Bool {
        model.isReflection && model.cache.messages.isEmpty && model.cache.request == nil && model.visibleInlineQuestion == nil
            && !model.questionAnswers.contains { $0.conversation == model.selected }
    }
    private func positionTimeline(_ next: ConversationTimelineLayout, scroll: ScrollViewProxy) {
        guard next.generation == timelineGeneration, next.conversation == model.selected,
              next.viewportHeight > 0, next.content.height > 0 else { return }
        let old = timelineLayout
        let changedConversation = old == nil || old?.generation != next.generation || old?.conversation != next.conversation
        let sent = next.localRequestID != nil && old?.localRequestID != next.localRequestID
        func anchor(_ layout: ConversationTimelineLayout) -> ConversationAnchor {
            ConversationAnchor(conversation: layout.conversation, messages: layout.tail.map { [$0] } ?? [])
        }
        let newTail = ConversationPosition.hasNewTail(previous: old.map(anchor), next: anchor(next))
        let changedContent = old.map {
            newTail || $0.tail != next.tail || abs($0.content.height - next.content.height) > 0.5 || abs($0.viewportHeight - next.viewportHeight) > 0.5
        } ?? true
        let moved = old.map { abs($0.content.minY - next.content.minY) > 0.5 } ?? false
        guard changedConversation || sent || changedContent || moved || old?.atLatest != next.atLatest else { return }
        timelineLayout = next
        // A conversation without messages starts at its question, also when the page is longer than the screen.
        guard !startsWithQuestion else { return }
        guard !timelineDragging else { return }
        let decision = ConversationPosition.decide(previous: old.map(anchor), next: anchor(next), reading: !timelineFollowing, ownSend: sent)
        if changedConversation || (sent && decision == .showLatest) { latestTimeline(scroll); return }
        let after = ConversationPosition.afterLayout(
            .init(following: timelineFollowing, programmatic: timelineProgrammatic, scrollPending: timelineScrollPending),
            moved: moved, contentChanged: changedContent, atLatest: next.atLatest)
        timelineFollowing = after.state.following; timelineProgrammatic = after.state.programmatic
        if after.showLatest { latestTimeline(scroll) }
    }
    /// Above the message box. With the accessibility text sizes they scroll with the conversation instead,
    /// because the fixed part of the screen would push the question away.
    @ViewBuilder private var answerChoices: some View {
        if !voice.isActive && !focused && model.draftText.isEmpty {
            if model.cache.messages.isEmpty {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(alignment: .top, spacing: 8) {
                        ForEach(Array(model.starterQuestions.enumerated()), id: \.element) { index, question in
                            AtMost(width: choiceWidth) { Button(question) { insert(question) } }
                                .accessibilityIdentifier("emptyStartQuestion\(index)")
                        }
                    }.buttonStyle(.studio(.choice))
                }
                .contentMargins(.horizontal, 16, for: .scrollContent).padding(.horizontal, -16)
                .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { choiceWidth = max(StudioToken.touchTarget, $0 * 0.72) }
                .accessibilityIdentifier("emptyStartQuestions")
                .disabled(!model.canEditDraft)
                .onAppear { model.markEmptyStartPresented() }
                .onDisappear { model.finishEmptyStartPresentation() }
            } else {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(alignment: .top, spacing: 8) {
                        Button("다른 질문") { insert("다른 관점에서 생각할 수 있는 질문을 해 주세요.") }
                        Button("작게 해보기") { insert("내가 원하는 변화를 확인할 수 있는 가장 작은 실험을 함께 정해 주세요.") }
                    }.buttonStyle(.studio(.choice))
                }.contentMargins(.horizontal, 16, for: .scrollContent).padding(.horizontal, -16).disabled(!model.canEditDraft)
            }
        }
    }
    private var composer: some View {
        VStack(alignment: .leading, spacing: 10) {
            if model.pendingGuestDraft != nil && model.signedIn {
                HStack(alignment: .top) {
                    Text("로그인 전에 쓴 글도 이 기기에 남아 있어요.").font(.subheadline).foregroundStyle(StudioToken.secondaryText)
                    Spacer()
                    Button("가져오기") { voice.stop(); if model.restoreGuestDraft() { focused = true } }.buttonStyle(.studio(.secondary))
                        .disabled(!model.canRestoreGuestDraft).accessibilityIdentifier("restoreGuestDraft")
                }
            }
            if !textSize.isAccessibilitySize { answerChoices }
            if model.cache.messageEdit != nil {
                HStack {
                    Text("보낸 메시지 수정 중").font(.subheadline).foregroundStyle(StudioToken.secondaryText)
                    Spacer()
                    Button("수정 취소") { voice.stop(); model.press(.cancelEdit); focused = true }.buttonStyle(.studio(.quiet))
                        .disabled(model.busy || model.afterRead == .cancelEdit).accessibilityIdentifier("cancelMessageEdit")
                }
            }
            VStack(alignment: .leading, spacing: 8) {
                TextField("메시지를 입력하세요", text: Binding(get: { model.draftText }, set: { model.editDraft($0) }), prompt: Text(textSize.isAccessibilitySize ? "메시지 입력" : "메시지를 입력하세요").foregroundStyle(StudioToken.secondaryText), axis: .vertical)
                    .font(.body).lineLimit(1...(textSize.isAccessibilitySize ? 2 : 5)).padding(.horizontal, 4).padding(.top, 4)
                    .focused($focused).disabled(voice.isCapturing || !model.canEditDraft).accessibilityIdentifier("sharedInput")
                    .accessibilityLabel("메시지")
#if DEBUG
                    .onChange(of: focused) { _, now in NativeJourneyFixture.focusChanged(now) }
#endif
                if let notice = SharedRequest.lengthNotice(for: model.draftText) {
                    Text(notice).font(.subheadline).foregroundStyle(StudioToken.destructive).fixedSize(horizontal: false, vertical: true)
                        .padding(.horizontal, 4).accessibilityIdentifier("draftLengthNotice")
                }
                HStack(spacing: 4) {
                    if voice.isActive {
                        voiceControls
                    } else {
                        if model.signedIn {
                            Button { focused = false; observationImport = ObservationImportPresentation.make(draft: model.draftText) } label: {
                                Image(systemName: "photo.on.rectangle").font(.system(size: 20)).frame(width: 44, height: 44)
                                    .contentShape(Rectangle())
                            }.accessibilityLabel("관찰 가져오기").accessibilityIdentifier("observationImportEntry")
                        }
                        Button { beginVoice(.dictation) } label: {
                            Image(systemName: "mic").font(.system(size: 20)).frame(width: 44, height: 44)
                                .contentShape(Rectangle())
                        }
                            .disabled(!model.canEditDraft || model.busy).accessibilityLabel("말로 적기").accessibilityIdentifier("sharedDictate")
                        Button { if model.signedIn { beginVoice(.conversation) } else { startLogin() } } label: {
                            Image(systemName: "waveform").font(.system(size: 20)).frame(width: 44, height: 44)
                                .contentShape(Rectangle())
                        }.accessibilityLabel(model.signedIn ? "음성 대화" : "로그인하고 음성 대화")
                            .accessibilityIdentifier("sharedVoice")
                            .disabled(model.signedIn ? !model.canSend || !model.draftText.isEmpty : model.busy || !model.accountStorageReady)
                        Spacer(minLength: 0)
                        if model.signedIn {
                            Button { journeySendAction(); focused = false; voice.stop(); sendWithConsent() } label: {
                                Image(systemName: "arrow.up").font(.body.weight(.bold)).dynamicTypeSize(...DynamicTypeSize.xxxLarge)
                            }.buttonStyle(.studio(.primary, icon: true)).disabled(!model.canSend || (try? SharedRequest.checkedText(model.draftText)) == nil)
                                .accessibilityLabel("대화 보내기").accessibilityIdentifier("sharedSend")
                        } else if model.busy {
                            ProgressView().padding(.horizontal, 8)
                            Button("취소") { model.cancelLogin() }.buttonStyle(.studio(.quiet)).accessibilityLabel("로그인 취소").accessibilityIdentifier("accountCancel")
                        } else {
                            Button { startLogin() } label: {
                                Text("로그인")
                            }
                                .buttonStyle(.studio(.primary))
                                .disabled(!model.accountStorageReady).accessibilityLabel("로그인하고 대화하기").accessibilityIdentifier("linkDesktop")
                        }
                    }
                }.buttonStyle(.plain)
            }.padding(12).background {
                RoundedRectangle(cornerRadius: StudioToken.corner).fill(StudioToken.panel)
                    .strokeBorder(colorScheme == .dark ? Color.clear : StudioToken.outline, lineWidth: 1.5)
            }
            if !model.signedIn {
                Group {
                if !focused || model.busy {
                    Text(model.busy ? (model.loginStatus.isEmpty ? "로그인을 마무리하고 있어요. 쓴 글은 남아 있어요." : model.loginStatus) : "먼저 적어도 좋아요. 로그인 후 직접 보내면 AI가 답해요.")
                        .font(.subheadline).foregroundStyle(StudioToken.secondaryText).fixedSize(horizontal: false, vertical: true)
                }
                // The disclosure is visible before editing; while the keyboard
                // is up it remains in Settings, leaving space for the thought.
                if !focused {
                    Button { voice.stop(); focused = false; showPrivacy = true } label: {
                        Text("보낸 대화는 계정에 저장되고 AI에 전달돼요. 자세히").font(.subheadline).foregroundStyle(StudioToken.secondaryText).multilineTextAlignment(.leading).fixedSize(horizontal: false, vertical: true)
                            .frame(minHeight: StudioToken.touchTarget).contentShape(Rectangle())
                    }.buttonStyle(.plain).accessibilityIdentifier("conversationPrivacy")
                }
                // These lines do not scroll: they stop growing here, so that they are never cut off and leave room for the question.
                }.dynamicTypeSize(...DynamicTypeSize.accessibility1)
            }
            if let phase = voice.sessionLabel {
                Text(phase).font(.subheadline.weight(.semibold)).accessibilityIdentifier("sharedVoicePhase")
            }
            if !voice.pendingConfirmation.isEmpty {
                // The speaker of this question is unknown: nothing is sent until the person confirms it.
                HStack {
                    Text(voice.pendingConfirmation).font(.callout).accessibilityIdentifier("sharedVoiceConfirmationText")
                    Spacer()
                    Button("확인") { voice.confirmPendingSpeech() }.buttonStyle(.studio(.secondary))
                        .accessibilityLabel("내가 한 말 확인하고 보내기").accessibilityIdentifier("sharedVoiceConfirm")
                }
            }
            if !voice.status.isEmpty { Text(voice.status).font(.subheadline).foregroundStyle(StudioToken.secondaryText).accessibilityIdentifier("sharedVoiceStatus") }
#if DEBUG
            if NativeJourneyFixture.enabled {
                // The text VoiceController is reading now; empty when nothing is read.
                journeyDiagnostic("sharedReadingText", label: "Reading text", value: voice.readingText)
            }
            if NativeJourneyFixture.voiceV1 {
                journeyDiagnostic("nativeVoiceV1State", label: "Voice V1 state", value: voice.fixtureV1Diagnostics)
            }
#endif
            if reviewRecording { Text("원음은 최대 30초만 메모리에 담아요. 파일이나 서버에 저장하지 않으며 화면을 나가거나 다음 녹음을 시작하면 지워요.").font(.subheadline).foregroundStyle(StudioToken.secondaryText) }
            if voice.canReplayOwnVoice {
                HStack {
                    Button("내 목소리 다시 듣기") { voice.replayOwnVoice() }.buttonStyle(.studio(.quiet)).disabled(voice.isActive)
                    Spacer(); Button("녹음 지우기") { voice.stop() }.buttonStyle(.studio(.quiet))
                }
            }
        }.padding(.horizontal, 16).padding(.top, 8).padding(.bottom, 8)
            .frame(maxWidth: 672).frame(maxWidth: .infinity).background(StudioToken.canvas)
    }
    /// What the voice does now and how to end it. With large text the buttons get a line of their own: "멈춤" must stay one word.
    private var voiceControls: some View {
        let row = textSize.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading, spacing: 4)) : AnyLayout(HStackLayout(spacing: 4))
        return row {
            Label(voice.activityLabel, systemImage: voice.isCapturing ? "waveform" : "speaker.wave.2").font(.callout).frame(maxWidth: .infinity, alignment: .leading)
            HStack(spacing: 4) {
                if voice.turn.mode == .conversation {
                    Button("음소거") { voice.mute() }.buttonStyle(.studio(.quiet)).accessibilityLabel("음성 음소거").accessibilityIdentifier("sharedVoiceMute")
                }
                Button("멈춤") { voice.stop() }.buttonStyle(.studio(.secondary)).accessibilityLabel("음성 멈춤").accessibilityIdentifier("sharedVoiceStop")
            }.fixedSize()
        }.dynamicTypeSize(...DynamicTypeSize.accessibility1)
    }
    private var contextSheet: some View {
        NavigationStack {
            Form {
                Section {
                    Text("내가 알려주고 싶은 것만 적어요. AI가 성격이나 능력을 판정하는 프로필이 아니에요. 언제든 고치거나 비워 둘 수 있어요.")
                    Text("지금은 이 기기에 저장해요. ‘대화에 공유할 글 만들기’를 누른 뒤 직접 보내면 컴퓨터와 같은 대화에 남고 다음 질문의 맥락이 돼요.").font(.footnote).foregroundStyle(.secondary)
                }
                contextField("goal", title: "무엇이 달라지면 좋을까요?")
                contextField("audience", title: "누구의 어떤 불편을 보았나요?")
                contextField("experience", title: "어디까지 해 봤고 무엇이 어려운가요?")
                contextField("style", title: "예시, 짧은 질문, 천천히 설명 중 무엇이 편한가요?")
                Section {
                    Button("대화에 공유할 글 만들기") { if model.shareContextDraft() { showContext = false; focused = true } }
                    Text("만들 준비가 되면 컴퓨터의 기존 HP Studio에서 ‘나의 질문’을 열고 ‘만들기로 이어가기’를 선택하세요. 확인한 의도만 새 제작 작업의 초안으로 옮겨요. 보내기와 파일 변경·배포 확인은 컴퓨터에서 해요.").font(.footnote).foregroundStyle(.secondary)
                }
                // The form covers the conversation, so it says itself what went wrong.
                status(besideResend: false)
            }.accessibilityIdentifier("conversationContextForm")
#if DEBUG
                .accessibilityValue(NativeJourneyFixture.enabled ? String(model.contextErrorRefreshes) : "")
#endif
                .navigationTitle("내 상황과 의도").navigationBarTitleDisplayMode(.inline).toolbar { Button("닫기") { showContext = false } }
#if DEBUG
            .onAppear { TeamEntryFixture.deliverContextPush() }
#endif
        }
    }
    private func contextField(_ key: String, title: String) -> some View {
        Section(title) {
            TextField("비워 두어도 괜찮아요", text: Binding(get: { model.cache.context?[key] ?? "" }, set: { model.editContext(key, value: $0) }), axis: .vertical).lineLimit(2...5).accessibilityIdentifier("context-" + key)
        }
    }
    /// "다시 보내기" is on the screen: it leads, directly under what happened, and the other actions step back.
    private var offersResend: Bool {
        guard model.signedIn, model.selected != nil, let request = model.cache.request else { return false }
        return model.isReflection ? (request.status == "local" && !model.sendingCurrentRequest) || request.status == "failed" : request.status == "local"
    }
    /// What went wrong around the one button that helps; without a message only the button.
    @ViewBuilder private func problem<Action: View>(@ViewBuilder action: () -> Action) -> some View {
        if let error = model.error { StudioNotice(text: error, identifier: "sharedError", action: action) } else { action() }
    }
    private func checkAgain(besideResend: Bool) -> some View {
        Button { voice.stop(); model.checkAgain() } label: {
            Label("대화 다시 확인", systemImage: "arrow.clockwise")
        }
        .buttonStyle(.studio(besideResend ? .quiet : .secondary)).padding(.leading, besideResend ? -10 : 0).disabled(model.busy)
        .accessibilityIdentifier("retryConversationSync")
    }
    private var status: some View { status(besideResend: offersResend) }
    /// `besideResend`: "다시 보내기" stands on the same screen and already carries what went wrong.
    @ViewBuilder private func status(besideResend: Bool) -> some View {
        #if DEBUG
        if model.signedIn && NativeJourneyFixture.approvalPushEnabled {
            Button("Register for test notifications") {
                Task { await NativeJourneyFixture.startApprovalPushRegistration(model.push.controller) }
            }.buttonStyle(.bordered).accessibilityIdentifier("approvalPushFixtureRegister")
        }
        #endif
        if model.loggingOut { ProgressView("계정 확인을 마치고 로그아웃하는 중이에요.").font(.subheadline).accessibilityIdentifier("sharedLoggingOut") }
        // A quiet periodic read (no sync progress) keeps this button in place and on: a press
        // during the read shows progress and is done after it. Removing it moved every row above it by its height each poll, so a
        // tap meant for "다시 보내기" could land on "답변 중지" (#4432, run 45011755448).
        if model.signedIn && model.error != nil && !model.showsSyncProgress && !model.loggingOut {
            if besideResend { checkAgain(besideResend: true) } else { problem { checkAgain(besideResend: false) } }
        } else if !besideResend, model.error != nil {
            problem { EmptyView() }
        }
        if !model.notice.isEmpty { Text(model.notice).font(.subheadline).foregroundStyle(StudioToken.secondaryText).accessibilityIdentifier("sharedStatus") }
    }
#if DEBUG
    // Overlay diagnostics never participate in transcript/composer measurement.
    // Explicit AX values retain the same machine-readable seam without drawing
    // JSON or appearance words in native screenshots. Release has no overlay.
    @ViewBuilder private var journeyDiagnostics: some View {
        if NativeJourneyFixture.enabled && !ProcessInfo.processInfo.arguments.contains("--journey-no-diagnostics") {
            VStack(spacing: 0) {
                if NativeJourneyFixture.inlineQuestions {
                    if model.signedIn {
                        Button("질문 도착") { NativeJourneyFixture.questionEvent("arrive"); model.refresh() }.accessibilityIdentifier("questionFixtureArrive")
                        Button("다른 대화 질문") { model.arriveQuestionElsewhere() }.accessibilityIdentifier("questionFixtureArriveElsewhere")
                    }
                    TimelineView(.periodic(from: .now, by: 0.2)) { _ in
                        journeyDiagnostic("inlineQuestionTrace", label: "Question fixture trace", value: model.inlineQuestionTrace)
                    }
                }
                if model.signedIn && TeamEntryFixture.pushEnabled { Button("검증 알림") { TeamEntryFixture.deliverPush() }.font(.caption2).accessibilityIdentifier("teamPushFixtureOpen") }
                if NativeJourneyFixture.responseStop || NativeJourneyFixture.logoutSync || NativeJourneyFixture.syncRecovery || NativeJourneyFixture.periodicVoice || NativeJourneyFixture.queuedVoice || NativeJourneyFixture.pendingPush || NativeJourneyFixture.approvalPushEnabled || NativeJourneyFixture.accessDenied || NativeJourneyFixture.retryHistory || NativeJourneyFixture.guestHistory || NativeJourneyFixture.pendingAnswer {
                    // Observe a genuinely in-flight transport without changing
                    // production state or occupying transcript layout.
                    TimelineView(.periodic(from: .now, by: 0.1)) { _ in
                        journeyDiagnostic("nativeJourneyTrace", label: "Native journey trace", value: NativeJourneyFixture.trace)
                    }
                } else {
                    journeyDiagnostic("nativeJourneyTrace", label: "Native journey trace", value: NativeJourneyFixture.trace)
                }
                journeyDiagnostic("nativeVoiceTimeline", label: "Voice transition trace", value: voice.timeline.export)
                journeyDiagnostic("nativeJourneyAppearance", label: "Native journey appearance", value: colorScheme == .dark ? "dark" : "light")
                // The conversation draws no sync progress since #4384; Settings and the sync retry
                // button still read this state, so journeys assert it here (#4432).
                journeyDiagnostic("nativeJourneySyncProgress", label: "Sync progress", value: model.showsSyncProgress ? "shown" : "hidden")
                if NativeJourneyFixture.longHistory {
                    journeyDiagnostic("nativeJourneyLoadedRevision", label: "Applied history revision", value: String(model.cache.cursor))
                }
                if NativeJourneyFixture.logoutSync {
                    journeyDiagnostic("nativeJourneyPendingRequestID", label: "Retained request identity", value: model.cache.request?.id ?? "")
                }
            }
        }
    }
    private func journeyDiagnostic(_ id: String, label: String, value: String) -> some View {
        Color.clear.frame(width: 1, height: 1).accessibilityElement(children: .ignore)
            .accessibilityLabel(label).accessibilityValue(value).accessibilityIdentifier(id)
    }
#endif
    /// The menu item and the VoiceOver action both copy the source text (line breaks and Markdown kept).
    /// The clipboard is local: no request, no feedback form.
    private func copyReply(_ content: String) { UIPasteboard.general.string = content }
    /// Reads only this reply aloud. The draft and send state are not touched, nothing is sent and
    /// the microphone stays off.
    private func readAloud(_ content: String) {
        voiceRequestID = nil; voiceCompletionWaitStarted = nil
        voice.readAloud(String(CoachReplyFormatter.format(content).characters), projectID: model.selected ?? "local-first-thought")
    }
    private func startLogin() {
#if DEBUG
        // Tap → voice.stop → busy → signed in, as uptime marks (#4432 F23). Diagnostics only.
        NativeJourneyFixture.signInTap()
#endif
        voice.stop()
#if DEBUG
        NativeJourneyFixture.signInVoiceStopped()
#endif
        focused = false; model.login()
    }
    /// #4432 F25: records that the Send action ran, with the draft it saw. A disabled Send runs no action,
    /// so a tap on a disabled Send leaves no record. A no-op outside DEBUG.
    private func journeySendAction() {
#if DEBUG
        NativeJourneyFixture.sendAction(length: model.draftText.count, canSend: model.canSend)
#endif
    }
    private func insert(_ text: String) { voice.stop(); focused = true; guard model.draftText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { model.error = "작성 중인 글을 남겨 두었어요. 먼저 보내거나 고쳐 주세요."; return }; model.editDraft(text) }
    private func beginVoice(_ mode: VoiceTurn.Mode) {
#if DEBUG
        NativeJourneyFixture.voiceStartAttempt(mode: mode == .conversation ? "conversation" : "dictation",
                                              hasSelection: model.selected != nil, canSend: model.canSend,
                                              draftEmpty: model.draftText.isEmpty)
#endif
        guard model.canEditDraft else { return }
        guard mode != .conversation || (model.canSend && model.draftText.isEmpty) else { return }
        let selection = model.selected, signedIn = model.signedIn
        let id = selection ?? "local-first-thought"
        focused = false; voiceRequestID = nil; voiceCompletionWaitStarted = nil
        voice.start(projectID: id, mode: mode, existingDraft: model.draftText, reviewRecording: reviewRecording, nextTurn: {
            guard phase == .active else { voice.stop(reason: .background); return }
            guard model.selected == selection, model.signedIn == signedIn else { voice.stop(reason: .scopeChanged); return }
            guard model.draftText.isEmpty else {
                voice.record(.draftPresent); voice.fail("입력 중인 글을 남겨 두었어요. 먼저 보내거나 정리한 뒤 음성 대화를 다시 시작해 주세요."); return
            }
            guard model.canSend else {
                voice.record(model.cache.request?.outstanding == true ? .requestOutstanding : .notReady)
                voice.fail("다음 말을 받을 준비가 되지 않았어요. 대화 상태를 확인한 뒤 음성 대화를 다시 시작해 주세요."); return
            }
            beginVoice(.conversation)
        }, transcript: { text in
            guard model.selected == selection, model.signedIn == signedIn else { return }
            model.editDraft(text)
        }, final: { text, mode in
            guard model.selected == selection, model.signedIn == signedIn else { return false }
            if mode == .dictation { return true }
            model.experience.controller?.record(.voiceFinal)
            // The session's request carries the confirmed name correction and what was actually heard.
            if model.draftText != text { model.editDraft(text) }
            guard model.canSend else { return false }
            guard aiConsentGranted else { showAIConsent = true; return false }
            model.send(); voiceRequestID = model.cache.request?.id; return model.cache.request?.outstanding == true
        })
    }
    private func reconcileVoiceReply() {
        guard voice.turn.phase == .waiting, let requestID = voiceRequestID, let id = model.selected else { return }
        let completedWaitExpired = voiceCompletionWaitStarted.map { Date().timeIntervalSince($0) >= 30 } ?? false
        switch ConversationVoiceReply.resolve(id: requestID, request: model.cache.request, messages: model.cache.messages, sending: model.sendingCurrentRequest, readAloud: speakAnswers, completedWaitExpired: completedWaitExpired) {
        case .waiting:
            // Desktop event and request reads are separate. Allow the next poll to deliver its answer.
            if model.cache.request?.status == "completed" && voiceCompletionWaitStarted == nil { voiceCompletionWaitStarted = Date() }
        case .speak(let text): voiceRequestID = nil; voice.reply(text, projectID: id)
        case .finished: voiceRequestID = nil; voice.completeReply()
        case .needsAttention:
            voiceRequestID = nil; voice.fail("음성 답변 기다리기를 멈췄어요. 보낸 말과 전송 상태를 대화에서 확인해 주세요.")
        }
    }
}
