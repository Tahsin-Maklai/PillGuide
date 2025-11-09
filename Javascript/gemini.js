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
