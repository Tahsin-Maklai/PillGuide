// Javascript/gemini.js
import { GoogleGenerativeAI } from "https://esm.run/@google/generative-ai@0.11.4";

// ⚠ Front-end keys are visible. Restrict by HTTP referrer in the console.
const GEMINI_API_KEY = "AIzaSyCdZTsW1VDqcmNk-CtZD9W6XcRpQZnTl-s";

// Fast + cheap; upgrade to "gemini-2.0-pro" if you ever need deeper reasoning
const genAI = new GoogleGenerativeAI(GEMINI_API_KEY);
const model = genAI.getGenerativeModel({ model: "gemini-2.0-flash" });

/**
 * Turn OCR + openFDA into structured, UI-friendly JSON.
 */
export async function summarizeWithGemini({ ocrText, fdaItem }) {
  const responseSchema = {
    type: "object",
    properties: {
      title: { type: "string" },
      what_is_it: { type: "string" },
      how_to_use: { type: "string" },
      max_adult_dose: { type: "string" },
      child_dosing: { type: "string" },
      warnings_top: { type: "string" },
      interactions: { type: "string" },
      common_side_effects: { type: "string" },
      when_to_seek_help: { type: "string" }
    },
    required: ["what_is_it", "warnings_top"]
  };

  const prompt = [
    "You format consumer-friendly drug info.",
    "Use ONLY facts present in the provided openFDA label JSON when possible.",
    "If a field isn't present, write 'Not specified in label'.",
    "Be concise, 1–3 short bullet sentences per section.",
    "Do not invent dosages. If absent, say Not specified in label."
  ].join(" ");

  const input = {
    ocr_excerpt: (ocrText || "").slice(0, 1500),
    openfda_label_result: fdaItem
  };

  const result = await model.generateContent({
    contents: [{ role: "user", parts: [{ text: prompt }, { text: JSON.stringify(input) }]}],
    generationConfig: {
      responseMimeType: "application/json",
      responseSchema
    }
  });

  return JSON.parse(result.response.text());
}

/* ==== ADD BELOW THIS LINE (keep your existing code) ==== */

/** Make a single Start/Stop button that reads the latest summary.
 *  Call once after the button exists in the DOM.
 *
 *  opts:
 *   - buttonId: element id of the toggle button
 *   - getSummary: () => summaryJSON | string  (string = custom narration)
 *   - ttsOptions: { rate?, pitch?, volume? }
 */
// ---- ADD THESE TWO HELPERS ABOVE initReadoutButton ----

/** Turn the Gemini summary JSON into a single readable string. */
function buildNarration(summary) {
  const clean = (s) => (typeof s === "string" ? s.trim() : "");
  const skip = (s) => !s || /not specified in label/i.test(s);

  const parts = [];
  const title = clean(summary.title);
  if (!skip(title)) parts.push(`${title}.`);

  if (!skip(summary.what_is_it)) parts.push(`What it is: ${summary.what_is_it}`);
  if (!skip(summary.how_to_use)) parts.push(`How to use: ${summary.how_to_use}`);
  if (!skip(summary.max_adult_dose)) parts.push(`Maximum adult dose: ${summary.max_adult_dose}`);
  if (!skip(summary.child_dosing)) parts.push(`Child dosing: ${summary.child_dosing}`);
  if (!skip(summary.warnings_top)) parts.push(`Important warnings: ${summary.warnings_top}`);
  if (!skip(summary.interactions)) parts.push(`Interactions: ${summary.interactions}`);
  if (!skip(summary.common_side_effects)) parts.push(`Common side effects: ${summary.common_side_effects}`);
  if (!skip(summary.when_to_seek_help)) parts.push(`Seek medical help if: ${summary.when_to_seek_help}`);

  return parts.join(" ") || "No label details were specified.";
}

/** Speak text using the Web Speech API. Call from a user gesture (click/tap). */
function speak(text, { rate = 1.0, pitch = 1.0, volume = 1.0 } = {}) {
  const synth = window.speechSynthesis;
  if (!synth) {
    console.warn("Speech Synthesis not supported in this browser.");
    return { stop() {}, speaking: () => false };
  }

  const u = new SpeechSynthesisUtterance(text);

  // Pick a reasonable English voice if available.
  const voices = synth.getVoices?.() || [];
  const pick = (lang) => voices.find(v => (v.lang || "").toLowerCase().startsWith(lang));
  u.voice = pick("en-ca") || pick("en-us") || voices.find(v => (v.lang || "").toLowerCase().startsWith("en")) || u.voice;

  u.rate = rate;
  u.pitch = pitch;
  u.volume = volume;

  synth.cancel();   // clear any queued speech
  synth.speak(u);

  return {
    stop() { synth.cancel(); },
    speaking: () => synth.speaking
  };
}
// ---- END HELPERS ----

export function initReadoutButton({ buttonId, getSummary, ttsOptions } = {}) {
  const btn = document.getElementById(buttonId);
  if (!btn) { console.warn("initReadoutButton: button not found"); return; }

  let speaking = false;
  let ctrl = null;

  const setLabel = () => btn.textContent = speaking ? "⏹ Stop" : "🔊 Read out";
  setLabel();

  // Some browsers populate voices asynchronously
  if (window.speechSynthesis) {
    window.speechSynthesis.getVoices();
    window.speechSynthesis.onvoiceschanged = () => window.speechSynthesis.getVoices();
  }

  btn.addEventListener("click", async () => {
    // If we're reading, stop.
    if (speaking && ctrl) {
      ctrl.stop();
      speaking = false;
      setLabel();
      return;
    }

    // Build narration from current summary.
    let summary = getSummary?.();
    if (!summary) return;
    if (summary.then) summary = await summary; // allow async getter

    const narration = typeof summary === "string" ? summary : buildNarration(summary);

    // Start speaking from a user gesture.
    ctrl = speak(narration, ttsOptions);
    speaking = true;
    setLabel();

    // reset when finished
    const synth = window.speechSynthesis;
    const checkDone = () => {
      if (!synth?.speaking) {
        speaking = false;
        setLabel();
        clearInterval(timer);
      }
    };
    const timer = setInterval(checkDone, 250);
  });
}
/* ==== END ADD ==== */
