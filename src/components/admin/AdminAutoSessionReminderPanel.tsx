import React, { useState, useEffect, useMemo } from 'react';
import {
  Bell,
  BellRing,
  Check,
  CheckCheck,
  Clock,
  Copy,
  ExternalLink,
  Info,
  MapPin,
  MessageCircle,
  Play,
  Save,
  Sparkles,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { AutoSessionReminderConfig, Session, SymposiumInfo } from '../../types';
import {
  TEMPLATE_VARIABLES,
  WHATSAPP_REMINDER_PRESETS,
  buildWhatsAppShareUrl,
  computeTriggerTimeString,
  normalizeAutoSessionReminder,
  parseWhatsAppInlineSegments,
  renderWhatsAppReminderMessage,
} from '../../utils/sessionAutoReminder';
import { sortSessionsChronologically } from '../../utils/sessionSorting';
import { playBroadcastChime } from '../../utils/broadcastSound';

interface AdminAutoSessionReminderPanelProps {
  eventInfo: SymposiumInfo;
  sessions: Session[];
  onSaveEventInfo: (info: SymposiumInfo) => void;
  onPreviewSessionReminder?: (
    session: Session,
    overrideConfig?: Partial<AutoSessionReminderConfig>
  ) => void;
  onShowToast: (msg: string) => void;
}

const MINUTE_PRESETS = [5, 10, 15, 20, 30];

export const AdminAutoSessionReminderPanel: React.FC<AdminAutoSessionReminderPanelProps> = ({
  eventInfo,
  sessions,
  onSaveEventInfo,
  onPreviewSessionReminder,
  onShowToast,
}) => {
  const savedConfig = useMemo(
    () => normalizeAutoSessionReminder(eventInfo?.autoSessionReminder),
    [eventInfo?.autoSessionReminder]
  );

  const [draft, setDraft] = useState<AutoSessionReminderConfig>(savedConfig);
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [notifPermission, setNotifPermission] = useState<NotificationPermission>(() =>
    typeof window !== 'undefined' && 'Notification' in window
      ? Notification.permission
      : 'default'
  );

  useEffect(() => {
    if (!hasUnsavedChanges) {
      setDraft(savedConfig);
    }
  }, [savedConfig, hasUnsavedChanges]);

  const sortedSessions = useMemo(
    () => sortSessionsChronologically(sessions || []),
    [sessions]
  );

  const [previewSessionId, setPreviewSessionId] = useState<string>('');

  const previewSession: Session | null = useMemo(() => {
    if (sortedSessions.length === 0) return null;
    if (previewSessionId) {
      const found = sortedSessions.find((s) => s.id === previewSessionId);
      if (found) return found;
    }
    return sortedSessions[0];
  }, [sortedSessions, previewSessionId]);

  const updateDraft = <K extends keyof AutoSessionReminderConfig>(
    key: K,
    value: AutoSessionReminderConfig[K]
  ) => {
    setDraft((prev) => ({ ...prev, [key]: value }));
    setHasUnsavedChanges(true);
  };

  const handleToggleEnabled = () => {
    const nextEnabled = !draft.enabled;
    const nextConfig: AutoSessionReminderConfig = {
      ...draft,
      enabled: nextEnabled,
    };
    setDraft(nextConfig);
    onSaveEventInfo({
      ...eventInfo,
      autoSessionReminder: normalizeAutoSessionReminder(nextConfig),
    });
    setHasUnsavedChanges(false);
    onShowToast(
      nextEnabled
        ? `Notifikasi otomatis H-${nextConfig.minutesBefore} menit DIAKTIFKAN untuk seluruh peserta.`
        : 'Notifikasi otomatis sesi DINONAKTIFKAN.'
    );
  };

  const handleSave = () => {
    const normalized = normalizeAutoSessionReminder(draft);
    setDraft(normalized);
    onSaveEventInfo({
      ...eventInfo,
      autoSessionReminder: normalized,
    });
    setHasUnsavedChanges(false);
    onShowToast(
      `Pengaturan notifikasi otomatis (H-${normalized.minutesBefore} menit) & template WA berhasil disimpan ke Cloud!`
    );
  };

  const handleInsertToken = (token: string) => {
    updateDraft(
      'messageTemplate',
      draft.messageTemplate ? `${draft.messageTemplate}${draft.messageTemplate.endsWith(' ') || draft.messageTemplate.endsWith('\n') ? '' : ' '}${token}` : token
    );
  };

  const handleCopyText = async (text: string, key: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      onShowToast('Teks template WhatsApp berhasil disalin!');
      window.setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      onShowToast('Gagal menyalin teks ke clipboard.');
    }
  };

  const handleRequestBrowserPermission = async () => {
    if (typeof window === 'undefined' || !('Notification' in window)) {
      onShowToast('Browser perangkat ini tidak mendukung notifikasi sistem.');
      return;
    }
    try {
      const perm = await Notification.requestPermission();
      setNotifPermission(perm);
      if (perm === 'granted') {
        onShowToast('Izin notifikasi sistem HP/browser berhasil diaktifkan!');
      } else {
        onShowToast('Izin notifikasi belum disetujui pada browser ini.');
      }
    } catch {
      onShowToast('Gagal meminta izin notifikasi.');
    }
  };

  const fallbackSampleSession: Session = useMemo(
    () => ({
      id: 'sample-session',
      day: 'Hari I',
      date: eventInfo?.dates?.day1 || 'Minggu, 29 November 2026',
      startTime: '08:30',
      endTime: '10:00',
      timeString: '08:30 - 10:00 WIB',
      title: 'Plenary Keynote Session: Update Klinis Hewan Kecil',
      category: 'Plenary',
      type: 'Plenary Session',
      room: 'Grand Ballroom',
      floor: 'Lantai 1',
      speakers: [
        {
          id: 'sp-sample',
          name: 'Prof. Dr. drh. Narasumber Utama',
          title: 'Keynote Speaker',
          institution: 'ADHPHKI',
          photoUrl: '',
          bio: '',
          specialty: 'Veteriner',
        },
      ],
      abstract: { background: '', clinicalUpdates: [], conclusion: '' },
      keyTakeaways: [],
    }),
    [eventInfo?.dates?.day1]
  );

  const activeSampleSession = previewSession || fallbackSampleSession;
  const renderedPreviewText = useMemo(
    () =>
      renderWhatsAppReminderMessage(
        draft.messageTemplate,
        activeSampleSession,
        eventInfo,
        draft.minutesBefore
      ),
    [draft.messageTemplate, activeSampleSession, eventInfo, draft.minutesBefore]
  );

  const nowClock = useMemo(() => {
    const d = new Date();
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }, [renderedPreviewText]);

  return (
    <div className="space-y-6 animate-in fade-in duration-200">
      {/* Status & Master Switch Card */}
      <div className="bg-gradient-to-r from-emerald-950 via-teal-950 to-slate-900 border border-emerald-700/50 rounded-2xl p-5 text-white shadow-xl">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-start gap-3.5">
            <div className="w-12 h-12 rounded-2xl bg-[#25D366] text-slate-950 flex items-center justify-center shrink-0 shadow-md">
              <MessageCircle className="w-6 h-6" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="px-2 py-0.5 rounded bg-[#25D366] text-slate-950 text-[10px] font-black uppercase tracking-wider">
                  OTOMATIS H-{draft.minutesBefore} MENIT
                </span>
                <span className="text-xs text-emerald-200 font-semibold">
                  Template Gaya Pesan WhatsApp
                </span>
              </div>
              <h2 className="text-lg sm:text-xl font-black text-white mt-1">
                Pengingat Sesi Otomatis ke Peserta
              </h2>
              <p className="text-xs text-emerald-100/80 max-w-2xl mt-0.5 leading-relaxed">
                Sistem otomatis memantau jadwal acara dan memunculkan notifikasi gaya WhatsApp beserta nada pengingat tepat <strong>{draft.minutesBefore} menit sebelum setiap sesi dimulai</strong> di perangkat peserta.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0 bg-slate-950/60 border border-emerald-500/30 px-4 py-3 rounded-xl">
            <div className="text-right">
              <div className="text-[10px] font-bold uppercase tracking-wider text-emerald-300">
                Status Otomatis
              </div>
              <div
                className={`text-xs font-black ${
                  draft.enabled ? 'text-[#25D366]' : 'text-slate-400'
                }`}
              >
                {draft.enabled ? 'AKTIF UNTUK PESERTA' : 'NONAKTIF'}
              </div>
            </div>
            <button
              type="button"
              onClick={handleToggleEnabled}
              aria-pressed={draft.enabled}
              className={`relative w-14 h-8 rounded-full transition-colors cursor-pointer ${
                draft.enabled ? 'bg-[#25D366]' : 'bg-slate-700'
              }`}
            >
              <span
                className={`absolute top-1 left-1 w-6 h-6 rounded-full bg-white shadow-md transition-transform ${
                  draft.enabled ? 'translate-x-6' : 'translate-x-0'
                }`}
              />
            </button>
          </div>
        </div>
      </div>

      {/* Main 2-Column Workspace: Editor (Left) + Live WhatsApp Preview (Right) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left: Configuration & WhatsApp Template Editor */}
        <div className="lg:col-span-7 bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-5 text-white">
          <div className="flex items-center justify-between border-b border-slate-800 pb-3">
            <h3 className="text-sm font-black flex items-center gap-2">
              <BellRing className="w-4 h-4 text-[#25D366]" />
              <span>Pengaturan Pemicu & Template Gaya WA</span>
            </h3>
            {hasUnsavedChanges && (
              <span className="text-[11px] font-bold text-amber-400">
                Perubahan belum disimpan
              </span>
            )}
          </div>

          {/* Timing & Scope */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-2">
              <label className="text-xs font-bold text-slate-300 block">
                Waktu Notifikasi Sebelum Sesi
              </label>
              <div className="flex flex-wrap gap-1.5">
                {MINUTE_PRESETS.map((mins) => (
                  <button
                    key={mins}
                    type="button"
                    onClick={() => updateDraft('minutesBefore', mins)}
                    className={`px-2.5 py-1.5 rounded-lg text-xs font-bold border transition-all cursor-pointer ${
                      draft.minutesBefore === mins
                        ? 'bg-[#25D366] text-slate-950 border-[#25D366]'
                        : 'bg-slate-950 text-slate-300 border-slate-700 hover:border-slate-500'
                    }`}
                  >
                    {mins} mnt
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-2 pt-1">
                <input
                  type="number"
                  min={1}
                  max={120}
                  value={draft.minutesBefore}
                  onChange={(e) =>
                    updateDraft(
                      'minutesBefore',
                      Math.max(1, Math.min(120, Number(e.target.value) || 15))
                    )
                  }
                  className="w-20 bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs font-bold text-white focus:border-emerald-500 outline-none"
                />
                <span className="text-[11px] text-slate-400">
                  menit sebelum jam mulai sesi
                </span>
              </div>
            </div>

            <div className="space-y-2">
              <label className="text-xs font-bold text-slate-300 block">
                Cakupan Sesi Otomatis
              </label>
              <div className="grid grid-cols-1 gap-2">
                <button
                  type="button"
                  onClick={() => updateDraft('scope', 'all')}
                  className={`text-left px-3 py-2 rounded-xl border text-xs transition-all cursor-pointer ${
                    draft.scope === 'all'
                      ? 'bg-emerald-950/60 border-emerald-500 text-emerald-200'
                      : 'bg-slate-950 border-slate-800 text-slate-400 hover:border-slate-700'
                  }`}
                >
                  <div className="font-extrabold">Semua Sesi Jadwal ({sortedSessions.length})</div>
                  <div className="text-[10px] opacity-80">
                    Otomatis mengingatkan seluruh peserta untuk setiap sesi.
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => updateDraft('scope', 'bookmarked')}
                  className={`text-left px-3 py-2 rounded-xl border text-xs transition-all cursor-pointer ${
                    draft.scope === 'bookmarked'
                      ? 'bg-emerald-950/60 border-emerald-500 text-emerald-200'
                      : 'bg-slate-950 border-slate-800 text-slate-400 hover:border-slate-700'
                  }`}
                >
                  <div className="font-extrabold">Hanya Sesi di Jadwal Saya</div>
                  <div className="text-[10px] opacity-80">
                    Hanya sesi yang ditandai (bookmark) oleh peserta.
                  </div>
                </button>
              </div>
            </div>
          </div>

          {/* Sender Name & Sound */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="text-xs font-bold text-slate-300 block mb-1.5">
                Nama Pengirim (Header Gaya WA)
              </label>
              <input
                type="text"
                maxLength={120}
                value={draft.senderName}
                onChange={(e) => updateDraft('senderName', e.target.value)}
                placeholder="Panitia MUNAS 5 ADHPHKI 2026"
                className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white focus:border-emerald-500 outline-none"
              />
            </div>

            <div>
              <label className="text-xs font-bold text-slate-300 block mb-1.5">
                Nada Notifikasi & Izin Sistem
              </label>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => updateDraft('sound', !draft.sound)}
                  className={`flex-1 px-3 py-2 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                    draft.sound
                      ? 'bg-emerald-950/50 border-emerald-500/60 text-emerald-300'
                      : 'bg-slate-950 border-slate-700 text-slate-400'
                  }`}
                >
                  {draft.sound ? (
                    <Volume2 className="w-3.5 h-3.5" />
                  ) : (
                    <VolumeX className="w-3.5 h-3.5" />
                  )}
                  <span>{draft.sound ? 'Suara Aktif' : 'Senyap'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    playBroadcastChime('success');
                    onShowToast('Memutar nada pengingat sesi...');
                  }}
                  className="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold transition-colors cursor-pointer"
                >
                  Tes Nada
                </button>
              </div>
            </div>
          </div>

          {/* Preset Templates */}
          <div className="space-y-2">
            <label className="text-xs font-bold text-slate-300 flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5 text-amber-400" />
              <span>Pilih Preset Template Gaya WhatsApp:</span>
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              {WHATSAPP_REMINDER_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => {
                    updateDraft('messageTemplate', preset.template);
                    onShowToast(`Template "${preset.label}" diterapkan.`);
                  }}
                  className="text-left p-2.5 rounded-xl bg-slate-950 border border-slate-800 hover:border-emerald-500/60 transition-colors cursor-pointer"
                >
                  <div className="text-xs font-extrabold text-emerald-300">
                    {preset.label}
                  </div>
                  <div className="text-[10px] text-slate-400 mt-0.5 line-clamp-2">
                    {preset.description}
                  </div>
                </button>
              ))}
            </div>
          </div>

          {/* Template Textarea + Clickable Variables */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-xs font-bold text-slate-300">
                Isi Template Pesan (Mendukung <code className="text-emerald-300">*tebal*</code> &{' '}
                <code className="text-emerald-300">_miring_</code> ala WA)
              </label>
              <span className="text-[10px] text-slate-500">
                {draft.messageTemplate.length}/1500
              </span>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {TEMPLATE_VARIABLES.map((v) => (
                <button
                  key={v.token}
                  type="button"
                  onClick={() => handleInsertToken(v.token)}
                  title={`${v.label} (contoh: ${v.example})`}
                  className="px-2 py-1 rounded-md bg-slate-800 hover:bg-emerald-900/60 border border-slate-700 hover:border-emerald-500/60 text-[11px] font-mono font-bold text-emerald-300 transition-colors cursor-pointer"
                >
                  + {v.token}
                </button>
              ))}
            </div>

            <textarea
              rows={8}
              maxLength={1500}
              value={draft.messageTemplate}
              onChange={(e) => updateDraft('messageTemplate', e.target.value)}
              className="w-full bg-slate-950 border border-slate-700 rounded-xl p-3 text-xs font-mono leading-relaxed text-slate-100 focus:border-emerald-500 outline-none resize-y"
              placeholder="Tulis template pesan notifikasi gaya WhatsApp..."
            />
          </div>

          {/* Save Button */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-800">
            {notifPermission !== 'granted' ? (
              <button
                type="button"
                onClick={handleRequestBrowserPermission}
                className="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-bold text-slate-200 flex items-center gap-1.5 cursor-pointer"
              >
                <Bell className="w-3.5 h-3.5 text-amber-400" />
                <span>Izinkan Notifikasi Browser/HP</span>
              </button>
            ) : (
              <span className="text-xs font-bold text-emerald-400 flex items-center gap-1.5">
                <Check className="w-4 h-4" />
                Izin Notifikasi Sistem Aktif
              </span>
            )}

            <button
              type="button"
              onClick={handleSave}
              className="px-5 py-2.5 rounded-xl bg-[#25D366] hover:bg-[#1ebe5d] text-slate-950 font-black text-xs shadow-lg shadow-emerald-600/20 flex items-center gap-2 transition-all cursor-pointer"
            >
              <Save className="w-4 h-4" />
              <span>Simpan Pengaturan Otomatis</span>
            </button>
          </div>
        </div>

        {/* Right: Live WhatsApp Preview & Quick Test */}
        <div className="lg:col-span-5 space-y-4">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-4 text-white">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-black flex items-center gap-2">
                <MessageCircle className="w-4 h-4 text-[#25D366]" />
                <span>Pratinjau Live Gaya WhatsApp</span>
              </h3>
              <span className="text-[10px] font-bold text-emerald-300 bg-emerald-950 px-2 py-0.5 rounded border border-emerald-700/50">
                Real-Time
              </span>
            </div>

            {sortedSessions.length > 0 && (
              <div>
                <label className="text-[11px] font-bold text-slate-400 block mb-1">
                  Pilih Sesi untuk Pratinjau:
                </label>
                <select
                  value={activeSampleSession.id}
                  onChange={(e) => setPreviewSessionId(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white focus:border-emerald-500 outline-none"
                >
                  {sortedSessions.slice(0, 40).map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.day} • {s.startTime} — {s.title.slice(0, 52)}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {/* Authentic WhatsApp Bubble Mockup */}
            <div className="rounded-2xl overflow-hidden border border-slate-700 shadow-lg bg-[#efeae2]">
              <div className="bg-[#075E54] text-white px-3.5 py-2.5 flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-full bg-white flex items-center justify-center overflow-hidden shrink-0">
                  {eventInfo?.logoUrl ? (
                    <img
                      src={eventInfo.logoUrl}
                      alt="Logo"
                      className="w-full h-full object-contain p-0.5"
                    />
                  ) : (
                    <MessageCircle className="w-5 h-5 text-[#075E54]" />
                  )}
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-extrabold truncate">
                    {draft.senderName || 'Panitia Simposium'}
                  </div>
                  <div className="text-[10px] text-emerald-100">
                    Otomatis • Pukul {computeTriggerTimeString(activeSampleSession.startTime, draft.minutesBefore)} WIB (H-{draft.minutesBefore}m)
                  </div>
                </div>
              </div>

              <div className="p-3.5">
                <div className="bg-[#dcf8c6] text-slate-900 rounded-xl rounded-tl-xs px-3.5 py-2.5 shadow-sm border border-emerald-200/80">
                  <div className="text-xs leading-relaxed space-y-0.5 break-words">
                    {renderedPreviewText.split('\n').map((line, idx) => {
                      if (!line.trim()) return <div key={idx} className="h-1.5" />;
                      const segs = parseWhatsAppInlineSegments(line);
                      return (
                        <p key={idx} className="text-slate-800">
                          {segs.map((seg, sIdx) =>
                            seg.type === 'bold' ? (
                              <strong key={sIdx} className="font-extrabold text-slate-950">
                                {seg.value}
                              </strong>
                            ) : seg.type === 'italic' ? (
                              <em key={sIdx} className="italic text-slate-700">
                                {seg.value}
                              </em>
                            ) : (
                              <React.Fragment key={sIdx}>{seg.value}</React.Fragment>
                            )
                          )}
                        </p>
                      );
                    })}
                  </div>
                  <div className="mt-2 pt-1.5 border-t border-emerald-600/15 flex items-center justify-between text-[10px] text-emerald-900/75 font-semibold">
                    <span className="inline-flex items-center gap-1 truncate">
                      <MapPin className="w-3 h-3 text-emerald-700 shrink-0" />
                      {activeSampleSession.room}
                    </span>
                    <span className="inline-flex items-center gap-1 shrink-0 font-bold text-emerald-800">
                      {nowClock}
                      <CheckCheck className="w-3.5 h-3.5 text-sky-600" />
                    </span>
                  </div>
                </div>
              </div>
            </div>

            {/* Test & Share Actions */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {onPreviewSessionReminder && (
                <button
                  type="button"
                  onClick={() => onPreviewSessionReminder(activeSampleSession, draft)}
                  className="sm:col-span-2 px-4 py-2.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-black text-xs flex items-center justify-center gap-2 transition-colors cursor-pointer"
                >
                  <Play className="w-3.5 h-3.5 fill-current" />
                  <span>Uji Pop-up Notifikasi di Layar Sekarang</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => handleCopyText(renderedPreviewText, 'preview')}
                className="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
              >
                {copiedKey === 'preview' ? (
                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                <span>{copiedKey === 'preview' ? 'Tersalin!' : 'Salin Teks WA'}</span>
              </button>

              <a
                href={buildWhatsAppShareUrl(renderedPreviewText)}
                target="_blank"
                rel="noopener noreferrer"
                className="px-3 py-2 rounded-xl bg-[#075E54] hover:bg-[#0a7568] text-white text-xs font-bold flex items-center justify-center gap-1.5 transition-colors"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>Kirim ke Grup WA</span>
              </a>
            </div>
          </div>

          {/* Honest Architecture Note */}
          <div className="bg-slate-900/90 border border-slate-800 rounded-2xl p-4 text-xs text-slate-300 space-y-1.5">
            <div className="font-extrabold text-emerald-300 flex items-center gap-1.5">
              <Info className="w-4 h-4 shrink-0" />
              <span>Cara Kerja Pengingat Otomatis:</span>
            </div>
            <p className="text-[11px] leading-relaxed text-slate-400">
              Saat status <strong>Aktif</strong>, aplikasi peserta otomatis memunculkan notifikasi gaya WhatsApp + nada pengingat (serta notifikasi sistem HP bila diizinkan) tepat{' '}
              <strong>{draft.minutesBefore} menit sebelum tiap sesi dimulai</strong>. Untuk kirim langsung ke grup WhatsApp peserta, klik tombol <strong>Kirim ke Grup WA</strong> di atas atau pada daftar jadwal di bawah.
            </p>
          </div>
        </div>
      </div>

      {/* Scheduled Sessions Auto-Trigger Queue */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 text-white space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-800 pb-3">
          <div>
            <h3 className="text-sm font-black flex items-center gap-2">
              <Clock className="w-4 h-4 text-amber-400" />
              <span>
                Antrean Jadwal Pengingat Otomatis (H-{draft.minutesBefore} Menit)
              </span>
            </h3>
            <p className="text-[11px] text-slate-400 mt-0.5">
              Menampilkan jam pemicu otomatis untuk setiap sesi yang terdaftar di jadwal acara ({sortedSessions.length} sesi).
            </p>
          </div>
        </div>

        {sortedSessions.length === 0 ? (
          <div className="text-center py-8 text-xs text-slate-500">
            Belum ada sesi jadwal yang terdaftar.
          </div>
        ) : (
          <div className="max-h-80 overflow-y-auto divide-y divide-slate-800/80 pr-1">
            {sortedSessions.map((session) => {
              const triggerClock = computeTriggerTimeString(
                session.startTime,
                draft.minutesBefore
              );
              const rendered = renderWhatsAppReminderMessage(
                draft.messageTemplate,
                session,
                eventInfo,
                draft.minutesBefore
              );
              return (
                <div
                  key={session.id}
                  className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-bold">
                      <span className="px-2 py-0.5 rounded bg-slate-800 text-slate-300">
                        {session.day}
                      </span>
                      <span className="px-2 py-0.5 rounded bg-emerald-950 text-[#25D366] border border-emerald-700/50">
                        Notif: {triggerClock}
                      </span>
                      <span className="text-slate-400">
                        Mulai {session.startTime} • {session.room}
                      </span>
                    </div>
                    <div className="text-xs font-extrabold text-white mt-1 truncate">
                      {session.title}
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {onPreviewSessionReminder && (
                      <button
                        type="button"
                        onClick={() => onPreviewSessionReminder(session, draft)}
                        className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-amber-400 hover:text-slate-950 text-slate-200 text-[11px] font-bold transition-colors cursor-pointer"
                      >
                        Uji
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => handleCopyText(rendered, session.id)}
                      className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] font-bold transition-colors cursor-pointer"
                    >
                      {copiedKey === session.id ? 'Disalin' : 'Salin'}
                    </button>
                    <a
                      href={buildWhatsAppShareUrl(rendered)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-2.5 py-1.5 rounded-lg bg-[#075E54] hover:bg-[#0a7568] text-white text-[11px] font-bold transition-colors"
                    >
                      WA
                    </a>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
