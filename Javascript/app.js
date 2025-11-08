const fileInput = document.getElementById('fileInput');
const analyzeBtn = document.getElementById('analyzeBtn');
const preview = document.getElementById('preview');
const previewWrap = document.getElementById('previewWrap');
const statusEl = document.getElementById('status');
const results = document.getElementById('results');
const ocrTextEl = document.getElementById('ocrText');
const drugFactsEl = document.getElementById('drugFacts');
const aiSummaryEl = document.getElementById('aiSummary');

let imageBlob = null;

fileInput.addEventListener('change', (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  imageBlob = file;
  preview.src = URL.createObjectURL(file);
  previewWrap.classList.remove('hidden');
  analyzeBtn.disabled = false;
  results.classList.add('hidden');
  statusEl.textContent = '';
});

analyzeBtn.addEventListener('click', async () => {
  if (!imageBlob) return;
  analyzeBtn.disabled = true;
  statusEl.textContent = 'Reading text on the pill (OCR)…';

  // 1) OCR with Tesseract
  const { data } = await Tesseract.recognize(imageBlob, 'eng', { logger: m => {
    if (m.status === 'recognizing text') statusEl.textContent = `OCR: ${Math.round(m.progress*100)}%`;
  }});
  const rawText = (data.text || '').replace(/\s+/g, ' ').trim();
  ocrTextEl.innerHTML = `<p><strong>Detected text:</strong> ${rawText || '(none found)'}</p>`;

  // simple heuristic: pick 1–3 longest “word-like” tokens for search
  const tokens = rawText.split(/[^A-Za-z0-9]+/).filter(x => x.length >= 3);
  const keywords = tokens.sort((a,b)=>b.length-a.length).slice(0,3).join(' ');
  statusEl.textContent = `Looking up drug data for: ${keywords || '—'}`;

  // 2) Get drug info (openFDA + RxNav/RxImage)
  let factsHtml = '';
  try {
    // RxNav: name → RxCUI (fallback to keywords)
    const rxnav = await fetch(`https://rxnav.nlm.nih.gov/REST/drugs.json?name=${encodeURIComponent(keywords)}`).then(r=>r.json());
    const rxCuis = (rxnav?.drugGroup?.conceptGroup||[])
      .flatMap(g => g.conceptProperties||[])
      .map(c => c.rxcui);
    const rxCui = rxCuis?.[0];

    // RxImage: images/details by RxCUI (optional)
    let rxImageHtml = '';
    if (rxCui) {
      const rximg = await fetch(`https://rximage.nlm.nih.gov/api/rximage/1/rxnav?rxcui=${rxCui}`).then(r=>r.json());
      const img = rximg?.nlmRxImages?.[0];
      if (img) {
        rxImageHtml = `
          <div style="margin:.5rem 0">
            <img src="${img.imageUrl}" alt="pill image" style="max-width:220px;border-radius:10px" />
            <div>Strength: ${img.strength || '–'} | Color: ${img.color || '–'} | Shape: ${img.shape || '–'}</div>
            <div>Imprint: ${img.id || img.labeler || '–'}</div>
          </div>`;
      }
    }

    // openFDA: label info (uses keywords; best-effort)
    const label = await fetch(
      `https://api.fda.gov/drug/label.json?search=description:${encodeURIComponent(keywords)}+OR+openfda.brand_name:${encodeURIComponent(keywords)}&limit=1`
    ).then(r=>r.json()).catch(()=>null);

    const doc = label?.results?.[0] || {};
    const brand = (doc.openfda?.brand_name || ['Unknown'])[0];
    const generic = (doc.openfda?.generic_name || ['Unknown'])[0];
    const purpose = (doc.purpose || ['—']).join('<br>');
    const warnings = (doc.warnings || doc['warnings_and_cautions'] || ['—']).slice(0,2).join('<br>');
    const indications = (doc.indications_and_usage || ['—']).slice(0,1).join('<br>');

    factsHtml = `
      <h4>${brand} <small>(${generic})</small></h4>
      ${rxImageHtml}
      <p><strong>Indications (what it’s for):</strong><br>${indications || '—'}</p>
      <p><strong>Purpose:</strong><br>${purpose || '—'}</p>
      <p><strong>Key warnings:</strong><br>${warnings || '—'}</p>
    `;
  } catch(e) {
    factsHtml = `<p>Couldn’t fetch official data. Try a clearer photo or different angle.</p>`;
  }
  drugFactsEl.innerHTML = factsHtml;

  // 3) Summarize with your LLM (Gradient AI by DeepOcean)
  aiSummaryEl.innerHTML = '<p>Creating easy summary…</p>';
  try {
    const prompt = `
      Summarize the following drug facts for a layperson in 120-180 words.
      Include: what it does, how to use generally (no doses), top 3 warnings, and a safety disclaimer.
      Facts: ${drugFactsEl.innerText}
    `;
    // Replace with your provider’s URL and auth
    const resp = await fetch('YOUR_GRADIENT_AI_ENDPOINT', {
      method: 'POST',
      headers: {
        'Content-Type':'application/json',
        'Authorization':'Bearer YOUR_API_KEY'
      },
      body: JSON.stringify({ prompt })
    }).then(r=>r.json());

    const summary = resp.summary || resp.output || '(No summary received)';
    aiSummaryEl.innerHTML = `<h4>Simple Summary</h4><p>${summary}</p>`;
  } catch {
    aiSummaryEl.innerHTML = `<p>(AI summary unavailable; showing official facts above.)</p>`;
  }

  results.classList.remove('hidden');
  statusEl.textContent = '';
  analyzeBtn.disabled = false;
});
