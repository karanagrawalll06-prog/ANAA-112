// Client-side extraction notes helper. Real extraction runs on the server
// (server/lib/extraction.js). This file is the documented swap point only.
window.ANAA_Extract = (function () {
  function confidenceExplainer(score) {
    if (score == null) return "No speech yet.";
    const pct = Math.round(score * 100);
    const band = score >= 0.85 ? "high" : score >= 0.6 ? "medium — verify" : "low — re-ask";
    return `Overall speech confidence ${pct}% (${band}). It is the average of the per-sentence scores below, so they always agree.`;
  }
  return { confidenceExplainer };
})();
