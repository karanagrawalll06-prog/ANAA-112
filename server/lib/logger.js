const fs = require("fs");
const path = require("path");
const LOG_DIR = path.join(__dirname, "..", "..", "logs");
const LOG_FILE = path.join(LOG_DIR, "anaa.log");

// One append stream instead of a blocking mkdir + appendFileSync on every event.
let stream = null;
function getStream() {
  if (stream) return stream;
  try { fs.mkdirSync(LOG_DIR, { recursive: true }); } catch (e) { /* ignore */ }
  stream = fs.createWriteStream(LOG_FILE, { flags: "a" });
  stream.on("error", () => { stream = null; }); // never crash a call for logging; reopen on next event
  return stream;
}
function append(entry) {
  const line = JSON.stringify({ ts: new Date().toISOString(), ...entry }) + "\n";
  try { getStream().write(line); } catch (e) { /* never crash a call for logging */ }
}
module.exports = { append, LOG_FILE };
