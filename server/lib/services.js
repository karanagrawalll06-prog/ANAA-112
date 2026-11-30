// Service registry for the UI. Backed by real configuration + real tests.
const { integrations } = require("./integrations");
const translation = require("./translation");
const aiExtraction = require("./aiExtraction");
const tts = require("./tts");

function serviceStatus() {
  return integrations().map((i) => ({
    id: i.id,
    name: i.name,
    connected: i.ready,
    display: i.display,
    keyless: i.keyless,
    hint: i.hint,
  }));
}

function pipelineStatus() {
  return { translation: translation.status(), extraction: aiExtraction.status(), tts: tts.status() };
}

module.exports = { serviceStatus, pipelineStatus };
