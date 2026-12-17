package com.dafeiyu.status;

import android.animation.ObjectAnimator;
import android.app.Activity;
import android.content.res.ColorStateList;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.view.animation.DecelerateInterpolator;
import android.view.animation.OvershootInterpolator;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.ScrollView;
import android.widget.TextView;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.Date;
import java.util.Locale;
import java.util.TimeZone;

/** 大肥鱼女仆看板：原生界面，直连本机 3218 接口，/api/live 长轮询实时刷新。 */
public class MainActivity extends Activity {
    private static final String BASE = "http://127.0.0.1:3218";
    private static final int BG1 = 0xFFF7F5FA, BG2 = 0xFFF2EFF7, CARD = 0xFFFFFFFF, BORDER = 0xFFECE7F3;
    private static final int TEXT = 0xFF2F2C3A, SUB = 0xFF8C8698, PINK = 0xFFE86A9A, NAVY = 0xFF5A5F94;
    private static final int GREEN_BG = 0xFFE7F6EE, GREEN_TX = 0xFF2E8B62;
    private static final int AMBER_BG = 0xFFFFF4DE, AMBER_TX = 0xFFA26E1B;
    private static final int GREY_BG = 0xFFF1EFF5, GREY_TX = 0xFF8D8798;

    private TextView pill, doing, doingSub, req, reqSub, min, minSub, balance, balanceSub;
    private LinearLayout chatBox;
    private ProgressBar reqBar, minBar;
    private LinearLayout videoBox;
    private LinearLayout historyBox;
    private TextView decisionStatus;
    private String lastHistoryKey = null;
    private TextView decisionChip, decisionText, decisionRefl, decisionErr;
    private String lastVideosKey = null, lastDecisionChip = "", lastDecisionText = "", lastDecisionRefl = "";
    private LinearLayout topicBox;
    private String lastTopicsKey = null;
    private ScrollView scrollState, scrollVideo, scrollChat, scrollMoney;
    private TextView tabState, tabVideo, tabChat, tabMoney;
    private int currentTab = 0;
    private Button wake, sleep;
    private String token = "";
    private volatile String digest = "";
    private volatile boolean wakeStarting = false;
    private volatile boolean wakeRequestDone = false;
    private volatile boolean alive = true;
    private volatile Snap snap;
    private volatile String lastError = "";
    private String lastChatKey = null;
    private final ArrayList<View> entrance = new ArrayList<View>();
    private TextView updated;
    private String lastPill = "", lastDoing = "", lastDoingSub = "", lastReq = "", lastMin = "", lastBal = "";
    private final Handler ui = new Handler(Looper.getMainLooper());
    private Typeface display, body;

    private static class Snap { JSONObject inter, chat, watch, video, bill, recent, state, topics, history; }

    private int dp(int v) { return (int) TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v, getResources().getDisplayMetrics()); }
    private GradientDrawable roundBg(int color, int radius, int strokeColor) {
        GradientDrawable g = new GradientDrawable();
        g.setColor(color);
        g.setCornerRadius(dp(radius));
        if (strokeColor != 0) g.setStroke(dp(1), strokeColor);
        return g;
    }
    private TextView tv(String text, float sp, int color) { TextView t = new TextView(this); t.setText(text); t.setTextSize(sp); t.setTextColor(color); if (body != null) t.setTypeface(body); return t; }
    private LinearLayout.LayoutParams lp(int top, int bottom) { LinearLayout.LayoutParams p = new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT); p.topMargin = dp(top); p.bottomMargin = dp(bottom); return p; }
    private LinearLayout card() {
        LinearLayout c = new LinearLayout(this);
        c.setOrientation(LinearLayout.VERTICAL);
        c.setBackground(roundBg(CARD, 18, BORDER));
        c.setPadding(dp(16), dp(14), dp(16), dp(14));
        c.setElevation(dp(2) * 0.7f);
        return c;
    }
    private LinearLayout section(String text) {
        LinearLayout row = new LinearLayout(this);
        row.setOrientation(LinearLayout.HORIZONTAL);
        row.setGravity(Gravity.CENTER_VERTICAL);
        View dot = new View(this);
        GradientDrawable d = new GradientDrawable();
        d.setColor(0xFFE88FB2);
        d.setCornerRadius(dp(2));
        dot.setBackground(d);
        row.addView(dot, new LinearLayout.LayoutParams(dp(4), dp(13)));
        TextView t = tv(text, 12.5f, 0xFFB75A93);
        t.setTypeface(display);
        LinearLayout.LayoutParams tl = new LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        tl.leftMargin = dp(7);
        row.addView(t, tl);
        return row;
    }
    private void pop(View v) {
        if (v == null) return;
        v.setScaleX(0.9f); v.setScaleY(0.9f);
        v.animate().scaleX(1f).scaleY(1f).setDuration(300).setInterpolator(new OvershootInterpolator(2.6f)).start();
    }
    private void appear(View v, int delay) {
        v.setAlpha(0f); v.setTranslationY(dp(14));
        v.animate().alpha(1f).translationY(0f).setStartDelay(delay).setDuration(340).setInterpolator(new DecelerateInterpolator()).start();
    }
    private void bouncePress(final View b) {
        b.setOnTouchListener(new View.OnTouchListener() {
            public boolean onTouch(View v, MotionEvent e) {
                if (e.getAction() == MotionEvent.ACTION_DOWN) { v.animate().scaleX(0.95f).scaleY(0.95f).setDuration(80).start(); }
                else if (e.getAction() == MotionEvent.ACTION_UP || e.getAction() == MotionEvent.ACTION_CANCEL) { v.animate().scaleX(1f).scaleY(1f).setDuration(320).setInterpolator(new OvershootInterpolator(3f)).start(); }
                return false;
            }
        });
    }
    private void animateProgress(final ProgressBar bar, final int value) {
        ObjectAnimator anim = ObjectAnimator.ofInt(bar, "progress", value);
        anim.setDuration(420);
        anim.setInterpolator(new DecelerateInterpolator());
        anim.start();
    }

    @Override protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        try { display = Typeface.createFromAsset(getAssets(), "fonts/cute.ttf"); } catch (Exception e) { display = Typeface.DEFAULT_BOLD; }
        try { body = Typeface.createFromAsset(getAssets(), "fonts/body.ttf"); } catch (Exception e) { body = Typeface.create("sans-serif-rounded", Typeface.NORMAL); }
        buildUi();
        startThreads();
    }

    private void addSection(LinearLayout root, String text) {
        TextView t = tv(text, 12, 0xFF8B8497);
        t.setTypeface(display);
        t.setLetterSpacing(0.02f);
        LinearLayout.LayoutParams p = new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        p.topMargin = dp(10); p.bottomMargin = dp(6); p.leftMargin = dp(4);
        root.addView(t, p);
    }

    private LinearLayout newPage() {
        LinearLayout page = new LinearLayout(this);
        page.setOrientation(LinearLayout.VERTICAL);
        page.setPadding(dp(16), dp(6), dp(16), dp(20));
        return page;
    }
    private TextView makeTab(String text, final int index) {
        TextView t = tv(text, 12.5f, 0xFF9A93A6);
        if (display != null) t.setTypeface(display);
        t.setGravity(Gravity.CENTER);
        t.setPadding(dp(12), dp(7), dp(12), dp(7));
        t.setBackground(roundBg(0x00000000, 12, 0));
        t.setOnClickListener(new View.OnClickListener() {
            public void onClick(View v) { switchTab(index); pop(v); }
        });
        return t;
    }
    private void styleTab(TextView tab, boolean active) {
        if (tab == null) return;
        tab.setTextColor(active ? 0xFFE86A9A : 0xFF9A93A6);
        tab.setBackground(roundBg(active ? 0xFFF8EDF4 : 0x00000000, 12, 0));
    }
    private void switchTab(int index) {
        if (index == currentTab) return;
        currentTab = index;
        scrollState.setVisibility(index == 0 ? View.VISIBLE : View.GONE);
        scrollChat.setVisibility(index == 1 ? View.VISIBLE : View.GONE);
        scrollVideo.setVisibility(index == 2 ? View.VISIBLE : View.GONE);
        scrollMoney.setVisibility(index == 3 ? View.VISIBLE : View.GONE);
        styleTab(tabState, index == 0);
        styleTab(tabChat, index == 1);
        styleTab(tabVideo, index == 2);
        styleTab(tabMoney, index == 3);
        ScrollView target = index == 0 ? scrollState : index == 1 ? scrollChat : index == 2 ? scrollVideo : scrollMoney;
        target.setAlpha(0f);
        target.setTranslationY(dp(10));
        target.animate().alpha(1f).translationY(0f).setDuration(240).setInterpolator(new DecelerateInterpolator()).start();
    }

    private void buildUi() {
        LinearLayout outer = new LinearLayout(this);
        outer.setOrientation(LinearLayout.VERTICAL);
        outer.setBackground(new GradientDrawable(GradientDrawable.Orientation.TOP_BOTTOM, new int[]{0xFFF8F7FB, 0xFFF4F2F9}));

        // 顶部栏（固定）
        LinearLayout header = new LinearLayout(this);
        header.setOrientation(LinearLayout.HORIZONTAL);
        header.setGravity(Gravity.CENTER_VERTICAL);
        header.setPadding(dp(16), dp(18), dp(16), dp(8));
        ImageView avatar = new ImageView(this);
        avatar.setImageResource(R.drawable.avatar);
        avatar.setLayoutParams(new LinearLayout.LayoutParams(dp(42), dp(42)));
        header.addView(avatar);
        LinearLayout names = new LinearLayout(this);
        names.setOrientation(LinearLayout.VERTICAL);
        names.setPadding(dp(10), 0, 0, 0);
        TextView title = tv("大肥鱼", 17.5f, TEXT);
        title.setTypeface(display);
        names.addView(title);
        names.addView(tv("主人的小女仆", 10.5f, SUB));
        header.addView(names, new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1));
        pill = tv("连接中…", 10.5f, GREY_TX);
        pill.setPadding(dp(10), dp(5), dp(10), dp(5));
        pill.setBackground(roundBg(GREY_BG, 99, 0));
        header.addView(pill);
        outer.addView(header);
        entrance.add(header);

        // 三个分页
        FrameLayout host = new FrameLayout(this);
        LinearLayout.LayoutParams hp = new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0);
        hp.weight = 1;
        outer.addView(host, hp);

        // 状态页
        LinearLayout statePage = newPage();
        addSection(statePage, "现在在干嘛");
        LinearLayout now = card();
        doing = tv("…", 18, TEXT);
        doing.setTypeface(display);
        now.addView(doing, lp(0, 0));
        doingSub = tv("", 12, SUB);
        now.addView(doingSub, lp(6, 0));
        wake = new Button(this);
        wake.setText("一键启动");
        wake.setAllCaps(false);
        wake.setTextSize(15);
        wake.setTextColor(Color.WHITE);
        wake.setTypeface(display);
        GradientDrawable wg = new GradientDrawable(GradientDrawable.Orientation.LEFT_RIGHT, new int[]{0xFFEE8FB5, 0xFFE86A9A});
        wg.setCornerRadius(dp(16));
        wake.setBackground(wg);
        wake.setElevation(dp(2));
        wake.setOnClickListener(new View.OnClickListener() { public void onClick(View v) { toggle("/api/wake", "启动中…"); } });
        bouncePress(wake);
        now.addView(wake, lp(14, 0));
        sleep = new Button(this);
        sleep.setText("一键关闭");
        sleep.setAllCaps(false);
        sleep.setTextSize(14);
        sleep.setTextColor(0xFFB2576E);
        sleep.setTypeface(display);
        sleep.setBackground(roundBg(0xFFF7EEF3, 16, 0xFFEADCE5));
        sleep.setOnClickListener(new View.OnClickListener() { public void onClick(View v) { toggle("/api/sleep", "关闭中…"); } });
        bouncePress(sleep);
        now.addView(sleep, lp(9, 0));
        statePage.addView(now, lp(6, 12));
        entrance.add(now);

        addSection(statePage, "今日");
        LinearLayout quotas = card();
        quotas.setOrientation(LinearLayout.HORIZONTAL);
        LinearLayout col1 = new LinearLayout(this);
        col1.setOrientation(LinearLayout.VERTICAL);
        col1.addView(tv("请求", 11.5f, SUB));
        req = tv("-", 22, TEXT);
        req.setTypeface(display);
        col1.addView(req, lp(4, 0));
        reqBar = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        reqBar.setMax(100);
        reqBar.setProgressDrawable(getDrawable(R.drawable.progress_pink));
        reqBar.setLayoutParams(new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, dp(6)));
        reqBar.setPadding(0, 0, 0, 0);
        col1.addView(reqBar, lp(10, 0));
        reqSub = tv("", 10.5f, SUB);
        col1.addView(reqSub, lp(6, 0));
        quotas.addView(col1, new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1));
        View divider = new View(this);
        divider.setBackground(roundBg(0xFFECE8F2, 2, 0));
        LinearLayout.LayoutParams dv = new LinearLayout.LayoutParams(dp(1), dp(78));
        dv.leftMargin = dp(14); dv.rightMargin = dp(14);
        quotas.addView(divider, dv);
        LinearLayout col2 = new LinearLayout(this);
        col2.setOrientation(LinearLayout.VERTICAL);
        col2.addView(tv("观看", 11.5f, SUB));
        min = tv("-", 22, TEXT);
        min.setTypeface(display);
        col2.addView(min, lp(4, 0));
        minBar = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        minBar.setMax(100);
        minBar.setProgressDrawable(getDrawable(R.drawable.progress_lav));
        minBar.setLayoutParams(new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, dp(6)));
        minBar.setPadding(0, 0, 0, 0);
        col2.addView(minBar, lp(10, 0));
        minSub = tv("", 10.5f, SUB);
        col2.addView(minSub, lp(6, 0));
        quotas.addView(col2, new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1));
        statePage.addView(quotas, lp(6, 12));
        entrance.add(quotas);

        LinearLayout topicCard = card();
        topicCard.addView(tv("关键词", 11, SUB));
        topicBox = new LinearLayout(this);
        topicBox.setOrientation(LinearLayout.VERTICAL);
        topicCard.addView(topicBox, lp(8, 0));
        statePage.addView(topicCard, lp(0, 12));
        entrance.add(topicCard);

        // 视频页
        LinearLayout videoPage = newPage();
        addSection(videoPage, "最近一次观看决定");
        LinearLayout decisionCard = card();
        decisionChip = tv("—", 11, 0xFFB75A93);
        decisionChip.setTypeface(display);
        decisionChip.setPadding(dp(9), dp(3), dp(9), dp(3));
        decisionChip.setBackground(roundBg(0xFFF8EDF4, 9, 0));
        decisionCard.addView(decisionChip);
        decisionStatus = tv("", 11, 0xFFB45309);
        decisionStatus.setPadding(dp(8), dp(3), dp(8), dp(3));
        decisionStatus.setBackground(roundBg(0xFFFDEBE4, 9, 0));
        decisionStatus.setVisibility(View.GONE);
        LinearLayout.LayoutParams dsl = new LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        dsl.topMargin = dp(6);
        decisionCard.addView(decisionStatus, dsl);
        decisionText = tv("还没有观看记录", 14.5f, TEXT);
        decisionText.setTypeface(display);
        decisionText.setLineSpacing(dp(3), 1f);
        decisionCard.addView(decisionText, lp(9, 0));
        decisionRefl = tv("", 12, 0xFF7E7590);
        decisionRefl.setLineSpacing(dp(3), 1f);
        decisionRefl.setPadding(dp(11), dp(9), dp(11), dp(9));
        decisionRefl.setBackground(roundBg(0xFFFAF7FC, 12, 0xFFF1ECF6));
        decisionCard.addView(decisionRefl, lp(9, 0));
        decisionErr = tv("", 11, AMBER_TX);
        decisionCard.addView(decisionErr, lp(6, 0));
        videoPage.addView(decisionCard, lp(6, 12));
        entrance.add(decisionCard);

        addSection(videoPage, "每条视频消耗（今天）");
        LinearLayout videoCard = card();
        videoBox = new LinearLayout(this);
        videoBox.setOrientation(LinearLayout.VERTICAL);
        videoCard.addView(videoBox);
        videoPage.addView(videoCard, lp(6, 12));
        entrance.add(videoCard);

        addSection(videoPage, "观看历史（今天）");
        LinearLayout historyCard = card();
        historyBox = new LinearLayout(this);
        historyBox.setOrientation(LinearLayout.VERTICAL);
        historyCard.addView(historyBox);
        videoPage.addView(historyCard, lp(6, 12));
        entrance.add(historyCard);

        // 对话页
        LinearLayout chatPage = newPage();
        addSection(chatPage, "最近对话");
        LinearLayout chatCard = card();
        chatBox = new LinearLayout(this);
        chatBox.setOrientation(LinearLayout.VERTICAL);
        chatCard.addView(chatBox);
        chatPage.addView(chatCard, lp(6, 12));
        entrance.add(chatCard);

        // 余额页
        LinearLayout moneyPage = newPage();
        addSection(moneyPage, "余额");
        LinearLayout billCard = card();
        balance = tv("¥-", 22, TEXT);
        balance.setTypeface(display);
        billCard.addView(balance);
        balanceSub = tv("", 11, SUB);
        billCard.addView(balanceSub, lp(5, 0));
        moneyPage.addView(billCard, lp(6, 10));
        entrance.add(billCard);
        TextView tip = tv("DeepSeek 余额每 15 分钟更新一次", 10.5f, 0xFFB2A9C0);
        tip.setGravity(Gravity.CENTER);
        moneyPage.addView(tip, lp(10, 0));

        scrollState = new ScrollView(this);
        scrollState.setFillViewport(true);
        scrollState.addView(statePage);
        scrollVideo = new ScrollView(this);
        scrollVideo.setFillViewport(true);
        scrollVideo.addView(videoPage);
        scrollChat = new ScrollView(this);
        scrollChat.setFillViewport(true);
        scrollChat.addView(chatPage);
        scrollMoney = new ScrollView(this);
        scrollMoney.setFillViewport(true);
        scrollMoney.addView(moneyPage);
        host.addView(scrollState, new FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
        host.addView(scrollVideo, new FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
        host.addView(scrollChat, new FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
        host.addView(scrollMoney, new FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
        scrollVideo.setVisibility(View.GONE);
        scrollChat.setVisibility(View.GONE);
        scrollMoney.setVisibility(View.GONE);

        updated = tv("更新于 --:--:--", 10.5f, 0xFFB2A9C0);
        updated.setGravity(Gravity.CENTER);
        outer.addView(updated);

        View line = new View(this);
        line.setBackgroundColor(0xFFF0EDF4);
        outer.addView(line, new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, dp(1)));

        LinearLayout nav = new LinearLayout(this);
        nav.setOrientation(LinearLayout.HORIZONTAL);
        nav.setBackgroundColor(0xFFFFFFFF);
        nav.setPadding(dp(12), dp(6), dp(12), dp(8));
        tabState = makeTab("状态", 0);
        tabChat = makeTab("对话", 1);
        tabVideo = makeTab("视频", 2);
        tabMoney = makeTab("余额", 3);
        nav.addView(tabState, new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1));
        nav.addView(tabChat, new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1));
        nav.addView(tabVideo, new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1));
        nav.addView(tabMoney, new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1));
        outer.addView(nav);
        styleTab(tabState, true);
        styleTab(tabChat, false);
        styleTab(tabVideo, false);
        styleTab(tabMoney, false);

        setContentView(outer);
        for (int i = 0; i < entrance.size(); i++) appear(entrance.get(i), i * 70);
    }

    private void startThreads() {
        Thread live = new Thread(new Runnable() { public void run() { liveLoop(); } });
        live.setDaemon(true);
        live.start();
        Thread refresh = new Thread(new Runnable() { public void run() {
            while (alive) { refreshNow(); sleepQuiet(2000); }
        } });
        refresh.setDaemon(true);
        refresh.start();
    }

    private void sleepQuiet(long ms) { try { Thread.sleep(ms); } catch (InterruptedException e) { } }

    private void liveLoop() {
        while (alive) {
            try {
                String q = URLEncoder.encode(digest, "UTF-8");
                String text = api("/api/live?since=" + q, "GET", null, 30000);
                JSONObject j = new JSONObject(text);
                String d = j.optString("digest", "");
                if (!d.isEmpty()) digest = d;
                if (j.optBoolean("changed", false)) refreshNow();
            } catch (Exception e) { sleepQuiet(1500); }
        }
    }

    private void toggle(final String path, final String busyLabel) {
        final boolean isWake = "/api/wake".equals(path);
        if (isWake) { wakeStarting = true; wakeRequestDone = false; }
        else if ("/api/sleep".equals(path)) { wakeStarting = false; wakeRequestDone = false; }
        wake.setEnabled(false);
        sleep.setEnabled(false);
        if (isWake) wake.setText(busyLabel); else sleep.setText(busyLabel);
        if (isWake && snap != null) render();
        new Thread(new Runnable() { public void run() {
            try { api(path, "POST", "{}", 30000); if (isWake) wakeRequestDone = true; }
            catch (Exception e) { lastError = String.valueOf(e.getMessage()); if (isWake) { wakeStarting = false; wakeRequestDone = false; } }
            refreshNow();
        } }).start();
    }

    private void refreshNow() {
        Snap s = new Snap();
        boolean quickOk = false;
        try {
            s.inter = new JSONObject(api("/api/interactions/state", "GET", null, 10000));
            s.chat = new JSONObject(api("/api/chat/state", "GET", null, 10000));
            s.watch = new JSONObject(api("/api/watch/state", "GET", null, 10000));
            s.video = new JSONObject(api("/api/video/status", "GET", null, 10000));
            try { s.history = new JSONObject(api("/api/watch/history", "GET", null, 10000)); } catch (Exception ignored) {}
            quickOk = true;
        } catch (Exception e) { lastError = String.valueOf(e.getMessage()); }
        Snap old = snap;
        if (old != null) {
            if (s.inter == null) s.inter = old.inter;
            if (s.chat == null) s.chat = old.chat;
            if (s.watch == null) s.watch = old.watch;
            if (s.video == null) s.video = old.video;
            if (s.history == null) s.history = old.history;
            s.bill = old.bill; s.recent = old.recent;
            s.state = old.state;
            s.topics = old.topics;
        }
        Snap cur = s;
        if (quickOk || old == null) snap = cur;
        ui.post(new Runnable() { public void run() { render(); } });
        try {
            JSONObject b = new JSONObject(api("/api/billing", "GET", null, 20000));
            JSONObject r = new JSONObject(api("/api/chat/recent", "GET", null, 20000));
            JSONObject st = null;
            try { st = new JSONObject(api("/api/state?since=0", "GET", null, 15000)); } catch (Exception ignore) { }
            JSONObject tp = null;
            try { tp = new JSONObject(api("/api/watch/topics", "GET", null, 12000)); } catch (Exception ignore) { }
            Snap n = new Snap();
            Snap base = snap != null ? snap : cur;
            n.inter = base.inter; n.chat = base.chat; n.watch = base.watch; n.video = base.video; n.bill = b; n.recent = r;
            n.state = st != null ? st : base.state;
            n.topics = tp != null ? tp : base.topics;
            snap = n;
        } catch (Exception e) { /* 慢数据失败不影响状态显示 */ }
        ui.post(new Runnable() { public void run() { render(); } });
    }

    private void render() {
        Snap s = snap;
        if (s == null) {
            setPill("离线", GREY_BG, GREY_TX);
            doing.setText("连不上服务");
            doingSub.setText(lastError == null ? "" : lastError);
            return;
        }
        JSONObject inter = s.inter, chat = s.chat, watch = s.watch, video = s.video, bill = s.bill, recent = s.recent;
        if (chat == null) chat = new JSONObject();
        if (watch == null) watch = new JSONObject();
        if (video == null) video = new JSONObject();
        if (inter == null) inter = new JSONObject();
        if (bill == null) bill = new JSONObject();
        if (recent == null) recent = new JSONObject();
        JSONObject pres = inter.optJSONObject("presence");
        String pstatus = pres != null ? pres.optString("status", "attention") : "attention";
        String plabel = pres != null ? pres.optString("label", pstatus) : "attention";
        String preason = pres != null ? pres.optString("reason", "") : "";
        boolean chatRunning = chat.optBoolean("running", false);
        boolean chatStarting = chat.optBoolean("starting", false);
        boolean watchRunning = watch.optBoolean("running", false);
        if (wakeStarting && wakeRequestDone && chatRunning && watchRunning && pres != null && pres.optBoolean("online", false)) { wakeStarting = false; wakeRequestDone = false; }
        JSONObject policy = inter.optJSONObject("policy");
        boolean policyEnabled = policy == null || policy.optBoolean("enabled", true);

        // 只信服务端 presence，不再拿本地缓存的旧 pending 去显示“正在回复”。
        // 否则服务已经停了，App 还可能抱着上一个快照显示“正在回复…”。
        boolean chatReplying = chatRunning && "replying".equals(pstatus);
        boolean chatSeeing = chatRunning && !chatReplying && "seeing".equals(pstatus);
        boolean chatOnline = chatRunning && "online".equals(pstatus);
        boolean closedBySwitch = !watchRunning && !chatRunning && !policyEnabled;
        boolean starting = wakeStarting || (!closedBySwitch && !watchRunning && !chatRunning && !chatReplying && !chatSeeing
            && (chatStarting || "preparing".equals(pstatus)));

        // 状态牌
        if (starting) setPill("正在启动", AMBER_BG, AMBER_TX);
        else if (closedBySwitch) setPill("已关闭", AMBER_BG, AMBER_TX);
        else if ("online".equals(pstatus) || "replying".equals(pstatus) || "seeing".equals(pstatus) || "deferred".equals(pstatus)) setPill(plabel, GREEN_BG, GREEN_TX);
        else if ("offline".equals(pstatus)) setPill(plabel, GREY_BG, GREY_TX);
        else setPill(plabel, AMBER_BG, AMBER_TX);

        // 现在在干嘛
        String d, dsub = "";
        String wphase = watch.optString("phase", "");
        boolean watchBusy = watchRunning && !"waiting".equals(wphase) && !"idle".equals(wphase);
        if (starting) { d = "正在启动"; dsub = "正在准备所有服务"; }
        else if ("deferred".equals(pstatus)) {
            boolean watchingNow = watchRunning && !"waiting".equals(wphase) && !"idle".equals(wphase);
            if (watchingNow) { d = "正在刷视频，等会儿回"; dsub = "主人给我发消息，我看到了"; }
            else { d = "看到了，但现在还不想回，等会儿回"; if (!watchRunning) dsub = "我在发呆"; else dsub = "我在休息"; }
        } else if (watchBusy && !chatReplying && !chatSeeing) {
            String phaseText = "listening".equals(wphase) ? "正在听音乐"
                : "model".equals(wphase) ? "正在挑选下一条视频"
                : "sharing".equals(wphase) ? "正在分享视频"
                : "comment-model".equals(wphase) ? "正在想评论"
                : "preparing".equals(wphase) ? "正在准备视频"
                : "正在刷视频";
            d = phaseText;
            JSONObject dec = watch.optJSONObject("lastDecision");
            if (dec != null) {
                String action = dec.optString("action", "");
                dsub = (action.isEmpty() ? "" : "刚判断：" + action + " — ") + dec.optString("reason", "");
            }
            JSONObject cv = watch.optJSONObject("currentVideo");
            if (cv != null) {
                String ct = cv.optString("title", "");
                if (!ct.isEmpty()) dsub = (dsub.isEmpty() ? "" : dsub + "\n") + "正在看：" + (ct.length() > 44 ? ct.substring(0, 44) + "…" : ct);
            }
            JSONObject cm = watch.optJSONObject("currentMusic");
            if (cm != null) {
                String mt = cm.optString("title", ""), ma = cm.optString("artist", "");
                if (!mt.isEmpty()) {
                    String shown = ma.isEmpty() ? mt : mt + " — " + ma;
                    dsub = (dsub.isEmpty() ? "" : dsub + "\n") + (cm.optBoolean("recognized", false) ? "配乐：" : "配乐（未认出歌名）：") + (shown.length() > 60 ? shown.substring(0, 60) + "…" : shown);
                }
            }
        } else if (chatReplying) { d = "正在回复…"; dsub = "在线 · 正在回复"; }
        else if (chatSeeing) { d = "主人给我发消息，我看到了"; dsub = "我在想什么时候回"; }
        else if (chatOnline) { d = "等主人发消息"; dsub = "等会儿再刷视频"; }
        else if (closedBySwitch) { d = "已关闭所有服务"; dsub = "点“一键启动”可以叫醒她"; }
        else if (chatRunning) { d = "在线待命"; dsub = preason; }
        else { d = "私信服务未运行"; dsub = preason; }
        doing.setText(d);
        doingSub.setText(dsub);

        // 按钮
        boolean active = watchRunning || chatRunning;
        if (starting) {
            wake.setVisibility(View.VISIBLE); sleep.setVisibility(View.GONE);
            wake.setEnabled(false); wake.setText("正在启动…");
        } else if (active) {
            wake.setVisibility(View.GONE); sleep.setVisibility(View.VISIBLE);
            sleep.setEnabled(true); sleep.setText("一键关闭");
        } else {
            wake.setVisibility(View.VISIBLE); sleep.setVisibility(View.GONE);
            wake.setEnabled(true); wake.setText("一键启动");
        }

        // 额度
        JSONObject daily = video.optJSONObject("daily");
        int requests = daily != null ? daily.optInt("requests", 0) : 0;
        int rlimit = daily != null ? daily.optInt("requestLimit", 0) : 0;
        req.setText(rlimit > 0 ? requests + " / " + rlimit : String.valueOf(requests));
        reqSub.setText(rlimit > 0 ? "剩 " + (daily != null ? daily.optInt("remainingRequests", 0) : 0) + " 次" : "不限");
        animateProgress(reqBar, rlimit > 0 ? (int) Math.min(100, Math.round(requests * 100.0 / rlimit)) : 0);
        double usedMin = daily != null ? daily.optDouble("usedSeconds", 0) / 60.0 : 0;
        int limitMin = daily != null ? daily.optInt("timeLimitMinutes", 0) : 0;
        min.setText(String.format(Locale.US, "%.1f / %d 分", usedMin, limitMin));
        animateProgress(minBar, limitMin > 0 ? (int) Math.min(100, Math.round(usedMin * 100.0 / limitMin)) : 0);
        boolean allowed = video.optBoolean("allowed", false);
        String vreason = video.optString("reason", "");
        minSub.setText(allowed ? "可观看" : vreason);

        // 余额
        JSONObject bal = bill.optJSONObject("balance");
        if (bal != null) {
            balance.setText("¥" + bal.optString("totalBalance", "-"));
            StringBuilder sb = new StringBuilder();
            if (bill.has("todayUsage")) sb.append("今日估算消耗 ¥").append(String.format(Locale.US, "%.2f", bill.optDouble("costToday", 0)));
            if (bill.has("todaySpent")) {
                sb.append(sb.length() > 0 ? " · " : "").append("余额实际变化 ¥").append(String.format(Locale.US, "%.2f", bill.optDouble("todaySpent", 0)));
                if (bill.has("todayBaselineAt")) sb.append("（自 ").append(hhmm(String.valueOf(bill.optLong("todayBaselineAt", 0)))).append(" 起）");
            }
            String fetched = bill.optString("fetchedAt", "");
            if (!fetched.isEmpty()) sb.append(sb.length() > 0 ? " · " : "").append("余额更新于 ").append(hhmm(fetched));
            balanceSub.setText(sb.toString());
        } else {
            balance.setText("¥-");
            balanceSub.setText(bill.optString("lastError", "还没有余额数据"));
        }

        // 最近一次观看决定（含反思）
        JSONObject lastDec = watch.optJSONObject("lastDecision");
        String lastErr = watch.optString("lastError", "");
        if (lastDec != null && !lastDec.optString("action", "").isEmpty()) {
            String action = lastDec.optString("action", "");
            String chip = actionLabel(action);
            String reason = lastDec.optString("reason", "（没写理由）");
            String refl = lastDec.optString("reflection", "");
            if (!chip.equals(lastDecisionChip)) { lastDecisionChip = chip; decisionChip.setText(chip); pop(decisionChip); }
            if (!reason.equals(lastDecisionText)) { lastDecisionText = reason; decisionText.setText(reason); pop(decisionText); }
            decisionRefl.setVisibility(refl.isEmpty() ? View.GONE : View.VISIBLE);
            if (!refl.isEmpty() && !refl.equals(lastDecisionRefl)) {
                lastDecisionRefl = refl;
                decisionRefl.setText(refl);
                decisionRefl.setAlpha(0f);
                decisionRefl.animate().alpha(1f).setDuration(280).start();
            }
        } else {
            lastDecisionChip = ""; lastDecisionText = "";
            decisionChip.setText("—");
            decisionText.setText(lastErr.isEmpty() ? "还没有观看记录" : "最近一次失败");
            decisionRefl.setVisibility(View.GONE);
        }
        decisionErr.setVisibility(lastErr.isEmpty() ? View.GONE : View.VISIBLE);
        if (!lastErr.isEmpty()) decisionErr.setText(lastErr);

        renderVideos(bill, s.topics);
        renderHistory(s.history, watch);
        renderTopics(s.topics);
        renderChat(recent);

        String nowText = new SimpleDateFormat("HH:mm:ss", Locale.US).format(new Date());
        String ut = "更新于 " + nowText;
        if (!ut.equals(updated.getText().toString())) updated.setText(ut);
        String curPill = pill.getText().toString();
        if (!curPill.equals(lastPill)) { lastPill = curPill; pop(pill); }
        String curDoing = doing.getText().toString();
        if (!curDoing.equals(lastDoing)) { lastDoing = curDoing; pop(doing); }
        String curDoingSub = doingSub.getText().toString();
        if (!curDoingSub.equals(lastDoingSub)) { lastDoingSub = curDoingSub; pop(doingSub); }
        String curReq = req.getText().toString();
        if (!curReq.equals(lastReq)) { lastReq = curReq; pop(req); }
        String curMin = min.getText().toString();
        if (!curMin.equals(lastMin)) { lastMin = curMin; pop(min); }
        String curBal = balance.getText().toString();
        if (!curBal.equals(lastBal)) { lastBal = curBal; pop(balance); }
    }

    private void setPill(String text, int bg, int fg) {
        pill.setText(text);
        pill.setTextColor(fg);
        pill.setBackground(roundBg(bg, 99, 0));
    }

    private String actionLabel(String action) {
        if ("stay".equals(action)) return "停留";
        if ("skip".equals(action)) return "换片";
        if ("search".equals(action)) return "搜索";
        if ("share".equals(action)) return "分享";
        if ("comment".equals(action)) return "评论";
        if ("stop".equals(action)) return "结束";
        if ("watch".equals(action)) return "观看";
        return action == null || action.isEmpty() ? "—" : action;
    }

    private void renderTopics(JSONObject topics) {
        if (topicBox == null) return;
        JSONArray list = topics != null ? topics.optJSONArray("today") : null;
        if (list == null || list.length() == 0) list = topics != null ? topics.optJSONArray("favorite") : null;
        StringBuilder key = new StringBuilder();
        if (list != null) for (int i = 0; i < Math.min(8, list.length()); i++) {
            JSONObject o = list.optJSONObject(i);
            if (o != null) key.append(o.optString("topic", "")).append('|').append(o.optInt("count", 0)).append(';');
        }
        if (lastTopicsKey != null && key.toString().equals(lastTopicsKey)) return;
        lastTopicsKey = key.toString();
        topicBox.removeAllViews();
        if (list == null || list.length() == 0) {
            topicBox.addView(tv("今天还没统计到标签", 11.5f, SUB));
            return;
        }
        int avail = getResources().getDisplayMetrics().widthPixels - dp(64);
        LinearLayout row = null;
        int used = 0;
        int shown = Math.min(8, list.length());
        for (int i = 0; i < shown; i++) {
            JSONObject o = list.optJSONObject(i);
            if (o == null) continue;
            String text = "#" + o.optString("topic", "") + " " + o.optInt("count", 0);
            TextView chip = tv(text, 11, 0xFFB75A93);
            chip.setPadding(dp(9), dp(4), dp(9), dp(4));
            chip.setBackground(roundBg(0xFFF8EDF4, 9, 0));
            android.graphics.Paint paint = new android.graphics.Paint();
            paint.setTextSize(11 * getResources().getDisplayMetrics().scaledDensity);
            int w = (int) paint.measureText(text) + dp(18);
            if (row == null || used + w + dp(6) > avail) {
                row = new LinearLayout(this);
                row.setOrientation(LinearLayout.HORIZONTAL);
                LinearLayout.LayoutParams rl = new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
                rl.topMargin = dp(6);
                topicBox.addView(row, rl);
                used = 0;
            }
            LinearLayout.LayoutParams cl = new LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT);
            cl.rightMargin = dp(6);
            row.addView(chip, cl);
            used += w + dp(6);
            chip.setAlpha(0f);
            chip.animate().alpha(1f).setDuration(220).setStartDelay(i * 35).start();
        }
    }

    private void renderVideos(JSONObject bill, JSONObject topics) {
        JSONArray videos = bill.optJSONArray("videos");
        JSONObject tagMap = topics != null ? topics.optJSONObject("videos") : null;
        StringBuilder key = new StringBuilder();
        if (videos != null) for (int i = 0; i < Math.min(5, videos.length()); i++) {
            JSONObject v = videos.optJSONObject(i); if (v == null) continue;
            key.append(v.optString("id", "")).append('|').append(v.optInt("decisions", 0)).append('|').append(v.optLong("totalTokens", 0)).append(';');
        }
        if (tagMap != null) for (int i = 0; i < Math.min(5, videos == null ? 0 : videos.length()); i++) {
            JSONObject v = videos.optJSONObject(i); if (v == null) continue;
            JSONArray tg = tagMap.optJSONArray(v.optString("id", ""));
            if (tg != null) for (int k = 0; k < tg.length(); k++) key.append(tg.optString(k, "")).append(',');
            key.append(';');
        }
        if (lastVideosKey != null && key.toString().equals(lastVideosKey)) return;
        lastVideosKey = key.toString();
        videoBox.removeAllViews();
        if (videos == null || videos.length() == 0) {
            TextView empty = tv("今天还没有观看记录", 12.5f, SUB);
            empty.setGravity(Gravity.CENTER);
            videoBox.addView(empty, lp(8, 6));
            return;
        }
        int shown = Math.min(5, videos.length());
        for (int i = 0; i < shown; i++) {
            JSONObject v = videos.optJSONObject(i);
            if (v == null) continue;
            if (i > 0) {
                View line = new View(this);
                line.setBackgroundColor(0xFFF1EEF5);
                LinearLayout.LayoutParams dl = new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, dp(1));
                dl.topMargin = dp(9); dl.bottomMargin = dp(9);
                videoBox.addView(line, dl);
            }
            LinearLayout block = new LinearLayout(this);
            block.setOrientation(LinearLayout.VERTICAL);
            String author = v.optString("author", "");
            block.addView(tv("@" + (author.isEmpty() ? "未知作者" : author), 11, 0xFF8C8698));
            String title = v.optString("title", v.optString("id", "未知作品"));
            TextView t1 = tv(title, 12.5f, TEXT);
            t1.setMaxLines(2);
            t1.setEllipsize(android.text.TextUtils.TruncateAt.END);
            block.addView(t1, lp(2, 0));
            long total = v.optLong("totalTokens", 0);
            String tok = total >= 1000 ? String.format(Locale.US, "%.1fk", total / 1000.0) : String.valueOf(total);
            String cost = v.has("estimatedCost") ? " · " + String.format(Locale.US, "约¥%.3f", v.optDouble("estimatedCost", 0)) : "";
            block.addView(tv(v.optInt("decisions", 0) + " 次 · 消耗 " + tok + " tokens" + cost, 10.5f, SUB), lp(3, 0));
            JSONArray tags = tagMap != null ? tagMap.optJSONArray(v.optString("id", "")) : null;
            if (tags != null && tags.length() > 0) {
                StringBuilder tb = new StringBuilder();
                for (int k = 0; k < Math.min(4, tags.length()); k++) {
                    String tg = tags.optString(k, "");
                    if (tg.isEmpty()) continue;
                    if (tb.length() > 0) tb.append("  ");
                    tb.append("#").append(tg);
                }
                if (tb.length() > 0) block.addView(tv(tb.toString(), 10.5f, 0xFFB75A93), lp(3, 0));
            }
            block.setAlpha(0f);
            block.setTranslationY(dp(6));
            videoBox.addView(block);
            block.animate().alpha(1f).translationY(0f).setDuration(260).setStartDelay(i * 45).start();
        }
    }

    private void renderHistory(JSONObject history, JSONObject watch) {
        if (historyBox == null) return;
        JSONArray videos = history != null ? history.optJSONArray("videos") : null;
        StringBuilder key = new StringBuilder();
        if (videos != null) for (int i = 0; i < Math.min(6, videos.length()); i++) {
            JSONObject v = videos.optJSONObject(i); if (v == null) continue;
            key.append(v.optString("id", "")).append('|').append(v.optInt("viewedSeconds", 0)).append('|').append(v.optBoolean("finished", false)).append('|');
            JSONArray spans = v.optJSONArray("spans");
            if (spans != null) for (int k = 0; k < Math.min(4, spans.length()); k++) key.append(spans.optJSONObject(k) != null ? spans.optJSONObject(k).optString("label", "") : "").append(',');
            key.append(';');
        }
        if (lastHistoryKey != null && key.toString().equals(lastHistoryKey)) {
            renderDecisionStatus(history, watch);
            return;
        }
        lastHistoryKey = key.toString();
        historyBox.removeAllViews();
        if (videos == null || videos.length() == 0) {
            TextView empty = tv("今天还没有观看历史", 12.5f, SUB);
            empty.setGravity(Gravity.CENTER);
            historyBox.addView(empty, lp(8, 6));
            renderDecisionStatus(history, watch);
            return;
        }
        int shown = Math.min(6, videos.length());
        for (int i = 0; i < shown; i++) {
            JSONObject v = videos.optJSONObject(i);
            if (v == null) continue;
            if (i > 0) {
                View line = new View(this);
                line.setBackgroundColor(0xFFF1EEF5);
                LinearLayout.LayoutParams dl = new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, dp(1));
                dl.topMargin = dp(9); dl.bottomMargin = dp(9);
                historyBox.addView(line, dl);
            }
            LinearLayout block = new LinearLayout(this);
            block.setOrientation(LinearLayout.VERTICAL);
            String author = v.optString("author", "");
            block.addView(tv("@" + (author.isEmpty() ? "未知作者" : author), 11, 0xFF8C8698));
            String title = v.optString("title", v.optString("id", "未知作品"));
            TextView t1 = tv(title, 12.5f, TEXT);
            t1.setMaxLines(2);
            t1.setEllipsize(android.text.TextUtils.TruncateAt.END);
            block.addView(t1, lp(2, 0));
            JSONArray spans = v.optJSONArray("spans");
            StringBuilder sb = new StringBuilder();
            if (spans != null) for (int k = 0; k < Math.min(4, spans.length()); k++) {
                JSONObject sp = spans.optJSONObject(k);
                if (sp == null) continue;
                String label = sp.optString("label", "");
                if (label.isEmpty()) continue;
                if (sb.length() > 0) sb.append("、");
                sb.append(label);
            }
            String when = sb.length() > 0 ? sb.toString() : "—";
            String stat = (v.optBoolean("finished", false) ? "已看完" : "正在看") + " · 看了 " + v.optInt("viewedSeconds", 0) + " 秒";
            block.addView(tv(when, 10.5f, 0xFF8C8698), lp(3, 0));
            block.addView(tv(stat, 10.5f, 0xFFB75A93), lp(2, 0));
            historyBox.addView(block);
        }
        renderDecisionStatus(history, watch);
    }

    private void renderDecisionStatus(JSONObject history, JSONObject watch) {
        if (decisionStatus == null) return;
        JSONArray videos = history != null ? history.optJSONArray("videos") : null;
        String curId = watch != null && watch.optJSONObject("currentVideo") != null ? watch.optJSONObject("currentVideo").optString("id", "") : "";
        String phase = watch != null ? watch.optString("phase", "") : "";
        boolean running = watch != null && watch.optBoolean("running", false);
        boolean watchingNow = running && !"waiting".equals(phase) && !"idle".equals(phase);
        boolean found = false, finished = false;
        if (videos != null && !curId.isEmpty()) for (int i = 0; i < videos.length(); i++) {
            JSONObject v = videos.optJSONObject(i);
            if (v != null && curId.equals(v.optString("id", ""))) { found = true; finished = v.optBoolean("finished", false); break; }
        }
        if (found || (watchingNow && !curId.isEmpty())) {
            decisionStatus.setVisibility(View.VISIBLE);
            decisionStatus.setText(watchingNow ? "正在看" : "已看完");
        } else if (videos != null && videos.length() > 0) {
            decisionStatus.setVisibility(View.VISIBLE);
            decisionStatus.setText(videos.optJSONObject(0) != null && videos.optJSONObject(0).optBoolean("finished", false) ? "已看完" : "正在看");
        } else {
            decisionStatus.setVisibility(View.GONE);
        }
    }

    private void renderChat(JSONObject recent) {
        JSONArray messages = recent.optJSONArray("messages");
        StringBuilder key = new StringBuilder();
        if (messages != null) for (int i = Math.max(0, messages.length() - 8); i < messages.length(); i++) {
            JSONObject m = messages.optJSONObject(i); if (m != null) key.append(m.optString("id", "")).append('|').append(m.optString("text", "")).append('|').append(m.optString("at", "")).append(';');
        }
        if (lastChatKey != null && key.toString().equals(lastChatKey)) return;
        lastChatKey = key.toString();
        chatBox.removeAllViews();
        if (messages == null || messages.length() == 0) {
            TextView empty = tv("暂时没有新对话", 12.5f, SUB);
            chatBox.addView(empty, lp(2, 2));
            return;
        }
        int start = Math.max(0, messages.length() - 8);
        boolean first = true;
        for (int i = messages.length() - 1; i >= start; i--) {
            JSONObject m = messages.optJSONObject(i);
            if (m == null) continue;
            boolean mine = "outgoing".equals(m.optString("sender", ""));
            String at = m.optString("at", "");
            String time = at.contains("T") ? hhmm(at) : at;
            String kind = m.optString("kind", "");
            String text = m.optString("text", "");
            if (text.isEmpty() && "video".equals(kind)) text = "🎬 转发了视频" + (m.optString("mediaAuthor", "").isEmpty() ? "" : "（@" + m.optString("mediaAuthor", "") + "）");
            if (text.isEmpty()) text = "（消息）";
            if (text.length() > 120) text = text.substring(0, 120) + "…";
            LinearLayout line = new LinearLayout(this);
            line.setOrientation(LinearLayout.HORIZONTAL);
            TextView tvTime = tv(time, 10.5f, 0xFFC3AFC6);
            tvTime.setLayoutParams(new LinearLayout.LayoutParams(dp(46), LinearLayout.LayoutParams.WRAP_CONTENT));
            line.addView(tvTime);
            TextView body = tv((mine ? "小鱼：" : "主人：") + text, 12.5f, mine ? NAVY : 0xFFC24F7E);
            line.addView(body, new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1));
            if (!first) line.setPadding(0, dp(6), 0, 0);
            first = false;
            line.setAlpha(0f);
            line.setTranslationY(dp(6));
            chatBox.addView(line);
            line.animate().alpha(1f).translationY(0f).setDuration(260).setInterpolator(new DecelerateInterpolator()).start();
        }
    }

    private boolean awaitingReply(JSONObject chat) {
        JSONArray events = chat.optJSONArray("events");
        if (events == null) return false;
        String lastRecv = null, lastSent = null;
        for (int i = 0; i < events.length(); i++) {
            JSONObject e = events.optJSONObject(i);
            if (e == null) continue;
            String type = e.optString("type", "");
            String at = e.optString("at", "");
            if ("message.received".equals(type) && (lastRecv == null || at.compareTo(lastRecv) > 0)) lastRecv = at;
            if ("reply.sent".equals(type) && (lastSent == null || at.compareTo(lastSent) > 0)) lastSent = at;
        }
        if (lastRecv == null) return false;
        if (lastSent != null && lastSent.compareTo(lastRecv) >= 0) return false;
        Long ms = parseIso(lastRecv);
        return ms != null && System.currentTimeMillis() - ms < 60000;
    }

    private Long parseIso(String value) {
        try {
            SimpleDateFormat f = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US);
            f.setTimeZone(TimeZone.getTimeZone("UTC"));
            Date d = f.parse(value);
            return d == null ? null : d.getTime();
        } catch (Exception e) { return null; }
    }

    private String hhmm(String iso) {
        Long ms = parseIso(iso);
        if (ms == null) {
            try { ms = Long.parseLong(iso.trim()); } catch (Exception e) { ms = null; }
        }
        if (ms == null) return iso;
        SimpleDateFormat f = new SimpleDateFormat("HH:mm", Locale.US);
        f.setTimeZone(TimeZone.getTimeZone("Asia/Shanghai"));
        return f.format(new Date(ms));
    }

    private void bootstrap() throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(BASE + "/api/bootstrap").openConnection();
        c.setConnectTimeout(6000);
        c.setReadTimeout(8000);
        c.setUseCaches(false);
        int code = c.getResponseCode();
        InputStream in = code >= 400 ? c.getErrorStream() : c.getInputStream();
        String text = readAll(in);
        c.disconnect();
        if (code >= 400) throw new Exception("bootstrap HTTP " + code);
        token = new JSONObject(text).optString("token", "");
    }

    private String api(String path, String method, String body, int readTimeout) throws Exception {
        for (int attempt = 0; attempt < 2; attempt++) {
            if (token.isEmpty()) bootstrap();
            HttpURLConnection c = (HttpURLConnection) new URL(BASE + path).openConnection();
            c.setRequestMethod(method);
            c.setConnectTimeout(6000);
            c.setReadTimeout(readTimeout);
            c.setUseCaches(false);
            c.setRequestProperty("x-session-token", token);
            if (body != null) {
                c.setDoOutput(true);
                c.setRequestProperty("content-type", "application/json");
                byte[] data = body.getBytes(StandardCharsets.UTF_8);
                c.setFixedLengthStreamingMode(data.length);
                OutputStream out = c.getOutputStream();
                out.write(data);
                out.close();
            }
            int code = c.getResponseCode();
            InputStream in = code >= 400 ? c.getErrorStream() : c.getInputStream();
            String text = readAll(in);
            c.disconnect();
            if (code == 403 && attempt == 0) { bootstrap(); continue; }
            if (code >= 400) throw new Exception("HTTP " + code + " " + (text.length() > 120 ? text.substring(0, 120) : text));
            return text;
        }
        throw new Exception("请求失败");
    }

    private String readAll(InputStream in) throws Exception {
        if (in == null) return "";
        ByteArrayOutputStream bos = new ByteArrayOutputStream();
        byte[] buf = new byte[4096];
        int n;
        while ((n = in.read(buf)) > 0) bos.write(buf, 0, n);
        in.close();
        return new String(bos.toByteArray(), StandardCharsets.UTF_8);
    }

    @Override protected void onDestroy() {
        alive = false;
        super.onDestroy();
    }
}
