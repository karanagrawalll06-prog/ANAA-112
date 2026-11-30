// Optional AI extraction. Provider is Gemini when GEMINI_API_KEY is set, else Claude
// when CLAUDE_API_KEY is set, else nothing (local keyword extractor only).
// Strictly additive: fills empty fields, never overrides dispatcher edits or caller
// confirmations, never assigns priority. Triage is always rules/triage.json.
const { env } = require("./env");
const { aiExtractionReady, aiProvider } = require("./integrations");
const gemini = require("./gemini");

const ALLOWED_INCIDENTS = ["road accident", "fire", "cardiac", "fall", "burn", "labour", "assault"];
const ALLOWED_FLAGS = [
  "not_breathing", "unconscious", "severe_bleeding", "heart_attack", "chest_pain",
  "seizure", "labour_pain", "infant_breathing_trouble", "breathing_ok",
];

function status() {
  const p = aiProvider();
  return {
    connected: !!p,
    provider: p,
    message: p ? `${p} extraction configured (optional).` : "Key not set — local keyword extractor is active.",
  };
}

function prompt(text) {
  return `You extract facts from a 112 emergency call transcript in India. The caller may mix Hindi, English, Gujarati, Marathi, Bengali and Tamil. Speech-to-text may return native script or romanised text.

Return ONLY compact JSON, no prose:
{"incidentType":"one of ${ALLOWED_INCIDENTS.join("|")} or empty","breathing":"not breathing|breathing|","victimCount":number or null,"conditions":["short phrases"],"location":"as spoken or empty","flags":{${ALLOWED_FLAGS.map((f) => `"${f}":true|false`).join(",")}}}

Rules:
- Only include what is explicitly stated. NEVER guess or fill gaps.
- "ek" is often an article ("ek behosh hai"), not the number one. Only count it if a people-noun is attached.
- location must be the place phrase as spoken, e.g. "Andheri flyover".
- flags must reflect stated signs only.

Transcript:
${text}`;
}

function safeJson(txt) {
  if (!txt) return null;
  const start = txt.indexOf("{");
  const end = txt.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try { return JSON.parse(txt.slice(start, end + 1)); } catch (e) { return null; }
}

async function callClaude(text) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 9000);
  try {
    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": env("CLAUDE_API_KEY"),
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model: env("CLAUDE_MODEL", "claude-sonnet-4-5"),
        max_tokens: 600,
        messages: [{ role: "user", content: prompt(text) }],
      }),
      signal: ctrl.signal,
    });
    if (!res.ok) return null;
    const data = await res.json();
    return data && data.content && data.content[0] && data.content[0].text;
  } finally {
    clearTimeout(timer);
  }
}

let lastError = null;

async function extract(text) {
  if (!aiExtractionReady()) return null;
  lastError = null;
  try {
    const provider = String(aiProvider() || "").toLowerCase();
    const raw = provider === "gemini"
      ? await gemini.generate(prompt(text), { json: true, maxTokens: 2000, timeoutMs: 30000 })
      : await callClaude(text);
    const parsed = safeJson(raw);
    if (!parsed) { lastError = "provider returned text that was not valid JSON"; return null; }
    return normalize(parsed);
  } catch (e) {
    lastError = String((e && e.message) || e).slice(0, 320);
    return null; // silent fallback to keyword extraction
  }
}

function normalize(p) {
  const out = { fields: {}, flags: {} };
  if (p.incidentType && ALLOWED_INCIDENTS.includes(String(p.incidentType).toLowerCase())) {
    out.fields.incidentType = String(p.incidentType).toLowerCase();
  }
  if (p.breathing === "not breathing" || p.breathing === "breathing") out.fields.breathing = p.breathing;
  const n = Number(p.victimCount);
  if (Number.isFinite(n) && n >= 1 && n <= 50) out.fields.victimCount = String(Math.round(n));
  if (typeof p.location === "string" && p.location.trim().length > 1) out.fields.location = p.location.trim().slice(0, 120);
  if (Array.isArray(p.conditions)) {
    const c = p.conditions.filter((x) => typeof x === "string" && x.trim()).map((x) => x.trim().slice(0, 60));
    if (c.length) out.fields.conditions = c;
  }
  if (p.flags && typeof p.flags === "object") {
    for (const f of ALLOWED_FLAGS) if (p.flags[f] === true) out.flags[f] = true;
  }
  return out;
}

async function selfTest() {
  if (!aiExtractionReady()) return { ok: false, message: "Key not set — add GEMINI_API_KEY (or CLAUDE_API_KEY), then recreate the container." };
  const t0 = Date.now();
  const r = await extract("do log ghayal hain, ek saans nahi le raha, Andheri flyover pe");
  return {
    ok: !!r,
    message: r
      ? `${aiProvider()} extraction responded with valid JSON.`
      : `${aiProvider()} extraction failed: ${lastError || "no usable JSON returned"}`,
    latencyMs: Date.now() - t0,
  };
}

module.exports = { extract, status, selfTest, ALLOWED_FLAGS, ALLOWED_INCIDENTS };
