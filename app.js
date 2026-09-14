// ── pdf.js setup (thumbnails only) ──────────────────────────
pdfjsLib.GlobalWorkerOptions.workerSrc =
  'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';

const { PDFDocument, degrees } = PDFLib;

// A4 dimensions in PDF points (72pt = 1 inch)
const A4_W = 595.28;
const A4_H = 841.89;

const THUMB_W  = 260;   // input thumbnail width (px)
const OUT_W    = 440;   // output thumbnail width (px)

// ── State ────────────────────────────────────────────────────
// Each source: { id, name, bytes (ArrayBuffer), numPages, thumbs: [canvas] }
let sources        = [];
let nextSourceId   = 1;
let labelsPerSheet = 4;
let mergedPdfBytes = null;
let busy           = false;

// ── Layout definitions ───────────────────────────────────────
const LAYOUTS = {
  2: { cols: 1, rows: 2 },
  4: { cols: 2, rows: 2 },
  6: { cols: 2, rows: 3 },
};

// ── Helpers ──────────────────────────────────────────────────
const $ = id => document.getElementById(id);
const totalPages = () => sources.reduce((n, s) => n + s.numPages, 0);
const isPdfFile  = f => f && (f.type === 'application/pdf' || /\.pdf$/i.test(f.name));

function showError(msg) {
  const box = $('errorBox');
  box.textContent = msg;
  box.classList.add('visible');
  clearTimeout(showError._t);
  showError._t = setTimeout(() => box.classList.remove('visible'), 8000);
}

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
  addFiles(e.dataTransfer.files);
});
fileInput.addEventListener('change', e => { addFiles(e.target.files); fileInput.value = ''; });
$('mergeBtn').addEventListener('click', () => mergePDF(false));
$('mergeDownloadBtn').addEventListener('click', () => mergePDF(true));
$('resetBtn').addEventListener('click', resetAll);
$('downloadBtn').addEventListener('click', downloadPDF);

// ── Load & preview PDFs ──────────────────────────────────────
async function addFiles(fileList) {
  const files = Array.from(fileList || []).filter(isPdfFile);
  if (!files.length) { showError('Only PDF files are accepted.'); return; }
  if (busy) { showError('Please wait for the current operation to finish.'); return; }
  busy = true;

  invalidateOutput();
  setProgress(true, 'Loading…', 0);

  try {
    for (let fi = 0; fi < files.length; fi++) {
      const file = files[fi];
      const src  = { id: nextSourceId++, name: file.name, bytes: null, numPages: 0, thumbs: [] };
      let pdfDoc = null;
      try {
        src.bytes = await file.arrayBuffer();
        // pdf.js gets its own copy — it transfers the buffer to the worker
        pdfDoc = await pdfjsLib.getDocument({ data: src.bytes.slice(0) }).promise;
        src.numPages = pdfDoc.numPages;

        for (let i = 1; i <= src.numPages; i++) {
          const page  = await pdfDoc.getPage(i);
          const base  = page.getViewport({ scale: 1 });
          const vp    = page.getViewport({ scale: THUMB_W / base.width });
          const canvas = document.createElement('canvas');
          canvas.width  = Math.round(vp.width);
          canvas.height = Math.round(vp.height);
          await page.render({ canvasContext: canvas.getContext('2d'), viewport: vp }).promise;
          page.cleanup();
          src.thumbs.push(canvas);
          updateProgress(((fi + i / src.numPages) / files.length) * 100,
            `${file.name} — page ${i} of ${src.numPages}…`);
        }
        sources.push(src);
      } catch (err) {
        console.error(err);
        showError(`Could not read "${file.name}": ${err.message || err}`);
      } finally {
        if (pdfDoc) pdfDoc.destroy();
      }
    }
  } finally {
    busy = false;
    setProgress(false);
    refreshUI();
  }
}

function removeSource(id) {
  if (busy) return;
  sources = sources.filter(s => s.id !== id);
  invalidateOutput();
  refreshUI();
}

// Rebuild file list + preview grid from state
function refreshUI() {
  const list = $('fileList');
  const grid = $('previewGrid');
  list.innerHTML = '';
  grid.innerHTML = '';

  sources.forEach((src, si) => {
    const row = document.createElement('div');
    row.className = 'file-row';
    row.innerHTML =
      `<span class="file-idx">${si + 1}</span>` +
      `<span class="file-name" title="${escapeHtml(src.name)}">${escapeHtml(src.name)}</span>` +
      `<span class="file-pages">${src.numPages} pg</span>` +
      `<button class="file-remove" title="Remove file" aria-label="Remove file">✕</button>`;
    row.querySelector('.file-remove').addEventListener('click', () => removeSource(src.id));
    list.appendChild(row);

    src.thumbs.forEach((canvas, i) => renderThumb(canvas, si + 1, i + 1, src.name));
  });

  const has = sources.length > 0;
  ['statBar', 'summaryPill', 'previewSection'].forEach(id => $(id).classList.toggle('visible', has));
  $('fileList').classList.toggle('visible', has);
  $('configSection').style.display = has ? '' : 'none';
  $('dropZone').classList.toggle('has-files', has);
  updateStats();
}

function renderThumb(canvas, fileNum, pageNum, fileName) {
  const wrap  = document.createElement('div');
  wrap.className = 'preview-thumb';
  wrap.title = `${fileName} — page ${pageNum}`;

  const num = document.createElement('div');
  num.className   = 'page-num';
  num.textContent = sources.length > 1 ? `f${fileNum} · pg ${pageNum}` : `pg ${pageNum}`;

  wrap.appendChild(canvas);
  wrap.appendChild(num);
  $('previewGrid').appendChild(wrap);
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, c =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// ── Stats ────────────────────────────────────────────────────
function updateStats() {
  const n      = totalPages();
  const sheets = Math.ceil(n / labelsPerSheet);
  const saved  = n - sheets;
  const nf     = sources.length;

  $('statIn').textContent    = n || '—';
  $('statOut').textContent   = sheets || '—';
  $('statSaved').textContent = saved > 0 ? saved : '—';
  $('summaryText').innerHTML =
    `<strong>${n} page${n !== 1 ? 's' : ''}</strong>` +
    (nf > 1 ? ` from <strong>${nf} PDFs</strong>` : ' PDF') +
    ` → <strong>${sheets} A4 sheet${sheets !== 1 ? 's' : ''}</strong>`;
  $('compressionTag').textContent = `${labelsPerSheet}-up layout`;
}

// ── Merge (pure vector via pdf-lib, zero rasterization) ──────
async function mergePDF(autoDownload = false) {
  if (busy || !sources.length) return;
  busy = true;

  const btn   = $('mergeBtn');
  const btnDl = $('mergeDownloadBtn');
  btn.disabled   = true;
  btnDl.disabled = true;
  btn.innerHTML  = '<div class="spinner"></div> <span>Merging…</span>';
  $('outputGrid').innerHTML = '';
  setProgress(true, 'Reading source PDFs…', 0);

  let previewDoc = null;
  try {
    const layout = LAYOUTS[labelsPerSheet] || LAYOUTS[4];
    const { cols, rows } = layout;
    const cellW = A4_W / cols;
    const cellH = A4_H / rows;

    const outDoc = await PDFDocument.create();

    // Embed every page of every source once, in order.
    // Each page becomes a single XObject; drawPage() just references it —
    // no duplication, which keeps file size small.
    const items = [];   // { embedded, rotation }
    for (let si = 0; si < sources.length; si++) {
      const src = sources[si];
      updateProgress((si / sources.length) * 15, `Embedding ${src.name}…`);
      const srcDoc  = await PDFDocument.load(src.bytes, { ignoreEncryption: true });
      const indices = Array.from({ length: srcDoc.getPageCount() }, (_, i) => i);
      const embedded = await outDoc.embedPdf(srcDoc, indices);
      const pages    = srcDoc.getPages();
      embedded.forEach((e, i) => {
        // pdf-lib ignores /Rotate when embedding; remember it so we can re-apply.
        const rot = ((pages[i].getRotation().angle % 360) + 360) % 360;
        items.push({ embedded: e, rotation: rot });
      });
    }

    const numPages    = items.length;
    const totalSheets = Math.ceil(numPages / labelsPerSheet);
    updateProgress(15, 'Building sheets…');

    for (let s = 0; s < totalSheets; s++) {
      const outPage = outDoc.addPage([A4_W, A4_H]);

      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const pageIdx = s * labelsPerSheet + r * cols + c;
          if (pageIdx >= numPages) continue;

          const { embedded, rotation } = items[pageIdx];
          const { width: srcW, height: srcH } = embedded.size();
          const sideways = rotation === 90 || rotation === 270;

          // Size as displayed (after /Rotate)
          const dispW = sideways ? srcH : srcW;
          const dispH = sideways ? srcW : srcH;

          // Scale to fit cell, preserving aspect ratio
          const scale = Math.min(cellW / dispW, cellH / dispH);
          const dw    = dispW * scale;
          const dh    = dispH * scale;

          // PDF origin is bottom-left; center page within its cell
          const cellX = c * cellW;
          const cellY = A4_H - (r + 1) * cellH;
          const dx    = cellX + (cellW - dw) / 2;
          const dy    = cellY + (cellH - dh) / 2;

          // drawPage rotates around (x, y) after scaling, so shift the origin
          // so the rotated box lands in the cell. /Rotate is clockwise;
          // pdf-lib's rotate is counter-clockwise, hence the negation.
          let x = dx, y = dy;
          if (rotation === 90)       { y = dy + dh; }
          else if (rotation === 180) { x = dx + dw; y = dy + dh; }
          else if (rotation === 270) { x = dx + dw; }

          outPage.drawPage(embedded, {
            x, y,
            width:  srcW * scale,
            height: srcH * scale,
            rotate: degrees(-rotation),
          });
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
    previewDoc = await pdfjsLib.getDocument({ data: pdfBytes.slice(0) }).promise;
    $('outputGrid').innerHTML = '';
    for (let i = 1; i <= previewDoc.numPages; i++) {
      const page  = await previewDoc.getPage(i);
      const base  = page.getViewport({ scale: 1 });
      const vp    = page.getViewport({ scale: OUT_W / base.width });
      const canvas = document.createElement('canvas');
      canvas.width  = Math.round(vp.width);
      canvas.height = Math.round(vp.height);
      await page.render({ canvasContext: canvas.getContext('2d'), viewport: vp }).promise;
      page.cleanup();
      renderOutputThumb(canvas, i, previewDoc.numPages);
      updateProgress(95 + (i / previewDoc.numPages) * 5, `Preview ${i}…`);
    }

    $('divider').style.display = '';
    $('outputSection').style.display = '';
    $('outputSection').classList.add('visible');
    btn.innerHTML = '<span>Re-merge</span><span>→</span>';
    if (autoDownload) downloadPDF();
  } catch (err) {
    console.error(err);
    showError(`Merge failed: ${err.message || err}`);
    btn.innerHTML = '<span>Merge to A4 sheets</span><span>→</span>';
  } finally {
    if (previewDoc) previewDoc.destroy();
    setProgress(false);
    btn.disabled   = false;
    btnDl.disabled = false;
    busy = false;
  }
}

function renderOutputThumb(canvas, sheetNum, total) {
  const wrap  = document.createElement('div');
  wrap.className = 'output-page';

  const lbl = document.createElement('div');
  lbl.className   = 'pg-label';
  lbl.textContent = `Sheet ${sheetNum} of ${total}`;

  wrap.appendChild(canvas);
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
  document.body.appendChild(a);
  a.click();
  a.remove();
  // Revoking synchronously can cancel the download in some browsers
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

// ── Reset ────────────────────────────────────────────────────
function invalidateOutput() {
  mergedPdfBytes = null;
  $('outputGrid').innerHTML = '';
  $('outputSection').classList.remove('visible');
  $('outputSection').style.display = 'none';
  $('divider').style.display = 'none';
  $('mergeBtn').innerHTML = '<span>Merge to A4 sheets</span><span>→</span>';
}

function resetAll() {
  if (busy) return;
  sources = [];
  fileInput.value = '';
  invalidateOutput();
  refreshUI();
  setProgress(false);
}

// ── Progress bar ─────────────────────────────────────────────
function setProgress(visible, label = '', pct = 0) {
  const wrap = $('progressWrap');
  wrap.classList.toggle('visible', visible);
  if (visible) updateProgress(pct, label);
}

function updateProgress(pct, label) {
  $('progressFill').style.width  = pct + '%';
  $('progressLabel').textContent = label;
  $('progressPct').textContent   = Math.round(pct) + '%';
}
