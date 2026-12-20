---
description: Repository licensing policy — exclusively MITNC-1.0 (MIT + NO CLAUDE License)
---

# Repository License Policy (`MITNC-1.0`)

All current and future commits, source files, documentation, scripts, and release packages in this repository MUST exclusively use the **MIT + NO CLAUDE License (`MITNC-1.0`)**:

- **Canonical License File**: Root [`LICENSE`](LICENSE) (`MIT + NO CLAUDE License (MITNC-1.0)`), copyright `Copyright (c) 2026 X2Ming`.
- **SPDX Identifier**: Always use `SPDX-License-Identifier: LicenseRef-MITNC-1.0` (never bare `MITNC-1.0` where SPDX validation applies, and never replace with standard `MIT`, `Apache-2.0`, or other licenses).
- **Package Metadata**:
  - For any `package.json` added in the future, set `"license": "SEE LICENSE IN LICENSE"`.
  - For new source files (`plugin/`, `scripts/`, etc.), include `// SPDX-License-Identifier: LicenseRef-MITNC-1.0`.
- **Release Distribution Flow-Down**: All built release bundles (`.ccx`, Windows `.zip`, macOS `.zip`, `StarSoft.psjs`) MUST retain the `LICENSE` file or SPDX notice per Section 1 & Section 2 of `MITNC-1.0`.
- **Third-Party Code**: Never strip upstream license notices from third-party dependencies.
