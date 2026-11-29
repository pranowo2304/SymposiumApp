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

/**
 * Synchronizes the browser tab favicon and theme-color with the active Event Logo.
 *
 * IMPORTANT: Never overwrite <link rel="manifest"> or <link rel="apple-touch-icon">
 * with data: URIs. Android Chrome (WebAPK minting) and iOS Safari strictly require
 * real HTTP(S) manifest.webmanifest and PNG icon URLs to display the home screen app icon.
 */
export function syncAppIconWithEventLogo(eventInfo?: SymposiumInfo): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;

  const info = eventInfo || SYMPOSIUM_INFO;
  const palette = getThemePalette(info);
  const rawLogoUrl = info.logoUrl || SYMPOSIUM_INFO.logoUrl || '/pwa-192x192.png';
  const resolvedLogoUrl = resolveAbsoluteUrl(rawLogoUrl);
  const themeHex = palette.primaryHex || '#065f46';

  // 1. Update theme-color meta tag
  const themeMeta = document.querySelector('meta[name="theme-color"]') as HTMLMetaElement | null;
  if (themeMeta) {
    themeMeta.content = themeHex;
  }

  // 2. Update browser tab favicon only (preserve static HTTP apple-touch-icon & manifest.webmanifest)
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
}
