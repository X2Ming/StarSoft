// SPDX-License-Identifier: LicenseRef-MITNC-1.0
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const root = path.join(__dirname, '..');
const pluginDir = path.join(root, 'plugin');
const installerDir = path.join(root, 'installer');
const manifest = JSON.parse(fs.readFileSync(path.join(pluginDir, 'manifest.json'), 'utf8'));
const version = manifest.version;

// 1. Build standalone StarSoft.psjs from plugin/engine.js + plugin/main.js
const engineRaw = fs.readFileSync(path.join(pluginDir, 'engine.js'), 'utf8');
const mainRaw = fs.readFileSync(path.join(pluginDir, 'main.js'), 'utf8');

const engineBody = engineRaw.replace(/\r?\nmodule\.exports\s*=\s*StarSoft;\s*$/, '');
const mainStart = mainRaw.indexOf('// StarSoft |');
const mainEnd = mainRaw.indexOf('require("uxp").entrypoints.setup(');
if (mainStart < 0 || mainEnd < 0) {
  throw new Error('Could not locate main.js boundaries for StarSoft.psjs generation');
}
const hostBody = mainRaw.slice(mainStart, mainEnd).trimEnd();
const standaloneEntry = 'try{await starMain(require("uxp").script.executionContext)}catch(err){await reportStarError(err)}\n';
const standalone = engineBody + '\n' + hostBody + '\n\n' + standaloneEntry;
if(!hostBody.includes("const VERSION='"+version+"'"))throw Error('Manifest and host version differ');
new (Object.getPrototypeOf(async function(){}).constructor)(standalone);
fs.writeFileSync(path.join(root, 'StarSoft.psjs'), standalone, 'utf8');

// 2. Pure-Node ZIP builder (UTF-8 filenames + deflate level 9)
const crcTable = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  crcTable[i] = c >>> 0;
}
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function makeZip(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  const now = new Date(2026,0,1,0,0,0); // Fixed ZIP metadata for reproducible packages.
  const dosTime = ((now.getHours() & 31) << 11) | ((now.getMinutes() & 63) << 5) | ((now.getSeconds() >> 1) & 31);
  const dosDate = (((now.getFullYear() - 1980) & 127) << 9) | (((now.getMonth() + 1) & 15) << 5) | (now.getDate() & 31);

  for (const { name, data } of entries) {
    const nameBuf = Buffer.from(name, 'utf8');
    const comp = zlib.deflateRawSync(data, { level: 9 });
    const crc = crc32(data);

    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(0x0800, 6);
    lh.writeUInt16LE(8, 8);
    lh.writeUInt16LE(dosTime, 10);
    lh.writeUInt16LE(dosDate, 12);
    lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(comp.length, 18);
    lh.writeUInt32LE(data.length, 22);
    lh.writeUInt16LE(nameBuf.length, 26);
    lh.writeUInt16LE(0, 28);
    localParts.push(lh, nameBuf, comp);

    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(20, 4);
    ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(0x0800, 8);
    ch.writeUInt16LE(8, 10);
    ch.writeUInt16LE(dosTime, 12);
    ch.writeUInt16LE(dosDate, 14);
    ch.writeUInt32LE(crc, 16);
    ch.writeUInt32LE(comp.length, 20);
    ch.writeUInt32LE(data.length, 24);
    ch.writeUInt16LE(nameBuf.length, 28);
    ch.writeUInt16LE(0, 30);
    ch.writeUInt16LE(0, 32);
    ch.writeUInt16LE(0, 34);
    ch.writeUInt16LE(0, 36);
    ch.writeUInt16LE(0, 38);
    ch.writeUInt32LE(offset, 42);
    centralParts.push(ch, nameBuf);

    offset += lh.length + nameBuf.length + comp.length;
  }
  const cd = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);
  return Buffer.concat([...localParts, cd, eocd]);
}

// 3. Build StarSoft-<version>.ccx (include LICENSE per MITNC-1.0 Section 1 flow-down)
const licenseBuf = fs.readFileSync(path.join(root, 'LICENSE'));
const basePluginFiles = ['manifest.json', 'index.html', 'main.js', 'engine.js'];
const iconDir = path.join(pluginDir, 'icons');
const iconFiles = fs.existsSync(iconDir)
  ? fs.readdirSync(iconDir).filter(f => /\.(png|svg)$/i.test(f)).sort().map(f => 'icons/' + f)
  : [];
const pluginFiles = [...basePluginFiles, ...iconFiles];
const ccxEntries = [
  ...pluginFiles.map(name => ({
    name,
    data: fs.readFileSync(path.join(pluginDir, name))
  })),
  { name: 'LICENSE', data: licenseBuf }
];
const ccxName = `StarSoft-${version}.ccx`;
const ccxBuf = makeZip(ccxEntries);
fs.writeFileSync(path.join(root, ccxName), ccxBuf);

// 4. Build distributable Windows release bundle StarSoft-<version>-Windows.zip
function readUtf8WithBom(filePath) {
  const txt = fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '').replace(/\r?\n/g, '\r\n');
  return Buffer.from('\uFEFF' + txt, 'utf8');
}
function readBatCrlf(filePath) {
  const txt = fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '').replace(/\r?\n/g, '\r\n');
  return Buffer.from(txt, 'utf8');
}

const zipPrefix = `StarSoft-${version}-Windows/`;
const releaseEntries = [
  { name: zipPrefix + 'LICENSE', data: licenseBuf },
  { name: zipPrefix + '一键安装到Photoshop.bat', data: readBatCrlf(path.join(installerDir, '一键安装到Photoshop.bat')) },
  { name: zipPrefix + '一键卸载.bat', data: readBatCrlf(path.join(installerDir, '一键卸载.bat')) },
  { name: zipPrefix + '安装教程.md', data: fs.readFileSync(path.join(installerDir, '安装教程.md')) },
  { name: zipPrefix + ccxName, data: ccxBuf },
  { name: zipPrefix + 'StarSoft.psjs', data: Buffer.from(standalone, 'utf8') },
  { name: zipPrefix + 'installer/common.ps1', data: readUtf8WithBom(path.join(installerDir, 'common.ps1')) },
  { name: zipPrefix + 'installer/install.ps1', data: readUtf8WithBom(path.join(installerDir, 'install.ps1')) },
  { name: zipPrefix + 'installer/uninstall.ps1', data: readUtf8WithBom(path.join(installerDir, 'uninstall.ps1')) },
  ...pluginFiles.map(name => ({
    name: zipPrefix + 'plugin/' + name,
    data: fs.readFileSync(path.join(pluginDir, name))
  })),
  { name: zipPrefix + 'plugin/LICENSE', data: licenseBuf }
];
const zipName = `StarSoft-${version}-Windows.zip`;
const zipBuf = makeZip(releaseEntries);
fs.writeFileSync(path.join(root, zipName), zipBuf);

// 5. Build distributable macOS release bundle StarSoft-<version>-macOS.zip (drag-and-drop folder install, no script needed)
const macPrefix = `StarSoft-${version}-macOS/`;
const macEntries = [
  { name: macPrefix + 'LICENSE', data: licenseBuf },
  { name: macPrefix + '安装与使用说明-macOS.md', data: fs.readFileSync(path.join(installerDir, '安装与使用说明-macOS.md')) },
  { name: macPrefix + ccxName, data: ccxBuf },
  { name: macPrefix + 'StarSoft.psjs', data: Buffer.from(standalone, 'utf8') },
  ...pluginFiles.map(name => ({
    name: macPrefix + manifest.id + '/' + name,
    data: fs.readFileSync(path.join(pluginDir, name))
  })),
  { name: macPrefix + manifest.id + '/LICENSE', data: licenseBuf }
];
const macZipName = `StarSoft-${version}-macOS.zip`;
const macZipBuf = makeZip(macEntries);
fs.writeFileSync(path.join(root, macZipName), macZipBuf);

console.log(`Built StarSoft.psjs (${standalone.length} B), ${ccxName} (${ccxBuf.length} B), ${zipName} (${zipBuf.length} B), and ${macZipName} (${macZipBuf.length} B)`);
