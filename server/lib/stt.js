// Server-side speech-to-text stub. Real recognition runs in the browser (public/js/services/stt.js).
// This file exists so the pipeline stage can be swapped later (e.g. cloud STT).
function sttStatus() {
  return { connected: false, message: "Server STT not connected — browser speech recognition is used on /caller." };
}
module.exports = { sttStatus };
