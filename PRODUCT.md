# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

112 emergency call-takers (dispatchers) in India. They take live calls from distressed callers speaking Hindi, English, Gujarati, Marathi, Bengali or Tamil, often mixed and romanised, and must capture what happened, where, how many people, and whether anyone is breathing, then dispatch an ambulance. A secondary page (/caller) stands in for the caller's phone line in this prototype. /log serves supervisors and audit.

## Product Purpose

ANAA ("Andaz Apna Apna") is a co-pilot for the call-taker. It transcribes the caller, extracts key facts into an incident form, and suggests a priority and ambulance type from fixed, visible rules. The dispatcher checks, edits and decides. Success: a correct, complete dispatch sooner, with fewer missed questions, and no decision the human didn't make.

## Positioning

Assistive, never autonomous: ANAA never dispatches; a human always presses the button. Triage is plain rule code (rules/triage.json) with the firing rule always shown. AI only fills empty fields and never overrides a dispatcher edit or caller confirmation. Works with no keys and no network AI.

## Operating Context

Used live during calls on laptop/desktop screens 1366–1920px wide. Long shifts, high stakes, seconds matter. Three pages share state live over WebSocket: /console (dispatcher), /caller (simulated caller with mic and typed box), /log (audit trail with old/new values).

## Capabilities and Constraints

- Live transcript with per-word confidence, click-to-correct, optional translation.
- Auto-filled incident form: incident type, breathing (dropdown), victim count (1–99), condition tags, location (spoken / map pin; tower & GPS are "not connected" placeholders).
- Priority 1–3 suggestion with ambulance type and the rule that fired; "Ask the caller now" verify box; capture checklist.
- Leaflet map with click-to-pin, nearest sample units with ETA, Confirm and Dispatch (gated on type + priority + location), handoff card.
- Take Over Call, safety lines toggle, silence and prank detection, delete call data.
- Integrations (telephony, SMS, external teams, cloud TTS) are visible placeholders reading "Not connected" / "Key not set".
- Prototype only: not connected to real emergency services; that banner must stay.
- Vanilla HTML/CSS/JS, no build step; JS renders by element ID.

## Brand Commitments

- Name "ANAA — Andaz Apna Apna" and the ECG heartbeat-line mark stay.
- Red is reserved for Priority 1 / "not breathing"; amber only for "verify".

## Evidence on Hand

No real users, deployments, or outcome data. Units in data/units.json are fictional "Sample" units. Never fabricate tower IDs, GPS accuracy, ETAs beyond the sample calculation, or connection states.

## Product Principles

1. The human decides; the UI makes the decision fast and the reasoning visible.
2. Honest state over impressive state: show "not connected" rather than invent data.
3. Critical signals must be unmissable; everything else stays quiet.
4. Confidence is always shown as a number, not colour alone.
5. Nothing about a call is lost: every edit and decision is logged.

## Accessibility & Inclusion

Multilingual callers (six languages, native and romanised scripts). Colour must never be the only carrier of meaning. Keyboard operation for the dispatcher.
