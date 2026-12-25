import Foundation

/// The consent asked before the first message goes to AI (App Store 5.1.2(i)). It names every
/// third-party AI provider the Service sends iPhone conversation content to, measured from the
/// Service code on 2026-12-11 (privacy policy section "ai-providers"). A new provider is a new
/// version, so everyone is asked again.
public enum AIProviderConsent {
    public static let version = "2026-12-11"
    public static let storageKey = "aiProviderConsentVersion"

    public struct Provider: Equatable, Sendable {
        public let name: String
        public let use: String
    }

    public static let providers: [Provider] = [
        Provider(name: "Anthropic (Claude)", use: "모든 AI 답변을 만들어요."),
        Provider(name: "TypeSafe (Jev)", use: "어떤 질문을 드릴지 고를 때 최근 메시지 일부를 봐요."),
        Provider(name: "OpenAI", use: "일부 답변 모델이 켜진 경우 보낸 글을 받아요."),
    ]

    public static func granted(_ stored: String?) -> Bool { stored == version }
}
