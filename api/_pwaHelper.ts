import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import zlib from 'zlib';
import sharp from 'sharp';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export type IconPurpose = 'any' | 'maskable' | 'apple';

export interface LiveEventMeta {
  title: string;
  shortName: string;
  description: string;
  themeColorHex: string;
  logoUrl: string;
  version: string;
}

const THEME_COLOR_HEX_MAP: Record<string, string> = {
  'emerald-green': '#065f46',
  'medical-navy': '#0f172a',
  'gold-amber': '#b45309',
  'cyan-teal': '#0e7490',
  'crimson-ruby': '#9f1239',
  'royal-indigo': '#3730a3',
};

const DEFAULT_META: LiveEventMeta = {
  title: 'MUNAS 5 ADHPHKI 2026',
  shortName: 'ADHPHKI 2026',
  description:
    'Aplikasi Mobile Resmi Konferensi Ilmiah Veteriner Nasional Hewan Kecil IV & Musyawarah Nasional V ADHPHKI 2026',
  themeColorHex: '#065f46',
  logoUrl: '',
  version: 'default',
};

interface CachedMeta {
  data: LiveEventMeta;
  expiresAt: number;
}

let cachedEventMeta: CachedMeta | null = null;
const iconBufferCache = new Map<string, Buffer>();
const MAX_ICON_CACHE_ENTRIES = 24;

function readFirebaseConfig(): { projectId: string; firestoreDatabaseId: string } | null {
  const candidates = [
    path.resolve(process.cwd(), 'firebase-applet-config.json'),
    path.resolve(__dirname, '../firebase-applet-config.json'),
  ];
  for (const filePath of candidates) {
    try {
      if (fs.existsSync(filePath)) {
        const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
        if (parsed?.projectId && parsed?.firestoreDatabaseId) {
          return {
            projectId: String(parsed.projectId),
            firestoreDatabaseId: String(parsed.firestoreDatabaseId),
          };
        }
      }
    } catch {
      // Try next candidate
    }
  }
  return null;
}

function buildShortName(title: string): string {
  const trimmed = title.trim();
  if (!trimmed) return 'ADHPHKI 2026';
  if (trimmed.length <= 12) return trimmed;
  if (/adhphki/i.test(trimmed)) return 'ADHPHKI 2026';
  return trimmed.slice(0, 12).trim();
}

function computeVersionHash(seed: string): string {
  return crypto.createHash('sha1').update(seed).digest('hex').slice(0, 10);
}

export async function fetchLiveEventMeta(forceRefresh = false): Promise<LiveEventMeta> {
  const now = Date.now();
  if (!forceRefresh && cachedEventMeta && cachedEventMeta.expiresAt > now) {
    return cachedEventMeta.data;
  }

  const fbConfig = readFirebaseConfig();
  if (!fbConfig) {
    return DEFAULT_META;
  }

  const endpoint = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    fbConfig.projectId
  )}/databases/${encodeURIComponent(fbConfig.firestoreDatabaseId)}/documents/event_info/main`;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 4500);

  try {
    const resp = await fetch(endpoint, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    if (!resp.ok) {
      throw new Error(`Firestore REST returned HTTP ${resp.status}`);
    }
    const json = (await resp.json()) as any;
    const fields = json?.fields || {};

    const title = String(fields.title?.stringValue || DEFAULT_META.title).trim();
    const subtitle = String(fields.subtitle?.stringValue || '').trim();
    const themeColorKey = String(fields.themeColor?.stringValue || 'emerald-green').trim();
    const logoUrl = String(fields.logoUrl?.stringValue || '').trim();
    const updatedAt = String(
      fields.updatedAt?.timestampValue || json?.updateTime || ''
    ).trim();

    const version = computeVersionHash(
      `${updatedAt}|${logoUrl.length}|${logoUrl.slice(0, 96)}|${logoUrl.slice(-48)}`
    );

    const meta: LiveEventMeta = {
      title,
      shortName: buildShortName(title),
      description: subtitle || DEFAULT_META.description,
      themeColorHex: THEME_COLOR_HEX_MAP[themeColorKey] || DEFAULT_META.themeColorHex,
      logoUrl,
      version,
    };

    cachedEventMeta = {
      data: meta,
      expiresAt: now + 15_000,
    };
    return meta;
  } catch {
    return cachedEventMeta?.data || DEFAULT_META;
  } finally {
    clearTimeout(timeout);
  }
}

export async function buildDynamicManifest(): Promise<Record<string, any>> {
  const meta = await fetchLiveEventMeta();
  const v = encodeURIComponent(meta.version);

  return {
    id: '/',
    name: meta.title,
    short_name: meta.shortName,
    description: meta.description,
    start_url: '/',
    scope: '/',
    display: 'standalone',
    orientation: 'portrait',
    background_color: '#ffffff',
    theme_color: meta.themeColorHex,
    lang: 'id',
    icons: [
      {
        src: `/api/pwa/icon?size=192&v=${v}`,
        sizes: '192x192',
        type: 'image/png',
        purpose: 'any',
      },
      {
        src: `/api/pwa/icon?size=512&v=${v}`,
        sizes: '512x512',
        type: 'image/png',
        purpose: 'any',
      },
      {
        src: `/api/pwa/icon?size=512&purpose=maskable&v=${v}`,
        sizes: '512x512',
        type: 'image/png',
        purpose: 'maskable',
      },
    ],
  };
}

function isSafeRemoteUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '0.0.0.0' ||
      host === '::1' ||
      host.endsWith('.local') ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      host.startsWith('169.254.') ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function readFallbackStaticIcon(size: number, purpose: IconPurpose): Buffer | null {
  const preferredFile =
    purpose === 'apple'
      ? 'apple-touch-icon.png'
      : purpose === 'maskable'
        ? 'pwa-maskable-512x512.png'
        : size <= 192
          ? 'pwa-192x192.png'
          : 'pwa-512x512.png';

  const candidates = [
    path.resolve(process.cwd(), 'public', preferredFile),
    path.resolve(process.cwd(), 'dist', preferredFile),
    path.resolve(__dirname, '../public', preferredFile),
    path.resolve(__dirname, '../dist', preferredFile),
  ];

  for (const filePath of candidates) {
    try {
      if (fs.existsSync(filePath)) {
        return fs.readFileSync(filePath);
      }
    } catch {
      // Try next candidate
    }
  }
  return null;
}

async function resolveLogoSourceBuffer(logoUrl: string): Promise<Buffer | null> {
  if (!logoUrl) return null;

  if (logoUrl.startsWith('data:image/')) {
    const commaIdx = logoUrl.indexOf(',');
    if (commaIdx === -1) return null;
    const header = logoUrl.slice(0, commaIdx);
    const body = logoUrl.slice(commaIdx + 1);
    if (header.includes(';base64')) {
      return Buffer.from(body, 'base64');
    }
    return Buffer.from(decodeURIComponent(body), 'utf8');
  }

  if (isSafeRemoteUrl(logoUrl)) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 4000);
    try {
      const resp = await fetch(logoUrl, { signal: controller.signal });
      if (!resp.ok) return null;
      const contentLength = Number(resp.headers.get('content-length') || 0);
      if (contentLength > 5 * 1024 * 1024) return null;
      const arr = await resp.arrayBuffer();
      if (arr.byteLength === 0 || arr.byteLength > 5 * 1024 * 1024) return null;
      return Buffer.from(arr);
    } catch {
      return null;
    } finally {
      clearTimeout(timeout);
    }
  }

  return null;
}

/**
 * Detects if a PNG buffer was truncated before its IEND chunk (e.g., legacy
 * unoptimized high-res uploads clamped at Firestore field limits) and computes
 * the exact number of validly decoded scanlines so sharp can crop cleanly
 * without repeating bottom scanlines.
 */
async function detectTruncatedPngValidHeight(
  buf: Buffer
): Promise<{ width: number; validHeight: number } | null> {
  const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (buf.length < 33 || !buf.subarray(0, 8).equals(PNG_SIG)) {
    return null;
  }
  if (buf.includes(Buffer.from('IEND'))) {
    return null;
  }

  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  const bitDepth = buf[24];
  const colorType = buf[25];
  if (width <= 0 || height <= 0 || bitDepth !== 8) {
    return null;
  }

  const channels =
    colorType === 6 ? 4 : colorType === 2 ? 3 : colorType === 4 ? 2 : colorType === 0 || colorType === 3 ? 1 : 0;
  if (channels === 0) return null;

  // Collect all IDAT payload bytes (including the truncated final IDAT chunk)
  const idatParts: Buffer[] = [];
  let offset = 8;
  while (offset + 8 <= buf.length) {
    const chunkLen = buf.readUInt32BE(offset);
    const chunkType = buf.subarray(offset + 4, offset + 8).toString('ascii');
    const dataStart = offset + 8;
    const dataEnd = Math.min(buf.length, dataStart + chunkLen);
    if (chunkType === 'IDAT' && dataEnd > dataStart) {
      idatParts.push(buf.subarray(dataStart, dataEnd));
    }
    if (dataStart + chunkLen + 4 > buf.length) break;
    offset = dataStart + chunkLen + 4;
  }

  if (idatParts.length === 0) return null;

  const compressed = Buffer.concat(idatParts);
  const inflatedBytes = await new Promise<number>((resolve) => {
    let total = 0;
    const inflater = zlib.createInflate();
    inflater.on('data', (chunk: Buffer) => {
      total += chunk.length;
    });
    inflater.on('error', () => {
      resolve(total);
    });
    inflater.on('end', () => {
      resolve(total);
    });
    inflater.write(compressed);
    inflater.flush();
    inflater.end();
  });

  const rowStride = 1 + width * channels;
  const recoveredRows = Math.floor(inflatedBytes / rowStride);
  if (recoveredRows > 16 && recoveredRows < height) {
    return { width, validHeight: Math.max(1, recoveredRows - 2) };
  }
  return null;
}

export function normalizeIconSize(rawSize: unknown): number {
  const parsed = Number(rawSize);
  if (parsed === 180) return 180;
  if (parsed === 192) return 192;
  return 512;
}

export function normalizeIconPurpose(rawPurpose: unknown): IconPurpose {
  if (rawPurpose === 'maskable') return 'maskable';
  if (rawPurpose === 'apple') return 'apple';
  return 'any';
}

export async function generateEventIconPng(
  rawSize: unknown,
  rawPurpose: unknown
): Promise<{ buffer: Buffer; version: string }> {
  const size = normalizeIconSize(rawSize);
  const purpose = normalizeIconPurpose(rawPurpose);
  const meta = await fetchLiveEventMeta();

  const cacheKey = `${meta.version}:${size}:${purpose}`;
  const cached = iconBufferCache.get(cacheKey);
  if (cached) {
    return { buffer: cached, version: meta.version };
  }

  const sourceBuffer = await resolveLogoSourceBuffer(meta.logoUrl);

  if (sourceBuffer) {
    try {
      const paddingRatio = purpose === 'maskable' ? 0.16 : purpose === 'apple' ? 0.08 : 0.06;
      const paddingPx = Math.round(size * paddingRatio);
      const innerSize = Math.max(32, size - paddingPx * 2);

      let pipeline = sharp(sourceBuffer, { failOn: 'none', density: 300 });
      const truncatedBounds = await detectTruncatedPngValidHeight(sourceBuffer);
      if (truncatedBounds) {
        pipeline = pipeline.extract({
          left: 0,
          top: 0,
          width: truncatedBounds.width,
          height: truncatedBounds.validHeight,
        });
      }

      const fittedLogo = await pipeline
        .resize(innerSize, innerSize, {
          fit: 'contain',
          background: { r: 255, g: 255, b: 255, alpha: 0 },
        })
        .png()
        .toBuffer();

      const finalPng = await sharp({
        create: {
          width: size,
          height: size,
          channels: 4,
          background: { r: 255, g: 255, b: 255, alpha: 1 },
        },
      })
        .composite([{ input: fittedLogo, gravity: 'center' }])
        .png({ compressionLevel: 9 })
        .toBuffer();

      if (iconBufferCache.size >= MAX_ICON_CACHE_ENTRIES) {
        const firstKey = iconBufferCache.keys().next().value;
        if (firstKey) iconBufferCache.delete(firstKey);
      }
      iconBufferCache.set(cacheKey, finalPng);
      return { buffer: finalPng, version: meta.version };
    } catch {
      // Fall through to static fallback icon
    }
  }

  const fallback = readFallbackStaticIcon(size, purpose);
  if (fallback) {
    return { buffer: fallback, version: meta.version };
  }

  // Last-resort valid solid emerald PNG
  const emergencyPng = await sharp({
    create: {
      width: size,
      height: size,
      channels: 4,
      background: { r: 6, g: 95, b: 70, alpha: 1 },
    },
  })
    .png()
    .toBuffer();

  return { buffer: emergencyPng, version: meta.version };
}
