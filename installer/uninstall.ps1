# StarSoft Windows 一键卸载脚本
$ErrorActionPreference = "Continue"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$pkgRoot = Split-Path -Parent $scriptDir
$manifest = Get-Content (Join-Path $pkgRoot "plugin\manifest.json") -Raw -Encoding UTF8 | ConvertFrom-Json
$pluginId = $manifest.id
$pluginName = $manifest.name

Write-Host "正在卸载 $pluginName ($pluginId)..." -ForegroundColor Cyan

# 1. UPIA 卸载
$upia = "C:\Program Files\Common Files\Adobe\Adobe Desktop Common\RemoteComponents\UPI\UnifiedPluginInstallerAgent\UnifiedPluginInstallerAgent.exe"
if (Test-Path $upia) {
  & $upia /remove "$pluginName"
}

# 2. 清理本地 Plug-ins 目录副本
$regBase = "HKLM:\SOFTWARE\Adobe\Photoshop"
if (Test-Path $regBase) {
  Get-ChildItem $regBase -ErrorAction SilentlyContinue | ForEach-Object {
    $p = (Get-ItemProperty $_.PSPath -ErrorAction SilentlyContinue).ApplicationPath
    if ($p) {
      $t = Join-Path (Join-Path $p "Plug-ins") $pluginId
      if (Test-Path $t) {
        Remove-Item $t -Recurse -Force -ErrorAction SilentlyContinue
        Write-Host "已清理目录：$t" -ForegroundColor Green
      }
    }
  }
}

Write-Host "卸载完成。如 Photoshop 正在运行，请重启生效。" -ForegroundColor Green
exit 0
