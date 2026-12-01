import React, { useMemo, useRef, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  AlertCircle,
  Building2,
  Calendar,
  Check,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Download,
  Edit3,
  FileSpreadsheet,
  Link2,
  MapPin,
  Plus,
  RefreshCw,
  Search,
  Table2,
  Trash2,
  Upload,
  UserCheck,
  UserX,
  X,
} from 'lucide-react';
import type {
  Participant,
  Room,
  RoomAttendanceRecord,
  RoomAttendanceStatus,
  Session,
} from '../../types';
import {
  buildParticipantRegistrationIndex,
  deduplicateExactRoomAttendances,
  detectRoomAttendanceColumnMapping,
  downloadRoomAttendanceTemplateXlsx,
  exportRoomAttendancesToCsv,
  exportRoomAttendancesToXlsx,
  extractRoomAttendanceTableFromText,
  extractRoomAttendanceTableFromWorksheet,
  findSessionByAttendanceDate,
  importRoomAttendancesWithMapping,
  makeRoomAttendanceDedupKey,
  makeRoomAttendanceRecordId,
  matchParticipantByRegistrationNumber,
  normalizeAttendanceRoomName,
  resolveAttendanceDayFromDate,
  sortAttendanceChronologically,
  stripLeadingDateFromCheckInTime,
  syncRoomAttendancesWithParticipants,
  type RoomAttendanceDuplicateStrategy,
  type RoomAttendanceMappingTarget,
} from '../../utils/roomAttendance';
import { extractParticipantIdRegistrant } from '../../data/participantData';

interface AdminRoomAttendanceManagerProps {
  records: RoomAttendanceRecord[];
  onRecordsChange: (updated: RoomAttendanceRecord[]) => void;
  sessions: Session[];
  rooms: Room[];
  participants: Participant[];
  onShowToast: (msg: string) => void;
  isCloudAdmin?: boolean;
  isCloudSyncing?: boolean;
  onForceCloudSync?: () => void;
}

const MAPPING_OPTIONS: Array<{ value: RoomAttendanceMappingTarget; label: string }> = [
  { value: 'registrationNumber', label: 'Nomor Registrasi / Id_registrant (Wajib)' },
  { value: 'attendanceDate', label: 'Tanggal Absen (Tgl)' },
  { value: 'sessionRef', label: 'Kegiatan / Judul Sesi / Session ID' },
  { value: 'room', label: 'Ruangan' },
  { value: 'checkInTime', label: 'Waktu Check-in / Jam Scan' },
  { value: 'participantName', label: 'Nama Peserta (Cadangan)' },
  { value: 'status', label: 'Status (Hadir / Terlambat / Izin)' },
  { value: 'notes', label: 'Catatan / Keterangan' },
  { value: 'ignore', label: 'Abaikan Kolom Ini' },
];

export const AdminRoomAttendanceManager: React.FC<AdminRoomAttendanceManagerProps> = ({
  records,
  onRecordsChange,
  sessions,
  rooms,
  participants,
  onShowToast,
  isCloudAdmin = false,
  isCloudSyncing = false,
  onForceCloudSync,
}) => {
  const [viewMode, setViewMode] = useState<'list' | 'recap'>('list');
  const [searchTerm, setSearchTerm] = useState('');
  const [sessionFilter, setSessionFilter] = useState<string>('all');
  const [roomFilter, setRoomFilter] = useState<string>('all');
  const [syncFilter, setSyncFilter] = useState<'all' | 'synced' | 'unmatched'>('all');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  // Inline edit modal for fixing registration number / status on an existing record
  const [editingRecord, setEditingRecord] = useState<RoomAttendanceRecord | null>(null);
  const [editRegNo, setEditRegNo] = useState('');
  const [editRoom, setEditRoom] = useState('');
  const [editAttendanceDate, setEditAttendanceDate] = useState('');
  const [editCheckInTime, setEditCheckInTime] = useState('');
  const [editStatus, setEditStatus] = useState<RoomAttendanceStatus>('Hadir');
  const [editNotes, setEditNotes] = useState('');

  // Manual single check-in modal
  const [isManualModalOpen, setIsManualModalOpen] = useState(false);
  const [manualSessionId, setManualSessionId] = useState<string>(sessions[0]?.id || '');
  const [manualRoomOverride, setManualRoomOverride] = useState<string>('');
  const [manualRegNo, setManualRegNo] = useState('');
  const [manualFallbackName, setManualFallbackName] = useState('');
  const [manualAttendanceDate, setManualAttendanceDate] = useState('');
  const [manualTime, setManualTime] = useState('');
  const [manualStatus, setManualStatus] = useState<RoomAttendanceStatus>('Hadir');
  const [manualNotes, setManualNotes] = useState('');

  // Import modal states
  const [isImportModalOpen, setIsImportModalOpen] = useState(false);
  const [importInputTab, setImportInputTab] = useState<'file' | 'paste'>('file');
  const [importTargetMode, setImportTargetMode] = useState<'single_session' | 'from_column'>(
    'single_session'
  );
  const [importSelectedSessionId, setImportSelectedSessionId] = useState<string>(
    sessions[0]?.id || ''
  );
  const [isImportSessionLocked, setIsImportSessionLocked] = useState<boolean>(false);
  const [importRoomOverride, setImportRoomOverride] = useState<string>('');
  const [duplicateStrategy, setDuplicateStrategy] =
    useState<RoomAttendanceDuplicateStrategy>('update');
  const [loadedFileName, setLoadedFileName] = useState<string | null>(null);
  const [excelWorkbook, setExcelWorkbook] = useState<XLSX.WorkBook | null>(null);
  const [excelSheetNames, setExcelSheetNames] = useState<string[]>([]);
  const [selectedSheetName, setSelectedSheetName] = useState<string>('');
  const [pasteText, setPasteText] = useState('');
  const [parsedHeaders, setParsedHeaders] = useState<string[]>([]);
  const [parsedRows, setParsedRows] = useState<string[][]>([]);
  const [columnMapping, setColumnMapping] = useState<RoomAttendanceMappingTarget[]>([]);
  const [importError, setImportError] = useState<string | null>(null);
  const [importSummaryNotice, setImportSummaryNotice] = useState<{
    imported: number;
    updated: number;
    skippedDuplicates: number;
    skippedInvalid: number;
    matchedWithParticipants: number;
    unmatchedCount: number;
    totalRecords: number;
  } | null>(null);

  // Delete confirmation modal
  const [deleteConfirm, setDeleteConfirm] = useState<
    | { mode: 'single'; record: RoomAttendanceRecord }
    | { mode: 'selected'; ids: string[] }
    | { mode: 'session'; sessionId: string; sessionTitle: string; count: number }
    | { mode: 'duplicates'; removedCount: number; duplicateGroupCount: number }
    | { mode: 'all' }
    | null
  >(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const exactDuplicateSummary = useMemo(
    () => deduplicateExactRoomAttendances(records),
    [records]
  );

  const participantIndex = useMemo(
    () => buildParticipantRegistrationIndex(participants),
    [participants]
  );

  // Unique rooms and sessions for filter dropdowns
  const roomOptions = useMemo(() => {
    const set = new Set<string>();
    rooms.forEach((r) => {
      if (r.name?.trim()) set.add(r.name.trim());
    });
    sessions.forEach((s) => {
      if (s.room?.trim()) set.add(s.room.trim());
    });
    records.forEach((rec) => {
      if (rec.room?.trim()) set.add(rec.room.trim());
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [rooms, sessions, records]);

  const sessionFilterOptions = useMemo(() => {
    const map = new Map<string, { id: string; title: string; room: string; day: string }>();
    sessions.forEach((s) => {
      map.set(s.id, { id: s.id, title: s.title, room: s.room, day: s.day });
    });
    records.forEach((rec) => {
      if (!map.has(rec.sessionId)) {
        map.set(rec.sessionId, {
          id: rec.sessionId,
          title: rec.sessionTitle,
          room: rec.room,
          day: rec.day,
        });
      }
    });
    return Array.from(map.values());
  }, [sessions, records]);

  // Global KPI stats
  const stats = useMemo(() => {
    const total = records.length;
    const synced = records.filter((r) => r.syncStatus === 'synced').length;
    const unmatched = total - synced;
    const uniqueParticipants = new Set(
      records.map((r) => r.participantId || r.registrationNumber.trim().toUpperCase())
    ).size;
    const attendedSessionIds = new Set(records.map((r) => r.sessionId));
    const matchRate = total > 0 ? Math.round((synced / total) * 100) : 0;
    return {
      total,
      synced,
      unmatched,
      uniqueParticipants,
      attendedSessionsCount: attendedSessionIds.size,
      matchRate,
    };
  }, [records]);

  // Filtered records for table (sorted from earliest day/date & time to latest)
  const filteredRecords = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    const filtered = records.filter((rec) => {
      if (sessionFilter !== 'all' && rec.sessionId !== sessionFilter) return false;
      if (roomFilter !== 'all' && rec.room !== roomFilter) return false;
      if (syncFilter !== 'all' && rec.syncStatus !== syncFilter) return false;
      if (!q) return true;
      return (
        rec.registrationNumber.toLowerCase().includes(q) ||
        rec.participantName.toLowerCase().includes(q) ||
        (rec.participantInstitution || '').toLowerCase().includes(q) ||
        rec.sessionTitle.toLowerCase().includes(q) ||
        rec.room.toLowerCase().includes(q) ||
        (rec.attendanceDate || '').toLowerCase().includes(q) ||
        (rec.badgeId || '').toLowerCase().includes(q) ||
        (rec.notes || '').toLowerCase().includes(q)
      );
    });
    return sortAttendanceChronologically(filtered);
  }, [records, searchTerm, sessionFilter, roomFilter, syncFilter]);

  // Session recap grouping
  const sessionRecaps = useMemo(() => {
    const bySession = new Map<
      string,
      {
        sessionId: string;
        sessionTitle: string;
        day: string;
        timeString: string;
        room: string;
        capacity: number;
        total: number;
        synced: number;
        unmatched: number;
        hadir: number;
        terlambat: number;
        izin: number;
        inCatalog: boolean;
      }
    >();

    sessions.forEach((s) => {
      bySession.set(s.id, {
        sessionId: s.id,
        sessionTitle: s.title,
        day: s.day,
        timeString: s.timeString,
        room: s.room,
        capacity: s.capacity || 0,
        total: 0,
        synced: 0,
        unmatched: 0,
        hadir: 0,
        terlambat: 0,
        izin: 0,
        inCatalog: true,
      });
    });

    records.forEach((rec) => {
      let bucket = bySession.get(rec.sessionId);
      if (!bucket) {
        bucket = {
          sessionId: rec.sessionId,
          sessionTitle: rec.sessionTitle,
          day: rec.day,
          timeString: '-',
          room: rec.room,
          capacity: 0,
          total: 0,
          synced: 0,
          unmatched: 0,
          hadir: 0,
          terlambat: 0,
          izin: 0,
          inCatalog: false,
        };
        bySession.set(rec.sessionId, bucket);
      }
      bucket.total += 1;
      if (rec.syncStatus === 'synced') bucket.synced += 1;
      else bucket.unmatched += 1;
      if (rec.status === 'Hadir') bucket.hadir += 1;
      else if (rec.status === 'Terlambat') bucket.terlambat += 1;
      else bucket.izin += 1;
    });

    const q = searchTerm.trim().toLowerCase();
    return Array.from(bySession.values())
      .filter((item) => {
        if (roomFilter !== 'all' && item.room !== roomFilter) return false;
        if (!q) return true;
        return (
          item.sessionTitle.toLowerCase().includes(q) ||
          item.room.toLowerCase().includes(q) ||
          item.day.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => b.total - a.total || a.day.localeCompare(b.day));
  }, [sessions, records, roomFilter, searchTerm]);

  // Live preview of import data before committing
  const selectedImportSession = useMemo(
    () => sessions.find((s) => s.id === importSelectedSessionId) || sessions[0] || null,
    [sessions, importSelectedSessionId]
  );

  const importPreview = useMemo(() => {
    if (parsedRows.length === 0 || !columnMapping.includes('registrationNumber')) {
      return null;
    }
    return importRoomAttendancesWithMapping({
      rows: parsedRows,
      columnMapping,
      existingRecords: records,
      participants,
      sessions,
      targetMode: importTargetMode,
      selectedSession: selectedImportSession,
      overrideRoom: importRoomOverride,
      duplicateStrategy,
    });
  }, [
    parsedRows,
    columnMapping,
    records,
    participants,
    sessions,
    importTargetMode,
    selectedImportSession,
    importRoomOverride,
    duplicateStrategy,
  ]);

  // Live participant match preview in Manual Entry & Edit Modals
  const manualMatchedParticipant = useMemo(
    () => matchParticipantByRegistrationNumber(manualRegNo, participantIndex),
    [manualRegNo, participantIndex]
  );

  const editMatchedParticipant = useMemo(
    () => matchParticipantByRegistrationNumber(editRegNo, participantIndex),
    [editRegNo, participantIndex]
  );

  // Handlers
  const handleResyncAllWithParticipants = () => {
    if (records.length === 0) {
      onShowToast('Belum ada data absensi ruangan untuk disinkronkan.');
      return;
    }
    const result = syncRoomAttendancesWithParticipants(records, participants);
    onRecordsChange(result.records);
    if (result.newlyMatchedCount > 0) {
      onShowToast(
        `Sinkronisasi selesai: ${result.newlyMatchedCount} absensi baru cocok dengan Master Peserta (${result.syncedCount}/${result.totalCount} tersinkron).`
      );
    } else if (result.updatedCount > 0) {
      onShowToast(
        `Data peserta pada ${result.updatedCount} catatan absensi diperbarui (${result.syncedCount}/${result.totalCount} tersinkron).`
      );
    } else {
      onShowToast(
        `Seluruh data sudah mutakhir (${result.syncedCount} tersinkron, ${result.unmatchedCount} belum cocok).`
      );
    }
  };

  const resetImportModalState = (preselectSessionId?: string) => {
    setImportInputTab('file');
    setImportTargetMode('single_session');
    setImportSelectedSessionId(preselectSessionId || sessions[0]?.id || '');
    setIsImportSessionLocked(Boolean(preselectSessionId));
    setImportRoomOverride('');
    setDuplicateStrategy('update');
    setLoadedFileName(null);
    setExcelWorkbook(null);
    setExcelSheetNames([]);
    setSelectedSheetName('');
    setPasteText('');
    setParsedHeaders([]);
    setParsedRows([]);
    setColumnMapping([]);
    setImportError(null);
    setImportSummaryNotice(null);
  };

  const handleOpenImportModal = (preselectSessionId?: string) => {
    resetImportModalState(preselectSessionId);
    setIsImportModalOpen(true);
  };

  const applyParsedTable = (headers: string[], rows: string[][]) => {
    const detected = detectRoomAttendanceColumnMapping(headers, rows);
    setParsedHeaders(headers);
    setParsedRows(rows);
    setColumnMapping(detected);
    setImportError(null);
    setImportSummaryNotice(null);

    if (!isImportSessionLocked) {
      if (detected.includes('sessionRef')) {
        setImportTargetMode('from_column');
      } else {
        const dateColIdx = detected.indexOf('attendanceDate');
        const roomColIdx = detected.indexOf('room');
        if (dateColIdx >= 0) {
          for (const sampleRow of rows.slice(0, 15)) {
            const rawDate = (sampleRow[dateColIdx] || '').trim();
            if (!rawDate) continue;
            const rawRoom = roomColIdx >= 0 ? (sampleRow[roomColIdx] || '').trim() : '';
            const matchedByDate = findSessionByAttendanceDate(rawDate, sessions, rawRoom);
            if (matchedByDate) {
              setImportSelectedSessionId(matchedByDate.id);
              break;
            }
          }
        }
      }
    }
  };

  const loadWorkbookSheet = (wb: XLSX.WorkBook, sheetName: string) => {
    const ws = wb.Sheets[sheetName];
    if (!ws) {
      setImportError(`Sheet "${sheetName}" tidak ditemukan.`);
      return;
    }
    const { headers, rows } = extractRoomAttendanceTableFromWorksheet(ws);
    if (rows.length === 0) {
      setParsedHeaders([]);
      setParsedRows([]);
      setColumnMapping([]);
      setImportError(`Sheet "${sheetName}" kosong atau tidak memiliki baris data.`);
      return;
    }
    applyParsedTable(headers, rows);
  };

  const handleImportFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setImportError(null);
    setLoadedFileName(file.name);
    const ext = file.name.split('.').pop()?.toLowerCase() || '';

    if (ext === 'xlsx' || ext === 'xls') {
      const reader = new FileReader();
      reader.onerror = () => setImportError('Gagal membaca file Excel.');
      reader.onload = (ev) => {
        try {
          const data = new Uint8Array(ev.target?.result as ArrayBuffer);
          const wb = XLSX.read(data, { type: 'array' });
          if (!wb.SheetNames.length) {
            setImportError('File Excel tidak memiliki sheet.');
            return;
          }
          setExcelWorkbook(wb);
          setExcelSheetNames(wb.SheetNames);
          setSelectedSheetName(wb.SheetNames[0]);
          loadWorkbookSheet(wb, wb.SheetNames[0]);
        } catch (err) {
          console.error('Excel read error:', err);
          setImportError('Format file Excel tidak valid atau rusak.');
        }
      };
      reader.readAsArrayBuffer(file);
    } else {
      const reader = new FileReader();
      reader.onerror = () => setImportError('Gagal membaca file CSV/teks.');
      reader.onload = (ev) => {
        const text = String(ev.target?.result || '');
        setExcelWorkbook(null);
        setExcelSheetNames([]);
        setSelectedSheetName('');
        const { headers, rows } = extractRoomAttendanceTableFromText(text);
        if (rows.length === 0) {
          setParsedHeaders([]);
          setParsedRows([]);
          setColumnMapping([]);
          setImportError('File tidak berisi baris data absensi yang dapat dibaca.');
          return;
        }
        applyParsedTable(headers, rows);
      };
      reader.readAsText(file);
    }
  };

  const handlePasteTextChange = (text: string) => {
    setPasteText(text);
    if (!text.trim()) {
      setParsedHeaders([]);
      setParsedRows([]);
      setColumnMapping([]);
      setImportError(null);
      return;
    }
    const { headers, rows } = extractRoomAttendanceTableFromText(text);
    if (rows.length === 0) {
      setParsedHeaders([]);
      setParsedRows([]);
      setColumnMapping([]);
      setImportError('Tempel minimal 1 baris nomor registrasi atau data CSV/Excel.');
      return;
    }
    applyParsedTable(headers, rows);
  };

  const handleColumnMappingChange = (colIdx: number, nextTarget: RoomAttendanceMappingTarget) => {
    setColumnMapping((prev) =>
      prev.map((current, idx) => {
        if (idx === colIdx) return nextTarget;
        // Keep singleton targets unique
        if (nextTarget !== 'ignore' && nextTarget !== 'notes' && current === nextTarget) {
          return 'ignore';
        }
        return current;
      })
    );
  };

  const handleCommitImport = () => {
    if (!importPreview) {
      setImportError('Pilih kolom Nomor Registrasi terlebih dahulu sebelum mengimpor.');
      return;
    }
    if (importTargetMode === 'single_session' && !selectedImportSession) {
      setImportError('Pilih kegiatan/sesi target terlebih dahulu.');
      return;
    }
    if (importTargetMode === 'from_column' && !columnMapping.includes('sessionRef')) {
      setImportError(
        'Mode Multi-Kegiatan memerlukan pemetaan kolom "Kegiatan / Judul Sesi", atau ubah ke mode "1 Kegiatan Spesifik".'
      );
      return;
    }

    onRecordsChange(importPreview.records);
    setImportSummaryNotice({
      imported: importPreview.imported,
      updated: importPreview.updated,
      skippedDuplicates: importPreview.skippedDuplicates,
      skippedInvalid: importPreview.skippedInvalid,
      matchedWithParticipants: importPreview.matchedWithParticipants,
      unmatchedCount: importPreview.unmatchedCount,
      totalRecords: importPreview.records.length,
    });
    onShowToast(
      `Impor absensi berhasil: ${importPreview.imported} data baru tersimpan${
        importPreview.updated > 0 ? `, ${importPreview.updated} duplikat diperbarui` : ''
      } (Total tersimpan: ${importPreview.records.length} data).`
    );
  };

  const handleOpenManualModal = (preselectSessionId?: string) => {
    const targetSess =
      sessions.find((s) => s.id === preselectSessionId) || sessions[0] || null;
    setManualSessionId(targetSess?.id || '');
    setManualRoomOverride(normalizeAttendanceRoomName(targetSess?.room || ''));
    setManualRegNo('');
    setManualFallbackName('');
    setManualAttendanceDate(targetSess?.date || new Date().toISOString().split('T')[0]);
    setManualTime(
      new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }) + ' WIB'
    );
    setManualStatus('Hadir');
    setManualNotes('');
    setIsManualModalOpen(true);
  };

  const handleSaveManualEntry = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanedReg = manualRegNo.trim();
    if (!cleanedReg) return;

    const targetSession = sessions.find((s) => s.id === manualSessionId) || sessions[0];
    if (!targetSession) {
      onShowToast('Belum ada kegiatan/sesi tersedia.');
      return;
    }

    const matched = matchParticipantByRegistrationNumber(cleanedReg, participantIndex);
    const canonicalReg = matched
      ? extractParticipantIdRegistrant(matched) || matched.badgeId || cleanedReg
      : cleanedReg;

    const resolvedManualDate = (
      manualAttendanceDate.trim() ||
      targetSession.date ||
      new Date().toISOString().split('T')[0]
    ).slice(0, 40);
    const resolvedManualRoom = normalizeAttendanceRoomName(
      manualRoomOverride.trim() || targetSession.room
    );

    const dedupKey = makeRoomAttendanceDedupKey(
      targetSession.id,
      canonicalReg,
      resolvedManualDate,
      resolvedManualRoom
    );
    const existingIdx = records.findIndex(
      (r) =>
        makeRoomAttendanceDedupKey(r.sessionId, r.registrationNumber, r.attendanceDate, r.room) ===
        dedupKey
    );

    const newRecord: RoomAttendanceRecord = {
      id:
        existingIdx >= 0
          ? records[existingIdx].id
          : makeRoomAttendanceRecordId(
              targetSession.id,
              canonicalReg,
              resolvedManualDate,
              resolvedManualRoom
            ),
      sessionId: targetSession.id,
      sessionTitle: targetSession.title,
      day: resolveAttendanceDayFromDate(resolvedManualDate, sessions) || targetSession.day,
      room: resolvedManualRoom,
      registrationNumber: canonicalReg.slice(0, 80),
      ...(matched ? { participantId: matched.id } : {}),
      participantName: (
        matched?.name ||
        manualFallbackName.trim() ||
        `Peserta (${canonicalReg})`
      ).slice(0, 180),
      participantInstitution: (matched?.institution || '').slice(0, 200),
      participantRole: (matched?.role || '').slice(0, 100),
      participantTicketType: (matched?.ticketType || '').slice(0, 120),
      badgeId: (matched?.badgeId || canonicalReg).slice(0, 80),
      attendanceDate: resolvedManualDate,
      checkInTime: (
        manualTime.trim() ||
        new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }) + ' WIB'
      ).slice(0, 60),
      status: manualStatus,
      syncStatus: matched ? 'synced' : 'unmatched',
      notes: manualNotes.trim().slice(0, 300),
      source: 'manual',
      importedAt: new Date().toISOString(),
    };

    const updated =
      existingIdx >= 0
        ? records.map((r, i) => (i === existingIdx ? newRecord : r))
        : [newRecord, ...records];

    onRecordsChange(updated);
    setIsManualModalOpen(false);
    onShowToast(
      matched
        ? `Kehadiran ${matched.name} (${canonicalReg}) tercatat dan tersinkron.`
        : `Kehadiran ${canonicalReg} tercatat (belum cocok dengan Master Peserta).`
    );
  };

  const handleOpenEditRecord = (rec: RoomAttendanceRecord) => {
    setEditingRecord(rec);
    setEditRegNo(rec.registrationNumber);
    setEditRoom(normalizeAttendanceRoomName(rec.room));
    setEditAttendanceDate(rec.attendanceDate || '');
    setEditCheckInTime(rec.checkInTime);
    setEditStatus(rec.status);
    setEditNotes(rec.notes || '');
  };

  const handleSaveEditRecord = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingRecord || !editRegNo.trim()) return;

    const matched = matchParticipantByRegistrationNumber(editRegNo.trim(), participantIndex);
    const canonicalReg = matched
      ? extractParticipantIdRegistrant(matched) || matched.badgeId || editRegNo.trim()
      : editRegNo.trim();

    const updated = records.map((rec) => {
      if (rec.id !== editingRecord.id) return rec;
      const nextAttendanceDate = editAttendanceDate.trim().slice(0, 40) || rec.attendanceDate;
      return {
        ...rec,
        day:
          resolveAttendanceDayFromDate(nextAttendanceDate || editCheckInTime, sessions) || rec.day,
        room: normalizeAttendanceRoomName(editRoom.trim() || rec.room).slice(0, 120),
        registrationNumber: canonicalReg.slice(0, 80),
        participantId: matched?.id,
        participantName: matched ? matched.name : rec.participantName,
        participantInstitution: matched
          ? matched.institution || ''
          : rec.participantInstitution || '',
        participantRole: matched ? matched.role || '' : rec.participantRole || '',
        participantTicketType: matched
          ? matched.ticketType || ''
          : rec.participantTicketType || '',
        badgeId: matched ? matched.badgeId || canonicalReg : canonicalReg,
        attendanceDate: nextAttendanceDate,
        checkInTime: editCheckInTime.trim() || rec.checkInTime,
        status: editStatus,
        syncStatus: matched ? ('synced' as const) : ('unmatched' as const),
        notes: editNotes.trim().slice(0, 300),
      };
    });

    onRecordsChange(updated);
    setEditingRecord(null);
    onShowToast(
      matched
        ? `Absensi diperbarui & tersinkron ke ${matched.name} (${canonicalReg}).`
        : `Absensi ${canonicalReg} diperbarui (belum ditemukan di Master Peserta).`
    );
  };

  const handleConfirmDelete = () => {
    if (!deleteConfirm) return;
    if (deleteConfirm.mode === 'single') {
      onRecordsChange(records.filter((r) => r.id !== deleteConfirm.record.id));
      setSelectedIds((prev) => prev.filter((id) => id !== deleteConfirm.record.id));
      onShowToast(`Catatan absensi ${deleteConfirm.record.registrationNumber} dihapus.`);
    } else if (deleteConfirm.mode === 'selected') {
      const idSet = new Set(deleteConfirm.ids);
      onRecordsChange(records.filter((r) => !idSet.has(r.id)));
      setSelectedIds([]);
      onShowToast(`${deleteConfirm.ids.length} catatan absensi dihapus.`);
    } else if (deleteConfirm.mode === 'session') {
      onRecordsChange(records.filter((r) => r.sessionId !== deleteConfirm.sessionId));
      setSelectedIds([]);
      onShowToast(`Seluruh absensi pada "${deleteConfirm.sessionTitle}" dihapus.`);
    } else if (deleteConfirm.mode === 'duplicates') {
      const cleaned = deduplicateExactRoomAttendances(records);
      onRecordsChange(cleaned.records);
      setSelectedIds([]);
      onShowToast(
        `${cleaned.removedCount} data absensi ganda dihapus (tersisa ${cleaned.records.length} data unik).`
      );
    } else if (deleteConfirm.mode === 'all') {
      onRecordsChange([]);
      setSelectedIds([]);
      onShowToast('Seluruh data absensi ruangan telah dikosongkan.');
    }
    setDeleteConfirm(null);
  };

  const handleExportCsv = () => {
    const targetList = filteredRecords.length > 0 ? filteredRecords : records;
    if (targetList.length === 0) {
      onShowToast('Belum ada data absensi untuk diekspor.');
      return;
    }
    const csv = exportRoomAttendancesToCsv(targetList);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `rekap_absensi_ruangan_${new Date().toISOString().split('T')[0]}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    onShowToast(`${targetList.length} baris absensi berhasil diekspor ke CSV.`);
  };

  const handleExportXlsx = () => {
    const targetList = filteredRecords.length > 0 ? filteredRecords : records;
    if (targetList.length === 0) {
      onShowToast('Belum ada data absensi untuk diekspor.');
      return;
    }
    exportRoomAttendancesToXlsx(targetList, sessions);
    onShowToast(`${targetList.length} baris absensi berhasil diekspor ke Excel (.xlsx).`);
  };

  const allFilteredSelected =
    filteredRecords.length > 0 && filteredRecords.every((r) => selectedIds.includes(r.id));

  const toggleSelectAllFiltered = () => {
    if (allFilteredSelected) {
      setSelectedIds([]);
    } else {
      setSelectedIds(filteredRecords.map((r) => r.id));
    }
  };

  const toggleSelectRow = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  return (
    <div className="space-y-5">
      {/* Header Toolbar */}
      <div className="bg-slate-950 border border-slate-800 rounded-2xl p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1">
          <h2 className="text-lg sm:text-xl font-bold text-white tracking-tight flex items-center gap-2">
            <ClipboardCheck className="w-5 h-5 text-emerald-400 shrink-0" />
            <span>Absensi Kehadiran Ruangan</span>
          </h2>
          <p className="text-xs sm:text-sm text-slate-400 max-w-2xl">
            Import data kehadiran peserta per kegiatan &amp; ruangan dari file Excel atau CSV, lalu sinkronkan otomatis dengan Nomor Registrasi pada database peserta.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => handleOpenImportModal()}
            className="min-h-[40px] px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Upload className="w-4 h-4 shrink-0" />
            <span>Import Absensi (Excel / CSV)</span>
          </button>

          <button
            type="button"
            onClick={handleResyncAllWithParticipants}
            className="min-h-[40px] px-3.5 py-2 rounded-xl bg-sky-600/20 hover:bg-sky-600/30 text-sky-300 border border-sky-500/40 text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
            title="Cocokkan ulang semua Nomor Registrasi absensi dengan database Master Peserta"
          >
            <RefreshCw className="w-3.5 h-3.5 shrink-0" />
            <span>Sinkronkan Nomor Registrasi</span>
          </button>

          <button
            type="button"
            onClick={() => {
              if (exactDuplicateSummary.removedCount === 0) {
                onShowToast(
                  'Tidak ada data ganda dengan No. Registrasi, ruangan, tanggal, dan jam yang sama.'
                );
                return;
              }
              setDeleteConfirm({
                mode: 'duplicates',
                removedCount: exactDuplicateSummary.removedCount,
                duplicateGroupCount: exactDuplicateSummary.duplicateGroupCount,
              });
            }}
            className={`min-h-[40px] px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap border ${
              exactDuplicateSummary.removedCount > 0
                ? 'bg-amber-600/20 hover:bg-amber-600/30 text-amber-200 border-amber-500/40'
                : 'bg-slate-900 hover:bg-slate-800 text-slate-300 border-slate-700'
            }`}
            title="Hapus salah satu data absensi ganda yang memiliki No. Registrasi, ruangan, tanggal, dan jam sama"
          >
            <Trash2 className="w-3.5 h-3.5 shrink-0" />
            <span>
              Hapus Duplikat
              {exactDuplicateSummary.removedCount > 0
                ? ` (${exactDuplicateSummary.removedCount})`
                : ''}
            </span>
          </button>

          <button
            type="button"
            onClick={() => handleOpenManualModal()}
            className="min-h-[40px] px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5 shrink-0" />
            <span>Input Manual</span>
          </button>

          <button
            type="button"
            onClick={() => downloadRoomAttendanceTemplateXlsx(sessions, participants)}
            className="min-h-[40px] px-3 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-slate-300 border border-slate-700 text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
            title="Unduh contoh file Excel lengkap dengan daftar referensi kegiatan"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
            <span>Template Excel</span>
          </button>

          <button
            type="button"
            onClick={handleExportXlsx}
            className="min-h-[40px] px-3 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-slate-300 border border-slate-700 text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5 text-sky-400 shrink-0" />
            <span>Ekspor Excel</span>
          </button>

          <button
            type="button"
            onClick={handleExportCsv}
            className="min-h-[40px] px-3 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-slate-400 hover:text-slate-200 border border-slate-800 text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5 shrink-0" />
            <span>CSV</span>
          </button>
        </div>
      </div>

      {/* KPI Strip — single-elevation grid with hairline dividers & tabular-nums */}
      <div className="bg-slate-950 border border-slate-800 rounded-2xl grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 divide-x divide-slate-800 overflow-hidden">
        <div className="p-4">
          <div className="text-xs text-slate-400 font-medium">Total Kehadiran Tercatat</div>
          <div className="mt-1.5 flex items-baseline gap-2">
            <span className="text-2xl font-bold text-white font-mono tabular-nums">
              {stats.total.toLocaleString('id-ID')}
            </span>
            <span className="text-xs text-slate-400 tabular-nums">
              · {stats.uniqueParticipants.toLocaleString('id-ID')} peserta unik
            </span>
          </div>
        </div>

        <div className="p-4">
          <div className="text-xs text-slate-400 font-medium">Tersinkron Master Peserta</div>
          <div className="mt-1.5 flex items-baseline gap-2">
            <span className="text-2xl font-bold text-emerald-400 font-mono tabular-nums">
              {stats.synced.toLocaleString('id-ID')}
            </span>
            <span className="text-xs text-emerald-400/80 font-mono tabular-nums">
              {stats.matchRate}% cocok
            </span>
          </div>
        </div>

        <button
          type="button"
          onClick={() => {
            setViewMode('list');
            setSyncFilter((prev) => (prev === 'unmatched' ? 'all' : 'unmatched'));
          }}
          className="p-4 text-left hover:bg-slate-900/70 transition-colors cursor-pointer"
          title="Klik untuk memfilter catatan yang belum cocok dengan Master Peserta"
        >
          <div className="text-xs text-slate-400 font-medium">Belum Cocok Nomor Registrasi</div>
          <div className="mt-1.5 flex items-baseline gap-2">
            <span
              className={`text-2xl font-bold font-mono tabular-nums ${
                stats.unmatched > 0 ? 'text-amber-400' : 'text-slate-300'
              }`}
            >
              {stats.unmatched.toLocaleString('id-ID')}
            </span>
            <span className="text-xs text-slate-400">
              {stats.unmatched > 0 ? 'Klik untuk tinjau' : 'Semua cocok'}
            </span>
          </div>
        </button>

        <div className="p-4">
          <div className="text-xs text-slate-400 font-medium">Kegiatan Terabsensi</div>
          <div className="mt-1.5 flex items-baseline gap-2">
            <span className="text-2xl font-bold text-white font-mono tabular-nums">
              {stats.attendedSessionsCount}
            </span>
            <span className="text-xs text-slate-400 tabular-nums">
              dari {sessions.length} jadwal
            </span>
          </div>
        </div>
      </div>

      {/* View Switcher & Filter Controls */}
      <div className="bg-slate-950 border border-slate-800 rounded-2xl p-4 space-y-3">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          {/* Segmented View Switcher */}
          <div className="inline-flex items-center gap-1 p-1 bg-slate-900 border border-slate-800 rounded-xl self-start">
            <button
              type="button"
              onClick={() => setViewMode('list')}
              className={`min-h-[36px] px-3.5 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer whitespace-nowrap flex items-center gap-1.5 ${
                viewMode === 'list'
                  ? 'bg-emerald-600 text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Table2 className="w-3.5 h-3.5" />
              <span>Daftar Kehadiran ({filteredRecords.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('recap')}
              className={`min-h-[36px] px-3.5 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer whitespace-nowrap flex items-center gap-1.5 ${
                viewMode === 'recap'
                  ? 'bg-emerald-600 text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Building2 className="w-3.5 h-3.5" />
              <span>Rekap per Kegiatan &amp; Ruangan ({sessionRecaps.length})</span>
            </button>
          </div>

          {/* Bulk actions & Cloud sync */}
          <div className="flex flex-wrap items-center gap-2">
            {viewMode === 'list' && selectedIds.length > 0 && (
              <button
                type="button"
                onClick={() => setDeleteConfirm({ mode: 'selected', ids: selectedIds })}
                className="min-h-[36px] px-3 py-1.5 rounded-xl bg-rose-600/20 hover:bg-rose-600/30 text-rose-300 border border-rose-500/40 text-xs font-bold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Hapus Terpilih ({selectedIds.length})</span>
              </button>
            )}

            {records.length > 0 && (
              <button
                type="button"
                onClick={() => setDeleteConfirm({ mode: 'all' })}
                className="min-h-[36px] px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-rose-950/60 text-slate-400 hover:text-rose-300 border border-slate-800 hover:border-rose-500/40 text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Kosongkan Semua</span>
              </button>
            )}

            {isCloudAdmin && onForceCloudSync && (
              <button
                type="button"
                onClick={onForceCloudSync}
                disabled={isCloudSyncing}
                className="min-h-[36px] px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-emerald-300 border border-emerald-500/30 text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-60 whitespace-nowrap"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isCloudSyncing ? 'animate-spin' : ''}`} />
                <span>{isCloudSyncing ? 'Menyinkronkan...' : 'Sync Cloud'}</span>
              </button>
            )}
          </div>
        </div>

        {/* Search & Filter Row */}
        <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5">
          <div className="relative md:col-span-4">
            <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Cari nomor registrasi, nama peserta, institusi, atau ruangan..."
              className="w-full min-h-[40px] bg-slate-900 border border-slate-800 rounded-xl pl-9 pr-3 py-2 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-emerald-500"
            />
          </div>

          {viewMode === 'list' && (
            <select
              value={sessionFilter}
              onChange={(e) => setSessionFilter(e.target.value)}
              aria-label="Filter kegiatan"
              className="md:col-span-3 min-h-[40px] bg-slate-900 border border-slate-800 rounded-xl px-3 py-2 text-xs text-slate-200 focus:outline-none focus:border-emerald-500"
            >
              <option value="all">Semua Kegiatan ({sessionFilterOptions.length})</option>
              {sessionFilterOptions.map((s) => (
                <option key={s.id} value={s.id}>
                  [{s.day}] {s.title}
                </option>
              ))}
            </select>
          )}

          <select
            value={roomFilter}
            onChange={(e) => setRoomFilter(e.target.value)}
            aria-label="Filter ruangan"
            className={`${
              viewMode === 'list' ? 'md:col-span-3' : 'md:col-span-4'
            } min-h-[40px] bg-slate-900 border border-slate-800 rounded-xl px-3 py-2 text-xs text-slate-200 focus:outline-none focus:border-emerald-500`}
          >
            <option value="all">Semua Ruangan ({roomOptions.length})</option>
            {roomOptions.map((rm) => (
              <option key={rm} value={rm}>
                {rm}
              </option>
            ))}
          </select>

          {viewMode === 'list' && (
            <select
              value={syncFilter}
              onChange={(e) => setSyncFilter(e.target.value as 'all' | 'synced' | 'unmatched')}
              aria-label="Filter status sinkronisasi"
              className="md:col-span-2 min-h-[40px] bg-slate-900 border border-slate-800 rounded-xl px-3 py-2 text-xs text-slate-200 focus:outline-none focus:border-emerald-500"
            >
              <option value="all">Semua Status Sync</option>
              <option value="synced">Tersinkron ({stats.synced})</option>
              <option value="unmatched">Belum Cocok ({stats.unmatched})</option>
            </select>
          )}
        </div>
      </div>

      {/* VIEW 1: ATTENDANCE LIST TABLE */}
      {viewMode === 'list' && (
        <div className="bg-slate-950 border border-slate-800 rounded-2xl overflow-hidden">
          {filteredRecords.length === 0 ? (
            <div className="p-10 text-center space-y-3">
              <div className="w-12 h-12 rounded-2xl bg-slate-900 border border-slate-800 flex items-center justify-center mx-auto text-slate-400">
                <ClipboardCheck className="w-6 h-6" />
              </div>
              <div className="space-y-1">
                <h3 className="text-sm font-bold text-white">
                  {records.length === 0
                    ? 'Belum Ada Data Absensi Ruangan'
                    : 'Tidak Ada Data yang Cocok dengan Filter'}
                </h3>
                <p className="text-xs text-slate-400 max-w-md mx-auto">
                  {records.length === 0
                    ? 'Unggah file Excel/CSV hasil scan QR atau daftar absensi ruangan untuk mulai mencatat kehadiran dan menyinkronkannya dengan Nomor Registrasi peserta.'
                    : 'Ubah kata kunci pencarian atau reset filter kegiatan, ruangan, maupun status sinkronisasi.'}
                </p>
              </div>
              <div className="flex items-center justify-center gap-2 pt-1">
                {records.length === 0 ? (
                  <>
                    <button
                      type="button"
                      onClick={() => handleOpenImportModal()}
                      className="min-h-[40px] px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      <span>Import Absensi Sekarang</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => downloadRoomAttendanceTemplateXlsx(sessions, participants)}
                      className="min-h-[40px] px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                    >
                      <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-400" />
                      <span>Unduh Template Excel</span>
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchTerm('');
                      setSessionFilter('all');
                      setRoomFilter('all');
                      setSyncFilter('all');
                    }}
                    className="min-h-[38px] px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold cursor-pointer"
                  >
                    Reset Filter
                  </button>
                )}
              </div>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-800 bg-slate-900/60 text-[11px] font-semibold text-slate-400">
                    <th className="py-3 pl-4 pr-2 w-10">
                      <input
                        type="checkbox"
                        checked={allFilteredSelected}
                        onChange={toggleSelectAllFiltered}
                        aria-label="Pilih semua baris tampil"
                        className="rounded border-slate-600 bg-slate-900 accent-emerald-500 cursor-pointer"
                      />
                    </th>
                    <th className="py-3 px-3">No. Registrasi</th>
                    <th className="py-3 px-3">Peserta &amp; Institusi</th>
                    <th className="py-3 px-3">Kegiatan &amp; Ruangan</th>
                    <th className="py-3 px-3">Tgl &amp; Waktu Absen</th>
                    <th className="py-3 px-3">Sinkronisasi</th>
                    <th className="py-3 pl-3 pr-4 text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70 text-xs">
                  {filteredRecords.map((rec) => {
                    const isSelected = selectedIds.includes(rec.id);
                    return (
                      <tr
                        key={rec.id}
                        className={`hover:bg-slate-900/60 transition-colors ${
                          isSelected ? 'bg-emerald-950/30' : ''
                        }`}
                      >
                        <td className="py-3 pl-4 pr-2 align-top">
                          <input
                            type="checkbox"
                            checked={isSelected}
                            onChange={() => toggleSelectRow(rec.id)}
                            aria-label={`Pilih ${rec.registrationNumber}`}
                            className="mt-0.5 rounded border-slate-600 bg-slate-900 accent-emerald-500 cursor-pointer"
                          />
                        </td>
                        <td className="py-3 px-3 align-top">
                          <div className="font-mono font-bold text-slate-100 tabular-nums">
                            {rec.registrationNumber}
                          </div>
                          {rec.participantTicketType && (
                            <div className="text-[11px] text-slate-400 mt-0.5 truncate max-w-[180px]">
                              {rec.participantTicketType}
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-3 align-top">
                          <div className="font-semibold text-white">{rec.participantName}</div>
                          <div className="text-[11px] text-slate-400 mt-0.5 flex flex-wrap items-center gap-1.5">
                            <span>{rec.participantInstitution || 'Institusi belum terdata'}</span>
                            {rec.participantRole && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span>{rec.participantRole}</span>
                              </>
                            )}
                          </div>
                        </td>
                        <td className="py-3 px-3 align-top">
                          <div className="font-semibold text-slate-200 line-clamp-2 max-w-xs">
                            {rec.sessionTitle}
                          </div>
                          <div className="text-[11px] text-slate-400 mt-0.5 flex flex-wrap items-center gap-1.5">
                            <span>{rec.room}</span>
                            <span aria-hidden="true">·</span>
                            <span>
                              {resolveAttendanceDayFromDate(
                                rec.attendanceDate || rec.checkInTime,
                                sessions
                              ) || rec.day}
                            </span>
                          </div>
                        </td>
                        <td className="py-3 px-3 align-top whitespace-nowrap">
                          {rec.attendanceDate && (
                            <div className="font-mono text-[11px] text-emerald-300 tabular-nums">
                              {rec.attendanceDate}
                            </div>
                          )}
                          <div className="font-mono text-slate-200 tabular-nums">
                            {rec.attendanceDate
                              ? stripLeadingDateFromCheckInTime(rec.checkInTime)
                              : rec.checkInTime}
                          </div>
                          <div
                            className={`text-[11px] font-semibold mt-0.5 ${
                              rec.status === 'Hadir'
                                ? 'text-emerald-400'
                                : rec.status === 'Terlambat'
                                ? 'text-amber-400'
                                : 'text-sky-400'
                            }`}
                          >
                            {rec.status}
                            {rec.notes ? ` · ${rec.notes}` : ''}
                          </div>
                        </td>
                        <td className="py-3 px-3 align-top whitespace-nowrap">
                          {rec.syncStatus === 'synced' ? (
                            <span className="inline-flex items-center gap-1.5 text-emerald-400 font-semibold">
                              <UserCheck className="w-3.5 h-3.5 shrink-0" />
                              <span>Tersinkron</span>
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1.5 text-amber-400 font-semibold">
                              <UserX className="w-3.5 h-3.5 shrink-0" />
                              <span>Belum Cocok</span>
                            </span>
                          )}
                        </td>
                        <td className="py-3 pl-3 pr-4 align-top text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => handleOpenEditRecord(rec)}
                              className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
                              title="Edit nomor registrasi / status"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setDeleteConfirm({ mode: 'single', record: rec })}
                              className="p-1.5 rounded-lg text-slate-400 hover:text-rose-400 hover:bg-rose-950/50 transition-colors cursor-pointer"
                              title="Hapus catatan"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* VIEW 2: RECAP PER SESSION & ROOM */}
      {viewMode === 'recap' && (
        <div className="bg-slate-950 border border-slate-800 rounded-2xl overflow-hidden">
          {sessionRecaps.length === 0 ? (
            <div className="p-10 text-center text-xs text-slate-400">
              Tidak ada kegiatan atau ruangan yang sesuai dengan filter.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-800 bg-slate-900/60 text-[11px] font-semibold text-slate-400">
                    <th className="py-3 pl-4 pr-3">Kegiatan &amp; Jadwal</th>
                    <th className="py-3 px-3">Ruangan</th>
                    <th className="py-3 px-3 text-right">Hadir</th>
                    <th className="py-3 px-3 text-right">Tersinkron</th>
                    <th className="py-3 px-3 text-right">Belum Cocok</th>
                    <th className="py-3 px-3">Okupansi</th>
                    <th className="py-3 pl-3 pr-4 text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70 text-xs">
                  {sessionRecaps.map((item) => {
                    const occupancyPct =
                      item.capacity > 0
                        ? Math.min(100, Math.round((item.total / item.capacity) * 100))
                        : 0;
                    return (
                      <tr key={item.sessionId} className="hover:bg-slate-900/60 transition-colors">
                        <td className="py-3 pl-4 pr-3 align-top">
                          <div className="font-semibold text-white max-w-md">
                            {item.sessionTitle}
                          </div>
                          <div className="text-[11px] text-slate-400 mt-0.5 flex items-center gap-1.5">
                            <span>{item.day}</span>
                            {item.timeString !== '-' && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="font-mono tabular-nums">{item.timeString}</span>
                              </>
                            )}
                          </div>
                        </td>
                        <td className="py-3 px-3 align-top text-slate-300 whitespace-nowrap">
                          {item.room}
                        </td>
                        <td className="py-3 px-3 align-top text-right font-mono font-bold text-white tabular-nums">
                          {item.total}
                          {item.capacity > 0 && (
                            <span className="text-slate-500 font-normal">/{item.capacity}</span>
                          )}
                        </td>
                        <td className="py-3 px-3 align-top text-right font-mono font-semibold text-emerald-400 tabular-nums">
                          {item.synced}
                        </td>
                        <td
                          className={`py-3 px-3 align-top text-right font-mono font-semibold tabular-nums ${
                            item.unmatched > 0 ? 'text-amber-400' : 'text-slate-500'
                          }`}
                        >
                          {item.unmatched}
                        </td>
                        <td className="py-3 px-3 align-top w-36">
                          {item.capacity > 0 ? (
                            <div className="space-y-1">
                              <div className="flex justify-between text-[11px] font-mono tabular-nums text-slate-400">
                                <span>{occupancyPct}%</span>
                              </div>
                              <div className="h-1.5 bg-slate-800 rounded-full overflow-hidden">
                                <div
                                  className="h-full bg-emerald-500 rounded-full transition-all"
                                  style={{ width: `${occupancyPct}%` }}
                                />
                              </div>
                            </div>
                          ) : (
                            <span className="text-[11px] text-slate-500">-</span>
                          )}
                        </td>
                        <td className="py-3 pl-3 pr-4 align-top text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleOpenImportModal(item.sessionId)}
                              className="px-2.5 py-1.5 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/30 text-emerald-300 border border-emerald-500/30 text-[11px] font-bold transition-colors cursor-pointer whitespace-nowrap"
                            >
                              Import Sesi Ini
                            </button>
                            {item.total > 0 && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setSessionFilter(item.sessionId);
                                    setViewMode('list');
                                  }}
                                  className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap"
                                >
                                  Lihat ({item.total})
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setDeleteConfirm({
                                      mode: 'session',
                                      sessionId: item.sessionId,
                                      sessionTitle: item.sessionTitle,
                                      count: item.total,
                                    })
                                  }
                                  className="p-1.5 rounded-lg text-slate-400 hover:text-rose-400 hover:bg-rose-950/50 transition-colors cursor-pointer"
                                  title="Hapus semua absensi kegiatan ini"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* =================================================================== */}
      {/* MODAL 1: IMPORT EXCEL / CSV / PASTE ROOM ATTENDANCE                 */}
      {/* =================================================================== */}
      {isImportModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl max-w-4xl w-full max-h-[92vh] flex flex-col overflow-hidden shadow-2xl">
            {/* Modal Header */}
            <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-white flex items-center gap-2">
                  <Upload className="w-4 h-4 text-emerald-400" />
                  <span>Import Absensi Kehadiran Ruangan</span>
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  Mendukung file Excel (.xlsx/.xls), CSV, atau tempel langsung daftar Nomor Registrasi dari barcode/QR scanner.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsImportModalOpen(false)}
                className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
                aria-label="Tutup modal impor"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Modal Body */}
            <div className="p-5 space-y-5 overflow-y-auto flex-1 text-xs">
              {/* Step 1: Target Kegiatan */}
              <div className="space-y-3 pb-4 border-b border-slate-800">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="text-sm font-bold text-white">
                    1. Tentukan Target Kegiatan &amp; Ruangan
                  </label>
                  <div className="inline-flex items-center gap-1 p-1 bg-slate-950 border border-slate-800 rounded-xl">
                    <button
                      type="button"
                      onClick={() => setImportTargetMode('single_session')}
                      className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer whitespace-nowrap ${
                        importTargetMode === 'single_session'
                          ? 'bg-emerald-600 text-white'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      1 Kegiatan Spesifik
                    </button>
                    <button
                      type="button"
                      onClick={() => setImportTargetMode('from_column')}
                      className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer whitespace-nowrap ${
                        importTargetMode === 'from_column'
                          ? 'bg-emerald-600 text-white'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      Multi-Kegiatan (Dari Kolom File)
                    </button>
                  </div>
                </div>

                {importTargetMode === 'single_session' ? (
                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                    <div className="sm:col-span-8 space-y-1">
                      <label className="text-[11px] font-semibold text-slate-400 block">
                        Pilih Kegiatan / Sesi Target
                      </label>
                      <select
                        value={importSelectedSessionId}
                        onChange={(e) => {
                          setImportSelectedSessionId(e.target.value);
                          setImportRoomOverride('');
                        }}
                        className="w-full min-h-[40px] bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-emerald-500"
                      >
                        {sessions.map((s) => (
                          <option key={s.id} value={s.id}>
                            [{s.day} · {s.startTime}] {s.title} — {s.room}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="sm:col-span-4 space-y-1">
                      <label className="text-[11px] font-semibold text-slate-400 block">
                        Ruangan (Opsional Override)
                      </label>
                      <input
                        type="text"
                        value={importRoomOverride}
                        onChange={(e) => setImportRoomOverride(e.target.value)}
                        placeholder={selectedImportSession?.room || 'Otomatis sesuai sesi'}
                        className="w-full min-h-[40px] bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-emerald-500"
                      />
                    </div>
                  </div>
                ) : (
                  <p className="text-xs text-slate-400">
                    Sistem akan membaca kolom <strong className="text-slate-200">Kegiatan / Sesi</strong> dan <strong className="text-slate-200">Ruangan</strong> dari setiap baris file dan mencocokkannya otomatis ke jadwal kegiatan yang tersedia.
                  </p>
                )}
              </div>

              {/* Step 2: File Upload or Paste */}
              <div className="space-y-3 pb-4 border-b border-slate-800">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="text-sm font-bold text-white">
                    2. Unggah File Excel / CSV atau Tempel Data
                  </label>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        downloadRoomAttendanceTemplateXlsx(
                          sessions,
                          participants,
                          importTargetMode === 'single_session' ? selectedImportSession : null
                        )
                      }
                      className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-emerald-300 text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                    >
                      <FileSpreadsheet className="w-3.5 h-3.5" />
                      <span>Unduh Template Excel</span>
                    </button>
                    <div className="inline-flex items-center gap-1 p-1 bg-slate-950 border border-slate-800 rounded-xl">
                      <button
                        type="button"
                        onClick={() => setImportInputTab('file')}
                        className={`px-3 py-1 rounded-lg text-xs font-bold cursor-pointer ${
                          importInputTab === 'file'
                            ? 'bg-slate-700 text-white'
                            : 'text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        Unggah File
                      </button>
                      <button
                        type="button"
                        onClick={() => setImportInputTab('paste')}
                        className={`px-3 py-1 rounded-lg text-xs font-bold cursor-pointer ${
                          importInputTab === 'paste'
                            ? 'bg-slate-700 text-white'
                            : 'text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        Tempel Teks / Scanner
                      </button>
                    </div>
                  </div>
                </div>

                {importInputTab === 'file' ? (
                  <div className="space-y-3">
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept=".xlsx,.xls,.csv,.tsv,.txt"
                      onChange={handleImportFileChange}
                      className="hidden"
                    />
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="w-full py-6 px-4 rounded-xl border border-dashed border-slate-700 hover:border-emerald-500/70 bg-slate-950/80 hover:bg-slate-950 transition-colors flex flex-col items-center justify-center gap-2 cursor-pointer"
                    >
                      <Upload className="w-6 h-6 text-emerald-400" />
                      <div className="text-sm font-bold text-white">
                        {loadedFileName
                          ? `File dimuat: ${loadedFileName}`
                          : 'Klik untuk memilih file Excel (.xlsx/.xls) atau CSV'}
                      </div>
                      <div className="text-xs text-slate-400">
                        Kolom wajib berisi Nomor Registrasi; kolom <span className="font-mono text-slate-300">Tgl</span> otomatis dibaca sebagai Tanggal Absen
                      </div>
                    </button>

                    {excelSheetNames.length > 1 && excelWorkbook && (
                      <div className="flex items-center gap-2">
                        <label className="text-xs font-semibold text-slate-300 shrink-0">
                          Pilih Sheet Excel:
                        </label>
                        <select
                          value={selectedSheetName}
                          onChange={(e) => {
                            setSelectedSheetName(e.target.value);
                            loadWorkbookSheet(excelWorkbook, e.target.value);
                          }}
                          className="bg-slate-950 border border-slate-800 rounded-lg px-3 py-1.5 text-xs text-white focus:outline-none focus:border-emerald-500"
                        >
                          {excelSheetNames.map((name) => (
                            <option key={name} value={name}>
                              {name}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    <textarea
                      rows={5}
                      value={pasteText}
                      onChange={(e) => handlePasteTextChange(e.target.value)}
                      placeholder={`Tempel langsung dari Excel/CSV atau 1 nomor registrasi per baris, contoh:\nID-SIMP-2026-001, 08:30 WIB, Hadir\nID-SIMP-2026-002, 08:35 WIB, Hadir`}
                      className="w-full bg-slate-950 border border-slate-800 rounded-xl p-3 text-xs font-mono text-white placeholder:text-slate-500 focus:outline-none focus:border-emerald-500"
                    />
                  </div>
                )}

                {importError && (
                  <div className="p-3 rounded-xl bg-rose-950/60 border border-rose-500/40 text-rose-200 flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
                    <span>{importError}</span>
                  </div>
                )}
              </div>

              {/* Step 3: Column Mapping & Live Sync Preview */}
              {parsedHeaders.length > 0 && parsedRows.length > 0 && (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="text-sm font-bold text-white">
                      3. Pemetaan Kolom &amp; Pratinjau Sinkronisasi ({parsedRows.length} baris terdeteksi)
                    </label>
                    <div className="flex items-center gap-2">
                      <span className="text-[11px] text-slate-400">
                        Jika peserta sama di sesi &amp; ruangan sama:
                      </span>
                      <select
                        value={duplicateStrategy}
                        onChange={(e) =>
                          setDuplicateStrategy(e.target.value as RoomAttendanceDuplicateStrategy)
                        }
                        className="bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-slate-200 focus:outline-none focus:border-emerald-500"
                      >
                        <option value="update">Gabung &amp; perbarui data lama</option>
                        <option value="skip">Lewati duplikat</option>
                        <option value="keep_all">
                          Simpan semua baris (termasuk scan ulang / beda jam)
                        </option>
                      </select>
                    </div>
                  </div>

                  {/* Column Mapping Grid */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                    {parsedHeaders.map((header, idx) => (
                      <div
                        key={`${header}-${idx}`}
                        className="bg-slate-950 border border-slate-800 rounded-xl p-2.5 space-y-1.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-slate-200 truncate" title={header}>
                            {header}
                          </span>
                          <span className="text-[10px] font-mono text-slate-500 truncate max-w-[110px]">
                            {parsedRows[0]?.[idx] || '-'}
                          </span>
                        </div>
                        <select
                          value={columnMapping[idx] || 'ignore'}
                          onChange={(e) =>
                            handleColumnMappingChange(
                              idx,
                              e.target.value as RoomAttendanceMappingTarget
                            )
                          }
                          className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2 py-1.5 text-xs text-white focus:outline-none focus:border-emerald-500"
                        >
                          {MAPPING_OPTIONS.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      </div>
                    ))}
                  </div>

                  {/* Live Sync Preview Metrics */}
                  {importPreview && (
                    <div className="space-y-3">
                      <div className="bg-slate-950 border border-slate-800 rounded-xl grid grid-cols-2 sm:grid-cols-4 divide-x divide-slate-800">
                        <div className="p-3">
                          <div className="text-[11px] text-slate-400">Data Baru Ditambahkan</div>
                          <div className="font-mono font-bold text-base text-white tabular-nums mt-0.5">
                            {importPreview.imported}
                          </div>
                          <div className="text-[10px] text-slate-500 tabular-nums">
                            Total akhir: {importPreview.records.length} data
                          </div>
                        </div>
                        <div className="p-3">
                          <div className="text-[11px] text-slate-400">Cocok Master Peserta</div>
                          <div className="font-mono font-bold text-base text-emerald-400 tabular-nums mt-0.5">
                            {importPreview.matchedWithParticipants}
                          </div>
                        </div>
                        <div className="p-3">
                          <div className="text-[11px] text-slate-400">Belum Cocok</div>
                          <div className="font-mono font-bold text-base text-amber-400 tabular-nums mt-0.5">
                            {importPreview.unmatchedCount}
                          </div>
                        </div>
                        <div className="p-3">
                          <div className="text-[11px] text-slate-400">Duplikat / Invalid</div>
                          <div className="font-mono font-bold text-base text-slate-300 tabular-nums mt-0.5">
                            {importPreview.updated + importPreview.skippedDuplicates} /{' '}
                            {importPreview.skippedInvalid}
                          </div>
                          {importPreview.intraFileDuplicates > 0 && (
                            <div className="text-[10px] text-amber-400/90 tabular-nums">
                              {importPreview.intraFileDuplicates} ganda di file ini
                            </div>
                          )}
                        </div>
                      </div>

                      {duplicateStrategy !== 'keep_all' &&
                        importPreview.updated + importPreview.skippedDuplicates > 0 && (
                          <div className="p-3 rounded-xl bg-amber-950/40 border border-amber-500/30 text-amber-200 flex items-start gap-2 text-xs">
                            <AlertCircle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                            <span>
                              Terdeteksi{' '}
                              <strong className="text-white tabular-nums">
                                {importPreview.updated + importPreview.skippedDuplicates}
                              </strong>{' '}
                              baris duplikat dengan No. Registrasi, sesi, tanggal, dan ruangan yang
                              sama
                              {importPreview.intraFileDuplicates > 0
                                ? ` (${importPreview.intraFileDuplicates} di antaranya scan ulang di dalam file ini)`
                                : ''}
                              , sehingga data baru yang bertambah adalah{' '}
                              <strong className="text-white tabular-nums">
                                {importPreview.imported}
                              </strong>{' '}
                              dari {parsedRows.length} baris. Jika ingin menyimpan semua baris scan
                              secara terpisah, ubah opsi di atas menjadi{' '}
                              <strong className="text-amber-100">Simpan semua baris</strong>.
                            </span>
                          </div>
                        )}

                      {/* Preview Rows Table */}
                      <div className="border border-slate-800 rounded-xl overflow-hidden bg-slate-950">
                        <div className="px-3 py-2 border-b border-slate-800 text-[11px] font-semibold text-slate-400 flex items-center justify-between">
                          <span>Pratinjau 8 Baris Pertama &amp; Hasil Sinkronisasi</span>
                          <span className="font-mono tabular-nums">
                            Total Master Peserta: {participants.length}
                          </span>
                        </div>
                        <div className="overflow-x-auto">
                          <table className="w-full text-left border-collapse text-xs">
                            <thead>
                              <tr className="border-b border-slate-800 text-[11px] text-slate-500">
                                <th className="py-2 px-3">No. Reg</th>
                                <th className="py-2 px-3">Hasil Sinkronisasi Peserta</th>
                                <th className="py-2 px-3">Kegiatan &amp; Ruangan</th>
                                <th className="py-2 px-3">Tgl Absen</th>
                                <th className="py-2 px-3">Waktu</th>
                                <th className="py-2 px-3">Status</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-800/70">
                              {importPreview.previewRows.slice(0, 8).map((row) => (
                                <tr key={row.rowNumber}>
                                  <td className="py-2 px-3 font-mono font-semibold text-slate-200 tabular-nums whitespace-nowrap">
                                    {row.registrationNumber}
                                  </td>
                                  <td className="py-2 px-3">
                                    {row.error ? (
                                      <span className="text-rose-400 font-semibold">{row.error}</span>
                                    ) : row.syncStatus === 'synced' ? (
                                      <div>
                                        <span className="text-emerald-400 font-semibold inline-flex items-center gap-1">
                                          <Check className="w-3 h-3" />
                                          {row.participantName}
                                        </span>
                                        {row.participantInstitution && (
                                          <span className="text-slate-400 text-[11px] ml-1.5">
                                            · {row.participantInstitution}
                                          </span>
                                        )}
                                      </div>
                                    ) : (
                                      <span className="text-amber-400">
                                        Belum ditemukan ({row.participantName})
                                      </span>
                                    )}
                                  </td>
                                  <td className="py-2 px-3 text-slate-300">
                                    <div className="truncate max-w-[200px]">{row.sessionTitle}</div>
                                    <div className="text-[11px] text-slate-500">
                                      {row.day} · {row.room}
                                    </div>
                                  </td>
                                  <td className="py-2 px-3 font-mono text-emerald-300 tabular-nums whitespace-nowrap">
                                    {row.attendanceDate || '-'}
                                  </td>
                                  <td className="py-2 px-3 font-mono text-slate-300 tabular-nums whitespace-nowrap">
                                    {row.attendanceDate
                                      ? stripLeadingDateFromCheckInTime(row.checkInTime)
                                      : row.checkInTime}
                                  </td>
                                  <td className="py-2 px-3 text-slate-300 whitespace-nowrap">
                                    {row.status}
                                    {row.isDuplicate && (
                                      <span className="text-sky-400 text-[11px] ml-1.5">
                                        (
                                        {duplicateStrategy === 'skip'
                                          ? 'Lewati'
                                          : duplicateStrategy === 'keep_all'
                                            ? 'Jam Sama · Update'
                                            : 'Update'}
                                        )
                                      </span>
                                    )}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Post-Commit Success Banner */}
              {importSummaryNotice && (
                <div className="p-4 rounded-xl bg-emerald-950/60 border border-emerald-500/40 text-emerald-200 flex items-start gap-2.5">
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                  <div className="space-y-1">
                    <div className="font-bold text-white">
                      Impor &amp; Sinkronisasi Berhasil Disimpan
                    </div>
                    <div className="text-xs text-emerald-200/90 tabular-nums">
                      {importSummaryNotice.imported} data baru · {importSummaryNotice.updated}{' '}
                      diperbarui · Total tersimpan: {importSummaryNotice.totalRecords} data ·{' '}
                      {importSummaryNotice.matchedWithParticipants} tersinkron dengan Master
                      Peserta · {importSummaryNotice.unmatchedCount} belum cocok.
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Modal Footer */}
            <div className="px-5 py-3.5 border-t border-slate-800 bg-slate-950/80 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setIsImportModalOpen(false)}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold cursor-pointer"
              >
                Tutup
              </button>
              <button
                type="button"
                onClick={handleCommitImport}
                disabled={
                  !importPreview ||
                  (importPreview.imported === 0 && importPreview.updated === 0)
                }
                className="min-h-[40px] px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <Link2 className="w-4 h-4" />
                <span>
                  Simpan &amp; Sinkronkan
                  {importPreview
                    ? ` (${importPreview.imported} Baru${
                        importPreview.updated > 0 ? `, ${importPreview.updated} Update` : ''
                      })`
                    : ''}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* MODAL 2: MANUAL CHECK-IN BY REGISTRATION NUMBER                     */}
      {/* =================================================================== */}
      {isManualModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl max-w-lg w-full overflow-hidden shadow-2xl">
            <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between">
              <h3 className="text-base font-bold text-white flex items-center gap-2">
                <Plus className="w-4 h-4 text-emerald-400" />
                <span>Input Kehadiran Ruangan Manual</span>
              </h3>
              <button
                type="button"
                onClick={() => setIsManualModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveManualEntry} className="p-5 space-y-4 text-xs">
              <div className="space-y-1">
                <label className="font-semibold text-slate-300 block">Kegiatan / Sesi</label>
                <select
                  required
                  value={manualSessionId}
                  onChange={(e) => {
                    setManualSessionId(e.target.value);
                    const s = sessions.find((item) => item.id === e.target.value);
                    if (s) setManualRoomOverride(normalizeAttendanceRoomName(s.room));
                  }}
                  className="w-full min-h-[40px] bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white focus:outline-none focus:border-emerald-500"
                >
                  {sessions.map((s) => (
                    <option key={s.id} value={s.id}>
                      [{s.day} · {s.startTime}] {s.title}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="font-semibold text-slate-300 block">
                    Nomor Registrasi Peserta
                  </label>
                  <input
                    type="text"
                    required
                    autoFocus
                    value={manualRegNo}
                    onChange={(e) => setManualRegNo(e.target.value)}
                    placeholder="Contoh: ID-SIMP-2026-001"
                    className="w-full min-h-[40px] bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 font-mono text-white placeholder:text-slate-500 focus:outline-none focus:border-emerald-500"
                  />
                </div>
                <div className="space-y-1">
                  <label className="font-semibold text-slate-300 block">Ruangan</label>
                  <input
                    type="text"
                    value={manualRoomOverride}
                    onChange={(e) => setManualRoomOverride(e.target.value)}
                    placeholder="Sesuai ruangan kegiatan"
                    className="w-full min-h-[40px] bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white placeholder:text-slate-500 focus:outline-none focus:border-emerald-500"
                  />
                </div>
              </div>

              {/* Live registration match status */}
              {manualRegNo.trim() && (
                <div
                  className={`p-3 rounded-xl border text-xs ${
                    manualMatchedParticipant
                      ? 'bg-emerald-950/50 border-emerald-500/40 text-emerald-200'
                      : 'bg-amber-950/40 border-amber-500/40 text-amber-200'
                  }`}
                >
                  {manualMatchedParticipant ? (
                    <div className="space-y-0.5">
                      <div className="font-bold text-white flex items-center gap-1.5">
                        <UserCheck className="w-3.5 h-3.5 text-emerald-400" />
                        <span>{manualMatchedParticipant.name}</span>
                      </div>
                      <div className="text-[11px] text-emerald-200/80">
                        {manualMatchedParticipant.institution} ·{' '}
                        {manualMatchedParticipant.ticketType || manualMatchedParticipant.role}
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      <div className="flex items-center gap-1.5 font-semibold">
                        <UserX className="w-3.5 h-3.5 text-amber-400" />
                        <span>Nomor registrasi belum ditemukan di Master Peserta</span>
                      </div>
                      <input
                        type="text"
                        value={manualFallbackName}
                        onChange={(e) => setManualFallbackName(e.target.value)}
                        placeholder="Nama peserta sementara (opsional)"
                        className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-amber-400"
                      />
                    </div>
                  )}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="space-y-1">
                  <label className="font-semibold text-slate-300 block">Tanggal Absen</label>
                  <input
                    type="text"
                    value={manualAttendanceDate}
                    onChange={(e) => setManualAttendanceDate(e.target.value)}
                    placeholder="2026-11-29"
                    className="w-full min-h-[40px] bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 font-mono text-white placeholder:text-slate-500 focus:outline-none focus:border-emerald-500"
                  />
                </div>
                <div className="space-y-1">
                  <label className="font-semibold text-slate-300 block">Waktu Check-in</label>
                  <input
                    type="text"
                    value={manualTime}
                    onChange={(e) => setManualTime(e.target.value)}
                    placeholder="08:30 WIB"
                    className="w-full min-h-[40px] bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 font-mono text-white focus:outline-none focus:border-emerald-500"
                  />
                </div>
                <div className="space-y-1">
                  <label className="font-semibold text-slate-300 block">Status Kehadiran</label>
                  <select
                    value={manualStatus}
                    onChange={(e) => setManualStatus(e.target.value as RoomAttendanceStatus)}
                    className="w-full min-h-[40px] bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white focus:outline-none focus:border-emerald-500"
                  >
                    <option value="Hadir">Hadir</option>
                    <option value="Terlambat">Terlambat</option>
                    <option value="Izin">Izin</option>
                  </select>
                </div>
              </div>

              <div className="space-y-1">
                <label className="font-semibold text-slate-300 block">Catatan (Opsional)</label>
                <input
                  type="text"
                  value={manualNotes}
                  onChange={(e) => setManualNotes(e.target.value)}
                  placeholder="Contoh: Scan pintu utama"
                  className="w-full min-h-[40px] bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white placeholder:text-slate-500 focus:outline-none focus:border-emerald-500"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => setIsManualModalOpen(false)}
                  className="min-h-[40px] px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-semibold cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  className="min-h-[40px] px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold cursor-pointer"
                >
                  Simpan Kehadiran
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* MODAL 3: EDIT / FIX REGISTRATION NUMBER FOR EXISTING RECORD         */}
      {/* =================================================================== */}
      {editingRecord && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl max-w-md w-full overflow-hidden shadow-2xl">
            <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between">
              <h3 className="text-base font-bold text-white">
                Edit &amp; Cocokkan Nomor Registrasi
              </h3>
              <button
                type="button"
                onClick={() => setEditingRecord(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveEditRecord} className="p-5 space-y-4 text-xs">
              <div className="text-slate-400">
                <div className="font-semibold text-white">{editingRecord.sessionTitle}</div>
                <div className="text-[11px] mt-0.5">
                  {editingRecord.room} · {editingRecord.day}
                </div>
              </div>

              <div className="space-y-1">
                <label className="font-semibold text-slate-300 block">Nomor Registrasi</label>
                <input
                  type="text"
                  required
                  value={editRegNo}
                  onChange={(e) => setEditRegNo(e.target.value)}
                  className="w-full min-h-[40px] bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 font-mono text-white focus:outline-none focus:border-emerald-500"
                />
                {editRegNo.trim() && (
                  <div
                    className={`text-[11px] pt-1 flex items-center gap-1.5 ${
                      editMatchedParticipant ? 'text-emerald-400' : 'text-amber-400'
                    }`}
                  >
                    {editMatchedParticipant ? (
                      <>
                        <UserCheck className="w-3.5 h-3.5 shrink-0" />
                        <span>
                          Cocok: {editMatchedParticipant.name} ({editMatchedParticipant.institution})
                        </span>
                      </>
                    ) : (
                      <>
                        <UserX className="w-3.5 h-3.5 shrink-0" />
                        <span>Belum ditemukan di Master Peserta</span>
                      </>
                    )}
                  </div>
                )}
              </div>

              <div className="space-y-1">
                <label className="font-semibold text-slate-300 block">Ruangan</label>
                <input
                  type="text"
                  required
                  value={editRoom}
                  onChange={(e) => setEditRoom(e.target.value)}
                  placeholder="Contoh: Bima"
                  className="w-full min-h-[40px] bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white focus:outline-none focus:border-emerald-500"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="space-y-1">
                  <label className="font-semibold text-slate-300 block">Tanggal Absen</label>
                  <input
                    type="text"
                    value={editAttendanceDate}
                    onChange={(e) => setEditAttendanceDate(e.target.value)}
                    placeholder="2026-11-29"
                    className="w-full min-h-[40px] bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 font-mono text-white focus:outline-none focus:border-emerald-500"
                  />
                </div>
                <div className="space-y-1">
                  <label className="font-semibold text-slate-300 block">Waktu Check-in</label>
                  <input
                    type="text"
                    value={editCheckInTime}
                    onChange={(e) => setEditCheckInTime(e.target.value)}
                    className="w-full min-h-[40px] bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 font-mono text-white focus:outline-none focus:border-emerald-500"
                  />
                </div>
                <div className="space-y-1">
                  <label className="font-semibold text-slate-300 block">Status</label>
                  <select
                    value={editStatus}
                    onChange={(e) => setEditStatus(e.target.value as RoomAttendanceStatus)}
                    className="w-full min-h-[40px] bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white focus:outline-none focus:border-emerald-500"
                  >
                    <option value="Hadir">Hadir</option>
                    <option value="Terlambat">Terlambat</option>
                    <option value="Izin">Izin</option>
                  </select>
                </div>
              </div>

              <div className="space-y-1">
                <label className="font-semibold text-slate-300 block">Catatan</label>
                <input
                  type="text"
                  value={editNotes}
                  onChange={(e) => setEditNotes(e.target.value)}
                  className="w-full min-h-[40px] bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white focus:outline-none focus:border-emerald-500"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => setEditingRecord(null)}
                  className="min-h-[40px] px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-semibold cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  className="min-h-[40px] px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold cursor-pointer"
                >
                  Simpan Perubahan
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* MODAL 4: DELETE CONFIRMATION                                        */}
      {/* =================================================================== */}
      {deleteConfirm && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl max-w-md w-full p-5 space-y-4 shadow-2xl">
            <div className="flex items-start gap-3">
              <div className="p-2 rounded-xl bg-rose-500/20 text-rose-400 shrink-0">
                <Trash2 className="w-5 h-5" />
              </div>
              <div className="space-y-1">
                <h3 className="text-sm font-bold text-white">Konfirmasi Hapus Data Absensi</h3>
                <p className="text-xs text-slate-400 leading-relaxed">
                  {deleteConfirm.mode === 'single'
                    ? `Hapus catatan kehadiran ${deleteConfirm.record.registrationNumber} (${deleteConfirm.record.participantName}) pada kegiatan "${deleteConfirm.record.sessionTitle}"?`
                    : deleteConfirm.mode === 'selected'
                    ? `Hapus ${deleteConfirm.ids.length} catatan kehadiran terpilih?`
                    : deleteConfirm.mode === 'session'
                    ? `Hapus seluruh ${deleteConfirm.count} catatan kehadiran pada kegiatan "${deleteConfirm.sessionTitle}"?`
                    : deleteConfirm.mode === 'duplicates'
                    ? `Hapus ${deleteConfirm.removedCount} data absensi ganda dari ${deleteConfirm.duplicateGroupCount} kelompok yang memiliki No. Registrasi, ruangan, tanggal, dan jam sama? Hanya 1 data terbaik yang akan dipertahankan untuk setiap kombinasi.`
                    : `Kosongkan seluruh ${records.length} catatan absensi ruangan?`}
                </p>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setDeleteConfirm(null)}
                className="min-h-[38px] px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={handleConfirmDelete}
                className="min-h-[38px] px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold cursor-pointer"
              >
                Hapus Permanen
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
