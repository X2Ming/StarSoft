# SPDX-License-Identifier: LicenseRef-MITNC-1.0
. (Join-Path $PSScriptRoot 'common.ps1')
if ($upia) {
  for ($i=0; $i -lt 5 -and (Test-StarSoftRegistration); $i++) {
    & $upia /remove $pluginName
    if ($LASTEXITCODE -ne 0) { throw 'Adobe 卸载失败，请在 Creative Cloud 中检查。' }
  }
  if (Test-StarSoftRegistration) { throw '仍有已注册的 StarSoft 版本。' }
} else { Write-Warning '未找到 Adobe 安装器，仅检查本地副本。' }
foreach ($dir in $psDirs) { $null = Save-StarSoftLocal $dir }
if (!$psDirs.Count) { Write-Warning '未检测到 Photoshop，请手动核对本地插件目录。' }
Write-Host '已处理可检测的安装位置，请保存作品并重启 Photoshop。'
