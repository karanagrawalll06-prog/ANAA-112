// Minimal .env loader (no dependencies). Real env vars always win.
const fs = require("fs");
const path = require("path");

function loadEnv(file) {
  const target = file || path.join(__dirname, "..", "..", ".env");
  let txt = "";
  try { txt = fs.readFileSync(target, "utf8"); } catch (e) { return; } // no .env = fine
  for (const line of txt.split(/\r?\n/)) {
    if (!line || /^\s*#/.test(line)) continue;
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (!m) continue;
    let v = m[2];
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    if (process.env[m[1]] === undefined && v !== "") process.env[m[1]] = v;
  }
}

function env(key, fallback) {
  const v = (process.env[key] || "").trim();
  return v || (fallback === undefined ? "" : fallback);
}
function has(key) { return !!env(key); }

module.exports = { loadEnv, env, has };
