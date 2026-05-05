# LabelPack — PDF Label Merger

A single-page browser app that merges multi-page label PDFs into compact A4 sheets (4-up layout by default).

## Features
- **Drag & drop** PDF upload
- **Live page previews** of all input pages
- **Configurable layouts**: 2-up, 4-up (2×2), or 6-up (2×3)
- **Stats bar**: shows input pages → output A4 sheets
- **Output sheet preview** before download
- **Download** merged PDF
- Runs 100% in browser — no server upload

## Deploy to Vercel

```bash
npm i -g vercel
vercel --prod
```

Or connect your GitHub repo to Vercel and it auto-deploys.

## How it works
- PDF.js renders each page to a canvas
- jsPDF stitches canvases into an A4 grid
- Result is downloaded as a new PDF
