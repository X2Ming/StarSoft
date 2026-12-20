# StarSoft Windows 自动识别安装脚本（支持 UPIA 官方注册 + 无 CC 本地 Plug-ins 自动回退）
param(
  [switch]$Quiet
)
$ErrorActionPreference = "Continue"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$pkgRoot = Split-Path -Parent $scriptDir
$pluginSrc = Join-Path $pkgRoot "plugin"
$manifestPath = Join-Path $pluginSrc "manifest.json"

if (-not (Test-Path $manifestPath)) {
  Write-Host "[错误] 未找到 plugin\manifest.json，请先将整个压缩包完整解压后再运行。" -ForegroundColor Red
  exit 1
}

$manifest = Get-Content $manifestPath -Raw -Encoding UTF8 | ConvertFrom-Json
$pluginId = $manifest.id
$pluginName = $manifest.name
$version = $manifest.version
$ccxPath = Join-Path $pkgRoot ("StarSoft-" + $version + ".ccx")

Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host "  $pluginName v$version  ·  Windows 一键安装工具" -ForegroundColor Cyan
Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host ""

# 1. 自动识别本机所有 Photoshop 安装路径（注册表 + 运行中进程 + 常见盘符）
function Find-PhotoshopInstalls {
  $found = New-Object System.Collections.Generic.List[string]
  $addIfValid = {
    param($dir)
    if (-not $dir) { return }
    $clean = $dir.Trim().TrimEnd('\')
    if ((Test-Path (Join-Path $clean "Photoshop.exe")) -and -not ($found -contains $clean)) {
      $found.Add($clean)
    }
  }

  # A. 注册表 HKLM\SOFTWARE\Adobe\Photoshop\*
  $regBase = "HKLM:\SOFTWARE\Adobe\Photoshop"
  if (Test-Path $regBase) {
    Get-ChildItem $regBase -ErrorAction SilentlyContinue | ForEach-Object {
      $p = (Get-ItemProperty $_.PSPath -ErrorAction SilentlyContinue).ApplicationPath
      & $addIfValid $p
    }
  }
  # B. 注册表 App Paths
  $appPath = (Get-ItemProperty "HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\Photoshop.exe" -ErrorAction SilentlyContinue).Path
  & $addIfValid $appPath

  # C. 正在运行的 Photoshop 进程路径
  Get-Process -Name "Photoshop" -ErrorAction SilentlyContinue | ForEach-Object {
    try { & $addIfValid (Split-Path -Parent $_.Path) } catch {}
  }

  # D. 常见盘符常见路径兜底扫描
  foreach ($drive in @("C","D","E","F","G")) {
    foreach ($sub in @("Program Files\Adobe", "Adobe", "Software\Adobe")) {
      $root = "${drive}:\$sub"
      if (Test-Path $root) {
        Get-ChildItem $root -Directory -Filter "*Photoshop*" -ErrorAction SilentlyContinue | ForEach-Object {
          & $addIfValid $_.FullName
        }
      }
    }
  }
  return $found
}

# 2. 自动识别 Adobe UPIA（官方插件管理器命令行）
function Find-UPIA {
  $candidates = @(
    "C:\Program Files\Common Files\Adobe\Adobe Desktop Common\RemoteComponents\UPI\UnifiedPluginInstallerAgent\UnifiedPluginInstallerAgent.exe",
    "C:\Program Files (x86)\Common Files\Adobe\Adobe Desktop Common\RemoteComponents\UPI\UnifiedPluginInstallerAgent\UnifiedPluginInstallerAgent.exe"
  )
  foreach ($c in $candidates) { if (Test-Path $c) { return $c } }
  $common = "C:\Program Files\Common Files\Adobe"
  if (Test-Path $common) {
    $hit = Get-ChildItem $common -Recurse -Filter "UnifiedPluginInstallerAgent.exe" -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($hit) { return $hit.FullName }
  }
  return $null
}

$psDirs = Find-PhotoshopInstalls
if ($psDirs.Count -gt 0) {
  Write-Host "[已识别] 本机 Photoshop 安装目录：" -ForegroundColor Green
  foreach ($d in $psDirs) { Write-Host "  - $d" }
} else {
  Write-Host "[提示] 未自动定位到 Photoshop.exe，将尝试通过 Adobe 插件管理器安装。" -ForegroundColor Yellow
}
Write-Host ""

$installed = $false
$upia = Find-UPIA

# 方式一（优先）：通过 Adobe 官方 UPIA 安装 .ccx
if ($upia -and (Test-Path $ccxPath)) {
  Write-Host "[步骤 1] 使用 Adobe 官方插件管理器 (UPIA) 安装 $version ..." -ForegroundColor Cyan
  Write-Host "  UPIA 路径: $upia"
  for ($rmTry = 0; $rmTry -lt 5; $rmTry++) {
    & $upia /remove "$pluginName" 2>&1 | Out-Null
    if ($LASTEXITCODE -ne 0) { break }
  }
  $out = & $upia /install "$ccxPath" 2>&1
  $code = $LASTEXITCODE
  foreach ($line in $out) { Write-Host "  $line" }
  if ($code -eq 0) {
    $installed = $true
    Write-Host "[成功] 已通过 Adobe 官方插件管理器登记并启用 $pluginName $version！" -ForegroundColor Green
  } else {
    Write-Host "[提示] UPIA 返回错误码 $code，正在自动切换到本地 Plug-ins 目录安装..." -ForegroundColor Yellow
  }
}

# 方式二（自动回退）：直接复制到各 Photoshop 安装目录下的 Plug-ins\<pluginId>\
if (-not $installed) {
  if ($psDirs.Count -eq 0) {
    Write-Host ""
    Write-Host "[失败] 既未找到 Adobe UPIA，也未自动检测到 Photoshop 安装目录。" -ForegroundColor Red
    Write-Host "请打开同目录下的《安装教程.md》，按「二、手动安装教程」操作（只需复制 plugin 文件夹即可）。" -ForegroundColor Yellow
    exit 2
  }
  $copyCount = 0
  foreach ($psDir in $psDirs) {
    $pluginsDir = Join-Path $psDir "Plug-ins"
    if (-not (Test-Path $pluginsDir)) { continue }
    $target = Join-Path $pluginsDir $pluginId
    try {
      if (Test-Path $target) { Remove-Item $target -Recurse -Force -ErrorAction Stop }
      New-Item -ItemType Directory -Path $target -Force -ErrorAction Stop | Out-Null
      foreach ($f in @("manifest.json","index.html","main.js","engine.js")) {
        Copy-Item (Join-Path $pluginSrc $f) (Join-Path $target $f) -Force -ErrorAction Stop
      }
      if (Test-Path (Join-Path $pluginSrc "LICENSE")) {
        Copy-Item (Join-Path $pluginSrc "LICENSE") (Join-Path $target "LICENSE") -Force -ErrorAction SilentlyContinue
      }
      Write-Host "[成功] 已复制到 Photoshop 插件目录：$target" -ForegroundColor Green
      $copyCount++
    } catch {
      Write-Host "[警告] 无法写入 $target（可能需要管理员权限）：$($_.Exception.Message)" -ForegroundColor Yellow
    }
  }
  if ($copyCount -gt 0) {
    $installed = $true
  } else {
    Write-Host ""
    Write-Host "[失败] 写入 Plug-ins 目录需要管理员权限。请右键「一键安装到Photoshop.bat」选择「以管理员身份运行」，或按《安装教程.md》手动复制。" -ForegroundColor Red
    exit 3
  }
}

Write-Host ""
Write-Host "==========================================================" -ForegroundColor Green
Write-Host "  安装完成！固定菜单入口：" -ForegroundColor Green
$cmdLabel = $manifest.entrypoints[0].label.default
Write-Host "  增效工具（插件） -> $pluginName -> $cmdLabel" -ForegroundColor White
Write-Host "==========================================================" -ForegroundColor Green

$running = Get-Process -Name "Photoshop" -ErrorAction SilentlyContinue
if ($running) {
  Write-Host ""
  Write-Host "[重要提醒] 检测到 Photoshop 正在运行，请先保存手头作品并重启一次 Photoshop 刷新菜单！" -ForegroundColor Yellow
}
exit 0
