# 06 · 状态看板（PWA）与 WebView 套壳 APK

## 1. 状态看板

地址：`http://127.0.0.1:3218/status`（服务运行中即可访问）

- 每 5 秒轮询：`/api/watch/state`、`/api/chat/state`、`/api/interactions/state`、`/api/video/status`、`/api/usage`、`/api/state`
- 卡片：现在在干嘛 / 今日请求 / 今日观看 / 最近一次观看决定 / 最近对话 / 最近动态
- `x-session-token` 由 `/api/bootstrap` 自动获取；**服务重启后遇到 403 会自动重新取 token**
- PWA：`manifest.webmanifest` + `sw.js` + `icon-192/512.png`
  - 浏览器里点「＋ 添加到桌面」（`beforeinstallprompt`）或浏览器菜单「添加到主屏幕」
  - Service Worker：`/status` 网络优先；图标/清单走缓存
- 页面样式与脚本都在 `app/public/status.html`，可自行改

## 2. WebView 套壳 APK

```
com.dafeiyu.status / 小鱼状态
├── 一个 Activity + WebView，直接加载 http://127.0.0.1:3218/status
├── 返回键 = WebView 后退
├── deep blue 背景 #0b1020
├── minSdk 24 / targetSdk 34
└── 权限：仅 INTERNET（+ usesCleartextTraffic 以允许 http://127.0.0.1）
```

- 工程文件在 `apk/`：
  - `AndroidManifest.xml`：`INTERNET`、`android:usesCleartextTraffic="true"`、`Theme.DeviceDefault.NoActionBar`、label/icon
  - `src/com/dafeiyu/status/MainActivity.java`：WebView 设置 JS、DomStorage、自动播放，`setWebViewClient`，`onBackPressed` 后退
  - `res/`：**应用图标**（`ic_launcher.png`，各密度 mipmap）
- 源码里没有硬编码敏感内容；应用名、URL 都可以改

### 编译步骤（在手机上也能做）

> 作者在 arm64 的 Ubuntu 上编译过；`aapt2` / `zipalign` 是 x86 可执行文件，用 `qemu-user-static` 跑。

所需：
- JDK（≥17，`javac` / `java` / `keytool`）
- Android **build-tools 34.0.0**（含 `aapt2`、`d8.jar`、`apksigner.jar`、`zipalign`）
- Android **platform 34**（`android.jar`）
- 若用 arm64 主机：`qemu-user-static` + x86_64 的 glibc/libstdc++（可以从 Ubuntu 官方 pool 取 amd64 deb 解包，配 `-L` 给 qemu）

流程：

```bash
# 1. 编资源与清单
aapt2 compile --dir res -o build/compiled/
aapt2 link -o build/base.apk -I $ANDROID_JAR --manifest AndroidManifest.xml \
  build/compiled/*.flat --min-sdk-version 24 --target-sdk-version 34

# 2. 编译 Java → dex
javac -source 8 -target 8 -Xlint:-options -bootclasspath $ANDROID_JAR \
  -d out src/com/dafeiyu/status/MainActivity.java
mkdir -p build/dex
java -cp build-tools/lib/d8.jar com.android.tools.r8.D8 --release \
  --lib $ANDROID_JAR --output build/dex out/com/dafeiyu/status/*.class

# 3. 打进 classes.dex（zip 追加到 APK 根目录）
python3 - <<'EOF'
import zipfile, shutil
shutil.copy('build/base.apk', 'build/unsigned.apk')
with zipfile.ZipFile('build/unsigned.apk', 'a', zipfile.ZIP_DEFLATED) as z:
    z.write('build/dex/classes.dex', 'classes.dex')
EOF

# 4. 对齐 + 签名
zipalign -f 4 build/unsigned.apk build/aligned.apk
keytool -genkeypair -keystore fish.jks -alias fish -keyalg RSA -keysize 2048 \
  -validity 10000 -storepass 你的口令 -keypass 你的口令 -dname "CN=Fish Status"
java -jar build-tools/lib/apksigner.jar sign --ks fish.jks --ks-pass pass:你的口令 \
  --key-pass pass:你的口令 --out app.apk build/aligned.apk
java -jar build-tools/lib/apksigner.jar verify --print-certs app.apk
```

- **v2/v3 签名** (apksigner 默认) —— Android 11+ 需要
- 编完把 APK 拷到 `/sdcard/Download/DSH-Go/` 用文件管理器安装（允许未知来源）
- **不要**把 keystore 提交到仓库；换签名要重新安装

### 关于图标

套壳默认用一个蓝色小鱼图标（`res/mipmap-*/ic_launcher.png`）。想做「头像图标」：把自己的头像缩成
72/96/144/192 四档，覆盖这四个文件再重新编译即可（PWA 的图标是 `app/public/icon-*.png`）。


## 3. 余额与每条视频消耗（看板新增）

看板新增两张卡片，数据来自 `GET /api/billing`：

| 卡片 | 内容 | 数据来源 / 更新 |
|---|---|---|
| **余额 · 每 15 分钟更新** | DeepSeek 账户余额（¥）、今日估算消耗、余额实际变化、更新时间 | `https://api.deepseek.com/user/balance`；服务端每 15 分钟刷新一次，历史存 `state/balance-history.json` |
| **每条视频消耗（今天）** | 每条视频：决策次数 / tokens / ≈¥（估算） | 观看决策的 `usage` 按当前视频归因，存 `state/video-costs.json`，每 5 秒同步一次 |

- 估算单价：prompt ¥2/百万、缓存命中 ¥0.2/百万、completion ¥3/百万（`app/billing.mjs` 的 `BILLING_PRICES`）。
- “余额实际变化”从**服务当天第一次采样余额**起算（看板会标出起算时间）；今天更早的消耗看“今日估算消耗”。
- 页面每 5 秒轮询 `/api/billing`，但余额本身 15 分钟内走缓存，不会狂打余额接口。
