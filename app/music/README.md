# 听音乐插件

给小鱼装上“耳朵”：她刷抖音视频时，会读当前作品页的音乐标签，并录取最多 8 秒当前视频的真实音轨，用 Shazam 识别歌名/歌手/曲风，用 LRCLIB 查歌词片段，再算一些粗略声学特征（节奏、音量、明暗），写进那一轮的观看观察。

默认开启。只处理当前视频的一小段音轨，不录麦克风，也不写入文件系统（原 WebM 和临时 WAV 用完即删）。识别不到已知歌曲时只返回抖音标签或“未识别”，不会编歌名、歌词或情绪。

## 依赖

- `ffmpeg`
- Python 3 和本目录的 `.venv`（`shazamio`、`numpy`；ShazamIO 是 MIT，numpy 是 BSD）
- 本机网络能访问 Shazam 的识别接口和 lrclib.net

一键安装（部署时执行一次）：

```bash
cd app/music
bash setup.sh
```

## 行为

- 自动观看：每条视频在 `douyin_observe` 之后进入 `listening`，录 8 秒音轨、读标签、识别；结果同时进入观看决策提示，并保存到 `/api/watch/state` 的 `currentMusic`，状态 App/Web 会显示“正在听音乐”和配乐名。
- 聊天/任务：工具 `douyin_music` 可手动听当前视频；`POST /api/music/listen` 需要停止自主观看后才能调用。
- 设置：`GET /api/music/state`、`POST /api/music/configure`（只接受 `{enabled:boolean}`，默认开启）。

## 局限

- 只截取 8 秒；抖音标记为“创作的原声”的作品，即使音轨有音乐，Shazam 也未必能认出歌名，此时只能给出音乐标签和粗略声学特征。
- 声学特征只是粗估，不是情绪识别模型；情绪要由小鱼结合歌词、曲风和她自己的感受表达。
- 要理解纯器乐或准确描述“情绪”，需要真正的音频理解模型（现有媒体模块支持 MiMo，但要用户自己配置小米凭据）。
- 音频片段会发给 Shazam，歌名/歌手会发给 LRCLIB；不想用可通过上面的设置关闭。
