import Foundation

/// The three layers of an imported observation. They are never merged into one text.
public enum ObservationLayer: String, CaseIterable, Sendable {
    case original, extractedText, aiInterpretation
    public var label: String {
        switch self {
        case .original: return "원본"
        case .extractedText: return "추출 텍스트"
        case .aiInterpretation: return "AI 해석"
        }
    }
    public func accessibilityDescription(_ content: String) -> String {
        switch self {
        case .original: return "원본, 가져온 그대로. \(content)"
        case .extractedText: return "추출 텍스트, 내가 고칠 수 있음. \(content)"
        case .aiInterpretation: return "AI 해석, 사람이 쓴 내용이 아님. \(content)"
        }
    }
}

public struct ObservationLayers: Equatable, Sendable {
    /// What a layer shows while it does not exist yet.
    public static let notAvailable = "없음"
    public let original: String
    public private(set) var extractedText: String
    public let aiInterpretation: String
    public init(original: String, extractedText: String, aiInterpretation: String) {
        self.original = original; self.extractedText = extractedText; self.aiInterpretation = aiInterpretation
    }
    /// The layers of a picked file: the original is the file itself; extracted text and AI
    /// interpretation do not exist yet and are never invented.
    public static func forPicked(_ material: ObservationMaterial) -> ObservationLayers {
        ObservationLayers(original: material.name, extractedText: "", aiInterpretation: "")
    }
    /// Editing the extracted text never touches the original or the AI layer.
    public mutating func editExtractedText(_ text: String) { extractedText = text }
    public func isAvailable(_ layer: ObservationLayer) -> Bool { !raw(layer).isEmpty }
    private func raw(_ layer: ObservationLayer) -> String {
        switch layer {
        case .original: return original
        case .extractedText: return extractedText
        case .aiInterpretation: return aiInterpretation
        }
    }
    public func content(_ layer: ObservationLayer) -> String { isAvailable(layer) ? raw(layer) : Self.notAvailable }
    public func label(_ layer: ObservationLayer) -> String { layer.label }
    public func accessibilityDescription(_ layer: ObservationLayer) -> String { layer.accessibilityDescription(content(layer)) }
}

/// What the import screen offers depends on whether an upload service exists. Without one nothing
/// is sent and nothing waits: the screen has no send control and says the material stays on the device.
public struct ObservationSendPolicy: Equatable, Sendable {
    public let hasTransport: Bool
    public init(hasTransport: Bool) { self.hasTransport = hasTransport }
    public var showsSend: Bool { hasTransport }
    public var showsQueueLines: Bool { hasTransport }
    public var notice: String? { hasTransport ? nil : "고른 자료는 이 기기에 남아 있어요." }
}

public enum AttachmentCheck: Equatable, Sendable {
    case accepted, tooLarge, unsupported, unknownSize
    public var reason: String? {
        switch self {
        case .accepted: return nil
        case .unknownSize: return "파일 크기를 확인할 수 없어요. 다른 파일을 골라 주세요."
        case .tooLarge: return "파일이 너무 커요. 10MB 이하로 골라 주세요."
        case .unsupported: return "지원하지 않는 파일이에요. 사진, PDF, 텍스트 파일을 골라 주세요."
        }
    }
}

public enum AttachmentValidator {
    public static let maxBytes = 10 * 1024 * 1024
    public static let supported: Set<String> = ["jpg", "jpeg", "png", "heic", "pdf", "txt"]
    public static func check(name: String, bytes: Int?) -> AttachmentCheck {
        guard supported.contains((name as NSString).pathExtension.lowercased()) else { return .unsupported }
        guard let bytes else { return .unknownSize }
        return bytes > maxBytes ? .tooLarge : .accepted
    }
}

public struct ObservationMaterial: Equatable, Identifiable, Sendable {
    public let id: String
    public let name: String
    public let bytes: Int
    public init(id: String, name: String, bytes: Int) { self.id = id; self.name = name; self.bytes = bytes }
}

public enum ObservationPickResult: Equatable, Sendable {
    case picked(ObservationMaterial), permissionDenied, cancelled
    /// The picked file's size could not be read; it is never treated as 0 bytes.
    case unreadableSize(name: String)

    /// Opens the URL's security-scoped access before reading the size and closes it afterwards (only when opened).
    public static func fromPickedFile(_ url: URL) -> ObservationPickResult {
#if canImport(Darwin)
        let opened = url.startAccessingSecurityScopedResource()
        defer { if opened { url.stopAccessingSecurityScopedResource() } }
#endif
        let name = url.lastPathComponent
        guard let size = (try? url.resourceValues(forKeys: [.fileSizeKey]))?.fileSize else { return .unreadableSize(name: name) }
        return .picked(ObservationMaterial(id: name, name: name, bytes: size))
    }
}

/// The import screen's state: the draft text, the chosen project and the chosen materials.
public struct ObservationImportState: Equatable, Sendable {
    public var draft: String
    public private(set) var projectID: String?
    public private(set) var attachments: [ObservationMaterial] = []
    public private(set) var message: String?
    public init(draft: String = "") { self.draft = draft }
    public mutating func chooseProject(_ id: String) { projectID = id }
    /// A denial or a cancel leaves the draft and the attachments exactly as they were.
    public mutating func apply(_ result: ObservationPickResult) {
        switch result {
        case .permissionDenied: message = "사진·파일 접근이 허용되지 않았어요. 적던 내용은 그대로예요."
        case .cancelled: message = nil
        case .unreadableSize(let name):
            message = AttachmentValidator.check(name: name, bytes: nil).reason
        case .picked(let material):
            let check = AttachmentValidator.check(name: material.name, bytes: material.bytes)
            if let reason = check.reason { message = reason; return }
            message = nil
            if !attachments.contains(where: { $0.id == material.id }) { attachments.append(material) }
        }
    }
    /// Only what the person chose; nothing is ever added on its own.
    public var sendList: [ObservationMaterial] { attachments }
    /// The id of the one upload this screen already handed to the queue; a second send is refused.
    public private(set) var submittedUploadID: String?
    public var canSend: Bool { projectID != nil && !attachments.isEmpty && submittedUploadID == nil }
    /// Builds the screen's single upload with the draft and chosen materials; nil once it was taken.
    public mutating func takeUpload(id: String) -> PendingObservationUpload? {
        guard canSend, let projectID else { return nil }
        submittedUploadID = id
        return PendingObservationUpload(id: id, projectID: projectID, draft: draft, materials: sendList)
    }
}

public struct PendingObservationUpload: Equatable, Identifiable, Sendable {
    public let id: String
    public let projectID: String
    public let draft: String
    public let materials: [ObservationMaterial]
    public init(id: String, projectID: String, draft: String, materials: [ObservationMaterial]) {
        self.id = id; self.projectID = projectID; self.draft = draft; self.materials = materials
    }
}

public protocol ObservationUploadTransport: AnyObject {
    /// Returns the created observation's id; throws when interrupted.
    func upload(_ item: PendingObservationUpload) async throws -> String
}

/// An interrupted or offline upload stays pending with its draft and materials and is retried once
/// when connectivity returns. The item id is the idempotency key, so no observation is created twice.
@MainActor public final class ObservationUploadQueue {
    public private(set) var pending: [PendingObservationUpload] = []
    public private(set) var created: [String: String] = [:]
    public private(set) var online: Bool
    private var inflight: Set<String> = []
    private let transport: ObservationUploadTransport
    public init(transport: ObservationUploadTransport, online: Bool = true) { self.transport = transport; self.online = online }

    public func submit(_ item: PendingObservationUpload) async {
        if created[item.id] != nil || inflight.contains(item.id) { return }
        if !pending.contains(where: { $0.id == item.id }) { pending.append(item) }
        if online { await attempt(item) }
    }
    public func setOnline(_ value: Bool) async {
        online = value
        guard value else { return }
        for item in pending { await attempt(item) }
    }
    private func attempt(_ item: PendingObservationUpload) async {
        guard online, created[item.id] == nil, !inflight.contains(item.id) else { return }
        inflight.insert(item.id)
        defer { inflight.remove(item.id) }
        do {
            created[item.id] = try await transport.upload(item)
            pending.removeAll { $0.id == item.id }
        } catch { /* stays pending with draft and materials */ }
    }
}
