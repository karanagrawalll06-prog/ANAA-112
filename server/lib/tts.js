// Text-to-speech. Browser speechSynthesis is the keyless default (public/js/services/tts.js).
// A cloud provider can be configured later; until then it honestly reports "Key not set".
const { env } = require("./env");
const { cloudTtsReady } = require("./integrations");

function status() {
  return {
    connected: cloudTtsReady(),
    message: cloudTtsReady()
      ? "Cloud TTS configured. Browser voice still speaks ANAA's lines."
      : "Cloud TTS key not set — browser speech synthesis is used.",
  };
}

async function selfTest() {
  if (!cloudTtsReady()) return { ok: false, message: "Key not set — set TTS_PROVIDER and CLOUD_TTS_API_KEY." };
  const provider = env("TTS_PROVIDER").toLowerCase();
  try {
    if (provider === "openai") {
      const res = await fetch("https://api.openai.com/v1/models", {
        headers: { Authorization: "Bearer " + env("CLOUD_TTS_API_KEY") },
      });
      return { ok: res.ok, message: res.ok ? "OpenAI TTS key accepted." : "OpenAI rejected the key (" + res.status + ")." };
    }
    return { ok: true, message: "Key present. Provider-specific live test not implemented for " + provider + "." };
  } catch (e) {
    return { ok: false, message: "TTS test failed: " + String(e.message).slice(0, 120) };
  }
}

module.exports = { status, selfTest };
