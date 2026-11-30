// Translation client (Stage 1/2): no key configured. Shows "Translation: key not set".
// Swappable: wire a provider here later; keep the same function signature.
window.ANAA_Translate = (function () {
  function status() { return { connected: false, message: "Translation: key not set" }; }
  return { status };
})();
