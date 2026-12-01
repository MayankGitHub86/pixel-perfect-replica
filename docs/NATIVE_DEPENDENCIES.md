# RecruitFlow — Native Dependencies for Production Containers

This document lists all native system dependencies required by the CV processing pipeline and how to install them in a Linux container environment.

---

## Why Native Dependencies?

The CV processing pipeline uses three features that require native OS libraries:

| Feature | Library | Native Dependency |
|---|---|---|
| Scanned PDF rasterization | `@napi-rs/canvas` | Cairo, Pango, JPEG, GIF, librsvg |
| Tesseract OCR | `tesseract.js` | Tesseract OCR binary + language data |
| PDF parsing (embedded text) | `pdfjs-dist` ^6.5.438 | None (pure JS, requires Node >=22.13) |
| DOCX parsing | `mammoth` | None (pure JS) |

---

## Installed Package Versions

| npm Package | Version | Purpose |
|---|---|---|
| `@napi-rs/canvas` | ^0.1.x | Provides `NapiCanvasFactory` for `pdfjs-dist` rasterization |
| `tesseract.js` | ^7.x | OCR engine (Node.js wrapper for Tesseract) |
| `pdfjs-dist` | ^6.5.438 | PDF text extraction and rasterization |
| `mammoth` | ^1.x | DOCX (Word) document parsing |
| `pdf-parse` | ^2.x | Fallback PDF text extraction |

---

## Alpine Linux (Docker — Recommended)

The production `Dockerfile` installs these packages:

```dockerfile
RUN apk add --no-cache \
    tesseract-ocr \
    tesseract-ocr-data-eng \
    ttf-dejavu \
    cairo \
    pango \
    jpeg \
    giflib \
    librsvg \
    openssl \
    wget \
    ca-certificates
```

> [!IMPORTANT]
> `tesseract-ocr-data-eng` installs the English language model. Add additional language packs (e.g. `tesseract-ocr-data-hin` for Hindi) if the company receives CVs in other languages.

---

## Ubuntu / Debian (native deployment)

```bash
sudo apt-get update
sudo apt-get install -y \
    tesseract-ocr \
    tesseract-ocr-eng \
    libcairo2-dev \
    libpango1.0-dev \
    libjpeg-dev \
    libgif-dev \
    librsvg2-dev
```

---

## Verifying the OCR Pipeline

After deployment, run the OCR self-test:

```bash
# Inside the container:
docker exec recruitflow-backend-prod \
  node -e "const t=require('tesseract.js'); t.recognize(Buffer.from(''), 'eng').then(() => console.log('Tesseract OK')).catch(e => console.error('Tesseract FAIL', e.message))"
```

Expected: `Tesseract OK` (may print a warning about empty buffer, which is normal).

---

## pdfjs-dist Canvas Compatibility Note

> [!NOTE]
> `pdfjs-dist` v3.11.174 internally calls `require('canvas')` for rasterizing PDF pages with raster images.
>
> RecruitFlow solves this by passing a `NapiCanvasFactory` (using `@napi-rs/canvas`) to `pdfjsLib.getDocument({ canvasFactory: ... })`.
> This eliminates the `Cannot find module 'canvas'` error that occurs on Node.js without the `canvas` npm package.
>
> Do NOT install the `canvas` npm package — it conflicts with `@napi-rs/canvas` and requires additional system libraries (node-gyp, Xorg headers).

---

## Legacy .doc Format

> [!WARNING]
> Legacy binary Word format (`.doc`, OLE2) is **explicitly unsupported** and rejected by the CV parser with a clear error message:
> `"Legacy .doc format is not supported. Please convert to .docx or .pdf."`
>
> Recruiters who send CVs in `.doc` format must convert to `.docx` or `.pdf` before submitting.

---

## Tesseract Language Packs

By default, only the English language pack (`eng`) is installed. To add more:

```bash
# Alpine
apk add tesseract-ocr-data-hin tesseract-ocr-data-ara

# Debian/Ubuntu
apt-get install tesseract-ocr-hin tesseract-ocr-ara
```

Then update `ocrService.ts` to pass the additional language code to Tesseract.
