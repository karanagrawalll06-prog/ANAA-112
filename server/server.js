// ANAA backend — Express + WebSocket. Works with no keys and no .env.
// Optional integrations activate only when configured; see server/lib/integrations.js.
const { loadEnv } = require("./lib/env");
loadEnv(); // must run before anything reads process.env

const express = require("express");
const path = require("path");
const http = require("http");
const { WebSocketServer } = require("ws");
const S = require("./state");
const { serviceStatus, pipelineStatus } = require("./lib/services");
const translation = require("./lib/translation");
const aiExtraction = require("./lib/aiExtraction");
const gemini = require("./lib/gemini");
const { aiExtractionReady } = require("./lib/integrations");
const integrationTests = require("./lib/integrationTests");

const PORT = process.env.PORT || 3000;
const app = express();
app.use(express.json({ limit: "1mb" }));

const PUBLIC = path.join(__dirname, "..", "public");
app.use(express.static(PUBLIC));

app.get("/console", (req, res) => res.sendFile(path.join(PUBLIC, "console.html")));
app.get("/caller", (req, res) => res.sendFile(path.join(PUBLIC, "caller.html")));
app.get("/log", (req, res) => res.sendFile(path.join(PUBLIC, "log.html")));
app.get("/", (req, res) => res.sendFile(path.join(PUBLIC, "console.html")));

function broadcast(wss, msg) {
  const data = JSON.stringify(msg);
  wss.clients.forEach((c) => { try { if (c.readyState === 1) c.send(data); } catch (e) {} });
}

function fullPayload() {
  // The event log grows all call and only /log reads it (via /api/log), so keep it
  // out of the payload broadcast on every change.
  const { events, ...st } = S.getState();
  return {
    type: "state",
    state: st,
    notes: S.generatedNotes(),
    nearest: S.nearestUnits(st.form.pin),
    canDispatch: S.canDispatch(),
    services: serviceStatus(),
    pipeline: pipelineStatus(),
  };
}

function push(app, payload) {
  broadcast(app.get("wss"), payload);
}

// Fire-and-forget enrichment: translation + optional AI extraction. Never blocks
// the dispatcher and never crashes a call.
async function enrich(app, sentence) {
  try {
    const tr = await translation.translate(sentence.text, sentence.lang, S.getState().translateTarget);
    S.setTranslation(sentence.id, tr);
    push(app, fullPayload());
  } catch (e) { /* translation is optional */ }

  if (aiExtractionReady()) {
    try {
      const st = S.getState();
      const fullText = st.transcript.filter((s) => s.final).map((s) => s.text).join(" ");
      const supp = await aiExtraction.extract(fullText);
      if (supp && S.applySupplement(supp)) push(app, fullPayload());
    } catch (e) { /* optional */ }
  }
}

// Translate every line in parallel and broadcast once, not once per line.
async function retranslateAll(app) {
  const st = S.getState();
  await Promise.all(st.transcript.filter((x) => x.final).map(async (s) => {
    try { S.setTranslation(s.id, await translation.translate(s.text, s.lang, st.translateTarget)); }
    catch (e) { /* keep going */ }
  }));
  push(app, fullPayload());
}

// ---- API ----
app.get("/api/state", (req, res) => res.json(fullPayload()));
app.get("/api/services", (req, res) => res.json({ services: serviceStatus(), pipeline: pipelineStatus() }));
app.get("/api/config-check", (req, res) => {
  const { configCheck } = require("./lib/integrations");
  res.json(configCheck());
});
app.get("/api/gemini/models", async (req, res) => {
  try {
    const entries = await gemini.listModels(true);
    res.json({ ok: true, models: entries.map((e) => e.model), versions: Array.from(new Set(entries.map((e) => e.version))) });
  } catch (e) {
    res.json({ ok: false, message: String(e.message || e).slice(0, 300) });
  }
});
app.get("/api/log", (req, res) => res.json({ events: S.getState().events }));
app.get("/api/instructions", (req, res) => {
  try {
    const rules = require("fs").readFileSync(path.join(__dirname, "..", "rules", "instructions.json"), "utf8");
    res.json(JSON.parse(rules));
  } catch (e) {
    res.status(500).json({ error: "Instructions unavailable" });
  }
});

app.post("/api/integrations/test", async (req, res) => {
  const id = String((req.body && req.body.id) || "");
  try {
    const result = await integrationTests.run(id);
    res.json({ id, ...result });
  } catch (e) {
    res.json({ id, ok: false, message: "Test failed: " + String(e.message || e).slice(0, 160) });
  }
});

app.post("/api/transcript", (req, res) => {
  const { text, lang, source, interim } = req.body || {};
  if (!text || !String(text).trim()) return res.status(400).json({ error: "Empty text" });
  const { sent } = S.addSentence({ text: String(text).slice(0, 2000), lang, source, interim: !!interim });
  const payload = fullPayload();
  push(req.app, payload);
  res.json({ sentence: sent, ...payload });
  if (!interim) enrich(req.app, sent);
});

app.post("/api/correct-word", (req, res) => {
  const { sentenceId, index, newWord } = req.body || {};
  const st = S.getState();
  const sent = st.transcript.find((s) => s.id === sentenceId);
  if (!sent || !sent.words || !sent.words[index]) return res.status(404).json({ error: "Word not found" });
  const oldWord = sent.words[index].w;
  sent.words[index].w = String(newWord).slice(0, 60);
  sent.words[index].conf = 1;
  sent.words[index].doubtful = false;
  sent.text = sent.words.map((w) => w.w).join(" ");
  sent.confidence = Math.round((sent.words.reduce((a, w) => a + w.conf, 0) / sent.words.length) * 100) / 100;
  S.logEvent("word_corrected", { by: req.body.by || "dispatcher", sentenceId, oldValue: oldWord, newValue: sent.words[index].w });
  S.recompute();
  const payload = fullPayload();
  payload.changed = { sentenceId };
  push(req.app, payload);
  res.json(payload);
});

app.post("/api/field", (req, res) => {
  const { field } = req.body || {};
  let { value } = req.body || {};
  const st = S.getState();
  const allowed = ["incidentType", "breathing", "victimCount", "condition", "location", "callerLanguage"];
  if (!allowed.includes(field)) return res.status(400).json({ error: "Unknown field" });

  // Server-side guards so the rules never see impossible values.
  if (field === "victimCount") {
    const raw = String(value ?? "").trim();
    if (raw === "") value = "";
    else if (!/^\d{1,2}$/.test(raw)) return res.status(400).json({ error: "Victim count must be a whole number (1-99)." });
    else {
      const n = parseInt(raw, 10);
      if (n < 1 || n > 99) return res.status(400).json({ error: "Victim count must be between 1 and 99." });
      value = String(n);
    }
  }
  if (field === "breathing") {
    const v = String(value ?? "").trim().toLowerCase();
    if (!["", "not breathing", "breathing"].includes(v)) return res.status(400).json({ error: "Breathing must be 'not breathing' or 'breathing'." });
    value = v;
  }
  if (field === "condition") {
    const parts = String(value ?? "").split(";").map((s) => s.trim()).filter(Boolean).slice(0, 12).map((s) => s.slice(0, 60));
    value = Array.from(new Set(parts)).join("; ");
  }

  const f = st.form[field];
  const oldValue = f.value;
  st.form[field] = { value: String(value ?? "").slice(0, 500), confidence: String(value ?? "").trim() ? 1 : 0, confirmedByCaller: false, manuallyEdited: true, updatedAt: new Date().toISOString() };
  if (field === "victimCount") st.form.victimOptions = [];
  if (field === "location") st.form.locationOptions = [];
  S.logEvent("field_edited", { by: req.body.by || "dispatcher", field, oldValue, newValue: st.form[field].value });
  S.recompute();
  st.form[field] = { value: String(value ?? "").slice(0, 500), confidence: String(value ?? "").trim() ? 1 : 0, confirmedByCaller: false, manuallyEdited: true, updatedAt: new Date().toISOString() };
  const payload = fullPayload();
  push(req.app, payload);
  res.json(payload);
});

app.post("/api/verify-pick", (req, res) => {
  const { field, value } = req.body || {};
  const st = S.getState();
  if (field === "victimCount") {
    st.form.victimCount = { value: String(value), confidence: 0.9, confirmedByCaller: false, manuallyEdited: false, updatedAt: new Date().toISOString() };
    st.form.victimOptions = [];
    S.logEvent("verify_picked", { by: req.body.by || "dispatcher", field, oldValue: "(empty)", newValue: String(value) });
  } else if (field === "location") {
    st.form.location = { value: String(value), confidence: 0.9, confirmedByCaller: false, manuallyEdited: false, updatedAt: new Date().toISOString() };
    st.form.locationOptions = [];
    S.logEvent("verify_picked", { by: req.body.by || "dispatcher", field, oldValue: "(empty)", newValue: String(value) });
  }
  S.recompute();
  const payload = fullPayload();
  push(req.app, payload);
  res.json(payload);
});

app.post("/api/confirm-field", (req, res) => {
  const { field } = req.body || {};
  const st = S.getState();
  if (st.form[field]) {
    st.form[field].confirmedByCaller = true;
    S.logEvent("field_confirmed", { by: req.body.by || "caller", field, newValue: st.form[field].value });
  }
  const payload = fullPayload();
  push(req.app, payload);
  res.json(payload);
});

app.post("/api/confirm-bulk", (req, res) => {
  const fields = req.body && Array.isArray(req.body.fields) ? req.body.fields : ["incidentType", "breathing", "victimCount", "location", "condition"];
  const confirmed = S.confirmFields(fields, "caller");
  S.setReadbackAnswer("yes");
  const payload = fullPayload();
  payload.confirmed = confirmed;
  push(req.app, payload);
  res.json(payload);
});

app.post("/api/readback", (req, res) => {
  const { text, answer } = req.body || {};
  if (text) S.setAnaUtterance(text, "readback");
  if (answer) S.setReadbackAnswer(answer);
  const payload = fullPayload();
  push(req.app, payload);
  res.json(payload);
});

app.post("/api/ana-said", (req, res) => {
  const { text, kind } = req.body || {};
  if (text) S.setAnaUtterance(String(text).slice(0, 800), kind);
  const payload = fullPayload();
  push(req.app, payload);
  res.json(payload);
});

app.post("/api/listening", (req, res) => {
  S.setListening(!!(req.body && req.body.listening));
  const payload = fullPayload();
  push(req.app, payload);
  res.json(payload);
});

app.post("/api/audio-level", (req, res) => {
  S.setAudioLevel(req.body && req.body.level);
  res.json({ ok: true });
});

app.post("/api/translate-target", (req, res) => {
  const target = req.body && req.body.target;
  S.setTranslateTarget(target);
  S.logEvent("translate_target", { by: req.body.by || "dispatcher", newValue: S.getState().translateTarget });
  const payload = fullPayload();
  push(req.app, payload);
  res.json(payload);
  retranslateAll(req.app);
});

app.post("/api/silence", (req, res) => {
  S.setSilence(req.body && req.body.stage);
  const payload = fullPayload();
  push(req.app, payload);
  res.json(payload);
});

app.post("/api/pin", (req, res) => {
  const { lat, lng } = req.body || {};
  const st = S.getState();
  const old = st.form.pin ? `${st.form.pin.lat},${st.form.pin.lng}` : "(none)";
  st.form.pin = { lat: Number(lat), lng: Number(lng) };
  S.logEvent("pin_moved", { by: req.body.by || "dispatcher", oldValue: old, newValue: `${lat},${lng}` });
  const payload = fullPayload();
  push(req.app, payload);
  res.json(payload);
});

app.post("/api/dispatch", (req, res) => {
  const st = S.getState();
  if (!S.canDispatch()) return res.status(400).json({ error: "Dispatch blocked: incident type, priority and a location (typed or pin) are required." });
  const units = S.nearestUnits(st.form.pin);
  const wantALS = (st.suggestion.ambulance || "").includes("ALS");
  const chosen = units.find((u) => (wantALS ? u.type === "ALS" : true)) || units[0];
  const count = (st.suggestion.ambulance || "").includes("2 x") ? 2 : 1;
  st.dispatch = { at: new Date().toISOString(), by: req.body.dispatcher || "Dispatcher", unit: chosen, unitCount: count, etaMin: chosen ? chosen.etaMin : null, priority: st.suggestion.priority };
  st.handoff = {
    condition: st.form.condition.value || st.form.breathing.value || "Not stated",
    patients: st.form.victimCount.value || "Not stated",
    ambulanceType: st.suggestion.ambulance,
    eta: chosen && chosen.etaMin != null ? `${chosen.etaMin} min (Sample unit)` : "Unknown",
    location: st.form.location.value || (st.form.pin ? `${st.form.pin.lat.toFixed(4)}, ${st.form.pin.lng.toFixed(4)}` : "Not shared"),
    rule: st.suggestion.rule,
  };
  S.logEvent("dispatch_confirmed", { by: req.body.dispatcher || "Dispatcher", detail: `P${st.suggestion.priority} ${chosen ? chosen.id : "no-unit"}`, newValue: JSON.stringify(st.dispatch) });
  const payload = fullPayload();
  push(req.app, payload);
  res.json(payload);
});

app.post("/api/takeover", (req, res) => {
  const st = S.getState();
  st.anaMuted = !!req.body.muted;
  S.logEvent(st.anaMuted ? "takeover" : "takeover_released", { by: req.body.by || "dispatcher" });
  const payload = fullPayload();
  push(req.app, payload);
  res.json(payload);
});

app.post("/api/prank", (req, res) => {
  const st = S.getState();
  st.prank.status = req.body.status;
  if (req.body.status === "dismissed") st.prank.flagged = false;
  S.logEvent("prank_" + req.body.status, { by: req.body.by || "dispatcher" });
  const payload = fullPayload();
  push(req.app, payload);
  res.json(payload);
});

app.post("/api/safety-toggle", (req, res) => {
  S.getState().safetyLinesOn = !!req.body.on;
  const payload = fullPayload();
  push(req.app, payload);
  res.json(payload);
});

app.post("/api/language", (req, res) => {
  const st = S.getState();
  st.language = req.body.language || st.language;
  st.form.callerLanguage = { value: st.language, confidence: 1, confirmedByCaller: false, updatedAt: new Date().toISOString() };
  const payload = fullPayload();
  push(req.app, payload);
  res.json(payload);
});

app.post("/api/reset", (req, res) => {
  S.resetState();
  const payload = fullPayload();
  push(req.app, payload);
  res.json(payload);
});

const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: "/ws" });
app.set("wss", wss);
wss.on("connection", (ws) => {
  try { ws.send(JSON.stringify(fullPayload())); } catch (e) {}
});

// Background tick: blank/prank detection + silence escalation. Broadcast only on change.
setInterval(() => {
  try {
    if (S.tick()) broadcast(wss, fullPayload());
  } catch (e) { /* never crash a call */ }
}, 3000);

server.listen(PORT, "0.0.0.0", () => {
  const st = serviceStatus();
  const configured = st.filter((s) => s.connected).map((s) => s.name);
  console.log(`ANAA on http://0.0.0.0:${PORT}  (prototype — not connected to real emergency services)`);
  console.log(configured.length ? "Optional integrations configured: " + configured.join(", ") : "No optional keys set — keyless mode. Everything core still works.");
});
