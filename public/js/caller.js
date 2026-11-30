/* Caller page: typed box + mic (browser STT) + ANAA voice (browser TTS).
   Every state change is posted so the dispatcher console stays in sync. */
let rec = null;
let listening = false;
let silenceTimer = null;
let silenceStage = 0;
let lastSpokenCount = 0;
let readbackTimer = null;
let instructions = null;
let currentLang = "Hindi";
let anaMuted = false;

const LANGMAP = { Hindi: "hi-IN", English: "en-IN", Gujarati: "gu-IN", Marathi: "mr-IN", Bengali: "bn-IN", Tamil: "ta-IN" };

function post(url, body) { return ANAA.post(url, body || {}).catch(() => null); }

function setAnaLine(text) {
  document.getElementById("ana-line").textContent = "ANAA: " + text;
}

function speak(text, kind) {
  setAnaLine(text);
  post("/api/ana-said", { text, kind: kind || "speech" });
  if (anaMuted) { document.getElementById("tts-note").textContent = "ANAA muted by dispatcher — text only."; return; }
  if (!window.ANAA_TTS.supported()) {
    document.getElementById("tts-note").textContent = "Voice not available in this browser — showing the text instead.";
    return;
  }
  const ok = window.ANAA_TTS.speak(text, LANGMAP[currentLang] || "hi-IN", () => {});
  if (!ok) document.getElementById("tts-note").textContent = "Voice not available — showing the text instead.";
  else document.getElementById("tts-note").textContent = "";
}

async function sendText(text, source, interim) {
  if (!text.trim()) return;
  post("/api/transcript", { text, lang: currentLang, source: source || "typed", interim: !!interim });
  lastSpeechAt = Date.now();
  silenceStage = 0;
  if (!interim) resetSilence();
}

let lastSpeechAt = Date.now();

function resetSilence() {
  clearTimeout(silenceTimer);
  silenceTimer = setTimeout(async () => {
    if (!listening) return;
    silenceStage += 1;
    await post("/api/silence", { stage: silenceStage });
    if (silenceStage === 1) {
      speak("Are you still there? Please say something.");
      resetSilence();
    } else {
      document.getElementById("silent-note").textContent = "Silent call. A dispatcher will take over.";
    }
  }, 6000);
}

function summaryFrom(form) {
  const parts = [];
  if (form.victimCount.value) parts.push(`${form.victimCount.value} ${form.victimCount.value === "1" ? "person" : "people"} injured`);
  if (form.breathing.value === "not breathing") parts.push("one not breathing");
  else if (form.condition.value) parts.push(form.condition.value.split("; ").slice(0, 2).join(", "));
  if (form.location.value) parts.push(`near ${form.location.value}`);
  if (!parts.length) parts.push("your emergency");
  return parts.join(", ");
}

async function readBack() {
  const d = await ANAA.fetchState().catch(() => null);
  if (!d) return;
  const form = d.state.form;
  const safety = d.state.safetyLinesOn && instructions ? pickSafety(form) : "";
  const summary = summaryFrom(form);
  const text = `I understood: ${summary}. Help is being arranged. Stay on the line. Is this correct?`;
  speak(text, "readback");
  post("/api/readback", { text });
  if (safety) setTimeout(() => speak(safety), 4500);
}

function pickSafety(form) {
  const map = instructions.safety_lines || {};
  const c = (form.condition.value || "") + " " + (form.breathing.value || "");
  for (const key of Object.keys(map)) {
    if (key !== "default" && c.toLowerCase().includes(key.replace(/_/g, " "))) return map[key];
  }
  if (c.includes("not breathing")) return map.not_breathing || map.default;
  return map.default || "";
}

function startMic() {
  if (!window.ANAA_STT.supported()) {
    document.getElementById("mic-note").textContent = "Speech recognition is not supported in this browser (try Chrome). The typed box below works fully.";
    return;
  }
  if (listening) {
    listening = false;
    document.getElementById("mic").classList.remove("live");
    document.getElementById("mic-note").textContent = "Mic stopped. Typed box still works.";
    post("/api/listening", { listening: false });
    try { rec && rec.stop(); } catch (e) {}
    clearTimeout(silenceTimer);
    return;
  }
  rec = window.ANAA_STT.create(LANGMAP[currentLang] || "hi-IN", {
    onInterim: (t) => sendText(t, "caller-voice", true),
    onFinal: (t) => sendText(t, "caller-voice", false),
    onError: () => {
      document.getElementById("mic-note").textContent = "I'm having trouble hearing you. A dispatcher will help. (Voice engine down. Take over.)";
      listening = false;
      document.getElementById("mic").classList.remove("live");
      post("/api/listening", { listening: false });
    },
    onEnd: () => { if (listening) { try { rec.start(); } catch (e) { listening = false; } } },
  });
  if (!rec) return;
  try {
    rec.start();
    listening = true;
    document.getElementById("mic").classList.add("live");
    document.getElementById("mic-note").textContent = "Listening… speak naturally, mixing languages is fine.";
    post("/api/listening", { listening: true });
    lastSpeechAt = Date.now();
    silenceStage = 0;
    resetSilence();
    startMeter();
  } catch (e) {
    document.getElementById("mic-note").textContent = "Could not start the microphone. Check browser permissions. Typed box still works.";
  }
}

function startMeter() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return;
  navigator.mediaDevices.getUserMedia({ audio: true }).then((stream) => {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    const ctx = new Ctx();
    const src = ctx.createMediaStreamSource(stream);
    const an = ctx.createAnalyser();
    src.connect(an);
    const data = new Uint8Array(an.frequencyBinCount);
    const meter = document.getElementById("meter");
    let lastPost = 0;
    (function tick() {
      if (!listening) { try { stream.getTracks().forEach((t) => t.stop()); ctx.close(); } catch (e) {} return; }
      an.getByteTimeDomainData(data);
      let sum = 0;
      for (let i = 0; i < data.length; i++) sum += Math.abs(data[i] - 128);
      const level = Math.min(100, Math.round((sum / data.length) * 4));
      meter.value = level;
      const now = Date.now();
      if (now - lastPost > 700) {
        lastPost = now;
        post("/api/audio-level", { level });
      }
      requestAnimationFrame(tick);
    })();
  }).catch(() => {});
}

window.addEventListener("DOMContentLoaded", async () => {
  instructions = await fetch("/api/instructions").then((r) => r.json()).catch(() => null);

  const langbtns = document.getElementById("langbtns");
  window.ANAA_STT.LANGS.forEach((l) => {
    const b = document.createElement("button");
    b.className = "btn sm";
    b.textContent = l.label;
    b.onclick = async () => {
      currentLang = l.label;
      await post("/api/language", { language: currentLang });
      Array.from(langbtns.children).forEach((c) => (c.style.background = ""));
      b.style.background = "#dbeafe";
      document.getElementById("mic-note").textContent = "Language set to " + l.label + ". Mixing languages is still fine.";
    };
    langbtns.appendChild(b);
    if (l.label === "Hindi") b.style.background = "#dbeafe";
  });

  if (!window.ANAA_STT.supported()) {
    document.getElementById("mic-note").textContent = "Speech recognition is not supported in this browser (try Chrome). The typed box below works fully.";
  }

  document.getElementById("mic").onclick = startMic;
  document.getElementById("send").onclick = async () => {
    const box = document.getElementById("typed");
    if (!box.value.trim()) return;
    await sendText(box.value, "typed", false);
    box.value = "";
    document.getElementById("send-note").textContent = "Sent to the dispatcher.";
  };
  document.getElementById("typed").addEventListener("keydown", (e) => {
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) document.getElementById("send").click();
  });

  document.getElementById("yes").onclick = async () => {
    const r = await post("/api/confirm-bulk", {});
    speak("Thank you. Those details are confirmed. Stay on the line, help is being arranged.");
    if (r && r.confirmed) document.getElementById("send-note").textContent = "Confirmed: " + r.confirmed.join(", ");
  };
  document.getElementById("correct").onclick = () => {
    document.getElementById("typed").focus();
    speak("Please type or say the correction. One sentence at a time.");
  };
  document.getElementById("mute").onclick = async () => {
    const d = await ANAA.fetchState().catch(() => null);
    const next = d ? !d.state.anaMuted : !anaMuted;
    try {
      const r = await ANAA.post("/api/takeover", { muted: next, by: "caller" });
      anaMuted = r.state.anaMuted;
    } catch (e) { anaMuted = next; }
    document.getElementById("mute").textContent = anaMuted ? "Unmute ANAA" : "Mute ANAA";
    if (anaMuted) window.ANAA_TTS.stop();
    document.getElementById("tts-note").textContent = anaMuted ? "ANAA muted — text only." : "";
  };

  // Keep local flags in sync with the dispatcher console.
  ANAA.connect((d) => {
    anaMuted = d.state.anaMuted;
    document.getElementById("mute").textContent = anaMuted ? "Unmute ANAA" : "Mute ANAA";
    if (anaMuted) window.ANAA_TTS.stop();
    document.getElementById("ask").textContent = d.state.verify.length ? "Next question: " + d.state.verify[0] : "";
    // Auto read-back once per new final sentence.
    const finals = d.state.transcript.filter((s) => s.final).length;
    if (finals > lastSpokenCount) {
      lastSpokenCount = finals;
      clearTimeout(readbackTimer);
      readbackTimer = setTimeout(() => { if (!anaMuted) readBack(); }, 1500);
    }
  });

  speak("112 emergency. Please tell me what happened. Where are you?");
  const start = Date.now();
  setInterval(() => {
    const s = Math.floor((Date.now() - start) / 1000);
    document.getElementById("timer").textContent = String(Math.floor(s / 60)).padStart(2, "0") + ":" + String(s % 60).padStart(2, "0");
  }, 1000);
});
