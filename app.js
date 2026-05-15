// ── pdf.js setup (thumbnails only) ──────────────────────────
pdfjsLib.GlobalWorkerOptions.workerSrc =
  'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';

const { PDFDocument } = PDFLib;

// A4 dimensions in PDF points (72pt = 1 inch)
const A4_W = 595.28;
const A4_H = 841.89;

// ── State ────────────────────────────────────────────────────
let pdfDoc         = null;   // pdf.js doc (thumbnails)
let rawPdfBytes    = null;   // original bytes (pdf-lib)
let numPages       = 0;
let labelsPerSheet = 4;
let mergedPdfBytes = null;

// ── Layout definitions ───────────────────────────────────────
const LAYOUTS = {
  2: { cols: 1, rows: 2 },
  4: { cols: 2, rows: 2 },
  6: { cols: 2, rows: 3 },
};

// ── Helpers ──────────────────────────────────────────────────
const $ = id => document.getElementById(id);

// ── Layout switcher ──────────────────────────────────────────
function setLayout(btn, val) {
  labelsPerSheet = val;
  document.querySelectorAll('.config-btn').forEach(b => b.classList.remove('active'));
  btn.classList.add('active');
  const labels = { 2: '1 × 2', 4: '2 × 2', 6: '2 × 3' };
  $('statLayout').textContent = labels[val] || '2 × 2';
  updateStats();
}

// ── Event listeners ──────────────────────────────────────────
const dropZone = $('dropZone');
const fileInput = $('fileInput');

$('browseBtn').addEventListener('click', e => { e.stopPropagation(); fileInput.click(); });
dropZone.addEventListener('click', () => fileInput.click());
dropZone.addEventListener('dragover', e => { e.preventDefault(); dropZone.classList.add('drag-over'); });
dropZone.addEventListener('dragleave', () => dropZone.classList.remove('drag-over'));
dropZone.addEventListener('drop', e => {
  e.preventDefault();
  dropZone.classList.remove('drag-over');
  const f = e.dataTransfer.files[0];
  if (f && f.type === 'application/pdf') loadPDF(f);
});
fileInput.addEventListener('change', e => { if (e.target.files[0]) loadPDF(e.target.files[0]); });
$('mergeBtn').addEventListener('click', () => mergePDF(false));
$('mergeDownloadBtn').addEventListener('click', () => mergePDF(true));
$('resetBtn').addEventListener('click', resetAll);
$('downloadBtn').addEventListener('click', downloadPDF);

// ── Load & preview PDF ───────────────────────────────────────
async function loadPDF(file) {
  rawPdfBytes = await file.arrayBuffer();

  // pdf.js for thumbnail rendering only
  pdfDoc   = await pdfjsLib.getDocument({ data: rawPdfBytes.slice(0) }).promise;
  numPages = pdfDoc.numPages;

  $('previewGrid').innerHTML = '';
  mergedPdfBytes = null;
  $('outputSection').classList.remove('visible');
  $('divider').style.display = 'none';
  $('outputSection').style.display = 'none';
  setProgress(true, 'Loading pages…', 0);

  for (let i = 1; i <= numPages; i++) {
    const page = await pdfDoc.getPage(i);
    const vp   = page.getViewport({ scale: 1.5 });
    const canvas = document.createElement('canvas');
    canvas.width  = vp.width;
    canvas.height = vp.height;
    await page.render({ canvasContext: canvas.getContext('2d'), viewport: vp }).promise;
    renderThumb(canvas, i);
    updateProgress((i / numPages) * 100, `Loading page ${i} of ${numPages}…`);
  }

  setProgress(false);
  updateStats();
  $('statBar').classList.add('visible');
  $('summaryPill').classList.add('visible');
  $('previewSection').classList.add('visible');
  $('configSection').style.display = '';
}

function renderThumb(canvas, pageNum) {
  const wrap  = document.createElement('div');
  wrap.className = 'preview-thumb';

  const small = document.createElement('canvas');
  const ratio = canvas.height / canvas.width;
  small.width  = 260;
  small.height = Math.round(260 * ratio);
  small.getContext('2d').drawImage(canvas, 0, 0, small.width, small.height);

  const num = document.createElement('div');
  num.className   = 'page-num';
  num.textContent = `pg ${pageNum}`;

  wrap.appendChild(small);
  wrap.appendChild(num);
  $('previewGrid').appendChild(wrap);
}

// ── Stats ────────────────────────────────────────────────────
function updateStats() {
  const n      = numPages;
  const sheets = Math.ceil(n / labelsPerSheet);
  const saved  = n - sheets;

  $('statIn').textContent    = n;
  $('statOut').textContent   = sheets;
  $('statSaved').textContent = saved > 0 ? saved : '—';
  $('summaryText').innerHTML = `<strong>${n} page${n !== 1 ? 's' : ''}</strong> PDF → <strong>${sheets} A4 sheet${sheets !== 1 ? 's' : ''}</strong>`;
  $('compressionTag').textContent = `${labelsPerSheet}-up layout`;
}

// ── Merge (pure vector via pdf-lib, zero rasterization) ──────
async function mergePDF(autoDownload = false) {
  const btn   = $('mergeBtn');
  const btnDl = $('mergeDownloadBtn');
  btn.disabled   = true;
  btnDl.disabled = true;
  btn.innerHTML  = '<div class="spinner"></div> <span>Merging…</span>';
  $('outputGrid').innerHTML = '';
  setProgress(true, 'Reading source PDF…', 0);

  const layout = LAYOUTS[labelsPerSheet] || LAYOUTS[4];
  const { cols, rows } = layout;
  const cellW      = A4_W / cols;
  const cellH      = A4_H / rows;
  const totalSheets = Math.ceil(numPages / labelsPerSheet);

  // Load source with pdf-lib
  const srcDoc = await PDFDocument.load(rawPdfBytes);
  const outDoc = await PDFDocument.create();

  // Embed ALL source pages once upfront.
  // Each page becomes a single XObject; drawPage() just references it —
  // no duplication, which keeps file size small.
  updateProgress(8, 'Embedding pages…');
  const allIndices   = Array.from({ length: numPages }, (_, i) => i);
  const embeddedPages = await outDoc.embedPdf(srcDoc, allIndices);

  updateProgress(15, 'Building sheets…');

  for (let s = 0; s < totalSheets; s++) {
    const outPage = outDoc.addPage([A4_W, A4_H]);

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const pageIdx = s * labelsPerSheet + r * cols + c;
        if (pageIdx >= numPages) continue;

        const embedded = embeddedPages[pageIdx];
        const { width: srcW, height: srcH } = embedded.size();

        // Scale to fit cell, preserving aspect ratio
        const scale = Math.min(cellW / srcW, cellH / srcH);
        const dw    = srcW * scale;
        const dh    = srcH * scale;

        // PDF origin is bottom-left; center page within its cell
        const cellX = c * cellW;
        const cellY = A4_H - (r + 1) * cellH;
        const dx    = cellX + (cellW - dw) / 2;
        const dy    = cellY + (cellH - dh) / 2;

        outPage.drawPage(embedded, { x: dx, y: dy, width: dw, height: dh });
      }
    }

    updateProgress(15 + ((s + 1) / totalSheets) * 75, `Sheet ${s + 1} of ${totalSheets}…`);
    await new Promise(r => setTimeout(r, 0)); // yield to keep UI responsive
  }

  // Save with object-stream compression for smaller files
  updateProgress(92, 'Saving PDF…');
  const pdfBytes = await outDoc.save({ useObjectStreams: true });
  mergedPdfBytes = new Blob([pdfBytes], { type: 'application/pdf' });

  // Render output thumbnails (pdf.js preview of the merged result)
  updateProgress(95, 'Rendering preview…');
  const previewDoc = await pdfjsLib.getDocument({ data: pdfBytes }).promise;
  $('outputGrid').innerHTML = '';
  for (let i = 1; i <= previewDoc.numPages; i++) {
    const page = await previewDoc.getPage(i);
    const vp   = page.getViewport({ scale: 1.5 });
    const canvas = document.createElement('canvas');
    canvas.width  = vp.width;
    canvas.height = vp.height;
    await page.render({ canvasContext: canvas.getContext('2d'), viewport: vp }).promise;
    renderOutputThumb(canvas, i, previewDoc.numPages);
    updateProgress(95 + (i / previewDoc.numPages) * 5, `Preview ${i}…`);
  }

  setProgress(false);
  $('divider').style.display = '';
  $('outputSection').style.display = '';
  $('outputSection').classList.add('visible');
  btn.disabled   = false;
  btn.innerHTML  = '<span>Re-merge</span><span>→</span>';
  btnDl.disabled = false;
  if (autoDownload) downloadPDF();
}

function renderOutputThumb(canvas, sheetNum, total) {
  const wrap  = document.createElement('div');
  wrap.className = 'output-page';

  const small = document.createElement('canvas');
  const ratio = canvas.height / canvas.width;
  small.width  = 440;
  small.height = Math.round(440 * ratio);
  small.getContext('2d').drawImage(canvas, 0, 0, small.width, small.height);

  const lbl = document.createElement('div');
  lbl.className   = 'pg-label';
  lbl.textContent = `Sheet ${sheetNum} of ${total}`;

  wrap.appendChild(small);
  wrap.appendChild(lbl);
  $('outputGrid').appendChild(wrap);
}

// ── Download ─────────────────────────────────────────────────
function downloadPDF() {
  if (!mergedPdfBytes) return;
  const url = URL.createObjectURL(mergedPdfBytes);
  const a   = document.createElement('a');
  a.href     = url;
  a.download = 'labelpack-merged.pdf';
  a.click();
  URL.revokeObjectURL(url);
}

// ── Reset ────────────────────────────────────────────────────
function resetAll() {
  pdfDoc = null; rawPdfBytes = null; numPages = 0; mergedPdfBytes = null;
  fileInput.value = '';
  $('previewGrid').innerHTML = '';
  $('outputGrid').innerHTML  = '';
  ['statBar', 'summaryPill', 'previewSection', 'outputSection']
    .forEach(id => $(id).classList.remove('visible'));
  $('configSection').style.display = 'none';
  $('divider').style.display       = 'none';
  $('mergeBtn').disabled           = false;
  $('mergeBtn').innerHTML          = '<span>Merge to A4 sheets</span><span>→</span>';
  $('mergeDownloadBtn').disabled   = false;
  setProgress(false);
}

// ── Progress bar ─────────────────────────────────────────────
function setProgress(visible, label = '', pct = 0) {
  const wrap = $('progressWrap');
  visible ? wrap.classList.add('visible') : wrap.classList.remove('visible');
  if (visible) updateProgress(pct * 100, label);
}

function updateProgress(pct, label) {
  $('progressFill').style.width  = pct + '%';
  $('progressLabel').textContent = label;
  $('progressPct').textContent   = Math.round(pct) + '%';
}
