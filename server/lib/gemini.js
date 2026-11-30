// Google Gemini helper. Optional: everything works without it.
// Model names change over time (e.g. Gemini 2.5 was retired for new users in favour
// of 3.x). On a 404 we ask the API which models the key can use, rank the text
// models, and retry — no hardcoded guesses are trusted alone.
const { env } = require("./env");

// Only used as a first attempt; discovery fixes anything retired.
const FIRST_TRIES = ["gemini-flash-lite-latest", "gemini-3.1-flash-lite", "gemini-flash-latest"];
const API_VERSIONS = ["v1beta", "v1"];
const EXCLUDE = /tts|image|audio|live|embed|transcribe|computer|robotics|lyria|deep-research|antigravity|nano-banana|omni/i;
let modelCache = { at: 0, entries: [] };
let selected = null; // last model that actually worked; tried first on later calls

function configured() { return !!env("GEMINI_API_KEY"); }
function model() { return env("GEMINI_MODEL", ""); }

function friendlyError(status) {
  if (status === 400) return "Gemini rejected the request (400). The key is usually invalid, or the model is not available to it.";
  if (status === 401) return "Gemini rejected the key (401). Check the key in .env.";
  if (status === 403) return "Gemini denied access (403). Enable the Generative Language API for this key, or remove key restrictions.";
  if (status === 404) return "Gemini model not found (404).";
  if (status === 429) return "Gemini rate limit reached (429). Wait a minute and test again.";
  if (status === 500 || status === 502 || status === 503 || status === 504) {
    return "Gemini is temporarily unavailable (" + status + "). This is on Google's side; retry shortly.";
  }
  return "Gemini returned HTTP " + status + ".";
}

const TRANSIENT = new Set([429, 500, 502, 503, 504]);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function requestOne(entry, prompt, json, maxTokens, timeoutMs) {
  const url = `https://generativelanguage.googleapis.com/${entry.version}/models/${encodeURIComponent(entry.model)}:generateContent?key=${encodeURIComponent(env("GEMINI_API_KEY"))}`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const generationConfig = { temperature: 0.1, maxOutputTokens: maxTokens };
    if (json) generationConfig.responseMimeType = "application/json";
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig }),
      signal: ctrl.signal,
    });
    return res;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchModels(version, timeoutMs = 12000) {
  const url = `https://generativelanguage.googleapis.com/${version}/models?key=${encodeURIComponent(env("GEMINI_API_KEY"))}&pageSize=200`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) throw new Error(friendlyError(res.status));
    const data = await res.json();
    return (data.models || [])
      .filter((m) => (m.supportedGenerationMethods || []).includes("generateContent"))
      .map((m) => ({ model: String(m.name || "").replace(/^models\//, ""), version }))
      .filter((e) => e.model);
  } finally {
    clearTimeout(timer);
  }
}

async function listModels(force) {
  if (!configured()) throw new Error("Gemini key not set");
  if (!force && Date.now() - modelCache.at < 10 * 60 * 1000 && modelCache.entries.length) return modelCache.entries;
  const out = [];
  const errors = [];
  for (const v of API_VERSIONS) {
    try { out.push(...await fetchModels(v)); } catch (e) { errors.push(String(e.message || e)); }
  }
  const seen = new Set();
  const entries = out.filter((e) => {
    if (seen.has(e.model)) return false;
    seen.add(e.model);
    return true;
  });
  if (entries.length) modelCache = { at: Date.now(), entries };
  if (!entries.length) throw new Error("Could not list Gemini models: " + (errors[0] || "empty list"));
  return entries;
}

// Text-capable models only, lite first (fast, no long "thinking" pause), then newest.
function rankTextModels(entries) {
  const text = entries.filter((e) => /gemini/i.test(e.model) && !EXCLUDE.test(e.model));
  const score = (name) => {
    let s = 0;
    if (/flash-lite-latest/i.test(name)) s += 1000;
    else if (/flash-latest/i.test(name)) s += 800;
    else if (/flash-lite/i.test(name)) s += 900;
    else if (/flash/i.test(name)) s += 500;
    const v = name.match(/(\d+)(?:\.(\d+))?/);
    if (v) s += Number(v[1]) * 10 + Number(v[2] || 0);
    if (/preview/i.test(name)) s -= 15;
    if (/pro/i.test(name)) s -= 120;
    return s;
  };
  return text.sort((a, b) => score(b.model) - score(a.model));
}

async function generate(prompt, { json = false, maxTokens = 1200, timeoutMs = 30000 } = {}) {
  if (!configured()) throw new Error("Gemini key not set");
  const tried = [];
  let discovered = null;

  async function attempt(entry, tokens) {
    let res;
    try {
      res = await requestOne(entry, prompt, json, tokens, timeoutMs);
    } catch (e) {
      const msg = String((e && e.message) || e);
      if (/abort/i.test(msg)) return { notFound: true, note: "timeout" };
      return { error: new Error("Could not reach Gemini: " + msg.slice(0, 140)) };
    }
    if (res.ok) {
      const data = await res.json();
      const cand = data && data.candidates && data.candidates[0];
      const parts = cand && cand.content && cand.content.parts;
      const text = Array.isArray(parts) ? parts.map((p) => p.text || "").join("").trim() : "";
      if (text) return { text };
      if (cand && cand.finishReason === "MAX_TOKENS" && tokens < 4096) return { retryTokens: Math.min(4096, tokens * 2) };
      return { error: new Error("Gemini returned no text" + (cand && cand.finishReason ? " (finishReason: " + cand.finishReason + ")" : "") + ". [model: " + entry.model + "]") };
    }
    let body = "";
    try { body = (await res.text()).slice(0, 600); } catch (e) {}
    // Overload, quota and gateway errors are transient: retry, then fail over.
    if (TRANSIENT.has(res.status)) return { transient: true, status: res.status };
    // A retired/unsupported model must not abort the whole call.
    if (res.status === 404 || (res.status === 400 && /no longer available|not found|not supported|does not support/i.test(body))) {
      return { notFound: true };
    }
    if (/API key not valid|API_KEY_INVALID/i.test(body)) {
      return { error: new Error("Gemini rejected the key (API key not valid). Check GEMINI_API_KEY in .env.") };
    }
    return { error: new Error(friendlyError(res.status) + " [model: " + entry.model + "]") };
  }

  let lastTransient = 0;

  async function tryEntry(entry) {
    tried.push(entry.model);
    let tokens = maxTokens;
    for (let i = 0; i < 3; i++) {
      const r = await attempt(entry, tokens);
      if (r.text) { selected = { model: entry.model, version: entry.version }; return r.text; }
      if (r.retryTokens) { tokens = r.retryTokens; continue; }
      if (r.transient) {
        lastTransient = r.status;
        if (i < 2) { await sleep(400 + i * 700); continue; } // 2 quick retries on the same model
        return null; // still overloaded: fail over to the next model
      }
      if (r.error) throw r.error;
      return null; // notFound
    }
    return null;
  }

  // 1) The model that worked last time, then the configured model and stable aliases.
  const firstEntries = [];
  if (selected) firstEntries.push(selected);
  for (const name of [model(), ...FIRST_TRIES].filter(Boolean)) {
    if (selected && selected.model === name) continue;
    firstEntries.push({ model: name, version: "v1beta" });
  }
  for (const entry of firstEntries) {
    const text = await tryEntry(entry);
    if (text) return text;
  }

  // 2) Ask the API what actually exists for this key, then rank.
  try { discovered = await listModels(true); } catch (e) { discovered = null; }
  if (discovered && discovered.length) {
    const ranked = rankTextModels(discovered);
    for (const entry of ranked.slice(0, 6)) {
      if (tried.includes(entry.model)) continue;
      const text = await tryEntry(entry);
      if (text) return text;
    }
  }

  const available = discovered ? rankTextModels(discovered).map((e) => e.model).slice(0, 8) : [];
  if (lastTransient) {
    throw new Error("Gemini is temporarily unavailable (" + lastTransient + ") for every model tried. Tried: " +
      Array.from(new Set(tried)).join(", ") + ". This is on Google's side — retry in a minute, or set GEMINI_MODEL to a different model.");
  }
  let msg = "No usable Gemini text model found. Tried: " + Array.from(new Set(tried)).join(", ") + ".";
  if (available.length) msg += " This key can use: " + available.join(", ") + ". Set GEMINI_MODEL to one of these.";
  else msg += " Could not list models for this key — check that the Generative Language API is enabled.";
  throw new Error(msg);
}

module.exports = { configured, model, generate, listModels, rankTextModels, friendlyError };
