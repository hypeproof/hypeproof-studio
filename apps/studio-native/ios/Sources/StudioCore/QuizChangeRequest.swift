import Foundation

/// What the connected host returns for a quiz change request.
public struct QuizChangeResponse: Equatable, Sendable {
    public let taskID: String
    public let version: String
    public init(taskID: String, version: String) {
        self.taskID = taskID
        self.version = version
    }
}

/// The host the phone sends quiz change requests to.
public protocol QuizChangeHost: AnyObject {
    func requestChange(taskID: String) async throws -> QuizChangeResponse
}

/// Phone-side entry point for changing the open quiz task. The task id never
/// changes; the shown version is exactly what the host returned for that task.
/// A host error, a rejection or an answer about another task leaves the
/// previously shown version in place and sets the error state. A request
/// already in flight is not sent twice.
@MainActor
public final class QuizChangeSession {
    public let currentTaskID: String
    public private(set) var shownVersion: String
    public private(set) var failed = false
    public private(set) var requesting = false
    private let host: QuizChangeHost

    public init(taskID: String, shownVersion: String, host: QuizChangeHost) {
        self.currentTaskID = taskID
        self.shownVersion = shownVersion
        self.host = host
    }

    public func requestChange() async {
        guard !requesting else { return }
        requesting = true
        defer { requesting = false }
        do {
            let response = try await host.requestChange(taskID: currentTaskID)
            guard response.taskID == currentTaskID, !response.version.isEmpty else { failed = true; return }
            shownVersion = response.version
            failed = false
        } catch {
            failed = true
        }
    }
}
