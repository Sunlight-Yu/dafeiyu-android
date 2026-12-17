import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import { resolveRuntimePaths } from './runtime-paths.mjs';

// 估算用单价（人民币 / 百万 tokens）：与 DeepSeek 公开口径近似，只用于看板估算。
export const BILLING_PRICES = Object.freeze({ inputPerM: 2, cacheHitPerM: 0.2, outputPerM: 3 });
export const BALANCE_REFRESH_MS = 15 * 60 * 1000;

const dayKey = (time) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(time));
const num = (value) => (Number.isFinite(Number(value)) ? Number(value) : 0);

export class BillingService {
  constructor({ apiKey = '', stateDir, watchService, usageLedger, personaMemory, now = Date.now } = {}) {
    this.apiKey = apiKey;
    this.stateDir = stateDir;
    this.watchService = watchService;
    this.usageLedger = usageLedger;
    this.personaMemory = personaMemory;
    this.now = now;
    this.historyFile = path.join(stateDir, 'balance-history.json');
    this.videoFile = path.join(stateDir, 'video-costs.json');
    this.balance = null;
    this.fetchedAt = 0;
    this.lastError = '';
    this.history = [];
    this.historyLoaded = false;
    this.videoState = { day: '', lastSig: '', videos: {} };
    this.videoLoaded = false;
    this.lastSig = null;
    this.timers = [];
  }

  async fetchBalance() {
    if (!this.apiKey) throw new Error('未配置 DeepSeek API Key');
    const response = await fetch('https://api.deepseek.com/user/balance', {
      headers: { Authorization: 'Bearer ' + this.apiKey },
      signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) throw new Error('余额接口 HTTP ' + response.status);
    const data = await response.json();
    const infos = Array.isArray(data.balance_infos) ? data.balance_infos : [];
    const info = infos.find((item) => item.currency === 'CNY') || infos[0] || {};
    return {
      currency: String(info.currency || 'CNY'),
      totalBalance: num(info.total_balance),
      grantedBalance: num(info.granted_balance),
      toppedUpBalance: num(info.topped_up_balance),
      available: data.is_available !== false,
    };
  }

  async loadHistory() {
    if (this.historyLoaded) return;
    this.historyLoaded = true;
    try {
      const parsed = JSON.parse(await fs.readFile(this.historyFile, 'utf8'));
      if (Array.isArray(parsed)) this.history = parsed.filter((item) => item && Number.isFinite(item.at) && Number.isFinite(item.total)).slice(-400);
    } catch {}
  }

  async saveHistory() {
    try { await fs.writeFile(this.historyFile, JSON.stringify(this.history), { mode: 0o600 }); } catch {}
  }

  async refreshBalance({ force = true } = {}) {
    const now = this.now();
    if (!force && this.balance && now - this.fetchedAt < BALANCE_REFRESH_MS) return this.balance;
    const balance = await this.fetchBalance();
    this.balance = balance;
    this.fetchedAt = now;
    this.lastError = '';
    await this.loadHistory();
    const last = this.history.at(-1);
    if (!last || last.at !== now) {
      this.history.push({ at: now, total: balance.totalBalance, currency: balance.currency });
      this.history = this.history.slice(-400);
      await this.saveHistory();
    }
    return balance;
  }

  async loadVideoState() {
    if (this.videoLoaded) return;
    this.videoLoaded = true;
    try {
      const parsed = JSON.parse(await fs.readFile(this.videoFile, 'utf8'));
      if (parsed && typeof parsed === 'object') {
        this.videoState = {
          day: parsed.day || '',
          lastSig: parsed.lastSig || '',
          videos: parsed.videos && typeof parsed.videos === 'object' ? parsed.videos : {},
        };
        this.lastSig = parsed.lastSig || null;
      }
    } catch {}
  }

  async saveVideoState() {
    try { await fs.writeFile(this.videoFile, JSON.stringify(this.videoState), { mode: 0o600 }); } catch {}
  }

  // 跟随自主观看：每次新的观看决策（usage + 当前视频）把 token 归因到该视频。
  async trackVideoUsage() {
    const watch = this.watchService?.state?.();
    if (!watch) return;
    await this.loadVideoState();
    const rawUsage = watch.usage && Number.isFinite(watch.usage.totalTokens)
      ? { promptTokens: num(watch.usage.promptTokens), completionTokens: num(watch.usage.completionTokens), totalTokens: num(watch.usage.totalTokens) }
      : null;
    const video = watch.currentVideo || {};
    const sig = JSON.stringify([watch.lastDecision || null, rawUsage, video.id || null]);
    if (sig === this.lastSig) return;
    if (this.lastSig === null) this.lastSig = sig;
    this.lastSig = sig;
    this.videoState.lastSig = sig;
    if (!rawUsage || !rawUsage.totalTokens) { await this.saveVideoState(); return; }
    const now = this.now(), day = dayKey(now);
    if (this.videoState.day !== day) { this.videoState.day = day; this.videoState.videos = {}; }
    const id = typeof video.id === 'string' && video.id ? video.id : 'unknown';
    const record = this.videoState.videos[id] || { id, title: '', author: '', decisions: 0, promptTokens: 0, completionTokens: 0, totalTokens: 0, firstAt: now, lastAt: now };
    if (video.title) record.title = String(video.title).slice(0, 80);
    if (video.author) record.author = String(video.author).slice(0, 40);
    record.decisions += 1;
    record.promptTokens += rawUsage.promptTokens;
    record.completionTokens += rawUsage.completionTokens;
    record.totalTokens += rawUsage.totalTokens;
    record.lastAt = now;
    this.videoState.videos[id] = record;
    await this.saveVideoState();
  }

  // 每条视频的观看时间段与累计秒数：只从真实观看片段汇总，和视频消耗并排展示。
  videoWatchInfo() {
    try {
      const stateFile = this.personaMemory?.stateFile || path.join(resolveRuntimePaths().memoryDir, 'persona', 'state.json');
      const memory = JSON.parse(fsSync.readFileSync(stateFile, 'utf8'));
      const today = dayKey(this.now());
      const clock = value => new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(value));
      const rows = new Map();
      for (const sample of memory.behavior?.viewings || []) {
        if (!sample || !Number.isFinite(sample.at) || dayKey(sample.at) !== today) continue;
        const id = String(sample.videoId || '');
        if (!id) continue;
        let row = rows.get(id);
        if (!row) { row = { spans: [], viewedSeconds: 0, maxTime: 0, duration: 0, lastAt: 0 }; rows.set(id, row); }
        const wall = Number.isFinite(sample.wallSeconds) ? Math.max(0, sample.wallSeconds) : 0;
        row.viewedSeconds += wall;
        row.maxTime = Math.max(row.maxTime, Number(sample.to?.time) || 0);
        row.duration = Math.max(row.duration, Number(sample.to?.duration) || 0);
        row.spans.push({ start: sample.at - wall * 1000, end: sample.at });
        row.lastAt = Math.max(row.lastAt, sample.at);
      }
      for (const observation of memory.observations || []) {
        const row = rows.get(String(observation?.videoId || ''));
        if (!row) continue;
        const d = Number(observation?.playback?.duration);
        if (Number.isFinite(d) && d > row.duration) row.duration = d;
      }
      const out = {};
      for (const [id, row] of rows) {
        row.spans.sort((a, b) => a.start - b.start);
        const merged = [];
        for (const span of row.spans) {
          const last = merged[merged.length - 1];
          if (last && span.start <= last.end + 120_000) last.end = Math.max(last.end, span.end);
          else merged.push({ start: span.start, end: span.end });
        }
        out[id] = {
          watchSpans: merged.slice(0, 6).map(span => ({ from: clock(span.start), to: clock(span.end), label: clock(span.start) + '–' + clock(span.end) })),
          viewedSeconds: Math.round(row.viewedSeconds),
          finished: row.duration > 0 && row.maxTime >= row.duration - 1.5,
        };
      }
      return out;
    } catch { return {}; }
  }

  async state() {
    try { await this.refreshBalance({ force: false }); } catch (error) { this.lastError = String(error?.message || error).slice(0, 120); }
    try { await this.trackVideoUsage(); } catch {}
    const usage = this.usageLedger?.state?.();
    const today = usage?.today || null;
    const costToday = today
      ? ((num(today.promptTokens) - num(today.cachedTokens)) * BILLING_PRICES.inputPerM + num(today.cachedTokens) * BILLING_PRICES.cacheHitPerM + num(today.completionTokens) * BILLING_PRICES.outputPerM) / 1e6
      : 0;
    const blended = today && num(today.totalTokens) ? costToday / num(today.totalTokens) : null;
    const todayKey = dayKey(this.now());
    const points = this.history.filter((item) => dayKey(item.at) === todayKey);
    const baseline = points.length ? points[0].total : null;
    const todaySpent = baseline !== null && this.balance ? Math.max(0, baseline - this.balance.totalBalance) : null;
    let watchInfo = {};
    try { watchInfo = this.videoWatchInfo(); } catch {}
    const videos = Object.values(this.videoState.videos)
      .map((video) => ({ ...video, estimatedCost: blended ? video.totalTokens * blended : null, ...(watchInfo[video.id] || {}) }))
      .sort((a, b) => b.lastAt - a.lastAt)
      .slice(0, 12);
    return {
      protocol: 'billing-v1',
      fetchedAt: this.fetchedAt,
      refreshMs: BALANCE_REFRESH_MS,
      lastError: this.lastError,
      balance: this.balance,
      todaySpent,
      todayBaseline: baseline,
      todayBaselineAt: points.length ? points[0].at : null,
      costToday,
      blendedPricePerToken: blended,
      prices: BILLING_PRICES,
      todayUsage: today,
      history: this.history.slice(-96),
      videos,
    };
  }

  start() {
    if (this.timers.length) return this;
    void this.refreshBalance({ force: true }).catch(() => {});
    void this.trackVideoUsage().catch(() => {});
    const balanceTimer = setInterval(() => { void this.refreshBalance({ force: true }).catch(() => {}); }, BALANCE_REFRESH_MS);
    balanceTimer.unref?.();
    const videoTimer = setInterval(() => { void this.trackVideoUsage().catch(() => {}); }, 5000);
    videoTimer.unref?.();
    this.timers = [balanceTimer, videoTimer];
    return this;
  }

  close() { for (const timer of this.timers) clearInterval(timer); this.timers = []; }
}
