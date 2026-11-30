import * as XLSX from 'xlsx';
import type {
  AttendanceRecord,
  Participant,
  ParticipantAttendanceEntry,
  RoomAttendanceRecord,
  RoomAttendanceStatus,
  Session,
} from '../types';
import {
  extractParticipantIdRegistrant,
  isIdRegistrantFieldKey,
  parseDelimitedSpreadsheetText,
} from '../data/participantData';

export const STORAGE_ROOM_ATTENDANCES_KEY = 'simposium_room_attendances_v1';

export type RoomAttendanceMappingTarget =
  | 'registrationNumber'
  | 'attendanceDate'
  | 'checkInTime'
  | 'sessionRef'
  | 'room'
  | 'participantName'
  | 'status'
  | 'notes'
  | 'ignore';

export interface ParticipantRegistrationIndex {
  exactMap: Map<string, Participant>;
  compactMap: Map<string, Participant>;
}

export interface SyncRoomAttendanceSummary {
  records: RoomAttendanceRecord[];
  totalCount: number;
  syncedCount: number;
  unmatchedCount: number;
  newlyMatchedCount: number;
  updatedCount: number;
  changed: boolean;
}

export interface RoomAttendancePreviewRow {
  rowNumber: number;
  registrationNumber: string;
  sessionId: string;
  sessionTitle: string;
  day: string;
  room: string;
  attendanceDate: string;
  checkInTime: string;
  status: RoomAttendanceStatus;
  notes: string;
  matchedParticipant?: Participant;
  participantName: string;
  participantInstitution: string;
  syncStatus: 'synced' | 'unmatched';
  isDuplicate: boolean;
  error?: string;
}

export interface RoomAttendanceImportSummary {
  records: RoomAttendanceRecord[];
  previewRows: RoomAttendancePreviewRow[];
  imported: number;
  updated: number;
  skippedDuplicates: number;
  skippedInvalid: number;
  matchedWithParticipants: number;
  unmatchedCount: number;
  errors: string[];
}

export function normalizeRegistrationKey(raw: string): string {
  return String(raw || '').trim().toUpperCase();
}

export function normalizeCompactRegistrationKey(raw: string): string {
  return normalizeRegistrationKey(raw).replace(/[^A-Z0-9]/g, '');
}

export function normalizeAttendanceRoomName(rawRoom?: string): string {
  const trimmed = String(rawRoom || '').trim();
  if (!trimmed) return '';
  if (/antareja/i.test(trimmed)) {
    return 'Bima';
  }
  return trimmed;
}

export function migrateRoomAttendanceRoomNames(records: RoomAttendanceRecord[]): {
  records: RoomAttendanceRecord[];
  changed: boolean;
  updatedCount: number;
} {
  let updatedCount = 0;
  const nextRecords = records.map((rec) => {
    const normalizedRoom = normalizeAttendanceRoomName(rec.room);
    if (normalizedRoom && normalizedRoom !== rec.room) {
      updatedCount += 1;
      return { ...rec, room: normalizedRoom };
    }
    return rec;
  });

  return {
    records: nextRecords,
    changed: updatedCount > 0,
    updatedCount,
  };
}

export function getStoredRoomAttendances(): RoomAttendanceRecord[] {
  try {
    const raw = localStorage.getItem(STORAGE_ROOM_ATTENDANCES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      const valid = parsed.filter(
        (item): item is RoomAttendanceRecord =>
          Boolean(item && typeof item === 'object' && item.id && item.registrationNumber)
      );
      const migrated = migrateRoomAttendanceRoomNames(valid);
      if (migrated.changed) {
        saveStoredRoomAttendances(migrated.records);
      }
      return migrated.records;
    }
    return [];
  } catch {
    return [];
  }
}

export function saveStoredRoomAttendances(records: RoomAttendanceRecord[]): void {
  try {
    localStorage.setItem(STORAGE_ROOM_ATTENDANCES_KEY, JSON.stringify(records));
  } catch (err) {
    console.error('Failed saving room attendances locally:', err);
  }
}

export function buildParticipantRegistrationIndex(
  participants: Participant[]
): ParticipantRegistrationIndex {
  const exactMap = new Map<string, Participant>();
  const compactMap = new Map<string, Participant>();

  const registerKey = (rawKey: string | undefined, participant: Participant) => {
    const exact = normalizeRegistrationKey(rawKey || '');
    if (!exact) return;
    if (!exactMap.has(exact)) {
      exactMap.set(exact, participant);
    }
    const compact = normalizeCompactRegistrationKey(exact);
    if (compact && !compactMap.has(compact)) {
      compactMap.set(compact, participant);
    }
  };

  for (const p of participants) {
    registerKey(extractParticipantIdRegistrant(p), p);
    registerKey(p.idRegistrant, p);
    registerKey(p.badgeId, p);
    if (p.customFields) {
      for (const [key, val] of Object.entries(p.customFields)) {
        if (isIdRegistrantFieldKey(key) && val) {
          registerKey(String(val), p);
        }
      }
    }
  }

  return { exactMap, compactMap };
}

export function matchParticipantByRegistrationNumber(
  rawRegNo: string,
  index: ParticipantRegistrationIndex
): Participant | undefined {
  const exact = normalizeRegistrationKey(rawRegNo);
  if (!exact) return undefined;
  const exactHit = index.exactMap.get(exact);
  if (exactHit) return exactHit;

  const compact = normalizeCompactRegistrationKey(exact);
  if (!compact) return undefined;
  return index.compactMap.get(compact);
}

export function normalizeAttendanceStatus(raw?: string): RoomAttendanceStatus {
  const cleaned = String(raw || '').trim().toLowerCase();
  if (!cleaned) return 'Hadir';
  if (cleaned.includes('telat') || cleaned.includes('lambat') || cleaned.includes('late')) {
    return 'Terlambat';
  }
  if (cleaned.includes('izin') || cleaned.includes('excuse') || cleaned.includes('sakit')) {
    return 'Izin';
  }
  return 'Hadir';
}

export function normalizeAttendanceDateValue(raw?: string): string {
  const cleaned = String(raw || '').trim();
  if (!cleaned) return '';

  // 1. Pure Excel serial date number (e.g. 46355)
  if (/^\d{5}(\.\d+)?$/.test(cleaned)) {
    const serial = Number(cleaned);
    if (Number.isFinite(serial) && serial >= 25569 && serial <= 80000) {
      const utcMs = Math.round((serial - 25569) * 86400 * 1000);
      const d = new Date(utcMs);
      if (!Number.isNaN(d.getTime())) {
        return d.toISOString().split('T')[0];
      }
    }
  }

  // 2. ISO date or datetime (YYYY-MM-DD or YYYY/MM/DD ...)
  const isoMatch = cleaned.match(/^(\d{4})[/-](\d{1,2})[/-](\d{1,2})(?:[\sT].*)?$/);
  if (isoMatch) {
    const [, y, m, d] = isoMatch;
    return `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
  }

  // 3. Common DD/MM/YYYY or DD-MM-YYYY (Indonesian / Excel locale)
  const dmyMatch = cleaned.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})(?:\s+.*)?$/);
  if (dmyMatch) {
    const first = Number(dmyMatch[1]);
    const second = Number(dmyMatch[2]);
    let year = Number(dmyMatch[3]);
    if (year < 100) year += 2000;
    // If first > 12, it is definitely DD/MM/YYYY; if second > 12, it is MM/DD/YYYY; otherwise default DD/MM/YYYY (ID locale)
    const day = first > 12 ? first : second > 12 ? second : first;
    const month = first > 12 ? second : second > 12 ? first : second;
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
  }

  return cleaned.slice(0, 40);
}

export function makeRoomAttendanceRecordId(sessionId: string, registrationNumber: string): string {
  const cleanSession = String(sessionId || 'session')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .replace(/_+/g, '_')
    .slice(0, 56);
  const cleanReg = normalizeRegistrationKey(registrationNumber)
    .replace(/[^A-Z0-9_-]/g, '_')
    .replace(/_+/g, '_')
    .slice(0, 56);
  return `att_${cleanSession || 'sess'}_${cleanReg || 'reg'}`.slice(0, 124);
}

export function makeRoomAttendanceDedupKey(sessionId: string, registrationNumber: string): string {
  return `${String(sessionId || '').trim().toLowerCase()}::${normalizeCompactRegistrationKey(
    registrationNumber
  ) || normalizeRegistrationKey(registrationNumber)}`;
}

export function syncRoomAttendancesWithParticipants(
  records: RoomAttendanceRecord[],
  participants: Participant[]
): SyncRoomAttendanceSummary {
  const index = buildParticipantRegistrationIndex(participants);
  let syncedCount = 0;
  let unmatchedCount = 0;
  let newlyMatchedCount = 0;
  let updatedCount = 0;
  let changed = false;

  const nextRecords = records.map((rec) => {
    const matched = matchParticipantByRegistrationNumber(rec.registrationNumber, index);
    if (matched) {
      syncedCount += 1;
      const canonicalReg =
        extractParticipantIdRegistrant(matched) || matched.badgeId || rec.registrationNumber;
      const nextRec: RoomAttendanceRecord = {
        ...rec,
        registrationNumber: canonicalReg,
        participantId: matched.id,
        participantName: matched.name,
        participantInstitution: matched.institution || '',
        participantRole: matched.role || '',
        participantTicketType: matched.ticketType || '',
        badgeId: matched.badgeId || canonicalReg,
        syncStatus: 'synced',
      };

      const wasUnmatched = rec.syncStatus !== 'synced';
      const didChange =
        wasUnmatched ||
        rec.participantId !== nextRec.participantId ||
        rec.participantName !== nextRec.participantName ||
        (rec.participantInstitution || '') !== (nextRec.participantInstitution || '') ||
        (rec.participantRole || '') !== (nextRec.participantRole || '') ||
        (rec.participantTicketType || '') !== (nextRec.participantTicketType || '') ||
        (rec.badgeId || '') !== (nextRec.badgeId || '') ||
        rec.registrationNumber !== nextRec.registrationNumber;

      if (wasUnmatched) newlyMatchedCount += 1;
      if (didChange) {
        updatedCount += 1;
        changed = true;
      }
      return nextRec;
    }

    unmatchedCount += 1;
    const nextRec: RoomAttendanceRecord = {
      ...rec,
      participantId: undefined,
      syncStatus: 'unmatched',
    };
    if (rec.syncStatus !== 'unmatched' || rec.participantId !== undefined) {
      updatedCount += 1;
      changed = true;
    }
    return nextRec;
  });

  return {
    records: nextRecords,
    totalCount: nextRecords.length,
    syncedCount,
    unmatchedCount,
    newlyMatchedCount,
    updatedCount,
    changed,
  };
}

function slugifyActivityId(label: string): string {
  const slug = String(label || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64);
  return slug ? `keg_${slug}` : 'keg_umum';
}

export function resolveSessionForImportRow(
  rawSessionLabel: string,
  rawRoomLabel: string,
  sessions: Session[],
  fallbackSession?: Session | null
): { sessionId: string; sessionTitle: string; day: string; room: string } {
  const cleanSession = String(rawSessionLabel || '').trim();
  const cleanRoom = normalizeAttendanceRoomName(rawRoomLabel);

  if (cleanSession) {
    const lower = cleanSession.toLowerCase();
    // 1. Exact ID match
    const byId = sessions.find((s) => s.id.toLowerCase() === lower);
    if (byId) {
      return {
        sessionId: byId.id,
        sessionTitle: byId.title,
        day: byId.day,
        room: normalizeAttendanceRoomName(cleanRoom || byId.room),
      };
    }

    // 2. Exact title match
    const byExactTitle = sessions.find((s) => s.title.trim().toLowerCase() === lower);
    if (byExactTitle) {
      return {
        sessionId: byExactTitle.id,
        sessionTitle: byExactTitle.title,
        day: byExactTitle.day,
        room: normalizeAttendanceRoomName(cleanRoom || byExactTitle.room),
      };
    }

    // 3. Partial title match (preferring same room if room column provided)
    const partialMatches = sessions.filter((s) => {
      const t = s.title.trim().toLowerCase();
      return t.includes(lower) || lower.includes(t);
    });
    if (partialMatches.length > 0) {
      const roomMatched = cleanRoom
        ? partialMatches.find(
            (s) =>
              normalizeAttendanceRoomName(s.room).toLowerCase().includes(cleanRoom.toLowerCase()) ||
              cleanRoom.toLowerCase().includes(normalizeAttendanceRoomName(s.room).toLowerCase())
          )
        : undefined;
      const chosen = roomMatched || partialMatches[0];
      return {
        sessionId: chosen.id,
        sessionTitle: chosen.title,
        day: chosen.day,
        room: normalizeAttendanceRoomName(cleanRoom || chosen.room),
      };
    }

    // 4. Preserve custom activity name cleanly
    return {
      sessionId: slugifyActivityId(cleanSession),
      sessionTitle: cleanSession.slice(0, 300),
      day: fallbackSession?.day || 'Hari I',
      room: normalizeAttendanceRoomName(cleanRoom || fallbackSession?.room || 'Ruangan Kegiatan'),
    };
  }

  // If no session column text, try matching by room name if only 1 session uses that room or fallback
  if (fallbackSession) {
    return {
      sessionId: fallbackSession.id,
      sessionTitle: fallbackSession.title,
      day: fallbackSession.day,
      room: normalizeAttendanceRoomName(cleanRoom || fallbackSession.room),
    };
  }

  if (cleanRoom) {
    const byRoom = sessions.find(
      (s) =>
        normalizeAttendanceRoomName(s.room).toLowerCase() === cleanRoom.toLowerCase() ||
        normalizeAttendanceRoomName(s.room).toLowerCase().includes(cleanRoom.toLowerCase())
    );
    if (byRoom) {
      return {
        sessionId: byRoom.id,
        sessionTitle: byRoom.title,
        day: byRoom.day,
        room: cleanRoom,
      };
    }
    return {
      sessionId: slugifyActivityId(cleanRoom),
      sessionTitle: `Kegiatan ${cleanRoom}`,
      day: 'Hari I',
      room: cleanRoom,
    };
  }

  return {
    sessionId: 'keg_umum',
    sessionTitle: 'Kegiatan Umum',
    day: 'Hari I',
    room: 'Ruangan Utama',
  };
}

export function detectRoomAttendanceColumnMapping(
  headers: string[],
  rows: string[][]
): RoomAttendanceMappingTarget[] {
  const used = new Set<RoomAttendanceMappingTarget>();
  const pickUnique = (target: RoomAttendanceMappingTarget): RoomAttendanceMappingTarget => {
    if (used.has(target)) return 'ignore';
    used.add(target);
    return target;
  };

  const mapping: RoomAttendanceMappingTarget[] = headers.map((rawHeader) => {
    const h = (rawHeader || '').trim().toLowerCase().replace(/[\s.-]+/g, '_');
    if (!h) return 'ignore';

    if (
      /^(id_registrant|id_registrasi|no_registrasi|nomor_registrasi|registrant_id|registration_id|registration_number|reg_id|no_reg|kode_registrasi|id_pendaftaran|id_peserta|kode_peserta|badge_id|badge|qr_code|qrcode|barcode|scan_id|scan_code)$/.test(
        h
      ) ||
      /(registrant|registrasi|registration|badge|barcode|qr_code|qrcode|id_peserta|kode_peserta|no_reg)/.test(
        h
      )
    ) {
      return pickUnique('registrationNumber');
    }

    if (
      /^(tgl|tgl_absen|tgl_hadir|tgl_kehadiran|tgl_scan|tanggal|tanggal_absen|tanggal_hadir|tanggal_kehadiran|tanggal_scan|date|attendance_date|check_in_date|checkin_date|hari_tanggal|hari_tgl)$/.test(
        h
      ) ||
      /(^tgl_|_tgl$|^tanggal|attendance_date|check_?in_date|tgl_absen|tgl_hadir)/.test(h)
    ) {
      return pickUnique('attendanceDate');
    }

    if (
      /^(waktu|jam|time|timestamp|check_in|checkin|check_in_time|waktu_hadir|waktu_scan|jam_masuk|jam_hadir|scan_time|datetime|date_time)$/.test(
        h
      ) ||
      /(check_?in|timestamp|waktu|jam_masuk|jam_hadir|scan_time|hadir_pukul)/.test(h)
    ) {
      return pickUnique('checkInTime');
    }

    if (
      /^(kegiatan|sesi|session|session_id|judul_sesi|nama_sesi|nama_kegiatan|aktivitas|activity|acara|materi|topik|simposium|workshop)$/.test(
        h
      ) ||
      /(kegiatan|session|sesi|aktivitas|activity|judul_sesi)/.test(h)
    ) {
      return pickUnique('sessionRef');
    }

    if (
      /^(ruang|ruangan|room|nama_ruangan|hall|ballroom|lokasi|venue|tempat)$/.test(h) ||
      /(ruangan|ruang|room|ballroom|lokasi)/.test(h)
    ) {
      return pickUnique('room');
    }

    if (
      /^(nama|name|nama_peserta|nama_lengkap|peserta|full_name|participant_name)$/.test(h) ||
      /(nama_peserta|nama_lengkap|participant|nama)/.test(h)
    ) {
      return pickUnique('participantName');
    }

    if (
      /^(status|status_kehadiran|kehadiran|presensi|attendance_status|keterangan_hadir)$/.test(h) ||
      /(status|kehadiran|presensi)/.test(h)
    ) {
      return pickUnique('status');
    }

    if (/^(catatan|notes|note|keterangan|ket|remark|remarks)$/.test(h)) {
      return pickUnique('notes');
    }

    return 'ignore';
  });

  // Fallback: if registrationNumber wasn't detected by header name, inspect first non-trivial column
  if (!mapping.includes('registrationNumber') && headers.length > 0) {
    const sampleRows = rows.slice(0, 15);
    let bestColIdx = -1;
    for (let c = 0; c < headers.length; c++) {
      if (mapping[c] !== 'ignore') continue;
      const nonEmpty = sampleRows.map((r) => (r[c] || '').trim()).filter(Boolean);
      if (nonEmpty.length === 0) continue;
      const looksLikeCode = nonEmpty.every(
        (v) => v.length >= 2 && v.length <= 40 && !/\s{2,}/.test(v)
      );
      if (looksLikeCode) {
        bestColIdx = c;
        break;
      }
    }
    if (bestColIdx >= 0) {
      mapping[bestColIdx] = 'registrationNumber';
    } else if (mapping[0] === 'ignore') {
      mapping[0] = 'registrationNumber';
    }
  }

  return mapping;
}

export function extractRoomAttendanceTableFromWorksheet(
  ws: XLSX.WorkSheet
): { headers: string[]; rows: string[][] } {
  const rawMatrix = XLSX.utils.sheet_to_json<unknown[]>(ws, {
    header: 1,
    defval: '',
    blankrows: false,
    raw: false,
  });

  const stringRows = rawMatrix
    .map((r) => (Array.isArray(r) ? r.map((cell) => String(cell ?? '').trim()) : []))
    .filter((r) => r.some((cell) => cell.length > 0));

  if (stringRows.length === 0) {
    return { headers: [], rows: [] };
  }

  const headerKeywordRegex =
    /(registrant|registrasi|registration|no_?reg|kode|badge|qr|barcode|peserta|nama|name|kegiatan|sesi|session|ruang|room|tgl|tanggal|date|waktu|jam|time|check|status|hadir|catatan|notes)/i;

  let headerRowIdx = 0;
  let bestScore = -1;
  const maxScan = Math.min(stringRows.length, 8);
  for (let i = 0; i < maxScan; i++) {
    const score = stringRows[i].reduce(
      (acc, cell) => acc + (headerKeywordRegex.test(cell) ? 1 : 0),
      0
    );
    if (score > bestScore) {
      bestScore = score;
      headerRowIdx = i;
    }
  }

  if (bestScore === 0) {
    // Pure list of registration codes (e.g., direct barcode scanner dump with no header row)
    const maxCols = Math.max(...stringRows.map((r) => r.length), 1);
    const syntheticHeaders = Array.from({ length: maxCols }, (_, idx) =>
      idx === 0 ? 'No_Registrasi' : `Kolom_${idx + 1}`
    );
    return {
      headers: syntheticHeaders,
      rows: stringRows.map((r) => {
        const padded = [...r];
        while (padded.length < maxCols) padded.push('');
        return padded;
      }),
    };
  }

  const rawHeaders = stringRows[headerRowIdx];
  const maxCols = Math.max(rawHeaders.length, ...stringRows.slice(headerRowIdx + 1).map((r) => r.length));
  const headers = Array.from({ length: maxCols }, (_, idx) => {
    const h = (rawHeaders[idx] || '').trim();
    return h || `Kolom_${idx + 1}`;
  });
  const rows = stringRows.slice(headerRowIdx + 1).map((r) => {
    const padded = [...r];
    while (padded.length < maxCols) padded.push('');
    return padded;
  });

  return { headers, rows };
}

export function extractRoomAttendanceTableFromText(
  rawText: string
): { headers: string[]; rows: string[][] } {
  const trimmed = (rawText || '').trim();
  if (!trimmed) return { headers: [], rows: [] };

  const lines = trimmed
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  // Special case: plain 1-column list of registration codes pasted from barcode scanner
  const hasDelimiter = lines.some((l) => /[,;\t|]/.test(l));
  if (!hasDelimiter) {
    const firstIsHeader = /(registrant|registrasi|registration|badge|kode|peserta|no_?reg|id)/i.test(
      lines[0]
    );
    return {
      headers: [firstIsHeader ? lines[0] : 'No_Registrasi'],
      rows: (firstIsHeader ? lines.slice(1) : lines).map((line) => [line]),
    };
  }

  const parsed = parseDelimitedSpreadsheetText(trimmed);
  if (parsed.headers.length === 0) return { headers: [], rows: [] };

  // Check if first row was actually data (no recognized header keywords)
  const headerKeywordRegex =
    /(registrant|registrasi|registration|no_?reg|kode|badge|qr|barcode|peserta|nama|name|kegiatan|sesi|session|ruang|room|tgl|tanggal|date|waktu|jam|time|check|status|hadir|catatan|notes)/i;
  const headerMatches = parsed.headers.some((h) => headerKeywordRegex.test(h));
  if (!headerMatches) {
    return {
      headers: parsed.headers.map((_, idx) =>
        idx === 0 ? 'No_Registrasi' : idx === 1 ? 'Waktu_CheckIn' : `Kolom_${idx + 1}`
      ),
      rows: [parsed.headers, ...parsed.rows],
    };
  }

  return parsed;
}

export function importRoomAttendancesWithMapping(params: {
  rows: string[][];
  columnMapping: RoomAttendanceMappingTarget[];
  existingRecords: RoomAttendanceRecord[];
  participants: Participant[];
  sessions: Session[];
  targetMode: 'single_session' | 'from_column';
  selectedSession?: Session | null;
  overrideRoom?: string;
  duplicateStrategy: 'update' | 'skip';
}): RoomAttendanceImportSummary {
  const {
    rows,
    columnMapping,
    existingRecords,
    participants,
    sessions,
    targetMode,
    selectedSession,
    overrideRoom,
    duplicateStrategy,
  } = params;

  const participantIndex = buildParticipantRegistrationIndex(participants);
  const recordList: RoomAttendanceRecord[] = [...existingRecords];
  const dedupMap = new Map<string, number>();
  recordList.forEach((rec, idx) => {
    dedupMap.set(makeRoomAttendanceDedupKey(rec.sessionId, rec.registrationNumber), idx);
  });

  const nowIso = new Date().toISOString();
  const todayDateStr = nowIso.split('T')[0];
  const defaultCheckInTime =
    new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }) + ' WIB';

  let imported = 0;
  let updated = 0;
  let skippedDuplicates = 0;
  let skippedInvalid = 0;
  let matchedWithParticipants = 0;
  let unmatchedCount = 0;
  const errors: string[] = [];
  const previewRows: RoomAttendancePreviewRow[] = [];

  rows.forEach((row, idx) => {
    let rawRegNo = '';
    let rawDate = '';
    let rawTime = '';
    let rawSession = '';
    let rawRoom = '';
    let rawName = '';
    let rawStatus = '';
    let rawNotes = '';

    columnMapping.forEach((target, colIdx) => {
      const val = (row[colIdx] || '').trim();
      if (!val || target === 'ignore') return;
      switch (target) {
        case 'registrationNumber':
          if (!rawRegNo) rawRegNo = val;
          break;
        case 'attendanceDate':
          if (!rawDate) rawDate = val;
          break;
        case 'checkInTime':
          if (!rawTime) rawTime = val;
          break;
        case 'sessionRef':
          if (!rawSession) rawSession = val;
          break;
        case 'room':
          if (!rawRoom) rawRoom = val;
          break;
        case 'participantName':
          if (!rawName) rawName = val;
          break;
        case 'status':
          if (!rawStatus) rawStatus = val;
          break;
        case 'notes':
          rawNotes = rawNotes ? `${rawNotes}; ${val}` : val;
          break;
      }
    });

    if (!rawRegNo && !rawName && !rawSession) {
      return;
    }

    const normalizedDateFromRow = normalizeAttendanceDateValue(rawDate);

    if (!rawRegNo) {
      skippedInvalid += 1;
      const errMsg = `Baris ${idx + 1}: Nomor registrasi kosong.`;
      if (errors.length < 30) errors.push(errMsg);
      previewRows.push({
        rowNumber: idx + 1,
        registrationNumber: '-',
        sessionId: selectedSession?.id || '',
        sessionTitle: selectedSession?.title || rawSession || '-',
        day: selectedSession?.day || '-',
        room: normalizeAttendanceRoomName(overrideRoom || rawRoom || selectedSession?.room) || '-',
        attendanceDate: normalizedDateFromRow || selectedSession?.date || todayDateStr,
        checkInTime: rawTime || defaultCheckInTime,
        status: normalizeAttendanceStatus(rawStatus),
        notes: rawNotes,
        participantName: rawName || 'Tanpa Nomor Registrasi',
        participantInstitution: '',
        syncStatus: 'unmatched',
        isDuplicate: false,
        error: 'Nomor registrasi kosong',
      });
      return;
    }

    const resolvedSession =
      targetMode === 'single_session' && selectedSession
        ? {
            sessionId: selectedSession.id,
            sessionTitle: selectedSession.title,
            day: selectedSession.day,
            room: normalizeAttendanceRoomName(
              (overrideRoom || '').trim() || rawRoom || selectedSession.room
            ),
          }
        : resolveSessionForImportRow(rawSession, (overrideRoom || '').trim() || rawRoom, sessions, selectedSession);

    const matchedSessionObj = sessions.find((s) => s.id === resolvedSession.sessionId);
    const attendanceDate = (
      normalizedDateFromRow ||
      matchedSessionObj?.date ||
      selectedSession?.date ||
      todayDateStr
    ).slice(0, 40);

    const matchedParticipant = matchParticipantByRegistrationNumber(rawRegNo, participantIndex);
    const canonicalRegNo = matchedParticipant
      ? extractParticipantIdRegistrant(matchedParticipant) || matchedParticipant.badgeId || rawRegNo
      : rawRegNo.trim();

    const syncStatus: 'synced' | 'unmatched' = matchedParticipant ? 'synced' : 'unmatched';
    if (matchedParticipant) {
      matchedWithParticipants += 1;
    } else {
      unmatchedCount += 1;
    }

    const status = normalizeAttendanceStatus(rawStatus);
    const checkInTime = (rawTime || defaultCheckInTime).slice(0, 60);
    const participantName = matchedParticipant
      ? matchedParticipant.name
      : rawName || `Peserta (${canonicalRegNo})`;
    const participantInstitution = matchedParticipant?.institution || '';

    const dedupKey = makeRoomAttendanceDedupKey(resolvedSession.sessionId, canonicalRegNo);
    const existingIdx = dedupMap.get(dedupKey);
    const isDuplicate = existingIdx !== undefined;

    previewRows.push({
      rowNumber: idx + 1,
      registrationNumber: canonicalRegNo,
      sessionId: resolvedSession.sessionId,
      sessionTitle: resolvedSession.sessionTitle,
      day: resolvedSession.day,
      room: resolvedSession.room,
      attendanceDate,
      checkInTime,
      status,
      notes: rawNotes.slice(0, 300),
      matchedParticipant,
      participantName,
      participantInstitution,
      syncStatus,
      isDuplicate,
    });

    const newRecord: RoomAttendanceRecord = {
      id:
        isDuplicate && recordList[existingIdx]
          ? recordList[existingIdx].id
          : makeRoomAttendanceRecordId(resolvedSession.sessionId, canonicalRegNo),
      sessionId: resolvedSession.sessionId,
      sessionTitle: resolvedSession.sessionTitle,
      day: resolvedSession.day,
      room: resolvedSession.room,
      registrationNumber: canonicalRegNo.slice(0, 80),
      ...(matchedParticipant ? { participantId: matchedParticipant.id } : {}),
      participantName: participantName.slice(0, 180),
      participantInstitution: participantInstitution.slice(0, 200),
      participantRole: (matchedParticipant?.role || '').slice(0, 100),
      participantTicketType: (matchedParticipant?.ticketType || '').slice(0, 120),
      badgeId: (matchedParticipant?.badgeId || canonicalRegNo).slice(0, 80),
      attendanceDate,
      checkInTime,
      status,
      syncStatus,
      notes: rawNotes.slice(0, 300),
      source: 'import',
      importedAt: nowIso,
    };

    if (isDuplicate) {
      if (duplicateStrategy === 'skip') {
        skippedDuplicates += 1;
      } else {
        recordList[existingIdx] = newRecord;
        updated += 1;
      }
    } else {
      dedupMap.set(dedupKey, recordList.length);
      recordList.push(newRecord);
      imported += 1;
    }
  });

  return {
    records: recordList,
    previewRows,
    imported,
    updated,
    skippedDuplicates,
    skippedInvalid,
    matchedWithParticipants,
    unmatchedCount,
    errors,
  };
}

export function toAnalyticsAttendanceRecords(
  records: RoomAttendanceRecord[]
): AttendanceRecord[] {
  return records.map((rec) => ({
    id: rec.id,
    sessionId: rec.sessionId,
    sessionTitle: rec.sessionTitle,
    room: rec.room,
    timestamp: rec.checkInTime,
    skpPoints: 1,
    participantName: rec.participantName,
    badgeId: rec.badgeId || rec.registrationNumber,
    day: rec.day,
  }));
}

export function getLocalParticipantRoomAttendances(
  participant: Participant | null | undefined,
  records: RoomAttendanceRecord[]
): ParticipantAttendanceEntry[] {
  if (!participant || records.length === 0) return [];
  const candidateKeys = new Set<string>();
  const addKey = (val?: string) => {
    const exact = normalizeRegistrationKey(val || '');
    if (exact) candidateKeys.add(exact);
    const compact = normalizeCompactRegistrationKey(exact);
    if (compact) candidateKeys.add(compact);
  };
  addKey(extractParticipantIdRegistrant(participant));
  addKey(participant.idRegistrant);
  addKey(participant.badgeId);
  if (participant.customFields) {
    for (const [k, v] of Object.entries(participant.customFields)) {
      if (isIdRegistrantFieldKey(k) && v) addKey(String(v));
    }
  }
  if (candidateKeys.size === 0) return [];

  return records
    .filter((rec) => {
      if (rec.participantId && rec.participantId === participant.id) return true;
      const exact = normalizeRegistrationKey(rec.registrationNumber);
      const compact = normalizeCompactRegistrationKey(rec.registrationNumber);
      return candidateKeys.has(exact) || (compact && candidateKeys.has(compact));
    })
    .map((rec) => ({
      id: rec.id,
      sessionId: rec.sessionId,
      sessionTitle: rec.sessionTitle,
      day: rec.day,
      room: rec.room,
      ...(rec.attendanceDate ? { attendanceDate: rec.attendanceDate } : {}),
      checkInTime: rec.checkInTime,
      status: rec.status,
    }));
}

export function downloadRoomAttendanceTemplateXlsx(
  sessions: Session[],
  participants: Participant[],
  selectedSession?: Session | null
): void {
  const sampleSession1 = selectedSession || sessions[0];
  const sampleSession2 = selectedSession || sessions[1] || sessions[0];
  const todayDateStr = new Date().toISOString().split('T')[0];

  const sampleParticipants = participants.slice(0, 3);
  const sampleRows =
    sampleParticipants.length > 0
      ? sampleParticipants.map((p, idx) => {
          const regNo = extractParticipantIdRegistrant(p) || p.badgeId || `REG-2026-00${idx + 1}`;
          const sess = idx === 2 && !selectedSession ? sampleSession2 : sampleSession1;
          return {
            No_Registrasi: regNo,
            Tgl: sess?.date || todayDateStr,
            Kegiatan: sess?.title || 'Plenary Session Hari I',
            Ruangan: normalizeAttendanceRoomName(sess?.room) || 'Ballroom Amartapura A',
            Waktu_CheckIn: sess?.startTime ? `${sess.startTime} WIB` : '08:30 WIB',
            Status: 'Hadir',
            Catatan: idx === 0 ? 'Scan QR Pintu Masuk' : '',
          };
        })
      : [
          {
            No_Registrasi: 'ID-SIMP-2026-001',
            Tgl: sampleSession1?.date || todayDateStr,
            Kegiatan: sampleSession1?.title || 'Plenary Session Hari I',
            Ruangan: normalizeAttendanceRoomName(sampleSession1?.room) || 'Ballroom Amartapura A',
            Waktu_CheckIn: '08:30 WIB',
            Status: 'Hadir',
            Catatan: 'Scan QR Pintu Masuk',
          },
          {
            No_Registrasi: 'ID-SIMP-2026-002',
            Tgl: sampleSession2?.date || todayDateStr,
            Kegiatan: sampleSession2?.title || 'Simposium Paralel Hari I',
            Ruangan: normalizeAttendanceRoomName(sampleSession2?.room) || 'Ballroom Amartapura B',
            Waktu_CheckIn: '08:42 WIB',
            Status: 'Terlambat',
            Catatan: '',
          },
        ];

  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.json_to_sheet(sampleRows);
  ws['!cols'] = [
    { wch: 22 },
    { wch: 16 },
    { wch: 42 },
    { wch: 26 },
    { wch: 16 },
    { wch: 12 },
    { wch: 24 },
  ];
  XLSX.utils.book_append_sheet(wb, ws, 'Template_Absensi');

  const refSessions = sessions.slice(0, 50).map((s) => ({
    Session_ID: s.id,
    Hari: s.day,
    Tgl: s.date || '',
    Jam: s.timeString,
    Kegiatan: s.title,
    Ruangan: normalizeAttendanceRoomName(s.room),
  }));
  if (refSessions.length > 0) {
    const wsRef = XLSX.utils.json_to_sheet(refSessions);
    wsRef['!cols'] = [
      { wch: 24 },
      { wch: 18 },
      { wch: 16 },
      { wch: 18 },
      { wch: 44 },
      { wch: 26 },
    ];
    XLSX.utils.book_append_sheet(wb, wsRef, 'Referensi_Kegiatan');
  }

  XLSX.writeFile(wb, 'template_absensi_ruangan.xlsx');
}

export function exportRoomAttendancesToXlsx(
  records: RoomAttendanceRecord[],
  sessions: Session[],
  filenamePrefix = 'rekap_absensi_ruangan'
): void {
  const wb = XLSX.utils.book_new();

  const detailRows = records.map((rec, idx) => ({
    No: idx + 1,
    Tgl: rec.attendanceDate || '-',
    Hari: rec.day,
    Kegiatan: rec.sessionTitle,
    Ruangan: rec.room,
    No_Registrasi: rec.registrationNumber,
    Status_Sinkronisasi: rec.syncStatus === 'synced' ? 'Tersinkron' : 'Belum Cocok',
    Nama_Peserta: rec.participantName,
    Institusi: rec.participantInstitution || '-',
    Profesi: rec.participantRole || '-',
    Jenis_Tiket: rec.participantTicketType || '-',
    Waktu_CheckIn: rec.checkInTime,
    Status_Kehadiran: rec.status,
    Catatan: rec.notes || '',
  }));

  const wsDetail = XLSX.utils.json_to_sheet(
    detailRows.length > 0
      ? detailRows
      : [
          {
            No: '',
            Tgl: '',
            Hari: '',
            Kegiatan: 'Belum ada data absensi',
            Ruangan: '',
            No_Registrasi: '',
            Status_Sinkronisasi: '',
            Nama_Peserta: '',
            Institusi: '',
            Profesi: '',
            Jenis_Tiket: '',
            Waktu_CheckIn: '',
            Status_Kehadiran: '',
            Catatan: '',
          },
        ]
  );
  wsDetail['!cols'] = [
    { wch: 6 },
    { wch: 16 },
    { wch: 16 },
    { wch: 40 },
    { wch: 24 },
    { wch: 20 },
    { wch: 18 },
    { wch: 28 },
    { wch: 28 },
    { wch: 18 },
    { wch: 22 },
    { wch: 16 },
    { wch: 14 },
    { wch: 24 },
  ];
  XLSX.utils.book_append_sheet(wb, wsDetail, 'Detail_Kehadiran');

  // Grouped summary per activity/room
  const groupMap = new Map<
    string,
    {
      day: string;
      sessionTitle: string;
      room: string;
      total: number;
      synced: number;
      unmatched: number;
      capacity: number;
    }
  >();

  for (const rec of records) {
    const key = `${rec.sessionId}::${rec.room}`;
    const existing = groupMap.get(key);
    if (existing) {
      existing.total += 1;
      if (rec.syncStatus === 'synced') existing.synced += 1;
      else existing.unmatched += 1;
    } else {
      const matchedSession = sessions.find((s) => s.id === rec.sessionId);
      groupMap.set(key, {
        day: rec.day,
        sessionTitle: rec.sessionTitle,
        room: rec.room,
        total: 1,
        synced: rec.syncStatus === 'synced' ? 1 : 0,
        unmatched: rec.syncStatus === 'unmatched' ? 1 : 0,
        capacity: matchedSession?.capacity || 0,
      });
    }
  }

  const summaryRows = Array.from(groupMap.values()).map((g, idx) => ({
    No: idx + 1,
    Hari: g.day,
    Kegiatan: g.sessionTitle,
    Ruangan: g.room,
    Total_Hadir: g.total,
    Tersinkron_Peserta: g.synced,
    Belum_Cocok: g.unmatched,
    Kapasitas_Ruangan: g.capacity || '-',
    Okupansi_Persen: g.capacity > 0 ? `${Math.round((g.total / g.capacity) * 100)}%` : '-',
  }));

  if (summaryRows.length > 0) {
    const wsSummary = XLSX.utils.json_to_sheet(summaryRows);
    wsSummary['!cols'] = [
      { wch: 6 },
      { wch: 16 },
      { wch: 42 },
      { wch: 24 },
      { wch: 14 },
      { wch: 18 },
      { wch: 14 },
      { wch: 18 },
      { wch: 16 },
    ];
    XLSX.utils.book_append_sheet(wb, wsSummary, 'Rekap_Per_Kegiatan');
  }

  const dateStamp = new Date().toISOString().split('T')[0];
  XLSX.writeFile(wb, `${filenamePrefix}_${dateStamp}.xlsx`);
}

export function exportRoomAttendancesToCsv(records: RoomAttendanceRecord[]): string {
  const esc = (v?: string) => {
    const s = String(v ?? '');
    if (s.includes(',') || s.includes('"') || s.includes('\n')) {
      return `"${s.replace(/"/g, '""')}"`;
    }
    return s;
  };

  const headers = [
    'Tgl',
    'Hari',
    'Kegiatan',
    'Ruangan',
    'No_Registrasi',
    'Status_Sinkronisasi',
    'Nama_Peserta',
    'Institusi',
    'Profesi',
    'Jenis_Tiket',
    'Waktu_CheckIn',
    'Status_Kehadiran',
    'Catatan',
  ];

  const rows = records.map((r) =>
    [
      esc(r.attendanceDate || ''),
      esc(r.day),
      esc(r.sessionTitle),
      esc(r.room),
      esc(r.registrationNumber),
      esc(r.syncStatus === 'synced' ? 'Tersinkron' : 'Belum Cocok'),
      esc(r.participantName),
      esc(r.participantInstitution),
      esc(r.participantRole),
      esc(r.participantTicketType),
      esc(r.checkInTime),
      esc(r.status),
      esc(r.notes),
    ].join(',')
  );

  return '\uFEFF' + [headers.join(','), ...rows].join('\n');
}
