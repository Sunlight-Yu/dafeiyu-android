#!/bin/sh
# 开机自启（引擎侧）：让 DSH 引擎(脚本 /usr/local/bin/dsh 的 `dsh web`)启动时，
# 若「大肥鱼」服务没在跑就把它拉起来（带 FISH_AUTOSTART=1，会自动开私信互动/自动观看/自主分享）。
# 说明：/usr/local/bin/dsh 是 DSH App 自带的 shim，App 更新/重装后可能被覆盖，届时重跑本脚本即可。
# Android 侧还需要给 DSH App 开系统「自启动」（vivo：设置 → 应用与权限 → 权限管理 → 自启动）。
set -e
SHIM=/usr/local/bin/dsh
[ -f "$SHIM" ] || { echo "找不到 $SHIM"; exit 1; }
if grep -q "大肥鱼助手：引擎启动时" "$SHIM"; then echo "已经加过自启钩子。"; exit 0; fi
cp "$SHIM" "$SHIM.bak.$(date +%Y%m%d%H%M%S)"
python3 - "$SHIM" <<'PY'
import sys
p=sys.argv[1]; s=open(p,encoding='utf-8').read()
old='if [ "$1" = web ]; then\n'
assert old in s
add='''if [ "$1" = web ]; then
  # 大肥鱼助手：引擎启动时把鱼服务一起叫起来（没在跑才起，失败不影响 dsh）
  if [ -f "/root/Be Like CodeX/dafeiyu-deploy/app/run-server.sh" ] && ! pgrep -f "node app\\\\.mjs" >/dev/null 2>&1; then
    ( cd "/root/Be Like CodeX/dafeiyu-deploy/app" && FISH_AUTOSTART=1 nohup bash run-server.sh > server.log 2>&1 & ) >/dev/null 2>&1 || true
  fi
'''
s=s.replace(old,add,1)
open(p,'w',encoding='utf-8').write(s)
print('shim patched')
PY
sh -n "$SHIM" && echo "完成（sh 语法已检查）。"
