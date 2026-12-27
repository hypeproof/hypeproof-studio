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

    /// Who is moving the timeline: the reader at the latest message, a scroll of the app's own that has
    /// started (`programmatic`), or one that is queued for the next turn (`scrollPending`).
    public struct Following: Equatable, Sendable {
        public var following: Bool, programmatic: Bool, scrollPending: Bool
        public init(following: Bool, programmatic: Bool, scrollPending: Bool) {
            self.following = following; self.programmatic = programmatic; self.scrollPending = scrollPending
        }
    }
    /// The state after one layout report without a drag, and whether the latest message must be shown.
    /// Movement at a stable size is reader intent; a size change alone is not. While the app's own scroll
    /// is queued, movement is not reader intent either: a new card makes a short list snap back to its top
    /// before that scroll runs, and taking this for a reader dropped the scroll and left the card's last
    /// buttons behind the composer. A drag ends following on its own, also during that turn.
    public static func afterLayout(_ state: Following, moved: Bool, contentChanged: Bool, atLatest: Bool) -> (state: Following, showLatest: Bool) {
        var next = state
        if state.programmatic {
            if atLatest { next.programmatic = false; return (next, false) }
            return (next, contentChanged)
        }
        if moved && !contentChanged && !state.scrollPending { next.following = atLatest }
        if contentChanged && next.following { return (next, true) }
        if atLatest { next.following = true }
        return (next, false)
    }
}
