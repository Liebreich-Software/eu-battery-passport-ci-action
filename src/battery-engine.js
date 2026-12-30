"use strict";

const crypto = require("node:crypto");

const EU_BATTERY_REGULATION = "Regulation (EU) 2023/1542";
const EU_BATTERY_PASSPORT_DEADLINE = "2027-02-18";
const SCHEMA_VERSION = "1.0.0";

const EU_27_COUNTRIES = new Set([
  "AT", "BE", "BG", "HR", "CY", "CZ", "DK", "EE", "FI", "FR", "DE", "GR",
  "HU", "IE", "IT", "LV", "LT", "LU", "MT", "NL", "PL", "PT", "RO", "SK",
  "SI", "ES", "SE",
]);

const ART8_MIN_2031 = { cobalt: 16.0, lead: 85.0, lithium: 6.0, nickel: 6.0 };
const ART8_MIN_2036 = { cobalt: 26.0, lead: 85.0, lithium: 12.0, nickel: 15.0 };
const VALID_CATEGORIES = new Set(["LMT", "EV", "INDUSTRIAL_GT_2KWH"]);
const VALID_CFP_CLASSES = new Set(["A", "B", "C", "D", "E"]);

const HANDLE_RE = /^[a-z0-9][a-z0-9-]{1,95}$/;
const GTIN14_RE = /^\d{14}$/;
const SERIAL_RE = /^[A-Za-z0-9._-]{3,40}$/;
const EORI_RE = /^[A-Z]{2}[A-Z0-9]{5,17}$/;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function computeGtin14CheckDigit(body13) {
  if (typeof body13 !== "string" || !/^\d{13}$/.test(body13)) {
    throw new Error("GTIN-14 prefix must be exactly 13 ASCII digits.");
  }
  let total = 0;
  for (let i = 0; i < 13; i += 1) {
    const d = body13.charCodeAt(i) - 48;
    total += i % 2 === 0 ? d * 3 : d;
  }
  return String((10 - (total % 10)) % 10);
}

function validateGtin14(gtin14) {
  const clean = String(gtin14 || "").trim();
  if (!GTIN14_RE.test(clean)) {
    return { ok: false, reason: "GTIN-14 must be exactly 14 numeric digits." };
  }
  const expected = computeGtin14CheckDigit(clean.slice(0, 13));
  if (clean[13] !== expected) {
    return { ok: false, reason: `Invalid GS1 GTIN-14 Mod-10 check digit (got ${clean[13]}, expected ${expected}).` };
  }
  return { ok: true, reason: `Valid GS1 GTIN-14 Mod-10 check digit (${expected}).` };
}

function buildGs1DigitalLink(gtin14, serialNumber, resolverBaseUrl = "https://liebreichsoftware.com/apps/battery-passport") {
  const chk = validateGtin14(gtin14);
  if (!chk.ok) throw new Error(chk.reason);
  const serial = String(serialNumber || "").trim();
  if (!SERIAL_RE.test(serial) || serial.includes("..")) {
    throw new Error("serial_number must match ^[A-Za-z0-9._-]{3,40}$ without '..'.");
  }
  const url = new URL(resolverBaseUrl.trim());
  if (url.protocol !== "https:" || !url.hostname || url.username || url.password || url.search || url.hash) {
    throw new Error("resolver_base_url must be a clean HTTPS origin/path.");
  }
  const base = resolverBaseUrl.trim().replace(/\/+$/, "");
  return `${base}/01/${String(gtin14).trim()}/21/${encodeURIComponent(serial)}`;
}

function activeMetalsForChemistry(chemistry) {
  const u = String(chemistry || "").toUpperCase();
  const active = new Set();
  if (/(NMC|NCA|LCO|COBALT|\bCO\b)/.test(u)) active.add("cobalt");
  if (/(NMC|NCA|NICKEL|NIMH|NICD|\bNI\b)/.test(u)) active.add("nickel");
  if (/(PB|LEAD|SLA|AGM|VRLA)/.test(u)) active.add("lead");
  if (/(LFP|NMC|NCA|LCO|LMO|LTO|LI-|LI |LITHIUM|LIION|LIFEPO4)/.test(u)) active.add("lithium");
  if (active.size === 0) active.add("lithium");
  return active;
}

function evaluateArt8RecycledContent(chemistry, pcts) {
  const actuals = {
    cobalt: Number(Number(pcts.cobalt || 0).toFixed(2)),
    lead: Number(Number(pcts.lead || 0).toFixed(2)),
    lithium: Number(Number(pcts.lithium || 0).toFixed(2)),
    nickel: Number(Number(pcts.nickel || 0).toFixed(2)),
  };
  const applicable = activeMetalsForChemistry(chemistry);
  const metals = {};
  let meets2031All = true;
  let meets2036All = true;
  for (const metal of ["cobalt", "lead", "lithium", "nickel"]) {
    const isApp = applicable.has(metal);
    const actual = actuals[metal];
    const m31 = !isApp || actual >= ART8_MIN_2031[metal];
    const m36 = !isApp || actual >= ART8_MIN_2036[metal];
    if (!m31) meets2031All = false;
    if (!m36) meets2036All = false;
    metals[metal] = {
      applicable: isApp,
      actual_pct: actual,
      min_2031_pct: ART8_MIN_2031[metal],
      min_2036_pct: ART8_MIN_2036[metal],
      meets_2031: m31,
      meets_2036: m36,
    };
  }
  return {
    applicable_metals: [...applicable].sort(),
    art8_2031_compliant: meets2031All,
    art8_2036_compliant: meets2036All,
    metals,
  };
}

function canonicalJson(obj) {
  if (obj === null || typeof obj !== "object") return JSON.stringify(obj);
  if (Array.isArray(obj)) return "[" + obj.map(canonicalJson).join(",") + "]";
  const keys = Object.keys(obj).sort();
  return "{" + keys.map((k) => JSON.stringify(k) + ":" + canonicalJson(obj[k])).join(",") + "}";
}

function isValidIsoDate(str) {
  if (!ISO_DATE_RE.test(str)) return false;
  const [y, m, d] = str.split("-").map((x) => parseInt(x, 10));
  if (y < 2000 || y > 2040 || m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function numField(raw, defaultVal = NaN) {
  if (raw === undefined || raw === null || String(raw).trim() === "") return defaultVal;
  const n = Number(String(raw).trim());
  return Number.isFinite(n) ? n : NaN;
}

function validatePassportRecord(raw, opts = {}) {
  const resolverBaseUrl = opts.resolverBaseUrl || "https://liebreichsoftware.com/apps/battery-passport";
  const requireArt8_2031 = Boolean(opts.requireArt8_2031);
  const errors = [];
  const warnings = [];

  const handle = String(raw.handle || "").trim().toLowerCase();
  if (!HANDLE_RE.test(handle) || handle.endsWith("-")) {
    errors.push("handle must match ^[a-z0-9][a-z0-9-]{1,95}$ and not end with '-'.");
  }
  const modelName = String(raw.model_name || "").trim();
  if (modelName.length < 3 || modelName.length > 160) errors.push("model_name must be 3..160 chars.");

  const gtin14 = String(raw.gtin14 || "").trim();
  const gtinCheck = validateGtin14(gtin14);
  if (!gtinCheck.ok) errors.push(gtinCheck.reason);

  const serialNumber = String(raw.serial_number || "").trim();
  if (!SERIAL_RE.test(serialNumber) || serialNumber.includes("..")) {
    errors.push("serial_number must match ^[A-Za-z0-9._-]{3,40}$ without '..'.");
  }

  const category = String(raw.category || "").trim().toUpperCase();
  if (!VALID_CATEGORIES.has(category)) {
    errors.push("category must be one of LMT, EV, INDUSTRIAL_GT_2KWH.");
  }

  const chemistry = String(raw.chemistry || "").trim();
  if (chemistry.length < 2 || chemistry.length > 64) errors.push("chemistry must be 2..64 chars.");

  const nominalVoltageV = numField(raw.nominal_voltage_v);
  const ratedCapacityAh = numField(raw.rated_capacity_ah);
  const ratedCapacityKwh = numField(raw.rated_capacity_kwh);
  const weightKg = numField(raw.weight_kg);
  const cfpKgPerKwh = numField(raw.carbon_footprint_kg_co2e_per_kwh);
  const cfpClass = String(raw.carbon_footprint_class || "").trim().toUpperCase();

  if (!(nominalVoltageV > 0 && nominalVoltageV <= 2000)) errors.push("nominal_voltage_v must be in (0, 2000].");
  if (!(ratedCapacityAh > 0 && ratedCapacityAh <= 100000)) errors.push("rated_capacity_ah must be in (0, 100000].");
  if (!(ratedCapacityKwh > 0 && ratedCapacityKwh <= 10000)) errors.push("rated_capacity_kwh must be in (0, 10000].");
  if (!(weightKg > 0 && weightKg <= 10000)) errors.push("weight_kg must be in (0, 10000].");
  if (!(cfpKgPerKwh > 0 && cfpKgPerKwh <= 500)) errors.push("carbon_footprint_kg_co2e_per_kwh must be in (0, 500].");
  if (!VALID_CFP_CLASSES.has(cfpClass)) errors.push("carbon_footprint_class must be A, B, C, D, or E.");

  if (category === "INDUSTRIAL_GT_2KWH" && Number.isFinite(ratedCapacityKwh) && ratedCapacityKwh <= 2.0) {
    errors.push("INDUSTRIAL_GT_2KWH requires rated_capacity_kwh strictly > 2.0 kWh (Art. 77(1)).");
  }

  if (Number.isFinite(nominalVoltageV) && Number.isFinite(ratedCapacityAh) && Number.isFinite(ratedCapacityKwh)) {
    const expectedKwh = (nominalVoltageV * ratedCapacityAh) / 1000.0;
    const relDiff = Math.abs(expectedKwh - ratedCapacityKwh) / Math.max(expectedKwh, 0.001);
    if (relDiff > 0.15) {
      errors.push(
        `Electrical physics mismatch: ${nominalVoltageV}V * ${ratedCapacityAh}Ah = ${expectedKwh.toFixed(3)} kWh vs declared ${ratedCapacityKwh.toFixed(3)} kWh (>15% drift).`
      );
    }
  }

  const rCo = numField(raw.recycled_cobalt_pct, 0);
  const rPb = numField(raw.recycled_lead_pct, 0);
  const rLi = numField(raw.recycled_lithium_pct, 0);
  const rNi = numField(raw.recycled_nickel_pct, 0);
  for (const [label, v] of [["recycled_cobalt_pct", rCo], ["recycled_lead_pct", rPb], ["recycled_lithium_pct", rLi], ["recycled_nickel_pct", rNi]]) {
    if (!(v >= 0 && v <= 100)) errors.push(`${label} must be in [0, 100].`);
  }

  const soh = numField(raw.state_of_health_pct, 100);
  if (!(soh >= 0 && soh <= 100)) errors.push("state_of_health_pct must be in [0, 100].");

  const cycles = parseInt(String(raw.expected_cycle_life ?? ""), 10);
  if (!Number.isInteger(cycles) || cycles < 100 || cycles > 50000) {
    errors.push("expected_cycle_life must be an integer in [100, 50000].");
  }

  const mfgName = String(raw.manufacturer_name || "").trim();
  if (mfgName.length < 2 || mfgName.length > 160) errors.push("manufacturer_name must be 2..160 chars.");

  const mfgEori = String(raw.manufacturer_eori || "").trim().toUpperCase();
  if (!EORI_RE.test(mfgEori)) {
    errors.push("manufacturer_eori must match ^[A-Z]{2}[A-Z0-9]{5,17}$.");
  }
  const euRep = String(raw.eu_authorized_rep || "").trim();
  if (EORI_RE.test(mfgEori) && !EU_27_COUNTRIES.has(mfgEori.slice(0, 2)) && euRep.length < 4) {
    errors.push(`Non-EU manufacturer EORI (${mfgEori}) requires eu_authorized_rep (>= 4 chars, Art. 38/41).`);
  }

  const mfgDate = String(raw.manufacturing_date || "").trim();
  if (!isValidIsoDate(mfgDate)) errors.push("manufacturing_date must be a valid ISO YYYY-MM-DD date (2000..2040).");

  const euDoc = String(raw.eu_doc_reference || "").trim();
  if (euDoc.length < 4 || euDoc.length > 120) errors.push("eu_doc_reference must be 4..120 chars.");

  const art8 = evaluateArt8RecycledContent(chemistry, { cobalt: rCo, lead: rPb, lithium: rLi, nickel: rNi });
  if (!art8.art8_2031_compliant) {
    const msg = `Below Aug 18, 2031 Art. 8 recycled content minimums for ${art8.applicable_metals.join("/")}.`;
    if (requireArt8_2031) errors.push(msg);
    else warnings.push(msg);
  } else if (!art8.art8_2036_compliant) {
    warnings.push("Meets 2031 Art. 8 minimums; ramp recycled feedstock for Aug 18, 2036 targets.");
  }

  if (errors.length > 0) {
    return {
      compliant: false,
      handle: handle || "(missing)",
      model_name: modelName || "(missing)",
      gtin14,
      serial_number: serialNumber,
      category,
      art8,
      errors,
      warnings,
      gs1_digital_link_uri: "",
      digest_sha256: "",
      canonical_payload: null,
    };
  }

  const gs1Uri = buildGs1DigitalLink(gtin14, serialNumber, resolverBaseUrl);
  const canonicalPayload = {
    schemaVersion: SCHEMA_VERSION,
    regulation: EU_BATTERY_REGULATION,
    mandatoryDeadline: EU_BATTERY_PASSPORT_DEADLINE,
    handle,
    gs1DigitalLink: gs1Uri,
    identifiers: { gtin14, serialNumber },
    modelName,
    category,
    chemistry,
    electrical: {
      nominalVoltageV: Number(nominalVoltageV.toFixed(3)),
      ratedCapacityAh: Number(ratedCapacityAh.toFixed(3)),
      ratedCapacityKwh: Number(ratedCapacityKwh.toFixed(4)),
      weightKg: Number(weightKg.toFixed(3)),
    },
    carbonFootprint: {
      kgCo2ePerKwh: Number(cfpKgPerKwh.toFixed(3)),
      performanceClass: cfpClass,
    },
    recycledContentPct: {
      cobalt: Number(rCo.toFixed(2)),
      lead: Number(rPb.toFixed(2)),
      lithium: Number(rLi.toFixed(2)),
      nickel: Number(rNi.toFixed(2)),
    },
    durability: {
      stateOfHealthPct: Number(soh.toFixed(2)),
      expectedCycleLife: cycles,
    },
    economicOperator: {
      manufacturerName: mfgName,
      manufacturerEori: mfgEori,
      euAuthorizedRep: euRep,
      manufacturingDate: mfgDate,
      euDocReference: euDoc,
    },
  };
  const digestSha256 = crypto.createHash("sha256").update(canonicalJson(canonicalPayload), "utf8").digest("hex");

  return {
    compliant: true,
    handle,
    model_name: modelName,
    gtin14,
    serial_number: serialNumber,
    category,
    chemistry,
    nominal_voltage_v: nominalVoltageV,
    rated_capacity_ah: ratedCapacityAh,
    rated_capacity_kwh: ratedCapacityKwh,
    weight_kg: weightKg,
    carbon_footprint_kg_co2e_per_kwh: cfpKgPerKwh,
    carbon_footprint_class: cfpClass,
    recycled_cobalt_pct: rCo,
    recycled_lead_pct: rPb,
    recycled_lithium_pct: rLi,
    recycled_nickel_pct: rNi,
    art8,
    state_of_health_pct: soh,
    expected_cycle_life: cycles,
    manufacturer_name: mfgName,
    manufacturer_eori: mfgEori,
    eu_authorized_rep: euRep,
    manufacturing_date: mfgDate,
    eu_doc_reference: euDoc,
    gs1_digital_link_uri: gs1Uri,
    digest_sha256: digestSha256,
    canonical_payload: canonicalPayload,
    errors: [],
    warnings,
  };
}

function sanitizeCsvCell(val) {
  const s = val === null || val === undefined ? "" : String(val).replace(/\x00/g, "").replace(/\r?\n/g, " ");
  const trimmed = s.replace(/^[\x00-\x20]+/, "");
  const safe = /^[=+\-@\t\r|]/.test(s) || /^[=+\-@|]/.test(trimmed) ? "'" + s : s;
  if (/[",\r\n]/.test(safe)) return '"' + safe.replace(/"/g, '""') + '"';
  return safe;
}

function parseCsvRecords(text) {
  const clean = String(text || "").replace(/^\uFEFF/, "").trim();
  if (!clean) return [];
  const firstLine = clean.split(/\r?\n/)[0] || "";
  const sep = firstLine.split(";").length > firstLine.split(",").length ? ";" : ",";
  const rows = [];
  let cur = [];
  let field = "";
  let inQuotes = false;
  for (let i = 0; i < clean.length; i += 1) {
    const ch = clean[i];
    if (inQuotes) {
      if (ch === '"' && clean[i + 1] === '"') { field += '"'; i += 1; }
      else if (ch === '"') inQuotes = false;
      else field += ch;
    } else if (ch === '"') inQuotes = true;
    else if (ch === sep) { cur.push(field.trim()); field = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && clean[i + 1] === "\n") i += 1;
      cur.push(field.trim());
      if (cur.some((c) => c !== "")) rows.push(cur);
      cur = []; field = "";
    } else field += ch;
  }
  cur.push(field.trim());
  if (cur.some((c) => c !== "")) rows.push(cur);
  if (rows.length < 2) return [];
  const headers = rows[0].map((h) => h.trim().toLowerCase());
  return rows.slice(1).map((cells) => {
    const obj = {};
    headers.forEach((h, idx) => { obj[h] = cells[idx] ?? ""; });
    return obj;
  });
}

function exportSafeCsv(results) {
  const cols = [
    "handle", "model_name", "gtin14", "serial_number", "category", "chemistry",
    "rated_capacity_kwh", "carbon_footprint_kg_co2e_per_kwh", "carbon_footprint_class",
    "art8_2031_compliant", "art8_2036_compliant", "manufacturer_eori",
    "compliant", "gs1_digital_link_uri", "digest_sha256", "errors",
  ];
  const lines = [cols.join(",")];
  for (const r of results) {
    lines.push([
      r.handle,
      r.model_name,
      r.gtin14,
      r.serial_number,
      r.category,
      r.chemistry || "",
      r.rated_capacity_kwh ?? "",
      r.carbon_footprint_kg_co2e_per_kwh ?? "",
      r.carbon_footprint_class || "",
      r.art8 ? (r.art8.art8_2031_compliant ? "true" : "false") : "false",
      r.art8 ? (r.art8.art8_2036_compliant ? "true" : "false") : "false",
      r.manufacturer_eori || "",
      r.compliant ? "PASS" : "FAIL",
      r.gs1_digital_link_uri || "",
      r.digest_sha256 || "",
      (r.errors || []).join(" | "),
    ].map(sanitizeCsvCell).join(","));
  }
  return lines.join("\n") + "\n";
}

module.exports = {
  EU_BATTERY_REGULATION,
  EU_BATTERY_PASSPORT_DEADLINE,
  ART8_MIN_2031,
  ART8_MIN_2036,
  computeGtin14CheckDigit,
  validateGtin14,
  buildGs1DigitalLink,
  evaluateArt8RecycledContent,
  validatePassportRecord,
  sanitizeCsvCell,
  parseCsvRecords,
  exportSafeCsv,
};
