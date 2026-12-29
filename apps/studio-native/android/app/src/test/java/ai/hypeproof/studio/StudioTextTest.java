package ai.hypeproof.studio;

import static org.junit.Assert.*;

import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import org.json.*;
import org.junit.Test;

public class StudioTextTest {
    @Test public void theWaitingQuestionIsFoundLikeOnIPhone()throws Exception{
        JSONArray cases=new JSONArray(new String(Files.readAllBytes(Paths.get("../../tests/fixtures/coach-questions.json")),StandardCharsets.UTF_8));
        assertTrue(cases.length()>10);
        for(int i=0;i<cases.length();i++){
            JSONObject item=cases.getJSONObject(i);String text=item.getString("text");int[] range=StudioText.question(text);
            assertEquals(text,item.isNull("question")?null:item.getString("question"),range==null?null:text.substring(range[0],range[1]));
        }
    }
}
