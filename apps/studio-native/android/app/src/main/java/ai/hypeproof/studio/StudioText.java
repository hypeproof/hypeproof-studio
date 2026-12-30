package ai.hypeproof.studio;

import android.content.Context;
import android.graphics.*;
import android.graphics.text.LineBreakConfig;
import android.os.Build;
import android.text.*;
import android.text.style.*;
import android.widget.TextView;
import java.util.Locale;
import java.util.regex.Pattern;

/**
 * The question that waits for an answer is the largest text on the screen, the same as StudioText.swift on iPhone.
 * Only the look changes: the text itself, and so what is copied and read aloud, stays as Studio said it.
 */
final class StudioText {
    /** A longer sentence stays body text: in large type it would fill the screen. */
    static final int LONGEST=90;
    /** A longer opening question is shown in the size of a question in a conversation. */
    static final int LONGEST_OPENING=40;
    private static final Pattern SKIPPED=Pattern.compile("^(\\s|#|•|[-*] |[0-9]+[.)] )");
    private static final String OPENING="\"“‘「『«",CLOSING="\"”’」』»";
    private StudioText(){}

    /** Start and end of the last question sentence outside code, lists, headings and quotes; null when there is none. */
    static int[] question(String text){
        int[] found=null;int offset=0;boolean code=false;StringBuilder quotes=new StringBuilder();
        for(String line:text.split("\n",-1)){
            String trimmed=line.trim();
            // A quotation can run over several lines, but not over an empty one.
            if(trimmed.isEmpty())quotes.setLength(0);
            if(trimmed.startsWith("```")||trimmed.startsWith("~~~"))code=!code;
            else if(!code&&!SKIPPED.matcher(line).find()){
                int start=0;
                for(int i=0;i<line.length();i++){
                    char c=line.charAt(i);int last=quotes.length()-1,open=OPENING.indexOf(c);
                    if(last>=0&&quotes.charAt(last)==c)quotes.setLength(last);
                    else if(open>=0)quotes.append(CLOSING.charAt(open));
                    if(quotes.length()>0||".!?？。…".indexOf(c)<0)continue;
                    // An emoji right behind the mark belongs to the sentence.
                    int end=i+1;while(end<line.length()&&symbol(line.codePointAt(end)))end+=Character.charCount(line.codePointAt(end));
                    if(end<line.length()&&!Character.isWhitespace(line.charAt(end)))continue;
                    if((c=='?'||c=='？')&&line.codePointCount(start,end)<=LONGEST)found=new int[]{offset+start,offset+end};
                    start=end;while(start<line.length()&&Character.isWhitespace(line.charAt(start)))start++;
                }
            }
            offset+=line.length()+1;
        }
        return found;
    }

    private static boolean symbol(int c){
        // Skin tones are named one by one: the type they belong to also holds the backtick.
        return Character.getType(c)==Character.OTHER_SYMBOL||(c>=0x1F3FB&&c<=0x1F3FF)||c==0xFE0F||c==0x200D;
    }

    /** Korean breaks between words, not inside them. */
    static void keepWords(TextView view){
        view.setTextLocale(Locale.KOREAN);
        if(Build.VERSION.SDK_INT>=33)view.setLineBreakWordStyle(LineBreakConfig.LINE_BREAK_WORD_STYLE_PHRASE);
    }

    /** The question a conversation starts with. While the person writes, it makes room for the words. */
    static void opening(TextView view,String text,boolean writing){
        boolean large=!writing&&text.codePointCount(0,text.length())<=LONGEST_OPENING;
        view.setText(styled(view.getContext(),text,new int[]{0,text.length()},large?R.dimen.studio_text_opening:R.dimen.studio_text_question));
    }

    /** What Studio said, with the waiting question in large type on its own line. */
    static CharSequence reply(Context context,String text){
        int[] range=question(text);
        return range==null?text:styled(context,text,range,R.dimen.studio_text_question);
    }

    private static CharSequence styled(Context context,String text,int[] range,int dimen){
        if(range[1]<=range[0])return text;
        SpannableStringBuilder out=new SpannableStringBuilder(text);
        float size=Math.min(context.getResources().getDimension(dimen),context.getResources().getDimension(R.dimen.studio_text_largest));
        // One space becomes one line break, so that the question stands on its own line and the length stays the same.
        if(range[1]<text.length()&&Character.isWhitespace(text.charAt(range[1])))out.replace(range[1],range[1]+1,"\n");
        if(range[0]>0){
            out.replace(range[0]-1,range[0],"\n");
            out.setSpan(new Gap(range[0],Math.round(12*context.getResources().getDisplayMetrics().density)),range[0],range[1],Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
        }
        out.setSpan(new AbsoluteSizeSpan(Math.round(size)),range[0],range[1],Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
        out.setSpan(new Heavy(),range[0],range[1],Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
        out.setSpan(new Shard(context.getColor(R.color.studio_shard)),lastWord(context,text,range,size),range[1],Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
        return out;
    }

    /**
     * Where the last word of the question starts. Android may break a line before a drawn span, so the span takes the
     * whole word: a question mark never stands alone on a line. Of a word too wide for the screen it takes the end.
     */
    private static int lastWord(Context context,String text,int[] range,float size){
        int start=range[1];while(start>range[0]&&!Character.isWhitespace(text.charAt(start-1)))start--;
        TextPaint paint=new TextPaint();paint.setTextSize(size);new Heavy().updateMeasureState(paint);
        android.util.DisplayMetrics screen=context.getResources().getDisplayMetrics();
        if(paint.measureText(text,start,range[1])+size*Shard.ROOM<=screen.widthPixels-56*screen.density)return start;
        int end=range[1];for(int i=0;i<3&&end>start;i++)end=text.offsetByCodePoints(end,-1);
        return end;
    }

    private static final class Heavy extends MetricAffectingSpan {
        @Override public void updateDrawState(TextPaint paint){updateMeasureState(paint);}
        @Override public void updateMeasureState(TextPaint paint){
            paint.setTypeface(Build.VERSION.SDK_INT>=28?Typeface.create(Typeface.DEFAULT,800,false):Typeface.DEFAULT_BOLD);paint.setLetterSpacing(-0.03f);
        }
    }

    /** Space above the first line of the question. */
    private static final class Gap implements LineHeightSpan {
        private final int first,space;private Paint.FontMetricsInt plain;
        Gap(int first,int space){this.first=first;this.space=space;}
        @Override public void chooseHeight(CharSequence text,int start,int end,int top,int baseline,Paint.FontMetricsInt metrics){
            // The metrics of the first line are handed on to the next lines, so the space is taken out again there.
            if(start==first){plain=new Paint.FontMetricsInt();plain.ascent=metrics.ascent;plain.top=metrics.top;metrics.ascent-=space;metrics.top-=space;}
            else if(plain!=null){metrics.ascent=plain.ascent;metrics.top=plain.top;}
        }
    }

    /** Draws the last word of the question and, right behind it, the lime piece of the mark like a cursor. */
    private static final class Shard extends ReplacementSpan {
        static final float ROOM=0.535f;
        private final int color;
        Shard(int color){this.color=color;}
        @Override public int getSize(Paint paint,CharSequence text,int start,int end,Paint.FontMetricsInt metrics){
            if(metrics!=null){
                paint.getFontMetricsInt(metrics);
                // The Korean font is taller than the one the paint names. Measured as a line, the word keeps the distance of the other lines.
                StaticLayout.Builder line=StaticLayout.Builder.obtain(text.toString(),start,end,new TextPaint(paint),1<<16).setIncludePad(false);
                if(Build.VERSION.SDK_INT>=28)line.setUseLineSpacingFromFallbacks(true);
                StaticLayout measured=line.build();metrics.ascent=measured.getLineAscent(0);metrics.descent=measured.getLineDescent(0);
                metrics.top=Math.min(metrics.top,metrics.ascent);metrics.bottom=Math.max(metrics.bottom,metrics.descent);
            }
            return Math.round(paint.measureText(text,start,end)+paint.getTextSize()*ROOM);
        }
        @Override public void draw(Canvas canvas,CharSequence text,int start,int end,float x,int top,int baseline,int bottom,Paint paint){
            canvas.drawText(text,start,end,x,baseline,paint);
            float size=paint.getTextSize(),left=x+paint.measureText(text,start,end)+size*0.16f,low=baseline+size*0.1f,height=size*0.84f,high=low-height,right=left+height*62/139;
            Path path=new Path();path.moveTo(right,high);path.lineTo(right,low);path.lineTo(left,high+height*105/139);path.lineTo(left,high+height*32/139);path.close();
            Paint fill=new Paint(Paint.ANTI_ALIAS_FLAG);fill.setColor(color);canvas.drawPath(path,fill);
        }
    }
}
