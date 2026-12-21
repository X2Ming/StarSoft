# StarSoft 0.7.3 验证记录

- **日期**：2026-12-21
- **环境**：Windows 11 + Adobe Photoshop 2026（16 位 RGB）+ Node.js 24.16.0
- **变更范围**：
  1. 修复 [plugin/engine.js](../plugin/engine.js) 中超大饱和平顶亮星在局部极大值平顶偏置与星肩噪点下被拆成错位双峰（斜花生畸变）的问题；
  2. 在 [README.md](../README.md)、[installer/安装教程.md](../installer/安装教程.md) 与 [installer/安装与使用说明-macOS.md](../installer/安装与使用说明-macOS.md) 中补充前置轮廓缩星塑型与第 ① 步银河分区曲线配合的说明。

---

## 一、根因与修复要点

1. **平顶饱和星质心预居中**：`scan()` 局部极大值在平顶饱和区通过 `S[k] === q && k > i` 只保留平顶右下边缘像素，大星（直径 `> 30 px`）受原 `k <= 20` 与 `> 18 px` 漂移限制无法回到真圆心。`0.7.3` 在 `fit()` 中对 `peak >= 0.45` 且 `2 px` 邻域平坦度 `>= peak - 0.025` 的候选执行有界连通域质心预居中（`±64 px`、`Int8Array` 相对偏移队列上限 `4500` 像素，超限视为非星云团直接拒绝），并将平顶大星质心阶梯扩展至 `[7, 11, 16, 20, 28, 38]`、位移上限改为相对平顶质心判定。
2. **大星翼部伪峰抑制**：对拟合半径 `r >= 6` 的候选，检查其 `0.71r` / `1.65r` 环带的 `88%` 分位（至少 `45°` 扇区）是否明显亮于自身真星芯峰值 `corePeak = Math.max(center, Y[round(y), round(x)])`，精准剔除依附在巨星外翼上的错位伪峰，同时完整保留 `r < 6` 的广角微椭圆小星与紧邻双星。

---

## 二、自动化回归测试（7 / 7 通过）

```text
node scripts/build.cjs           -> StarSoft.psjs, StarSoft-0.7.3.ccx, StarSoft-0.7.3-Windows.zip, StarSoft-0.7.3-macOS.zip (全部包含 LICENSE)
node tests/check-menu.cjs        -> PASS (7472 7472 7472)
node tests/core.cjs              -> PASS
node tests/transition.cjs        -> PASS 0.7.3 (新增饱和平顶巨星居中 <0.25px、星肩噪点防裂峰、紧邻等/不等双星与大星伴星保护、跨 1024px 瓦片一致、超大饱和云团拦截、广角微椭圆小星保护)
node tests/optics.cjs            -> PASS
node tests/psf.cjs               -> PASS
node tests/real.cjs              -> Real crop { detected: 931, eligible: 12, dabs: 12 }
node tests/compare-psf.cjs       -> PASS (6 颗代表星零退化)
```

---

## 三、Photoshop 2026 45MP 实机回归对比（`_DSC4289` 未形态学缩星输入）

使用与复现 `0.7.2` 织女星斜花生完全相同的 45MP 16 位文档（`8256×5504`，原始未形态学缩星星层 + 第 ① 步剪贴曲线）：

| 指标 | StarSoft `0.7.2` | StarSoft `0.7.3` | 结论 |
| :--- | :--- | :--- | :--- |
| 全图检出候选星数 (`detectedBase`) | `12,022` | `12,016` | 仅去除 `6` 个巨星伪峰，小星零误杀 |
| 织女星周边 `120 px` 第 ② 步强化入选 | **2 颗错位峰**：`(5454, 3478)` + `(5495, 3500)`（间距 `46.5 px`，花生形） | **1 颗单峰正圆**：`(5477.5, 3498.5)`，`r = 20.36`，`ecc = 0.27` | 彻底消除裂峰与拉偏 |
| 织女星周边 `120 px` 第 ③ 步柔焦入选 | 2 颗错位峰 | **1 颗单峰居中**：`(5477.4, 3498.7)`，`r = 24.72`，`ecc = 0.25` | 星晕同心对称 |
| 全流程实机耗时（①+②+③） | `45.7 s` | `51.1 s`（含额外 R1 蒙版读写验证） | 性能无明显回退 |
| 退出后残留文档数 | `0` | `0` | 历史与资源干净释放 |

![StarSoft 0.7.2 vs 0.7.3 织女星饱和平顶裂峰修复实机对比](../docs/StarSoft-0.7.3-vega-fix.png)
