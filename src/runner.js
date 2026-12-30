"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const engine = require("./battery-engine.js");

function parseBool(val, defaultValue) {
  if (val === undefined || val === null || String(val).trim() === "") return defaultValue;
  const s = String(val).trim().toLowerCase();
  if (["true", "1", "yes", "on"].includes(s)) return true;
  if (["false", "0", "no", "off"].includes(s)) return false;
  return defaultValue;
}

function resolveInsideJail(targetPath, jailRoot, mustExist) {
  if (!targetPath || typeof targetPath !== "string") throw new Error("Path must be a non-empty string.");
  const realJail = fs.realpathSync(path.resolve(jailRoot));
  const candidate = path.isAbsolute(targetPath) ? path.resolve(targetPath) : path.resolve(realJail, targetPath);
  if (mustExist) {
    if (!fs.existsSync(candidate)) throw new Error(`Input file not found: ${targetPath}`);
    const realTarget = fs.realpathSync(candidate);
    const rel = path.relative(realJail, realTarget);
    if (rel.startsWith("..") || path.isAbsolute(rel)) {
      throw new Error(`Workspace jail violation: '${targetPath}' resolves outside workspace root.`);
    }
    return realTarget;
  }
  let probe = candidate;
  const tail = [];
  while (!fs.existsSync(probe)) {
    const parent = path.dirname(probe);
    if (parent === probe) break;
    tail.unshift(path.basename(probe));
    probe = parent;
  }
  const fullNormalized = path.resolve(fs.realpathSync(probe), ...tail);
  const rel = path.relative(realJail, fullNormalized);
  if (rel.startsWith("..") || path.isAbsolute(rel)) {
    throw new Error(`Workspace jail violation: output path '${targetPath}' escapes workspace root.`);
  }
  return fullNormalized;
}

function escMd(s) {
  return String(s ?? "").replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
}

function buildMarkdownSummary(summary, results) {
  const lines = [];
  lines.push("## EU Battery Regulation (`Reg. (EU) 2023/1542`, Annex XIII) — Battery Passport CI Gate");
  lines.push("");
  lines.push(
    summary.allCompliant
      ? `> **ALL ${summary.totalSkus} SKU(s) PASS Annex XIII Validation** (${summary.art8_2031ReadySkus}/${summary.totalSkus} ready for Art. 8 2031 minimums · Manifest SHA-256: \`${summary.manifestSha256.slice(0, 16)}...\`).`
      : `> **NON-COMPLIANT BATTERY SKU(s) BLOCKED:** **${summary.failedSkus} of ${summary.totalSkus}** SKU(s) failed Annex XIII / Art. 8 validation.`
  );
  lines.push("");
  lines.push("| SKU Handle | Category | GTIN-14 | kWh | CFP Class | Art. 8 (2031) | Status | Digest / Errors |");
  lines.push("|---|---|---|---:|---|---|---|---|");
  for (const r of results) {
    const detail = r.compliant ? `\`${r.digest_sha256.slice(0, 12)}...\`` : escMd((r.errors || []).join("; "));
    lines.push(
      `| \`${escMd(r.handle)}\` | ${escMd(r.category)} | \`${escMd(r.gtin14)}\` | ${r.rated_capacity_kwh ?? "—"} | ${escMd(r.carbon_footprint_class || "—")} | ${r.art8 && r.art8.art8_2031_compliant ? "READY" : "BELOW_2031"} | **${r.compliant ? "PASS" : "FAIL"}** | ${detail} |`
    );
  }
  lines.push("");
  lines.push("_100% local zero-egress execution · Mandatory EU enforcement: 18 February 2027 · Technical validator, not legal advice (§ 2 RDG). Interactive zero-egress QR & Annex XIII generator: [liebreichsoftware.com/tools/eu-battery-passport-generator/](https://liebreichsoftware.com/tools/eu-battery-passport-generator/)_");
  return lines.join("\n") + "\n";
}

function writeGithubOutput(outputFile, kv) {
  if (!outputFile) return;
  const lines = Object.entries(kv).map(([k, v]) => `${k}=${String(v ?? "").replace(/\r?\n/g, " ")}`);
  fs.appendFileSync(outputFile, lines.join("\n") + "\n", "utf8");
}

function runBatteryAudit(options) {
  const jailRoot = options.workspaceRoot || process.env.GITHUB_WORKSPACE || process.cwd();
  const outputDirRaw = options.outputDir || "battery-passport-audit";
  const requireArt8_2031 = parseBool(options.requireArt8_2031, false);
  const resolverBaseUrl = options.resolverBaseUrl || "https://liebreichsoftware.com/apps/battery-passport";
  const writeSummary = parseBool(options.writeSummary, true);
  const githubOutputPath = options.githubOutputPath || process.env.GITHUB_OUTPUT || "";
  const githubSummaryPath = options.githubSummaryPath || process.env.GITHUB_STEP_SUMMARY || "";

  let records = options.records;
  let safeOutputDir;
  try {
    if (records === undefined) {
      const safeInput = resolveInsideJail(options.inputFile, jailRoot, true);
      const raw = fs.readFileSync(safeInput, "utf8");
      if (safeInput.toLowerCase().endsWith(".csv")) {
        records = engine.parseCsvRecords(raw);
      } else {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) records = parsed;
        else if (parsed && Array.isArray(parsed.passports)) records = parsed.passports;
        else if (parsed && typeof parsed === "object") records = [parsed];
        else records = [];
      }
    }
    safeOutputDir = resolveInsideJail(outputDirRaw, jailRoot, false);
  } catch (err) {
    return { exitCode: 2, error: err.message };
  }

  if (!Array.isArray(records) || records.length === 0) {
    return { exitCode: 2, error: "Input manifest contains zero battery SKU records." };
  }

  const results = records.map((rec) =>
    engine.validatePassportRecord(rec, { resolverBaseUrl, requireArt8_2031 })
  );

  const compliantSkus = results.filter((r) => r.compliant).length;
  const failedSkus = results.length - compliantSkus;
  const art8_2031ReadySkus = results.filter((r) => r.compliant && r.art8.art8_2031_compliant).length;
  const allCompliant = failedSkus === 0;

  const manifestPayload = {
    schema: "liebreich-eu-battery-passport-audit/v1",
    regulation: engine.EU_BATTERY_REGULATION,
    mandatoryDeadline: engine.EU_BATTERY_PASSPORT_DEADLINE,
    zeroEgress: true,
    requireArt8_2031,
    totalSkus: results.length,
    compliantSkus,
    failedSkus,
    art8_2031ReadySkus,
    allCompliant,
    results,
  };
  const jsonStr = JSON.stringify(manifestPayload, null, 2) + "\n";
  const manifestSha256 = crypto.createHash("sha256").update(jsonStr, "utf8").digest("hex");
  const summary = {
    totalSkus: results.length,
    compliantSkus,
    failedSkus,
    art8_2031ReadySkus,
    allCompliant,
    manifestSha256,
  };

  fs.mkdirSync(safeOutputDir, { recursive: true });
  const jsonPath = path.join(safeOutputDir, "validated-passports.json");
  const csvPath = path.join(safeOutputDir, "battery-passports.csv");
  const mdPath = path.join(safeOutputDir, "battery-passports-summary.md");

  const csvContent = engine.exportSafeCsv(results);
  const mdContent = buildMarkdownSummary(summary, results);
  fs.writeFileSync(jsonPath, JSON.stringify({ ...manifestPayload, manifestSha256 }, null, 2) + "\n", "utf8");
  fs.writeFileSync(csvPath, csvContent, "utf8");
  fs.writeFileSync(mdPath, mdContent, "utf8");

  const outputs = {
    "all-compliant": allCompliant ? "true" : "false",
    "total-skus": String(results.length),
    "compliant-skus": String(compliantSkus),
    "failed-skus": String(failedSkus),
    "art8-2031-ready-skus": String(art8_2031ReadySkus),
    "manifest-sha256": manifestSha256,
    "json-report-path": jsonPath,
    "csv-report-path": csvPath,
  };

  writeGithubOutput(githubOutputPath, outputs);
  if (writeSummary && githubSummaryPath) {
    fs.appendFileSync(githubSummaryPath, mdContent, "utf8");
  }

  return {
    exitCode: allCompliant ? 0 : 1,
    summary,
    results,
    outputs,
    jsonPath,
    csvPath,
    mdPath,
    markdown: mdContent,
  };
}

module.exports = {
  parseBool,
  resolveInsideJail,
  buildMarkdownSummary,
  runBatteryAudit,
};
