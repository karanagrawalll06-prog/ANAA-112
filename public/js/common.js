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
  let lastData = null;
  let retryMs = 1000;
  function open() {
    try {
      ws = new WebSocket(WS_URL);
      ws.onopen = () => { retryMs = 1000; };
      // Skip identical broadcasts: a full re-render costs more than a string compare.
      ws.onmessage = (ev) => { if (ev.data === lastData) return; lastData = ev.data; try { onState(JSON.parse(ev.data)); } catch (e) {} };
      // Reconnect with backoff; polling covers the gap meanwhile.
      ws.onclose = () => { setTimeout(open, retryMs); retryMs = Math.min(retryMs * 2, 30000); };
      ws.onerror = () => { try { ws.close(); } catch (e) {} };
    } catch (e) { /* polling still runs */ }
  }
  function connect(handler) {
    onState = handler;
    open();
    // Safety net: poll every 5s while the socket is down so two pages always converge.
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
