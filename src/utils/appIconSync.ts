import { SymposiumInfo } from '../types';
import { SYMPOSIUM_INFO } from '../data/symposiumData';
import { getThemePalette } from './themeColors';

function updateFaviconLink(href: string, type?: string) {
  if (typeof document === 'undefined') return;
  let link = document.querySelector('link[rel="icon"][type="image/png"]') as HTMLLinkElement | null;
  if (!link) {
    link = document.querySelector('link[rel="icon"]') as HTMLLinkElement | null;
  }
  if (!link) {
    link = document.createElement('link');
    link.rel = 'icon';
    document.head.appendChild(link);
  }
  if (type) {
    link.type = type;
  } else {
    link.removeAttribute('type');
  }
  link.href = href;
}

function resolveAbsoluteUrl(url: string): string {
  if (!url) return '';
  if (url.startsWith('data:') || url.startsWith('http://') || url.startsWith('https://')) {
    return url;
  }
  try {
    return new URL(url, window.location.href).href;
  } catch {
    return url;
  }
}

function computeSimpleVersion(input: string): string {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

/**
 * Synchronizes browser tab favicon, theme-color, and HTTP PWA manifest / Apple Touch Icon
 * cache-busting query versions with the active Event Logo.
 *
 * IMPORTANT: Never set <link rel="manifest"> or <link rel="apple-touch-icon"> to data: URIs.
 * Both always point to real HTTP endpoints (/api/pwa/manifest and /api/pwa/icon) served from
 * the live Event Logo in Firestore so Android Chrome (WebAPK) and iOS Safari render the Event Logo.
 */
export function syncAppIconWithEventLogo(eventInfo?: SymposiumInfo): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;

  const info = eventInfo || SYMPOSIUM_INFO;
  const palette = getThemePalette(info);
  const rawLogoUrl = info.logoUrl || SYMPOSIUM_INFO.logoUrl || '/api/pwa/icon?size=192';
  const resolvedLogoUrl = resolveAbsoluteUrl(rawLogoUrl);
  const themeHex = palette.primaryHex || '#065f46';

  // 1. Update theme-color meta tag
  const themeMeta = document.querySelector('meta[name="theme-color"]') as HTMLMetaElement | null;
  if (themeMeta) {
    themeMeta.content = themeHex;
  }

  // 2. Update browser tab favicon
  if (resolvedLogoUrl) {
    const iconType = resolvedLogoUrl.startsWith('data:image/svg+xml') || resolvedLogoUrl.endsWith('.svg')
      ? 'image/svg+xml'
      : resolvedLogoUrl.startsWith('data:image/webp')
        ? 'image/webp'
        : resolvedLogoUrl.startsWith('data:image/jpeg')
          ? 'image/jpeg'
          : 'image/png';
    updateFaviconLink(resolvedLogoUrl, iconType);
  }

  // 3. Keep real HTTP /api/pwa/* links fresh when Event Logo or Title changes
  const versionSeed = `${info.title || ''}|${themeHex}|${rawLogoUrl.length}|${rawLogoUrl.slice(0, 64)}|${rawLogoUrl.slice(-32)}`;
  const versionTag = computeSimpleVersion(versionSeed);

  const appleLink = document.querySelector('link[rel="apple-touch-icon"]') as HTMLLinkElement | null;
  if (appleLink && appleLink.getAttribute('href')?.startsWith('/api/pwa/icon')) {
    const nextAppleHref = `/api/pwa/icon?size=180&purpose=apple&v=${versionTag}`;
    if (appleLink.getAttribute('href') !== nextAppleHref) {
      appleLink.href = nextAppleHref;
    }
  }

  const manifestLink = document.querySelector('link[rel="manifest"]') as HTMLLinkElement | null;
  if (manifestLink && manifestLink.getAttribute('href')?.startsWith('/api/pwa/manifest')) {
    const nextManifestHref = `/api/pwa/manifest?v=${versionTag}`;
    if (manifestLink.getAttribute('href') !== nextManifestHref) {
      manifestLink.href = nextManifestHref;
    }
  }
}
