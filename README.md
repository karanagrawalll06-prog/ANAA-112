# ANAA — "Andaz Apna Apna" (Prototype)

**Prototype. Not connected to real emergency services. Do not use in a real emergency.**

ANAA is an open-source co-pilot for 112 emergency call-takers in India.
A caller speaks. ANAA writes down what they said, pulls out key facts, and suggests
a priority and ambulance type. **The dispatcher checks, edits and decides.
ANAA NEVER dispatches on its own. A human always presses the button.**

## Run it (no coding, no keys, no `.env` file)

You need only **Docker Desktop** installed and running.

1. Open a terminal in this folder (the one with `docker-compose.yml`).
2. Run:
   ```
   docker-compose up --build
   ```
3. Open **http://localhost:3001**.
   You will see the real Dispatcher Console — not a default server page.

No keys and no `.env` are required. Docker's port mapping is `3001:3000` because
port 3000 was already used on the build machine; change it back in
`docker-compose.yml` if your port 3000 is free.

Stop with `Ctrl+C`, then `docker-compose down`.

Without Docker (developers): `npm install` then `npm start` (serves port 3000 by
default; set `PORT=3001` if 3000 is busy).

## Screens

- `/console` — Dispatcher Console. Left: live transcript, **Audio** tab and **Call
  Context** tab. Middle: incident form that fills itself. Right: priority, the single
  "Ask the caller now" verify box, checklist, map, dispatch button, handoff card.
- `/caller` — caller page. Big mic (browser speech recognition, best in Chrome),
  six-language selector, typed box that always works.
- `/log` — every call, edit and decision (who, when, old value, new value), with
  "Delete call data".

State is shared live between pages over WebSocket (with polling fallback).

### What the Audio and Call Context tabs are

- **Audio** is real, measured data only: the live microphone level sent by the caller
  page's own analyser, the overall speech confidence (average of sentence scores),
  the last three words' confidence, the low-audio badge (3 low-confidence words in a
  row) and the silence-prompt stage. With no mic open it says "No microphone open —
  typed mode". It does not invent a "background noise" number.
- **Call Context** is the call's factual context: call ID, start time, elapsed,
  operator, caller language, translate target, call quality, whether ANAA is muted,
  whether safety lines are on, whether the caller mic is open, and the honest status
  of every integration (phone line, caller number, SMS, tower/GPS, keyword and AI
  extraction, translation). It also shows the fixed safety line that applies to this
  call and where it comes from.

## Incident form controls

- **Breathing status** is a dropdown: Not stated / Not breathing / Breathing. Choosing it overrides extracted text and re-runs triage immediately.
- **Victim count** accepts whole numbers 1–99 only. The server rejects letters, zero and out-of-range values, so the rules never see an impossible count.
- **Condition / injuries** is a tag field. Type and press **Enter** (or comma) to add a tag; press **×** or Backspace to remove one. Tags compound, and they re-evaluate priority. Duplicates are removed.
- **Location** shows two green tags only for things that are real: "Spoken location" and "Map pin" (placed by you). **Tower — not connected** and **GPS — not connected** are grey placeholders; click them to read why. No tower ID, GPS accuracy or "GPS matched" tick is ever invented.
- **Scrolling:** only the transcript list scrolls. The tabs, language controls, alerts, confidence stats and the listening bar stay pinned, and your reading position is kept when new lines arrive.
- All four edits are logged with old and new values, and manual edits always win over later extraction.

## Try the acceptance test (2 minutes)

1. `docker-compose up --build`, open http://localhost:3001.
2. Open `/caller` in a second tab. In the text box type exactly:
   `Andheri flyover pe accident ho gaya, do log hain, ek behosh hai aur saans nahi le raha.`
   Press **Send**.
3. On `/console`, within 2 seconds: incident type **road accident**, **2 people**,
   breathing **not breathing**, location **"Andheri flyover"**, **Priority 1**, an
   **ALS (advanced)** ambulance and the rule **"Rule: not breathing = Priority 1"**.
4. Dispatch is disabled until a location exists; click the map to pin, then press
   **Confirm and Dispatch** with your name. Nearest Sample unit, ETA and Handoff Card
   appear. An unverified victim count never blocks.
5. In Chrome press the mic and speak the same sentence (Hindi works too — the
   vocabulary covers Devanagari, Tamil, Bengali and Gujarati script as well as
   romanised text). Click any word to correct it; extraction re-runs. Edit a field and
   check `/log` for old → new values.

## Using Gemini (optional)

One key can power both translation and AI extraction.

1. Copy `.env.example` to `.env`.
2. Set:
   ```
   GEMINI_API_KEY=your-key-here
   ```
   That is enough. `TRANSLATION_PROVIDER` and `GEMINI_MODEL` are optional; leave them
   blank and ANAA asks Google which models the key can use and picks one automatically.
3. `docker-compose up --build` again.
4. In the console, open **More → Check configuration**, then **Test** next to
   Translation and AI extraction. Both perform real requests and report OK or the
   actual error. **List Gemini models** shows exactly what your key can use.
5. The **Translate to** menu in the live transcript now offers English, Hindi,
   Gujarati, Marathi, Bengali and Tamil. Changing it re-translates existing lines.

Without a key, both features say **"Key not set"** and every other feature keeps
working. AI extraction only *adds* facts the local keyword extractor missed; it never
overrides a dispatcher edit or a caller confirmation, and it never picks the priority —
triage always comes from `rules/triage.json` in plain code.

### If Gemini is not working

1. Open **More → Check configuration**. It shows whether the key reached the container,
   the provider and model, and the key format — never the key itself.
2. Press **Test** next to Translation and AI extraction. The message tells you what
   Google answered.
3. Most common causes:
   - **Key was added but the container was not recreated** — env vars are read only at
     startup. Run `docker-compose up -d --build --force-recreate`.
   - **Model not available** — Google retires model names (for example, `gemini-2.5-flash`
     now returns 404 for new keys). ANAA asks the API for the key's model list, ranks
     text models (lite first), and retries automatically. Use **List Gemini models** to
     see valid names, or pin one with `GEMINI_MODEL=…`. Leave it blank for auto-pick.
   - **Key invalid or restricted** — HTTP 400/403. Create a key at
     https://aistudio.google.com/apikey and make sure the Generative Language API is
     enabled, with no HTTP-referrer restriction.
   - **Quotes or spaces around the key** — use `GEMINI_API_KEY=AIza...` with no quotes.
   - **`TRANSLATION_PROVIDER` blank** — no longer a problem: a Gemini key alone turns
     translation on. Setting `TRANSLATION_PROVIDER=gemini` explicitly also works.

Check what the container actually received (prints no secret):

```
docker-compose exec app sh -c 'test -n "$GEMINI_API_KEY" && echo key-present || echo key-missing'
docker-compose exec app printenv GEMINI_MODEL TRANSLATION_PROVIDER
```


Developer checks:

```
npm test                       # extraction + triage unit tests
npm run check:integrations     # live test of every configured service
```

## What works now (no keys)

- Live transcript with per-word and per-sentence confidence, doubtful words underlined
  in red and click-to-correct; translation line shows the target language or
  "Translation: key not set".
- Local keyword extractor (`data/vocab.json`) for Hindi, English, Gujarati, Marathi,
  Bengali and Tamil — romanised **and** native script.
- Rule-based triage (`rules/triage.json`) with the firing rule always shown.
- Priority/ambulance suggestion, one "Ask the caller now" verify box, amber option
  chips for ambiguous numbers/locations ("Not stated" until picked).
- Dispatch gating (type + priority + location; victim count never blocks), nearest of
  10 fictional Sample units with ETA, handoff card (copy/print).
- Leaflet/OpenStreetMap click-to-pin, "Map unavailable" fallback offline.
- Browser speech recognition + speech synthesis, read-back and yes/correction,
  fixed safety lines (`rules/instructions.json`, switchable), live audio meter,
  low-audio badge, 6s silence prompts, "Silent call. Take over.", "Hindi ya English?"
  prompt, Take Over Call mute, blank/prank-call flag, "Confirmed by caller" only on
  confirmed fields, audit log + file log in `logs/`, delete-call-data.

## Not connected yet (visible placeholders)

Phone line (Twilio), SMS location link, call-back, external-team loop-in, tower info,
live GPS match, cloud text-to-speech. They show **"Not connected"** / **"Key not set"**
and can be tested from More. Translation and AI extraction become real when a
Gemini/Libre/Claude key is configured. Speech recognition, translation, extraction
and text-to-speech each live in their own file so they can be swapped later.

## Safety & license

Prototype for design discussion only — never use in a real emergency.
Red is used only for Priority 1 / "not breathing"; amber only for "verify".
Notes are generated from the form, never typed, so they cannot disagree with it.
Apache 2.0 — see LICENSE.
