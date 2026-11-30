// Live connection tests for optional integrations. Every test performs a real
// request when configured; unconfigured services answer honestly with "not set".
// Errors are sanitized so keys never reach the browser or logs.
const { env, has } = require("./env");
const { translationReady, aiExtractionReady, cloudTtsReady } = require("./integrations");
const translation = require("./translation");
const aiExtraction = require("./aiExtraction");
const tts = require("./tts");

function scrub(msg) {
  let s = String(msg || "");
  for (const k of ["CLAUDE_API_KEY", "CLOUD_TTS_API_KEY", "TWILIO_AUTH_TOKEN", "TRANSLATION_API_KEY", "SMS_GATEWAY_KEY"]) {
    const v = env(k);
    if (v && v.length > 4) s = s.split(v).join("[redacted]");
  }
  return s.slice(0, 240);
}

async function headOrGet(url, headers) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 7000);
  try {
    let res = await fetch(url, { method: "GET", headers, signal: ctrl.signal });
    return { ok: res.ok || res.status === 401 || res.status === 403, status: res.status };
  } finally {
    clearTimeout(timer);
  }
}

async function testTwilio() {
  if (!has("TWILIO_ACCOUNT_SID") || !has("TWILIO_AUTH_TOKEN")) return { ok: false, message: "Not connected — set TWILIO_ACCOUNT_SID and TWILIO_AUTH_TOKEN." };
  const sid = env("TWILIO_ACCOUNT_SID");
  const auth = Buffer.from(sid + ":" + env("TWILIO_AUTH_TOKEN")).toString("base64");
  const t0 = Date.now();
  try {
    const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}.json`, {
      headers: { Authorization: "Basic " + auth },
    });
    return {
      ok: res.ok,
      message: res.ok ? "Twilio account reachable." : "Twilio rejected the credentials (" + res.status + ").",
      latencyMs: Date.now() - t0,
    };
  } catch (e) {
    return { ok: false, message: scrub(e.message) };
  }
}

async function testUrlService(id, urlKey, label) {
  if (!has(urlKey)) return { ok: false, message: "Not connected — set " + urlKey + "." };
  const t0 = Date.now();
  try {
    const r = await headOrGet(env(urlKey));
    return { ok: true, message: label + " endpoint answered (HTTP " + r.status + ").", latencyMs: Date.now() - t0 };
  } catch (e) {
    return { ok: false, message: scrub(e.message) };
  }
}

async function run(id) {
  switch (id) {
    case "translation": return translation.selfTest();
    case "extraction": return aiExtraction.selfTest();
    case "tts": return tts.selfTest();
    case "phone": return testTwilio();
    case "sms": return testUrlService(id, "SMS_GATEWAY_URL", "SMS gateway");
    case "callback": return testUrlService(id, "CALLBACK_SERVICE_URL", "Callback service");
    case "external": return testUrlService(id, "EXTERNAL_TEAMS_URL", "External teams");
    case "tower": return { ok: false, message: "Not connected — requires a carrier/telco integration." };
    case "gps": return { ok: false, message: "Not connected — requires a real location feed." };
    default: return { ok: false, message: "Unknown integration." };
  }
}

module.exports = { run };
