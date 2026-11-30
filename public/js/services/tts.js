// Text-to-speech wrapper (browser built-in speechSynthesis). Swappable file.
window.ANAA_TTS = (function () {
  function supported() { return "speechSynthesis" in window; }
  function speak(text, lang, onend) {
    if (!supported()) return false;
    try {
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.lang = lang || "hi-IN";
      u.rate = 0.95;
      const voices = window.speechSynthesis.getVoices();
      const v = voices.find((x) => x.lang === u.lang) || voices.find((x) => (x.lang || "").startsWith((u.lang || "").slice(0, 2)));
      if (v) u.voice = v;
      else if (onend) { /* voice missing: show text instead */ }
      u.onend = () => onend && onend(false);
      u.onerror = () => onend && onend(true);
      window.speechSynthesis.speak(u);
      return true;
    } catch (e) { return false; }
  }
  function stop() { try { window.speechSynthesis.cancel(); } catch (e) {} }
  return { supported, speak, stop };
})();
