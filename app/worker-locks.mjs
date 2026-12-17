import fs from 'node:fs';
import path from 'node:path';

// 进程被强杀/旧环境残留时，worker 锁里的 PID 可能仍然存在（甚至跨命名空间呈 EPERM），
// 但心跳早已停止。只按“心跳超过阈值未更新”判定陈旧，避免把真正在跑的 worker 当成死的。
export function cleanupStaleWorkerLocks(stateDir, { maxAgeMs = 60_000, now = Date.now(), files = ['watch-loop.lock', 'chat-loop.lock'] } = {}) {
  const removed = [];
  for (const name of files) {
    const file = path.join(stateDir, name);
    let raw, lock;
    try { raw = fs.readFileSync(file, 'utf8'); lock = JSON.parse(raw); } catch { continue; }
    const at = typeof lock?.heartbeatAt === 'number' ? lock.heartbeatAt : Date.parse(lock?.heartbeatAt);
    if (!Number.isFinite(at) || now - at <= maxAgeMs) continue;
    try {
      if (fs.readFileSync(file, 'utf8') !== raw) continue; // 期间被新 worker 改写，不碰
      fs.unlinkSync(file);
      removed.push(name);
    } catch {}
  }
  return removed;
}
