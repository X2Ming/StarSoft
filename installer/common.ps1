# SPDX-License-Identifier: LicenseRef-MITNC-1.0
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$pkgRoot = Split-Path -Parent $PSScriptRoot
$pluginSrc = Join-Path $pkgRoot 'plugin'
$manifest = Get-Content -LiteralPath (Join-Path $pluginSrc 'manifest.json') -Raw -Encoding UTF8 | ConvertFrom-Json
$pluginId = 'com.xming.starsoft.local'
$pluginName = 'StarSoft 星点柔焦'
if ($manifest.id -ne $pluginId -or $manifest.name -ne $pluginName) { throw '请使用完整的 StarSoft 安装包。' }
$version = $manifest.version
$ccxPath = Join-Path $pkgRoot ("StarSoft-" + $version + ".ccx")
function Find-PhotoshopInstalls {
  $found = New-Object System.Collections.Generic.List[string]
  $addIfValid = {
    param($dir)
    if (-not $dir) { return }
    $clean = $dir.Trim().TrimEnd('\')
    if ((Test-Path -LiteralPath (Join-Path $clean "Photoshop.exe") -ErrorAction SilentlyContinue) -and -not ($found -contains $clean)) {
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
  foreach ($drive in ([IO.DriveInfo]::GetDrives() | Where-Object { $_.DriveType -eq "Fixed" -and $_.IsReady } | ForEach-Object { $_.Name.Substring(0,1) })) {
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


function Test-StarSoftRegistration {
  $entries = & $upia /list all
  if ($LASTEXITCODE -ne 0) { throw '无法核对 Adobe 插件列表。' }
  return [bool]($entries | Where-Object { $_ -match '(^|\s)StarSoft(\s|$)|com\.xming\.starsoft\.local' })
}
function Save-StarSoftLocal($psDir) {
  $root = (Resolve-Path -LiteralPath $psDir).Path
  $folder = Join-Path $root 'Plug-ins'
  $target = Join-Path $folder $pluginId
  if (!(Test-Path -LiteralPath $target)) { return }
  foreach ($p in @($folder,$target)) {
    if ((Get-Item -LiteralPath $p).Attributes -band [IO.FileAttributes]::ReparsePoint) { throw "跳过链接目录 $p" }
  }
  if ((Resolve-Path -LiteralPath $target).Path -ne $target -or
      (Get-Content -LiteralPath (Join-Path $target 'manifest.json') -Raw -Encoding UTF8 | ConvertFrom-Json).id -ne $pluginId) {
    throw "目录身份不匹配 $target"
  }
  $backup = Join-Path $root ('StarSoft-backup-' + [guid]::NewGuid())
  Move-Item -LiteralPath $target -Destination $backup
  Write-Host "已将本地插件备份到 $backup"
  return $backup
}
$psDirs = @(Find-PhotoshopInstalls)
$upia = Find-UPIA
