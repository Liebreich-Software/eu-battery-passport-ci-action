# EU Battery Passport 2027 (Annex XIII) — Zero-Egress GitHub Action & CLI

[![CI — EU Battery Passport 2027 (Annex XIII) Action](https://github.com/Liebreich-Software/eu-battery-passport-ci-action/actions/workflows/ci.yml/badge.svg)](https://github.com/Liebreich-Software/eu-battery-passport-ci-action/actions/workflows/ci.yml)
[![License: Apache-2.0](https://img.shields.io/badge/License-Apache--2.0-blue.svg)](LICENSE)
[![GitHub Marketplace](https://img.shields.io/badge/GitHub%20Marketplace-Install%20Action-238636.svg)](https://github.com/marketplace/actions/eu-battery-passport-2027-annex-xiii-ci-gate)

> **EU Battery Regulation (`Reg. (EU) 2023/1542`, Annex XIII — Mandatory Enforcement: 18 February 2027)**
> Zero-egress Node.js 20 GitHub Action & CLI validating **LMT, EV & Industrial (`> 2 kWh`, Art. 77)** battery SKU manifests in CI: **GS1 GTIN-14 Mod-10 check digits**, **GS1 Digital Link URIs (`/01/<GTIN-14>/21/<SERIAL>`)**, **electrical physics (`V × Ah / 1000 ≈ kWh`)**, **Carbon Footprint (`kg CO₂e/kWh` + Class `A–E`)**, **Art. 8 `2031`/`2036` recycled-content minimums (`Co/Pb/Li/Ni`)**, **EU-27 EORI & non-EU Authorized Rep**, deterministic **SHA-256 digests**, and **OWASP CWE-1236 safe CSV** — with **0 runtime dependencies** and **0 network egress**.

- **Interactive Zero-Egress Browser Battery Passport & QR Generator (`connect-src 'none'`):** [liebreichsoftware.com/tools/eu-battery-passport-generator/](https://liebreichsoftware.com/tools/eu-battery-passport-generator/)
- **Managed SaaS & Shopify Storefront Packs (`€49/mo` Starter / `€149/mo` Brand / `€299/mo` Enterprise · Final Prices per § 19 UStG):** Instant self-serve checkout on the page above.

---

## Quick Start (GitHub Actions)

```yaml
name: EU Battery Passport Annex XIII Gate

on:
  push:
    paths: ["battery-passports/**"]
  workflow_dispatch:

jobs:
  battery-passport-gate:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4

      - name: Validate Annex XIII Battery Passports & Emit SHA-256 Manifest
        id: battery
        uses: Liebreich-Software/eu-battery-passport-ci-action@v1
        with:
          input-file: examples/compliant_lmt_ev_manifest.json
          output-dir: battery-passport-audit
          require-art8-2031: "false"   # set "true" to enforce Aug 18, 2031 recycled minimums now

      - name: Upload Validated Passports & CWE-1236 CSV
        if: always()
        uses: actions/upload-artifact@v4
        with:
          name: battery-passport-audit
          path: battery-passport-audit/
```

---

## Local CLI Usage (Zero Network, Zero Install)

```bash
# Validate compliant LMT / EV / Industrial >2 kWh manifest (exits 0)
node src/cli.js --input examples/compliant_lmt_ev_manifest.json --require-art8-2031 true

# Verify fail-closed RED CI gate (exits 1 on invalid GTIN-14, physics mismatch, or Art. 8 failure)
node src/cli.js --input examples/invalid_gtin_and_recycled_manifest.json --require-art8-2031 true
```

---

## Security & Legal Notice

- **Zero Egress & Strict Workspace Jail (`fs.realpathSync`):** `0` runtime npm deps, `0` outbound network calls, blocks `..` traversal and symlink escapes (`exit 2`).
- Deterministic technical validation aid — **not** legal, customs, or Notified Body conformity certification (§ 2 RDG). Licensed under [Apache-2.0](LICENSE).
