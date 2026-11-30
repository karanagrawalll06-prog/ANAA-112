const fs = require("fs");
const path = require("path");
const LOG_DIR = path.join(__dirname, "..", "..", "logs");
const LOG_FILE = path.join(LOG_DIR, "anaa.log");

function ensureDir() {
  try { fs.mkdirSync(LOG_DIR, { recursive: true }); } catch (e) { /* ignore */ }
}
function append(entry) {
  ensureDir();
  const line = JSON.stringify({ ts: new Date().toISOString(), ...entry }) + "\n";
  try { fs.appendFileSync(LOG_FILE, line); } catch (e) { /* never crash a call for logging */ }
}
module.exports = { append, LOG_FILE };
