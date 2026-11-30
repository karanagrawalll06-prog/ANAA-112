// Local keyword extractor — no AI, no network, no keys. Reads /data/vocab.json.
const fs = require("fs");
const path = require("path");

const VOCAB_PATH = path.join(__dirname, "..", "..", "data", "vocab.json");

// Parsed once: vocab.json ships inside the image and is read-only at runtime.
let VOCAB = null;
function loadVocab() {
  if (VOCAB) return VOCAB;
  try {
    return (VOCAB = JSON.parse(fs.readFileSync(VOCAB_PATH, "utf8")));
  } catch (e) {
    return { concepts: {}, incident_types: {}, numbers: {}, location_cues: { postpositions: [], landmarks: [] } };
  }
}

function norm(s) {
  return (s || "").toLowerCase();
}

// Lookup sets and number regexes depend only on the vocab, so build them once per vocab.
const derivedCache = new WeakMap();
function derived(vocab) {
  let d = derivedCache.get(vocab);
  if (d) return d;
  const allPhrases = new Set();
  Object.values(vocab.concepts || {}).forEach((c) => (c.phrases || []).forEach((p) => p.split(/\s+/).forEach((w) => allPhrases.add(norm(w)))));
  Object.values(vocab.incident_types || {}).forEach((arr) => arr.forEach((p) => p.split(/\s+/).forEach((w) => allPhrases.add(norm(w)))));
  const numWords = new Set();
  Object.values(vocab.numbers || {}).forEach((arr) => arr.forEach((w) => numWords.add(norm(w))));
  const markers = new Set((vocab.low_confidence_markers || []).map(norm));
  const numRes = [];
  for (const [num, words] of Object.entries(vocab.numbers || {})) {
    for (const w of words) {
      if (/^\d+$/.test(w)) continue; // digits are handled separately
      numRes.push({ value: parseInt(num, 10), token: w, re: new RegExp(`(^|[^\\p{L}\\p{M}\\p{N}])${escapeRe(norm(w))}([^\\p{L}\\p{M}\\p{N}]|$)`, "u") });
    }
  }
  d = { allPhrases, numWords, markers, numRes };
  derivedCache.set(vocab, d);
  return d;
}

// Split into word tokens with a naive confidence: words matching vocab exactly get
// higher confidence; very short/unusual tokens get lower. Deterministic, explainable.
function scoreWords(text, vocab) {
  const raw = String(text || "").split(/\s+/).filter(Boolean);
  const { allPhrases, numWords, markers } = derived(vocab);
  const native = /[\u0900-\u097F\u0A80-\u0AFF\u0A00-\u0A7F\u0980-\u09FF\u0B80-\u0BFF]/;
  return raw.map((w) => {
    const lw = norm(w.replace(/[.,!?;:()"']/g, ""));
    let conf = 0.8;
    if (markers.has(lw)) conf = 0.5;                 // explicit uncertainty words
    else if (allPhrases.has(lw) || numWords.has(lw)) conf = 0.95;
    else if (/^\d+$/.test(lw)) conf = 0.9;
    else if (native.test(lw)) conf = lw.length <= 1 ? 0.65 : 0.86;
    else if (lw.length <= 2) conf = 0.68;
    else if (lw.length > 14) conf = 0.68;
    return { w, conf: Math.round(conf * 100) / 100, doubtful: conf < 0.6 };
  });
}

function hasAny(hay, phrases) {
  const h = norm(hay);
  const hits = [];
  for (const p of phrases || []) {
    if (h.includes(norm(p))) hits.push(p);
  }
  return hits;
}

function detectNumbers(text, vocab) {
  const h = " " + norm(text) + " ";
  const found = [];
  // digits first
  const digitRe = /\b(\d{1,2})\b/g;
  let m;
  while ((m = digitRe.exec(h))) {
    const n = parseInt(m[1], 10);
    if (n >= 1 && n <= 30) found.push({ value: n, token: m[1], conf: 0.9 });
  }
  for (const { value, token: w, re } of derived(vocab).numRes) {
    if (re.test(h)) {
      const conf = norm(w) === "do" || norm(w) === "char" || norm(w) === "chaar" ? 0.65 : 0.85;
      found.push({ value, token: w, conf });
    }
  }
  // Dedupe by value, keeping the most confident reading. Prevents "char" +
  // "char log" double-counting into a false ambiguity.
  const best = new Map();
  for (const f of found) {
    const cur = best.get(f.value);
    if (!cur || f.conf > cur.conf) best.set(f.value, f);
  }
  return Array.from(best.values());
}

function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// Location: find landmark words, expand to neighbours, e.g. "Andheri flyover pe".
function detectLocation(text, vocab) {
  const cues = vocab.location_cues || { postpositions: [], landmarks: [] };
  const tokens = String(text || "").split(/\s+/).filter(Boolean);
  const lmarks = (cues.landmarks || []).map(norm);
  const candidates = [];
  tokens.forEach((tok, i) => {
    const clean = norm(tok.replace(/[.,!?]/g, ""));
    if (lmarks.includes(clean)) {
      const start = Math.max(0, i - 3);
      const end = Math.min(tokens.length, i + 2);
      let phrase = tokens.slice(start, end).join(" ").replace(/[.,!?]+$/g, "");
      // trim trailing postpositions ("Andheri flyover pe" -> "Andheri flyover")
      phrase = phrase.replace(/\s+(pe|par|per|mein|me|paas|near|at|पर|पे|में|के पास|ના|માં|ખાતે|এ|இல்)$/i, "");
      candidates.push({ phrase, conf: 0.7 });
    }
  });
  // "near X" / "at X" pattern: take next 1-3 words
  const h = norm(text);
  for (const prep of ["near", "at", "paas", "saamne"]) {
    const re = new RegExp(`${escapeRe(prep)}\\s+([a-z\\u0900-\\u097F][a-z\\u0900-\\u097F\\- ]{1,30})`, "i");
    const mm = h.match(re);
    if (mm) candidates.push({ phrase: mm[1].trim().replace(/\s+(hai|hain|ho|mein|pe|par)$/, ""), conf: 0.62 });
  }
  // dedupe
  const seen = new Set();
  return candidates.filter((c) => {
    const k = norm(c.phrase);
    if (seen.has(k) || k.length < 2) return false;
    seen.add(k);
    return true;
  });
}

function extractFacts(allText, vocab) {
  vocab = vocab || loadVocab();
  const h = norm(allText);
  const flags = {};
  const hits = {};
  for (const [concept, def] of Object.entries(vocab.concepts || {})) {
    const found = hasAny(h, def.phrases);
    if (found.length) {
      flags[concept] = true;
      hits[concept] = found;
    }
  }
  let incidentType = "";
  let incidentConf = 0;
  for (const [type, phrases] of Object.entries(vocab.incident_types || {})) {
    const found = hasAny(h, phrases);
    if (found.length && 0.8 > incidentConf) {
      // prefer longest match; cardiac keywords beat generic accident wording only if stronger
      incidentType = type;
      incidentConf = 0.8;
    }
  }
  // fire/cardiac specific phrases get higher confidence
  if (flags.heart_attack || flags.chest_pain) {
    if (!incidentType || incidentType === "road accident") { incidentType = "cardiac"; incidentConf = 0.85; }
  }
  if (h.includes("aag lag") || h.includes("fire")) { incidentType = incidentType || "fire"; incidentConf = Math.max(incidentConf, 0.85); }

  const numbers = detectNumbers(allText, vocab);
  const locations = detectLocation(allText, vocab);

  // victim count: prefer numbers adjacent to people-words.
  // "ek" is usually an article ("ek behosh hai" = "is unconscious"), not a count of
  // one — ignore word-form 1 unless a people-noun sits right next to it.
  const peopleWords = ["log", "logon", "people", "person", "persons", "injured", "ghayal", "victim", "jan",
    "vyakti", "aadmi", "members", "लोग", "व्यक्ति", "आदमी", "घायल", "जन", "जण", "લોકો", "માણસ", "વ્યક્તિ",
    "জন", "মানুষ", "ব্যক্তি", "பேர்", "நபர்", "ஆள்"];
  const toks = String(allText).split(/\s+/).filter(Boolean);
  const peopleNear = (idx) => {
    const win = toks.slice(Math.max(0, idx - 2), idx + 3).map((t) => norm(t.replace(/[.,!?]/g, "")));
    return win.some((t) => peopleWords.includes(t));
  };
  const nearPeople = peopleWords.some((w) => norm(allText).includes(w));
  const counted = numbers.filter((n) => {
    if (n.value !== 1 || /^\d+$/.test(n.token)) return true;
    // word-form "ek": only a count when directly beside a people-noun ("ek aadmi").
    const idx = toks.findIndex((t) => norm(t.replace(/[.,!?]/g, "")) === norm(n.token));
    if (idx < 0) return false;
    const adj = [toks[idx - 1], toks[idx + 1]].map((t) => norm((t || "").replace(/[.,!?]/g, "")));
    return adj.some((t) => peopleWords.includes(t));
  });
  // "do log" (2 + people noun adjacent) is unambiguous — no 2/4 chip pair.
  counted.forEach((n) => {
    if ((n.token === "do" || n.token === "don") && n.conf < 0.8) {
      const idx = toks.findIndex((t) => norm(t.replace(/[.,!?]/g, "")) === norm(n.token));
      if (idx >= 0 && peopleNear(idx)) n.conf = 0.9;
    }
  });
  const numbersForVictim = counted;
  let victim = null;
  if (numbersForVictim.length === 1) {
    victim = { value: numbersForVictim[0].value, conf: nearPeople ? numbersForVictim[0].conf : 0.55 };
  } else if (numbersForVictim.length > 1) {
    victim = { value: null, conf: 0.55, options: [...new Set(numbersForVictim.map((n) => n.value))].slice(0, 3) };
  } else if (/\b(do|don|two)\b/i.test(allText) && nearPeople) {
    victim = { value: 2, conf: 0.65 };
  }

  // Ambiguity: "do"(2) vs "char"(4) — if text contains either with low audio, offer both.
  if (victim && victim.value !== null && victim.conf < 0.7 && victim.options === undefined) {
    const vals = new Set([victim.value]);
    if (victim.value === 2) vals.add(4);
    if (victim.value === 4) vals.add(2);
    if (vals.size > 1) victim = { value: null, conf: 0.62, options: [...vals] };
  }

  const breathing = flags.not_breathing ? { value: "not breathing", conf: 0.9 }
    : flags.breathing_ok ? { value: "breathing", conf: 0.75 }
    : { value: "", conf: 0 };

  const conditions = [];
  if (flags.not_breathing) conditions.push("not breathing");
  if (flags.unconscious) conditions.push("unconscious");
  if (flags.severe_bleeding) conditions.push("severe bleeding");
  if (flags.heart_attack) conditions.push("heart attack");
  if (flags.chest_pain) conditions.push("chest pain");
  if (flags.seizure) conditions.push("active seizure");
  if (flags.labour_pain) conditions.push("woman in labour");
  if (flags.infant_breathing_trouble) conditions.push("infant breathing trouble");

  let location = { value: "", conf: 0 };
  if (locations.length === 1) location = { value: locations[0].phrase, conf: locations[0].conf };
  else if (locations.length > 1) location = { value: "", conf: 0.6, options: locations.map((l) => l.phrase) };

  return { flags, hits, incidentType, incidentConf, victim, breathing, conditions, location, numbers, locations };
}

module.exports = { loadVocab, scoreWords, extractFacts };
