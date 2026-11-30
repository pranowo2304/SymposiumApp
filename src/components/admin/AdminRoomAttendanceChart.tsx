import React, { useEffect, useMemo, useState } from 'react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  Cell,
  LabelList,
} from 'recharts';
import {
  ArrowUpDown,
  Building2,
  ClipboardCheck,
  Download,
  MapPin,
  X,
} from 'lucide-react';
import { Room, RoomAttendanceRecord, Session } from '../../types';
import { normalizeAttendanceRoomName } from '../../utils/roomAttendance';

interface AdminRoomAttendanceChartProps {
  roomAttendances: RoomAttendanceRecord[];
  rooms: Room[];
  sessions: Session[];
  isCloudAdmin?: boolean;
  lastCloudSyncedAt?: string | null;
  onOpenAttendanceManager?: () => void;
  onShowToast?: (msg: string) => void;
}

type RoomChartMode = 'total' | 'status' | 'sync';
type RoomSortMode = 'total-desc' | 'total-asc' | 'name-asc';

interface RoomSessionStat {
  sessionId: string;
  sessionTitle: string;
  day: string;
  count: number;
  hadir: number;
  terlambat: number;
  izin: number;
}

interface RoomStatItem {
  key: string;
  roomName: string;
  roomShort: string;
  floor: string;
  capacity: number;
  totalAttendance: number;
  uniqueParticipants: number;
  hadirCount: number;
  terlambatCount: number;
  izinCount: number;
  syncedCount: number;
  unmatchedCount: number;
  occupancyRate: number | null;
  sessionCount: number;
  sessionBreakdown: RoomSessionStat[];
  color: string;
}

const ROOM_BAR_PALETTE = [
  '#10b981', // emerald-500
  '#0ea5e9', // sky-500
  '#6366f1', // indigo-500
  '#14b8a6', // teal-500
  '#f59e0b', // amber-500
  '#8b5cf6', // violet-500
  '#06b6d4', // cyan-500
  '#ec4899', // pink-500
  '#3b82f6', // blue-500
  '#84cc16', // lime-500
];

function normalizeRoomKey(value: string): string {
  return (value || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

function shortenRoomLabel(name: string, maxLen = 18): string {
  const cleaned = (name || '').trim();
  if (cleaned.length <= maxLen) return cleaned;
  return `${cleaned.slice(0, maxLen - 1)}…`;
}

export const AdminRoomAttendanceChart: React.FC<AdminRoomAttendanceChartProps> = ({
  roomAttendances,
  rooms,
  sessions,
  isCloudAdmin = false,
  lastCloudSyncedAt = null,
  onOpenAttendanceManager,
  onShowToast,
}) => {
  const [dayFilter, setDayFilter] = useState<string>('all');
  const [chartMode, setChartMode] = useState<RoomChartMode>('total');
  const [orientation, setOrientation] = useState<'vertical' | 'horizontal'>('vertical');
  const [sortMode, setSortMode] = useState<RoomSortMode>('total-desc');
  const [onlyActiveRooms, setOnlyActiveRooms] = useState<boolean>(false);
  const [selectedRoomKey, setSelectedRoomKey] = useState<string | null>(null);
  const [lastLiveTimestamp, setLastLiveTimestamp] = useState<string>(() =>
    new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
  );

  // Reflect live updates whenever roomAttendances changes via Firestore onSnapshot or admin actions
  useEffect(() => {
    setLastLiveTimestamp(
      new Date().toLocaleTimeString('id-ID', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      })
    );
  }, [roomAttendances]);

  // Dynamic day list from sessions + attendance records
  const availableDays = useMemo(() => {
    const daySet = new Set<string>();
    sessions.forEach((s) => {
      const d = (s.day || '').trim();
      if (d) daySet.add(d);
    });
    roomAttendances.forEach((r) => {
      const d = (r.day || '').trim();
      if (d) daySet.add(d);
    });
    return Array.from(daySet);
  }, [sessions, roomAttendances]);

  // Filter attendance records by selected day
  const filteredAttendances = useMemo(() => {
    if (dayFilter === 'all') return roomAttendances;
    return roomAttendances.filter((r) => (r.day || '').trim() === dayFilter);
  }, [roomAttendances, dayFilter]);

  // Build master room lookup map (name, shortName, id, normalized attendance name -> canonical Room)
  const roomMasterLookup = useMemo(() => {
    const map = new Map<string, Room>();
    rooms.forEach((room) => {
      if (room.name) {
        map.set(normalizeRoomKey(room.name), room);
        const mappedAttendanceName = normalizeAttendanceRoomName(room.name);
        if (mappedAttendanceName) {
          map.set(normalizeRoomKey(mappedAttendanceName), room);
        }
      }
      if (room.shortName) {
        map.set(normalizeRoomKey(room.shortName), room);
        const mappedShort = normalizeAttendanceRoomName(room.shortName);
        if (mappedShort) {
          map.set(normalizeRoomKey(mappedShort), room);
        }
      }
      if (room.id) map.set(normalizeRoomKey(room.id), room);
    });
    return map;
  }, [rooms]);

  // Aggregate real-time attendance metrics per room
  const roomStats = useMemo<RoomStatItem[]>(() => {
    interface InternalAcc {
      key: string;
      roomName: string;
      floor: string;
      capacity: number;
      totalAttendance: number;
      uniqueSet: Set<string>;
      hadirCount: number;
      terlambatCount: number;
      izinCount: number;
      syncedCount: number;
      unmatchedCount: number;
      scheduledSessionIds: Set<string>;
      sessionBreakdownMap: Map<string, RoomSessionStat>;
    }

    const accMap = new Map<string, InternalAcc>();

    const ensureRoomBucket = (rawName: string, fallbackFloor = '', fallbackCapacity = 0): InternalAcc => {
      const cleanedName = normalizeAttendanceRoomName(rawName) || 'Ruangan Lainnya';
      const normalized = normalizeRoomKey(cleanedName);
      const matchedMaster = roomMasterLookup.get(normalized);
      const canonicalName =
        normalizeAttendanceRoomName(matchedMaster?.name?.trim() || cleanedName) || cleanedName;
      const canonicalKey = normalizeRoomKey(canonicalName);

      const existing = accMap.get(canonicalKey);
      if (existing) {
        if (!existing.floor && (matchedMaster?.floor || fallbackFloor)) {
          existing.floor = matchedMaster?.floor || fallbackFloor;
        }
        if (existing.capacity === 0 && (matchedMaster?.capacity || fallbackCapacity)) {
          existing.capacity = matchedMaster?.capacity || fallbackCapacity;
        }
        return existing;
      }

      const created: InternalAcc = {
        key: canonicalKey,
        roomName: canonicalName,
        floor: matchedMaster?.floor || fallbackFloor || '',
        capacity: matchedMaster?.capacity || fallbackCapacity || 0,
        totalAttendance: 0,
        uniqueSet: new Set<string>(),
        hadirCount: 0,
        terlambatCount: 0,
        izinCount: 0,
        syncedCount: 0,
        unmatchedCount: 0,
        scheduledSessionIds: new Set<string>(),
        sessionBreakdownMap: new Map<string, RoomSessionStat>(),
      };
      accMap.set(canonicalKey, created);
      return created;
    };

    // 1. Seed non-facility master rooms
    rooms.forEach((room) => {
      if (room.type === 'facility') return;
      ensureRoomBucket(room.name, room.floor, room.capacity);
    });

    // 2. Seed rooms from scheduled sessions (filtered by day when applicable)
    sessions.forEach((sess) => {
      if (dayFilter !== 'all' && (sess.day || '').trim() !== dayFilter) return;
      if (!sess.room?.trim()) return;
      const bucket = ensureRoomBucket(sess.room, sess.floor || '', sess.capacity || 0);
      bucket.scheduledSessionIds.add(sess.id);
    });

    // 3. Aggregate real-time room attendance records
    filteredAttendances.forEach((rec) => {
      const bucket = ensureRoomBucket(rec.room || 'Ruangan Lainnya');
      bucket.totalAttendance += 1;

      const uniqueIdentity = (
        rec.participantId ||
        rec.registrationNumber ||
        rec.participantName ||
        rec.id
      )
        .trim()
        .toLowerCase();
      bucket.uniqueSet.add(uniqueIdentity);

      if (rec.status === 'Terlambat') {
        bucket.terlambatCount += 1;
      } else if (rec.status === 'Izin') {
        bucket.izinCount += 1;
      } else {
        bucket.hadirCount += 1;
      }

      if (rec.syncStatus === 'synced') {
        bucket.syncedCount += 1;
      } else {
        bucket.unmatchedCount += 1;
      }

      const sessKey = rec.sessionId || rec.sessionTitle || 'umum';
      const existingSess = bucket.sessionBreakdownMap.get(sessKey);
      if (existingSess) {
        existingSess.count += 1;
        if (rec.status === 'Terlambat') existingSess.terlambat += 1;
        else if (rec.status === 'Izin') existingSess.izin += 1;
        else existingSess.hadir += 1;
      } else {
        bucket.sessionBreakdownMap.set(sessKey, {
          sessionId: rec.sessionId || sessKey,
          sessionTitle: rec.sessionTitle || 'Kegiatan Ruangan',
          day: rec.day || '',
          count: 1,
          hadir: rec.status === 'Hadir' ? 1 : 0,
          terlambat: rec.status === 'Terlambat' ? 1 : 0,
          izin: rec.status === 'Izin' ? 1 : 0,
        });
      }
    });

    let list: RoomStatItem[] = Array.from(accMap.values()).map((acc, idx) => {
      const occupancyRate =
        acc.capacity > 0 ? Math.round((acc.uniqueSet.size / acc.capacity) * 100) : null;
      const sessionBreakdown = Array.from(acc.sessionBreakdownMap.values()).sort(
        (a, b) => b.count - a.count
      );

      return {
        key: acc.key,
        roomName: acc.roomName,
        roomShort: shortenRoomLabel(acc.roomName, 18),
        floor: acc.floor,
        capacity: acc.capacity,
        totalAttendance: acc.totalAttendance,
        uniqueParticipants: acc.uniqueSet.size,
        hadirCount: acc.hadirCount,
        terlambatCount: acc.terlambatCount,
        izinCount: acc.izinCount,
        syncedCount: acc.syncedCount,
        unmatchedCount: acc.unmatchedCount,
        occupancyRate,
        sessionCount: Math.max(acc.scheduledSessionIds.size, sessionBreakdown.length),
        sessionBreakdown,
        color: ROOM_BAR_PALETTE[idx % ROOM_BAR_PALETTE.length],
      };
    });

    if (onlyActiveRooms) {
      list = list.filter((item) => item.totalAttendance > 0);
    }

    list.sort((a, b) => {
      if (sortMode === 'total-desc') {
        return b.totalAttendance - a.totalAttendance || a.roomName.localeCompare(b.roomName);
      }
      if (sortMode === 'total-asc') {
        return a.totalAttendance - b.totalAttendance || a.roomName.localeCompare(b.roomName);
      }
      return a.roomName.localeCompare(b.roomName);
    });

    return list;
  }, [rooms, sessions, filteredAttendances, dayFilter, roomMasterLookup, onlyActiveRooms, sortMode]);

  // Summary KPIs for the room chart header
  const summary = useMemo(() => {
    const totalCheckIns = filteredAttendances.length;
    const uniqueParticipantSet = new Set(
      filteredAttendances.map((r) =>
        (r.participantId || r.registrationNumber || r.participantName || r.id).trim().toLowerCase()
      )
    );
    const activeRoomsCount = roomStats.filter((r) => r.totalAttendance > 0).length;
    const syncedTotal = filteredAttendances.filter((r) => r.syncStatus === 'synced').length;
    const syncPercent = totalCheckIns > 0 ? Math.round((syncedTotal / totalCheckIns) * 100) : 0;
    const busiestRoom = [...roomStats].sort((a, b) => b.totalAttendance - a.totalAttendance)[0] || null;

    return {
      totalCheckIns,
      uniqueParticipants: uniqueParticipantSet.size,
      activeRoomsCount,
      totalRoomsCount: roomStats.length,
      syncedTotal,
      syncPercent,
      busiestRoom: busiestRoom && busiestRoom.totalAttendance > 0 ? busiestRoom : null,
    };
  }, [filteredAttendances, roomStats]);

  const selectedRoomDetail = useMemo(
    () => (selectedRoomKey ? roomStats.find((r) => r.key === selectedRoomKey) || null : null),
    [selectedRoomKey, roomStats]
  );

  const handleExportRoomCsv = () => {
    const headers = [
      'Ruangan',
      'Lantai',
      'Kapasitas',
      'Total Kehadiran',
      'Peserta Unik',
      'Hadir',
      'Terlambat',
      'Izin',
      'Tersinkron No. Reg',
      'Belum Cocok',
      'Okupansi Unik (%)',
    ];
    const rows = roomStats.map((r) => [
      `"${r.roomName.replace(/"/g, '""')}"`,
      `"${(r.floor || '-').replace(/"/g, '""')}"`,
      r.capacity,
      r.totalAttendance,
      r.uniqueParticipants,
      r.hadirCount,
      r.terlambatCount,
      r.izinCount,
      r.syncedCount,
      r.unmatchedCount,
      r.occupancyRate != null ? `${r.occupancyRate}%` : '-',
    ]);

    const csv = '\uFEFF' + [headers.join(','), ...rows.map((row) => row.join(','))].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `statistik_kehadiran_per_ruangan_${new Date().toISOString().split('T')[0]}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);

    onShowToast?.('Statistik kehadiran per ruangan (CSV) berhasil diunduh!');
  };

  const renderTooltip = ({ active, payload }: any) => {
    if (!active || !payload || !payload.length) return null;
    const data: RoomStatItem = payload[0].payload;

    return (
      <div className="bg-slate-950/95 border border-slate-700 rounded-xl p-3.5 shadow-2xl text-xs space-y-2 min-w-[230px] max-w-xs select-none">
        <div className="border-b border-slate-800 pb-2">
          <p className="font-bold text-white text-sm leading-snug">{data.roomName}</p>
          <p className="text-[11px] text-slate-400 mt-0.5">
            {data.floor || 'Area Simposium'}
            <span className="mx-1.5" aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">{data.sessionCount} sesi</span>
            {data.capacity > 0 && (
              <>
                <span className="mx-1.5" aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">Kap. {data.capacity}</span>
              </>
            )}
          </p>
        </div>

        <div className="space-y-1.5 text-slate-300">
          <div className="flex items-center justify-between gap-4">
            <span className="text-slate-400">Total Kehadiran</span>
            <span className="font-mono tabular-nums font-bold text-white text-sm">
              {data.totalAttendance}
            </span>
          </div>
          <div className="flex items-center justify-between gap-4">
            <span className="text-slate-400">Peserta Unik</span>
            <span className="font-mono tabular-nums font-semibold text-sky-400">
              {data.uniqueParticipants}
            </span>
          </div>
          <div className="flex items-center justify-between gap-4">
            <span className="text-slate-400">Rincian Status</span>
            <span className="font-mono tabular-nums text-[11px]">
              <span className="text-emerald-400">{data.hadirCount} Hadir</span>
              {data.terlambatCount > 0 && (
                <span className="text-amber-400"> / {data.terlambatCount} Lambat</span>
              )}
              {data.izinCount > 0 && <span className="text-sky-400"> / {data.izinCount} Izin</span>}
            </span>
          </div>
          <div className="flex items-center justify-between gap-4">
            <span className="text-slate-400">Sinkron No. Reg</span>
            <span className="font-mono tabular-nums font-semibold text-emerald-400">
              {data.syncedCount} cocok
              {data.unmatchedCount > 0 ? (
                <span className="text-rose-400"> · {data.unmatchedCount} belum</span>
              ) : null}
            </span>
          </div>
          {data.occupancyRate != null && (
            <div className="pt-1.5 border-t border-slate-800 flex items-center justify-between gap-4">
              <span className="text-slate-400">Okupansi Unik</span>
              <span
                className={`font-mono tabular-nums font-bold ${
                  data.occupancyRate >= 85
                    ? 'text-rose-400'
                    : data.occupancyRate >= 55
                      ? 'text-amber-400'
                      : 'text-emerald-400'
                }`}
              >
                {data.occupancyRate}%
              </span>
            </div>
          )}
        </div>

        <p className="text-[10px] text-slate-400 pt-1">
          Klik batang ruangan untuk rincian per sesi
        </p>
      </div>
    );
  };

  const chartHeight =
    orientation === 'horizontal' ? Math.max(300, roomStats.length * 44) : 340;

  return (
    <section
      aria-labelledby="room-attendance-chart-title"
      className="bg-slate-900 border border-slate-800 rounded-2xl p-5 sm:p-6 space-y-5"
    >
      {/* Header Row */}
      <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4 pb-4 border-b border-slate-800">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-slate-400">
            {isCloudAdmin ? (
              <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-400">
                <span
                  className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse"
                  aria-hidden="true"
                />
                <span>Live Firestore Stream</span>
              </span>
            ) : (
              <span className="font-semibold text-slate-300">Mode Penyimpanan Lokal</span>
            )}
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">
              Diperbarui {lastCloudSyncedAt || lastLiveTimestamp}
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">
              {summary.activeRoomsCount}/{summary.totalRoomsCount} ruangan aktif
            </span>
          </div>

          <h3
            id="room-attendance-chart-title"
            className="text-lg sm:text-xl font-bold text-white tracking-tight"
          >
            Statistik Kehadiran Peserta per Ruangan
          </h3>
          <p className="text-xs sm:text-sm text-slate-400 max-w-2xl">
            Visualisasi real-time total kehadiran per ruangan berdasarkan data absensi yang diimpor dan tersinkronisasi dengan Nomor Registrasi peserta.
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap shrink-0">
          {onOpenAttendanceManager && (
            <button
              type="button"
              onClick={onOpenAttendanceManager}
              className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold transition-colors flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <ClipboardCheck className="w-4 h-4 shrink-0" />
              <span>Kelola &amp; Import Absensi</span>
            </button>
          )}
          <button
            type="button"
            onClick={handleExportRoomCsv}
            disabled={roomStats.length === 0}
            className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 hover:text-white border border-slate-700 text-xs font-semibold transition-colors flex items-center gap-1.5 cursor-pointer disabled:opacity-50 whitespace-nowrap"
          >
            <Download className="w-4 h-4 shrink-0" />
            <span>Ekspor CSV Ruangan</span>
          </button>
        </div>
      </div>

      {/* Compact Real-time Metric Strip (Single-Elevation, No Nested Cards) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 pb-4 border-b border-slate-800">
        <div className="space-y-1">
          <p className="text-xs text-slate-400">Total Kehadiran Tercatat</p>
          <p className="text-2xl font-bold text-white font-mono tabular-nums">
            {summary.totalCheckIns.toLocaleString('id-ID')}
          </p>
          <p className="text-xs text-slate-400 font-mono tabular-nums">
            {summary.uniqueParticipants.toLocaleString('id-ID')} peserta unik
          </p>
        </div>

        <div className="space-y-1">
          <p className="text-xs text-slate-400">Ruangan Terpadat</p>
          <p
            className="text-base sm:text-lg font-bold text-emerald-400 truncate"
            title={summary.busiestRoom?.roomName || 'Belum ada data'}
          >
            {summary.busiestRoom ? summary.busiestRoom.roomName : 'Belum ada data'}
          </p>
          <p className="text-xs text-slate-400 font-mono tabular-nums">
            {summary.busiestRoom
              ? `${summary.busiestRoom.totalAttendance} kehadiran${
                  summary.busiestRoom.occupancyRate != null
                    ? ` · ${summary.busiestRoom.occupancyRate}% okupansi`
                    : ''
                }`
              : 'Menunggu input / import absensi'}
          </p>
        </div>

        <div className="space-y-1">
          <p className="text-xs text-slate-400">Ruangan Aktif</p>
          <p className="text-2xl font-bold text-white font-mono tabular-nums">
            {summary.activeRoomsCount}
            <span className="text-sm font-normal text-slate-400">
              {' '}
              / {summary.totalRoomsCount}
            </span>
          </p>
          <p className="text-xs text-slate-400">
            {dayFilter === 'all' ? 'Seluruh hari acara' : `Filter: ${dayFilter}`}
          </p>
        </div>

        <div className="space-y-1">
          <p className="text-xs text-slate-400">Sinkronisasi No. Registrasi</p>
          <p className="text-2xl font-bold text-sky-400 font-mono tabular-nums">
            {summary.syncPercent}%
          </p>
          <p className="text-xs text-slate-400 font-mono tabular-nums">
            {summary.syncedTotal.toLocaleString('id-ID')} dari{' '}
            {summary.totalCheckIns.toLocaleString('id-ID')} cocok
          </p>
        </div>
      </div>

      {/* Controls Bar */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
        {/* Left: Day & Mode Segmented Controls */}
        <div className="flex flex-wrap items-center gap-2">
          {availableDays.length > 0 && (
            <div
              className="inline-flex items-center gap-1 bg-slate-950 p-1 rounded-xl border border-slate-800 overflow-x-auto max-w-full"
              role="group"
              aria-label="Filter hari"
            >
              <button
                type="button"
                onClick={() => setDayFilter('all')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                  dayFilter === 'all'
                    ? 'bg-emerald-600 text-white'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                Semua Hari
              </button>
              {availableDays.map((day) => (
                <button
                  key={day}
                  type="button"
                  onClick={() => setDayFilter(day)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                    dayFilter === day
                      ? 'bg-emerald-600 text-white'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {day}
                </button>
              ))}
            </div>
          )}

          <div
            className="inline-flex items-center gap-1 bg-slate-950 p-1 rounded-xl border border-slate-800"
            role="group"
            aria-label="Mode grafik ruangan"
          >
            {(
              [
                { id: 'total', label: 'Total Kehadiran' },
                { id: 'status', label: 'Status (Hadir/Lambat/Izin)' },
                { id: 'sync', label: 'Sinkronisasi Reg.' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setChartMode(opt.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                  chartMode === opt.id
                    ? 'bg-sky-600 text-white'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {/* Right: Active-only, Orientation, Sort */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setOnlyActiveRooms((prev) => !prev)}
            className={`px-3 py-1.5 rounded-xl text-xs font-semibold border transition-colors cursor-pointer whitespace-nowrap ${
              onlyActiveRooms
                ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-white'
            }`}
          >
            {onlyActiveRooms ? 'Hanya Ruangan Terisi' : 'Tampilkan Semua Ruangan'}
          </button>

          <div className="inline-flex items-center gap-1 bg-slate-950 p-1 rounded-xl border border-slate-800">
            <button
              type="button"
              onClick={() => setOrientation('vertical')}
              className={`px-2.5 py-1 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                orientation === 'vertical'
                  ? 'bg-slate-700 text-white'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              Vertikal
            </button>
            <button
              type="button"
              onClick={() => setOrientation('horizontal')}
              className={`px-2.5 py-1 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                orientation === 'horizontal'
                  ? 'bg-slate-700 text-white'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              Horizontal
            </button>
          </div>

          <button
            type="button"
            onClick={() =>
              setSortMode((prev) =>
                prev === 'total-desc'
                  ? 'total-asc'
                  : prev === 'total-asc'
                    ? 'name-asc'
                    : 'total-desc'
              )
            }
            className="px-3 py-1.5 rounded-xl bg-slate-950 border border-slate-800 text-xs font-semibold text-slate-300 hover:text-white transition-colors flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <ArrowUpDown className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
            <span>
              {sortMode === 'total-desc'
                ? 'Terbanyak'
                : sortMode === 'total-asc'
                  ? 'Tersedikit'
                  : 'Nama A–Z'}
            </span>
          </button>
        </div>
      </div>

      {/* Empty Attendance Guidance Banner (shown when zero check-ins exist yet) */}
      {filteredAttendances.length === 0 && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-xl bg-slate-950/80 border border-dashed border-slate-700">
          <div className="space-y-0.5">
            <p className="text-sm font-semibold text-slate-200">
              Belum ada data absensi ruangan{dayFilter !== 'all' ? ` untuk ${dayFilter}` : ''}
            </p>
            <p className="text-xs text-slate-400">
              Grafik ini akan langsung terisi dan bergerak secara real-time saat Anda mengimpor file absensi atau menambahkan kehadiran di tab Absensi Ruangan.
            </p>
          </div>
          {onOpenAttendanceManager && (
            <button
              type="button"
              onClick={onOpenAttendanceManager}
              className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 self-start sm:self-center"
            >
              Import Data Absensi
            </button>
          )}
        </div>
      )}

      {/* Recharts Bar Chart Viewport */}
      {roomStats.length === 0 ? (
        <div className="h-64 flex flex-col items-center justify-center text-center p-6 rounded-xl bg-slate-950/50 border border-dashed border-slate-800 space-y-2">
          <Building2 className="w-8 h-8 text-slate-600" />
          <p className="text-sm font-semibold text-slate-300">
            Tidak ada ruangan yang cocok dengan filter saat ini
          </p>
          <p className="text-xs text-slate-500">
            Nonaktifkan filter &quot;Hanya Ruangan Terisi&quot; atau pilih &quot;Semua Hari&quot; untuk melihat daftar ruangan.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {/* Legend Line for Stacked Modes */}
          {chartMode !== 'total' && (
            <div className="flex flex-wrap items-center gap-4 text-xs text-slate-300">
              {chartMode === 'status' ? (
                <>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-xs bg-emerald-500" />
                    <span>Hadir</span>
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-xs bg-amber-500" />
                    <span>Terlambat</span>
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-xs bg-sky-400" />
                    <span>Izin</span>
                  </span>
                </>
              ) : (
                <>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-xs bg-sky-500" />
                    <span>Tersinkron No. Registrasi</span>
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-xs bg-rose-500" />
                    <span>Belum Cocok di Master Peserta</span>
                  </span>
                </>
              )}
            </div>
          )}

          <div className="w-full rounded-xl bg-slate-950/60 border border-slate-800/90 p-3 sm:p-4">
            <div style={{ width: '100%', height: chartHeight }}>
              <ResponsiveContainer width="100%" height="100%">
                {orientation === 'vertical' ? (
                  <BarChart
                    data={roomStats}
                    margin={{ top: 24, right: 16, left: 0, bottom: 56 }}
                    onClick={(state: any) => {
                      const clickedKey = state?.activePayload?.[0]?.payload?.key;
                      if (clickedKey) {
                        setSelectedRoomKey((prev) => (prev === clickedKey ? null : clickedKey));
                      }
                    }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" vertical={false} />
                    <XAxis
                      dataKey="roomShort"
                      stroke="#64748b"
                      tick={{ fill: '#cbd5e1', fontSize: 11 }}
                      tickLine={false}
                      interval={0}
                      angle={roomStats.length > 5 ? -26 : 0}
                      textAnchor={roomStats.length > 5 ? 'end' : 'middle'}
                    />
                    <YAxis
                      stroke="#64748b"
                      tick={{ fill: '#94a3b8', fontSize: 11 }}
                      tickLine={false}
                      axisLine={false}
                      allowDecimals={false}
                    />
                    <Tooltip
                      content={renderTooltip}
                      cursor={{ fill: 'rgba(148, 163, 184, 0.08)' }}
                    />
                    {chartMode === 'total' && (
                      <Bar
                        dataKey="totalAttendance"
                        name="Total Kehadiran"
                        radius={[6, 6, 0, 0]}
                        maxBarSize={56}
                        isAnimationActive={true}
                        animationDuration={350}
                        className="cursor-pointer"
                      >
                        {roomStats.map((entry) => (
                          <Cell
                            key={`room-cell-${entry.key}`}
                            fill={entry.totalAttendance > 0 ? entry.color : '#334155'}
                            stroke={selectedRoomKey === entry.key ? '#ffffff' : 'transparent'}
                            strokeWidth={selectedRoomKey === entry.key ? 2 : 0}
                          />
                        ))}
                        <LabelList
                          dataKey="totalAttendance"
                          position="top"
                          fill="#e2e8f0"
                          fontSize={11}
                          fontWeight={600}
                        />
                      </Bar>
                    )}

                    {chartMode === 'status' && (
                      <>
                        <Bar
                          dataKey="hadirCount"
                          stackId="status"
                          name="Hadir"
                          fill="#10b981"
                          maxBarSize={56}
                          isAnimationActive={true}
                          animationDuration={350}
                          className="cursor-pointer"
                        />
                        <Bar
                          dataKey="terlambatCount"
                          stackId="status"
                          name="Terlambat"
                          fill="#f59e0b"
                          maxBarSize={56}
                          isAnimationActive={true}
                          animationDuration={350}
                          className="cursor-pointer"
                        />
                        <Bar
                          dataKey="izinCount"
                          stackId="status"
                          name="Izin"
                          fill="#38bdf8"
                          radius={[6, 6, 0, 0]}
                          maxBarSize={56}
                          isAnimationActive={true}
                          animationDuration={350}
                          className="cursor-pointer"
                        />
                      </>
                    )}

                    {chartMode === 'sync' && (
                      <>
                        <Bar
                          dataKey="syncedCount"
                          stackId="sync"
                          name="Tersinkron No. Reg"
                          fill="#0ea5e9"
                          maxBarSize={56}
                          isAnimationActive={true}
                          animationDuration={350}
                          className="cursor-pointer"
                        />
                        <Bar
                          dataKey="unmatchedCount"
                          stackId="sync"
                          name="Belum Cocok"
                          fill="#f43f5e"
                          radius={[6, 6, 0, 0]}
                          maxBarSize={56}
                          isAnimationActive={true}
                          animationDuration={350}
                          className="cursor-pointer"
                        />
                      </>
                    )}
                  </BarChart>
                ) : (
                  <BarChart
                    layout="vertical"
                    data={roomStats}
                    margin={{ top: 8, right: 40, left: 24, bottom: 8 }}
                    onClick={(state: any) => {
                      const clickedKey = state?.activePayload?.[0]?.payload?.key;
                      if (clickedKey) {
                        setSelectedRoomKey((prev) => (prev === clickedKey ? null : clickedKey));
                      }
                    }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" horizontal={false} />
                    <XAxis
                      type="number"
                      stroke="#64748b"
                      tick={{ fill: '#94a3b8', fontSize: 11 }}
                      tickLine={false}
                      axisLine={false}
                      allowDecimals={false}
                    />
                    <YAxis
                      type="category"
                      dataKey="roomName"
                      stroke="#64748b"
                      tick={{ fill: '#cbd5e1', fontSize: 11 }}
                      tickLine={false}
                      width={150}
                    />
                    <Tooltip
                      content={renderTooltip}
                      cursor={{ fill: 'rgba(148, 163, 184, 0.08)' }}
                    />
                    {chartMode === 'total' && (
                      <Bar
                        dataKey="totalAttendance"
                        name="Total Kehadiran"
                        radius={[0, 6, 6, 0]}
                        maxBarSize={28}
                        isAnimationActive={true}
                        animationDuration={350}
                        className="cursor-pointer"
                      >
                        {roomStats.map((entry) => (
                          <Cell
                            key={`room-hcell-${entry.key}`}
                            fill={entry.totalAttendance > 0 ? entry.color : '#334155'}
                            stroke={selectedRoomKey === entry.key ? '#ffffff' : 'transparent'}
                            strokeWidth={selectedRoomKey === entry.key ? 2 : 0}
                          />
                        ))}
                        <LabelList
                          dataKey="totalAttendance"
                          position="right"
                          fill="#e2e8f0"
                          fontSize={11}
                          fontWeight={600}
                        />
                      </Bar>
                    )}

                    {chartMode === 'status' && (
                      <>
                        <Bar
                          dataKey="hadirCount"
                          stackId="status"
                          name="Hadir"
                          fill="#10b981"
                          maxBarSize={28}
                          isAnimationActive={true}
                          animationDuration={350}
                          className="cursor-pointer"
                        />
                        <Bar
                          dataKey="terlambatCount"
                          stackId="status"
                          name="Terlambat"
                          fill="#f59e0b"
                          maxBarSize={28}
                          isAnimationActive={true}
                          animationDuration={350}
                          className="cursor-pointer"
                        />
                        <Bar
                          dataKey="izinCount"
                          stackId="status"
                          name="Izin"
                          fill="#38bdf8"
                          radius={[0, 6, 6, 0]}
                          maxBarSize={28}
                          isAnimationActive={true}
                          animationDuration={350}
                          className="cursor-pointer"
                        />
                      </>
                    )}

                    {chartMode === 'sync' && (
                      <>
                        <Bar
                          dataKey="syncedCount"
                          stackId="sync"
                          name="Tersinkron No. Reg"
                          fill="#0ea5e9"
                          maxBarSize={28}
                          isAnimationActive={true}
                          animationDuration={350}
                          className="cursor-pointer"
                        />
                        <Bar
                          dataKey="unmatchedCount"
                          stackId="sync"
                          name="Belum Cocok"
                          fill="#f43f5e"
                          radius={[0, 6, 6, 0]}
                          maxBarSize={28}
                          isAnimationActive={true}
                          animationDuration={350}
                          className="cursor-pointer"
                        />
                      </>
                    )}
                  </BarChart>
                )}
              </ResponsiveContainer>
            </div>
          </div>

          {/* Interactive Room Drill-down Panel */}
          {selectedRoomDetail && (
            <div className="rounded-xl bg-slate-950 border border-slate-700 p-4 space-y-3">
              <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-800">
                <div className="space-y-0.5">
                  <div className="flex items-center gap-2 text-xs text-slate-400">
                    <MapPin className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                    <span>{selectedRoomDetail.floor || 'Area Simposium'}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">
                      {selectedRoomDetail.totalAttendance} kehadiran
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">
                      {selectedRoomDetail.uniqueParticipants} peserta unik
                    </span>
                  </div>
                  <h4 className="text-base font-bold text-white">
                    Rincian Kehadiran: {selectedRoomDetail.roomName}
                  </h4>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedRoomKey(null)}
                  className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white transition-colors cursor-pointer"
                  aria-label="Tutup rincian ruangan"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {selectedRoomDetail.sessionBreakdown.length === 0 ? (
                <p className="text-xs text-slate-400 py-2">
                  Belum ada catatan kehadiran untuk ruangan ini pada filter hari yang dipilih.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="text-slate-400 border-b border-slate-800">
                        <th className="py-2 pr-3 font-semibold">Kegiatan / Sesi</th>
                        <th className="py-2 px-3 font-semibold">Hari</th>
                        <th className="py-2 px-3 text-right font-semibold">Hadir</th>
                        <th className="py-2 px-3 text-right font-semibold">Terlambat</th>
                        <th className="py-2 px-3 text-right font-semibold">Izin</th>
                        <th className="py-2 pl-3 text-right font-semibold">Total</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/80">
                      {selectedRoomDetail.sessionBreakdown.map((sb) => (
                        <tr key={`${sb.sessionId}-${sb.day}`} className="hover:bg-slate-900/70">
                          <td className="py-2.5 pr-3 text-slate-200 font-medium">
                            {sb.sessionTitle}
                          </td>
                          <td className="py-2.5 px-3 text-slate-400 whitespace-nowrap">
                            {sb.day || '-'}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-emerald-400">
                            {sb.hadir}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-amber-400">
                            {sb.terlambat}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-sky-400">
                            {sb.izin}
                          </td>
                          <td className="py-2.5 pl-3 text-right font-mono tabular-nums font-bold text-white">
                            {sb.count}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* Compact Room Attendance Breakdown Table */}
          <div className="overflow-x-auto rounded-xl border border-slate-800">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-950 text-slate-400 border-b border-slate-800">
                <tr>
                  <th className="py-2.5 px-3.5 font-semibold">Ruangan</th>
                  <th className="py-2.5 px-3.5 text-right font-semibold">Total Hadir</th>
                  <th className="py-2.5 px-3.5 text-right font-semibold">Peserta Unik</th>
                  <th className="py-2.5 px-3.5 text-right font-semibold">Sinkron Reg.</th>
                  <th className="py-2.5 px-3.5 text-right font-semibold">Kapasitas</th>
                  <th className="py-2.5 px-3.5 font-semibold w-40">Okupansi Unik</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80">
                {roomStats.map((room) => {
                  const isSelected = selectedRoomKey === room.key;
                  const pct = room.occupancyRate ?? 0;
                  return (
                    <tr
                      key={room.key}
                      onClick={() =>
                        setSelectedRoomKey((prev) => (prev === room.key ? null : room.key))
                      }
                      className={`cursor-pointer transition-colors ${
                        isSelected ? 'bg-slate-800/80 text-white' : 'hover:bg-slate-800/40 text-slate-300'
                      }`}
                    >
                      <td className="py-2.5 px-3.5">
                        <div className="font-semibold text-white">{room.roomName}</div>
                        <div className="text-[11px] text-slate-400">
                          {room.floor || 'Area Simposium'} · {room.sessionCount} sesi
                        </div>
                      </td>
                      <td className="py-2.5 px-3.5 text-right font-mono tabular-nums font-bold text-white">
                        {room.totalAttendance.toLocaleString('id-ID')}
                      </td>
                      <td className="py-2.5 px-3.5 text-right font-mono tabular-nums text-sky-400">
                        {room.uniqueParticipants.toLocaleString('id-ID')}
                      </td>
                      <td className="py-2.5 px-3.5 text-right font-mono tabular-nums">
                        <span className="text-emerald-400">{room.syncedCount}</span>
                        {room.unmatchedCount > 0 && (
                          <span className="text-rose-400"> / {room.unmatchedCount}</span>
                        )}
                      </td>
                      <td className="py-2.5 px-3.5 text-right font-mono tabular-nums text-slate-400">
                        {room.capacity > 0 ? room.capacity.toLocaleString('id-ID') : '-'}
                      </td>
                      <td className="py-2.5 px-3.5">
                        {room.occupancyRate != null ? (
                          <div className="space-y-1">
                            <div className="flex items-center justify-between text-[11px] font-mono tabular-nums">
                              <span className="text-slate-200">{room.occupancyRate}%</span>
                              <span
                                className={
                                  pct >= 85
                                    ? 'text-rose-400'
                                    : pct >= 55
                                      ? 'text-amber-400'
                                      : 'text-emerald-400'
                                }
                              >
                                {pct >= 85 ? 'Padat' : pct >= 55 ? 'Optimal' : 'Tersedia'}
                              </span>
                            </div>
                            <div className="w-full h-1.5 rounded-full bg-slate-800 overflow-hidden">
                              <div
                                className={`h-full rounded-full transition-all duration-300 ${
                                  pct >= 85
                                    ? 'bg-rose-500'
                                    : pct >= 55
                                      ? 'bg-amber-400'
                                      : 'bg-emerald-500'
                                }`}
                                style={{ width: `${Math.min(100, pct)}%` }}
                              />
                            </div>
                          </div>
                        ) : (
                          <span className="text-slate-500 font-mono text-[11px]">-</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );
};
