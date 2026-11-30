// Developer helper: test every optional integration from the command line.
// Usage:
//   node scripts/test-integrations.js
// Reads a local .env (if present) plus real environment variables.
require("../server/lib/env").loadEnv();
const { integrations } = require("../server/lib/integrations");
const tests = require("../server/lib/integrationTests");

(async () => {
  const list = integrations();
  console.log("ANAA integration self-test");
  console.log("Prototype. Not connected to real emergency services.\n");
  for (const s of list) {
    process.stdout.write(`${s.name.padEnd(34)} [${s.display}] `);
    if (!s.ready && s.id !== "tower" && s.id !== "gps") {
      console.log("-> skipped (not configured)");
      continue;
    }
    const r = await tests.run(s.id);
    console.log(`-> ${r.ok ? "OK" : "FAIL"}: ${r.message}${r.latencyMs ? ` (${r.latencyMs} ms)` : ""}`);
  }
  console.log("\nKeyless features (form, transcript, rules, map, log, browser voice) do not need any of the above.");
})();
