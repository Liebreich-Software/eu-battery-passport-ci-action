"use strict";

const { runBatteryAudit } = require("./runner.js");

function getInput(name, fallback = "") {
  const k1 = "INPUT_" + name.replace(/ /g, "_").toUpperCase();
  const k2 = "INPUT_" + name.replace(/[- ]/g, "_").toUpperCase();
  if (process.env[k1] !== undefined && process.env[k1] !== "") return process.env[k1].trim();
  if (process.env[k2] !== undefined && process.env[k2] !== "") return process.env[k2].trim();
  return fallback;
}

function main() {
  const outcome = runBatteryAudit({
    inputFile: getInput("input-file"),
    outputDir: getInput("output-dir", "battery-passport-audit"),
    requireArt8_2031: getInput("require-art8-2031", "false"),
    resolverBaseUrl: getInput("resolver-base-url", "https://liebreichsoftware.com/apps/battery-passport"),
    writeSummary: getInput("write-summary", "true"),
  });

  if (outcome.error) {
    console.error(`::error::${outcome.error}`);
    process.exit(outcome.exitCode || 2);
  }

  const s = outcome.summary;
  console.log(
    `EU Battery Passport Annex XIII Audit: compliant=${s.compliantSkus}/${s.totalSkus}, ` +
      `failed=${s.failedSkus}, art8_2031_ready=${s.art8_2031ReadySkus}, sha256=${s.manifestSha256}`
  );
  if (outcome.exitCode !== 0) {
    console.error(`::error::EU Battery Regulation (EU) 2023/1542 CI Gate failed: ${s.failedSkus} non-compliant SKU(s).`);
    process.exit(outcome.exitCode);
  }
}

main();
