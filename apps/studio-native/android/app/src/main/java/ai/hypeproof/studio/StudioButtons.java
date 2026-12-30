package ai.hypeproof.studio;

import android.content.Context;
import android.content.res.ColorStateList;
import android.graphics.*;
import android.graphics.drawable.*;
import android.widget.Button;

/** The five button ranks and the cut corner, the same as StudioButtons.swift on iPhone. Values come from studio_tokens.xml. */
final class StudioButtons {
    /** What a button is for decides how it looks. A screen has at most one PRIMARY. */
    enum Rank {PRIMARY,SECONDARY,QUIET,DESTRUCTIVE,CHOICE}
    private StudioButtons(){}

    /** The rectangle of the HP Studio mark: the top right corner is cut, the others are almost square. */
    static final class Cut extends Drawable {
        private final Paint paint=new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Path path=new Path();
        private final float cut,corner,stroke;
        Cut(int color,float cut,float corner,float stroke){
            this.cut=cut;this.corner=corner;this.stroke=stroke;paint.setColor(color);
            if(stroke>0){paint.setStyle(Paint.Style.STROKE);paint.setStrokeWidth(stroke);}
        }
        @Override protected void onBoundsChange(Rect bounds){
            RectF box=new RectF(bounds);box.inset(stroke/2,stroke/2);
            float r=Math.min(corner,Math.min(box.width(),box.height())/2),c=Math.min(cut,Math.min(box.width(),box.height())/2);
            path.reset();path.moveTo(box.left+r,box.top);
            if(c>0){path.lineTo(box.right-c,box.top);path.lineTo(box.right,box.top+c);}
            else{path.lineTo(box.right-r,box.top);path.quadTo(box.right,box.top,box.right,box.top+r);}
            path.lineTo(box.right,box.bottom-r);path.quadTo(box.right,box.bottom,box.right-r,box.bottom);
            path.lineTo(box.left+r,box.bottom);path.quadTo(box.left,box.bottom,box.left,box.bottom-r);
            path.lineTo(box.left,box.top+r);path.quadTo(box.left,box.top,box.left+r,box.top);path.close();
        }
        @Override public void draw(Canvas canvas){canvas.drawPath(path,paint);}
        @Override public void setAlpha(int alpha){paint.setAlpha(alpha);invalidateSelf();}
        @Override public void setColorFilter(ColorFilter filter){paint.setColorFilter(filter);invalidateSelf();}
        @Override public int getOpacity(){return PixelFormat.TRANSLUCENT;}
    }

    static Drawable box(Context c,int color,int cut,float strokeDp){
        return new Cut(c.getColor(color),cut==0?0:c.getResources().getDimension(cut),c.getResources().getDimension(R.dimen.studio_corner),strokeDp*c.getResources().getDisplayMetrics().density);
    }
    /** Without a box only the ink can show that a button is off. */
    private static ColorStateList tones(Context c,int enabled,boolean box){
        int off=c.getColor(R.color.studio_secondary_text);if(!box)off=(off&0x00ffffff)|0x80000000;
        return new ColorStateList(new int[][]{new int[]{-android.R.attr.state_enabled},new int[]{}},new int[]{off,c.getColor(enabled)});
    }
    /** Background with the touch feedback of the platform, clipped to the same shape. */
    static Drawable surface(Context c,Rank rank){
        int cut=rank==Rank.CHOICE||rank==Rank.QUIET?0:R.dimen.studio_cut_button;Drawable content=null;
        if(rank==Rank.CHOICE)content=box(c,R.color.studio_outline,0,1.5f);
        else if(rank==Rank.SECONDARY)content=box(c,R.color.studio_raised,cut,0);
        else if(rank!=Rank.QUIET){
            StateListDrawable states=new StateListDrawable();states.addState(new int[]{-android.R.attr.state_enabled},box(c,R.color.studio_raised,cut,0));
            states.addState(new int[]{},box(c,rank==Rank.PRIMARY?R.color.studio_primary:R.color.studio_destructive,cut,0));content=states;
        }
        int ripple=(c.getColor(rank==Rank.PRIMARY?R.color.studio_on_primary:R.color.studio_text)&0x00ffffff)|0x28000000;
        return new RippleDrawable(ColorStateList.valueOf(ripple),content,box(c,R.color.studio_text,cut,0));
    }
    static <T extends Button> T apply(T b,Rank rank){
        Context c=b.getContext();float d=c.getResources().getDisplayMetrics().density;int target=c.getResources().getDimensionPixelSize(R.dimen.studio_touch_target);
        b.setTag(R.id.studio_rank,rank);b.setAllCaps(false);b.setTextSize(16);b.setTypeface(null,Typeface.BOLD);b.setStateListAnimator(null);
        b.setMinHeight(target);b.setMinimumHeight(target);b.setMinWidth(target);b.setMinimumWidth(target);
        int side=Math.round((rank==Rank.QUIET?10:16)*d),end=Math.round(8*d);
        b.setBackground(surface(c,rank));b.setPadding(side,end,side,end);
        b.setTextColor(tones(c,rank==Rank.PRIMARY?R.color.studio_on_primary:rank==Rank.DESTRUCTIVE?R.color.studio_on_destructive:rank==Rank.QUIET?R.color.studio_secondary_text:R.color.studio_text,rank!=Rank.QUIET));
        return b;
    }
}
