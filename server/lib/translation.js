// Translation. Providers, all optional:
//   TRANSLATION_PROVIDER=gemini -> Google Gemini (GEMINI_API_KEY), any target language
//   TRANSLATION_PROVIDER=libre  -> LibreTranslate-compatible endpoint
//   TRANSLATION_PROVIDER=claude -> Anthropic API (CLAUDE_API_KEY)
// With none configured it returns { text:null, status:"key not set" } and the app
// shows "Translation: key not set". It never fabricates a translation.
const { env, has } = require("./env");
const { translationProvider, translationReady } = require("./integrations");
const gemini = require("./gemini");

const LANGS = { Hindi: "hi", English: "en", Gujarati: "gu", Marathi: "mr", Bengali: "bn", Tamil: "ta" };
const TARGETS = ["English", "Hindi", "Gujarati", "Marathi", "Bengali", "Tamil"];
const cache = new Map();

function sourceCode(lang) { return LANGS[lang] || "auto"; }
function targetName(target) { return TARGETS.includes(target) ? target : "English"; }

function status() {
  const ready = translationReady();
  const p = translationProvider();
  return {
    connected: ready,
    provider: p || null,
    targets: TARGETS,
    message: ready
      ? `Translation configured (${p}) — use Test to verify.`
      : "Translation: key not set",
  };
}

async function withTimeout(fn, ms) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try { return await fn(ctrl.signal); } finally { clearTimeout(t); }
}

async function translateGemini(text, source, target) {
  const prompt = `Translate this emergency-call utterance into ${targetName(target)}.
Keep numbers and place names exactly as spoken. Preserve urgency and meaning.
Return only the translation, without quotes or commentary.

Source language code: ${source}
Utterance: ${text}`;
  return gemini.generate(prompt, { maxTokens: 1200, timeoutMs: 30000 });
}

async function translateLibre(text, source, target) {
  const url = env("TRANSLATION_API_URL", "https://libretranslate.com/translate");
  const body = { q: text, source: source, target: LANGS[targetName(target)] || "en", format: "text" };
  if (has("TRANSLATION_API_KEY")) body.api_key = env("TRANSLATION_API_KEY");
  const res = await withTimeout((signal) => fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal,
  }), 8000);
  if (!res.ok) throw new Error("translation endpoint returned " + res.status);
  const data = await res.json();
  if (!data || typeof data.translatedText !== "string") throw new Error("unexpected translation response");
  return data.translatedText;
}

async function translateClaude(text, source, target) {
  const res = await withTimeout((signal) => fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": env("CLAUDE_API_KEY"),
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({
      model: env("CLAUDE_MODEL", "claude-sonnet-4-5"),
      max_tokens: 400,
      messages: [{
        role: "user",
        content: `Translate the following emergency-call utterance into ${targetName(target)}. Keep numbers and place names exactly. Return only the translation, no quotes, no commentary.\n\nSource language code: ${source}\nUtterance: ${text}`,
      }],
    }),
    signal,
  }), 10000);
  if (!res.ok) throw new Error("Claude returned HTTP " + res.status + (res.status === 401 || res.status === 403 ? " (provider rejected the key)" : ""));
  const data = await res.json();
  const out = data && data.content && data.content[0] && data.content[0].text;
  if (!out) throw new Error("empty Claude response");
  return out.trim();
}

async function translate(text, lang, target) {
  const to = targetName(target);
  if (!translationReady()) return { text: null, status: "key not set", target: to, note: "Translation: key not set" };
  const key = (lang || "auto") + "|" + to + "|" + text;
  if (cache.has(key)) return cache.get(key);
  const source = sourceCode(lang);
  try {
    const provider = translationProvider();
    const out = provider === "gemini"
      ? await translateGemini(text, source, to)
      : provider === "libre"
        ? await translateLibre(text, source, to)
        : await translateClaude(text, source, to);
    const result = { text: out, status: "ok", target: to, note: "" };
    cache.set(key, result);
    return result;
  } catch (e) {
    return { text: null, status: "error", target: to, note: "Translation unavailable: " + String(e.message || e).slice(0, 320) };
  }
}

async function selfTest() {
  if (!translationReady()) return { ok: false, message: "Key not set — add GEMINI_API_KEY to .env (translation uses Gemini automatically), then recreate the container." };
  const t0 = Date.now();
  const r = await translate("The ambulance is coming. Stay on the line.", "English", "Hindi");
  return {
    ok: r.status === "ok",
    message: r.status === "ok" ? `Translation responded: "${String(r.text).slice(0, 60)}"` : r.note,
    latencyMs: Date.now() - t0,
  };
}

module.exports = { translate, status, selfTest, LANGS, TARGETS, targetName };
