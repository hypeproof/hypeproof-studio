import SwiftUI

/// Saves each change request as a file before it is sent; a failed write means no receipt and no send.
final class QuizRequestFileStore: LocalRequestStore {
    private let directory: URL
    init(directory: URL = FileManager.default.temporaryDirectory.appendingPathComponent("quiz-change-requests", isDirectory: true)) {
        self.directory = directory
    }
    func write(_ request: LocalRequest) throws {
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        try Data(request.body.utf8).write(to: directory.appendingPathComponent(request.id + ".request"), options: .atomic)
    }
    func setState(_ state: LocalRequestState, for id: String) {
        try? Data(LocalRequestText.status(state).utf8).write(to: directory.appendingPathComponent(id + ".state"), options: .atomic)
    }
}

/// Sends the request through the real QuizChangeSession and reports what that session decided.
@MainActor final class QuizSessionRequestHost: LocalRequestHost {
    private let session: QuizChangeSession
    private let seen: LocalHostObservations
    init(session: QuizChangeSession, observations: LocalHostObservations) { self.session = session; seen = observations }
    func send(_ request: LocalRequest) async -> LocalHostSendResult {
        await session.requestChange()
        return session.failed ? .rejected(reason: session.failureReason ?? "request failed") : .accepted
    }
    func status(requestID: String) async -> LocalHostStatus {
        session.failed ? .rejected(reason: session.failureReason ?? "request failed") : .applied
    }
    func observations() async -> LocalHostObservations { seen }
}

/// Presentation of the open quiz task: the real QuizChangeSession decides what is shown,
/// and LocalRequestFlow saves, sends and checks each request.
@MainActor final class QuizTaskPresentation: ObservableObject {
    @Published private(set) var taskID: String
    @Published private(set) var shownVersion: String
    @Published private(set) var failed = false
    @Published private(set) var requesting = false
    @Published private(set) var statusWords: [String] = []
    @Published private(set) var failureReason: String?
    @Published private(set) var observationLines: [String] = []
    private let session: QuizChangeSession
    private let flow: LocalRequestFlow

    init(taskID: String, shownVersion: String, host: QuizChangeHost, observations: LocalHostObservations = LocalHostObservations(), store: LocalRequestStore = QuizRequestFileStore()) {
        session = QuizChangeSession(taskID: taskID, shownVersion: shownVersion, host: host)
        flow = LocalRequestFlow(store: store, host: QuizSessionRequestHost(session: session, observations: observations))
        self.taskID = taskID
        self.shownVersion = shownVersion
    }

    func requestChange() {
        guard !requesting else { return }
        requesting = true
        statusWords = []
        failureReason = nil
        let request = LocalRequest(id: UUID().uuidString, hostName: "선택한 컴퓨터", body: taskID)
        Task {
            let outcome = await flow.submit(request) { [self] state in statusWords.append(LocalRequestText.status(state)) }
            taskID = session.currentTaskID
            shownVersion = session.shownVersion
            failed = session.failed
            if case .failed(let reason) = outcome.state { failureReason = reason }
            observationLines = outcome.report.lines
            requesting = false
        }
    }
}

struct QuizTaskView: View {
    @ObservedObject var model: QuizTaskPresentation
    let onClose: () -> Void

    var body: some View {
        NavigationStack {
            List {
                Section("열린 과제") {
                    Text(model.taskID).accessibilityIdentifier("quizTaskID")
                    Text(model.shownVersion).accessibilityIdentifier("quizShownVersion")
                }
                if model.failed {
                    Text("변경 요청을 처리하지 못했어요. 지금 보이는 버전은 그대로예요. 다시 시도해 주세요.")
                        .accessibilityIdentifier("quizChangeError")
                }
                if let status = model.statusWords.last {
                    Section("요청 상태") {
                        Text(status).accessibilityIdentifier("quizRequestStatus")
                        Text(model.statusWords.joined(separator: " → ")).font(.caption)
                            .accessibilityIdentifier("quizRequestTrail")
                    }
                }
                if let reason = model.failureReason {
                    Text("도달 불가 이유: " + reason).accessibilityIdentifier("quizUnreachableReason")
                }
                if model.observationLines.count == 3 {
                    Section("관찰") {
                        Text(model.observationLines[0]).accessibilityIdentifier("quizObservationSource")
                        Text(model.observationLines[1]).accessibilityIdentifier("quizObservationIntegration")
                        Text(model.observationLines[2]).accessibilityIdentifier("quizObservationInstalledHost")
                    }
                }
                Section {
                    Button("변경 요청") { model.requestChange() }
                        .frame(minHeight: 44)
                        .disabled(model.requesting)
                        .accessibilityIdentifier("quizChangeRequestButton")
                }
            }
            .navigationTitle("퀴즈 과제")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("닫기") { onClose() }.accessibilityIdentifier("quizTaskClose")
                }
            }
        }
    }
}
