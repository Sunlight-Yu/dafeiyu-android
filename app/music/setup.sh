#!/usr/bin/env bash
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
python3 -m venv "$here/.venv"
"$here/.venv/bin/pip" install -r "$here/requirements.txt"
echo "听音乐插件依赖已安装。需要系统有 ffmpeg。"
