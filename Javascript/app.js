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

let imageBlob = null;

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

    let html = `<h4>openFDA Results for "${escapeHtml(drugTerm)}"</h4>`;
    if (data.results && data.results.length > 0) {
      html += '<ul>';
      data.results.forEach(item => {
        const bn = item.openfda?.brand_name?.join(', ') || '—';
        const gn = item.openfda?.generic_name?.join(', ') || '—';
        const ai = item.active_ingredient?.join(', ') || item.openfda?.substance_name?.join(', ') || '—';
        const dosage = item.dosage_and_administration?.[0] || '';
        html += `<li>
          <strong>Brand:</strong> ${escapeHtml(bn)}<br>
          <strong>Generic:</strong> ${escapeHtml(gn)}<br>
          <strong>Active ingredient:</strong> ${escapeHtml(ai)}<br>
          ${dosage ? `<details><summary>Dosage & Administration</summary><div style="white-space: pre-wrap; margin-top:4px;">${escapeHtml(dosage)}</div></details>` : ''}
        </li>`;
      });
      html += '</ul>';
    } else {
      html += '<p>No results found.</p>';
    }

    results.innerHTML += html;
    statusEl.textContent = 'openFDA search done!';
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
