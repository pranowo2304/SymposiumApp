import { PDFDocument, StandardFonts, degrees, rgb } from 'pdf-lib';

/**
 * Sanitize text so it is 100% compatible with PDF StandardFonts (WinAnsi encoding)
 * and never throws encoding errors on special punctuation or emojis.
 */
function sanitizeWinAnsiText(raw: string): string {
  return (raw || '')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u2026/g, '...')
    .replace(/\u00A0/g, ' ')
    .replace(/[^\x20-\x7E\xA1-\xFF]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function ensurePdfFileName(fileName: string): string {
  const cleaned = (fileName || 'materi-event.pdf').trim();
  return /\.pdf$/i.test(cleaned) ? cleaned : `${cleaned}.pdf`;
}

/**
 * Splits a long event title into at most 2 balanced lines so the diagonal watermark
 * stays legible and never clips off narrow portrait or landscape pages.
 */
function splitWatermarkLines(text: string, maxCharsPerLine = 34): string[] {
  if (text.length <= maxCharsPerLine) return [text];
  const words = text.split(' ');
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (candidate.length <= maxCharsPerLine || !current) {
      current = candidate;
    } else {
      lines.push(current);
      current = word;
      if (lines.length === 1) {
        // Append remaining words on the second line cleanly
        const restIndex = words.indexOf(word);
        const remaining = words.slice(restIndex).join(' ');
        lines.push(remaining.length > maxCharsPerLine + 12 ? `${remaining.slice(0, maxCharsPerLine + 9)}...` : remaining);
        return lines;
      }
    }
  }
  if (current) lines.push(current);
  return lines.slice(0, 2);
}

/**
 * Embeds a permanent semi-transparent event name watermark (diagonal center + subtle footer)
 * on every page of a PDF ArrayBuffer, preserving original vector text and slide resolution.
 */
export async function applyEventWatermarkToPdfBytes(
  pdfBytes: ArrayBuffer | Uint8Array,
  watermarkText: string
): Promise<Uint8Array> {
  const safeText = sanitizeWinAnsiText(watermarkText);
  if (!safeText) {
    return pdfBytes instanceof Uint8Array ? pdfBytes : new Uint8Array(pdfBytes);
  }

  const pdfDoc = await PDFDocument.load(pdfBytes, {
    ignoreEncryption: true,
    updateMetadata: false,
  });

  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const lines = splitWatermarkLines(safeText.toUpperCase(), 32);
  const footerLabel = `Official Material - ${safeText}`;

  const pages = pdfDoc.getPages();
  for (const page of pages) {
    const { width, height } = page.getSize();
    const minDim = Math.min(width, height);
    const diagSpan = Math.hypot(width, height) * 0.62;

    // Fit font size dynamically to page diagonal width (using thin regular font)
    const longestLine = lines.reduce((a, b) => (a.length >= b.length ? a : b), '');
    let fontSize = Math.max(15, Math.min(40, minDim * 0.062));
    const measuredAtBase = fontRegular.widthOfTextAtSize(longestLine, fontSize);
    if (measuredAtBase > diagSpan && measuredAtBase > 0) {
      fontSize = Math.max(11, fontSize * (diagSpan / measuredAtBase));
    }

    const angleDeg = 35;
    const angleRad = (angleDeg * Math.PI) / 180;
    const lineGap = fontSize * 1.35;
    const totalBlockHeight = (lines.length - 1) * lineGap;

    // Draw centered ultra-subtle, thin, transparent diagonal watermark (1 or 2 lines)
    lines.forEach((line, idx) => {
      const textWidth = fontRegular.widthOfTextAtSize(line, fontSize);
      const offsetY = totalBlockHeight / 2 - idx * lineGap;

      // Center the rotated baseline around the middle of the page
      const halfW = textWidth / 2;
      const centerX = width / 2 - offsetY * Math.sin(angleRad);
      const centerY = height / 2 + offsetY * Math.cos(angleRad);
      const x = centerX - halfW * Math.cos(angleRad);
      const y = centerY - halfW * Math.sin(angleRad) - fontSize * 0.35;

      page.drawText(line, {
        x,
        y,
        size: fontSize,
        font: fontRegular,
        color: rgb(0.46, 0.5, 0.56),
        opacity: 0.075,
        rotate: degrees(angleDeg),
      });
    });

    // Draw ultra-subtle bottom-right footer watermark
    const footerSize = Math.max(7, Math.min(8.5, minDim * 0.013));
    const maxFooterWidth = width - 36;
    let displayFooter = footerLabel;
    while (
      displayFooter.length > 16 &&
      fontRegular.widthOfTextAtSize(displayFooter, footerSize) > maxFooterWidth
    ) {
      displayFooter = `${displayFooter.slice(0, -4)}...`;
    }
    const footerWidth = fontRegular.widthOfTextAtSize(displayFooter, footerSize);

    page.drawText(displayFooter, {
      x: Math.max(16, width - footerWidth - 18),
      y: 12,
      size: footerSize,
      font: fontRegular,
      color: rgb(0.48, 0.52, 0.58),
      opacity: 0.22,
    });
  }

  return pdfDoc.save();
}

export async function applyEventWatermarkToPdfBlob(
  blob: Blob,
  watermarkText: string
): Promise<Blob> {
  const buffer = await blob.arrayBuffer();
  const watermarkedBytes = await applyEventWatermarkToPdfBytes(buffer, watermarkText);
  return new Blob([watermarkedBytes.buffer as ArrayBuffer], { type: 'application/pdf' });
}

function triggerBrowserBlobDownload(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = ensurePdfFileName(fileName);
  link.rel = 'noopener noreferrer';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

export interface WatermarkedDownloadOptions {
  blob?: Blob | null;
  blobUrl?: string | null;
  externalUrl?: string | null;
  fileName: string;
  watermarkText?: string;
}

/**
 * Downloads a PDF material with an embedded event-name watermark applied on the fly.
 * Works for both uploaded Blobs (IndexedDB/Firestore) and external PDF URLs (via /api/pdf-proxy).
 */
export async function downloadWatermarkedPdf({
  blob,
  blobUrl,
  externalUrl,
  fileName,
  watermarkText,
}: WatermarkedDownloadOptions): Promise<{ watermarked: boolean }> {
  const cleanFileName = ensurePdfFileName(fileName);
  const cleanWatermark = sanitizeWinAnsiText(watermarkText || '');

  let sourceBytes: ArrayBuffer | null = null;

  if (blob) {
    sourceBytes = await blob.arrayBuffer();
  } else if (blobUrl) {
    const resp = await fetch(blobUrl);
    if (!resp.ok) {
      throw new Error('Gagal membaca file PDF dari penyimpanan lokal.');
    }
    sourceBytes = await resp.arrayBuffer();
  } else if (externalUrl) {
    const proxyUrl = `/api/pdf-proxy?url=${encodeURIComponent(externalUrl)}`;
    const resp = await fetch(proxyUrl);
    if (resp.ok) {
      const contentType = (resp.headers.get('content-type') || '').toLowerCase();
      const buf = await resp.arrayBuffer();
      const headerSlice = new TextDecoder('ascii').decode(new Uint8Array(buf.slice(0, 8)));
      if (contentType.includes('pdf') || headerSlice.includes('%PDF-')) {
        sourceBytes = buf;
      }
    }
  }

  if (sourceBytes) {
    if (cleanWatermark) {
      try {
        const watermarkedBytes = await applyEventWatermarkToPdfBytes(
          sourceBytes,
          cleanWatermark
        );
        const watermarkedBlob = new Blob([watermarkedBytes.buffer as ArrayBuffer], {
          type: 'application/pdf',
        });
        triggerBrowserBlobDownload(watermarkedBlob, cleanFileName);
        return { watermarked: true };
      } catch (err) {
        console.warn('PDF watermark fallback (downloading original PDF):', err);
      }
    }

    const originalBlob = new Blob([sourceBytes], { type: 'application/pdf' });
    triggerBrowserBlobDownload(originalBlob, cleanFileName);
    return { watermarked: false };
  }

  // Fallback for unreachable external URLs
  if (externalUrl) {
    const link = document.createElement('a');
    link.href = externalUrl;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    return { watermarked: false };
  }

  throw new Error('File PDF tidak tersedia untuk diunduh.');
}
