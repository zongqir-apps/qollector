import { spawnSync } from 'node:child_process';

function escapeForPowerShellSingleQuote(value) {
  return String(value || '').replaceAll("'", "''");
}

export function cleanupWindowsDevProcesses({ workspaceDir, childPid, stdio = 'inherit' }) {
  const safeWorkspaceDir = escapeForPowerShellSingleQuote(workspaceDir);
  const safeChildPid = Number(childPid) || 0;
  const currentPid = process.pid;
  const parentPid = process.ppid || 0;
  const script = `
$workspace = '${safeWorkspaceDir}'
$workspaceEscaped = [Regex]::Escape($workspace)
$childPid = ${safeChildPid}
$excludedPids = New-Object 'System.Collections.Generic.HashSet[int]'
[void]$excludedPids.Add([int]$PID)
[void]$excludedPids.Add(${currentPid})
if (${parentPid} -gt 0) { [void]$excludedPids.Add(${parentPid}) }

$allProcs = Get-CimInstance Win32_Process
$procById = @{}
foreach ($p in $allProcs) { $procById[[int]$p.ProcessId] = $p }
$cursorPid = [int]$PID
for ($depth = 0; $depth -lt 8; $depth++) {
  if (-not $procById.ContainsKey($cursorPid)) { break }
  $parentId = [int]$procById[$cursorPid].ParentProcessId
  if ($parentId -le 0 -or $excludedPids.Contains($parentId)) { break }
  [void]$excludedPids.Add($parentId)
  $cursorPid = $parentId
}

$targets = $allProcs | Where-Object {
  $pidInt = [int]$_.ProcessId
  if ($excludedPids.Contains($pidInt)) { return $false }
  $cmd = [string]$_.CommandLine
  $inWorkspace = ($workspace.Length -gt 0) -and ($cmd -match $workspaceEscaped)
  ($childPid -gt 0 -and $pidInt -eq $childPid) -or
  ($inWorkspace -and $_.Name -eq 'node.exe' -and $cmd -match 'run-tauri\\.mjs|tauri\\.js|tauri-watchdog\\.mjs|ensure-dev-server|vite') -or
  ($inWorkspace -and $_.Name -eq 'qollect.exe' -and $cmd -match 'target\\\\debug\\\\qollect\\.exe') -or
  ($inWorkspace -and ($_.Name -eq 'cargo.exe' -or $_.Name -eq 'rustup.exe') -and $cmd -match 'run --no-default-features')
}

foreach ($proc in ($targets | Sort-Object ProcessId -Descending -Unique)) {
  taskkill /PID $proc.ProcessId /T /F 2>$null | Out-Null
}
`;

  spawnSync('powershell.exe', ['-NoProfile', '-Command', script], {
    stdio,
    windowsHide: true,
  });
}
