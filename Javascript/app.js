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
const aiSummaryEl = document.getElementById('aiSummary'); // still used for notes

let imageBlob = null;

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

// ---- Analyze (Tesseract only) ----
analyzeBtn?.addEventListener('click', analyze);

async function analyze(){
  if (!imageBlob) return;
  analyzeBtn.disabled = true;
  analyzeBtn.classList.add('is-busy');
  statusEl.textContent = 'Reading the label (OCR)…';

  // 1) OCR with Tesseract.js
  const ocr = await Tesseract.recognize(imageBlob, 'eng', {
    logger: m => {
      if (m.status === 'recognizing text') {
        statusEl.textContent = `Reading… ${Math.round((m.progress||0)*100)}%`;
      }
    }
  });
  const rawText = (ocr?.data?.text || '').trim();

  statusEl.textContent = 'Parsing…';
  // 2) Extract fields from OCR
  const fields = extractFields(rawText);

  // 3) Lookups: openFDA + Health Canada DPD (+ optional RxImage thumbnail)
  statusEl.textContent = 'Searching official drug data…';
  let fdaResults = [], dpdResults = [], rxImageHtml = '';

  try {
    [fdaResults, dpdResults] = await Promise.all([
      lookupOpenFDA(fields),
      lookupDPD(fields)
    ]);

    // Optional RxImage preview (best-effort)
    try {
      const qName = encodeURIComponent(fields.brand || fields.generic || fields.strength || '');
      if (qName) {
        const rxnav = await fetch(`https://rxnav.nlm.nih.gov/REST/drugs.json?name=${qName}`).then(r=>r.json());
        const rxCui = (rxnav?.drugGroup?.conceptGroup||[])
          .flatMap(g => g.conceptProperties||[])
          .map(c => c.rxcui)?.[0];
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
      }
    } catch {}
  } catch (e) {
    console.error(e);
  }

  // 4) FDA label (warnings/indications) by NDC if possible
  let labelDoc = {};
  try {
    let url = '';
    if (fields.ndc) {
      const ndc = encodeURIComponent(fields.ndc.replace(/\s/g,''));
      url = `https://api.fda.gov/drug/label.json?search=openfda.product_ndc:"${ndc}"&limit=1`;
    } else {
      const kw = encodeURIComponent([fields.brand, fields.generic].filter(Boolean).join(' '));
      url = `https://api.fda.gov/drug/label.json?search=description:${kw}+OR+openfda.brand_name:${kw}&limit=1`;
    }
    const lab = await fetch(url).then(r=>r.json()).catch(()=>null);
    labelDoc = lab?.results?.[0] || {};
  } catch {}

  // 5) Render
  renderResults(rawText, fields, fdaResults, dpdResults, rxImageHtml, labelDoc);

  analyzeBtn.classList.remove('is-busy');
  analyzeBtn.disabled = false;
  statusEl.textContent = '';
}

// ===== Helpers =====

// Pull DIN, NDC, strength, form, brand/generic guesses
function extractFields(t) {
  const text = t.replace(/\s+/g, ' ').toUpperCase();

  // DIN: 8 digits
  const dinMatch = text.match(/\b(\d{8})\b/);
  const din = dinMatch ? dinMatch[1] : '';

  // NDC (10-11 digits or hyphenated formats)
  const ndcMatch = text.match(/\b(\d{4,5}-\d{3,4}-\d{1,2}|\d{5}-\d{4}-\d{1}|\d{10,11})\b/);
  const ndc = ndcMatch ? ndcMatch[1] : '';

  // strength (e.g., 500 MG, 5 MG/ML)
  const strengthMatch = text.match(/\b(\d+(\.\d+)?\s?(MG|MCG|G|ML|MG\/ML|MCG\/ML))\b/);
  const strength = strengthMatch ? strengthMatch[1] : '';

  // form keywords
  const formMatch = text.match(/\b(TABLET|CAPSULE|SYRUP|SUSPENSION|SOLUTION|CREAM|OINTMENT|SPRAY|DROPS)\b/);
  const form = formMatch ? formMatch[1] : '';

  // crude brand/generic guess: word near strength or form
  const near = strength ? neighborhood(t, strength, 50) : neighborhood(t, (form||'TABLET'), 50);
  const brandGuess = (near.toUpperCase().match(/\b[A-Z][A-Z0-9-]{3,}\b/)||[])[0] || '';
  const brand = /\d/.test(brandGuess) ? '' : brandGuess;

  return { brand, generic: '', strength, form, imprint: '', ndc, din };
}

function neighborhood(text, token, span) {
  const i = text.toUpperCase().indexOf(token.toUpperCase());
  if (i < 0) return text.slice(0, 80);
  const s = Math.max(0, i - span);
  const e = Math.min(text.length, i + token.length + span);
  return text.slice(s, e);
}

async function lookupOpenFDA(fields) {
  const base = 'https://api.fda.gov/drug/ndc.json';
  let url = '';
  if (fields.ndc) {
    const code = encodeURIComponent(fields.ndc.replace(/\s/g,''));
    url = `${base}?search=product_ndc:"${code}"&limit=5`;
  } else if (fields.brand) {
    const q = encodeURIComponent(fields.brand.toLowerCase());
    url = `${base}?search=brand_name:"${q}"+generic_name:"${q}"&limit=5`;
  } else {
    return [];
  }
  const r = await fetch(url);
  const j = await r.json().catch(()=>({}));
  return j.results || [];
}

async function lookupDPD(fields) {
  let url = '';
  if (fields.din) {
    url = `https://health-products.canada.ca/api/drug/drugproduct/?din=${encodeURIComponent(fields.din)}`;
  } else if (fields.brand) {
    url = `https://health-products.canada.ca/api/drug/drugproduct/?brandname=${encodeURIComponent(fields.brand)}`;
  } else {
    return [];
  }
  const r = await fetch(url);
  const j = await r.json().catch(()=>[]);
  return Array.isArray(j) ? j : [];
}

function renderResults(rawText, fields, fdaResults, dpdResults, rxImageHtml, labelDoc) {
  results.classList.remove('hidden');

  visionTextEl.innerHTML = `
    <h4>Extracted from image</h4>
    <pre>${JSON.stringify(fields, null, 2)}</pre>
    <details><summary>Raw OCR</summary><pre>${rawText}</pre></details>
  `;

  const brandFDA = (labelDoc.openfda?.brand_name || [fields.brand || 'Unknown'])[0];
  const genericFDA = (labelDoc.openfda?.generic_name || [fields.generic || 'Unknown'])[0];
  const indications = (labelDoc.indications_and_usage || ['—']).slice(0,1).join('<br>');
  const warnings = (labelDoc.warnings || labelDoc['warnings_and_cautions'] || ['—']).slice(0,2).join('<br>');
  const purpose = (labelDoc.purpose || ['—']).join('<br>');

  const fdaList = (fdaResults||[]).slice(0,5).map(x => `
    <li><b>${x.brand_name || ""}</b> ${x.generic_name || ""} — ${x.dosage_form || ""} • NDC ${x.product_ndc || ""}</li>`
  ).join("");

  const dpdList = (dpdResults||[]).slice(0,5).map(x => `
    <li><b>${x.brandname || x.brand_name || ""}</b> DIN ${x.din || ""} — ${x.dosageform || ""} ${x.class || ""}</li>`
  ).join("");

  drugFactsEl.innerHTML = `
    <div class="card" style="background:rgba(255,255,255,.03); border-color:rgba(122,162,255,.2)">
      <h4 style="margin:.2rem 0 0.6rem">${brandFDA} <small style="opacity:.8">(${genericFDA})</small></h4>
      ${rxImageHtml}
      <p><strong>Indications:</strong><br>${indications || '—'}</p>
      <p><strong>Purpose:</strong><br>${purpose || '—'}</p>
      <p><strong>Key warnings:</strong><br>${warnings || '—'}</p>
      <hr/>
      <p><b>USA (openFDA)</b></p><ul>${fdaList || "<li>No matches</li>"}</ul>
      <p><b>Canada (DPD)</b></p><ul>${dpdList || "<li>No matches</li>"}</ul>
    </div>
  `;

  aiSummaryEl.innerHTML = `
    <div class="warnbox">
      Information only. Always check the package label and consult a healthcare professional.
    </div>
  `;
}
