#!/usr/bin/env bash
# 卡死探针（REST API 版）：循环调 fangyu:diag-dump 命令，读 diag.json 计数器。
#   命令执行成功 = 渲染进程主线程还活着；连续超时 = 卡死。
#   最后一份成功读到的 diag.json 会显示卡死前哪个计数器在暴涨。
#
# 用法：bash tools/freeze-probe-rest.sh [间隔秒数=0.4] [总轮数=300]
set -u
GAP="${1:-0.4}"
ROUNDS="${2:-300}"
KEY=$(python -c "import json;print(json.load(open('D:/Obsidian/one/.obsidian/plugins/obsidian-local-rest-api/data.json'))['apiKey'])")
DIAG="D:/Obsidian/one/.obsidian/plugins/fangyu/diag.json"
LOG="/d/Obsidian/fangyu-dev/freeze-probe.log"
echo "==== $(date '+%H:%M:%S') REST 探针启动 gap=${GAP}s rounds=${ROUNDS} ====" >>"$LOG"
fails=0
for i in $(seq 1 "$ROUNDS"); do
  code=$(curl -s -m 3 -o /dev/null -w "%{http_code}" -X POST \
    -H "Authorization: Bearer $KEY" "http://127.0.0.1:27123/commands/fangyu:diag-dump/")
  if [ "$code" = "204" ]; then
    fails=0
    line=$(python -c "
import json
d = json.load(open(r'$DIAG'))
f = d.get('fyDiag') or {}
print('#%04d map=%s active=%s type=%s hid=%s | inv=%s sync=%s draw=%s dMax=%.0fms rsz=%s rsz0=%s onRsz=%s ro=%s eSz=%s sPrec=%s/%s ref=%s setW=%s fit=%s anim=%s' % (
  $i, int(d.get('hasMapLeaf')), int(d.get('mapLeafActive')), d.get('activeLeafType'), int(d.get('documentHidden')),
  f.get('invalidate'), f.get('syncDraw'), f.get('draw'), f.get('drawMsMax',0),
  f.get('resize'), f.get('resizeZero'), f.get('onResize'), f.get('ro'), f.get('ensureSize'),
  f.get('syncPrec'), f.get('syncPrecLoad'), f.get('refresh'), f.get('setWorld'), f.get('fit'), f.get('animate')))
" 2>/dev/null)
    echo "$(date '+%H:%M:%S') ${line:-读取失败}" >>"$LOG"
  else
    fails=$((fails+1))
    echo "$(date '+%H:%M:%S') #$(printf '%04d' $i) [REST 无响应 $fails/10 http=$code] —— 主线程可能被卡住" >>"$LOG"
    if [ "$fails" -ge 10 ]; then
      echo "$(date '+%H:%M:%S') == 连续 10 次超时，判定卡死。最后一份有效 diag.json 见上一行 ==" >>"$LOG"
      break
    fi
  fi
  sleep "$GAP"
done
echo "==== $(date '+%H:%M:%S') 探针结束 ====" >>"$LOG"
