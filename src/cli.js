#!/usr/bin/env node
"use strict";

const { runBatteryAudit } = require("./runner.js");

function parseArgs(argv) {
  const args = {
    inputFile: "",
    outputDir: "battery-passport-audit",
    requireArt8_2031: "false",
    resolverBaseUrl: "https://liebreichsoftware.com/apps/battery-passport",
    workspaceRoot: process.cwd(),
    help: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === "--help" || a === "-h") args.help = true;
    else if (a === "--input" || a === "-i") args.inputFile = argv[++i] || "";
    else if (a === "--output-dir" || a === "-o") args.outputDir = argv[++i] || "battery-passport-audit";
    else if (a === "--require-art8-2031") args.requireArt8_2031 = argv[++i] || "true";
    else if (a === "--resolver-base-url") args.resolverBaseUrl = argv[++i] || args.resolverBaseUrl;
    else if (a === "--workspace") args.workspaceRoot = argv[++i] || process.cwd();
    else if (!a.startsWith("-") && !args.inputFile) args.inputFile = a;
  }
  return args;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help || !args.inputFile) {
    console.log(
      [
        "eu-battery-passport-audit — Zero-Egress EU Battery Regulation (EU) 2023/1542 Annex XIII CLI",
        "",
        "Usage:",
        "  eu-battery-passport-audit --input <manifest.json|csv> [--output-dir <dir>] [--require-art8-2031 true|false]",
        "",
        "Exit codes: 0 = all SKUs compliant, 1 = non-compliant SKU(s) detected, 2 = invalid file/JSON/jail error.",
      ].join("\n")
    );
    process.exit(args.help ? 0 : 2);
  }

  const outcome = runBatteryAudit({
    inputFile: args.inputFile,
    outputDir: args.outputDir,
    requireArt8_2031: args.requireArt8_2031,
    resolverBaseUrl: args.resolverBaseUrl,
    writeSummary: false,
    workspaceRoot: args.workspaceRoot,
  });

  if (outcome.error) {
    console.error(`ERROR: ${outcome.error}`);
    process.exit(outcome.exitCode || 2);
  }

  process.stdout.write(outcome.markdown);
  process.exit(outcome.exitCode);
}

main();
