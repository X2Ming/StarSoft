# SPDX-License-Identifier: LicenseRef-MITNC-1.0
. (Join-Path $PSScriptRoot 'common.ps1')
$installed = $false
if ($upia -and (Test-Path -LiteralPath $ccxPath)) {
  $listOut = & $upia /list all
  if ($LASTEXITCODE -eq 0 -and ($listOut | Where-Object { $_ -match '(^|\s)StarSoft(\s|$)|com\.xming\.starsoft\.local' -and $_ -match [regex]::Escape($version) })) {
    & $upia /remove $pluginName | Out-Null
  }
  & $upia /install $ccxPath
  $installed = $LASTEXITCODE -eq 0
  if (!$installed -and (Test-StarSoftRegistration)) { throw '升级失败，保留已注册的插件。请在 Creative Cloud 中检查版本。' }
}
$failures = 0
foreach ($dir in $psDirs) {
  try {
    if ($installed) { $null = Save-StarSoftLocal $dir; continue }
    $folder = Join-Path $dir 'Plug-ins'
    if (!(Test-Path -LiteralPath $folder -PathType Container) -or ((Get-Item -LiteralPath $folder).Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw "无法确认插件目录 $folder" }
    $stage = Join-Path $dir ('StarSoft-stage-' + [guid]::NewGuid())
    try {
      New-Item -Path $stage -ItemType Directory | Out-Null
      foreach ($name in @('manifest.json','index.html','main.js','engine.js','LICENSE')) {
        $file = Join-Path $pluginSrc $name
        if ($name -eq 'LICENSE') { $file = Join-Path $pkgRoot $name }
        Copy-Item -LiteralPath $file -Destination $stage
      }
      $iconsSrc = Join-Path $pluginSrc 'icons'
      if (Test-Path -LiteralPath $iconsSrc -PathType Container) {
        Copy-Item -LiteralPath $iconsSrc -Destination $stage -Recurse -Force
      }
      $target = Join-Path $folder $pluginId
      $backup = Save-StarSoftLocal $dir
      try { [IO.Directory]::Move($stage,$target) }
      catch {
        if ($backup -and !(Test-Path -LiteralPath $target)) { [IO.Directory]::Move($backup,$target) }
        throw
      }
      Write-Host "已安装到 $target"
    } finally {
      if (Test-Path -LiteralPath $stage) { Remove-Item -LiteralPath $stage -Recurse -Force -ErrorAction SilentlyContinue }
    }
  } catch { $failures++; Write-Warning $_.Exception.Message }
}
if ($failures -or (!$installed -and !$psDirs.Count)) { throw '安装或旧版检查未全部完成，请查看上方提示。' }
Write-Host "StarSoft $version 安装成功，请保存作品并重启 Photoshop。"
