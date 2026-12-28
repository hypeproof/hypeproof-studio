package ai.hypeproof.studio;

import org.junit.Test;
import static org.junit.Assert.*;

/** The regular read says nothing; what the person waits for is said once and stays for four seconds. */
public class ConversationStatusTest {
    private static final String READS="대화를 확인하고 있어요.",CHECKED=ReflectionModel.CHECKED;
    private final ConversationStatus line=new ConversationStatus();
    private String read(long now){return line.shown(READS,false,true,false,now);}
    private String checked(long now){return line.shown(CHECKED,false,false,false,now);}
    private void saidForFourSeconds(long from){
        assertEquals(CHECKED,checked(from));assertEquals(CHECKED,checked(from+3999));assertEquals("",checked(from+4000));
        assertEquals("a later read is no news","",read(from+4100));assertEquals("",checked(from+4200));
    }
    @Test public void theRegularReadSaysNothing(){assertEquals("",read(10));assertEquals("",checked(20));assertEquals(0,line.until);}
    @Test public void aReadThePersonAskedForIsSaid(){line.asked();assertEquals(READS,read(10));saidForFourSeconds(20);}
    @Test public void aRegularReadDoesNotMakeItStayLonger(){
        line.asked();assertEquals(CHECKED,checked(100));assertEquals("and does not interrupt it",CHECKED,read(2000));assertEquals(CHECKED,checked(2100));assertEquals("",checked(4100));
    }
    @Test public void aProblemStaysAndItsEndIsSaid(){
        for(long now:new long[]{10,9000})assertEquals("연결을 확인하지 못했어요.",line.shown("연결을 확인하지 못했어요.",true,false,false,now));
        saidForFourSeconds(9100);
    }
    @Test public void anAnswerIsWaitedForAndItsArrivalIsSaid(){
        for(long now=0;now<20000;now+=1000)assertEquals(ConversationStatus.WAITING,line.shown(ConversationStatus.WAITING,false,now%4000==0,true,now));
        saidForFourSeconds(20000);
    }
    @Test public void otherWordsAreShownAsTheyAre(){assertEquals("이 기기에 저장했어요.",line.shown("이 기기에 저장했어요.",false,false,false,10));}
}
