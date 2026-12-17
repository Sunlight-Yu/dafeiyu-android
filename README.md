# 大肥鱼抖音助手 · Android 手机原生部署方案

> **仓库：** <https://github.com/Sunlight-Yu/dafeiyu-android>　｜　**作者：** Sunlight（@Sunlight-Yu）
> 在 **Android 手机** 上（proot Ubuntu）原生运行「大肥鱼」抖音助手 `dsh-douyin-agent`：
> 无头 Chrome 扫码登录 → 自主刷视频 → 观看日报 → 私信自动回复 → 自主分享视频 + 一句感想 → 主动私信感想。
> 不需要电脑、不需要 Windows、不需要 Edge。

据作者 2026-12 检索，**没有找到公开的 Android 手机端运行该插件的先例**；上游文档（`LockyBee/dsh-douyin-agent`）只支持 Windows + Edge。
如果你发现了更早的手机方案，欢迎 Issue 指正（「检索范围内未见公开先例」不等于绝对第一）。

---

## ✨ 功能一览

| 功能 | 说明 |
|---|---|
| 自主刷视频 | 无头 Chrome 里打开抖音推荐流；每次观察 5 帧（3 秒窗口，0.75 秒间隔）；模型决定 停留 / 换片 / 搜索 / 分享 / 评论；**两条之间随机休息 1–1000 秒、每轮最多 64 条（按额度请求计）** |
| 私信自动回复 | 只回复「许可名单」里的会话；人格卡 + 记忆；支持文字/图片/表情/分享卡片理解；防止误回复旧历史 |
| 自主分享视频 | 看完觉得好 → 转发卡片给主人 + 一句附言；带发送回执核对（不确定时暂停，避免重复发） |
| 自主评论（可选） | 默认关闭；开启后按策略在作品下留公开评论 |
| 主动感想 | 隔一段时间用自然口语给主人发一条「看到视频后的想法」（不再用「刚看到一个…」模板） |
| 主动聊天 | 白天偶尔主动找主人说话（9–22 点、每天最多 6 次、间隔 0~40 分钟随机；避开刚聊过/正在回复；模型写自然口语） |
| 状态看板（Web/PWA） | `http://127.0.0.1:3218/status`：实时状态、今日额度、最近对话、余额；支持添加到桌面 |
| 原生状态 App（4.10） | `apk/` 可自编译；无需 WebView；直连接口 + 长轮询实时刷新；有 Q 弹动画 |
| 一键启动 / 一键关闭 | 看板/App 里的总开关：关 = 观看 + 私信 + 分享 + 评论 + 感想全部停；开 = 全部恢复；关了以后重启也保持关闭 |
| 自动自愈 | 标签页收不到输入 → 重建；浏览器连接失联 → 重启浏览器；观看失败 → 自动重试（50 次/天，2 分钟冷却）；失败超过 2 分钟 → 自动重置计数催调度 |
| 开机自启 | 引擎启动时自动拉起鱼服务；配合系统「自启动」后，手机重启也能自动上线（见 `scripts/enable-autostart.sh`） |
| 费用统计 | 读取 DeepSeek 余额、按 token 估算当日消耗；看板展示「余额 / 今日估算消耗」；每条视频附带当天观看时间段、累计看了几秒、正在看/已看完 |
| 定时同步 | 可选：每天 23:30 自动把本机差异同步、脱敏后推到本仓库 |

---

## 📦 仓库里有什么

| 目录/文件 | 内容 |
|---|---|
| `app/` | 已适配无头环境的 `dsh-douyin-agent`（MIT，基于上游修改；**不含** API Key / 登录态 / 日志 / 状态） |
| `app/public/status.html` 等 | 自制状态看板（PWA，可「添加到桌面」） |
| `apk/` | 自制**原生** Android 状态 App 3.4（`小鱼状态`，直连接口、实时刷新） |
| `docs/` | 环境、部署步骤、权限、逐文件清单、稳定性与自愈、看板与 APK、踩坑、接口与自检 |
| `scripts/run-server.sh.example` | 启动脚本模板（需要自己填 DeepSeek API Key） |
| `scripts/enable-autostart.sh` | 给 DSH 引擎加「开机自动拉起鱼服务」的钩子（可重复执行） |
| `docs/08-接口与自检.md` | 所有主要 API 一览 + 验收命令 |

详细文件用途见 [docs/04-文件清单.md](docs/04-文件清单.md)。

---

## 🚀 快速开始（6 步）

1. **环境**：Android 手机（arm64）+ proot Ubuntu 24.04，Node ≥ 22.13（见 [docs/01-环境与准备.md](docs/01-环境与准备.md)）
2. **准备代码**：把本仓库 `app/` 放到 `~/dafeiyu-deploy/app`（见 [docs/02-部署步骤.md](docs/02-部署步骤.md)）
3. **装依赖**：`cd ~/dafeiyu-deploy/app && npm install`（国内用 `npmmirror`）
4. **浏览器**：下载 **Chrome for Testing**（linux-arm64）放到 `~/dafeiyu-deploy/chrome-linux-arm64/chrome`，或设置 `CHROMIUM_PATH`
5. **启动**：`cp run-server.sh.example run-server.sh` → 填 `DEEPSEEK_API_KEY` → `chmod 600` → `nohup ./run-server.sh > server.log 2>&1 &`
6. **配置**：打开 `http://127.0.0.1:3218/` 控制台 → 登录抖音（扫码）→ 选许可好友 → 设置观看额度/调度 → 一键启动

> 只想看状态：`http://127.0.0.1:3218/status`（Web），或安装 `apk/` 编译出来的原生 App。

---

## 🖥️ 状态看板 & 原生 App

**Web 看板（`/status`）**
- 实时状态（长轮询 `/api/live`）：`在线 · 等待消息` / `在线 · 看到主人消息了` / `在线 · 正在回复` / 在线 · 看视频中 / 准备中 / 已关闭
- 「现在在干嘛」+ 最近决定/反思
- 今日请求 / 今日观看额度（进度条、剩余）
- 最近对话（真实会话，含分享卡片）
- 余额 + 今日估算消耗 + 每条视频消耗
- 一键启动 / 一键关闭（只有一个按钮：开着→关闭，关着→启动，启动中→「正在启动…」）
- 页面自动更新（构建号比对，15 秒/回前台）

**原生 App（`apk/`，版本 4.10）**
- 同样的信息用原生控件呈现，直连 `127.0.0.1:3218`，不缓存旧页面
- 实时：`/api/live` 长轮询；状态牌 / 数值变化会 Q 弹一下；卡片入场、按钮回弹、进度条动画
- 内容：状态、额度（今日关键词/最爱看的标签）、最近对话、余额、每条视频消耗（作者/标题/消耗/标签）、最近一次观看决定（含反思）
- 二级菜单：底部「状态 / 对话 / 视频 / 余额」四个分页（顶部栏与“更新于”固定，切页淡入上浮）
- 字体：开源圆体（资源圆体 Light/Regular，OFL；标题 Regular、正文 Light）；字号调小一档
- 界面：浅灰紫底 + 白卡片 + 玫瑰粉点缀；头像 + 「主人的小女仆」
- 一键启动 / 一键关闭

编译、签名、安装步骤见 [docs/06-状态看板与APK.md](docs/06-状态看板与APK.md)。

---

## 🧰 常用操作

```bash
# 启动
cd ~/dafeiyu-deploy/app && nohup ./run-server.sh > server.log 2>&1 &
# 看日志
tail -f server.log
# 取当前 token（每次重启会变）
node -e "fetch('http://127.0.0.1:3218/api/bootstrap').then(r=>r.json()).then(j=>console.log(j.token))"
```

- 所有 `/api/*` 请求需要请求头 `x-session-token: <token>`（除了 `/api/bootstrap`）。
- 一键关/开：`POST /api/sleep` / `POST /api/wake`（body `{}`）
- 停止服务：`pkill -f "node app.mjs"`（或控制台里停）
- 查看状态：`/status` 页面，或 `/api/interactions/state`、`/api/watch/state`、`/api/video/status`

---

## 🔐 安全与隐私提示

- **不要提交**：`run-server.sh`（含 API Key）、`state/`（聊天/登录痕迹）、`*.log`、`*.jks`、登录二维码截图、个人头像原图到本仓库。
- 登录态保存在 Chrome 专用 profile（默认 `~/.dsh/douyin-browser/cli-profile`）；丢了需要重新扫码。
- 服务默认只监听 `127.0.0.1`；不要直接暴露到公网。
- 本仓库同步时会把称呼脱敏（如把带个人信息的昵称改成通用称呼）。

---

## ⚠️ 已知限制

- 仅支持 **Android（arm64）+ proot**；没有电脑端/Windows 适配。
- 需要 DeepSeek API Key（模型默认 `deepseek-flash`）；费用自理。
- 抖音网页版私信**没有语音发送入口**，目前只能发文字/图片/分享卡片；「让小鱼在私信里唱歌」无法直接实现。
- 手机重启后，只有开启了系统「自启动」+ 安装过自启钩子才会自动上线。
- 抖音页面的 UI/反爬随时可能变化；失效时需要更新选择器/逻辑。

---

## 📄 License

- 本仓库的脚本、文档、APK 工程：MIT（见 [LICENSE](LICENSE)）。
- `app/` 基于上游 [`LockyBee/dsh-douyin-agent`](https://github.com/LockyBee/dsh-douyin-agent)（MIT），原 LICENSE 与 THIRD_PARTY_NOTICES 一并保留（`app/LICENSE`、`app/THIRD_PARTY_NOTICES.md`）。

---

## 📚 文档导航

1. [01 · 环境与准备](docs/01-环境与准备.md)
2. [02 · 部署步骤](docs/02-部署步骤.md)
3. [03 · 权限清单](docs/03-权限清单.md)
4. [04 · 文件清单（逐文件作用）](docs/04-文件清单.md)
5. [05 · 稳定性与自愈](docs/05-稳定性与自愈.md)
6. [06 · 状态看板与 APK](docs/06-状态看板与APK.md)
7. [07 · 踩坑记录](docs/07-踩坑记录.md)
8. [08 · 接口与自检](docs/08-接口与自检.md)
