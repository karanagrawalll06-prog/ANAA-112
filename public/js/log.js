window.addEventListener("DOMContentLoaded", async () => {
  async function load() {
    try {
      const r = await fetch("/api/log");
      const d = await r.json();
      const rows = d.events.slice().reverse().map((e) =>
        `<tr><td>${ANAA.esc(new Date(e.ts).toLocaleString())}</td><td>${ANAA.esc(e.by || "")}</td><td>${ANAA.esc(e.type)}</td>
         <td>${ANAA.esc(e.field || e.detail || e.text || "")}</td><td>${ANAA.esc(e.oldValue ?? "")}</td><td>${ANAA.esc(e.newValue ?? "")}</td></tr>`
      ).join("");
      document.getElementById("rows").innerHTML = rows || `<tr><td colspan="6">No events yet.</td></tr>`;
    } catch (e) {
      document.getElementById("rows").innerHTML = `<tr><td colspan="6">Cannot reach the server.</td></tr>`;
    }
  }
  await load();
  // Coalesce bursts of state pushes (e.g. live speech) into one log refetch.
  let pending = null;
  ANAA.connect(() => { clearTimeout(pending); pending = setTimeout(load, 500); });
  document.getElementById("reset").onclick = async () => {
    if (!confirm("Delete all call data?")) return;
    await ANAA.post("/api/reset", {});
    load();
  };
});
