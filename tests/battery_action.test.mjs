import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

const engine = require(path.join(ROOT, "src", "battery-engine.js"));
const { runBatteryAudit } = require(path.join(ROOT, "src", "runner.js"));

function mkTmp(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test("1. GREEN: Compliant LMT + EV + Industrial >2 kWh manifest passes with Art. 8 2031 & SHA-256", () => {
  const ws = mkTmp("batt-pass-");
  fs.copyFileSync(path.join(ROOT, "examples", "compliant_lmt_ev_manifest.json"), path.join(ws, "manifest.json"));
  const ghOut = path.join(ws, "gh_out.txt");
  const ghSum = path.join(ws, "gh_sum.md");

  const res = runBatteryAudit({
    inputFile: "manifest.json",
    workspaceRoot: ws,
    outputDir: "out",
    requireArt8_2031: "true",
    githubOutputPath: ghOut,
    githubSummaryPath: ghSum,
  });

  assert.equal(res.exitCode, 0);
  assert.equal(res.summary.allCompliant, true);
  assert.equal(res.summary.totalSkus, 3);
  assert.equal(res.summary.compliantSkus, 3);
  assert.equal(res.summary.art8_2031ReadySkus, 3);
  assert.match(res.summary.manifestSha256, /^[0-9a-f]{64}$/);
  assert.equal(
    res.results[0].gs1_digital_link_uri,
    "https://liebreichsoftware.com/apps/battery-passport/01/04012345678901/21/LMT-2026-DE-0001"
  );
  assert.match(fs.readFileSync(ghOut, "utf8"), /all-compliant=true/);
  assert.ok(fs.readFileSync(ghSum, "utf8").includes("ALL 3 SKU(s) PASS Annex XIII Validation"));
  fs.rmSync(ws, { recursive: true, force: true });
});

test("2. RED: Invalid GS1 GTIN-14 Mod-10, physics mismatch, missing non-EU rep, and below-2031 Art. 8 fail (exitCode=1)", () => {
  const ws = mkTmp("batt-red-");
  fs.copyFileSync(path.join(ROOT, "examples", "invalid_gtin_and_recycled_manifest.json"), path.join(ws, "bad.json"));

  const res = runBatteryAudit({
    inputFile: "bad.json",
    workspaceRoot: ws,
    outputDir: "out",
    requireArt8_2031: "true",
  });

  assert.equal(res.exitCode, 1);
  assert.equal(res.summary.failedSkus, 2);
  const errs0 = res.results[0].errors.join(" | ");
  assert.match(errs0, /Mod-10 check digit/);
  assert.match(errs0, /Electrical physics mismatch/);
  assert.match(errs0, /eu_authorized_rep/);
  const errs1 = res.results[1].errors.join(" | ");
  assert.match(errs1, /Art\. 8 recycled content minimums/);
  fs.rmSync(ws, { recursive: true, force: true });
});

test("3. RED: INDUSTRIAL_GT_2KWH <= 2.0 kWh rejected (Art. 77(1))", () => {
  const r = engine.validatePassportRecord({
    handle: "small-ind",
    model_name: "Tiny Industrial Pack",
    gtin14: "04012345678901",
    serial_number: "IND-SMALL-01",
    category: "INDUSTRIAL_GT_2KWH",
    chemistry: "LFP",
    nominal_voltage_v: 48,
    rated_capacity_ah: 40,
    rated_capacity_kwh: 1.92,
    weight_kg: 18,
    carbon_footprint_kg_co2e_per_kwh: 50,
    carbon_footprint_class: "B",
    recycled_lithium_pct: 8,
    expected_cycle_life: 2000,
    manufacturer_name: "Example GmbH",
    manufacturer_eori: "DE12345678901",
    manufacturing_date: "2026-10-01",
    eu_doc_reference: "DOC-001",
  });
  assert.equal(r.compliant, false);
  assert.match(r.errors.join(" "), /strictly > 2\.0 kWh/);
});

test("4. GREEN: CSV manifest parsing + CWE-1236 formula neutralization in exported CSV", () => {
  const ws = mkTmp("batt-csv-");
  const csvIn = [
    "handle,model_name,gtin14,serial_number,category,chemistry,nominal_voltage_v,rated_capacity_ah,rated_capacity_kwh,weight_kg,carbon_footprint_kg_co2e_per_kwh,carbon_footprint_class,recycled_cobalt_pct,recycled_lead_pct,recycled_lithium_pct,recycled_nickel_pct,state_of_health_pct,expected_cycle_life,manufacturer_name,manufacturer_eori,eu_authorized_rep,manufacturing_date,eu_doc_reference",
    "cwe-lmt,\"=CMD|' /C calc'!A0\",04012345678901,SER-001,LMT,LFP,48,14,0.672,3.4,50,B,0,0,8,0,100,1200,Example GmbH,DE12345678901,,2026-11-01,EU-DOC-001",
  ].join("\n");
  fs.writeFileSync(path.join(ws, "skus.csv"), csvIn, "utf8");

  const res = runBatteryAudit({ inputFile: "skus.csv", workspaceRoot: ws, outputDir: "out" });
  assert.equal(res.exitCode, 0);
  const csvOut = fs.readFileSync(res.csvPath, "utf8");
  assert.ok(csvOut.includes("'=CMD|' /C calc'!A0"));
  assert.equal(/,=CMD\|/.test(csvOut), false);
  fs.rmSync(ws, { recursive: true, force: true });
});

test("5. RED: Workspace jail (fs.realpathSync) blocks .. traversal and symlink escapes (exitCode=2)", () => {
  const parent = mkTmp("batt-jail-");
  const ws = path.join(parent, "ws");
  fs.mkdirSync(ws);
  const outside = path.join(parent, "outside.json");
  fs.copyFileSync(path.join(ROOT, "examples", "compliant_lmt_ev_manifest.json"), outside);
  fs.symlinkSync(outside, path.join(ws, "link.json"));

  assert.equal(runBatteryAudit({ inputFile: "../outside.json", workspaceRoot: ws, outputDir: "out" }).exitCode, 2);
  assert.equal(runBatteryAudit({ inputFile: "link.json", workspaceRoot: ws, outputDir: "out" }).exitCode, 2);
  fs.copyFileSync(outside, path.join(ws, "ok.json"));
  assert.equal(runBatteryAudit({ inputFile: "ok.json", workspaceRoot: ws, outputDir: "../out" }).exitCode, 2);
  fs.rmSync(parent, { recursive: true, force: true });
});

test("6. GREEN: CLI end-to-end exit codes (compliant=0, invalid=1)", () => {
  const ws = mkTmp("batt-cli-");
  const cli = path.join(ROOT, "src", "cli.js");
  fs.copyFileSync(path.join(ROOT, "examples", "compliant_lmt_ev_manifest.json"), path.join(ws, "ok.json"));
  fs.copyFileSync(path.join(ROOT, "examples", "invalid_gtin_and_recycled_manifest.json"), path.join(ws, "bad.json"));

  const outOk = execFileSync(process.execPath, [
    cli, "--input", "ok.json", "--workspace", ws, "--output-dir", "out-ok", "--require-art8-2031", "true",
  ], { encoding: "utf8" });
  assert.ok(outOk.includes("ALL 3 SKU(s) PASS"));

  let rc = 0;
  try {
    execFileSync(process.execPath, [
      cli, "--input", "bad.json", "--workspace", ws, "--output-dir", "out-bad", "--require-art8-2031", "true",
    ], { encoding: "utf8", stdio: "pipe" });
  } catch (err) {
    rc = err.status;
  }
  assert.equal(rc, 1);
  fs.rmSync(ws, { recursive: true, force: true });
});

test("7. RED -> GREEN: Zero-egress static audit (0 network APIs in src/)", () => {
  const srcDir = path.join(ROOT, "src");
  for (const f of fs.readdirSync(srcDir)) {
    const code = fs.readFileSync(path.join(srcDir, f), "utf8");
    for (const bad of [/\bfetch\s*\(/, /node:https?/, /require\(["']https?["']\)/, /XMLHttpRequest/, /net\.connect/]) {
      assert.equal(bad.test(code), false, `Forbidden network primitive ${bad} in src/${f}`);
    }
  }
  assert.equal(engine.computeGtin14CheckDigit("0401234567890"), "1");
});
