package ai.hypeproof.studio;

/**
 * When the status line of the conversation speaks. The app reads the conversation every few seconds, which is news only
 * when the person asked for it, waited for an answer or saw a problem: then the confirmation stays for four seconds.
 */
final class ConversationStatus {
    static final long STAYS=4000;
    static final String WAITING="답변을 준비하고 있어요.";
    private boolean news;
    /** Until when the last confirmation is shown. It changes only when a new one starts. */
    long until;

    void asked(){news=true;}
    /** @param reading the regular read runs; @param waiting an answer is on its way */
    String shown(String words,boolean problem,boolean reading,boolean waiting,long now){
        if(problem||waiting){news=true;return words;}
        // A read that starts meanwhile does not interrupt the confirmation: TalkBack would read it twice.
        if(reading)return news?words:now<until?ReflectionModel.CHECKED:"";
        if(!words.equals(ReflectionModel.CHECKED))return words;
        if(news){news=false;until=now+STAYS;}
        return now<until?words:"";
    }
}
