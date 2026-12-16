# 大肥鱼抖音助手 · Android 手机原生部署方案

> **仓库：** <https://github.com/Sunlight-Yu/dafeiyu-android>　｜　**作者：** Sunlight（@Sunlight-Yu）

> 在 **Android 手机** 上（proot Ubuntu）原生运行「大肥鱼」抖音助手 `dsh-douyin-agent`：
> 无头 Chrome 扫码登录 → 自主刷视频 → 观看日报 → 私信自动回复 → 自主分享视频 + 一句感想 → 主动私信感想。
> 不需要电脑、不需要 Windows、不需要 Edge。

据作者 2026-12 检索，**没有找到公开的 Android 手机端运行该插件的先例**；上游文档（`LockyBee/dsh-douyin-agent`）只支持 Windows + Edge。
如果你发现了更早的手机方案，欢迎 Issue 指正（「检索范围内未见公开先例」不等于绝对第一）。

---

## 📦 仓库里有什么

| 目录 | 内容 |
|---|---|
| `app/` | 已适配无头环境的 `dsh-douyin-agent`（MIT，基于上游修改；**不含** API Key / 登录态 / 日志） |
| `app/public/status.html` 等 | 自制的小鱼状态看板（PWA，可「添加到桌面」） |
| `apk/` | 自制 Android WebView 套壳工程（一个 45KB 的纯 WebView Activity，可自行编译安装） |
| `docs/` | 部署步骤、权限清单、文件清单、稳定性机制、踩坑记录 |
| `scripts/run-server.sh.example` | 启动脚本模板（需要自己填 DeepSeek API Key） |

---

## 🚀 快速开始（6 步）

1. **环境**：Android 手机（arm64）+ proot Ubuntu 24.04，Node ≥ 22.13（见 [docs/01-环境与准备.md](docs/01-环境与准备.md)）
2. **准备代码**：用本仓库的 `app/`；`npm install`（国内用 npmmirror）
3. **浏览器**：下载 **Chrome for Testing**（linux-arm64）放到 `chrome-linux-arm64/chrome`，或设置 `CHROMIUM_PATH`
   - Playwright 自带 Chromium 缺 H.264/HEVC，抖音推荐流读不到就绪视频
4. **启动**：复制 `scripts/run-server.sh.example` → `run-server.sh`，填 `DEEPSEEK_API_KEY`、`chmod 600`，`nohup ./run-server.sh > server.log 2>&1 &`
5. **扫码登录**：无头 Chrome 打开抖音登录框，导出二维码（`/sdcard/Download/DSH-Go/qr.png`）→ 手机抖音扫码
6. **配置**：`/api/bootstrap` 拿 token → 配置私信许可名单、自动回复、自主观看、自主分享、额度
   - 详细接口见 [docs/02-部署步骤.md](docs/02-部署步骤.md)
   - 可选：打开 `http://127.0.0.1:3218/status` 看实时状态；装 `apk/` 里的套壳 App

---

## ✅ 能力清单（已完成验证）

| 能力 | 状态 |
|---|---|
| 无头 Chrome 打开抖音 + 扫码登录 + 登录态持久化 | ✅ |
| 自主刷视频（stay / skip / stop），每轮有限额度 | ✅ |
| 每日观看日报（Markdown，写入 memory/reports） | ✅ |
| 私信自动回复（仅白名单联系人，身份绑定校验） | ✅ |
| 自主分享视频卡片 + 附一句反思 | ✅ |
| 看完视频**主动**给主人发感想（可调频率与条数） | ✅ |
| 观看额度 / 请求额度可调 | ✅ |
| 状态看板（网页 + PWA）+ WebView 套壳 APK | ✅ |
| 余额 / 今日消耗 / 每条视频消耗（看板，余额 15 分钟刷新一次） | ✅（2026-12 新增） |
| 自愈：聊天/视频标签页输入失活 → 自动重建；失败自动重试 | ✅（2026-12 新增） |
| 自动评论（默认关闭，公开留言，需手动开启） | ⚠️ 可选 |

---

## 🔐 权限 / 账号 / 费用 一览

| 需要的 | 说明 |
|---|---|
| Android 应用安装权限 | 装 APK 时要允许「未知来源」 |
| 后台保活 | 建议给承载 Ubuntu 的 App 关闭电池优化；否则被系统杀进程后服务会停 |
| 存储权限 | 二维码/APK/导出文件写到 `/sdcard/Download/` |
| 网络 | 抖音网页版 + DeepSeek API + npm/jsDelivr/Google 下载 |
| 抖音账号 | 能扫码登录；**强烈建议用小号**，自行评估自动化操作风险 |
| DeepSeek API Key | 计费；观看/聊天/任务都消耗 token（作者实测约 100~120 次请求 ≈ ¥1） |
| 可选：Shizuku / ADB | 只有用手机操控工具时才需要 |

详见 [docs/03-权限清单.md](docs/03-权限清单.md)。

---

## 📁 文件清单

- **运行时必需**：`app/`（Node 服务）、Chrome for Testing、浏览器 profile（`~/.dsh/douyin-browser/`，登录态）
- **不能上传/分享**：`run-server.sh`（含 API Key）、`state/`、`~/.dsh/douyin-browser/`（cookies/登录态）、`*.log`、`*.jks`（签名密钥）、二维码截图
- 详见 [docs/04-文件清单.md](docs/04-文件清单.md)

---

## 📚 文档

| 文档 | 内容 |
|---|---|
| [docs/01-环境与准备.md](docs/01-环境与准备.md) | 手机、Ubuntu、Node、Chrome for Testing 准备 |
| [docs/02-部署步骤.md](docs/02-部署步骤.md) | 从拉代码到能自动刷视频的完整步骤 |
| [docs/03-权限清单.md](docs/03-权限清单.md) | Android 权限、账号、费用、合规 |
| [docs/04-文件清单.md](docs/04-文件清单.md) | 目录结构、敏感文件、备份 |
| [docs/05-稳定性与自愈.md](docs/05-稳定性与自愈.md) | 标签页失活、失败重试、分享悬挂、token 刷新 |
| [docs/06-状态看板与APK.md](docs/06-状态看板与APK.md) | PWA 看板 + WebView 套壳编译 |
| [docs/07-踩坑记录.md](docs/07-踩坑记录.md) | 这一路上遇到的全部坑与解法 |

---

## ⚠️ 免责声明

- 本项目是个人学习/研究用的**非官方**部署方案，与抖音、DeepSeek 官方无关。
- 自动化操作抖音可能违反其服务条款，存在**限流、封号**风险；请使用小号并自行评估。
- 私信/分享/评论务必只对可信对象开启；本仓库代码默认只监听 `127.0.0.1`。
- 请妥善保管 API Key、cookies、登录二维码与 `state/` 目录；仓库中已脱敏。

## 🙏 致谢

- 上游插件：[`LockyBee/dsh-douyin-agent`](https://github.com/LockyBee/dsh-douyin-agent)（MIT）
- 浏览器内核：Chrome for Testing（linux-arm64）
- 状态看板 / APK 套壳 / 手机端适配：本仓库

## 📄 License

本仓库文档与自研文件采用 MIT；`app/` 目录保留了上游 MIT LICENSE 与 THIRD_PARTY_NOTICES，请一并遵守。
