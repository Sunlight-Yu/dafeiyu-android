import { ScheduledWatch } from './scheduled-watch.mjs';
import { FriendInteractions } from './friend-interactions.mjs';
import { interactionStatus } from './interaction-status.mjs';
import { SETTINGS_SECTIONS } from './settings-sections.mjs';
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { randomBytes, timingSafeEqual, randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { ApiAgent, DEFAULT_LIMITS, loadApiConfig, normalizeApiConfig, publicApiConfig, redact } from './api-agent.mjs';
import { VideoLimits } from './video-limits.mjs';
import { resolveRuntimePaths } from './runtime-paths.mjs';
import { cleanupStaleWorkerLocks } from './worker-locks.mjs';
import { AutonomousWatch } from './autonomous-watch.mjs';
import { AutonomousShare } from './autonomous-share.mjs';
import { TaskLimits } from './task-limits.mjs';
import { SparkService } from './spark-service.mjs';
import { AutonomousComments } from './autonomous-comments.mjs';
import { UsageLedger } from './usage-ledger.mjs';
import { BillingService } from './billing.mjs';
import { WatchOptions } from './watch-options.mjs';
import { DiagnosticsService } from './diagnostics.mjs';
import { DailyReport } from './daily-report.mjs';
import { isStoredContactAuthorized, matchesAuthorizedContact } from './contact-authorization.mjs';

const ROOT = path.dirname(fileURLToPath(import.meta.url));

function reply(response, status, value, contentType = 'application/json; charset=utf-8') {
  response.writeHead(status, { 'content-type': contentType, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'cross-origin-resource-policy': 'same-origin', 'content-security-policy': "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'" });
  response.end(contentType.startsWith('application/json') ? JSON.stringify(value) : value);
}

function readJson(request) {
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers['content-type'] || '')) throw Object.assign(new Error('请求必须使用 application/json。'), { status: 415 });
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    const clean = () => { request.removeListener('data', onData); request.removeListener('end', onEnd); request.removeListener('error', onError); request.removeListener('aborted', onAbort); };
    const fail = (error) => { clean(); request.resume(); reject(error); };
    const onData = (chunk) => {
      size += chunk.length;
      if (size > 20_000) return fail(Object.assign(new Error('请求内容过长。'), { status: 413 }));
      chunks.push(chunk);
    };
    const onEnd = () => {
      clean();
      try {
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        if (body === null || typeof body !== 'object' || Array.isArray(body)) throw new Error();
        resolve(body);
      } catch { reject(Object.assign(new Error('请求必须是 JSON 对象。'), { status: 400 })); }
    };
    const onError = (error) => fail(error);
    const onAbort = () => fail(Object.assign(new Error('请求已中断。'), { status: 400 }));
    request.on('data', onData); request.on('end', onEnd); request.on('error', onError); request.on('aborted', onAbort);
  });
}

function tokenMatches(actual, expected) {
  if (typeof actual !== 'string' || Buffer.byteLength(actual) !== Buffer.byteLength(expected)) return false;
  return timingSafeEqual(Buffer.from(actual), Buffer.from(expected));
}

const STATIC_TYPES = { '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff': 'font/woff', '.woff2': 'font/woff2' };
async function staticAsset(root, pathname) {
  let decoded;
  try { decoded = decodeURIComponent(pathname); } catch { return null; }
  if (/[\0\r\n]/.test(decoded)) return null;
  const file = path.resolve(root, '.' + decoded);
  const within = (base, target) => { const relative = path.relative(base, target); return relative && relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative); };
  if (!within(path.resolve(root), file) || !STATIC_TYPES[path.extname(file).toLowerCase()]) return null;
  try {
    const [actualRoot, actualFile] = await Promise.all([fs.realpath(root), fs.realpath(file)]);
    if (!within(actualRoot, actualFile) || !(await fs.stat(actualFile)).isFile()) return null;
    return { data: await fs.readFile(actualFile), contentType: STATIC_TYPES[path.extname(file).toLowerCase()] };
  } catch (error) { if (['ENOENT', 'ENOTDIR'].includes(error.code)) return null; throw error; }
}

function createNoteSender({ chatService, friendInteractions }) {
  return async (recipientId, text) => {
    const normalized = typeof text === 'string' ? text.replace(/\s+/g, ' ').trim().slice(0, 200) : '';
    if (!normalized) return { sent: false, reason: '附言为空' };
    if (!chatService?.browser?.sendMessage) return { sent: false, reason: '私信模块未就绪' };
    let friendEnabled = false;
    try { friendEnabled = friendInteractions?.state?.()?.enabled === true; } catch {}
    if (!friendEnabled) return { sent: false, reason: '好友互动总开关未开启' };
    const stored = chatService.state()?.policy?.allowlist?.find(item => item.id === recipientId);
    if (!stored) return { sent: false, reason: '不在许可名单' };
    let contacts;
    try { contacts = await chatService.listContacts(); } catch (error) { return { sent: false, reason: ('读取联系人失败：' + String(error?.message || error)).slice(0, 120) }; }
    if (contacts?.blocked || contacts?.loginRequired || contacts?.verificationRequired) return { sent: false, reason: '私信页需要登录或验证' };
    const current = contacts?.contacts?.find(item => item.id === recipientId);
    if (!current || !matchesAuthorizedContact(stored, current)) return { sent: false, reason: '联系人身份与许可名单不一致' };
    const weak = ['manual', 'existing-conversation', 'existing-group'].includes(stored.authorizationKind);
    try {
      const result = await chatService.outbound.run({ recipientId, purpose: 'reply' }, () => chatService.browser.sendMessage(recipientId, normalized, { allowed: true, weak, signal: AbortSignal.timeout(90_000) }));
      return { sent: result?.confirmed === true, messageId: result?.messageId ?? null, reason: result?.confirmed === true ? '' : String(result?.reason || result?.failure?.message || '发送未确认').slice(0, 120) };
    } catch (error) {
      return { sent: false, reason: String(error?.message || error).slice(0, 160) };
    }
  };
}
export function createApiServer({ controller, config, personaMemory, watchService, shareService, sparkService, commentService, reportService, modeService, taskLimits, agent = new ApiAgent({ controller, config, personaMemory }), chatService, videoLimits, pauseVideoSources, mediaAdapter, watchSchedule, friendInteractions, port = 3218, htmlFile = path.join(ROOT, 'public/index.html'), staticRoot } = {}) {
  if (staticRoot !== undefined && (typeof staticRoot !== 'string' || !path.isAbsolute(staticRoot))) throw new Error('静态资源目录必须是绝对路径。');
  const stateDir = videoLimits?.stateDir ?? resolveRuntimePaths().stateDir;
  const usageLedger = new UsageLedger({ stateDir }), optionsService = watchService?.optionsService || new WatchOptions({ stateDir });
  const billingService = new BillingService({ apiKey: config.apiKey, stateDir, watchService, usageLedger, personaMemory });
  agent.usageLedger = usageLedger;
  for (const service of [chatService, sparkService]) if (service?.agent) { service.agent.usageLedger = usageLedger; service.agent.source = 'api'; }
  watchSchedule ??= new ScheduledWatch({
    stateDir, source: 'api',
    getVideoLimits: async () => videoLimits,
    getWatchState: async () => watchService?.state(),
    recoverRound: async () => watchService?.recoverExitedRun?.(),
    stopWatch: async () => watchService?.stop({explicit:true}),
    startRound: async ({signal}) => { signal.throwIfAborted(); return watchService.start({startSession:true},{explicit:true}); },
    // 所有服务就绪后才开始刷：好友互动开着时，必须等私信通道在线（浏览器已起、聊天页已准备）才允许自动观看启动。
    getReadiness: async () => {
      try {
        const friendState = friendInteractions?.state?.();
        if (friendState?.enabled !== true) return true;
        const presence = interactionStatus({ friend: friendState, chat: chatService?.state(), share: shareService?.state(), comments: commentService?.state(), watch: watchService?.state(), modelReady: Boolean(config.apiKey) })?.presence;
        return ['online', 'replying', 'seeing', 'deferred'].includes(presence?.status);
      } catch { return false; }
    },
  });
  friendInteractions ??= new FriendInteractions({ stateDir, getChat:()=>chatService, getShare:()=>shareService, getSpark:()=>sparkService, modelReady:()=>Boolean(config.apiKey) });
  const interactionSnapshot = () => { const friend=friendInteractions.state(); return interactionStatus({friend,chat:chatService?.state(),share:shareService?.state(),comments:commentService?.state(),watch:watchService?.state(),modelReady:Boolean(config.apiKey)}); };
  const noteSentAt = new Map();
  const noteSenderCore = createNoteSender({ chatService, friendInteractions });
  const noteSender = async (recipientId, text) => {
    const result = await noteSenderCore(recipientId, text);
    if (result?.sent && typeof text === 'string') noteSentAt.set(text.replace(/\s+/g, ' ').trim().slice(0, 200), Date.now());
    return result;
  };
  let chatRecentCache = { at: 0, messages: [] };

  // 视频观看历史：从人格记忆里的真实观察/观看片段聚合出每条的观看时间段、看了几秒、是否看完。
  const watchHistorySnapshot = () => {
    try {
      const memory = personaMemory?.stateFile ? personaMemory.readFiles()?.state : null;
      if (!memory || !Array.isArray(memory.observations)) return { date: '', videos: [] };
      const shanghai = value => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(value));
      const today = shanghai(Date.now());
      const clock = value => new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(value));
      const byId = new Map();
      for (const observation of memory.observations) {
        if (!observation?.videoId) continue;
        if (!byId.has(observation.videoId)) byId.set(observation.videoId, { videoId: String(observation.videoId), title: observation.title || '', author: observation.author || '', duration: 0, spans: [], viewedSeconds: 0, maxTime: 0, lastAt: 0 });
        const row = byId.get(observation.videoId);
        const d = Number(observation.playback?.duration);
        if (Number.isFinite(d) && d > 0) row.duration = Math.max(row.duration, d);
      }
      for (const sample of memory.behavior?.viewings || []) {
        const row = byId.get(String(sample.videoId));
        if (!row || !Number.isFinite(sample.at) || shanghai(sample.at) !== today) continue;
        const wall = Number.isFinite(sample.wallSeconds) ? Math.max(0, sample.wallSeconds) : 0;
        const start = sample.at - wall * 1000;
        row.viewedSeconds += wall;
        row.maxTime = Math.max(row.maxTime, Number(sample.to?.time) || 0);
        const duration = Number(sample.to?.duration) || row.duration;
        if (duration > 0) row.duration = Math.max(row.duration, duration);
        row.spans.push({ start, end: sample.at });
        row.lastAt = Math.max(row.lastAt, sample.at);
      }
      const videos = [...byId.values()].filter(row => row.spans.length).map(row => {
        row.spans.sort((a, b) => a.start - b.start);
        const merged = [];
        for (const span of row.spans) {
          const last = merged[merged.length - 1];
          if (last && span.start <= last.end + 120_000) last.end = Math.max(last.end, span.end);
          else merged.push({ start: span.start, end: span.end });
        }
        const progress = row.duration > 0 ? Math.min(1, row.maxTime / row.duration) : 0;
        const finished = row.duration > 0 && row.maxTime >= row.duration - 1.5;
        return {
          id: row.videoId, title: row.title, author: row.author, durationSeconds: Math.round(row.duration),
          viewedSeconds: Math.round(row.viewedSeconds), progress: Math.round(progress * 100) / 100, finished,
          status: finished ? '已看完' : '正在看',
          spans: merged.slice(0, 6).map(span => ({ from: clock(span.start), to: clock(span.end), label: clock(span.start) + '–' + clock(span.end) })),
          lastAt: new Date(row.lastAt).toISOString(), lastAtMs: row.lastAt
        };
      }).sort((a, b) => b.lastAtMs - a.lastAtMs).slice(0, 12).map(({ lastAtMs, ...rest }) => rest);
      const watchState = watchService?.state?.() || {};
      const current = watchState.currentVideo?.id && watchState.phase !== 'waiting' && watchState.phase !== 'idle' ? watchState.currentVideo.id : watchService?.state?.().running && watchState.phase && !['waiting', 'idle'].includes(watchState.phase) ? watchState.currentVideo?.id : null;
      return {
        date: today,
        videos: videos.map(v => ({ ...v, status: v.finished ? '已看完' : '正在看' })),
        current: current && videos.some(v => v.id === String(current)) ? { id: String(current), status: '正在看' } : null,
        note: '根据本地观看片段聚合：时间段按今天实际观看区间合并；秒数为累计观看秒数；进度按最远看到的位置计算。'
      };
    } catch (error) {
      return { date: '', videos: [], error: String(error?.message || error).slice(0, 120) };
    }
  };
  const chatRecentSeenAt = new Map();
  let chatRecentSeeded = false;
  const usageSnapshot = () => { const watch=watchService?.state(),chat=chatService?.state(),pendingChat=chat?.contacts?.filter(item=>item.pending?.phase==='model').length||0; return {...usageLedger.state(),checkedAt:new Date().toISOString(),inProgress:{watch:watch?.pendingRequests||0,chat:pendingChat,total:(watch?.pendingRequests||0)+pendingChat},videoDaily:videoLimits?.state().daily||null}; };
  const diagnostics = new DiagnosticsService({ source: 'api', controller, modeService, videoLimits, watchService, watchSchedule, optionsService, usageLedger,
    modelConfigured: () => Boolean(config.apiKey), paths: { ...resolveRuntimePaths(), stateDir },
    interactionStates: () => ({ chat: chatService?.state(), spark: sparkService?.state(), comments: commentService?.state() }),
  });
  controller.diagnosticsService = diagnostics;
  const token = randomBytes(32).toString('hex');
  const events = [];
  let revision = 0;
  let active = null;
  let lastTask = null;
  let lastBrowserState = null;
  let forwardAbort = null;
  let browserAbort = null;
  let stopping = false;
  let stopPromise;
  let cleanupPromise;
  const shutdownHooks = [];
  const append = (event) => {
    const safe = redact(event, [config.apiKey]);
    events.push({ ...safe, revision: ++revision });
    if (events.length > 200) events.splice(0, events.length - 200);
    if (safe.type === 'tool.result' && safe.result) {
      const state = safe.result.state || safe.result;
      if (state.url || state.video) lastBrowserState = state;
    }
  };
  const pauseSource = pauseVideoSources || (async (source) => source === 'api' ? typeof controller.pauseForLimits === 'function' ? controller.pauseForLimits() : controller.execute('douyin_pause') : { skipped: true, reason: '此测试服务未提供 DSH 暂停控制器。' });
  let lastVideoDenial = '';
  const denyVideo = (state) => { const error = Object.assign(new Error(state.reason || '刷视频时间已结束。'), { watchStatus: 'limited' }); active?.abort.abort(error); forwardAbort?.abort(error); watchService?.cancel(error); const key = `${state.session?.id || 'none'}:${state.reason}`; if (key !== lastVideoDenial) { lastVideoDenial = key; append({ type: 'video.limited', message: state.reason || '刷视频时间已结束。' }); } };
  const enforceVideo = () => videoLimits?.enforce({ pause: pauseSource, onDeny: denyVideo });
  const cancelVideoWatch = videoLimits?.watch({ pause: pauseSource, onDeny: denyVideo });
  const server = http.createServer(async (request, response) => {
    try {
      const origin = `http://127.0.0.1:${server.address()?.port || port}`;
      const hostCount = request.rawHeaders.filter((_item, index) => index % 2 === 0 && request.rawHeaders[index].toLowerCase() === 'host').length;
      if (!['127.0.0.1', '::ffff:127.0.0.1'].includes(request.socket.remoteAddress) || hostCount !== 1 || request.headers.host !== new URL(origin).host) return reply(response, 403, { error: '只接受本机 127.0.0.1 地址。' });
      if ((request.headers.origin && request.headers.origin !== origin) || ['cross-site', 'same-site'].includes(request.headers['sec-fetch-site'])) return reply(response, 403, { error: '拒绝跨来源请求。' });
      const url = new URL(request.url, origin);
      if (url.origin !== origin) return reply(response, 403, { error: '请求地址与本机服务不一致。' });
      if (stopping) return reply(response, 503, { error: '本机服务正在退出。' });
      if (request.method === 'GET' && url.pathname === '/') return reply(response, 200, await fs.readFile(htmlFile), 'text/html; charset=utf-8');
      if (request.method === 'GET' && url.pathname === '/status') {
        const file = path.join(ROOT, 'public/status.html');
        const html = await fs.readFile(file, 'utf8');
        const stat = await fs.stat(file);
        const build = String(Math.round(stat.mtimeMs));
        const body = html.includes('__PAGE_BUILD__') ? html.replace('__PAGE_BUILD__', build) : html;
        return reply(response, 200, body, 'text/html; charset=utf-8');
      }
      if (request.method === 'GET' && url.pathname === '/api/page-build') {
        try { const stat = await fs.stat(path.join(ROOT, 'public/status.html')); return reply(response, 200, { build: String(Math.round(stat.mtimeMs)) }); }
        catch { return reply(response, 200, { build: null }); }
      }
      if (request.method === 'GET' && url.pathname === '/manifest.webmanifest') return reply(response, 200, await fs.readFile(path.join(ROOT, 'public/manifest.webmanifest')), 'application/manifest+json');
      if (request.method === 'GET' && url.pathname === '/sw.js') return reply(response, 200, await fs.readFile(path.join(ROOT, 'public/sw.js')), 'text/javascript; charset=utf-8');
      if (request.method === 'GET' && /^\/icon-(?:192|512)\.png$/.test(url.pathname)) return reply(response, 200, await fs.readFile(path.join(ROOT, 'public', url.pathname.slice(1))), 'image/png');
      if (request.method === 'GET' && url.pathname === '/api/bootstrap') {
        const memory = resolveRuntimePaths();
        return reply(response, 200, { service: 'douyin-api-local', version: 1, sections: SETTINGS_SECTIONS, token, videoTime: { enabled: Boolean(videoLimits) }, media: { available: Boolean(mediaAdapter) }, watch: { available: Boolean(watchService) }, share: { available: Boolean(shareService) }, spark: { available: false }, comments: { available: Boolean(commentService) }, reports: { available: Boolean(reportService) }, mode: { available: Boolean(modeService) }, persona: { available: Boolean(personaMemory) }, forward: { available: Boolean(chatService && videoLimits) }, config: redact(publicApiConfig(config), [config.apiKey]), limits: { maxSteps: agent.maxSteps ?? DEFAULT_LIMITS.maxSteps, maxToolCalls: agent.maxToolCalls ?? DEFAULT_LIMITS.maxToolCalls, taskTimeoutSeconds: (agent.taskTimeoutMs ?? DEFAULT_LIMITS.taskTimeoutMs) / 1_000, apiTimeoutSeconds: (agent.apiTimeoutMs ?? DEFAULT_LIMITS.apiTimeoutMs) / 1_000, maxTokens: agent.maxTokens ?? DEFAULT_LIMITS.maxTokens, maxFrames: agent.maxFrames ?? DEFAULT_LIMITS.maxFrames }, memory: { description: '与 QQ 机器人共享的记忆 / 视频笔记。具体连通状态以检索结果为准。', folder: memory.memoryDir, database: memory.memoryDbPath } });
      }
      if (request.method === 'GET' && !url.pathname.startsWith('/api/') && staticRoot) {
        const asset = await staticAsset(staticRoot, url.pathname);
        if (asset) return reply(response, 200, asset.data, asset.contentType);
      }
      if (!url.pathname.startsWith('/api/')) return reply(response, 404, { error: '地址不存在。' });
      if (!tokenMatches(request.headers['x-session-token'], token)) return reply(response, 403, { error: '控制台会话校验失败，请刷新页面。' });
      if (url.pathname === '/api/live' && request.method === 'GET') {
        const since = String(url.searchParams.get('since') || '');
        const digestNow = () => {
          try {
            const snap = interactionSnapshot();
            const w = watchService?.state?.() || {};
            const c = chatService?.state?.() || {};
            return JSON.stringify({
              ps: snap.presence?.status, pl: snap.presence?.label, pr: snap.presence?.reason,
              wp: snap.presence?.watch?.phase, wl: snap.presence?.watch?.label,
              wr: w.running === true, ws: w.status || '', wf: w.phase || '',
              cr: c.running === true, cs: c.starting === true,
              cp: (c.contacts || []).map(item => item.pending?.phase || '').join(','),
              sch: watchSchedule?.state?.()?.policy?.enabled === true,
            });
          } catch { return '{}'; }
        };
        let current = digestNow();
        if (since && since === current) {
          const deadline = Date.now() + 20_000;
          let closed = false;
          request.once('close', () => { closed = true; });
          while (Date.now() < deadline && !closed) {
            await new Promise(resolve => setTimeout(resolve, 350));
            if (closed) return;
            current = digestNow();
            if (current !== since) break;
          }
          if (closed) return;
          return reply(response, 200, { digest: current, changed: current !== since });
        }
        return reply(response, 200, { digest: current, changed: Boolean(since) });
      }
      if (url.pathname === '/api/interactions/state' && request.method === 'GET') return reply(response, 200, interactionSnapshot());
      if (url.pathname === '/api/interactions/configure' && request.method === 'POST') { await friendInteractions.configure(await readJson(request),{explicit:true}); return reply(response,200,interactionSnapshot()); }
      if (url.pathname === '/api/usage' && request.method === 'GET') return reply(response, 200, usageSnapshot());
      if (url.pathname === '/api/watch/history' && request.method === 'GET') return reply(response, 200, watchHistorySnapshot());
      if (url.pathname === '/api/billing' && request.method === 'GET') return reply(response, 200, await billingService.state());
      if (url.pathname === '/api/diagnostics' && request.method === 'POST') { const body = await readJson(request); if (Object.keys(body).length) return reply(response, 400, { error: '自检不接收参数。' }); return reply(response, 200, await diagnostics.run()); }
      if (url.pathname === '/api/diagnostics/repair' && request.method === 'POST') return reply(response, 200, await diagnostics.repair(await readJson(request)));
      if (url.pathname === '/api/watch/options') {
        if (request.method === 'GET') return reply(response, 200, optionsService.state());
        if (request.method === 'POST') return reply(response, 200, optionsService.configure(await readJson(request), { explicit: true }));
      }
      if (url.pathname.startsWith('/api/comments/')) {
        if (!commentService) return reply(response, 503, { error: '自主评论服务尚未就绪。' });
        if (url.search) return reply(response, 400, { error: '评论设置不接受地址参数。' });
        if (request.method === 'GET' && url.pathname === '/api/comments/state') return reply(response, 200, redact(commentService.state(), [config.apiKey]));
        if (request.method === 'POST' && ['/api/comments/configure', '/api/comments/resolve'].includes(url.pathname)) {
          const body = await readJson(request), configuring = url.pathname.endsWith('/configure');
          if (Object.keys(body).some(key => !(configuring ? ['enabled', 'dailyLimit', 'perSessionLimit'] : ['operationId', 'outcome']).includes(key))) return reply(response, 400, { error: configuring ? '评论设置只接受总开关、每日与单轮次数。' : '评论核对只接受记录编号和实际发布结果。' });
          const state = configuring ? await commentService.configure(body, { explicit: true }) : await commentService.resolve(body, { explicit: true });
          return reply(response, 200, redact(state, [config.apiKey]));
        }
        return reply(response, 404, { error: '自主评论接口不存在。' });
      }
      if (url.pathname.startsWith('/api/reports/')) {
        if (!reportService) return reply(response, 503, { error: '本地刷视频日报尚未就绪。' });
        if (request.method === 'GET' && url.pathname === '/api/reports/state') {
          if (url.search) return reply(response, 400, { error: '日报目录读取不接受地址参数。' });
          return reply(response, 200, redact(await reportService.state(), [config.apiKey]));
        }
        if (request.method === 'GET' && url.pathname === '/api/reports/read') {
          if ([...url.searchParams.keys()].some(key => key !== 'date') || url.searchParams.getAll('date').length > 1) return reply(response, 400, { error: '日报读取只接受一个日期。' });
          return reply(response, 200, redact(await reportService.read({ ...(url.searchParams.has('date') ? { date: url.searchParams.get('date') } : {}) }), [config.apiKey]));
        }
        if (request.method === 'POST' && url.pathname === '/api/reports/generate') {
          const body = await readJson(request);
          if (url.search || Object.keys(body).length) return reply(response, 400, { error: '生成今日日报不接受正文、日期或其他参数。' });
          return reply(response, 200, redact(await reportService.generate({}), [config.apiKey]));
        }
        return reply(response, 404, { error: '日报接口不存在。' });
      }
      if (url.pathname.startsWith('/api/mode/')) {
        if (!modeService) return reply(response, 503, { error: '静默观看模式尚未就绪。' });
        if (url.search) return reply(response, 400, { error: '静默模式不接受地址参数。' });
        if (request.method === 'GET' && url.pathname === '/api/mode/state') return reply(response, 200, modeService.state());
        if (request.method === 'POST' && url.pathname === '/api/mode/configure') {
          const body = await readJson(request);
          if (Object.keys(body).length !== 1 || typeof body.silent !== 'boolean') return reply(response, 400, { error: '静默模式只接受 silent 布尔开关。' });
          const state = await modeService.configure(body, { explicit: true });
          const applied = typeof controller.applyWatchMode === 'function' ? await controller.applyWatchMode({ minimize: state.silent }) : { applied: false, pendingNextVideoAction: true };
          modeService.application = applied;
          return reply(response, 200, { ...modeService.state(), ...applied, application: applied });
        }
        return reply(response, 404, { error: '静默模式接口不存在。' });
      }
      if (url.pathname.startsWith('/api/spark/')) {
        if(url.pathname==='/api/spark/start'||url.pathname==='/api/spark/configure') return reply(response,410,{error:'自动续火花功能已移除。'});
        if (!sparkService) return reply(response, 503, { error: '自动续火花服务尚未就绪。' });
        if (request.method === 'GET' && url.pathname === '/api/spark/state') return reply(response, 200, redact(sparkService.state(), [config.apiKey]));
        if (request.method === 'POST') {
          const body = await readJson(request);
          if (url.pathname === '/api/spark/configure') return reply(response, 200, redact(await sparkService.configure(body, { explicit: true }), [config.apiKey]));
          if (['/api/spark/start', '/api/spark/stop'].includes(url.pathname)) {
            if (Object.keys(body).length) return reply(response, 400, { error: '续火花启停不接受额外参数。' });
            const state = url.pathname.endsWith('/start') ? await sparkService.start({ schedule: true, explicit: true }) : await sparkService.stop({ explicit: true });
            return reply(response, 200, redact(state, [config.apiKey]));
          }
          if (url.pathname === '/api/spark/resolve') {
            if (Object.keys(body).some(key => !['operationId', 'outcome'].includes(key))) return reply(response, 400, { error: '核对只接受记录编号和实际发送结果。' });
            return reply(response, 200, redact(await sparkService.resolve(body, { explicit: true }), [config.apiKey]));
          }
        }
        return reply(response, 404, { error: '自动续火花接口不存在。' });
      }
      if (url.pathname === '/api/task/limits') {
        if (!taskLimits) return reply(response, 503, { error: '手动任务预算尚未就绪。' });
        if (request.method === 'GET') return reply(response, 200, taskLimits.state());
        if (request.method === 'POST') {
          const body = await readJson(request);
          if (active || forwardAbort || shareService?.active || watchService?.state().running) return reply(response, 409, { error: '请先停止当前视频任务、自主观看或转发，再修改手动任务预算。' });
          const updated = taskLimits.configure(body, { explicit: true });
          Object.assign(agent, { maxSteps: updated.policy.maxSteps, maxToolCalls: updated.policy.maxToolCalls, taskTimeoutMs: updated.policy.timeoutSeconds * 1000 });
          return reply(response, 200, updated);
        }
        return reply(response, 405, { error: '手动任务预算只支持读取和保存。' });
      }
      if (url.pathname.startsWith('/api/share/')) {
        if (!shareService) return reply(response, 503, { error: '自主分享模块尚未就绪。' });
        if (request.method === 'GET' && url.pathname === '/api/share/state') return reply(response, 200, redact(shareService.state(), [config.apiKey]));
        if (request.method === 'POST' && url.pathname === '/api/share/configure') { const body=await readJson(request); if(Object.keys(body).some(key=>!['enabled','dailyLimit'].includes(key)))return reply(response,400,{error:'好友互动只接受总开关。'}); await friendInteractions.configure({enabled:body.enabled},{explicit:true}); return reply(response,200,redact(shareService.state(),[config.apiKey])); }
        if (request.method === 'POST' && url.pathname === '/api/share/resolve') {
          const body = await readJson(request);
          if (Object.keys(body).some(key => !['operationId', 'outcome'].includes(key))) return reply(response, 400, { error: '核对记录只接受记录编号和实际发送结果。' });
          return reply(response, 200, redact(shareService.resolve(body, { explicit: true }), [config.apiKey]));
        }
        return reply(response, 404, { error: '自主分享接口不存在。' });
      }
      if (url.pathname === '/api/browser/open' && request.method === 'POST') {
        const body = await readJson(request);
        if (Object.keys(body).length) return reply(response, 400, { error: '打开抖音不接受额外参数。' });
        if (typeof controller.openBrowser !== 'function') return reply(response, 503, { error: '专用浏览器入口尚未就绪。' });
        if (browserAbort) return reply(response, 409, { error: '专用浏览器正在打开，请等待当前操作完成。' });
        const abort = new AbortController(); browserAbort = abort;
        const closed = () => { if (!response.writableEnded) abort.abort(new Error('窗口已关闭，停止准备浏览器。')); };
        response.once('close', closed);
        try { return reply(response, 200, await controller.openBrowser({ signal: AbortSignal.any([abort.signal, AbortSignal.timeout(75_000)]) })); }
        finally { response.removeListener('close', closed); if (browserAbort === abort) browserAbort = null; }
      }
      if (request.method === 'POST' && url.pathname === '/api/wake') {
        const body = await readJson(request);
        if (Object.keys(body).length) return reply(response, 400, { error: '一键启动不接受参数。' });
        const result = { ok: true, steps: [] };
        // 旧进程被强杀时 worker 锁可能留下；先清掉心跳早已停止的锁，避免一键关闭被陈旧 worker 卡住。
        try { const cleared = cleanupStaleWorkerLocks(stateDir); if (cleared.length) { console.log('已清理陈旧 worker 锁：' + cleared.join(', ')); result.steps.push('清理陈旧运行锁'); } } catch {}
        try {
          const sleepFile = path.join(stateDir, 'fish-sleep.json');
          let prev = null;
          try { prev = JSON.parse(await fs.readFile(sleepFile, 'utf8'))?.prev || null; } catch {}
          if (prev?.comments === true) { try { await commentService.configure({ enabled: true }, { explicit: true }); result.steps.push('自主评论'); } catch {} }
          try { if (chatService?.state?.()?.running !== true) { const opening = controller.openBrowser({ signal: AbortSignal.timeout(90_000) }); opening?.catch?.(() => {}); result.steps.push('专用浏览器'); } } catch (error) {}
          const quickly = async (promise, ms) => { promise?.catch?.(() => {}); await Promise.race([promise, new Promise(resolve => setTimeout(resolve, ms))]).catch(() => {}); };
          try { await quickly(friendInteractions.configure({ enabled: true }, { explicit: true }), 700); result.steps.push('私信互动'); } catch (error) { result.chatError = String(error?.message || error).slice(0, 120); }
          try { await quickly(watchSchedule.configure({ enabled: true }, { explicit: true }), 700); result.steps.push('自动观看'); } catch (error) { result.watchError = String(error?.message || error).slice(0, 120); }
          try { if (shareService?.state?.().enabled !== true) { await quickly(shareService.configure({ enabled: true }, { explicit: true }), 300); result.steps.push('自主分享'); } } catch (error) { result.shareError = String(error?.message || error).slice(0, 120); }
          const pendingTick = watchSchedule?.tick?.(); pendingTick?.catch?.(() => {});
          try { await fs.unlink(sleepFile); } catch {}
          result.watching = watchService.state().status;
        } catch (error) { result.ok = false; result.error = String(error?.message || error).slice(0, 160); }
        return reply(response, result.ok ? 200 : 409, result);
      }
      if (request.method === 'POST' && url.pathname === '/api/sleep') {
        const body = await readJson(request);
        if (Object.keys(body).length) return reply(response, 400, { error: '一键关闭不接受参数。' });
        const result = { ok: true, steps: [] };
        // 旧进程被强杀时 worker 锁可能留下；先清掉心跳早已停止的锁，避免一键关闭被陈旧 worker 卡住。
        try { const cleared = cleanupStaleWorkerLocks(stateDir); if (cleared.length) { console.log('已清理陈旧 worker 锁：' + cleared.join(', ')); result.steps.push('清理陈旧运行锁'); } } catch {}
        try {
          const sleepFile = path.join(stateDir, 'fish-sleep.json');
          const prev = {
            watch: watchSchedule?.state?.().policy?.enabled === true,
            chat: friendInteractions?.state?.().policy?.enabled === true,
            share: shareService?.state?.().enabled === true,
            comments: commentService?.state?.().enabled === true,
          };
          await fs.mkdir(stateDir, { recursive: true });
          await fs.writeFile(sleepFile, JSON.stringify({ at: new Date().toISOString(), prev }));
          if (watchSchedule?.state?.().policy?.enabled === true) { await watchSchedule.configure({ enabled: false }, { explicit: true }); result.steps.push('自动观看'); }
          try { await watchService?.stop?.({ explicit: true }); } catch {}
          try { videoLimits?.endSession?.({ explicit: true, reason: '用户一键关闭。' }); } catch {}
          try { await enforceVideo?.(); } catch {}
          try { await Promise.race([friendInteractions.configure({ enabled: false }, { explicit: true }), new Promise(resolve => setTimeout(resolve, 700))]).catch(() => {}); result.steps.push('私信互动'); } catch (error) { result.chatError = String(error?.message || error).slice(0, 120); }
          try { if (shareService?.state?.().enabled === true) { await shareService.configure({ enabled: false }, { explicit: true }); result.steps.push('自主分享'); } } catch {}
          try { if (commentService?.state?.().enabled === true) { await commentService.configure({ enabled: false }, { explicit: true }); result.steps.push('自主评论'); } } catch {}
          result.watching = watchService?.state?.().status || '';
        } catch (error) { result.ok = false; result.error = String(error?.message || error).slice(0, 160); }
        return reply(response, result.ok ? 200 : 409, result);
      }
      if (url.pathname.startsWith('/api/watch/')) {
        if (!watchService) return reply(response, 503, { error: '自主观看模块尚未就绪。' });
        if (request.method === 'GET' && url.pathname === '/api/watch/schedule') return reply(response,200,watchSchedule.state());
        if (request.method === 'GET' && url.pathname === '/api/watch/topics') {
          try {
            const file = path.join(stateDir, 'watch-topic-stats.json');
            let data = null;
            try { data = JSON.parse(await fs.readFile(file, 'utf8')); } catch {}
            const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' }).format(new Date());
            const sortTopics = obj => Object.entries(obj || {}).map(([topic, v]) => ({ topic, count: v?.count || 0, like: v?.like || 0, neutral: v?.neutral || 0, dislike: v?.dislike || 0, lastAt: v?.lastAt || 0 })).sort((a, b) => (b.like - a.like) || (b.count - a.count) || (b.lastAt - a.lastAt)).slice(0, 10);
            const dayEntry = data?.days?.[today];
            const all = {};
            for (const d of Object.values(data?.days || {})) for (const [t, v] of Object.entries(d?.topics || {})) {
              const a = all[t] || (all[t] = { count: 0, like: 0, neutral: 0, dislike: 0, lastAt: 0 });
              a.count += v?.count || 0; a.like += v?.like || 0; a.neutral += v?.neutral || 0; a.dislike += v?.dislike || 0; a.lastAt = Math.max(a.lastAt || 0, v?.lastAt || 0);
            }
            const videos = {};
            for (const k of Object.keys(data?.videos || {})) { const tags = Array.isArray(data.videos[k]?.tags) ? data.videos[k].tags : []; if (tags.length) videos[k] = tags; }
            for (const d of Object.values(data?.days || {})) for (const [k, v] of Object.entries(d?.videos || {})) {
              const tags = Array.isArray(v?.tags) ? v.tags : []; if (!tags.length) continue;
              const cur = Array.isArray(videos[k]) ? videos[k] : (videos[k] = []);
              for (const t of tags) if (!cur.includes(t)) cur.push(t);
            }
            return reply(response, 200, { ok: true, day: today, today: sortTopics(dayEntry?.topics), favorite: sortTopics(all), videos });
          } catch (error) {
            return reply(response, 200, { ok: false, day: '', today: [], favorite: [], videos: {}, error: String(error?.message || error).slice(0, 120) });
          }
        }
        if (request.method === 'GET' && url.pathname === '/api/watch/state') return reply(response, 200, watchService.state());
        if (request.method === 'POST') {
          const body = await readJson(request);
          if (url.pathname === '/api/watch/schedule') { const saved=await watchSchedule.configure(body,{explicit:true}); if(body.enabled===false){await watchService.stop({explicit:true});videoLimits?.endSession({explicit:true,reason:'允许自动观看已关闭。'});await enforceVideo();} else void watchSchedule.tick(); return reply(response,200,saved); }
          if (url.pathname === '/api/watch/start') {
            if (Object.keys(body).some(key => !['startSession', 'maxRequests'].includes(key))) return reply(response, 400, { error: '自主观看只接受是否开启有限轮次及请求上限。' });
            if (active || forwardAbort) return reply(response, 409, { error: '请先停止手动视频任务或等待转发结束。' });
            return reply(response, 200, watchService.start(body, { explicit: true }));
          }
          if (url.pathname === '/api/watch/stop') {
            if (Object.keys(body).length) return reply(response, 400, { error: '停止自主观看不接受额外参数。' });
            return reply(response, 200, await watchService.stop({ explicit: true }));
          }
        }
        return reply(response, 404, { error: '自主观看接口不存在。' });
      }
      if (url.pathname === '/api/persona' && request.method === 'GET') {
        if (!personaMemory) return reply(response, 503, { error: '共同人格模块尚未就绪。' });
        return reply(response, 200, personaMemory.snapshot());
      }
      if (url.pathname === '/api/persona/card' && request.method === 'POST') {
        if (!personaMemory) return reply(response, 503, { error: '共同人格模块尚未就绪。' });
        const body = await readJson(request);
        if (Object.keys(body).some(key => !['text', 'expectedRevision'].includes(key))) return reply(response, 400, { error: '人格卡只接受正文和读取时的版本。' });
        if (watchService?.state().running) return reply(response, 409, { error: '请先停止两个入口的自主观看，再修改人格卡。' });
        try { return reply(response, 200, personaMemory.saveManualText(body, { explicit: true })); }
        catch (error) { error.status ||= error.code === 'PERSONA_REVISION_CONFLICT' ? 409 : 400; throw error; }
      }
      if (url.pathname.startsWith('/api/media/')) {
        if (!mediaAdapter) return reply(response, 503, { error: '可选音频模块尚未就绪。' });
        if (request.method === 'GET' && url.pathname === '/api/media/state') return reply(response, 200, await mediaAdapter.status());
        if (request.method === 'POST' && url.pathname === '/api/media/configure') {
          const body = await readJson(request);
          if (Object.keys(body).some((key) => !['enabled', 'backend'].includes(key)) || typeof body.enabled !== 'boolean' || !['local-whisper', 'minimax', 'mimo'].includes(body.backend)) return reply(response, 400, { error: '音频设置只接受启用开关和有效后端。' });
          await mediaAdapter.saveSettings(body, { explicit: true });
          return reply(response, 200, await mediaAdapter.status());
        }
        return reply(response, 404, { error: '音频接口不存在。' });
      }
      if (url.pathname.startsWith('/api/music/')) {
        const listener = await controller.getMusicListener();
        if (request.method === 'GET' && url.pathname === '/api/music/state') return reply(response, 200, await listener.status());
        if (request.method === 'POST' && url.pathname === '/api/music/configure') {
          const body = await readJson(request);
          if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some(key => key !== 'enabled') || typeof body.enabled !== 'boolean') return reply(response, 400, { error: '听音乐设置只接受 enabled 布尔值。' });
          return reply(response, 200, await listener.configure(body));
        }
        if (request.method === 'POST' && url.pathname === '/api/music/listen') {
          const body = await readJson(request);
          if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some(key => !['seconds'].includes(key)) || (body.seconds !== undefined && (!Number.isInteger(body.seconds) || body.seconds < 5 || body.seconds > 10))) return reply(response, 400, { error: '听音乐秒数须为 5 至 10 的整数。' });
          const result = await controller.execute('douyin_music', { seconds: body.seconds ?? 8 }, { signal: AbortSignal.timeout(120_000) });
          return reply(response, 200, result);
        }
        return reply(response, 404, { error: '听音乐接口不存在。' });
      }
      if (url.pathname.startsWith('/api/forward')) {
        if (!chatService || !videoLimits) return reply(response, 503, { error: '转发需要已核对的私信许可名单及视频时间模块。' });
        if (request.method === 'GET' && url.pathname === '/api/forward/contacts') {
          const result = await chatService.listContacts({ signal: AbortSignal.timeout(60_000) });
          const approved = chatService.state().policy.allowlist;
          return reply(response, 200, { contacts: (result.contacts || []).filter((item) => approved.some(saved => matchesAuthorizedContact(saved, item))), blocked: result.blocked, loginRequired: result.loginRequired, verificationRequired: result.verificationRequired });
        }
      if (request.method === 'POST' && url.pathname === '/api/forward') {
          const body = await readJson(request);
          if (Object.keys(body).some((key) => !['recipientId', 'url', 'text'].includes(key)) || typeof body.recipientId !== 'string' || !body.recipientId.trim() || body.recipientId.length > 500) return reply(response, 400, { error: '请选择已许可的联系人。' });
          if (body.text !== undefined && (typeof body.text !== 'string' || body.text.length > 300)) return reply(response, 400, { error: '附言必须是 300 字以内的文字。' });
          let videoUrl;
          if (body.url !== undefined && body.url !== '') {
            if (typeof body.url !== 'string' || body.url.length > 2048) return reply(response, 400, { error: '作品链接过长或格式无效。' });
            try {
              const value = new URL(body.url);
              if (value.protocol !== 'https:' || !['www.douyin.com', 'douyin.com'].includes(value.hostname) || value.port || value.username || value.password || !/^\/video\/\d{10,30}\/?$/.test(value.pathname)) throw new Error();
              videoUrl = `https://www.douyin.com${value.pathname.replace(/\/$/, '')}`;
            } catch { return reply(response, 400, { error: '请使用 https://www.douyin.com/video/数字 形式的作品链接；留空转发当前作品。' }); }
          }
          if (forwardAbort || active || watchService?.state().running) return reply(response, 409, { error: '已有视频任务、自主观看或转发正在执行，请等待完成。' });
          if (!chatService.state().policy.allowlist.some((item) => item.id === body.recipientId && isStoredContactAuthorized(item))) return reply(response, 403, { error: '此联系人不在已核对的许可名单内。' });
          const permit = videoLimits.beforeAction('api', 'douyin_forward_video');
          if (!permit.allowed) { await enforceVideo(); return reply(response, 409, { error: permit.reason }); }
          const releaseManual = watchService?.claimManual('forward');
          const abort = new AbortController(); forwardAbort = abort;
          const signal = AbortSignal.any([abort.signal, AbortSignal.timeout(60_000)]);
          try {
            const contacts = await chatService.listContacts({ signal });
            const stored = chatService.state().policy.allowlist.find(item => item.id === body.recipientId);
            if (contacts.blocked || contacts.loginRequired || contacts.verificationRequired || !contacts.contacts?.some((item) => matchesAuthorizedContact(stored, item))) return reply(response, 403, { error: '当前授权关系或联系人身份未能核对，未转发。' });
            signal.throwIfAborted();
            const latest = videoLimits.beforeAction('api', 'douyin_forward_video');
            if (!latest.allowed) { await enforceVideo(); return reply(response, 409, { error: latest.reason }); }
            const result = await controller.execute('douyin_forward_video', { recipientId: body.recipientId, ...(videoUrl ? { url: videoUrl } : {}) }, { signal, humanAuthorized: true });
            if (body.text && (result?.confirmed === true || result?.deliveryUncertain === true)) {
              try { result.note = await noteSender(body.recipientId, body.text); } catch (error) { result.note = { sent: false, reason: String(error?.message || error).slice(0, 120) }; }
            }
            return reply(response, 200, redact(result, [config.apiKey]));
          } finally { if (forwardAbort === abort) forwardAbort = null; await releaseManual?.(); }
        }
        return reply(response, 404, { error: '转发接口不存在。' });
      }
      if (url.pathname.startsWith('/api/video/')) {
        if (!videoLimits) return reply(response, 503, { error: '视频时间模块尚未就绪。' });
        if (request.method === 'GET' && url.pathname === '/api/video/status') return reply(response, 200, videoLimits.state());
        if (request.method !== 'POST') return reply(response, 404, { error: '视频时间接口不存在。' });
        const body = await readJson(request);
        if (url.pathname === '/api/video/policy') { let result; try { result = videoLimits.savePolicy(body, { explicit: true }); } catch (error) { error.status ||= 400; throw error; } await enforceVideo(); return reply(response, 200, result); }
        if (url.pathname === '/api/video/start') {
          if (Object.keys(body).length) return reply(response, 400, { error: '开始新一轮不接受额外参数。' });
          if (watchService?.state().running) return reply(response, 409, { error: '请先停止自主观看，再开始新一轮。' });
          active?.abort.abort(new Error('用户开始新一轮，结束上一次视频任务。'));
          forwardAbort?.abort(new Error('用户开始新一轮，结束上一次转发操作。'));
          await Promise.allSettled(['api','dsh'].map((source) => pauseSource(source)));
          const state = videoLimits.markSession('api', { explicit: true }); lastVideoDenial = '';
          append({ type: 'video.started', message: '已开始观看，插件与软件共用当天观看时长和模型请求额度。' });
          return reply(response, 200, state);
        }
        if (url.pathname === '/api/video/end') { if (Object.keys(body).length) return reply(response, 400, { error: '结束当前轮不接受额外参数。' }); const state = videoLimits.endSession({ explicit: true }); await enforceVideo(); return reply(response, 200, state); }
        return reply(response, 404, { error: '视频时间接口不存在。' });
      }
      if (url.pathname.startsWith('/api/chat/')) {
        if (!chatService) return reply(response, 503, { error: '私信模块尚未就绪。' });
        let result;
        if (request.method === 'GET' && url.pathname === '/api/chat/state') result = chatService.state();
        else if (request.method === 'GET' && url.pathname === '/api/chat/unanswered') result = chatService.unanswered();
        else if (request.method === 'GET' && url.pathname === '/api/chat/contacts') { result = await chatService.listContacts(); friendInteractions?.clearError?.(); }
        else if (request.method === 'GET' && url.pathname === '/api/chat/recent') {
          const contact = (chatService.state()?.policy?.allowlist || []).find((item) => item && typeof item.id === 'string');
          if (!contact) result = { messages: [] };
          else {
            const now = Date.now();
            if (now - chatRecentCache.at > 4000) {
              try {
                const snapshot = await chatService.readConversation(contact.id, { signal: AbortSignal.timeout(20000) });
                const receivedAt = new Map(), receivedTextAt = new Map(), sentTextAt = new Map();
                for (const event of chatService.state()?.events || []) {
                  if (event.type === 'message.received') for (const item of event.messages || []) {
                    if (item?.id) receivedAt.set(item.id, event.at);
                    if (item?.text) receivedTextAt.set(String(item.text).trim(), event.at);
                  }
                  if (event.type === 'reply.sent' && event.text) sentTextAt.set(String(event.text).trim(), event.at);
                }
                for (const message of snapshot.messages || []) { if (!chatRecentSeenAt.has(message.id)) chatRecentSeenAt.set(message.id, chatRecentSeeded ? Date.now() : 0); }
                chatRecentSeeded = true;
                const cardAt = new Map();
                try { for (const op of shareService?.state?.()?.recent || []) { const t = op.completedAt || op.startedAt; if (op.videoId && t) cardAt.set(String(op.videoId), t); } } catch {}
                const norm = (value) => (value == null ? null : (typeof value === 'number' ? new Date(value).toISOString() : value));
                const list = (snapshot.messages || []).slice(-12).map((message) => {
                  const txt = String(message.text || '').trim();
                  const cardTime = message.media?.videoId ? cardAt.get(String(message.media.videoId)) : null;
                  const seenMs = chatRecentSeenAt.get(message.id) || 0;
                  const guessMs = (label) => {
                    const text = String(label || '').trim();
                    const minutes = text.match(/^(\d+)\s*分钟前$/); if (minutes) return now - Number(minutes[1]) * 60000;
                    const hours = text.match(/^(\d+)\s*小时前$/); if (hours) return now - Number(hours[1]) * 3600000;
                    if (text === '刚刚') return now;
                    const parsed = Date.parse(text);
                    return Number.isFinite(parsed) ? parsed : null;
                  };
                  const choices = [
                    ['event', receivedAt.get(message.id) || receivedTextAt.get(txt) || sentTextAt.get(txt)],
                    ['card', cardTime],
                    ['send', txt ? noteSentAt.get(txt) : null],
                    ['seen', seenMs ? new Date(seenMs).toISOString() : null],
                    ['dom', guessMs(message.timestamp || message.at)],
                  ];
                  const picked = choices.find(([, value]) => value) || ['none', null];
                  return {
                    id: message.id,
                    sender: message.sender || message.direction || 'unknown',
                    text: typeof message.text === 'string' ? message.text.slice(0, 300) : '',
                    kind: message.kind || null,
                    mediaAuthor: message.media?.author || null,
                    mediaTitle: message.media?.title || null,
                    mediaVideoId: message.media?.videoId || null,
                    at: norm(picked[1]),
                    atSource: picked[0],
                  };
                });
                // 旧消息（只有抖音分组标签那种）按顺序补一个合理时间：不早于上一条，保持递增。
                let lastMs = 0;
                for (const item of list) {
                  const ms = item.at ? Date.parse(item.at) : NaN;
                  if (!Number.isFinite(ms)) { if (lastMs) { item.at = new Date(lastMs).toISOString(); item.atSource = 'fill'; } continue; }
                  if (lastMs && ms < lastMs) { item.at = new Date(lastMs).toISOString(); item.atSource = 'fill'; } else lastMs = ms;
                }
                chatRecentCache = { at: now, messages: list };
              } catch (error) { chatRecentCache = { ...chatRecentCache, at: now, error: String(error?.message || error).slice(0, 120) }; }
            }
            result = { ...chatRecentCache };
          }
        }
        else if (request.method === 'POST') {
          const body = await readJson(request);
          if (url.pathname === '/api/chat/configure') result = await friendInteractions.configureContacts(body);
          else if (url.pathname === '/api/chat/start') { await friendInteractions.configure({enabled:true},{explicit:true}); result=chatService.state(); }
          else if (url.pathname === '/api/chat/stop') { await friendInteractions.configure({enabled:false},{explicit:true}); result=chatService.state(); }
          else if (url.pathname === '/api/chat/prepare') { if (Object.keys(body).length) return reply(response,400,{error:'准备回复通道不接受参数。'}); result=await friendInteractions.prepareChat(); }
          else if (url.pathname === '/api/chat/unanswered/resolve') { const resolved=await friendInteractions.resolveUnanswered(body); result={...resolved,unanswered:chatService.unanswered()}; }
          else if (url.pathname === '/api/chat/resolve') {
            if (Object.keys(body).length !== 1 || typeof body.recipientId !== 'string') return reply(response, 400, { error: '只接受已核对的许可联系人。' });
            result = await friendInteractions.resumeContact(body.recipientId);
          }
          else if (url.pathname === '/api/chat/send') result = await noteSender(body.recipientId, body.text);
          else return reply(response, 404, { error: '私信接口不存在。' });
        } else return reply(response, 404, { error: '私信接口不存在。' });
        return reply(response, 200, redact(result, [config.apiKey]));
      }
      if (request.method === 'GET' && url.pathname === '/api/state') {
        const since = Number(url.searchParams.get('since')) || 0;
        return reply(response, 200, { running: Boolean(active), task: active ? { id: active.id, instruction: redact(active.instruction, [config.apiKey]), startedAt: active.startedAt, status: active.abort.signal.aborted ? 'stopping' : 'running' } : lastTask, events: events.filter((item) => item.revision > since), revision, browser: lastBrowserState });
      }
      if (request.method === 'GET' && url.pathname === '/api/memory') {
        const query = (url.searchParams.get('query') || '').slice(0, 300);
        const result = await controller.execute('douyin_recall', { query, limit: 12 });
        return reply(response, 200, { result: redact(result, [config.apiKey]) });
      }
      if (request.method === 'POST' && url.pathname === '/api/task') {
        if (active || forwardAbort || watchService?.state().running) return reply(response, 409, { error: '已有任务、自主观看或转发正在执行，请等待或停止。' });
        if (videoLimits) { const permit = videoLimits.beforeAction('api', 'douyin_open'); if (!permit.allowed) { await enforceVideo(); return reply(response, 409, { error: permit.reason, videoTime: permit.state }); } }
        if (!config.apiKey) return reply(response, 400, { error: '未配置 DeepSeek API Key，请打开本机 API 设置。' });
        const { instruction } = await readJson(request);
        if (typeof instruction !== 'string' || !instruction.trim() || instruction.length > 4_000) return reply(response, 400, { error: '任务请输入 1 至 4000 个字符。' });
        if (active || forwardAbort || watchService?.state().running) return reply(response, 409, { error: '已有任务、自主观看或转发正在执行，请等待或停止。' });
        const releaseManual = watchService?.claimManual('task');
        const task = { id: randomUUID(), instruction: instruction.trim(), startedAt: new Date().toISOString(), abort: new AbortController() };
        active = task;
        append({ type: 'task.started', message: task.instruction, at: task.startedAt });
        reply(response, 202, { id: task.id, status: 'running' });
        task.completion = Promise.resolve().then(() => agent.runTask({ instruction: task.instruction, signal: task.abort.signal, onEvent: append })).then((result) => {
          lastTask = redact({ id: task.id, instruction: task.instruction, startedAt: task.startedAt, endedAt: new Date().toISOString(), ...result }, [config.apiKey]);
          append({ type: `task.${result.status}`, message: result.status === 'completed' ? 'DeepSeek 已答复，见上方结果。' : result.message, at: lastTask.endedAt });
        }).catch((error) => {
          lastTask = { id: task.id, status: 'failed', message: redact(error.message || String(error), [config.apiKey]) };
          append({ type: 'task.failed', message: lastTask.message });
        }).finally(async () => { try { await releaseManual?.(); } catch (error) { append({ type: 'task.coordination_error', message: error.message }); } finally { if (active === task) active = null; } });
        return;
      }
      if (request.method === 'POST' && url.pathname === '/api/stop') {
        await readJson(request);
        active?.abort.abort(new Error('用户停止任务。'));
        return reply(response, 200, { stopping: Boolean(active), message: active ? '已发送停止请求，正在结束当前操作。' : '当前没有任务运行。' });
      }
      return reply(response, 404, { error: '地址不存在。' });
    } catch (error) { if (!response.destroyed && !response.headersSent) reply(response, error.status || 500, { error: redact(error.message || String(error), [config.apiKey]) }); }
  });
  server.requestTimeout = 15_000;
  server.headersTimeout = 10_000;
  server.keepAliveTimeout = 5_000;
  server.apiConfig = () => publicApiConfig(config);
  server.configureApi = value => {
    if (stopping) throw new Error('本机服务正在退出，不能修改 API 设置。');
    const spark = sparkService?.state();
    if (active || forwardAbort || shareService?.active || commentService?.active || watchService?.state().running || chatService?.starting || chatService?.busy || spark?.running || spark?.starting || spark?.busy || spark?.worker?.alive) throw new Error('请先停止视频任务、自主观看、评论、转发或等待正在处理的私信完成，再修改 API 设置。');
    const updated = normalizeApiConfig(value);
    Object.assign(config, updated);
    agent.config = config;
    if (chatService) { chatService.config = config; if (chatService.agent) chatService.agent.config = config; }
    if (watchService) { watchService.config = config; if (watchService.agent) watchService.agent.config = config; if (watchService.commentAgent) watchService.commentAgent.config = config; }
    if (sparkService) { sparkService.config = config; if (sparkService.agent) sparkService.agent.config = config; }
    void friendInteractions.reconcile();
    return publicApiConfig(config);
  };
  server.stopTask = () => { const error = new Error('控制台已关闭。'); active?.abort.abort(error); forwardAbort?.abort(error); browserAbort?.abort(error); watchService?.cancel(); };
  server.enforceVideoLimits = enforceVideo;
  const cleanup = () => cleanupPromise ??= (async () => {
    stopping = true;
    await friendInteractions.close();
    cancelVideoWatch?.();
    await watchSchedule.close();
    const pending = active?.completion;
    server.stopTask();
    // 暂停现有视频，再等待领域操作、浏览器连接与 worker 一起退出。
    const sharedWatch = watchService?.state();
    const protectedSource = sharedWatch?.worker?.alive && !sharedWatch.owned ? sharedWatch.worker.source : null;
    await Promise.allSettled(['api', 'dsh'].filter(source => source !== protectedSource).map(source => pauseSource(source)));
    // 续火花复用私信浏览器，先取消其发送事务再关闭共用页面。
    const sparkResults = await Promise.allSettled(sparkService ? [Promise.resolve().then(() => sparkService.close())] : []);
    const results = await Promise.allSettled([
      ...(pending ? [pending] : []),
      ...(watchService ? [Promise.resolve().then(() => watchService.close())] : []),
      ...(shareService ? [Promise.resolve().then(() => shareService.close())] : []),
      ...(commentService ? [Promise.resolve().then(() => commentService.close())] : []),
      ...(chatService ? [Promise.resolve().then(() => chatService.close())] : []),
      ...(typeof controller.close === 'function' ? [Promise.resolve().then(async () => { if (controller.source === protectedSource) controller.limitsEnabled = false; await controller.close(); })] : []),
      ...shutdownHooks.map(hook => Promise.resolve().then(hook)),
    ]);
    const errors = [...sparkResults, ...results].filter(result => result.status === 'rejected').map(result => result.reason);
    if (errors.length) throw new AggregateError(errors, '本机服务退出时未能释放全部资源。');
  })();
  server.addShutdownHook = (hook) => {
    if (stopping || typeof hook !== 'function') throw new Error('退出清理回调必须在服务停止前注册。');
    shutdownHooks.push(hook);
  };
  server.watchSchedule = watchSchedule;
  server.friendInteractions = friendInteractions;
  server.noteSender = noteSender;
  server.billingService = billingService;
  server.stop = () => stopPromise ??= (async () => {
    stopping = true;
    cancelVideoWatch?.();
    await watchSchedule.close();
    server.stopTask();
    const cleaned = cleanup();
    // close 事件也会监听同一清理 Promise；提前挂拒绝处理，随后统一回传。
    void cleaned.catch(() => {});
    await new Promise((resolve, reject) => {
      server.close(error => error && error.code !== 'ERR_SERVER_NOT_RUNNING' ? reject(error) : resolve());
      server.closeIdleConnections();
    });
    await cleaned;
  })();
  server.on('close', () => {
    if (!stopPromise) void cleanup().catch((error) => console.error(`本机服务退出失败：${redact(error.message || String(error), [config.apiKey])}`));
  });
  return server;
}

export function stopApiServer(server) {
  if (typeof server?.stop !== 'function') throw new TypeError('只能停止本工具创建的服务。');
  return server.stop();
}

export async function startApiServer({ port = Number(process.env.DOUYIN_API_PORT || 3218), config = loadApiConfig(), controller, chatService, videoLimits = new VideoLimits(), mediaAdapter, personaMemory, watchService, shareService, sparkService, commentService, reportService, modeService, taskLimits, htmlFile, staticRoot } = {}) {
  const workerStateDir = videoLimits?.stateDir ?? resolveRuntimePaths().stateDir;
  if (!Number.isInteger(port) || (port !== 0 && port < 1024) || port > 65535) throw new Error('端口须为 0，或 1024 至 65535 的整数。');
  if (!controller) {
    const { BrowserController } = await import('./core.mjs');
    controller = new BrowserController({ source: 'api', videoLimits });
  }
  if (!chatService) {
    const [{ ChatService }, { ChatBrowser }] = await Promise.all([import('./chat-service.mjs'), import('./chat-browser.mjs')]);
    chatService = new ChatService({ browser: new ChatBrowser({ source: 'api-chat' }), config, onPrepared:options=>controller.releaseIdlePreparePage?.(options), observeSharedWork:typeof controller.observeSharedWork==='function'?input=>controller.observeSharedWork(input):undefined, videoLimits });
  }
  const { BrowserController } = await import('./core.mjs');
  if (!mediaAdapter) { const { MediaAdapter } = await import('./media/index.mjs'); mediaAdapter = new MediaAdapter(); }
  if (!personaMemory) { const { PersonaMemory } = await import('./persona-memory.mjs'); personaMemory = new PersonaMemory(); personaMemory.initialize({ importLegacy: false }); }
  if (chatService?.agent) { chatService.agent.personaMemory = personaMemory; if (typeof controller.store === 'function') chatService.agent.getMemoryStore = () => controller.store(); }
  taskLimits ??= new TaskLimits({ stateDir: videoLimits.stateDir ?? resolveRuntimePaths().stateDir });
  const taskPolicy = taskLimits.state().policy;
  const agent = new ApiAgent({ controller, config, personaMemory, maxSteps: taskPolicy.maxSteps, maxToolCalls: taskPolicy.maxToolCalls, taskTimeoutMs: taskPolicy.timeoutSeconds * 1000 });
  if (!shareService) shareService = new AutonomousShare({ controller, videoLimits, personaMemory, stateDir: videoLimits.stateDir ?? resolveRuntimePaths().stateDir, source: 'api' });
  if (!commentService) commentService = new AutonomousComments({ controller, videoLimits, personaMemory, stateDir: videoLimits.stateDir ?? resolveRuntimePaths().stateDir, source: 'api' });
  if (!reportService && personaMemory.personaFolder && personaMemory.stateFile) reportService = new DailyReport({ personaMemory, stateDir: videoLimits.stateDir ?? resolveRuntimePaths().stateDir });
  if (!modeService) {
    if (typeof controller.getWatchMode === 'function') modeService = await controller.getWatchMode();
    else { const { WatchMode } = await import('./watch-mode.mjs'); modeService = new WatchMode({ stateDir: videoLimits.stateDir ?? resolveRuntimePaths().stateDir, source: 'api' }); }
  }
  if (!sparkService && chatService.browser) sparkService = new SparkService({ browser: chatService.browser, config, personaMemory, stateDir: videoLimits.stateDir ?? resolveRuntimePaths().stateDir, source: 'api' });
  if (!watchService) watchService = new AutonomousWatch({ controller, config, personaMemory, videoLimits, agent, stateDir: videoLimits.stateDir ?? resolveRuntimePaths().stateDir });
  watchService.shareService = shareService;
  watchService.commentService = commentService; watchService.ownsCommentService = false;
  if (chatService) chatService.getActivity = () => {
    try {
      const state = watchService?.state?.() || {};
      const phase = typeof state.phase === 'string' ? state.phase : 'idle';
      const running = state.running === true;
      const resting = running && phase === 'waiting';
      const watching = running && ['preparing', 'observing', 'listening', 'watching', 'model', 'sharing', 'comment-model'].includes(phase);
      const remaining = Number.isFinite(state.remainingSeconds) ? Math.max(0, Math.round(state.remainingSeconds)) : null;
      return { resting, watching, phase, remainingSeconds: remaining };
    } catch { return undefined; }
  };
  if (reportService) watchService.reportService = reportService;
  const dshVideoController = new BrowserController({ source: 'dsh' });
  const pauseVideoSources = async (source) => { const target = source === 'api' ? controller : dshVideoController; if (typeof target.pauseForLimits !== 'function') throw new Error('浏览器底座尚未提供 pauseForLimits，到点暂停未验收。'); return target.pauseForLimits(); };
  const server = createApiServer({ controller, config, chatService, videoLimits, pauseVideoSources, mediaAdapter, personaMemory, watchService, shareService, sparkService, commentService, reportService, modeService, taskLimits, agent, port, htmlFile, staticRoot });
  if (shareService && typeof server.noteSender === 'function') shareService.noteSender = server.noteSender;
  // 无头环境下偶发“标签页收不到输入事件”：定时探针检测 mousemove，失活就关掉旧标签页并重建聊天页。
  if (process.env.DOUYIN_HEADLESS === '1') {
    let healing = false;
    const probeInputAlive = async page => {
      try {
        await page.evaluate(() => { window.__dafeiyuInputProbe = 0; document.addEventListener('mousemove', () => { window.__dafeiyuInputProbe = 1; }, { capture: true, once: true }); });
        await page.mouse.move(300, 300);
        await page.waitForTimeout(200);
        return await page.evaluate(() => window.__dafeiyuInputProbe === 1);
      } catch { return true; }
    };
    const healTimer = setInterval(async () => {
      if (healing) return;
      try {
        const page = chatService?.browser?.controller?.page;
        if (!page || page.isClosed()) return;
        try { if (chatService.state?.()?.busy === true) return; } catch {}
        if (await probeInputAlive(page)) return;
        try { await page.bringToFront(); } catch {}
        await new Promise(resolve => setTimeout(resolve, 400));
        if (await probeInputAlive(page)) return;
        let where = '';
        try { where = await page.evaluate(() => location.href + ' | ' + document.title); } catch {}
        healing = true;
        console.log('大肥鱼自愈：聊天标签页收不到输入事件，关闭旧页并重建。' + (where ? ' [' + where.slice(0, 140) + ']' : ''));
        await page.close().catch(() => {});
        await new Promise(resolve => setTimeout(resolve, 800));
        let prepared = false;
        for (let attempt = 0; attempt < 4 && !prepared; attempt++) {
          try { await server.friendInteractions.prepareChat(); prepared = true; }
          catch (error) { await new Promise(resolve => setTimeout(resolve, 3000)); }
        }
        if (!prepared) console.log('自愈重建聊天页失败：重试 4 次仍未成功');
        if (prepared) {
          // 聊天 worker 的页面引用会停在旧页上，重建页面后顺手重启它，绑定新页。
          try {
            await server.friendInteractions.configure({ enabled: false }, { explicit: true });
            await new Promise(resolve => setTimeout(resolve, 1500));
            await server.friendInteractions.configure({ enabled: true }, { explicit: true });
          } catch (error) { console.log('自愈后重启聊天 worker 失败：' + String(error?.message || error).slice(0, 100)); }
        }
      } catch {}
      finally { healing = false; }
    }, 20_000);
    healTimer.unref?.();
    server.addShutdownHook(() => { clearInterval(healTimer); });

    // 浏览器自愈：连接失联（调试连接超时）→ 重启浏览器；专用浏览器未运行 → 自动打开并恢复私信。
    let restartingBrowser = false;
    const browserHealTimer = setInterval(async () => {
      if (restartingBrowser) return;
      try {
        let reasonText = chatService?.state?.()?.contacts?.[0]?.reason || '';
        try {
          const friendState = server.friendInteractions.state();
          const snap = interactionStatus({ friend: friendState, chat: chatService?.state(), share: shareService?.state(), comments: commentService?.state(), watch: watchService?.state(), modelReady: Boolean(config.apiKey) });
          reasonText = [snap.presence?.reason || '', reasonText].filter(Boolean).join(' ');
        } catch {}
        const connBroken = /调试连接等候30秒|无法连接本工具的专用 Edge/.test(reasonText);
        const noBrowser = /专用浏览器未运行/.test(reasonText);
        if (!connBroken && !noBrowser) return;
        if (!connBroken && (watchService?.state?.().running || chatService?.state?.()?.running)) return;
        restartingBrowser = true;
        console.log('大肥鱼自愈：' + (connBroken ? '专用浏览器连接失联，重启专用浏览器。' : '专用浏览器未运行，自动打开并恢复私信。'));
        if (connBroken) {
          try {
            const file = path.join(resolveRuntimePaths().browserControlDir, 'browser.json');
            const state = JSON.parse(await fs.readFile(file, 'utf8'));
            if (Number.isInteger(state?.pid) && state.pid > 0) process.kill(state.pid, 'SIGTERM');
          } catch {}
          await new Promise(resolve => setTimeout(resolve, 1500));
          try { const { spawnSync } = await import('node:child_process'); spawnSync('pkill', ['-f', 'chrome-linux-arm64/chrome']); } catch {}
          await new Promise(resolve => setTimeout(resolve, 2000));
        }
        try { await controller.openBrowser({ signal: AbortSignal.timeout(90_000) }); } catch (error) { console.log('自愈：打开专用浏览器失败 ' + String(error?.message || error).slice(0, 100)); }
        await new Promise(resolve => setTimeout(resolve, 2000));
        let prepared = false;
        for (let attempt = 0; attempt < 4 && !prepared; attempt += 1) {
          try { await server.friendInteractions.prepareChat(); prepared = true; }
          catch (error) { await new Promise(resolve => setTimeout(resolve, 3000)); }
        }
        if (prepared) {
          try {
            await server.friendInteractions.configure({ enabled: false }, { explicit: true });
            await new Promise(resolve => setTimeout(resolve, 1500));
            await server.friendInteractions.configure({ enabled: true }, { explicit: true });
          } catch {}
        }
      } catch {}
      finally { restartingBrowser = false; }
    }, 12_000);
    browserHealTimer.unref?.();
    server.addShutdownHook(() => { clearInterval(browserHealTimer); });

    // 视频（api）标签页看门狗：换片/滚动输入失效时换一张新页，避免自动观看因输入失效停摆。
    let healingVideo = false;
    const healVideoTimer = setInterval(async () => {
      if (healingVideo) return;
      try {
        if (watchService?.state?.().running) return;
        const page = controller?.page;
        if (!page || page.isClosed()) return;
        if (await probeInputAlive(page)) return;
        try { await page.bringToFront(); } catch {}
        await new Promise(resolve => setTimeout(resolve, 400));
        if (await probeInputAlive(page)) return;
        let where = '';
        try { where = await page.evaluate(() => location.href + ' | ' + document.title); } catch {}
        healingVideo = true;
        console.log('大肥鱼自愈：视频标签页收不到输入事件，关闭旧页并重建。' + (where ? ' [' + where.slice(0, 140) + ']' : ''));
        await page.close().catch(() => {});
        await new Promise(resolve => setTimeout(resolve, 800));
        await controller.withPage(async () => true, { signal: AbortSignal.timeout(90000) });
      } catch (error) { console.log('视频页自愈失败：' + String(error?.message || error).slice(0, 120)); }
      finally { healingVideo = false; }
    }, 30_000);
    healVideoTimer.unref?.();
    server.addShutdownHook(() => { clearInterval(healVideoTimer); });

    // 自动观看失败后（非登录/验证类）：主动重建视频标签页，等调度 2 分钟后自动重试。
    let lastFailureRecoveredAt = 0;
    const recoverTimer = setInterval(async () => {
      try {
        if (healingVideo) return;
        const ws = watchService?.state?.();
        if (!ws || ws.running || ws.status !== 'failed') return;
        // 主动催一次调度：避免定时器没接上重试时长时间停着
        try { const pendingTick = server.watchSchedule?.tick?.(); if (pendingTick?.catch) pendingTick.catch(() => {}); } catch {}
        const sch = server.watchSchedule?.state?.();
        if (!sch?.policy?.enabled) return;
        const failedAt = Date.parse(sch.last?.completedAt || sch.last?.startedAt || '') || 0;
        if (!failedAt || failedAt <= lastFailureRecoveredAt) return;
        if (Date.now() - failedAt > 10 * 60 * 1000) return;
        lastFailureRecoveredAt = failedAt;
        if (Date.now() - failedAt > 120 * 1000) {
          // 失败超过 2 分钟仍未自动重试：清一次失败计数并催调度（与人工“关开开关”等效）
          try { await server.watchSchedule.configure({ enabled: true }, { explicit: true }); } catch {}
          try { const pendingTick = server.watchSchedule.tick?.(); pendingTick?.catch?.(() => {}); } catch {}
        }
        const page = controller?.page;
        if (page && !page.isClosed()) await page.close().catch(() => {});
        await controller.withPage(async () => true, { signal: AbortSignal.timeout(90000) });
        console.log('大肥鱼自愈：观看失败后重建视频标签页，等待自动重试。');
      } catch (error) { console.log('失败自愈重建视频页失败：' + String(error?.message || error).slice(0, 120)); }
    }, 30_000);
    recoverTimer.unref?.();
    server.addShutdownHook(() => clearInterval(recoverTimer));
  }

  // 看完视频主动发感想：白天每隔几分钟看一次观看决策里“留下”的视频，偶尔主动给许可好友发一条文字私信。
  {
    const thoughtFile = path.join(videoLimits?.stateDir ?? resolveRuntimePaths().stateDir, 'proactive-thought.json');
    const loadThought = async () => { try { return JSON.parse(await fs.readFile(thoughtFile, 'utf8')); } catch { return { lastKey: '', sentAt: 0, day: '', count: 0 }; } };
    const saveThought = async value => { try { await fs.writeFile(thoughtFile, JSON.stringify(value), { mode: 0o600 }); } catch {} };
    const runThought = async () => {
      try {
        const now = Date.now();
        const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Shanghai', hour: '2-digit', hourCycle: 'h23' }).format(new Date(now)));
        if (!(hour >= 8 && hour < 23)) return;
        const decision = watchService?.state?.()?.lastDecision;
        if (server.watchSchedule?.state?.().policy?.enabled !== true) return;
        if (!decision || decision.action !== 'stay') return;
        const text = String(decision.reason || decision.reflection || '').replace(/\s+/g, ' ').trim();
        if (text.length < 10) return;
        const key = (decision.reason || '') + '|' + (decision.reflection || '');
        const saved = await loadThought();
        if (saved.lastKey === key) return;
        const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' }).format(new Date(now));
        if (saved.day !== day) { saved.day = day; saved.count = 0; }
        if (saved.count >= 16) return;
        if (now - (saved.sentAt || 0) < 20 * 60 * 1000) return;
        const allow = chatService?.state?.()?.policy?.allowlist || [];
        const recipient = allow.find(item => item && typeof item.id === 'string');
        if (!recipient) return;
        // 让模型把观看判断改写成一句自然口语（不像模板）
        let spoken = '';
        try {
          if (config.apiKey) {
            const video = watchService?.state?.()?.currentVideo || {};
            const prompt = `你是“小鱼”，一个爱刷抖音的普通女生。你刚看完一个视频${video.title ? '「' + String(video.title).slice(0, 80) + '」' : ''}${video.author ? '（作者：' + String(video.author).slice(0, 30) + '）' : ''}。\n你当时的感受：${String(decision.reason || '').slice(0, 200)}\n画面补充：${String(decision.reflection || '').slice(0, 200)}\n请用第一人称、口语化地说一句你的真实想法（15~45 字），像跟朋友随口聊那样；不要用“刚看到一个视频”这类开头，不要说“观察/采样/帧”这些词，不要编造没看到的画面。只输出这句话。`;
            for (let attempt = 0; attempt < 2 && !spoken; attempt += 1) {
              const response = await fetch(config.baseUrl + '/chat/completions', { method: 'POST', headers: { 'content-type': 'application/json', Authorization: 'Bearer ' + config.apiKey }, body: JSON.stringify({ model: config.model, messages: [{ role: 'user', content: prompt }], temperature: 0.9, max_tokens: 400 }), signal: AbortSignal.timeout(30000) });
              const data = await response.json();
              const choice = data?.choices?.[0];
              const candidate = String(choice?.message?.content || '').replace(/\s+/g, ' ').replace(/^["“”\s]+|["“”\s]+$/g, '').trim();
              // 只接受完整的一句：finish_reason 不是 length（防截断）、8~80 字、有句末标点、别用“刚看到”开头
              if (choice?.finish_reason !== 'length' && candidate.length >= 8 && candidate.length <= 80 && !/^(刚看到|看到一个)/.test(candidate) && /[。！？!?～…]$/.test(candidate)) spoken = candidate;
            }
          }
        } catch {}
        const result = await server.noteSender?.(recipient.id, spoken || text);
        if (result?.sent) {
          saved.lastKey = key; saved.sentAt = now; saved.count += 1;
          await saveThought(saved);
          console.log('大肥鱼主动感想已发送：' + (spoken || text).slice(0, 80));
        } else if (result) {
          console.log('大肥鱼主动感想未发出：' + String(result.reason || '').slice(0, 80));
        }
      } catch {}
    };
    const thoughtTimer = setInterval(() => { void runThought(); }, 60 * 1000);
    setTimeout(() => { void runThought(); }, 20_000).unref?.();
    thoughtTimer.unref?.();
    server.addShutdownHook(() => clearInterval(thoughtTimer));
  }

  // 偶尔主动找主人聊天（不靠视频触发）：白天随机间隔，1~3 次/天；模型写一句自然口语；不在刚聊过/正在回复时打扰。
  {
    const chatFile = path.join(videoLimits?.stateDir ?? resolveRuntimePaths().stateDir, 'proactive-chat.json');
    const loadChat = async () => { try { return JSON.parse(await fs.readFile(chatFile, 'utf8')); } catch { return { day: '', count: 0, lastSentAt: 0, nextDueAt: 0, lastText: '' }; } };
    const saveChat = async value => { try { await fs.writeFile(chatFile, JSON.stringify(value), { mode: 0o600 }); } catch {} };
    const lastConversationAt = () => {
      try {
        const events = chatService?.state?.()?.events || [];
        let latest = 0;
        for (const e of events) if (e.type === 'message.received' || e.type === 'reply.sent') { const t = Date.parse(e.at || ''); if (Number.isFinite(t) && t > latest) latest = t; }
        return latest || 0;
      } catch { return 0; }
    };
    const runChat = async () => {
      try {
        const now = Date.now();
        const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Shanghai', hour: '2-digit', hourCycle: 'h23' }).format(new Date(now)));
        if (!(hour >= 9 && hour < 22)) return;
        const chat = chatService?.state?.();
        if (chat?.running !== true) return;
        if (server.watchSchedule?.state?.().policy?.enabled !== true) return;
        const pending = (chat?.contacts || []).some(item => item?.pending && ['reading', 'observing', 'model', 'sending', 'outbound-wait', 'recovering'].includes(item.pending.phase));
        if (pending) return;
        const saved = await loadChat();
        const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' }).format(new Date(now));
        if (saved.day !== day) { saved.day = day; saved.count = 0; saved.nextDueAt = 0; }
        if (saved.count >= 6) return;
        if (!saved.nextDueAt) { saved.nextDueAt = now + Math.floor(Math.random() * 41) * 60000; await saveChat(saved); return; }
        if (now < saved.nextDueAt) return;
        if (now - lastConversationAt() < 10 * 60000) { saved.nextDueAt = now + 10 * 60000; await saveChat(saved); return; }
        const allow = chat?.policy?.allowlist || [];
        const recipient = allow.find(item => item && typeof item.id === 'string');
        if (!recipient) return;
        let spoken = '';
        try {
          if (config.apiKey) {
            const minute = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Shanghai', minute: '2-digit' }).format(new Date(now)));
            const prompt = `你是“小鱼”，一个爱刷抖音的普通女生，正在和主人私信聊天。现在是北京时间 ${hour}:${String(minute).padStart(2, '0')}。主人有一会儿没发消息了，请主动给主人发一句自然口语的话（15~40 字），像普通女生主动找朋友聊天那样：问问主人在干嘛、关心一下/提醒休息、或分享一点自己的小想法或小情绪。不要用“刚看到一个视频”开头，不要提你是 AI 或自动发送，不要编造具体事件。${saved.lastText ? '不要重复这句话（上次你说过）：「' + String(saved.lastText).slice(0, 60) + '」。' : ''}只输出这一句话。`;
            for (let attempt = 0; attempt < 2 && !spoken; attempt += 1) {
              const response = await fetch(config.baseUrl + '/chat/completions', { method: 'POST', headers: { 'content-type': 'application/json', Authorization: 'Bearer ' + config.apiKey }, body: JSON.stringify({ model: config.model, messages: [{ role: 'user', content: prompt }], temperature: 0.9, max_tokens: 400 }), signal: AbortSignal.timeout(30000) });
              const data = await response.json();
              const choice = data?.choices?.[0];
              const candidate = String(choice?.message?.content || '').replace(/\s+/g, ' ').replace(/^["“”\s]+|["“”\s]+$/g, '').trim();
              if (choice?.finish_reason !== 'length' && candidate.length >= 8 && candidate.length <= 60 && !/^(刚看到|看到一个)/.test(candidate) && /[。！？!?～…]$/.test(candidate)) spoken = candidate;
            }
          }
        } catch {}
        const text = spoken || '主人这会儿在忙什么呀？小鱼有点想你了。';
        const result = await server.noteSender?.(recipient.id, text);
        if (result?.sent) {
          saved.lastText = text; saved.lastSentAt = now; saved.count += 1;
          saved.nextDueAt = now + Math.floor(Math.random() * 41) * 60000;
          await saveChat(saved);
          console.log('大肥鱼主动聊天已发送：' + text.slice(0, 60));
        } else if (result) {
          saved.nextDueAt = now + (5 + Math.floor(Math.random() * 11)) * 60000; await saveChat(saved);
          console.log('大肥鱼主动聊天未发出：' + String(result.reason || '').slice(0, 80));
        }
      } catch {}
    };
    const chatTimer = setInterval(() => { void runChat(); }, 60 * 1000);
    setTimeout(() => { void runChat(); }, 45_000).unref?.();
    chatTimer.unref?.();
    server.addShutdownHook(() => clearInterval(chatTimer));
  }

  server.addShutdownHook(() => { const state = watchService.state(); if (state.worker?.alive && !state.owned && state.worker.source === 'dsh') dshVideoController.limitsEnabled = false; return dshVideoController.close(); });
  try {
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', resolve); });
  } catch (error) {
    await server.stop().catch(() => {});
    throw error;
  }
  try { const cleared = cleanupStaleWorkerLocks(workerStateDir); if (cleared.length) console.log('启动时清理陈旧 worker 锁：' + cleared.join(', ')); } catch {}
  server.watchSchedule.start();
  server.billingService?.start?.();
  void server.friendInteractions.start();
  if (process.env.FISH_AUTOSTART === '1') {
    // 开机/引擎启动：如果上次不是一键关闭（没有 fish-sleep.json），真正恢复看视频和回私信。
    // 以前这里只打一行日志，导致引擎重启后 API 活着、服务却全停，App 只能显示“一键启动”。
    const sleepFile = path.join(resolveRuntimePaths().stateDir, 'fish-sleep.json');
    let wasClosed = false;
    try { await fs.access(sleepFile); wasClosed = true; } catch {}
    if (wasClosed) {
      console.log('开机自启：上次已一键关闭，保持关闭');
    } else {
      console.log('开机自启：按上次运行状态自动启动服务');
      void (async () => {
        try {
          const base = `http://127.0.0.1:${server.address()?.port ?? port}`;
          const boot = await fetch(base + '/api/bootstrap');
          if (!boot.ok) throw new Error('bootstrap ' + boot.status);
          const { token } = await boot.json();
          const res = await fetch(base + '/api/wake', { method: 'POST', headers: { 'x-session-token': token, 'content-type': 'application/json' }, body: '{}' });
          const body = await res.json().catch(() => ({}));
          console.log('开机自启：自动启动' + (res.ok ? '已触发' : '失败 ' + res.status) + (body.error ? '：' + body.error : ''));
        } catch (error) {
          console.log('开机自启：自动启动失败：' + String(error?.message || error).slice(0, 160));
        }
      })();
    }
  }
  console.log(`大肥鱼 · 视频助手：http://127.0.0.1:${server.address().port}`);
  console.log(`模型：${config.model}；凭据：${config.apiKey ? '已在内存读取' : '未配置'}`);
  const signalHandlers = ['SIGINT', 'SIGTERM'].map(signal => {
    const handler = () => { void server.stop().catch(error => { console.error(`退出失败：${redact(error.message, [config.apiKey])}`); process.exitCode = 1; }); };
    process.once(signal, handler);
    return [signal, handler];
  });
  server.addShutdownHook(() => { for (const [signal, handler] of signalHandlers) process.removeListener(signal, handler); });
  return server;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  startApiServer().catch((error) => { console.error(`启动失败：${error.message}`); process.exitCode = 1; });
}
