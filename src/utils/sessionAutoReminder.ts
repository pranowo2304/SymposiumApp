import { AutoSessionReminderConfig, Session, SymposiumInfo } from '../types';

export const DEFAULT_WHATSAPP_REMINDER_TEMPLATE = `*PENGINGAT SESI ({menit} MENIT LAGI)*

Yth. Peserta {acara}, sesi berikut akan segera dimulai:

*Sesi:* {judul}
*Waktu:* {jam}
*Ruangan:* {ruangan}
*Pembicara:* {pembicara}

Mohon segera menuju ruangan tepat waktu. Terima kasih.`;

export const WHATSAPP_REMINDER_PRESETS: Array<{
  id: string;
  label: string;
  description: string;
  template: string;
}> = [
  {
    id: 'wa-standard',
    label: 'Standar WA Panitia',
    description: 'Format lengkap gaya pesan WhatsApp resmi dengan rincian sesi & ruangan.',
    template: DEFAULT_WHATSAPP_REMINDER_TEMPLATE,
  },
  {
    id: 'wa-compact',
    label: 'Ringkas Cepat',
    description: 'Singkat dan padat agar langsung terbaca dalam 1 layar notifikasi HP.',
    template: `*Mulai {menit} menit lagi!*
*{judul}*
Waktu: {jam}
Ruang: {ruangan}
Pembicara: {pembicara}

_Silakan segera memasuki ruangan._`,
  },
  {
    id: 'wa-formal',
    label: 'Formal Simposium',
    description: 'Nada sapaan resmi untuk sesi Plenary, Keynote, dan Workshop.',
    template: `*PEMBERITAHUAN JADWAL — {acara}*

Bapak/Ibu Peserta yang terhormat, kami informasikan bahwa sesi berikut akan dimulai dalam *{menit} menit*:

• *Topik:* {judul}
• *Hari/Tanggal:* {hari}
• *Pukul:* {jam}
• *Lokasi:* {ruangan}
• *Narasumber:* {pembicara}

Kehadiran tepat waktu Bapak/Ibu sangat kami harapkan. Terima kasih.`,
  },
];

export const TEMPLATE_VARIABLES: Array<{
  token: string;
  label: string;
  example: string;
}> = [
  { token: '{menit}', label: 'Menit Menuju Mulai', example: '15' },
  { token: '{judul}', label: 'Judul Sesi', example: 'Keynote Plenary Session' },
  { token: '{jam}', label: 'Jam Sesi', example: '08:00 - 09:30 WIB' },
  { token: '{ruangan}', label: 'Ruangan & Lantai', example: 'Grand Ballroom (Lantai 1)' },
  { token: '{pembicara}', label: 'Pembicara', example: 'drh. Budi Santoso' },
  { token: '{hari}', label: 'Hari & Tanggal', example: 'Hari I • Minggu, 29 November 2026' },
  { token: '{acara}', label: 'Nama Acara', example: 'MUNAS 5 ADHPHKI 2026' },
  { token: '{kategori}', label: 'Kategori / Tipe', example: 'Plenary Session' },
];

export const DEFAULT_AUTO_SESSION_REMINDER: AutoSessionReminderConfig = {
  enabled: true,
  minutesBefore: 15,
  scope: 'all',
  sound: true,
  senderName: 'Panitia MUNAS 5 ADHPHKI 2026',
  messageTemplate: DEFAULT_WHATSAPP_REMINDER_TEMPLATE,
};

export function normalizeAutoSessionReminder(
  raw?: Partial<AutoSessionReminderConfig> | null
): AutoSessionReminderConfig {
  const minutesRaw = Number(raw?.minutesBefore);
  const minutesBefore =
    Number.isFinite(minutesRaw) && minutesRaw >= 1 && minutesRaw <= 120
      ? Math.round(minutesRaw)
      : DEFAULT_AUTO_SESSION_REMINDER.minutesBefore;

  const scope = raw?.scope === 'bookmarked' ? 'bookmarked' : 'all';

  return {
    enabled: raw?.enabled !== undefined ? Boolean(raw.enabled) : DEFAULT_AUTO_SESSION_REMINDER.enabled,
    minutesBefore,
    scope,
    sound: raw?.sound !== undefined ? Boolean(raw.sound) : DEFAULT_AUTO_SESSION_REMINDER.sound,
    senderName:
      typeof raw?.senderName === 'string' && raw.senderName.trim()
        ? raw.senderName.trim().slice(0, 120)
        : DEFAULT_AUTO_SESSION_REMINDER.senderName,
    messageTemplate:
      typeof raw?.messageTemplate === 'string' && raw.messageTemplate.trim()
        ? raw.messageTemplate.trim().slice(0, 1500)
        : DEFAULT_AUTO_SESSION_REMINDER.messageTemplate,
  };
}

const MONTH_NAME_MAP: Record<string, number> = {
  jan: 0,
  januari: 0,
  january: 0,
  feb: 1,
  februari: 1,
  february: 1,
  mar: 2,
  maret: 2,
  march: 2,
  apr: 3,
  april: 3,
  mei: 4,
  may: 4,
  jun: 5,
  juni: 5,
  june: 5,
  jul: 6,
  juli: 6,
  july: 6,
  agu: 7,
  ags: 7,
  agustus: 7,
  aug: 7,
  august: 7,
  sep: 8,
  sept: 8,
  september: 8,
  okt: 9,
  oktober: 9,
  oct: 9,
  october: 9,
  nov: 10,
  november: 10,
  des: 11,
  desember: 11,
  dec: 11,
  december: 11,
};

function parseCalendarDate(rawDate: string): { year: number; month: number; day: number } | null {
  if (!rawDate) return null;
  const cleaned = rawDate.trim();

  // ISO format: YYYY-MM-DD
  const isoMatch = cleaned.match(/(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (isoMatch) {
    return {
      year: Number(isoMatch[1]),
      month: Number(isoMatch[2]) - 1,
      day: Number(isoMatch[3]),
    };
  }

  // Indonesian / English text format: "Minggu, 29 November 2026" or "28 Nov 2026"
  const textMatch = cleaned.match(/(\d{1,2})\s+([A-Za-z]+)(?:\s+(\d{4}))?/);
  if (textMatch) {
    const day = Number(textMatch[1]);
    const monthKey = textMatch[2].toLowerCase();
    const month = MONTH_NAME_MAP[monthKey];
    if (month !== undefined && day >= 1 && day <= 31) {
      const year = textMatch[3] ? Number(textMatch[3]) : new Date().getFullYear();
      return { year, month, day };
    }
  }

  // Numeric DD/MM/YYYY
  const dmyMatch = cleaned.match(/(\d{1,2})[/-](\d{1,2})[/-](\d{4})/);
  if (dmyMatch) {
    return {
      year: Number(dmyMatch[3]),
      month: Number(dmyMatch[2]) - 1,
      day: Number(dmyMatch[1]),
    };
  }

  return null;
}

function parseStartTimeHM(startTime: string, timeString?: string): { hours: number; minutes: number } | null {
  const source = (startTime || timeString || '').trim();
  const match = source.match(/(\d{1,2})[:.](\d{2})/);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) return null;
  return { hours, minutes };
}

function fallbackDateFromEventInfo(dayLabel: string, eventInfo?: SymposiumInfo): string {
  if (!eventInfo?.dates) return '';
  const lower = (dayLabel || '').toLowerCase();
  if (lower.includes('workshop') || lower.includes('pre-congress') || lower.includes('28')) {
    return eventInfo.dates.workshop || '';
  }
  if (lower.includes('hari iii') || lower.includes('hari 3') || lower.includes('day 3')) {
    return eventInfo.dates.day3 || '';
  }
  if (lower.includes('hari ii') || lower.includes('hari 2') || lower.includes('day 2')) {
    return eventInfo.dates.day2 || '';
  }
  if (lower.includes('hari i') || lower.includes('hari 1') || lower.includes('day 1')) {
    return eventInfo.dates.day1 || '';
  }
  return '';
}

export function parseSessionStartDateTime(
  session: Session,
  eventInfo?: SymposiumInfo
): Date | null {
  const hm = parseStartTimeHM(session.startTime, session.timeString);
  if (!hm) return null;

  const datePart =
    parseCalendarDate(session.date || '') ||
    parseCalendarDate(fallbackDateFromEventInfo(session.day, eventInfo)) ||
    parseCalendarDate(session.day || '');

  if (!datePart) return null;

  return new Date(datePart.year, datePart.month, datePart.day, hm.hours, hm.minutes, 0, 0);
}

export function computeTriggerTimeString(startTime: string, minutesBefore: number): string {
  const hm = parseStartTimeHM(startTime);
  if (!hm) return '-';
  const totalMins = hm.hours * 60 + hm.minutes - minutesBefore;
  const wrapped = ((totalMins % 1440) + 1440) % 1440;
  const h = Math.floor(wrapped / 60);
  const m = wrapped % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function renderWhatsAppReminderMessage(
  template: string,
  session: Session,
  eventInfo: SymposiumInfo,
  minutesBefore: number
): string {
  const speakersText =
    Array.isArray(session.speakers) && session.speakers.length > 0
      ? session.speakers.map((s) => s.name).filter(Boolean).join(', ')
      : session.moderator?.trim() || 'Panitia / Narasumber';

  const roomText = session.floor
    ? `${session.room} (${session.floor})`
    : session.room || 'Ruang Utama';

  const dayText = [session.day, session.date].filter(Boolean).join(' • ');
  const timeText = session.timeString || `${session.startTime} - ${session.endTime} WIB`;

  const replacements: Record<string, string> = {
    '{menit}': String(Math.max(1, Math.round(minutesBefore))),
    '{judul}': session.title || 'Sesi Simposium',
    '{jam}': timeText,
    '{ruangan}': roomText,
    '{pembicara}': speakersText,
    '{hari}': dayText || '-',
    '{tanggal}': session.date || '-',
    '{acara}': eventInfo?.title || 'MUNAS 5 ADHPHKI 2026',
    '{kategori}': session.type || session.category || 'Sesi Ilmiah',
  };

  let output = template || DEFAULT_WHATSAPP_REMINDER_TEMPLATE;
  Object.entries(replacements).forEach(([token, value]) => {
    output = output.split(token).join(value);
  });
  return output;
}

export function buildWhatsAppShareUrl(message: string): string {
  return `https://api.whatsapp.com/send?text=${encodeURIComponent(message)}`;
}

export interface WhatsAppTextSegment {
  type: 'text' | 'bold' | 'italic';
  value: string;
}

/**
 * Safely parses simple WhatsApp formatting (*bold* and _italic_) without using raw HTML.
 */
export function parseWhatsAppInlineSegments(line: string): WhatsAppTextSegment[] {
  const segments: WhatsAppTextSegment[] = [];
  const tokenRegex = /(\*[^*\n]+\*|_[^_\n]+_)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = tokenRegex.exec(line)) !== null) {
    if (match.index > lastIndex) {
      segments.push({ type: 'text', value: line.slice(lastIndex, match.index) });
    }
    const raw = match[0];
    if (raw.startsWith('*') && raw.endsWith('*') && raw.length > 2) {
      segments.push({ type: 'bold', value: raw.slice(1, -1) });
    } else if (raw.startsWith('_') && raw.endsWith('_') && raw.length > 2) {
      segments.push({ type: 'italic', value: raw.slice(1, -1) });
    } else {
      segments.push({ type: 'text', value: raw });
    }
    lastIndex = tokenRegex.lastIndex;
  }

  if (lastIndex < line.length) {
    segments.push({ type: 'text', value: line.slice(lastIndex) });
  }

  return segments.length > 0 ? segments : [{ type: 'text', value: line }];
}
