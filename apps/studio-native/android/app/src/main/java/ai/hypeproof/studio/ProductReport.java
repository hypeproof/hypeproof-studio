package ai.hypeproof.studio;

import org.json.JSONObject;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;

/**
 * Feedback and AI-reply reports through the Service's anonymous POST /v1/report, the same
 * request the iPhone app sends (StudioCore/ProductFeedback.swift). Google Play's AI-generated
 * content policy asks for a way to report an AI reply without leaving the app.
 * One explicit send per tap; an uncertain send is never replayed automatically.
 */
final class ProductReport {
    static final String ENDPOINT="https://api.hypeproof-ai.xyz/v1/report";
    static final int MAX_TEXT=5000,MAX_CONTACT=200,MAX_QUOTE=3000;
    interface Sender {String send(byte[] body) throws Exception;}
    static final class Invalid extends Exception {Invalid(String message){super(message);}}
    private ProductReport(){}

    /** The start of a report about one AI reply: the reply quoted (at most 3,000 UTF-16 units) and a line for the reason. */
    static String aiReplyDraft(String reply){
        String quoted=reply.trim();
        if(quoted.length()>MAX_QUOTE){
            int end=MAX_QUOTE;if(Character.isHighSurrogate(quoted.charAt(end-1)))end--;
            quoted=quoted.substring(0,end)+"…";
        }
        return "[AI 답변 신고]\n신고한 답변:\n\""+quoted+"\"\n\n신고 이유: ";
    }

    static JSONObject body(String text,String contact,String version,String os) throws Exception {
        String description=text.trim();
        if(description.isEmpty()||text.length()>MAX_TEXT||contact.length()>MAX_CONTACT)
            throw new Invalid("의견을 입력해 주세요. 의견은 5,000자, 연락처는 200자까지예요.");
        JSONObject attachments=new JSONObject().put("studio_version",version).put("os",os).put("report_source","android_manual");
        return new JSONObject().put("description",description).put("contact",contact.trim()).put("include_recent_turns",false).put("attachments",attachments);
    }

    /** Returns the Service's report_id. Any other outcome throws: the report may or may not have arrived. */
    static String send(Sender sender,String text,String contact,String version,String os) throws Exception {
        return sender.send(body(text,contact,version,os).toString().getBytes(StandardCharsets.UTF_8));
    }

    static final Sender HTTP=body->{
        HttpURLConnection c=(HttpURLConnection)new URL(ENDPOINT).openConnection();
        try{
            c.setInstanceFollowRedirects(false);c.setRequestMethod("POST");c.setConnectTimeout(10000);c.setReadTimeout(20000);
            c.setDoOutput(true);c.setFixedLengthStreamingMode(body.length);c.setRequestProperty("Content-Type","application/json");c.setRequestProperty("Accept","application/json");
            try(OutputStream out=c.getOutputStream()){out.write(body);}
            int status=c.getResponseCode();
            if(status<200||status>=300)throw new Exception("report_http_"+status);
            ByteArrayOutputStream out=new ByteArrayOutputStream();
            try(InputStream in=c.getInputStream()){byte[] buffer=new byte[4096];for(int n;(n=in.read(buffer))!=-1;){if(out.size()+n>65536)throw new Exception("invalid_response");out.write(buffer,0,n);}}
            return receipt(new JSONObject(out.toString(StandardCharsets.UTF_8.name())));
        }finally{c.disconnect();}
    };

    static String receipt(JSONObject reply) throws Exception {
        Object id=reply.opt("report_id");
        if(!(id instanceof String)||((String)id).isEmpty()||((String)id).length()>128)throw new Exception("invalid_response");
        return (String)id;
    }
}
