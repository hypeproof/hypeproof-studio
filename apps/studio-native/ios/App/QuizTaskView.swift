import SwiftUI

/// Presentation of the open quiz task: the real QuizChangeSession decides what is shown.
@MainActor final class QuizTaskPresentation: ObservableObject {
    @Published private(set) var taskID: String
    @Published private(set) var shownVersion: String
    @Published private(set) var failed = false
    @Published private(set) var requesting = false
    private let session: QuizChangeSession

    init(taskID: String, shownVersion: String, host: QuizChangeHost) {
        session = QuizChangeSession(taskID: taskID, shownVersion: shownVersion, host: host)
        self.taskID = taskID
        self.shownVersion = shownVersion
    }

    func requestChange() {
        guard !requesting else { return }
        requesting = true
        Task {
            await session.requestChange()
            taskID = session.currentTaskID
            shownVersion = session.shownVersion
            failed = session.failed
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
