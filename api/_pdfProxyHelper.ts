import dns from 'dns/promises';
import net from 'net';
import { Readable } from 'stream';

const MAX_REDIRECTS = 5;
const FETCH_TIMEOUT_MS = 25_000;
const MAX_FULL_FILE_BYTES_SERVER = 80 * 1024 * 1024; // 80 MB on Express server
const MAX_SERVERLESS_RESPONSE_BYTES = 4 * 1024 * 1024; // Safe under Vercel's 4.5 MB payload limit

function isPrivateIpv4(ip: string): boolean {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  if (a === 169 && b === 254) return true; // Link-local / cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // RFC1918
  if (a === 192 && b === 168) return true; // RFC1918
  if (a === 192 && b === 0) return true;
  if (a >= 224) return true; // Multicast & reserved
  return false;
}

function isPrivateIpv6(ip: string): boolean {
  const normalized = ip.toLowerCase();
  if (normalized === '::' || normalized === '::1') return true;
  if (normalized.startsWith('fc') || normalized.startsWith('fd')) return true; // Unique local
  if (normalized.startsWith('fe8') || normalized.startsWith('fe9') || normalized.startsWith('fea') || normalized.startsWith('feb')) {
    return true; // Link-local
  }
  if (normalized.startsWith('::ffff:')) {
    const mappedV4 = normalized.slice(7);
    if (net.isIPv4(mappedV4)) return isPrivateIpv4(mappedV4);
  }
  return false;
}

function isBlockedIp(ip: string): boolean {
  if (net.isIPv4(ip)) return isPrivateIpv4(ip);
  if (net.isIPv6(ip)) return isPrivateIpv6(ip);
  return true;
}

export function normalizeExternalPdfFetchUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();

  // Google Drive: /file/d/<ID>/...
  const driveFileMatch = trimmed.match(/drive\.google\.com\/file\/d\/([a-zA-Z0-9_-]+)/);
  if (driveFileMatch?.[1]) {
    return `https://drive.usercontent.google.com/download?id=${encodeURIComponent(
      driveFileMatch[1]
    )}&export=download&confirm=t`;
  }

  // Google Drive: /open?id=<ID> or /uc?id=<ID>
  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase();
    if (host === 'drive.google.com' || host === 'drive.usercontent.google.com') {
      const idParam = parsed.searchParams.get('id');
      if (idParam && /^[a-zA-Z0-9_-]{10,120}$/.test(idParam)) {
        return `https://drive.usercontent.google.com/download?id=${encodeURIComponent(
          idParam
        )}&export=download&confirm=t`;
      }
    }

    // Dropbox share links -> direct download
    if (host === 'www.dropbox.com' || host === 'dropbox.com') {
      parsed.searchParams.delete('dl');
      parsed.searchParams.set('raw', '1');
      return parsed.toString();
    }
  } catch {
    // Let downstream validation handle invalid URL
  }

  return trimmed;
}

async function assertSafePublicUrl(rawUrl: string): Promise<URL> {
  if (!rawUrl || rawUrl.length > 2000) {
    throw new Error('URL PDF tidak valid atau terlalu panjang.');
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('Format URL PDF eksternal tidak valid.');
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Hanya tautan HTTP/HTTPS publik yang diizinkan.');
  }

  const hostname = parsed.hostname.toLowerCase();
  if (
    !hostname ||
    hostname === 'localhost' ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal') ||
    hostname.endsWith('.localhost')
  ) {
    throw new Error('Host tujuan tidak diizinkan.');
  }

  // Block raw IP literals targeting private ranges
  if (net.isIP(hostname)) {
    if (isBlockedIp(hostname)) {
      throw new Error('Alamat IP privat tidak diizinkan.');
    }
    return parsed;
  }

  // Resolve DNS and confirm every returned IP is public
  const records = await dns.lookup(hostname, { all: true });
  if (!records || records.length === 0) {
    throw new Error('Domain tautan PDF tidak dapat ditemukan.');
  }
  for (const rec of records) {
    if (isBlockedIp(rec.address)) {
      throw new Error('Domain mengarah ke alamat jaringan privat yang tidak diizinkan.');
    }
  }

  return parsed;
}

function sanitizeRangeHeader(rawRange: unknown): string | null {
  if (typeof rawRange !== 'string') return null;
  const trimmed = rawRange.trim();
  if (/^bytes=\d*-\d*$/.test(trimmed)) {
    return trimmed;
  }
  return null;
}

class PdfProxyUpstreamError extends Error {
  statusCode: number;
  code: string;
  constructor(statusCode: number, code: string, message: string) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
  }
}

async function fetchWithSafeRedirects(
  initialUrl: string,
  method: 'GET' | 'HEAD',
  rangeHeader: string | null,
  signal: AbortSignal
): Promise<{ response: globalThis.Response; finalUrl: string }> {
  let currentUrl = initialUrl;

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const parsed = await assertSafePublicUrl(currentUrl);
    if (parsed.hostname.toLowerCase() === 'accounts.google.com') {
      throw new PdfProxyUpstreamError(
        403,
        'DRIVE_PRIVATE',
        'File Google Drive masih berstatus Dibatasi (Private). Ubah izin berbagi di Google Drive menjadi "Siapa saja yang memiliki link (Pelihat)" agar semua peserta bisa melihat pratinjau PDF.'
      );
    }

    const headers: Record<string, string> = {
      'User-Agent': 'Mozilla/5.0 (compatible; SymposiumPdfViewer/1.0)',
      Accept: 'application/pdf,application/octet-stream,*/*;q=0.8',
    };
    if (rangeHeader) {
      headers.Range = rangeHeader;
    }

    const resp = await fetch(currentUrl, {
      method,
      headers,
      redirect: 'manual',
      signal,
    });

    if (resp.status >= 300 && resp.status < 400) {
      const location = resp.headers.get('location');
      if (!location) {
        return { response: resp, finalUrl: currentUrl };
      }
      currentUrl = new URL(location, currentUrl).toString();
      continue;
    }

    return { response: resp, finalUrl: currentUrl };
  }

  throw new Error('Terlalu banyak pengalihan (redirect) saat mengambil file PDF.');
}

/**
 * Extracts Google Drive's virus-scan confirmation URL when Google returns an HTML
 * confirmation form for very large public files (>100 MB or unscanned PDFs).
 */
function extractGoogleDriveConfirmUrl(html: string, currentUrl: string): string | null {
  if (!html.includes('download-form') && !html.includes('confirm')) return null;
  const actionMatch = html.match(/action="(https:\/\/drive\.usercontent\.google\.com\/download[^"]*)"/i);
  const idMatch = html.match(/name="id"\s+value="([^"]+)"/i);
  const confirmMatch = html.match(/name="confirm"\s+value="([^"]+)"/i);
  const uuidMatch = html.match(/name="uuid"\s+value="([^"]+)"/i);

  if (!idMatch?.[1]) return null;
  const base = actionMatch?.[1]?.replace(/&amp;/g, '&') || 'https://drive.usercontent.google.com/download';
  const nextUrl = new URL(base, currentUrl);
  nextUrl.searchParams.set('id', idMatch[1]);
  nextUrl.searchParams.set('export', 'download');
  nextUrl.searchParams.set('confirm', confirmMatch?.[1] || 't');
  if (uuidMatch?.[1]) {
    nextUrl.searchParams.set('uuid', uuidMatch[1]);
  }
  return nextUrl.toString();
}

export interface PdfProxyResponseAdapter {
  status: (code: number) => PdfProxyResponseAdapter;
  setHeader: (name: string, value: string) => void;
  json: (body: any) => void;
  send: (body: any) => void;
  end?: () => void;
  isExpressWritable?: boolean;
  expressRes?: NodeJS.WritableStream;
}

export async function handlePdfProxyRequest(params: {
  rawUrl: string;
  method: string;
  rangeHeader?: string;
  isServerless?: boolean;
  res: PdfProxyResponseAdapter;
}): Promise<void> {
  const { rawUrl, method, rangeHeader, isServerless = false, res } = params;

  const upperMethod = method.toUpperCase();
  if (upperMethod !== 'GET' && upperMethod !== 'HEAD') {
    res.setHeader('Allow', 'GET, HEAD');
    res.status(405).json({ error: 'Method Not Allowed' });
    return;
  }

  if (!rawUrl || !rawUrl.trim()) {
    res.status(400).json({ error: 'Parameter url wajib diisi.' });
    return;
  }

  const normalizedUrl = normalizeExternalPdfFetchUrl(rawUrl);
  const safeRange = sanitizeRangeHeader(rangeHeader);

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

  try {
    let { response: upstream, finalUrl } = await fetchWithSafeRedirects(
      normalizedUrl,
      upperMethod === 'HEAD' ? 'HEAD' : 'GET',
      safeRange,
      controller.signal
    );

    // If Google Drive returned an HTML virus-scan confirmation page for a large public file, resolve it once
    const initialCt = (upstream.headers.get('content-type') || '').toLowerCase();
    if (
      initialCt.includes('text/html') &&
      (finalUrl.includes('drive.google.com') || finalUrl.includes('drive.usercontent.google.com'))
    ) {
      let htmlBody = '';
      if (upperMethod === 'GET') {
        htmlBody = await upstream.text();
      } else {
        const probe = await fetchWithSafeRedirects(finalUrl, 'GET', null, controller.signal);
        htmlBody = await probe.response.text();
      }

      if (htmlBody.includes('accounts.google.com/v3/signin') || htmlBody.includes('ServiceLogin')) {
        throw new PdfProxyUpstreamError(
          403,
          'DRIVE_PRIVATE',
          'File Google Drive masih berstatus Dibatasi (Private). Ubah izin berbagi di Google Drive menjadi "Siapa saja yang memiliki link (Pelihat)" agar semua peserta bisa melihat pratinjau PDF.'
        );
      }

      const confirmedUrl = extractGoogleDriveConfirmUrl(htmlBody, finalUrl);
      if (confirmedUrl) {
        const retried = await fetchWithSafeRedirects(
          confirmedUrl,
          upperMethod === 'HEAD' ? 'HEAD' : 'GET',
          safeRange,
          controller.signal
        );
        upstream = retried.response;
        finalUrl = retried.finalUrl;
      }
    }

    if (!upstream.ok && upstream.status !== 206) {
      res.status(upstream.status === 404 ? 404 : upstream.status === 403 ? 403 : 502).json({
        code: upstream.status === 403 || upstream.status === 401 ? 'DRIVE_PRIVATE' : 'UPSTREAM_ERROR',
        error:
          upstream.status === 403 || upstream.status === 401
            ? 'File PDF tidak dapat diakses secara publik (pastikan izin berbagi tautan diatur ke "Siapa saja yang memiliki link").'
            : `Server sumber mengembalikan status HTTP ${upstream.status}.`,
      });
      return;
    }

    const upstreamContentType = (upstream.headers.get('content-type') || '').toLowerCase();
    const contentLengthHeader = upstream.headers.get('content-length');
    const contentLength = contentLengthHeader ? Number(contentLengthHeader) : 0;
    const contentRange = upstream.headers.get('content-range');
    const acceptRanges = upstream.headers.get('accept-ranges');

    // Reject obvious HTML or non-PDF text responses (e.g., private Google Drive login or web pages)
    const isAllowedUpstreamType =
      !upstreamContentType ||
      upstreamContentType.includes('application/pdf') ||
      upstreamContentType.includes('application/octet-stream') ||
      upstreamContentType.includes('binary/octet-stream') ||
      upstreamContentType.includes('application/x-pdf');

    if (upstreamContentType.includes('text/html') || !isAllowedUpstreamType) {
      res.status(422).json({
        code: 'NOT_DIRECT_PDF',
        error:
          'Tautan eksternal tidak mengembalikan file PDF langsung. Pastikan link Google Drive dibagikan untuk publik ("Siapa saja yang memiliki link") atau gunakan link file .pdf langsung.',
      });
      return;
    }

    if (upperMethod === 'HEAD') {
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'public, max-age=300');
      if (acceptRanges) {
        res.setHeader('Accept-Ranges', acceptRanges);
      } else {
        res.setHeader('Accept-Ranges', 'bytes');
      }
      if (contentLength > 0) {
        res.setHeader('Content-Length', String(contentLength));
      }
      if (contentRange) {
        res.setHeader('Content-Range', contentRange);
      }
      res.status(upstream.status);
      if (res.end) {
        res.end();
      } else {
        res.send('');
      }
      return;
    }

    // Check size bounds
    if (isServerless && contentLength > MAX_SERVERLESS_RESPONSE_BYTES) {
      res.status(413).json({
        error:
          'Ukuran potongan respon melebihi batas serverless dan server asal tidak mendukung Range streaming.',
      });
      return;
    }

    if (!isServerless && contentLength > MAX_FULL_FILE_BYTES_SERVER) {
      res.status(413).json({
        error: 'Ukuran file PDF melebihi batas pratinjau langsung (80 MB). Gunakan tombol Buka / Unduh.',
      });
      return;
    }

    // For serverless or small range chunks, buffer & validate magic bytes on offset 0
    if (isServerless || safeRange || !res.isExpressWritable || !res.expressRes || !upstream.body) {
      const arrayBuffer = await upstream.arrayBuffer();
      const buffer = Buffer.from(arrayBuffer);

      if (isServerless && buffer.length > MAX_SERVERLESS_RESPONSE_BYTES) {
        res.status(413).json({
          error: 'File terlalu besar untuk respon tunggal serverless tanpa dukungan Range.',
        });
        return;
      }

      // If starting at byte 0, verify PDF signature (%PDF-)
      const isByteZero = !safeRange || safeRange.startsWith('bytes=0-');
      if (isByteZero && buffer.length >= 5) {
        const prefix = buffer.subarray(0, 1024).toString('latin1');
        if (!prefix.includes('%PDF-')) {
          res.status(422).json({
            error:
              'Konten dari tautan eksternal bukan dokumen PDF yang valid (kemungkinan link belum bersifat publik atau berupa halaman web).',
          });
          return;
        }
      }

      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Disposition', 'inline; filename="materi.pdf"');
      res.setHeader('Accept-Ranges', acceptRanges || 'bytes');
      res.setHeader('Content-Length', String(buffer.length));
      if (contentRange) {
        res.setHeader('Content-Range', contentRange);
      }
      res.setHeader('Cache-Control', 'public, max-age=300');
      res.status(upstream.status).send(buffer);
      return;
    }

    // Express streaming path for full PDFs up to 80 MB
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Disposition', 'inline; filename="materi.pdf"');
    res.setHeader('Accept-Ranges', acceptRanges || 'bytes');
    if (contentLength > 0) {
      res.setHeader('Content-Length', String(contentLength));
    }
    if (contentRange) {
      res.setHeader('Content-Range', contentRange);
    }
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.status(upstream.status);

    const nodeStream = Readable.fromWeb(upstream.body as any);
    nodeStream.on('error', () => {
      try {
        res.end?.();
      } catch {
        // ignore stream close errors
      }
    });
    nodeStream.pipe(res.expressRes);
  } catch (err: any) {
    if (err instanceof PdfProxyUpstreamError) {
      res.status(err.statusCode).json({
        code: err.code,
        error: err.message,
      });
      return;
    }
    const isAbort = err?.name === 'AbortError';
    res.status(isAbort ? 504 : 400).json({
      code: isAbort ? 'TIMEOUT' : 'PROXY_ERROR',
      error: isAbort
        ? 'Waktu tunggu habis saat mengambil file PDF dari tautan eksternal.'
        : err?.message || 'Gagal memuat file PDF dari tautan eksternal.',
    });
  } finally {
    clearTimeout(timeout);
  }
}
