// ==== DOM ====
const fileInput   = document.getElementById('fileInput');
const analyzeBtn  = document.getElementById('analyzeBtn');
const preview     = document.getElementById('preview');
const previewWrap = document.getElementById('previewWrap');
const dropZone    = document.getElementById('dropZone');
const statusEl    = document.getElementById('status');
const results     = document.getElementById('results');
const visionTextEl= document.getElementById('visionText');
const drugFactsEl = document.getElementById('drugFacts');
const aiSummaryEl = document.getElementById('aiSummary');

let imageBlob = null;

// ==== CONFIG: Gemini ====
const GEMINI_KEY = "YOUR_GEMINI_API_KEY"; // <-- paste your Google AI Studio key
const GEMINI_URL = "https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash-latest:generateContent";

// ---- File select ----
fileInput?.addEventListener('change', (e) => {
  const f = e.target.files?.[0];
  if (!f) return;
  setImage(f);
});

function setImage(file){
  imageBlob = file;
  preview.src = URL.createObjectURL(file);
  previewWrap.classList.remove('hidden');
  analyzeBtn.disabled = false;
  statusEl.textContent = '';
  results.classList.add('hidden');
}

// ---- Drag & Drop ----
;['dragenter','dragover'].forEach(evt => {
  window.addEventListener(evt, (e)=>{ e.preventDefault(); dropZone.classList.add('active'); dropZone.style.display='block'; });
});
;['dragleave','drop'].forEach(evt => {
  window.addEventListener(evt, (e)=>{ e.preventDefault(); dropZone.classList.remove('active'); });
});
window.addEventListener('drop',(e)=>{
  const f = e.dataTransfer?.files?.[0];
  if (f) setImage(f);
});

// ---- Analyze flow ----
analyzeBtn?.addEventListener('click', analyze);

async function analyze(){
  if (!imageBlob) return;
  analyzeBtn.disabled = true;
  analyzeBtn.classList.add('is-busy');
  statusEl.textContent = 'Gemini is reading the image…';

  // 1) Convert to base64
  const b64 = await blobToBase64(imageBlob);

  // 2) Gemini Vision → extract brand/generic/imprint as JSON
  const visionPrompt = `
    You are extracting fields from a pill photo.
    Return strict JSON with fields: { "brand": string, "generic": string, "imprint": string, "other_terms": string[] }.
    If unknown, use "" or [].
  `;
  const visionJson = await geminiImageJSON(visionPrompt, b64, imageBlob.type);
  const { brand = "", generic = "", imprint = "", other_terms = [] } = visionJson || {};
  const keywords = [brand, generic, imprint, ...(other_terms||[])].filter(Boolean).join(" ");

  visionTextEl.innerHTML = `
    <p><strong>Detected (Gemini):</strong><br>
    brand: ${brand || '–'}<br>
    generic: ${generic || '–'}<br>
    imprint: ${imprint || '–'}<br>
    extra: ${(other_terms||[]).join(', ') || '–'}</p>
  `;

  statusEl.textContent = 'Searching official drug data…';

  // 3) Fetch from RxNav/RxImage/openFDA
  let factsHtml = '';
  try {
    const rxnav = await fetch(`https://rxnav.nlm.nih.gov/REST/drugs.json?name=${encodeURIComponent(keywords)}`).then(r=>r.json());
    const rxCui = (rxnav?.drugGroup?.conceptGroup||[])
      .flatMap(g => g.conceptProperties||[])
      .map(c => c.rxcui)?.[0];

    let rxImageHtml = '';
    if (rxCui) {
      const rximg = await fetch(`https://rximage.nlm.nih.gov/api/rximage/1/rxnav?rxcui=${rxCui}`).then(r=>r.json());
      const img = rximg?.nlmRxImages?.[0];
      if (img) {
        rxImageHtml = `
          <div style="margin:.5rem 0">
            <img src="${img.imageUrl}" alt="pill image" style="max-width:220px;border-radius:10px" />
            <div>Strength: ${img.strength || '–'} | Color: ${img.color || '–'} | Shape: ${img.shape || '–'}</div>
            <div>Imprint: ${img.id || '–'}</div>
          </div>`;
      }
    }

    const label = await fetch(
      `https://api.fda.gov/drug/label.json?search=description:${encodeURIComponent(keywords)}+OR+openfda.brand_name:${encodeURIComponent(keywords)}&limit=1`
    ).then(r=>r.json()).catch(()=>null);
    const doc = label?.results?.[0] || {};
    const brandFDA = (doc.openfda?.brand_name || ['Unknown'])[0];
    const genericFDA = (doc.openfda?.generic_name || ['Unknown'])[0];
    const indications = (doc.indications_and_usage || ['—']).slice(0,1).join('<br>');
    const warnings = (doc.warnings || doc['warnings_and_cautions'] || ['—']).slice(0,2).join('<br>');
    const purpose = (doc.purpose || ['—']).join('<br>');

    factsHtml = `
      <div class="card" style="background:rgba(255,255,255,.03); border-color:rgba(122,162,255,.2)">
        <h4 style="margin:.2rem 0 0.6rem">${brandFDA} <small style="opacity:.8">(${genericFDA})</small></h4>
        ${rxImageHtml}
        <p><strong>Indications:</strong><br>${indications || '—'}</p>
        <p><strong>Purpose:</strong><br>${purpose || '—'}</p>
        <p><strong>Key warnings:</strong><br>${warnings || '—'}</p>
      </div>
    `;
  } catch {
    factsHtml = `<p>Couldn’t fetch official data. Try a clearer photo.</p>`;
  }
  drugFactsEl.innerHTML = factsHtml;

  statusEl.textContent = 'Creating a simple explanation with Gemini…';

  // 4) Gemini text summary from the facts
  const prompt = `
    Summarize the drug facts below in 120–170 words, in plain language.
    Include: what it’s used for (no dosing), top 3 safety warnings, and a final disclaimer:
    "This is not medical advice. Talk to a healthcare professional."
    Facts:
    ${stripHtml(drugFactsEl.innerHTML)}
  `;
  const summary = await geminiText(prompt);
  aiSummaryEl.innerHTML = `
    <div class="card" style="background:rgba(122,162,255,.08); border-color:rgba(122,162,255,.35)">
      <h4 style="margin:.2rem 0 0.6rem">Simple Summary</h4>
      <p>${summary}</p>
    </div>
  `;

  results.classList.remove('hidden');
  analyzeBtn.classList.remove('is-busy');
  analyzeBtn.disabled = false;
  statusEl.textContent = '';
}

// ==== Helpers ====
function blobToBase64(blob) {
  return new Promise((res, rej) => {
    const reader = new FileReader();
    reader.onload = () => res(reader.result.split(',')[1]);
    reader.onerror = rej;
    reader.readAsDataURL(blob);
  });
}
function stripHtml(s){ return s.replace(/<[^>]+>/g,' ').trim(); }

async function geminiImageJSON(prompt, base64, mime) {
  const body = {
    contents: [{ parts: [{ text: prompt }, { inline_data: { mime_type: mime, data: base64 } }] }],
    generationConfig: { response_mime_type: "application/json" }
  };
  const r = await fetch(`${GEMINI_URL}?key=${GEMINI_KEY}`, {
    method: "POST", headers: { "Content-Type":"application/json" }, body: JSON.stringify(body)
  });
  const j = await r.json();
  try {
    return JSON.parse(j.candidates?.[0]?.content?.parts?.[0]?.text || "{}");
  } catch { return null; }
}
async function geminiText(prompt) {
  const body = { contents: [{ parts: [{ text: prompt }] }] };
  const r = await fetch(`${GEMINI_URL}?key=${GEMINI_KEY}`, {
    method: "POST", headers: { "Content-Type":"application/json" }, body: JSON.stringify(body)
  });
  const j = await r.json();
  return j.candidates?.[0]?.content?.parts?.[0]?.text || "(No response)";
}
