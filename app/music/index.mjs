// 听音乐插件：从当前视频的真实音轨识别歌名/歌手/曲风，并按歌名歌手取歌词。
// 默认开启；只会处理当前作品的一小段音轨，音频临时文件用后即删，不录麦克风。
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveRuntimePaths } from '../runtime-paths.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_PYTHON = process.env.DOUYIN_MUSIC_PYTHON || path.join(HERE, '.venv', 'bin', 'python');
const BRIDGE = path.join(HERE, 'shazam_bridge.py');
const DEFAULTS = Object.freeze({ version: 1, enabled: true });
const MAX_SNIPPET = 520;

function clean(value, max) {
  return String(value ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim().slice(0, max);
}
function lyricsSnippet(text) {
  const lines = String(text || '').replace(/\[[0-9]{1,2}:[0-9]{2}(?:\.[0-9]+)?\]/g, '').split(/\r?\n/).map(line => line.trim());
  const selected = [];
  for (const line of lines) {
    if (!line) continue;
    if (selected[selected.length - 1] === line) continue;
    selected.push(line);
    if (selected.join('\n').length >= MAX_SNIPPET) break;
  }
  return selected.join('\n').slice(0, MAX_SNIPPET);
}
async function run(command, args, { signal, timeoutMs = 25_000 } = {}) {
  return await new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    let stdout = '', stderr = '';
    let done = false;
    const finish = (fn, value) => { if (done) return; done = true; clearTimeout(timer); signal?.removeEventListener('abort', abort); fn(value); };
    const abort = () => { try { child.kill('SIGKILL'); } catch {} finish(reject, signal.reason instanceof Error ? signal.reason : new Error('音乐识别已取消。')); };
    const timer = setTimeout(() => { try { child.kill('SIGKILL'); } catch {} finish(reject, new Error('音乐识别超时。')); }, timeoutMs);
    signal?.addEventListener('abort', abort, { once: true });
    child.stdout.on('data', chunk => { if (stdout.length < 1_000_000) stdout += chunk; });
    child.stderr.on('data', chunk => { if (stderr.length < 4_000) stderr += chunk; });
    child.on('error', error => finish(reject, error));
    child.on('close', code => finish(code === 0 ? resolve : reject, code === 0 ? { stdout, stderr } : new Error(`音乐识别进程退出 ${code}：${clean(stderr, 180) || '没有错误输出'}`)));
  });
}

export class MusicListener {
  constructor({ stateDir = resolveRuntimePaths().stateDir, python = DEFAULT_PYTHON, ffmpeg = process.env.DOUYIN_MUSIC_FFMPEG || 'ffmpeg', fetchImpl = fetch, timeoutMs = 25_000 } = {}) {
    this.stateDir = stateDir;
    this.settingsFile = path.join(stateDir, 'music-settings.json');
    this.python = python;
    this.ffmpeg = ffmpeg;
    this.fetchImpl = fetchImpl;
    this.timeoutMs = timeoutMs;
  }

  async settings() {
    try {
      const value = JSON.parse(await fs.readFile(this.settingsFile, 'utf8'));
      if (!value || typeof value !== 'object' || Array.isArray(value) || typeof value.enabled !== 'boolean') throw new Error('音乐设置格式错误。');
      return { ...DEFAULTS, enabled: value.enabled };
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      return { ...DEFAULTS };
    }
  }

  async configure(input = {}) {
    if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(key => key !== 'enabled') || typeof input.enabled !== 'boolean') throw Object.assign(new Error('音乐插件设置只接受 enabled 布尔值。'), { status: 400 });
    await fs.mkdir(this.stateDir, { recursive: true });
    await fs.writeFile(this.settingsFile, JSON.stringify({ version: 1, enabled: input.enabled, updatedAt: new Date().toISOString() }, null, 2));
    return this.status();
  }

  async status() {
    const settings = await this.settings();
    let pythonReady = false;
    try { await fs.access(this.python); pythonReady = true; } catch {}
    return {
      enabled: settings.enabled,
      backend: 'shazam',
      source: 'actual-video-audio',
      lyrics: 'LRCLIB',
      external: { audioRecognition: 'Shazam（shazamio）', lyrics: 'lrclib.net' },
      pythonReady,
      note: '只识别当前视频的小段音轨；歌名/歌词来自外部资料，未识别到不要猜。',
    };
  }

  async _recognize(wavFile, { signal }) {
    const { stdout } = await run(this.python, [BRIDGE, wavFile], { signal, timeoutMs: this.timeoutMs });
    let parsed;
    try { parsed = JSON.parse(stdout.trim().split('\n').filter(Boolean).at(-1) || '{}'); } catch { throw new Error('音乐识别服务返回了无法解析的结果。'); }
    if (!parsed.ok) return { ok: false, status: parsed.status || 'not-recognized', error: clean(parsed.error, 160) };
    return parsed;
  }

  async _toWav(input, { signal }) {
    const out = `${input}.wav`;
    await run(this.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y', '-i', input, '-ac', '1', '-ar', '16000', '-t', '12', out], { signal, timeoutMs: 15_000 });
    return out;
  }

  async _lyrics(title, artist, { signal }) {
    if (!title || !artist) return null;
    try {
      const params = new URLSearchParams({ track_name: title, artist_name: artist });
      const response = await this.fetchImpl(`https://lrclib.net/api/search?${params}`, { headers: { 'user-agent': 'dafeiyu-music-listener/1.0' }, signal: AbortSignal.any([signal, AbortSignal.timeout(7000)].filter(Boolean)) });
      if (!response.ok) return null;
      const list = await response.json();
      if (!Array.isArray(list) || !list.length) return null;
      const item = list.find(entry => entry && !entry.instrumental && (entry.plainLyrics || entry.syncedLyrics)) || list[0];
      if (!item) return null;
      const snippet = lyricsSnippet(item.plainLyrics || item.syncedLyrics);
      if (!snippet) return { source: 'LRCLIB', instrumental: item.instrumental === true, snippet: '' };
      return { source: 'LRCLIB', instrumental: item.instrumental === true, snippet };
    } catch { return null; }
  }

  async analyzeFile(file, { signal, durationSeconds } = {}) {
    const settings = await this.settings();
    if (!settings.enabled) return { ok: false, status: 'disabled', note: '听音乐插件已关闭。' };
    let wav;
    try {
      wav = await this._toWav(file, { signal });
      const recognized = await this._recognize(wav, { signal });
      if (!recognized.ok) return recognized;
      const title = clean(recognized.title, 160), artist = clean(recognized.artist, 160);
      const lyrics = await this._lyrics(title, artist, { signal });
      return {
        ok: true,
        status: 'recognized',
        source: 'Shazam 实际音轨识别',
        title,
        artist,
        genre: clean(recognized.genre, 80),
        album: clean(recognized.album, 120),
        released: clean(recognized.released, 80),
        url: clean(recognized.url, 300),
        lyrics,
        features: recognized.features || null,
        durationSeconds: Number.isFinite(durationSeconds) ? durationSeconds : null,
      };
    } catch (error) {
      return { ok: false, status: 'failed', error: clean(error.message, 160) };
    } finally {
      if (wav) try { await fs.unlink(wav); } catch {}
    }
  }
}
