// Optional integrations. Every one is OFF unless configured. Nothing is faked:
// when not configured we report "Key not set" / "Not connected" and the keyless
// core keeps working. Values are never returned to the browser.
const { env, has } = require("./env");

function translationProvider() {
  const p = env("TRANSLATION_PROVIDER").toLowerCase();
  if (p) return p; // explicit setting wins
  // Convenience: a Gemini key on its own turns translation on.
  return has("GEMINI_API_KEY") ? "gemini" : "";
}

function translationReady() {
  const p = translationProvider();
  if (p === "gemini") return has("GEMINI_API_KEY");
  if (p === "libre") return has("TRANSLATION_API_URL");
  if (p === "claude") return has("CLAUDE_API_KEY");
  return false;
}

// Gemini wins if both are present; otherwise Claude. Reported to the UI.
function aiProvider() {
  if (has("GEMINI_API_KEY")) return "Gemini";
  if (has("CLAUDE_API_KEY")) return "Claude";
  return null;
}
function aiExtractionReady() {
  return !!aiProvider();
}

function cloudTtsReady() {
  const p = env("TTS_PROVIDER").toLowerCase();
  if (p === "openai" || p === "elevenlabs") return has("CLOUD_TTS_API_KEY");
  return false;
}

function integrations() {
  return [
    {
      id: "translation",
      name: "Translation (live transcript)",
      ready: translationReady(),
      display: translationReady() ? "Configured" : "Key not set",
      keyless: "Shows the original words + \"Translation: key not set\".",
      hint: "GEMINI: TRANSLATION_PROVIDER=gemini + GEMINI_API_KEY. Or libre + TRANSLATION_API_URL, or claude + CLAUDE_API_KEY.",
    },
    {
      id: "extraction",
      name: "AI extraction (Gemini / Claude)",
      ready: aiExtractionReady(),
      display: aiExtractionReady() ? `${aiProvider()} configured` : "Key not set",
      keyless: "Local keyword extractor from data/vocab.json runs on every sentence.",
      hint: "Set GEMINI_API_KEY (preferred) or CLAUDE_API_KEY. Optional; rules still decide priority.",
    },
    {
      id: "tts",
      name: "Cloud text-to-speech",
      ready: cloudTtsReady(),
      display: cloudTtsReady() ? "Configured" : "Key not set",
      keyless: "Browser speech synthesis speaks ANAA's fixed lines.",
      hint: "Set TTS_PROVIDER=openai|elevenlabs and CLOUD_TTS_API_KEY.",
    },
    {
      id: "phone",
      name: "Phone line (Twilio)",
      ready: has("TWILIO_ACCOUNT_SID") && has("TWILIO_AUTH_TOKEN"),
      display: has("TWILIO_ACCOUNT_SID") && has("TWILIO_AUTH_TOKEN") ? "Configured" : "Not connected",
      keyless: "Caller page simulates the line in the browser.",
      hint: "Set TWILIO_ACCOUNT_SID and TWILIO_AUTH_TOKEN.",
    },
    {
      id: "sms",
      name: "SMS location link",
      ready: has("SMS_GATEWAY_URL") && has("SMS_GATEWAY_KEY"),
      display: has("SMS_GATEWAY_URL") && has("SMS_GATEWAY_KEY") ? "Configured" : "Not connected",
      keyless: "Dispatcher can place the pin by hand on the map.",
      hint: "Set SMS_GATEWAY_URL and SMS_GATEWAY_KEY.",
    },
    {
      id: "callback",
      name: "Auto-callback",
      ready: has("CALLBACK_SERVICE_URL"),
      display: has("CALLBACK_SERVICE_URL") ? "Configured" : "Not connected",
      keyless: "Not used; no callback is ever claimed.",
      hint: "Set CALLBACK_SERVICE_URL.",
    },
    {
      id: "external",
      name: "External teams loop-in",
      ready: has("EXTERNAL_TEAMS_URL"),
      display: has("EXTERNAL_TEAMS_URL") ? "Configured" : "Not connected",
      keyless: "Checkboxes are visible but disabled.",
      hint: "Set EXTERNAL_TEAMS_URL.",
    },
    {
      id: "tower",
      name: "Tower info",
      ready: false,
      display: "Not connected",
      keyless: "Never shown; no tower ID is ever invented.",
      hint: "Requires a carrier/telco integration.",
    },
    {
      id: "gps",
      name: "Live GPS match",
      ready: false,
      display: "Not connected",
      keyless: "Shows \"Location not shared\" until real coordinates arrive.",
      hint: "Requires the SMS link or a phone-line location feed.",
    },
  ];
}

// Non-secret diagnostics for the More panel. Never returns key material.
function configCheck() {
  const key = env("GEMINI_API_KEY");
  const explicitProvider = env("TRANSLATION_PROVIDER");
  const provider = translationProvider();
  const looksValid = key ? (/^AIza[0-9A-Za-z_\-]{20,}$/.test(key) || /^AQ\.[0-9A-Za-z_.\-]{20,}$/.test(key)) : false;
  const hints = [];
  if (!key) {
    hints.push("GEMINI_API_KEY is empty inside the container. Put it in .env next to docker-compose.yml, then run: docker-compose up -d --build");
  } else if (!looksValid) {
    hints.push("A Gemini key was found but it does not look like a Google AI Studio key (usually starts with AIza). Check for quotes, spaces or a truncated paste.");
  }
  if (!explicitProvider && key) hints.push("TRANSLATION_PROVIDER is empty, so Gemini is used automatically. You can leave it empty.");
  hints.push("After changing .env, the container must be recreated; env vars are read only at startup.");
  hints.push("If Test reports 400: key invalid. 403: enable the Generative Language API or remove key restrictions. 404: set GEMINI_MODEL=gemini-2.0-flash.");
  return {
    geminiKeyPresent: !!key,
    geminiKeyLength: key ? key.length : 0,
    geminiKeyFormatLooksValid: key ? looksValid : null,
    geminiModel: env("GEMINI_MODEL") || "auto (picked from the key's model list)",
    translationProvider: provider || "none",
    translationProviderExplicit: explicitProvider || "(auto)",
    translationReady: translationReady(),
    aiProvider: aiProvider() || "none",
    hints,
  };
}

module.exports = { integrations, translationProvider, translationReady, aiProvider, aiExtractionReady, cloudTtsReady, configCheck };
