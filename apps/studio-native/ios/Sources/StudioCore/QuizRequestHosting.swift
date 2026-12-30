import Foundation

/// Saves each change request as a file before it is sent; a failed write means no receipt and no send.
/// Files live under Application Support, which iOS does not clear the way it clears the temporary folder.
public final class QuizRequestFileStore: LocalRequestStore {
    public static var defaultDirectory: URL {
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
            ?? URL(fileURLWithPath: NSHomeDirectory(), isDirectory: true).appendingPathComponent("Library/Application Support", isDirectory: true)
        return base.appendingPathComponent("quiz-change-requests", isDirectory: true)
    }

    public let directory: URL
    public init(directory: URL = QuizRequestFileStore.defaultDirectory) {
        self.directory = directory
    }

    public func requestFileURL(for id: String) -> URL { directory.appendingPathComponent(id + ".request") }
    public func stateFileURL(for id: String) -> URL { directory.appendingPathComponent(id + ".state") }

    public func write(_ request: LocalRequest) throws {
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        try Data(request.body.utf8).write(to: requestFileURL(for: request.id), options: .atomic)
    }

    public func setState(_ state: LocalRequestState, for id: String) throws {
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        try Data(LocalRequestText.status(state).utf8).write(to: stateFileURL(for: id), options: .atomic)
    }
}

/// Sends the request through the real QuizChangeSession and, when asked for the status,
/// asks the host again for the request id instead of repeating the session's own state.
@MainActor
public final class QuizSessionRequestHost: LocalRequestHost {
    private let session: QuizChangeSession
    private let seen: LocalHostObservations
    public init(session: QuizChangeSession, observations: LocalHostObservations) { self.session = session; seen = observations }
    public func send(_ request: LocalRequest) async -> LocalHostSendResult {
        await session.requestChange()
        return session.failed ? .rejected(reason: session.failureReason ?? "request failed") : .accepted
    }
    public func status(requestID: String) async -> LocalHostStatus {
        await session.recheck(requestID: requestID)
    }
    public func observations() async -> LocalHostObservations { seen }
}
