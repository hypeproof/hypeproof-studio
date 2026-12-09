import Foundation

/// Remembers the last message a person read in a conversation. A failed write
/// throws and leaves the previously saved position untouched.
public struct ConversationReadPosition {
    private struct Stored: Codable { let messageID: String; let version: Int }

    public typealias Writer = (Data, URL) throws -> Void

    private let url: URL
    private let write: Writer

    public init(url: URL, write: @escaping Writer = ConversationReadPosition.atomicWrite) {
        self.url = url
        self.write = write
    }

    /// nil when the file is missing or unreadable: callers go to the latest message.
    public func load() -> String? {
        guard let data = try? Data(contentsOf: url),
              let stored = try? JSONDecoder().decode(Stored.self, from: data),
              stored.version == 1, !stored.messageID.isEmpty else { return nil }
        return stored.messageID
    }

    public func save(_ messageID: String) throws {
        let data = try JSONEncoder().encode(Stored(messageID: messageID, version: 1))
        try write(data, url)
    }

    public static func atomicWrite(_ data: Data, to url: URL) throws {
        try data.write(to: url, options: .atomic)
    }
}
