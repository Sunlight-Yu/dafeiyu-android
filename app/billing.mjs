import fs from 'node:fs/promises';
import path from 'node:path';

// 估算用单价（人民币 / 百万 tokens）：与 DeepSeek 公开口径近似，只用于看板估算。
export const BILLING_PRICES = Object.freeze({ inputPerM: 2, cacheHitPerM: 0.2, outputPerM: 3 });
export const BALANCE_REFRESH_MS = 15 * 60 * 1000;

const dayKey = (time) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(time));
const num = (value) => (Number.isFinite(Number(value)) ? Number(value) : 0);

export class BillingService {
  constructor({ apiKey = '', stateDir, watchService, usageLedger, now = Date.now } = {}) {
    this.apiKey = apiKey;
    this.stateDir = stateDir;
    this.watchService = watchService;
    this.usageLedger = usageLedger;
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
    const videos = Object.values(this.videoState.videos)
      .map((video) => ({ ...video, estimatedCost: blended ? video.totalTokens * blended : null }))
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
