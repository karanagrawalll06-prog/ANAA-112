/* Dispatcher console. Renders live state; edits post back to the server. */
let MAP = null;
let mapFailed = false;
let markers = [];
let current = null;
let mapSig = "";
let INSTRUCTIONS = null;
let lastTxCount = 0;
const TESTS = {};       // integration id -> {ok, message}
const TESTING = {};     // integration id -> true while a test runs

const ICONS = {
  incidentType: "🚗", breathing: "🫁", victimCount: "👥",
  condition: "❤️", location: "📍", callerLanguage: "🗣️", callQualityField: "📶",
};
const LABELS = {
  incidentType: "Incident type", breathing: "Breathing status", victimCount: "Victim count",
  condition: "Condition / injuries", location: "Location (as spoken)",
  callerLanguage: "Caller language", callQualityField: "Call quality",
};
const PLACEHOLDERS = {
  incidentType: "e.g. road accident", breathing: "e.g. not breathing", victimCount: "e.g. 2",
  condition: "e.g. unconscious; severe bleeding", location: "e.g. Andheri flyover",
};
const INCIDENT_OPTIONS = ["road accident", "fire", "cardiac", "fall", "burn", "labour", "assault"];

function clockIST() {
  const now = new Date();
  const ist = new Date(now.getTime() + (330 + now.getTimezoneOffset()) * 60000);
  const p = (n) => String(n).padStart(2, "0");
  return `${p(ist.getHours())}:${p(ist.getMinutes())}:${p(ist.getSeconds())} IST`;
}
function hms(iso) {
  try {
    const d = new Date(iso);
    const p = (n) => String(n).padStart(2, "0");
    return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
  } catch (e) { return "--:--:--"; }
}
function elapsed(iso) {
  const s = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  const m = Math.floor(s / 60);
  return String(m).padStart(2, "0") + ":" + String(s % 60).padStart(2, "0");
}
function pct(c) { return Math.round((c || 0) * 100) + "%"; }
function confClass(c) { return c >= 0.85 ? "green" : c >= 0.6 ? "amber" : "red"; }

/* ---------- left column ---------- */
function renderTranscript(st) {
  const el = document.getElementById("transcript");
  const sc = document.getElementById("txscroll");
  const prevTop = sc ? sc.scrollTop : 0;
  const grew = st.transcript.length > lastTxCount;
  const nearBottom = sc ? (sc.scrollHeight - prevTop - sc.clientHeight < 120) : true;

  if (!st.transcript.length) {
    el.innerHTML = `<div class="tiny" style="padding:12px 0">No speech yet. Type on the <a href="/caller">caller page</a> or press the mic there.</div>`;
    lastTxCount = 0;
    return;
  }
  el.innerHTML = st.transcript.map((s) => {
    const words = (s.words || []).map((w, i) =>
      `<span class="word ${w.doubtful ? "doubt" : ""}" data-sent="${s.id}" data-idx="${i}" title="Click to correct (${pct(w.conf)})">${ANAA.esc(w.w)}</span>`
    ).join(" ");
    const who = s.source === "caller-voice" ? "Caller" : "Dispatcher (typed)";
    const tgt = s.translationTarget || st.translateTarget || "English";
    const notes = String(s.translationNote || "key not set").replace(/^Translation:\s*/i, "");
    const trans = s.translation
      ? `<b>Translation (${ANAA.esc(tgt)}):</b> ${ANAA.esc(s.translation)}`
      : `<b>Translation (${ANAA.esc(tgt)}):</b> ${ANAA.esc(notes)}`;
    return `<div class="tx">
      <div class="rail"><div class="dot"></div></div>
      <div class="card">
        <div class="meta"><span>👤</span><span class="who">${who}</span><span>·</span><span>${ANAA.esc(s.lang || "")}</span><span>·</span><span>${hms(s.ts)}</span>
          <span class="confpill cbadge ${confClass(s.confidence)}">${pct(s.confidence)}</span></div>
        <div class="orig ${s.interim ? "interim" : ""}">${words}</div>
        <div class="trans">${trans}</div>
      </div></div>`;
  }).join("");

  el.querySelectorAll(".word").forEach((w) => {
    w.onclick = async () => {
      const cur = w.textContent;
      const nw = prompt("Correct this word:", cur);
      if (!nw || nw === cur) return;
      try { render(await ANAA.post("/api/correct-word", { sentenceId: w.dataset.sent, index: Number(w.dataset.idx), newWord: nw, by: "dispatcher" })); }
      catch (e) { alert(e.message); }
    };
  });

  // Keep the reading position unless a new sentence arrived and we were at the bottom.
  lastTxCount = st.transcript.length;
  if (sc) sc.scrollTop = (grew && nearBottom) ? sc.scrollHeight : prevTop;
}

function renderAna(st) {
  const el = document.getElementById("anaBlock");
  if (!st.anaUtterance) { el.innerHTML = ""; return; }
  el.innerHTML = `<div class="tx ana">
    <div class="rail"><div class="dot"></div></div>
    <div class="card">
      <div class="meta"><span>🔊</span><span class="who">ANAA (to caller, ${ANAA.esc(st.anaUtterance.lang || "")})</span>
        <span style="margin-left:auto">${hms(st.anaUtterance.ts)}</span></div>
      <div class="orig">${ANAA.esc(st.anaUtterance.text)}</div>
    </div></div>`;
}

/* ---------- middle column ---------- */
function fieldRow(name, f, opts, mini) {
  const has = !!(f && f.value);
  const cls = has ? confClass(f.confidence) : "empty";
  const label = LABELS[name];
  const icon = ICONS[name];
  if (mini) {
    return `<div class="frow mini">
      <div class="fbody">
        <div class="flabel">${label}</div>
        <div class="readonly" style="font-size:12px">${ANAA.esc(f.value || "—")}</div>
      </div>
      <div class="cbadge ${cls}">${has ? pct(f.confidence) : "—"}</div>
    </div>`;
  }
  let control;
  if (name === "incidentType") {
    control = `<input data-edit="${name}" list="incident-list" value="${ANAA.esc(f.value || "")}" placeholder="${PLACEHOLDERS[name]}">
      <datalist id="incident-list">${INCIDENT_OPTIONS.map((o) => `<option value="${o}">`).join("")}</datalist>`;
  } else if (name === "breathing") {
    const cur = f.value || "";
    control = `<select data-edit="${name}" aria-label="Breathing status">
      <option value="" ${cur === "" ? "selected" : ""}>Not stated</option>
      <option value="not breathing" ${cur === "not breathing" ? "selected" : ""}>Not breathing</option>
      <option value="breathing" ${cur === "breathing" ? "selected" : ""}>Breathing</option>
    </select>`;
  } else if (name === "victimCount") {
    control = `<input data-edit="${name}" type="number" min="1" max="99" step="1" inputmode="numeric"
      value="${ANAA.esc(f.value || "")}" placeholder="e.g. 2">`;
  } else if (name === "condition") {
    const tags = String(f.value || "").split(";").map((t) => t.trim()).filter(Boolean);
    control = `<div class="tags conf-${cls}" data-tagbox="condition">
      ${tags.map((t, i) => `<span class="tag">${ANAA.esc(t)}<button type="button" data-tagremove="${i}" title="Remove">×</button></span>`).join("")}
      <input class="taginput" data-taginput="condition" placeholder="${tags.length ? "Add another…" : "Type, then press Enter"}" aria-label="Add condition tag">
    </div>`;
  } else {
    control = `<input data-edit="${name}" value="${ANAA.esc(f.value || "")}" placeholder="${PLACEHOLDERS[name] || ""}">`;
  }

  let locMeta = "";
  if (name === "location") {
    const pin = current && current.state && current.state.form ? current.state.form.pin : null;
    locMeta = `<div class="locchips">
      ${has ? `<span class="tag ok" title="${ANAA.esc(f.value)}">✓ Spoken location</span>` : ""}
      ${pin ? `<span class="tag ok" title="${pin.lat.toFixed(4)}, ${pin.lng.toFixed(4)}">✓ Map pin</span>` : ""}
      <button type="button" class="tag off" data-info="tower" title="No carrier/telco feed. No tower ID is invented.">📡 Tower — not connected</button>
      <button type="button" class="tag off" data-info="gps" title="No real GPS received. Place the pin manually.">📍 GPS — not connected</button>
    </div>
    <div class="tiny" id="locnote" style="display:none"></div>`;
  }
  const confirmed = f && f.confirmedByCaller && has ? `<span class="confirmed">Confirmed by caller</span>` : "";
  const verify = (!has && opts && opts.length) ? `<span class="verifychip">Verify</span>` : "";
  const chips = (opts && opts.length) ? `<div class="chips">${opts.map((o) =>
    `<button class="chip" data-pick="${name}|${ANAA.esc(o)}">${ANAA.esc(o)}</button>`).join("")}</div>` : "";
  return `<div class="frow conf-${cls}">
    <div class="ficon">${icon}</div>
    <div class="fbody">
      <div class="flabel">${label}${has ? "" : ` <span class="fsub">· Not stated</span>`} ${confirmed}${verify}</div>
      ${control}${locMeta}${chips}
    </div>
    <div class="cbadge ${cls}">${has ? pct(f.confidence) : "—"}</div>
  </div>`;
}

function renderForm(st, notes) {
  const f = st.form;
  document.getElementById("form").innerHTML =
    fieldRow("incidentType", f.incidentType) +
    fieldRow("breathing", f.breathing) +
    fieldRow("victimCount", f.victimCount, f.victimOptions) +
    fieldRow("condition", f.condition) +
    fieldRow("location", f.location, f.locationOptions) +
    `<div class="mini2">${fieldRow("callerLanguage", f.callerLanguage, null, true)}${fieldRow("callQualityField", f.callQualityField, null, true)}</div>`;
  document.getElementById("notes").innerHTML = `<b>Notes</b> <span class="tiny">(auto-generated — not editable)</span>
    <div class="noteclamp" title="${ANAA.esc(notes)}">${ANAA.esc(notes)}</div>`;

  document.querySelectorAll("[data-edit]").forEach((inp) => {
    if (inp.dataset.edit === "victimCount") {
      inp.oninput = () => { inp.value = String(inp.value).replace(/[^\d]/g, "").slice(0, 2); };
    }
    inp.onchange = async () => {
      let value = inp.value;
      if (inp.dataset.edit === "victimCount") {
        const n = parseInt(value, 10);
        value = Number.isFinite(n) ? String(Math.min(99, Math.max(1, n))) : "";
        inp.value = value;
      }
      try { render(await ANAA.post("/api/field", { field: inp.dataset.edit, value, by: "dispatcher" })); }
      catch (e) { alert(e.message); }
    };
  });

  // Condition tags: compound on Enter/comma, remove on × or Backspace.
  const currentTags = () => String((current && current.state.form.condition.value) || "")
    .split(";").map((t) => t.trim()).filter(Boolean);
  const saveTags = async (tags) => {
    const value = Array.from(new Set(tags)).join("; ");
    const d = await ANAA.post("/api/field", { field: "condition", value, by: "dispatcher" });
    render(d);
    const el = document.querySelector('[data-taginput="condition"]');
    if (el) el.focus();
  };
  const tagInput = document.querySelector('[data-taginput="condition"]');
  if (tagInput) {
    tagInput.onkeydown = async (e) => {
      if (e.key === "Enter" || e.key === ",") {
        e.preventDefault();
        const v = tagInput.value.trim().replace(/[;,]+$/, "");
        if (!v) return;
        tagInput.value = "";
        try { await saveTags([...currentTags(), v]); } catch (err) { alert(err.message); }
      } else if (e.key === "Backspace" && !tagInput.value) {
        const tags = currentTags();
        if (!tags.length) return;
        tags.pop();
        try { await saveTags(tags); } catch (err) { alert(err.message); }
      }
    };
  }
  document.querySelectorAll("[data-tagremove]").forEach((b) => {
    b.onclick = async () => {
      const tags = currentTags();
      tags.splice(Number(b.dataset.tagremove), 1);
      try { await saveTags(tags); } catch (e) { alert(e.message); }
    };
  });

  // Honest tower / GPS placeholders: explain, never pretend.
  document.querySelectorAll("[data-info]").forEach((b) => {
    b.onclick = () => {
      const note = document.getElementById("locnote");
      if (!note) return;
      note.style.display = "block";
      note.textContent = b.dataset.info === "tower"
        ? "Tower ID: Not connected. There is no carrier feed, so no tower ID is shown or invented."
        : "GPS link: Not connected. Ask for a landmark, or click the map to place the pin manually.";
    };
  });

  document.querySelectorAll("[data-pick]").forEach((b) => {
    b.onclick = async () => {
      const [fld, val] = b.dataset.pick.split("|");
      try { render(await ANAA.post("/api/verify-pick", { field: fld, value: val, by: "dispatcher" })); }
      catch (e) { alert(e.message); }
    };
  });
}

/* ---------- right column ---------- */
function priorityBanner(st) {
  const s = st.suggestion;
  const p = s.priority || 3;
  const cls = p === 1 ? "" : p === 2 ? "p2" : "p3";
  const title = p === 1 ? "PRIORITY 1 — LIFE THREATENING" : p === 2 ? "PRIORITY 2 — URGENT" : "PRIORITY 3 — ASK MORE QUESTIONS";
  const sub = p === 1
    ? (st.form.breathing.value === "not breathing" ? "At least one person not breathing" : "Critical sign detected")
    : ANAA.esc(s.note || "Confirm details with the caller.");
  return `<div class="priority ${cls}"><div class="pic">${p === 1 ? "🚨" : p === 2 ? "⚠️" : "❓"}</div>
    <div><div class="ptitle">${title}</div>
    <div class="psub">${sub} · ${ANAA.esc(s.rule || "")} · ${ANAA.esc(s.ambulance || "")}</div></div></div>`;
}

function renderVerify(st) {
  const el = document.getElementById("verify");
  if (st.dispatch) { el.style.display = "none"; return; }
  el.style.display = "block";
  if (!st.verify.length) {
    el.innerHTML = `<h3>Ask the caller now</h3><div class="ok">Nothing pending. Numbers and location are captured — confirm them with the caller.</div>`;
  } else {
    el.innerHTML = `<h3>Ask the caller now</h3><ul>${st.verify.map((v) => `<li>${ANAA.esc(v)}</li>`).join("")}</ul>`;
  }
}

function renderChecklist(st) {
  const el = document.getElementById("checklist");
  if (st.dispatch) { el.style.display = "none"; return; }
  el.style.display = "block";
  const f = st.form;
  const nb = f.breathing.value === "not breathing" || (f.condition.value || "").includes("not breathing");
  const items = [
    { text: "Life-threatening sign captured" + (nb ? " (not breathing)" : ""), done: nb || (st.suggestion.priority === 1) },
    { text: f.victimCount.value ? `Victim count captured (${f.victimCount.value})` : "Victim count not stated", done: !!f.victimCount.value },
    { text: f.location.value ? `Location captured (${f.location.value})` : f.pin ? "Location pinned on map" : "Location not shared", done: !!(f.location.value || f.pin) },
  ];
  el.innerHTML = `<h3>Capture status</h3>` + items.map((i) =>
    `<div class="ck ${i.done ? "done" : ""}"><span class="box"></span><span>${ANAA.esc(i.text)}</span></div>`).join("");
}

function renderRight(st, d) {
  document.getElementById("priorityBanner").innerHTML = priorityBanner(st);
  renderVerify(st);
  renderChecklist(st);

  const units = d.nearest || [];
  document.getElementById("units").innerHTML = units.length && st.form.pin
    ? units.slice(0, 2).map((u) =>
        `<span class="unit">🚑 ${ANAA.esc(u.id)} · ${u.type}${u.etaMin != null ? " · ETA " + u.etaMin + " min" : ""} <span class="tiny">Sample</span></span>`
      ).join("")
    : `<span class="unit">🚑 Nearest sample units appear here after a map pin or typed location.</span>`;

  const btn = document.getElementById("dispatch");
  btn.disabled = !d.canDispatch;
  const sub = st.dispatch
    ? `Dispatched ${hms(st.dispatch.at)} by ${st.dispatch.by}`
    : d.canDispatch
      ? `Recommended: ${st.suggestion.ambulance}`
      : "Waiting for incident type + location";
  document.getElementById("dispatchSub").textContent = sub;
  document.getElementById("disp-hint").textContent = d.canDispatch
    ? "ANAA never dispatches on its own. Pressing this records your name and time."
    : "Disabled until incident type, priority and a location (typed or pin) exist. An unverified victim count never blocks dispatch.";

  const h = st.handoff;
  const handoffEl = document.getElementById("handoff");
  if (!h) {
    handoffEl.style.display = "none";
    handoffEl.innerHTML = "";
  } else {
    handoffEl.style.display = "block";
    handoffEl.innerHTML = `<h3>Hospital Handoff Card</h3>
    <div class="hrow"><span class="k">Condition</span><span class="v">${ANAA.esc(h.condition)}</span></div>
    <div class="hrow"><span class="k">Patients</span><span class="v">${ANAA.esc(h.patients)}</span></div>
    <div class="hrow"><span class="k">Ambulance</span><span class="v">${ANAA.esc(h.ambulanceType)}</span></div>
    <div class="hrow"><span class="k">ETA</span><span class="v">${ANAA.esc(h.eta)}</span></div>
    <div class="hrow"><span class="k">Location</span><span class="v">${ANAA.esc(h.location)}</span></div>
    <div style="margin-top:4px" class="no-print"><button class="btn sm" id="copy-h">Copy</button> <button class="btn sm" onclick="window.print()">Print</button></div>`;
    const cb = document.getElementById("copy-h");
    if (cb) cb.onclick = () => navigator.clipboard.writeText(
      `Handoff — Condition: ${h.condition}; Patients: ${h.patients}; ${h.ambulanceType}; ETA ${h.eta}; Location: ${h.location}; ${h.rule}`
    );
  }
}

function renderMore(st, d) {
  const el = document.getElementById("more-list");
  el.innerHTML = (d.services || []).map((s) => {
    const t = TESTS[s.id];
    const busy = TESTING[s.id];
    return `<div class="irow">
      <span class="iname">${ANAA.esc(s.name)}</span>
      <span class="stat ${s.connected ? "on" : "off"}">${ANAA.esc(s.display)}</span>
      <button class="btn sm itest" data-test="${s.id}" ${busy ? "disabled" : ""}>${busy ? "Testing…" : "Test"}</button>
      ${t ? `<div class="testout" style="width:100%">${t.ok ? "✅" : "⛔"} ${ANAA.esc(t.message)}</div>` : ""}
    </div>`;
  }).join("");
  el.querySelectorAll("[data-test]").forEach((b) => {
    b.onclick = async () => {
      const id = b.dataset.test;
      TESTING[id] = true;
      render(current);
      try { TESTS[id] = await ANAA.post("/api/integrations/test", { id }); }
      catch (e) { TESTS[id] = { ok: false, message: e.message }; }
      TESTING[id] = false;
      render(current);
    };
  });
}

function renderConfigCheck(c) {
  const summary = document.getElementById("config-summary");
  if (summary) {
    summary.textContent = c.geminiKeyPresent
      ? `Gemini key: detected${c.geminiKeyFormatLooksValid ? "" : " (format looks unusual)"} · provider: ${c.translationProvider}`
      : "Gemini key: not present in the container";
  }
  const out = document.getElementById("configOut");
  if (!out) return;
  out.style.display = "block";
  out.innerHTML =
    `<div><b>Configuration seen by the server</b></div>` +
    `<div>Gemini key present: ${c.geminiKeyPresent ? "yes" : "no"}${c.geminiKeyPresent ? ` (${c.geminiKeyLength} chars)` : ""}</div>` +
    `<div>Key format: ${c.geminiKeyPresent ? (c.geminiKeyFormatLooksValid ? "looks like a Google AI Studio key" : "unusual — check the paste") : "—"}</div>` +
    `<div>Translation provider: ${ANAA.esc(c.translationProvider)} (${ANAA.esc(c.translationProviderExplicit)})</div>` +
    `<div>Model: ${ANAA.esc(c.geminiModel)}</div>` +
    `<div>AI extraction provider: ${ANAA.esc(c.aiProvider)}</div>` +
    `<ul style="margin:4px 0 0 16px;padding:0">${c.hints.map((h) => `<li>${ANAA.esc(h)}</li>`).join("")}</ul>`;
}

async function loadConfigCheck() {
  try {
    const c = await fetch("/api/config-check").then((r) => r.json());
    renderConfigCheck(c);
  } catch (e) {
    const summary = document.getElementById("config-summary");
    if (summary) summary.textContent = "Could not read configuration.";
  }
}

async function loadGeminiModels() {
  const out = document.getElementById("modelsOut");
  if (!out) return;
  out.style.display = "block";
  out.textContent = "Asking Gemini which models this key can use…";
  try {
    const d = await fetch("/api/gemini/models").then((r) => r.json());
    if (!d.ok) {
      out.textContent = "Could not list models: " + d.message;
      return;
    }
    out.innerHTML = `<b>Models available to this key:</b> ` +
      d.models.slice(0, 12).map((m) => `<code>${ANAA.esc(m)}</code>`).join(", ") +
      `<div style="margin-top:3px">If the default is not listed, put one of these in <code>.env</code> as <code>GEMINI_MODEL=…</code> and recreate the container. The app also auto-picks a working model when it gets a 404.</div>`;
  } catch (e) {
    out.textContent = "Could not list models: " + e.message;
  }
}

function initMap() {
  if (mapFailed) return;
  try {
    if (typeof L === "undefined") throw new Error("Leaflet not loaded");
    MAP = L.map("map", { zoomControl: true, attributionControl: false }).setView([19.076, 72.8777], 11);
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: "© OpenStreetMap" }).addTo(MAP);
    MAP.on("click", async (e) => {
      try { render(await ANAA.post("/api/pin", { lat: e.latlng.lat, lng: e.latlng.lng, by: "dispatcher" })); }
      catch (err) { alert(err.message); }
    });
  } catch (e) {
    mapFailed = true;
    document.getElementById("map").outerHTML = `<div class="mapfallback" id="map">Map unavailable — click-to-pin needs the Leaflet map to load. Everything else keeps working; type the location instead.</div>`;
  }
}

function renderMap(st, d) {
  const chips = document.getElementById("mapChips");
  const locs = st.form.locationOptions || [];
  chips.innerHTML = locs.length
    ? locs.map((l) => `<span class="mc">Possible: ${ANAA.esc(l)}</span>`).join("")
    : st.form.pin
      ? `<span class="mc">Caller pin placed by dispatcher</span>`
      : `<span class="mc">Location not shared</span>`;
  if (mapFailed || !MAP) return;

  const sig = JSON.stringify({ p: st.form.pin, u: (d.nearest || []).slice(0, 3).map((x) => x.id) });
  if (sig === mapSig) return;
  mapSig = sig;
  markers.forEach((m) => { try { MAP.removeLayer(m); } catch (e) {} });
  markers = [];
  (d.nearest || []).slice(0, 3).forEach((u) => {
    markers.push(L.marker([u.lat, u.lng]).addTo(MAP).bindPopup(`${u.id} (${u.type}) — Sample unit`));
  });
  if (st.form.pin) {
    markers.push(L.circleMarker([st.form.pin.lat, st.form.pin.lng], { radius: 9, color: "#c1121f", fillColor: "#c1121f", fillOpacity: .9 })
      .addTo(MAP).bindPopup("Caller pin (placed by dispatcher)"));
    MAP.setView([st.form.pin.lat, st.form.pin.lng], 13);
  }
}

/* ---------- audio + call context tabs ---------- */
function lastWords(st, n) {
  const words = st.transcript.flatMap((s) => (s.words || []));
  return words.slice(-n);
}

function renderAudio(st) {
  const fresh = st.audio && st.audio.updatedAt && (Date.now() - new Date(st.audio.updatedAt).getTime() < 10000);
  const level = fresh ? st.audio.level : 0;
  const meter = document.getElementById("audioMeter");
  if (meter) meter.value = st.listening && fresh ? level : 0;
  const text = document.getElementById("audioMeterText");
  if (text) {
    if (!st.listening) text.textContent = "No microphone open — typed mode. The typed box is fully usable.";
    else if (!fresh) text.textContent = "Mic is open but no level has arrived yet. Check the caller tab's microphone permission.";
    else text.textContent = `Live from caller page · level ${level}/100 · session peak ${st.audio.peak}/100 · updated ${hms(st.audio.updatedAt)}`;
  }
  const conf = document.getElementById("audioConf");
  if (conf) { conf.textContent = pct(st.callQuality.score); conf.className = st.callQuality.score >= 0.85 ? "ok" : st.callQuality.score >= 0.6 ? "mid" : "low"; }
  const l3 = lastWords(st, 3);
  const l3el = document.getElementById("audioLast3");
  if (l3el) {
    if (!l3.length) l3el.textContent = "—";
    else {
      const min = Math.min(...l3.map((w) => w.conf));
      const avg = l3.reduce((a, w) => a + w.conf, 0) / l3.length;
      l3el.textContent = `${pct(avg)} (lowest ${pct(min)})`;
      l3el.className = min < 0.6 ? "low" : "ok";
    }
  }
  const badge = document.getElementById("audioLowBadge");
  if (badge) badge.style.display = st.callQuality.audioLow ? "flex" : "none";
  const silence = document.getElementById("audioSilence");
  if (silence) {
    silence.textContent = st.listening
      ? `Silence prompt: stage ${st.silent.stage} of 2${st.silent.takeOver ? " — dispatcher alerted: Silent call. Take over." : "."}`
      : "Silence prompts run only while the caller microphone is open.";
  }
}

function safetyFor(st) {
  if (!INSTRUCTIONS) return "";
  const map = INSTRUCTIONS.safety_lines || {};
  const c = ((st.form.condition.value || "") + " " + (st.form.breathing.value || "")).toLowerCase();
  for (const key of Object.keys(map)) {
    if (key !== "default" && c.includes(key.replace(/_/g, " "))) return map[key];
  }
  if (c.includes("not breathing")) return map.not_breathing || map.default || "";
  return map.default || "";
}

function renderContext(st, d) {
  const rows = [
    ["Call ID", st.id],
    ["Started", new Date(st.startedAt).toLocaleString()],
    ["Elapsed", elapsed(st.startedAt)],
    ["Operator", "D-417 (console operator)"],
    ["Caller language", st.form.callerLanguage.value || "Not stated"],
    ["Translate target", st.translateTarget || "English"],
    ["Call quality", st.form.callQualityField.value || "—"],
    ["ANAA voice", st.anaMuted ? "Muted — dispatcher has taken over" : "On"],
    ["Safety lines", st.safetyLinesOn ? "On (fixed text)" : "Off by dispatcher"],
    ["Listening", st.listening ? "Caller mic open" : "Typed mode"],
    ["Phone line", "Not connected"],
    ["Caller number", "Not received — no phone line"],
    ["SMS location link", "Not connected"],
    ["Tower / GPS match", "Not connected — never invented"],
    ["Keyword extraction", "Local data/vocab.json (active)"],
    ["AI extraction", (d.pipeline && d.pipeline.extraction && d.pipeline.extraction.message) || "Key not set"],
    ["Translation", (d.pipeline && d.pipeline.translation && d.pipeline.translation.message) || "Key not set"],
  ];
  const el = document.getElementById("ctxList");
  if (el) {
    el.innerHTML = `<div class="handoff" style="margin:0">` + rows.map(([k, v]) =>
      `<div class="hrow"><span class="k">${ANAA.esc(k)}</span><span class="v">${ANAA.esc(v)}</span></div>`).join("") + `</div>`;
  }
  const cs = document.getElementById("ctxSafety");
  if (cs) {
    const line = safetyFor(st);
    cs.innerHTML = st.safetyLinesOn
      ? `<b>Fixed safety line for this call:</b> ${ANAA.esc(line || "None selected.")} <span class="tiny">— from rules/instructions.json, never generated.</span>`
      : "Safety lines are switched off by the dispatcher.";
  }
}

function initTabs() {
  const buttons = Array.from(document.querySelectorAll(".tabs button[data-tab]"));
  buttons.forEach((b) => {
    b.onclick = () => {
      buttons.forEach((x) => x.classList.toggle("active", x === b));
      ["transcript", "audio", "context"].forEach((t) => {
        const pane = document.getElementById("tab-" + t);
        if (!pane) return;
        if (t === b.dataset.tab) pane.style.display = pane.classList.contains("left-tab") ? "flex" : "block";
        else pane.style.display = "none";
      });
    };
  });
}

/* ---------- main render ---------- */
function render(d) {
  if (!d || !d.state) return;
  current = d;
  const st = d.state;

  // header / bar
  document.getElementById("calltimer").textContent = elapsed(st.startedAt);
  document.getElementById("statusChip").textContent = st.dispatch ? "Dispatched" : "In Progress";
  document.getElementById("formChip").textContent = st.dispatch ? "Dispatched" : "In Progress";

  // language selectors
  const langSel = document.getElementById("callerlang");
  if (langSel.options.length === 0) {
    ["Hindi", "English", "Gujarati", "Marathi", "Bengali", "Tamil"].forEach((l) => {
      const o = document.createElement("option"); o.value = l; o.textContent = l; langSel.appendChild(o);
    });
    langSel.onchange = async () => { try { render(await ANAA.post("/api/language", { language: langSel.value })); } catch (e) {} };
  }
  langSel.value = st.form.callerLanguage.value || "Hindi";

  const tSel = document.getElementById("translateSel");
  const targets = (d.pipeline && d.pipeline.translation && d.pipeline.translation.targets) || ["English", "Hindi", "Gujarati", "Marathi", "Bengali", "Tamil"];
  if (tSel.options.length !== targets.length) {
    tSel.innerHTML = targets.map((t) => `<option value="${ANAA.esc(t)}">${ANAA.esc(t)}</option>`).join("");
    tSel.onchange = async () => {
      try { render(await ANAA.post("/api/translate-target", { target: tSel.value, by: "dispatcher" })); } catch (e) { alert(e.message); }
    };
  }
  tSel.value = st.translateTarget || "English";
  const trReady = d.pipeline && d.pipeline.translation && d.pipeline.translation.connected;
  tSel.title = trReady ? "Translations are generated by the configured provider." : "Key not set — the transcript shows the original words only.";

  // alerts
  const nb = st.form.breathing.value === "not breathing" || (st.form.condition.value || "").includes("not breathing");
  document.getElementById("breathAlert").style.display = nb ? "flex" : "none";
  document.getElementById("audioAlert").style.display = st.callQuality.audioLow ? "flex" : "none";
  document.getElementById("speechConf").textContent = pct(st.callQuality.score);
  document.getElementById("speechConf").className = st.callQuality.score >= 0.85 ? "ok" : st.callQuality.score >= 0.6 ? "mid" : "low";
  document.getElementById("wordsStat").textContent = String(st.transcript.reduce((a, s) => a + (s.words ? s.words.length : 0), 0));
  document.getElementById("lineStat").textContent = st.callQuality.label;
  document.getElementById("liveConf").textContent = pct(st.callQuality.score);

  renderTranscript(st);
  renderAna(st);

  document.getElementById("listenState").innerHTML = st.listening
    ? '<span class="on">🎤 Listening… (caller mic live)</span>'
    : '🎤 Not listening — typed mode (still fully usable)';
  document.getElementById("listenBars").className = "bars" + (st.listening ? "" : " paused");

  renderForm(st, d.notes);
  renderRight(st, d);
  renderMore(st, d);
  renderMap(st, d);
  renderAudio(st);
  renderContext(st, d);

  // flags
  const prank = document.getElementById("prankBar");
  if (st.prank.flagged && st.prank.status === "suspected") {
    prank.style.display = "flex";
    prank.innerHTML = `Possible blank or prank call — almost nothing meaningful for 15s.
      <button class="btn sm" id="pr-y">Confirm</button><button class="btn sm" id="pr-n">Dismiss</button>`;
    document.getElementById("pr-y").onclick = async () => { try { render(await ANAA.post("/api/prank", { status: "confirmed" })); } catch (e) {} };
    document.getElementById("pr-n").onclick = async () => { try { render(await ANAA.post("/api/prank", { status: "dismissed" })); } catch (e) {} };
  } else prank.style.display = "none";

  document.getElementById("silentBar").style.display = st.silent.takeOver ? "block" : "none";
  document.getElementById("takeover-btn").textContent = st.anaMuted ? "☎ Resume ANAA voice" : "☎ Take Over Call";
  document.getElementById("safety-btn").textContent = "Safety lines: " + (st.safetyLinesOn ? "ON" : "OFF");
  document.title = (st.dispatch ? "Dispatched" : "Live call") + " — ANAA Console (Prototype)";
}

/* ---------- boot ---------- */
window.addEventListener("DOMContentLoaded", async () => {
  document.getElementById("clock").textContent = clockIST();
  setInterval(() => { document.getElementById("clock").textContent = clockIST(); }, 1000);
  setInterval(() => {
    if (current) document.getElementById("calltimer").textContent = elapsed(current.state.startedAt);
  }, 1000);

  initMap();
  initTabs();
  const cfgBtn = document.getElementById("config-btn");
  if (cfgBtn) cfgBtn.onclick = loadConfigCheck;
  const modelsBtn = document.getElementById("models-btn");
  if (modelsBtn) modelsBtn.onclick = loadGeminiModels;
  loadConfigCheck();
  try { INSTRUCTIONS = await fetch("/api/instructions").then((r) => r.json()); } catch (e) { INSTRUCTIONS = null; }
  try { render(await ANAA.fetchState()); }
  catch (e) { document.getElementById("transcript").innerHTML = `<div class="alert alert-amber">Cannot reach the server. Is docker-compose running?</div>`; }
  ANAA.connect(render);

  document.getElementById("dispatch").onclick = async () => {
    const name = prompt("Dispatcher name (recorded in the log):", "Dispatcher") || "Dispatcher";
    try { render(await ANAA.post("/api/dispatch", { dispatcher: name })); }
    catch (e) { alert(e.message); }
  };
  document.getElementById("takeover-btn").onclick = async () => {
    try { render(await ANAA.post("/api/takeover", { muted: !(current && current.state.anaMuted), by: "dispatcher" })); }
    catch (e) { alert(e.message); }
  };
  document.getElementById("safety-btn").onclick = async () => {
    try { render(await ANAA.post("/api/safety-toggle", { on: !(current && current.state.safetyLinesOn) })); }
    catch (e) { alert(e.message); }
  };
  document.getElementById("reset-btn").onclick = async () => {
    if (!confirm("Delete all call data and start fresh? This is logged.")) return;
    try { render(await ANAA.post("/api/reset", {})); } catch (e) { alert(e.message); }
  };
});
