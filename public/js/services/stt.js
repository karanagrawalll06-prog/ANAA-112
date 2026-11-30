// Speech recognition wrapper (browser built-in; works best in Chrome).
// Swappable: keep all STT access behind this file.
window.ANAA_STT = (function () {
  function supported() {
    return !!(window.SpeechRecognition || window.webkitSpeechRecognition);
  }
  function create(lang, callbacks) {
    const Ctor = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!Ctor) return null;
    const rec = new Ctor();
    rec.lang = lang || "hi-IN";
    rec.interimResults = true;
    rec.continuous = true;
    rec.maxAlternatives = 1;
    rec.onresult = (ev) => {
      for (let i = ev.resultIndex; i < ev.results.length; i++) {
        const r = ev.results[i];
        const text = r[0] ? r[0].transcript : "";
        const conf = r[0] && r[0].confidence ? r[0].confidence : 0.7;
        if (r.isFinal) callbacks.onFinal && callbacks.onFinal(text, conf);
        else callbacks.onInterim && callbacks.onInterim(text, conf);
      }
    };
    rec.onerror = (ev) => callbacks.onError && callbacks.onError(ev);
    rec.onend = () => callbacks.onEnd && callbacks.onEnd();
    return rec;
  }
  const LANGS = [
    { label: "Hindi", stt: "hi-IN", tts: "hi-IN" },
    { label: "English", stt: "en-IN", tts: "en-IN" },
    { label: "Gujarati", stt: "gu-IN", tts: "gu-IN" },
    { label: "Marathi", stt: "mr-IN", tts: "mr-IN" },
    { label: "Bengali", stt: "bn-IN", tts: "bn-IN" },
    { label: "Tamil", stt: "ta-IN", tts: "ta-IN" },
  ];
  return { supported, create, LANGS };
})();
