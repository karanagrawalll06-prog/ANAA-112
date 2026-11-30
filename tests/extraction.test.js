const test = require("node:test");
const assert = require("node:assert");
const { loadVocab, extractFacts } = require("../server/lib/extraction");
const { evaluateTriage } = require("../server/lib/triage");

const vocab = loadVocab();
const ACCEPT = "Andheri flyover pe accident ho gaya, do log hain, ek behosh hai aur saans nahi le raha.";

test("acceptance sentence extracts the expected facts", () => {
  const f = extractFacts(ACCEPT, vocab);
  assert.strictEqual(f.incidentType, "road accident");
  assert.strictEqual(f.victim.value, 2);
  assert.strictEqual(f.breathing.value, "not breathing");
  assert.ok(f.location.value.toLowerCase().includes("andheri flyover"));
});

test("not breathing triggers Priority 1 advanced life support", () => {
  const f = extractFacts(ACCEPT, vocab);
  const t = evaluateTriage(f);
  assert.strictEqual(t.priority, 1);
  assert.ok(t.ambulance.includes("ALS"));
  assert.ok(t.rule.toLowerCase().includes("not breathing"));
});

test('"char log" is ambiguous between 4 and 2, so no count is filled', () => {
  const f = extractFacts("char log ghayal hain", vocab);
  assert.strictEqual(f.victim.value, null);
  assert.deepStrictEqual((f.victim.options || []).slice().sort(), [2, 4]);
});

test("stable fall is Priority 2 basic ambulance", () => {
  const f = extractFacts("mera baap gir gaya, hosh me hai, saans le raha hai", vocab);
  const t = evaluateTriage(f);
  assert.strictEqual(f.incidentType, "fall");
  assert.strictEqual(t.priority, 2);
  assert.ok(t.ambulance.includes("BLS"));
});

test("labour pain is Priority 1 maternity/neonatal note", () => {
  const f = extractFacts("meri patni ko labour pain ho raha hai", vocab);
  const t = evaluateTriage(f);
  assert.strictEqual(t.priority, 1);
  assert.ok((t.ambulance + " " + t.note).toLowerCase().includes("maternity"));
});

test("unclear text falls back to Priority 3", () => {
  const f = extractFacts("hello, can you hear me", vocab);
  const t = evaluateTriage(f);
  assert.strictEqual(t.priority, 3);
});

test("fire suggests Fire Service", () => {
  const f = extractFacts("ghar mein aag lag gayi hai", vocab);
  const t = evaluateTriage(f);
  assert.strictEqual(f.incidentType, "fire");
  assert.ok(t.ambulance.toLowerCase().includes("fire"));
});

test("Devanagari speech (browser STT output) is understood", () => {
  const f = extractFacts("गोटा में एक्सीडेंट हुआ है ट्रक ने गाड़ी को ठोक दिया चार लोग", vocab);
  assert.strictEqual(f.incidentType, "road accident");
  assert.strictEqual(f.victim.value, 4);
  assert.strictEqual(evaluateTriage(f).priority, 1); // 3+ victims
});

test("Devanagari not-breathing and bleeding are recognised", () => {
  const f = extractFacts("दो लोग घायल हैं एक बेहोश है और सांस नहीं ले रहा। ड्राइवर का सर फटा है", vocab);
  assert.strictEqual(f.breathing.value, "not breathing");
  assert.ok(f.conditions.includes("unconscious"));
  assert.ok(f.conditions.includes("severe bleeding"));
  assert.strictEqual(evaluateTriage(f).priority, 1);
});

test("Tamil and Bengali native script are recognised", () => {
  const ta = extractFacts("நாலு பேர் விபத்து, ஒருவர் மூச்சு விடவில்லை", vocab);
  assert.strictEqual(ta.incidentType, "road accident");
  assert.strictEqual(ta.victim.value, 4);
  assert.strictEqual(ta.breathing.value, "not breathing");
  const bn = extractFacts("অ্যাক্সিডেন্ট, চার জন, শ্বাস নিচ্ছে না", vocab);
  assert.strictEqual(bn.incidentType, "road accident");
  assert.strictEqual(bn.victim.value, 4);
  assert.strictEqual(bn.breathing.value, "not breathing");
});
