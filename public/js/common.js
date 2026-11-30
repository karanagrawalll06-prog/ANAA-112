// Shared frontend helpers: API calls + WebSocket with polling fallback.
(function () {
  const WS_URL = (location.protocol === "https:" ? "wss://" : "ws://") + location.host + "/ws";
  let ws = null;
  let onState = null;
  let pollTimer = null;

  async function fetchState() {
    const r = await fetch("/api/state");
    return r.json();
  }
  async function post(url, body) {
    const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body || {}) });
    if (!r.ok) { const e = await r.json().catch(() => ({})); throw new Error(e.error || ("Request failed: " + r.status)); }
    return r.json();
  }
  function connect(handler) {
    onState = handler;
    try {
      ws = new WebSocket(WS_URL);
      ws.onmessage = (ev) => { try { handler(JSON.parse(ev.data)); } catch (e) {} };
      ws.onclose = () => startPolling();
      ws.onerror = () => { try { ws.close(); } catch (e) {} startPolling(); };
    } catch (e) { startPolling(); }
    // Safety net: poll every 5s too so two pages always converge.
    startPolling();
  }
  function startPolling() {
    if (pollTimer) return;
    pollTimer = setInterval(async () => {
      if (ws && ws.readyState === 1) return;
      try { const d = await fetchState(); if (onState) onState(d); } catch (e) {}
    }, 5000);
  }
  function bucket(c) { return c >= 0.85 ? "green" : c >= 0.6 ? "amber" : "red"; }
  function esc(s) { return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); }
  window.ANAA = { fetchState, post, connect, bucket, esc };
})();
