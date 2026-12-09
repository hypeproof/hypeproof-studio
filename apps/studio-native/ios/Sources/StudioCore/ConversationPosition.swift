import Foundation

/// Identity of what the timeline shows: which conversation and which message is last.
/// The tail is tracked by id, so an 80-message window that rolls over keeps its count but not its tail.
public struct ConversationAnchor: Equatable, Sendable {
    public let conversation: String?
    public let lastMessageID: String?
    public let count: Int
    public init(conversation: String?, messages: [SharedMessage]) {
        self.conversation = conversation; lastMessageID = messages.last?.id; count = messages.count
    }
}
public enum ConversationPosition {
    public enum Decision: Equatable, Sendable { case showLatest, keep }
    public static func hasNewTail(previous: ConversationAnchor?, next: ConversationAnchor) -> Bool {
        guard let previous, previous.conversation == next.conversation else { return false }
        return previous.lastMessageID != next.lastMessageID
    }
    /// First appearance and conversation/account changes always show the last message. Within one
    /// conversation a reader keeps their place unless they sent the message themselves.
    public static func decide(previous: ConversationAnchor?, next: ConversationAnchor, reading: Bool, ownSend: Bool) -> Decision {
        guard let previous, previous.conversation == next.conversation else { return .showLatest }
        if ownSend || !reading { return .showLatest }
        return .keep
    }
}
