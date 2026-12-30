# Security Policy

- **100% Zero-Egress & Zero Dependencies:** Never transmits proprietary BOM, supplier EORI, or serial numbers externally.
- **Strict Workspace Path Jail (`fs.realpathSync`):** Fails closed (`exit 2`) on path traversal or symlink escapes outside `$GITHUB_WORKSPACE`.
- **CWE-1236 Safe CSV & Deterministic SHA-256 Digests:** Neutralizes spreadsheet formula triggers and computes sorted-key SHA-256 integrity hashes locally.

Report vulnerabilities to `support@liebreichsoftware.com` (48h acknowledgment).
