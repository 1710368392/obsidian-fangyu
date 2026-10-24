# 卡死探针（REST API 版，PowerShell 上下文）：
#   循环调 fangyu:diag-dump 命令，读 diag.json 计数器。
#   命令执行成功 = 渲染进程主线程还活着；连续超时 = 卡死。
# 用法：powershell -File tools/freeze-probe-rest.ps1 [间隔ms=400] [轮数=400]
param(
  [int]$GapMs = 400,
  [int]$Rounds = 400
)
$ErrorActionPreference = "stop"
$key = (Get-Content "D:\Obsidian\one\.obsidian\plugins\obsidian-local-rest-api\data.json" -Raw | ConvertFrom-Json).apiKey
$diag = "D:\Obsidian\one\.obsidian\plugins\fangyu\diag.json"
$log = "D:\Obsidian\fangyu-dev\freeze-probe.log"
function L([string]$s) {
  Write-Output $s
  Add-Content -Path $log -Value $s
}
L ("==== $(Get-Date -Format 'HH:mm:ss') PS 探针启动 gap=$GapMs rounds=$Rounds ====")
$fails = 0
for ($i = 1; $i -le $Rounds; $i++) {
  $ok = $false
  try {
    $r = Invoke-WebRequest -Uri "http://127.0.0.1:27123/commands/fangyu:diag-dump/" -Method POST `
      -Headers @{ Authorization = "Bearer $key" } -UseBasicParsing -TimeoutSec 4
    if ($r.StatusCode -eq 204) { $ok = $true }
  } catch {}
  if ($ok) {
    $fails = 0
    try {
      $d = Get-Content $diag -Raw | ConvertFrom-Json
      $f = $d.fyDiag
      L ("{0} #{1:D4} map={2} act={3} type={4} hid={5} | inv={6} sync={7} draw={8} dMax={9:N0}ms rsz={10} rsz0={11} onRsz={12} ro={13} eSz={14} sPrec={15}/{16} ref={17} setW={18} fit={19} anim={20}" -f `
        (Get-Date -Format 'HH:mm:ss'), $i, [int]$d.hasMapLeaf, [int]$d.mapLeafActive, $d.activeLeafType, [int]$d.documentHidden, `
        $f.invalidate, $f.syncDraw, $f.draw, $f.drawMsMax, `
        $f.resize, $f.resizeZero, $f.onResize, $f.ro, $f.ensureSize, `
        $f.syncPrec, $f.syncPrecLoad, $f.refresh, $f.setWorld, $f.fit, $f.animate)
    } catch {
      L ("{0} #{1:D4} [diag.json 读取失败]" -f (Get-Date -Format 'HH:mm:ss'), $i)
    }
  } else {
    $fails++
    L ("{0} #{1:D4} [REST 无响应 {2}/10] —— 主线程可能被卡住" -f (Get-Date -Format 'HH:mm:ss'), $i, $fails)
    if ($fails -ge 10) {
      L "== 连续 10 次超时，判定卡死 =="
      break
    }
  }
  Start-Sleep -Milliseconds $GapMs
}
L "==== 探针结束 ===="
