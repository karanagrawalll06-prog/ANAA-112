// Triage: plain code reading /rules/triage.json. Never AI.
const fs = require("fs");
const path = require("path");
const RULES_PATH = path.join(__dirname, "..", "..", "rules", "triage.json");

let RULES = null; // read once; triage.json is static at runtime
function loadRules() {
  return RULES || (RULES = JSON.parse(fs.readFileSync(RULES_PATH, "utf8")).rules);
}

function evaluateTriage(facts) {
  const f = facts.flags || {};
  const victims = facts.victim && facts.victim.value;
  const itype = (facts.incidentType || "").toLowerCase();
  const has = (k) => !!f[k];

  if (has("not_breathing") || has("unconscious") || has("severe_bleeding") || has("seizure") || (has("heart_attack") && has("chest_pain"))) {
    const rule = ruleById("R1-critical");
    const triggers = [];
    if (has("not_breathing")) triggers.push("not breathing");
    if (has("unconscious")) triggers.push("unconscious");
    if (has("severe_bleeding")) triggers.push("severe bleeding");
    if (has("seizure")) triggers.push("active seizure");
    if (has("heart_attack") && has("chest_pain")) triggers.push("heart attack with chest pain");
    const label = (triggers.length ? triggers.join(" + ") : "critical sign") + " = Priority 1";
    return { priority: 1, ambulance: "ALS (Advanced life support)", rule: "Rule: " + label, note: rule.note, fired: rule.id };
  }
  if (has("labour_pain")) {
    const rule = ruleById("R2-labour");
    return { priority: 1, ambulance: "ALS (Advanced, maternity or neonatal capable)", rule: "Rule: " + rule.label, note: rule.note, fired: rule.id };
  }
  if (has("infant_breathing_trouble")) {
    const rule = ruleById("R3-infant");
    return { priority: 1, ambulance: "ALS (Advanced, maternity or neonatal capable)", rule: "Rule: " + rule.label, note: rule.note, fired: rule.id };
  }
  if ((itype.includes("accident") || itype.includes("road")) && victims >= 3) {
    const rule = ruleById("R4-mass-casualty");
    return { priority: 1, ambulance: "2 x ALS ambulances", rule: "Rule: " + rule.label, note: rule.note, fired: rule.id };
  }
  if ((itype === "fall" || itype === "burn") && has("breathing_ok")) {
    const rule = ruleById("R5-fall-burn-stable");
    return { priority: 2, ambulance: "BLS (Basic ambulance)", rule: "Rule: " + rule.label, note: rule.note, fired: rule.id };
  }
  if (itype === "fire") {
    const rule = ruleById("R6-fire");
    return { priority: 2, ambulance: "BLS + Fire Service", rule: "Rule: " + rule.label, note: rule.note, fired: rule.id };
  }
  if (itype === "assault") {
    const rule = ruleById("R7-assault");
    return { priority: 2, ambulance: "BLS + Police", rule: "Rule: " + rule.label, note: rule.note, fired: rule.id };
  }
  // Partial info: road accident / cardiac with no critical flag -> P2; else P3.
  if (itype === "road accident" || itype === "cardiac") {
    return { priority: 2, ambulance: itype === "cardiac" ? "ALS (Advanced life support)" : "BLS (Basic ambulance)", rule: "Rule: " + itype + " without critical signs = Priority 2", note: "Confirm breathing before dispatch.", fired: "R-partial" };
  }
  const rule = ruleById("R8-default");
  return { priority: 3, ambulance: "To be decided", rule: "Rule: " + rule.label, note: rule.note, fired: rule.id };
}

function ruleById(id) {
  const rules = loadRules();
  return rules.find((r) => r.id === id) || { label: id, note: "" };
}

module.exports = { evaluateTriage, loadRules };
