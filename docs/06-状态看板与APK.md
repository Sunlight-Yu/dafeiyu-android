# 06 · 状态看板与原生 App

本仓库有两套“看状态”的客户端：**Web 看板**（`/status`，可当 PWA）和**原生 Android App**（`apk/`，当前 4.12）。
它们都读同一个本机服务 `http://127.0.0.1:3218`。

---

## 1. Web 看板（`/status`）

地址：`http://127.0.0.1:3218/status`

页面内容（自上而下）：

1. 顶部：头像 + 「大肥鱼」+「主人的小女仆」+ 状态牌（`在线 · 空闲`、`在线 · 我看到了` 等）；
2. 现在在干嘛（+ 最近一次决定的动作/理由/反思）；
3. 今日请求 / 今日观看（进度条、剩余、允许/原因）；
4. 最近对话（真实会话最近 8 条，含分享卡片，如 `🎬 转发了视频（@作者）`）；
5. 余额（DeepSeek）+ 今日估算消耗 + 余额更新时间；
6. 每条视频消耗（当天，按视频聚合 token/估算费用；并显示观看时间段、看了几秒、正在看/未看完/已看完）；
7. 最近一次观看决定（含三态徽标）；
8. 底部「更新于 HH:mm:ss」。

交互：
- **一键启动/关闭**：只显示一个按钮（开着→关闭；关着→启动；启动中→“正在启动…”）。
- 状态实时刷新：`/api/live` 长轮询（服务器大约每 0.35 秒算一次 digest，变了立刻返回；连接最长 20 秒），页面拿到变化就刷新；
- 兜底：全量刷新每 5 秒；「最近对话」独立每 5 秒（读取 DOM 会话较慢，不阻塞状态刷新）；
- 自动更新：页面构建号（服务端注入 `<meta name="page-build">`）与 `/api/page-build` 比对，每 15 秒/回前台 → 有更新自动 `location.reload()`；
- PWA：`manifest.webmanifest` + `sw.js`，浏览器「添加到主屏幕」。

### 状态文案（来自 interaction-status.mjs）

| 状态 | 文案 |
|---|---|
| 在线空闲 | `在线 · 空闲` |
| 看到消息 / 正在想 | `在线 · 我看到了`（看视频时延后显示 `正在刷视频，等会儿回`） |
| 延迟回复 | `在线 · 等会儿再回` / `在线 · 正在刷视频`（含她的想法） |
| 发送回复 | `在线 · 正在回复` |
| 看视频 | `在线 · 看视频中` / `在线 · 挑选视频` / `在线 · 听音乐` / `在线 · 分享中` |
| 启动准备 | `正在启动`（App/Web 本地启动态）/ `准备中` / `正在准备回复通道` / `等待准备回复通道` |
| 异常 | `回复暂缓` / `需要完成登录或验证` / `回复未就绪` |
| 关闭 | `已关闭` / `离线 · 回复已关闭` |

> 页面逻辑：只有 `chat.starting`、presence=`preparing` 或本地 `wakeStarting` 才显示“正在启动…”；`attention`（例如“等待准备回复通道”）不会误报启动中。4.8 起，App/Web 清除 `wakeStarting` 只看聊天、观看是否 running 以及 presence 是否 online，不再依赖启动请求回执。

---

## 2. 原生 App（`apk/`，4.12）

包名：`com.dafeiyu.status`　应用名：`小鱼状态`　版本：4.12（versionCode 35）

### 2.1 特性

- 二级菜单：底部四页「状态 / 对话 / 视频 / 余额」；顶部栏与“更新于”固定；切页淡入上浮、标签页按压回弹
  - 状态：现在在干嘛+一键开关、今日额度、关键词
  - 对话：最近对话
  - 视频：最近一次观看决定（在上，含状态徽标）、每条视频消耗（作者/标题/次数·消耗·价格/观看时间段/看了几秒/正在看·未看完·已看完/标签）
  - 余额：余额与明细

- 没有 WebView：直接用 `HttpURLConnection` 请求本机 3218，**不受页面/JS 缓存影响**；
- 首屏：头像 + 名字 + 状态牌；
- 「现在在干嘛」卡：一句话状态 + 副文案 + **一键启动/一键关闭**；
- 「今日」卡：**请求/观看两栏**（进度条、剩余、原因）；
- 「最近对话」卡：最近 8 条（主人粉/小鱼蓝；分享卡片显示作者）；
- 「余额」卡：余额、今日估算消耗、余额实际变化（自 HH:MM 起）、更新时间；
- 「今日」额度下方「关键词」卡：用芯片列出今日最爱看的标签（`#标签 次数`），无今日数据时回退历史最爱；
- 「每条视频消耗（今天）」卡：每条 5 行（`@作者` / 标题最多两行 / `次数 · 消耗 tokens · 价格` / 观看时间段+看了几秒+三态 / `#标签`），用对话同款字体；分隔线；
- 「最近一次观看决定」卡：动作标签（停留/换片/搜索…）+ 理由 + 浅色「想法」块（反思）+ 上次错误；旁边有三态徽标（正在看/未看完/已看完）；
- 「现在在干嘛」在观看时附「正在看：作品标题」；听音乐时显示当前配乐（`currentMusic`）；
- 视频列表的缓存 key 包含观看秒数/时间段/`finished` 和当前观看状态，避免时长与状态变化时列表不刷新；
- 底部「更新于 HH:mm:ss」；
- 数据流：
  1. `GET /api/bootstrap` 取 token（每次启动/403 时重取）；
  2. `GET /api/interactions/state`、`/api/chat/state`、`/api/watch/state`、`/api/video/status`（快状态，先渲染）；
  3. 再取 `/api/billing`、`/api/chat/recent`（慢数据，后渲染）；
  4. 后台 `/api/live?since=<digest>` 长轮询，变化即触发一次快刷新；
  5. 每 2 秒兜底刷新；
- 状态判断与 Web 一致（`starting`/`chatReplying`/`chatSeeing`/`closedBySwitch` 等）；
- 动画（Q 弹）：卡片依次滑入淡入；`pill/doing/数字` 变化时弹一下（Overshoot）；按钮按压回弹；聊天新行动入；进度条 420ms 平滑滑动；
- 配色：浅灰紫底 + 白卡片 + 玫瑰粉点缀（`#E86A9A`），柔和、不花哨。

### 2.2 编译前提

- JDK ≥ 17（`javac` / `java` / `keytool`）
- Android platform 34（`android.jar`）
- build-tools 34：`aapt2`、`d8.jar`、`apksigner.jar`、`zipalign`
- 在 arm64 手机上：`aapt2`/`zipalign` 是 x86 文件 → 用 `qemu-user-static` 包装（见 docs/01）。

### 2.3 构建命令（可在手机上跑）

在 `apk/` 目录里执行（`ANDROID_JAR` 按你的路径改）：

```bash
export ANDROID_JAR=/path/to/android-34/android.jar

# 1) 编译资源（res → .flat）
rm -rf build/compiled build/dex gen out
mkdir -p build/compiled
./aapt2 compile --dir res -o build/compiled/

# 2) 链接资源与清单，并生成 R.java（!! 一定要 --java，否则引用 R.drawable 会编译不过）
./aapt2 link -o build/base.apk -I "$ANDROID_JAR" --manifest AndroidManifest.xml \
  --java gen --min-sdk-version 24 --target-sdk-version 34 -A assets build/compiled/*.flat

# 3) 编译 Java（R.java + MainActivity.java）
mkdir -p out
javac -source 8 -target 8 -Xlint:-options -bootclasspath "$ANDROID_JAR" \
  -d out gen/com/dafeiyu/status/R.java src/com/dafeiyu/status/MainActivity.java

# 4) dex
mkdir -p build/dex
java -cp /path/to/build-tools/lib/d8.jar com.android.tools.r8.D8 --release \
  --lib "$ANDROID_JAR" --output build/dex $(find out -name '*.class')

# 5) 打进 APK 根目录
python3 - <<'PY'
import zipfile, shutil
shutil.copy('build/base.apk', 'build/unsigned.apk')
with zipfile.ZipFile('build/unsigned.apk', 'a', zipfile.ZIP_DEFLATED) as z:
    z.write('build/dex/classes.dex', 'classes.dex')
PY

# 6) 对齐 + 签名（同一个 keystore 才能覆盖安装）
./zipalign -f 4 build/unsigned.apk build/aligned.apk
java -jar /path/to/build-tools/lib/apksigner.jar sign \
  --ks fish.jks --ks-pass pass:你的口令 --key-pass pass:你的口令 \
  --out out/小鱼状态.apk build/aligned.apk
java -jar /path/to/build-tools/lib/apksigner.jar verify --print-certs out/小鱼状态.apk
```

> 注意：`aapt2 link` 的参数是 `--min-sdk-version`，**不是** `--min-sdk-24`（写错会打印帮助并失败）。

### 2.4 签名与升级

- 本工程用同一个 keystore（**`fish.jks`，不要提交到仓库**）签名；
- 版本升级：改 `AndroidManifest.xml` 的 `versionCode`（+1）与 `versionName`，重新编译即可覆盖安装；
- 如果换了签名：必须先卸载旧 App 再装（否则安装失败）；
- 编译产物放 `/sdcard/Download/DSH-Go/`，用文件管理点开安装（允许未知来源）。

### 2.5 图标 / 头像 / 字体

- `res/drawable/avatar.png`：顶部圆形头像（白边 + 粉环）；来源是抖音账号头像（圆裁）；
- `res/mipmap-*/ic_launcher.png`：图标（浅粉白底 + 头像 + 玫瑰环）；
- 想换头像：替换 `avatar-big.jpg` 后按相同方式裁圆；或者直接改 `avatar.png`；
- 构建工具：`PIL`（Python）；
- 字体：`assets/fonts/cute.ttf` 是资源圆体 Regular（标题），`assets/fonts/body.ttf` 是 Light（正文），均为 OFL；许可文件 `assets/fonts/OFL-ResourceHanRounded.txt`；为控制体积已裁到 GB2312 常用字（7553 字形，缺字由系统回退）；`aapt2 link` 要加 `-A assets` 才会打进包；
- 标题/数值/标签用 Regular，正文用 Light；字号整体比 2.8 小一档。

### 2.6 版本历史

| 版本 | 要点 |
|---|---|
| 1.0/1.1 | WebView 套壳（旧方案，已弃用） |
| 2.0 | 原生实现（直连接口 + 长轮询） |
| 2.1 | 两段式刷新（状态先行） |
| 2.2 | 女仆风美术（后来降调） |
| 2.3 | 修“等待准备回复通道”误显示“正在启动”；余额时间/空对话 |
| 2.4 | 美术降调（浅灰白+玫瑰粉，不花哨） |
| 2.5 | Q 弹动画与点缀恢复 |
| 2.6 | 分组式简洁看板（节标题在卡外、额度合并双栏） |
| 2.7 | 补齐看板功能：余额明细/每条视频消耗/最近一次观看决定+反思/最近动态/正在看的作品 |
| 2.8 | 去掉最近动态；视频消耗与观看决定重新排版（标签/分行/分隔线/想法块）并配动画 |
| 2.9 | 字体美化：内置站酷快乐体（Q 版不粗）；小标题与正文分层；字号整体调小 |
| 3.0 | 字体换资源圆体（Regular/Light，OFL）；视频消耗重排（标题+元信息一行、右侧金额）；全部页面细节统一 |
| 3.1 | 视频消耗按「作者/标题/次数·消耗·价格/标签」四行重排；今日下方新增关键词（最爱看的标签统计）；服务端新增标签统计与 /api/watch/topics |
| 3.2 | 二级菜单：底部「状态/视频/余额」分页，顶部栏固定，切页动画 |
| 3.3 | 视频页顺序调为“最近一次观看决定 → 每条视频消耗”；新增「对话」分页 |
| 3.4 | 标签顺序调整为 状态 / 对话 / 视频 / 余额 |
| 3.5 | 空闲显示：未在刷视频（等待/空闲）时状态牌「在线 · 空闲」，现在在干嘛「等主人发消息 / 等会儿再刷视频」 |
| 3.6 | 支持「等会儿再回」：收到消息但小鱼不想马上回时，按她的真实想法显示「在线 · 等会儿再回 / 等会儿再回 · 想法」；由她决定等 1–15 分钟后再问，新消息会提前叫她 |
| 3.7 | 一键启动后的启动中状态：点击瞬间进入，私信、观看、在线全部就绪前，状态牌/现在在干嘛一律「正在启动」，按钮禁用；失败才退出；不再先闪「等待准备回复通道」「私信服务未运行」 |
| 3.8 | 观看状态修复：停留看视频阶段单独标 watching（不再当等待/空闲）；App/Web 用中文显示正在刷视频/挑选下一条/分享中并显示当前视频；App 兜底刷新 4s→2s；正在回复/看到消息优先于正在刷视频 |
| 3.9 | “休息时回消息”根因修复：把小鱼真实活动状态传给回复模型（随机休息/看视频 + 剩余秒数）；休息/看视频时非急事必须等会儿再回；状态改为「看到了，但现在还不想回，等会儿回」+她的想法小字 |
| 4.0 | 看到阶段不再误显示“正在回复”：model/读取阶段单独显示「主人给我发消息，我看到了」+「我在想什么时候回」；只有真正发送才显示「正在回复」。等会儿回的小字改为实时活动：休息/发呆/先看会儿视频（随机计时结束开始刷视频时切换）；不再显示尚未发生的「我先刷会儿视频」。修复 deferred 被页面关闭归档进自动补答的问题：跨重启保留、迁回 pending、自动补答排除 deferred、临时看不到消息时先重试不归档 |
| 4.1 | 状态只信服务端：服务没跑时不再拿缓存 pending 显示“正在回复”；修复一键启动/回复未就绪+正在回复同屏。FISH_AUTOSTART 真正恢复看视频/回私信（没有 fish-sleep 时自动 wake；一键关闭后保持关闭），不再只打日志 |
| 4.2 | 听音乐插件：刷视频时自动录当前视频 8 秒音轨，读抖音音乐标签，Shazam 认歌名/歌手/曲风，LRCLIB 查歌词片段，算粗略节奏/音量/明暗；状态显示“正在听音乐”和当前配乐，模型被要求按实际识别谈音乐。默认开启，可在 /api/music/configure 关闭。 |
| 4.3 | 看视频时延迟状态改为“正在刷视频，等会儿回”；随机等待改为 120–600 秒；修复死进程遗留“共同发送锁”导致全部回复被挡（60 秒后自动清死锁） |
| 4.4 | 视频栏新增「观看历史（今天）」：每条作品的观看时间段、累计看了几秒、已看完/正在看；「最近一次观看决定」旁加状态徽标。数据由 `/api/watch/history` 从本机真实观看片段聚合，Web 同步。随后每条视频消耗行也并行展示观看时间段/秒数/状态（服务端 `/api/billing` 的 `videos[]` 新增 `watchSpans`、`viewedSeconds`、`finished`） |
| 4.5 | 纠正到“每条视频消耗”里：每条视频下显示观看时间段、累计观看秒数、已看完/正在看；移除单独“观看历史”卡片；最近观看决定徽标也改用同一份视频消耗数据，避免时有时无 |
| 4.6 | 状态判断纠正：只有当前实际正在播放的那条视频标“正在看”，其他视频消耗记录一律“已看完”；不再把几小时前/已切走的视频标正在看。App/Web 同逻辑 |
| 4.7 | App 视频消耗列表缓存 key 加入观看时间段/秒数/当前观看状态，修掉状态和时长“一会儿有一会儿没有”/不刷新的问题 |
| 4.8 | 修“卡在正在启动”：视频页输入失效自愈后观看失败重试从 2 分钟缩到 30 秒；App/Web 只要聊天+观看+presence 真的都就绪就清除启动态，不再依赖启动 POST 回执 |
| 4.9 | 最近决定/视频消耗状态改成三态：当前实际播放=正在看，播完=已看完，其余（含停留后随机等待/切走）=未看完；修掉“停留、再看三秒”却显示“已看完”的矛盾。顶部“在线·空闲”在观看随机等待时保持正确 |
| 4.10 | 随机等待（watch running + phase=waiting）时，最近决定的动作标签加后缀：停留/换片/搜索/分享/评论→“•休息一会儿再继续刷下一条”，结束→“•休息一会儿”；非等待保持原动作。App/Web 同步 |
| 4.11 | 最近决定动作按最终映射显示：随机等待的停留→“停留•等会儿再刷下一条”；分享→“停留•正在回复”；搜索/换片/评论→“在线•正在忙自己的事”；其余动作保留。替换 4.10 的长后缀 |
| 4.12 | 最终标签：随机等待停留→“停留•等会儿再刷下一条”；分享→“在线•正在分享”；搜索/换片/评论→“在线•找想看的” |

> 2026-12-18 服务端节奏更新（不改变 App 版本号）：`WATCH_PACING` 改为 60–120 秒；同一视频停留/分享/评论后继续看，**只有换到另一条视频才随机等待**。App 4.12 无需重装。详见 [09 · 原理教程与排障全解](09-原理教程与排障全解.md)。

---

## 3. Web 看板用到的接口

| 接口 | 作用 |
|---|---|
| `GET /api/bootstrap` | 取 token（无需鉴权） |
| `GET /api/interactions/state` | presence（状态）+ policy + rows（在线核心） |
| `GET /api/chat/state` | 私信运行状态、联系人 pending、事件 |
| `GET /api/chat/recent` | 真实会话最近消息（8 秒→4 秒缓存） |
| `GET /api/watch/state` | 观看状态、当前作品、lastDecision |
| `GET /api/watch/schedule` | 调度状态 |
| `GET /api/video/status` | 今日请求/分钟额度、是否允许 |
| `GET /api/usage` | 用量快照 |
| `GET /api/state?since=0` | 主服务事件 |
| `GET /api/billing` | 余额/今日消耗/每视频消耗 |
| `GET /api/live?since=<digest>` | 长轮询：状态变化（返回 `{digest, changed}`） |
| `GET /api/page-build` | 页面构建号（自动更新判断） |
| `POST /api/wake` / `POST /api/sleep` | 一键开 / 一键关 |
| `GET /status` | 看板页面本身 |

完整 API 见 [docs/08-接口与自检.md](08-接口与自检.md)。

---

## 4. 旧方案（WebView 套壳）为什么弃用

- WebView 会缓存旧 HTML/JS；服务端改了页面但已打开的 WebView 还是旧代码（“必须关一次 App 才生效”）；
- 旧方案只有一个 WebView + URL，没有实时刷新与状态判断；
- 现改为原生 App：直连接口、长轮询实时刷新、状态机完整、有本地动画。

> 若要继续用 Web 看板：可直接用浏览器打开 `http://127.0.0.1:3218/status`，或添加到主屏幕（PWA）。
