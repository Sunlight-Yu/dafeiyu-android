package com.dafeiyu.status;

import android.app.Activity;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.widget.Button;
import android.widget.LinearLayout;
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
import java.util.Date;
import java.util.Locale;
import java.util.TimeZone;

/** 原生状态看板：直连本机 3218 接口，长轮询 /api/live 实时刷新，不再走 WebView。 */
public class MainActivity extends Activity {
    private static final String BASE = "http://127.0.0.1:3218";
    private static final int BG = 0xFF0B1020, CARD = 0xFF141C33, TEXT = 0xFFE8EDFF, SUB = 0xFF9AA3C0;
    private static final int GREEN = 0xFF4ADE80, AMBER = 0xFFFBBF24, PINK = 0xFFFCA5A5;

    private TextView pill, doing, doingSub, req, reqSub, min, minSub, chatList, balance, balanceSub;
    private Button wake, sleep;
    private String token = "";
    private volatile String digest = "";
    private volatile boolean alive = true;
    private volatile Snap snap;
    private volatile String lastError = "";
    private final Handler ui = new Handler(Looper.getMainLooper());

    private static class Snap { JSONObject inter, chat, watch, video, bill, recent; }

    private int dp(int v) { return (int) TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v, getResources().getDisplayMetrics()); }
    private GradientDrawable roundBg(int color, int radius) { GradientDrawable g = new GradientDrawable(); g.setColor(color); g.setCornerRadius(dp(radius)); return g; }
    private TextView tv(String text, float sp, int color) { TextView t = new TextView(this); t.setText(text); t.setTextSize(sp); t.setTextColor(color); return t; }
    private LinearLayout.LayoutParams lp(int top, int bottom) { LinearLayout.LayoutParams p = new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT); p.topMargin = dp(top); p.bottomMargin = dp(bottom); return p; }
    private LinearLayout card() { LinearLayout c = new LinearLayout(this); c.setOrientation(LinearLayout.VERTICAL); c.setBackground(roundBg(CARD, 16)); c.setPadding(dp(14), dp(12), dp(14), dp(12)); return c; }

    @Override protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        buildUi();
        startThreads();
    }

    private void buildUi() {
        ScrollView scroll = new ScrollView(this);
        scroll.setBackgroundColor(BG);
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setPadding(dp(14), dp(16), dp(14), dp(20));
        scroll.addView(root);

        LinearLayout header = new LinearLayout(this);
        header.setOrientation(LinearLayout.HORIZONTAL);
        header.setGravity(Gravity.CENTER_VERTICAL);
        TextView title = tv("阳光的大肥鱼", 22, TEXT);
        title.setTypeface(Typeface.DEFAULT_BOLD);
        header.addView(title, new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1));
        pill = tv("连接中…", 11, SUB);
        pill.setPadding(dp(9), dp(3), dp(9), dp(3));
        pill.setBackground(roundBg(0xFF1C2440, 99));
        header.addView(pill);
        root.addView(header, lp(0, 12));

        LinearLayout now = card();
        now.addView(tv("现在在干嘛", 12, SUB));
        doing = tv("…", 20, TEXT);
        doing.setTypeface(Typeface.DEFAULT_BOLD);
        now.addView(doing, lp(6, 0));
        doingSub = tv("", 12, SUB);
        now.addView(doingSub, lp(4, 0));
        wake = new Button(this);
        wake.setText("🌞 一键启动");
        wake.setAllCaps(false);
        wake.setTextSize(15);
        wake.setTextColor(0xFF08111F);
        wake.setTypeface(Typeface.DEFAULT_BOLD);
        GradientDrawable wg = new GradientDrawable(GradientDrawable.Orientation.LEFT_RIGHT, new int[]{0xFF2F6BFF, 0xFF4ADE80});
        wg.setCornerRadius(dp(12));
        wake.setBackground(wg);
        wake.setOnClickListener(new View.OnClickListener() { public void onClick(View v) { toggle("/api/wake", "启动中…"); } });
        now.addView(wake, lp(10, 0));
        sleep = new Button(this);
        sleep.setText("⏹ 一键关闭");
        sleep.setAllCaps(false);
        sleep.setTextSize(14);
        sleep.setTextColor(PINK);
        GradientDrawable sg = new GradientDrawable();
        sg.setColor(0xFF2A1113);
        sg.setCornerRadius(dp(12));
        sg.setStroke(dp(1), 0xFF7F1D1D);
        sleep.setBackground(sg);
        sleep.setOnClickListener(new View.OnClickListener() { public void onClick(View v) { toggle("/api/sleep", "关闭中…"); } });
        now.addView(sleep, lp(8, 0));
        root.addView(now, lp(0, 10));

        LinearLayout row = new LinearLayout(this);
        row.setOrientation(LinearLayout.HORIZONTAL);
        LinearLayout reqCard = card();
        reqCard.addView(tv("今日请求", 12, SUB));
        req = tv("-", 20, TEXT);
        reqCard.addView(req, lp(6, 0));
        reqSub = tv("", 11, SUB);
        reqCard.addView(reqSub, lp(4, 0));
        LinearLayout.LayoutParams lpw = new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1);
        lpw.rightMargin = dp(5);
        row.addView(reqCard, lpw);
        LinearLayout minCard = card();
        minCard.addView(tv("今日观看", 12, SUB));
        min = tv("-", 20, TEXT);
        minCard.addView(min, lp(6, 0));
        minSub = tv("", 11, SUB);
        minCard.addView(minSub, lp(4, 0));
        LinearLayout.LayoutParams lpm = new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1);
        lpm.leftMargin = dp(5);
        row.addView(minCard, lpm);
        root.addView(row, lp(0, 10));

        LinearLayout chatCard = card();
        chatCard.addView(tv("最近对话", 12, SUB));
        chatList = tv("载入中…", 13, TEXT);
        chatList.setLineSpacing(dp(3), 1f);
        chatCard.addView(chatList, lp(6, 0));
        root.addView(chatCard, lp(0, 10));

        LinearLayout billCard = card();
        billCard.addView(tv("余额 · 每 15 分钟更新", 12, SUB));
        balance = tv("¥-", 20, TEXT);
        billCard.addView(balance, lp(6, 0));
        balanceSub = tv("", 11, SUB);
        billCard.addView(balanceSub, lp(4, 0));
        root.addView(billCard, lp(0, 0));

        setContentView(scroll);
    }

    private void startThreads() {
        Thread live = new Thread(new Runnable() { public void run() { liveLoop(); } });
        live.setDaemon(true);
        live.start();
        Thread refresh = new Thread(new Runnable() { public void run() {
            while (alive) { refreshNow(); sleepQuiet(4000); }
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
        wake.setEnabled(false);
        sleep.setEnabled(false);
        if ("/api/wake".equals(path)) wake.setText(busyLabel); else sleep.setText(busyLabel);
        new Thread(new Runnable() { public void run() {
            try { api(path, "POST", "{}", 30000); } catch (Exception e) { lastError = String.valueOf(e.getMessage()); }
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
            quickOk = true;
        } catch (Exception e) { lastError = String.valueOf(e.getMessage()); }
        Snap old = snap;
        if (old != null) {
            if (s.inter == null) s.inter = old.inter;
            if (s.chat == null) s.chat = old.chat;
            if (s.watch == null) s.watch = old.watch;
            if (s.video == null) s.video = old.video;
            s.bill = old.bill; s.recent = old.recent;
        }
        Snap cur = s;
        if (quickOk || old == null) { snap = cur; }
        ui.post(new Runnable() { public void run() { render(); } });
        // 慢数据（余额 15 分钟缓存、最近对话读会话）单独取，不拖慢状态显示
        try {
            JSONObject b = new JSONObject(api("/api/billing", "GET", null, 20000));
            JSONObject r = new JSONObject(api("/api/chat/recent", "GET", null, 20000));
            Snap n = new Snap();
            Snap base = snap != null ? snap : cur;
            n.inter = base.inter; n.chat = base.chat; n.watch = base.watch; n.video = base.video; n.bill = b; n.recent = r;
            snap = n;
        } catch (Exception e) { /* 慢数据失败不影响状态显示 */ }
        ui.post(new Runnable() { public void run() { render(); } });
    }

    private void render() {
        Snap s = snap;
        if (s == null) {
            pill.setText("离线");
            pill.setBackground(roundBg(0xFF3A1114, 99));
            doing.setText("⛔ 连不上大肥鱼服务");
            doingSub.setText(lastError == null ? "" : lastError);
            return;
        }
        JSONObject inter = s.inter, chat = s.chat, watch = s.watch, video = s.video, bill = s.bill, recent = s.recent;
        JSONObject pres = inter.optJSONObject("presence");
        String pstatus = pres != null ? pres.optString("status", "attention") : "attention";
        String plabel = pres != null ? pres.optString("label", pstatus) : "attention";
        String preason = pres != null ? pres.optString("reason", "") : "";
        boolean chatRunning = chat.optBoolean("running", false);
        boolean chatStarting = chat.optBoolean("starting", false);
        boolean watchRunning = watch.optBoolean("running", false);
        JSONObject policy = inter.optJSONObject("policy");
        boolean policyEnabled = policy == null || policy.optBoolean("enabled", true);

        boolean phaseReplying = false, phaseSeeing = false;
        JSONArray contacts = chat.optJSONArray("contacts");
        if (contacts != null) {
            for (int i = 0; i < contacts.length(); i++) {
                JSONObject c = contacts.optJSONObject(i);
                if (c == null) continue;
                JSONObject p = c.optJSONObject("pending");
                String ph = p != null ? p.optString("phase", "") : "";
                if ("model".equals(ph) || "sending".equals(ph) || "outbound-wait".equals(ph) || "recovering".equals(ph)) phaseReplying = true;
                if ("reading".equals(ph) || "observing".equals(ph)) phaseSeeing = true;
            }
        }
        boolean chatReplying = "replying".equals(pstatus) || phaseReplying;
        boolean awaiting = awaitingReply(chat);
        boolean chatSeeing = !chatReplying && ("seeing".equals(pstatus) || phaseSeeing || awaiting);
        boolean chatOnline = chatRunning && "online".equals(pstatus);
        boolean closedBySwitch = !watchRunning && !chatRunning && !policyEnabled;
        boolean starting = !closedBySwitch && !watchRunning && !chatRunning && !chatReplying && !chatSeeing
            && (chatStarting || "preparing".equals(pstatus) || ("attention".equals(pstatus) && (plabel + preason).matches(".*(准备|启动|核对).*")));

        // 状态牌
        pill.setText(plabel);
        if ("online".equals(pstatus) || "replying".equals(pstatus) || "seeing".equals(pstatus)) pill.setBackground(roundBg(0xFF12351F, 99));
        else if ("offline".equals(pstatus)) pill.setBackground(roundBg(0xFF3A1114, 99));
        else pill.setBackground(roundBg(0xFF3A2E12, 99));
        if (closedBySwitch) { pill.setText("已关闭"); pill.setBackground(roundBg(0xFF3A2E12, 99)); }

        // 现在在干嘛
        String d, dsub = "";
        if (watchRunning) {
            d = "📺 正在刷视频 · " + watch.optString("phase", "");
            JSONObject dec = watch.optJSONObject("lastDecision");
            if (dec != null) {
                String action = dec.optString("action", "");
                dsub = (action.isEmpty() ? "" : "刚判断：" + action + " — ") + dec.optString("reason", "");
            }
        } else if (chatReplying) { d = "💬 正在回复…"; dsub = "在线 · 正在回复"; }
        else if (chatSeeing) { d = "👀 看到主人消息了"; dsub = "在线 · 看到主人消息了"; }
        else if (chatOnline) { d = "💬 在线聊天 · 等主人发消息"; dsub = plabel; }
        else if (closedBySwitch) { d = "⏸ 已关闭所有服务"; dsub = "需要时点“一键启动”。"; }
        else if (chatRunning) { d = "😴 在线待命"; dsub = preason; }
        else { d = "⛔ 私信服务未运行"; dsub = preason; }
        doing.setText(d);
        doingSub.setText(dsub);

        // 按钮
        boolean active = watchRunning || chatRunning;
        if (active) {
            wake.setVisibility(View.GONE); sleep.setVisibility(View.VISIBLE);
            sleep.setEnabled(true); sleep.setText("⏹ 一键关闭");
        } else if (starting) {
            wake.setVisibility(View.VISIBLE); sleep.setVisibility(View.GONE);
            wake.setEnabled(false); wake.setText("正在启动…");
        } else {
            wake.setVisibility(View.VISIBLE); sleep.setVisibility(View.GONE);
            wake.setEnabled(true); wake.setText("🌞 一键启动");
        }

        // 额度
        JSONObject daily = video.optJSONObject("daily");
        int requests = daily != null ? daily.optInt("requests", 0) : 0;
        int rlimit = daily != null ? daily.optInt("requestLimit", 0) : 0;
        req.setText(rlimit > 0 ? requests + " / " + rlimit : String.valueOf(requests));
        reqSub.setText(rlimit > 0 ? "剩 " + (daily != null ? daily.optInt("remainingRequests", 0) : 0) + " 次" : "不限");
        double usedMin = daily != null ? daily.optDouble("usedSeconds", 0) / 60.0 : 0;
        int limitMin = daily != null ? daily.optInt("timeLimitMinutes", 0) : 0;
        min.setText(String.format(Locale.US, "%.1f / %d 分", usedMin, limitMin));
        boolean allowed = video.optBoolean("allowed", false);
        String vreason = video.optString("reason", "");
        minSub.setText(allowed ? "可观看" : vreason);

        // 余额
        JSONObject bal = bill.optJSONObject("balance");
        if (bal != null) {
            balance.setText("¥" + bal.optString("totalBalance", "-"));
            StringBuilder sb = new StringBuilder();
            if (bill.has("todayUsage")) sb.append("今日估算消耗 ¥").append(String.format(Locale.US, "%.2f", bill.optDouble("costToday", 0)));
            String fetched = bill.optString("fetchedAt", "");
            if (!fetched.isEmpty()) sb.append(sb.length() > 0 ? " · " : "").append("余额更新于 ").append(hhmm(fetched));
            balanceSub.setText(sb.toString());
        } else {
            balance.setText("¥-");
            balanceSub.setText(bill.optString("lastError", "还没有余额数据"));
        }

        // 最近对话
        chatList.setText(buildChat(recent));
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
        if (ms == null) return iso;
        SimpleDateFormat f = new SimpleDateFormat("HH:mm", Locale.US);
        f.setTimeZone(TimeZone.getTimeZone("Asia/Shanghai"));
        return f.format(new Date(ms));
    }

    private String buildChat(JSONObject recent) {
        JSONArray messages = recent.optJSONArray("messages");
        if (messages == null || messages.length() == 0) return "暂时没有新对话";
        StringBuilder sb = new StringBuilder();
        int start = Math.max(0, messages.length() - 8);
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
            if (text.length() > 90) text = text.substring(0, 90) + "…";
            if (sb.length() > 0) sb.append("\n");
            sb.append(time).append("  ").append(mine ? "小鱼：" : "主人：").append(text);
        }
        return sb.length() == 0 ? "暂时没有新对话" : sb.toString();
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
        JSONObject j = new JSONObject(text);
        token = j.optString("token", "");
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
