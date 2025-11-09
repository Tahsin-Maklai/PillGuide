/** [ADDED] import Gemini helpers (detect.html must load this file with type="module") */
import { summarizeWithGemini, initReadoutButton } from "./gemini.js";


// ---------- app.js ----------
'use strict';

// ---------- DOM ----------
const fileInput   = document.getElementById('fileInput');
const analyzeBtn  = document.getElementById('analyzeBtn');
const preview     = document.getElementById('preview');
const previewWrap = document.getElementById('previewWrap');
const statusEl    = document.getElementById('status');
const results     = document.getElementById('results');
const visionText  = document.getElementById('visionText');
/** [ADDED] dedicated containers so we don’t overwrite each other */
const aiSummary   = document.getElementById('aiSummary');
const drugFacts   = document.getElementById('drugFacts');

let imageBlob = null;
/** [ADDED] simple “in flight” flag to avoid accidental double-runs */
let isRunning = false;
/** [ADDED] store latest Gemini summary for TTS */
let lastSummary = null;
window.lastSummary = null;

// ---------- Only query openFDA when a real drug name shows up ----------
const DRUG_REGEX = /(motrin|advil|tylenol|aleve|aspirin|ibuprofen|acetaminophen|paracetamol|naproxen)/i;

// ---------- File Select (auto-run OCR) ----------
fileInput.addEventListener('change', (e) => {
  const f = e.target.files && e.target.files[0];
  if (!f) return;

  imageBlob = f;

  // Show preview
  preview.src = URL.createObjectURL(f);
  previewWrap.classList.remove('hidden');

  // Reset UI
  analyzeBtn.disabled = false;
  statusEl.textContent = '';
  results.classList.add('hidden');

  // Auto-run OCR immediately
  runOCR();
});

// Optional manual run
analyzeBtn.addEventListener('click', runOCR);

// ---------- OCR ----------
async function runOCR() {
  if (!imageBlob) return alert('Choose an image first');
  if (isRunning) return;              // [ADDED] block parallel runs
  isRunning = true;

  /** [ADDED] clear previous outputs so you don’t see duplicates */
  if (aiSummary) aiSummary.innerHTML = '';
  if (drugFacts) drugFacts.innerHTML = '';
  lastSummary = null;                 // [ADDED] clear old TTS source
  window.lastSummary = null; 

  analyzeBtn.disabled = true;
  statusEl.textContent = 'Uploading to OCR.Space…';

  const formData = new FormData();
  formData.append('apikey', 'K83717318788957'); // your OCR.Space key
  formData.append('language', 'eng');
  formData.append('isOverlayRequired', false);
  formData.append('file', imageBlob);

  try {
    // 1️⃣ OCR Step
    const res = await fetch('https://api.ocr.space/parse/image', {
      method: 'POST',
      body: formData,
    });

    const data = await res.json();
    const text = data?.ParsedResults?.[0]?.ParsedText?.trim() || '(no text found)';

    // ✅ Display OCR result
    results.classList.remove('hidden');
    visionText.innerHTML = `
      <h4>Raw OCR text</h4>
      <pre style="white-space: pre-wrap;">${escapeHtml(text)}</pre>
    `;
    statusEl.textContent = 'OCR done!';

    // 2️⃣ Guard: only call openFDA if a known drug name is present
    const m = (text || '').match(DRUG_REGEX);
    if (!m) {
      statusEl.textContent = 'No drug name detected. Edit text or try another photo.';
      return;
    }

    const term = m[1].toLowerCase();
    statusEl.textContent = `Searching openFDA for "${term}"…`;
    await searchFDA(term); // pass only the matched name

  } catch (err) {
    console.error(err);
    statusEl.textContent = 'OCR failed: ' + err.message;
  } finally {
    analyzeBtn.disabled = false;
    isRunning = false;                // [ADDED] release the lock
  }
}

// ---------- openFDA Search Function ----------
async function searchFDA(drugTerm) {
  const apiKey = 'R01nnGnhdb96xpcPxhLRc8grIIY9EE8QS71A9Z53'; // your openFDA key

  // Use the drug LABEL endpoint with brand/generic/substance fields for better precision
  const query =
    `openfda.brand_name:"${drugTerm}"+OR+openfda.generic_name:"${drugTerm}"+OR+openfda.substance_name:"${drugTerm}"`;
  const url = `https://api.fda.gov/drug/label.json?api_key=${apiKey}&search=${query}&limit=1`;

  try {
    const res = await fetch(url);
    const data = await res.json();

    /** [CHANGED] don’t write into #results (which owns the whole grid).
        Instead, fill ONLY the small raw facts area (#drugFacts),
        and keep it collapsible so the page stays “Gemini-first”. */
    let fdaItem = null;
    let factsHTML = '';

    if (data.results && data.results.length > 0) {
      fdaItem = data.results[0];

      const bn = fdaItem.openfda?.brand_name?.join(', ') || '—';
      const gn = fdaItem.openfda?.generic_name?.join(', ') || '—';
      const ai = fdaItem.active_ingredient?.join(', ')
              || fdaItem.openfda?.substance_name?.join(', ') || '—';
      const dosage = fdaItem.dosage_and_administration?.[0] || '';

      factsHTML = `
        <details>
          <summary>View raw label facts (openFDA)</summary>
          <div style="margin-top:10px">
            <strong>Brand:</strong> ${escapeHtml(bn)}<br>
            <strong>Generic:</strong> ${escapeHtml(gn)}<br>
            <strong>Active ingredient:</strong> ${escapeHtml(ai)}<br>
            ${dosage ? `<details style="margin-top:6px"><summary>Dosage & Administration</summary>
              <div style="white-space: pre-wrap; margin-top:4px;">${escapeHtml(dosage)}</div>
            </details>` : ''}
          </div>
        </details>
      `;
    } else {
      factsHTML = '<p>No label facts found in openFDA.</p>';
    }

    if (drugFacts) drugFacts.innerHTML = factsHTML;   // [CHANGED] write to #drugFacts only
    statusEl.textContent = 'openFDA search done!';

    /** [ADDED] Gemini summary: primary content (professional & clean) */
    if (fdaItem) {
      try {
        statusEl.textContent = 'Summarizing with Gemini…';
        if (aiSummary) aiSummary.innerHTML = ''; // clear any old content

        const ocrText = document.querySelector('#visionText pre')?.textContent || '';

        // [ADDED] summarize, keep for TTS, and render
        const summary = await summarizeWithGemini({ ocrText, fdaItem });
        lastSummary = summary;
        window.lastSummary = summary;   // add
        renderAISummary(summary);

        statusEl.textContent = 'Gemini summary ready!';
      } catch (e) {
        console.error(e);
        if (aiSummary) {
          aiSummary.innerHTML = `<p class="warnbox">Couldn’t get Gemini summary: ${escapeHtml(e.message)}</p>`;
        }
        statusEl.textContent = 'Gemini summary failed.';
      }
    }

  } catch (err) {
    console.error(err);
    statusEl.textContent = 'openFDA search failed: ' + err.message;
  }
}

// ---------- Drag and Drop Support ----------
const dropZone = document.getElementById('dropZone');

if (dropZone) {
  dropZone.addEventListener('dragover', e => {
    e.preventDefault();
    dropZone.classList.add('hover');
  });

  dropZone.addEventListener('dragleave', () => {
    dropZone.classList.remove('hover');
  });

  dropZone.addEventListener('drop', e => {
    e.preventDefault();
    dropZone.classList.remove('hover');
    const f = e.dataTransfer.files[0];
    if (f) {
      fileInput.files = e.dataTransfer.files;
      fileInput.dispatchEvent(new Event('change'));
    }
  });
}

// ---------- tiny helper ----------
function escapeHtml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/** [ADDED] Render the Gemini JSON into the right column, styled and concise */
function renderAISummary(s) {
  const safe = (x) => escapeHtml(x || "Not specified in label");
  const section = (title, body) => `
    <div class="card" style="margin-bottom:12px">
      <h4 style="margin:0 0 6px">${title}</h4>
      <div style="white-space:pre-wrap">${safe(body)}</div>
    </div>`;

  /** [ADDED] professional heading + sections; Gemini is the star of the page */
  const html = `
    <h3 style="margin-top:0">Medicine Summary</h3>
    ${section("What is it?", s.what_is_it)}
    ${section("How to use", s.how_to_use)}
    ${section("Max adult dose", s.max_adult_dose)}
    ${section("Child dosing", s.child_dosing)}
    ${section("Important warnings", s.warnings_top)}
    ${section("Interactions", s.interactions)}
    ${section("Common side effects", s.common_side_effects)}
    ${section("When to seek help", s.when_to_seek_help)}
  `;

  if (aiSummary) {
    aiSummary.innerHTML = html;
  }
}

// ---------- Read Aloud button hookup (Start/Stop) ----------
initReadoutButton({
  buttonId: "readBtn",
  getSummary: () => lastSummary,
  ttsOptions: { rate: 1.0, pitch: 1.0, volume: 1.0 } // tweak if you want
});
// ---------- SIMPLE TTS: Play + Stop ----------
// ---------- SIMPLE TTS: Play + Stop ----------
(() => {
  if (!('speechSynthesis' in window)) {
    const s = document.getElementById('tts-status');
    if (s) s.textContent = 'Text-to-speech not supported in this browser.';
    return;
  }

  const btnPlay  = document.getElementById('ttsPlay');
  const btnStop  = document.getElementById('ttsStop');
  const statusEl = document.getElementById('tts-status');

  let stopRequested = false;     // <-- guard to prevent onend from chaining
  let currentUtterance = null;   // <-- track the active utterance

  function setStatus(msg) {
    if (statusEl) statusEl.textContent = msg;
    console.log('[TTS]', msg);
  }

  function getSummaryText() {
    const s = window.lastSummary; // reading the mirrored global
    if (!s) return '';
    const parts = [];
    const order = [
      ['what_is_it', 'What it is'],
      ['how_to_use', 'How to use'],
      ['max_adult_dose', 'Maximum adult dose'],
      ['child_dosing', 'Child dosing'],
      ['warnings_top', 'Important warnings'],
      ['interactions', 'Drug interactions'],
      ['common_side_effects', 'Common side effects'],
      ['when_to_seek_help', 'When to seek help'],
    ];
    order.forEach(([key, label]) => { if (s[key]) parts.push(`${label}: ${s[key]}`); });
    return parts.join('. ');
  }

  function chunkText(text, size = 180) {
    const out = [];
    let i = 0;
    while (i < text.length) {
      let end = Math.min(i + size, text.length);
      const p = text.lastIndexOf('.', end);
      if (p > i + 40) end = p + 1;
      out.push(text.slice(i, end).trim());
      i = end;
    }
    return out.filter(Boolean);
  }

  function speakSummary() {
    const text = getSummaryText();
    if (!text) { setStatus('No summary available.'); return; }

    stopRequested = false;
    speechSynthesis.cancel();  // clear any leftovers

    const chunks = chunkText(text);
    function speakNext() {
      if (stopRequested) { setStatus('Stopped.'); return; }
      if (!chunks.length) { setStatus('Finished.'); return; }

      const u = new SpeechSynthesisUtterance(chunks.shift());
      currentUtterance = u;

      u.onstart = () => setStatus('Speaking…');
      u.onend = () => {
        if (stopRequested) { setStatus('Stopped.'); return; }  // ← key fix
        speakNext();
      };
      u.onerror = (e) => {
        if (stopRequested) { setStatus('Stopped.'); return; }
        console.warn('[TTS] error', e);
        setStatus('Error speaking; continuing…');
        speakNext();
      };

      speechSynthesis.speak(u);
    }
    speakNext();
  }

  btnPlay?.addEventListener('click', speakSummary);
  btnStop?.addEventListener('click', () => {
    stopRequested = true;         // block the onend chain
    try { speechSynthesis.cancel(); } catch {}
    // If the engine doesn’t immediately cancel current utterance, also pause
    try { speechSynthesis.pause(); } catch {}
    currentUtterance = null;
    setStatus('Stopped.');
  });

  // Optional shortcuts: Enter = Play, Esc = Stop
  document.addEventListener('keydown', (e) => {
    if (e.target && /input|textarea|select/i.test(e.target.tagName)) return;
    if (e.key === 'Enter')  { e.preventDefault(); speakSummary(); }
    if (e.key === 'Escape') {
      e.preventDefault();
      stopRequested = true;
      try { speechSynthesis.cancel(); } catch {}
      try { speechSynthesis.pause(); } catch {}
      currentUtterance = null;
      setStatus('Stopped.');
    }
  });
})();
