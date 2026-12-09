package ai.hypeproof.studio;

import androidx.test.ext.junit.runners.AndroidJUnit4;
import org.junit.Test;
import org.junit.runner.RunWith;
import java.util.ArrayList;
import java.util.List;
import static org.junit.Assert.*;

/** The scroll-settle helper of ConversationHistoryTest, driven by fake samples and a fake clock. */
@RunWith(AndroidJUnit4.class)
public class ScrollSettleTest {
    private long now;
    private final List<Long> sleeps=new ArrayList<>();
    private final List<Long> pollTimes=new ArrayList<>();
    private int polls;

    private int settleOn(int[] samples){
        polls=0;
        return ConversationHistoryTest.awaitScrollSettled(()->{pollTimes.add(now);return samples[Math.min(polls++,samples.length-1)];},()->now,ms->{sleeps.add(ms);now+=ms;});
    }

    // TC-0097
    @Test public void returnsAfterThreeConsecutiveEqualSamples(){
        assertEquals(640,settleOn(new int[]{900,640,640,640}));assertEquals(4,polls);
        now=0;sleeps.clear();pollTimes.clear();
        assertEquals(610,settleOn(new int[]{900,640,610,610,610}));assertEquals(5,polls);
        for(long s:sleeps)assertEquals(16,s);
    }

    // TC-0098
    @Test public void doesNotSettleAfterOnlyTwoEqualSamplesBeforeMovingAgain(){
        assertEquals(700,settleOn(new int[]{640,640,700,700,700}));assertEquals(5,polls);
    }

    // TC-0100
    @Test public void throwsWhenTheScrollKeepsMoving(){
        int[] counter={0};
        try{
            ConversationHistoryTest.awaitScrollSettled(()->counter[0]++,()->now,ms->now+=ms);
            fail("a moving scroll must not settle");
        }catch(AssertionError error){
            assertEquals("scroll did not settle",error.getMessage());
            assertTrue("thrown at the first check at or after the deadline",now>=5000&&now<5000+16);
        }
    }

    // TC-0101
    @Test public void sleepsOnlyTheRemainingTimeAndStartsNoPollAfterTheDeadline(){
        int[] counter={0};
        try{
            ConversationHistoryTest.awaitScrollSettled(()->{pollTimes.add(now);return counter[0]++;},()->now,ms->{sleeps.add(ms);now+=ms;});
            fail("a moving scroll must not settle");
        }catch(AssertionError error){assertEquals("scroll did not settle",error.getMessage());}
        assertEquals(Long.valueOf(8),sleeps.get(sleeps.size()-1));
        assertEquals(Long.valueOf(16),sleeps.get(sleeps.size()-2));
        for(long t:pollTimes)assertTrue("no poll starts at or after the deadline",t<5000);

        // A sleeping thread that wakes late is scheduling delay: still no new poll, throw at the first check.
        now=0;sleeps.clear();pollTimes.clear();counter[0]=0;
        List<Long> clockReads=new ArrayList<>();
        try{
            ConversationHistoryTest.awaitScrollSettled(()->{pollTimes.add(now);return counter[0]++;},()->{clockReads.add(now);return now;},ms->{sleeps.add(ms);now+=ms;if(ms<16)now+=30;});
            fail("a moving scroll must not settle");
        }catch(AssertionError error){assertEquals("scroll did not settle",error.getMessage());}
        assertEquals("the sleep requested at elapsed 4992 ms is the remaining 8 ms",Long.valueOf(8),sleeps.get(sleeps.size()-1));
        assertEquals("the thread woke late, at 5030 ms",5030,now);
        assertEquals("one initial poll and one poll per 16 ms sleep up to 4992 ms",313,pollTimes.size());
        for(long t:pollTimes)assertTrue("no poll starts after a late wake-up",t<5000);
        int pastDeadline=0;for(long t:clockReads)if(t>=5000)pastDeadline++;
        assertEquals("throws on the first check past the deadline, with no further checks",1,pastDeadline);
        assertEquals("the last clock check is the late wake-up at 5030 ms",Long.valueOf(5030),clockReads.get(clockReads.size()-1));
    }
}
