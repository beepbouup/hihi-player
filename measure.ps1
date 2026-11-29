# Prints hihi player's total RAM and CPU, counting its WebView2 child processes too.
# Usage: powershell -File measure.ps1
$root = Get-Process hihi-player -ErrorAction Stop | Select-Object -First 1
$all = Get-CimInstance Win32_Process
$ids = @($root.Id)
do {  # walk the process tree: app -> msedgewebview2 -> renderer/gpu/audio...
  $more = $all | Where-Object { $ids -contains $_.ParentProcessId -and $ids -notcontains $_.ProcessId } | ForEach-Object ProcessId
  $ids += $more
} while ($more)
$procs = Get-Process -Id $ids
$cpu1 = ($procs | Measure-Object CPU -Sum).Sum
Start-Sleep 10
$cpu2 = (Get-Process -Id $ids -ErrorAction SilentlyContinue | Measure-Object CPU -Sum).Sum
# Private memory = RAM only this app uses (what Task Manager shows as "Memory").
$mb = [int](($procs | Measure-Object PrivateMemorySize64 -Sum).Sum / 1MB)
$pct = [math]::Round(($cpu2 - $cpu1) / 10 / [Environment]::ProcessorCount * 100, 2)
"$($ids.Count) processes | RAM (private): $mb MB | CPU avg over 10 s: $pct %"
