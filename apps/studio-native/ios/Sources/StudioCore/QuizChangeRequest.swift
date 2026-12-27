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
    /// Asks the host again what became of the request with this id.
    func changeStatus(requestID: String) async -> LocalHostStatus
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
    /// Why the last request failed, when the host said so (a `QuizChangeRejected`).
    public private(set) var failureReason: String?
    public private(set) var requesting = false
    private let host: QuizChangeHost

    public init(taskID: String, shownVersion: String, host: QuizChangeHost) {
        self.currentTaskID = taskID
        self.shownVersion = shownVersion
        self.host = host
    }

    /// Asks the host again about a request by id; the answer is the host's, not this session's state.
    public func recheck(requestID: String) async -> LocalHostStatus {
        await host.changeStatus(requestID: requestID)
    }

    public func requestChange() async {
        guard !requesting else { return }
        requesting = true
        defer { requesting = false }
        do {
            let response = try await host.requestChange(taskID: currentTaskID)
            guard response.taskID == currentTaskID, !response.version.isEmpty else {
                failed = true; failureReason = "unexpected answer"; return
            }
            shownVersion = response.version
            failed = false
            failureReason = nil
        } catch {
            failed = true
            failureReason = (error as? QuizChangeRejected)?.reason ?? "request failed"
        }
    }
}

/// A host's refusal of a quiz change request, with the reason it gave.
public struct QuizChangeRejected: Error, Equatable {
    public let reason: String
    public init(reason: String) { self.reason = reason }
}

// MARK: - Saving, sending and checking a request on the selected local computer

public struct LocalRequest: Equatable, Sendable {
    public let id: String
    public let hostName: String
    public let body: String
    public init(id: String, hostName: String, body: String) { self.id = id; self.hostName = hostName; self.body = body }
}

/// Given only after the request is durably saved.
public struct LocalRequestReceipt: Equatable, Sendable { public let requestID: String }

public enum LocalRequestState: Equatable, Sendable {
    case notStored, stored, checking, done
    case failed(reason: String)
}

public enum LocalHostSendResult: Equatable, Sendable {
    case accepted, unknown
    case rejected(reason: String)
    case unreachable(reason: String)
}

public enum LocalHostStatus: Equatable, Sendable {
    case applied, unknown
    case rejected(reason: String)
}

/// What was seen on each of the three evidence lines; nil means nothing was observed.
public struct LocalHostObservations: Equatable, Sendable {
    public var source: String?
    public var integration: String?
    public var installedHost: String?
    public init(source: String? = nil, integration: String? = nil, installedHost: String? = nil) {
        self.source = source; self.integration = integration; self.installedHost = installedHost
    }
}

public protocol LocalRequestStore: AnyObject {
    func write(_ request: LocalRequest) throws
    /// A failed state write is reported, never swallowed.
    func setState(_ state: LocalRequestState, for id: String) throws
}

public protocol LocalRequestHost: AnyObject {
    func send(_ request: LocalRequest) async -> LocalHostSendResult
    func status(requestID: String) async -> LocalHostStatus
    func observations() async -> LocalHostObservations
}

public enum LocalRequestText {
    public static func status(_ state: LocalRequestState) -> String {
        switch state {
        case .notStored: return "저장되지 않음"
        case .stored: return "저장됨"
        case .checking: return "확인 중"
        case .done: return "완료"
        case .failed(let reason): return "실패: " + reason
        }
    }
}

public struct EvidenceEntry: Equatable, Sendable {
    public let name: String
    public let text: String
}

/// Source, local Service-host integration and installed host/mobile, kept as three lines.
public struct EvidenceReport: Equatable, Sendable {
    public let entries: [EvidenceEntry]
    public var lines: [String] { entries.map { $0.name + ": " + $0.text } }

    public static func make(source: String?, integration: String?, installedHost: String?) -> EvidenceReport {
        EvidenceReport(entries: [
            EvidenceEntry(name: "소스", text: source ?? "관찰 없음"),
            EvidenceEntry(name: "로컬 Service-host 통합", text: integration ?? "관찰 없음"),
            EvidenceEntry(name: "설치 호스트/모바일", text: installedHost ?? "관찰 없음"),
        ])
    }
}

public struct LocalRequestOutcome: Equatable, Sendable {
    public let state: LocalRequestState
    public let receipts: [LocalRequestReceipt]
    public let report: EvidenceReport
}

/// Saves first, then sends, then checks. There is no paid or cloud path to fall back to.
public final class LocalRequestFlow {
    private let store: LocalRequestStore
    private let host: LocalRequestHost

    public init(store: LocalRequestStore, host: LocalRequestHost) { self.store = store; self.host = host }

    public func submit(_ request: LocalRequest, onState: (LocalRequestState) -> Void = { _ in }) async -> LocalRequestOutcome {
        do { try store.write(request) } catch {
            onState(.notStored)
            return LocalRequestOutcome(state: .notStored, receipts: [], report: EvidenceReport.make(source: nil, integration: nil, installedHost: nil))
        }
        let receipts = [LocalRequestReceipt(requestID: request.id)]
        func move(_ state: LocalRequestState) throws { try store.setState(state, for: request.id); onState(state) }
        func stateWriteFailed(_ error: Error) async -> LocalRequestOutcome {
            let text = (error as NSError).localizedDescription
            let failed = LocalRequestState.failed(reason: "상태를 기록하지 못했어요: " + (text.isEmpty ? "unknown" : text))
            onState(failed)
            return LocalRequestOutcome(state: failed, receipts: receipts, report: EvidenceReport.make(source: nil, integration: nil, installedHost: nil))
        }
        do { try move(.stored) } catch { return await stateWriteFailed(error) }
        let sent = await host.send(request)
        var state: LocalRequestState
        if case .unreachable(let reason) = sent {
            state = .failed(reason: reason)
        } else {
            do { try move(.checking) } catch { return await stateWriteFailed(error) }
            // The outcome may be unknown: ask once with the same id, never send again.
            switch await host.status(requestID: request.id) {
            case .applied: state = .done
            case .rejected(let reason): state = .failed(reason: reason)
            case .unknown:
                if case .rejected(let reason) = sent { state = .failed(reason: reason) } else { state = .checking }
            }
        }
        if state != .checking { do { try move(state) } catch { return await stateWriteFailed(error) } }
        return LocalRequestOutcome(state: state, receipts: receipts, report: await Self.report(host))
    }

    /// For a saved request left unknown (for example after a relaunch): check by id, never resend.
    public func recover(_ request: LocalRequest) async -> LocalRequestState {
        let state: LocalRequestState
        switch await host.status(requestID: request.id) {
        case .applied: state = .done
        case .rejected(let reason): state = .failed(reason: reason)
        case .unknown: state = .checking
        }
        do { try store.setState(state, for: request.id) } catch {
            return .failed(reason: "상태를 기록하지 못했어요: " + (error as NSError).localizedDescription)
        }
        return state
    }

    private static func report(_ host: LocalRequestHost) async -> EvidenceReport {
        let seen = await host.observations()
        return EvidenceReport.make(source: seen.source, integration: seen.integration, installedHost: seen.installedHost)
    }
}
