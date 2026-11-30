// In-memory call state shared live between /console and /caller.
const { loadVocab, scoreWords, extractFacts } = require("./lib/extraction");
const { evaluateTriage } = require("./lib/triage");
const { translationReady } = require("./lib/integrations");
const logger = require("./lib/logger");
const unitsData = require("../data/units.json");

function emptyField() {
  return { value: "", confidence: 0, confirmedByCaller: false, updatedAt: null };
}

function newCallState() {
  return {
    id: "call-" + Date.now(),
    startedAt: new Date().toISOString(),
    dispatcher: "Dispatcher",
    language: "Hindi",
    translateTarget: "English",
    audio: { level: 0, peak: 0, updatedAt: null },
    callQuality: { score: 1, label: "Good", audioLow: false, noise: null },
    anaMuted: false,
    safetyLinesOn: true,
    listening: false,
    transcript: [],
    anaUtterance: null,
    readback: null,
    aiEnabled: false,
    aiFlags: {},
    form: {
      incidentType: emptyField(),
      breathing: emptyField(),
      victimCount: emptyField(),
      victimOptions: [],
      condition: emptyField(),
      location: emptyField(),
      locationOptions: [],
      callerLanguage: { value: "Hindi", confidence: 1, confirmedByCaller: false, updatedAt: new Date().toISOString() },
      callQualityField: { value: "Good", confidence: 1, confirmedByCaller: false, updatedAt: new Date().toISOString() },
      pin: null,
    },
    suggestion: { priority: null, ambulance: "To be decided", rule: "Rule: unclear = Priority 3", note: "Ask more questions.", fired: "R8-default" },
    verify: [],
    dispatch: null,
    handoff: null,
    prank: { flagged: false, status: "none" },
    silent: { seconds: 0, stage: 0, takeOver: false },
    lastMeaningfulAt: Date.now(),
    lastSpeechAt: Date.now(),
    events: [],
  };
}

let state = newCallState();

function logEvent(type, detail) {
  const ev = { ts: new Date().toISOString(), by: (detail && detail.by) || "system", type, ...(detail || {}) };
  state.events.push(ev);
  logger.append({ event: type, ...detail });
  return ev;
}

function confBucket(c) {
  if (c >= 0.85) return "green";
  if (c >= 0.6) return "amber";
  return "red";
}

// Re-run keyword extraction over the full transcript, merge any AI flags, then
// re-run rule-based triage. Dispatcher edits and caller confirmations survive.
function recompute() {
  const vocab = loadVocab();
  const fullText = state.transcript.filter((s) => s.final).map((s) => s.text).join(" ");
  const base = extractFacts(fullText, vocab);
  const facts = { ...base, flags: { ...base.flags, ...state.aiFlags } };
  const prev = JSON.parse(JSON.stringify(state.form));

  setField("incidentType", facts.incidentType, facts.incidentConf, prev);
  setField("breathing", facts.breathing.value, facts.breathing.conf, prev);
  if (facts.victim && facts.victim.value !== null && facts.victim.value !== undefined) {
    setField("victimCount", String(facts.victim.value), facts.victim.conf, prev);
    state.form.victimOptions = [];
  } else if (facts.victim && facts.victim.options) {
    if (!prev.victimCount.value) {
      state.form.victimCount = { value: "", confidence: facts.victim.conf, confirmedByCaller: false, updatedAt: null };
      state.form.victimOptions = facts.victim.options.map(String);
    }
  }
  setField("condition", facts.conditions.join("; "), facts.conditions.length ? 0.85 : 0, prev);
  if (facts.location.value) {
    setField("location", facts.location.value, facts.location.conf, prev);
    state.form.locationOptions = [];
  } else if (facts.location.options) {
    if (!prev.location.value) {
      state.form.location = { value: "", confidence: 0.6, confirmedByCaller: false, updatedAt: null };
      state.form.locationOptions = facts.location.options;
    }
  }

  const eff = effectiveFacts(facts);
  state.suggestion = evaluateTriage(eff);
  state.verify = buildVerifyList(eff);
  updateCallQuality();
  return facts;
}

// Dispatcher edits override extracted signs for triage. Without this, correcting
// "breathing" would still leave the old "not breathing" Priority 1 in place.
function effectiveFacts(facts) {
  const f = state.form;
  const eff = { ...facts, flags: { ...facts.flags } };

  if (f.condition.manuallyEdited) {
    const tags = new Set(String(f.condition.value || "").toLowerCase().split(";").map((s) => s.trim()).filter(Boolean));
    const map = [
      ["not breathing", "not_breathing"],
      ["no breathing", "not_breathing"],
      ["unconscious", "unconscious"],
      ["severe bleeding", "severe_bleeding"],
      ["bleeding", "severe_bleeding"],
      ["heart attack", "heart_attack"],
      ["chest pain", "chest_pain"],
      ["active seizure", "seizure"],
      ["seizure", "seizure"],
      ["fits", "seizure"],
      ["woman in labour", "labour_pain"],
      ["labour", "labour_pain"],
      ["infant breathing trouble", "infant_breathing_trouble"],
      ["breathing", "breathing_ok"],
    ];
    for (const [, flag] of map) delete eff.flags[flag];
    for (const [phrase, flag] of map) if (tags.has(phrase)) eff.flags[flag] = true;
    if (tags.has("not breathing") || tags.has("no breathing")) delete eff.flags.breathing_ok;
    eff.conditions = Array.from(tags);
  }

  // Breathing is a single-choice field: a dispatcher selection wins over anything
  // inferred from the transcript or condition tags.
  if (f.breathing.manuallyEdited) {
    delete eff.flags.not_breathing;
    delete eff.flags.breathing_ok;
    if (f.breathing.value === "not breathing") eff.flags.not_breathing = true;
    if (f.breathing.value === "breathing") eff.flags.breathing_ok = true;
    eff.breathing = { value: f.breathing.value || "", conf: 1 };
  }

  if (f.incidentType.manuallyEdited && f.incidentType.value) eff.incidentType = f.incidentType.value;
  if (f.victimCount.manuallyEdited) {
    const n = parseInt(f.victimCount.value, 10);
    eff.victim = { value: Number.isFinite(n) ? n : null, conf: 1 };
  }
  return eff;
}

function setField(name, value, conf, prev) {
  const p = prev[name];
  // A dispatcher edit always wins. Re-extraction must never silently undo a correction.
  if (p && p.manuallyEdited) {
    state.form[name] = { ...p };
    return;
  }
  if (p && p.confirmedByCaller && p.value && value && p.value === value) {
    state.form[name] = { ...p };
    return;
  }
  if (!value) {
    if (!p || !p.value) {
      state.form[name] = { value: "", confidence: 0, confirmedByCaller: false, updatedAt: null };
    }
    return;
  }
  state.form[name] = {
    value,
    confidence: conf || 0.7,
    confirmedByCaller: p && p.value === value ? !!p.confirmedByCaller : false,
    manuallyEdited: false,
    source: p && p.source === "ai" && p.value === value ? "ai" : "local",
    updatedAt: new Date().toISOString(),
  };
}

// Optional Claude extraction: additive only, never overwrites edits/confirmations.
function applySupplement(supp) {
  if (!supp || !supp.fields) return false;
  let changed = false;
  const f = state.form;
  const fill = (key, val, conf) => {
    if (!val) return;
    if (!f[key].value && !f[key].manuallyEdited) {
      f[key] = { value: String(val), confidence: conf, confirmedByCaller: false, manuallyEdited: false, source: "ai", updatedAt: new Date().toISOString() };
      changed = true;
    }
  };
  fill("incidentType", supp.fields.incidentType, 0.8);
  fill("breathing", supp.fields.breathing, 0.8);
  fill("victimCount", supp.fields.victimCount, 0.7);
  fill("location", supp.fields.location, 0.65);
  if (supp.fields.conditions && supp.fields.conditions.length) {
    // Only fill an empty condition field. If the dispatcher/local extractor already
    // has tags, do not append near-duplicates from the AI.
    if (!f.condition.value && !f.condition.manuallyEdited) {
      f.condition = {
        value: supp.fields.conditions.join("; "),
        confidence: 0.8,
        confirmedByCaller: false,
        manuallyEdited: false,
        source: "ai",
        updatedAt: new Date().toISOString(),
      };
      changed = true;
    }
  }
  if (supp.flags) {
    for (const [k, v] of Object.entries(supp.flags)) if (v) state.aiFlags[k] = true;
    changed = true;
  }
  if (changed) {
    logEvent("ai_extraction", { by: "ANAA (Claude, optional)", detail: "Filled only empty fields" });
    recompute();
  }
  return changed;
}

function buildVerifyList(facts) {
  const items = [];
  const push = (text) => { if (!items.includes(text)) items.push(text); };
  if (facts.victim && facts.victim.value == null && facts.victim.options && facts.victim.options.length) {
    push(`Confirm number of people: ${facts.victim.options.join(" or ")}?`);
  }
  if (facts.location && facts.location.options && facts.location.options.length) {
    push(`Confirm location: ${facts.location.options.join(" or ")}?`);
  }
  if (!facts.incidentType) push("Ask: what happened?");
  if (!facts.breathing.value) push("Ask: is the person breathing?");
  if (!state.form.location.value && !state.form.pin) push("Ask: where exactly are you? (needed before dispatch)");
  if (facts.victim && facts.victim.value == null && !(facts.victim.options || []).length) push("Ask: how many people are hurt?");
  return items.slice(0, 6);
}

function updateCallQuality() {
  const words = state.transcript.flatMap((s) => s.words || []);
  const last3 = words.slice(-3);
  // Amber badge only for the specified trigger: 3 low-confidence words in a row.
  state.callQuality.audioLow = last3.length === 3 && last3.every((w) => w.conf < 0.6);
  const finals = state.transcript.filter((s) => s.final);
  state.callQuality.score = finals.length
    ? Math.round((finals.reduce((a, s) => a + s.confidence, 0) / finals.length) * 100) / 100
    : 1;
  state.callQuality.label = state.callQuality.score >= 0.85 ? "Good" : state.callQuality.score >= 0.6 ? "Fair" : "Poor";
  state.form.callQualityField = {
    value: state.callQuality.audioLow ? "Poor — audio quality low" : state.callQuality.label,
    confidence: state.callQuality.score,
    confirmedByCaller: false,
    updatedAt: new Date().toISOString(),
  };
  // Blank/prank: almost nothing meaningful said for 15 seconds.
  const meaningful = fullMeaningfulLength();
  if (Date.now() - state.lastMeaningfulAt > 15000 && meaningful < 8 && state.transcript.length > 0 && !state.prank.flagged) {
    state.prank.flagged = true;
    state.prank.status = "suspected";
    logEvent("prank_flagged", { by: "system", detail: "Almost nothing meaningful for 15s" });
  }
}

function fullMeaningfulLength() {
  return state.transcript.filter((s) => s.final).map((s) => s.text).join(" ").replace(/[^a-zA-Z\u0900-\u097F ]/g, "").trim().length;
}

function normText(t) {
  return String(t || "").toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ").replace(/\s+/g, " ").trim();
}
function jaccard(a, b) {
  const A = new Set(normText(a).split(" ").filter(Boolean));
  const B = new Set(normText(b).split(" ").filter(Boolean));
  if (!A.size || !B.size) return 0;
  let inter = 0;
  A.forEach((x) => { if (B.has(x)) inter += 1; });
  return inter / (A.size + B.size - inter);
}

function addSentence({ text, lang, source, interim }) {
  const vocab = loadVocab();
  const words = scoreWords(text, vocab);
  const avg = words.length ? words.reduce((a, w) => a + w.conf, 0) / words.length : 0;
  const sent = {
    id: "s" + Date.now() + Math.floor(Math.random() * 1000),
    text,
    words,
    confidence: Math.round(avg * 100) / 100,
    final: !interim,
    interim: !!interim,
    lang: lang || state.language,
    source: source || "typed",
    ts: new Date().toISOString(),
    translation: null,
    translationStatus: "pending",
    translationTarget: state.translateTarget,
    translationNote: translationReady() ? "Translating…" : "Translation: key not set",
  };
  if (interim) {
    const lastFinal = [...state.transcript].reverse().find((s) => s.final);
    if (lastFinal && normText(lastFinal.text) === normText(text)) return { sent: lastFinal, facts: null };
    state.transcript = state.transcript.filter((s) => !s.interim);
    state.transcript.push(sent);
    return { sent, facts: null };
  }

  const lastFinal = [...state.transcript].reverse().find((s) => s.final);
  // Browser speech recognition often re-emits the same final result. Drop exact
  // repeats and update near-repeats in place instead of stacking duplicate lines.
  if (lastFinal && normText(lastFinal.text) === normText(text)) return { sent: lastFinal, facts: null };
  if (lastFinal && lastFinal.source === sent.source && jaccard(lastFinal.text, text) >= 0.85) {
    lastFinal.text = text;
    lastFinal.words = words;
    lastFinal.confidence = sent.confidence;
    lastFinal.ts = sent.ts;
    lastFinal.translation = null;
    lastFinal.translationStatus = "pending";
    lastFinal.translationTarget = state.translateTarget;
    lastFinal.translationNote = translationReady() ? "Translating…" : "Translation: key not set";
    if (text.trim().length > 3) {
      state.lastMeaningfulAt = Date.now();
      state.lastSpeechAt = Date.now();
      state.silent = { seconds: 0, stage: 0, takeOver: false };
    }
    const facts = recompute();
    logEvent("transcript_updated", { by: source === "caller-voice" ? "caller" : "dispatcher", text, lang: sent.lang });
    return { sent: lastFinal, facts };
  }

  state.transcript.push(sent);
  if (text.trim().length > 3) {
    state.lastMeaningfulAt = Date.now();
    state.lastSpeechAt = Date.now();
    state.silent = { seconds: 0, stage: 0, takeOver: false };
  }
  const facts = recompute();
  logEvent("transcript", { by: source === "caller-voice" ? "caller" : "dispatcher", text, lang: sent.lang });
  return { sent, facts };
}

function setTranslation(id, result) {
  const s = state.transcript.find((x) => x.id === id);
  if (!s) return;
  s.translation = result.text;
  s.translationStatus = result.status;
  s.translationTarget = result.target || state.translateTarget;
  s.translationNote = result.note || (result.text ? "" : "Translation: key not set");
}

function setTranslateTarget(target) {
  if (typeof target !== "string" || !target.trim()) return;
  state.translateTarget = target.trim().slice(0, 30);
}

// Live input level sent by the caller page's own microphone analyser. It is a real
// measurement, throttled client-side; null until a microphone is actually open.
function setAudioLevel(level) {
  const v = Math.max(0, Math.min(100, Number(level) || 0));
  state.audio = { level: v, peak: Math.max(state.audio ? state.audio.peak : 0, v), updatedAt: new Date().toISOString() };
}

function setAnaUtterance(text, kind) {
  state.anaUtterance = { text, kind: kind || "speech", lang: state.language, ts: new Date().toISOString() };
  if (kind === "readback") state.readback = { text, askedAt: new Date().toISOString(), answer: null };
  logEvent("ana_spoke", { by: "ANAA", text });
}

function setListening(on) {
  state.listening = !!on;
  if (on) state.silent = { seconds: 0, stage: 0, takeOver: false };
}

function setSilence(stage) {
  state.silent.stage = Number(stage) || 0;
  state.silent.seconds = Math.max(state.silent.seconds, 6 * state.silent.stage);
  state.silent.takeOver = state.silent.stage >= 2;
  if (state.silent.takeOver) logEvent("silent_call", { by: "system", detail: "Silent call. Take over." });
}

function setReadbackAnswer(answer) {
  if (!state.readback) state.readback = { text: "", askedAt: new Date().toISOString() };
  state.readback.answer = answer;
  state.readback.answeredAt = new Date().toISOString();
  state.readback.confirmedAt = answer === "yes" ? new Date().toISOString() : null;
}

// Bulk "Yes, correct" from the caller: confirms only fields that actually have a value.
function confirmFields(fields, by) {
  const confirmed = [];
  for (const f of fields || []) {
    if (state.form[f] && state.form[f].value) {
      state.form[f].confirmedByCaller = true;
      confirmed.push(f);
      logEvent("field_confirmed", { by: by || "caller", field: f, newValue: state.form[f].value });
    }
  }
  if (confirmed.length) state.readback = { ...(state.readback || {}), answer: "yes", answeredAt: new Date().toISOString(), confirmedFields: confirmed };
  return confirmed;
}

function tick() {
  const before = { prank: state.prank.status, silent: state.silent.takeOver };
  updateCallQuality();
  if (state.listening && Date.now() - state.lastSpeechAt > 6000 && !state.silent.takeOver) {
    const stage = state.silent.stage + 1;
    setSilence(stage);
  }
  return before.prank !== state.prank.status || before.silent !== state.silent.takeOver;
}

function haversineKm(a, b, c, d) {
  const R = 6371;
  const t = (x) => (x * Math.PI) / 180;
  const h = Math.sin(t(c - a) / 2) ** 2 + Math.cos(t(a)) * Math.cos(t(c)) * Math.sin(t(d - b) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

function nearestUnits(pin) {
  const list = unitsData.units || [];
  if (!pin) return list.slice(0, 3).map((u) => ({ ...u, etaMin: null }));
  return list
    .map((u) => {
      const km = haversineKm(pin.lat, pin.lng, u.lat, u.lng);
      return { ...u, km: Math.round(km * 10) / 10, etaMin: Math.max(2, Math.round(km * 2.2)) };
    })
    .sort((a, b) => a.km - b.km);
}

// Notes are GENERATED from the form — never typed, so they cannot disagree.
function generatedNotes() {
  const f = state.form;
  const parts = [];
  if (f.incidentType.value) parts.push(`Incident: ${f.incidentType.value}`);
  if (f.victimCount.value) parts.push(`${f.victimCount.value} person(s)`);
  if (f.breathing.value) parts.push(`Breathing: ${f.breathing.value}`);
  if (f.condition.value) parts.push(`Condition: ${f.condition.value}`);
  if (f.location.value) parts.push(`Location (as spoken): ${f.location.value}`);
  else if (f.pin) parts.push(`Location: map pin ${f.pin.lat.toFixed(4)}, ${f.pin.lng.toFixed(4)}`);
  else parts.push("Location: not shared");
  parts.push(`Priority ${state.suggestion.priority || 3} — ${state.suggestion.ambulance}`);
  return parts.join(". ") + ".";
}

function canDispatch() {
  return !!state.form.incidentType.value && !!state.suggestion.priority &&
    (!!state.form.location.value || !!state.form.pin);
}

module.exports = {
  getState: () => state,
  newCallState,
  resetState: () => { state = newCallState(); logEvent("call_reset", { by: "dispatcher", detail: "Call data deleted" }); return state; },
  addSentence, recompute, logEvent, confBucket, nearestUnits, generatedNotes, canDispatch,
  setTranslation, setAnaUtterance, setListening, setSilence, setReadbackAnswer, confirmFields,
  setTranslateTarget, setAudioLevel,
  applySupplement, tick,
};
