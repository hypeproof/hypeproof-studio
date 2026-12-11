package ai.hypeproof.studio;

import java.util.List;

/**
 * The consent asked before the first message goes to AI. It names every third-party AI provider
 * the Service sends conversation content to: the same list and version as the iPhone app
 * (StudioCore/AIProviderConsent.swift, measured from the Service code on 2026-12-11). A new
 * provider is a new version, so everyone is asked again.
 */
final class AIProviderConsent {
    static final String VERSION="2026-12-11";
    static final String PREFERENCES="ai-provider-consent";
    static final String KEY="version";
    static final String POLICY_URL="https://hypeproof-ai.xyz/privacy-policy#ai-providers";
    record Provider(String name,String use){}
    static final List<Provider> PROVIDERS=List.of(
        new Provider("Anthropic (Claude)","모든 AI 답변을 만들어요."),
        new Provider("TypeSafe (Jev)","어떤 질문을 드릴지 고를 때 최근 메시지 일부를 봐요."),
        new Provider("OpenAI","일부 답변 모델이 켜진 경우 보낸 글을 받아요."));
    private AIProviderConsent(){}
    static boolean granted(String stored){return VERSION.equals(stored);}
    /** The dialog body: what is sent, to whom, and what happens on refusal. */
    static String explanation(){
        StringBuilder text=new StringBuilder("보낸 글과 답에 필요한 최근 대화를 HypeProof 서버를 거쳐 아래 AI 제공자에게 보내요. 제공자는 답을 만드는 데만 써요.\n");
        for(Provider p:PROVIDERS)text.append("\n• ").append(p.name()).append(": ").append(p.use());
        return text.append("\n\n말로 적은 글은 이 기기에서 글자로 바꾸고, 음성은 보내지 않아요.\n동의하지 않으면 글은 이 기기에만 남고 AI 답변은 받을 수 없어요. 메뉴의 ‘AI 제공자와 개인정보’에서 다시 볼 수 있어요.").toString();
    }
}
