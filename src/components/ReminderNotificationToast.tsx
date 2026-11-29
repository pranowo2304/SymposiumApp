import React from 'react';
import { Bell, CheckCheck, ChevronRight, Clock, MapPin, MessageCircle, X } from 'lucide-react';
import { Session, SymposiumInfo } from '../types';
import { ActiveSessionReminder } from '../hooks/useAutoSessionReminder';
import { parseWhatsAppInlineSegments } from '../utils/sessionAutoReminder';

interface ReminderNotificationToastProps {
  reminder: ActiveSessionReminder | null;
  eventInfo?: SymposiumInfo;
  onClose: () => void;
  onOpenSession: (session: Session) => void;
}

export const ReminderNotificationToast: React.FC<ReminderNotificationToastProps> = ({
  reminder,
  eventInfo,
  onClose,
  onOpenSession,
}) => {
  if (!reminder) return null;

  const { session, message, senderName, minutesBefore, triggeredAt, isPreview } = reminder;
  const lines = message.split('\n');

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-20 right-3 sm:bottom-5 sm:right-5 z-[95] max-w-sm w-[calc(100vw-1.5rem)] sm:w-[390px] rounded-2xl overflow-hidden shadow-2xl border border-emerald-500/50 bg-[#efeae2] animate-in slide-in-from-bottom-6 fade-in duration-300"
    >
      {/* WhatsApp-style Top Header Bar */}
      <div className="bg-[#075E54] text-white px-3.5 py-2.5 flex items-center justify-between gap-2.5">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-9 h-9 rounded-full bg-white flex items-center justify-center overflow-hidden shrink-0 ring-2 ring-emerald-300/60">
            {eventInfo?.logoUrl ? (
              <img
                src={eventInfo.logoUrl}
                alt="Logo Event"
                className="w-full h-full object-contain p-0.5"
              />
            ) : (
              <MessageCircle className="w-5 h-5 text-[#075E54]" />
            )}
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="text-xs font-extrabold text-white truncate">
                {senderName || 'Panitia Simposium'}
              </span>
              {isPreview && (
                <span className="px-1.5 py-0.5 rounded bg-amber-400 text-slate-950 text-[9px] font-black uppercase tracking-wider shrink-0">
                  Simulasi
                </span>
              )}
            </div>
            <div className="flex items-center gap-1.5 text-[10px] text-emerald-100 font-semibold">
              <Bell className="w-3 h-3 text-emerald-300" />
              <span>Pengingat Otomatis • {minutesBefore} menit sebelum sesi</span>
            </div>
          </div>
        </div>

        <button
          onClick={onClose}
          aria-label="Tutup notifikasi"
          className="w-7 h-7 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center text-white transition-colors shrink-0"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* WhatsApp-style Chat Bubble Body */}
      <div className="p-3 bg-[#efeae2]">
        <div className="bg-[#dcf8c6] text-slate-900 rounded-xl rounded-tl-xs px-3.5 py-2.5 shadow-sm border border-emerald-200/80">
          <div className="text-xs leading-relaxed space-y-0.5 break-words">
            {lines.map((line, lineIdx) => {
              if (!line.trim()) {
                return <div key={lineIdx} className="h-1.5" />;
              }
              const segments = parseWhatsAppInlineSegments(line);
              return (
                <p key={lineIdx} className="text-slate-800">
                  {segments.map((seg, segIdx) => {
                    if (seg.type === 'bold') {
                      return (
                        <strong key={segIdx} className="font-extrabold text-slate-950">
                          {seg.value}
                        </strong>
                      );
                    }
                    if (seg.type === 'italic') {
                      return (
                        <em key={segIdx} className="italic text-slate-700">
                          {seg.value}
                        </em>
                      );
                    }
                    return <React.Fragment key={segIdx}>{seg.value}</React.Fragment>;
                  })}
                </p>
              );
            })}
          </div>

          {/* WhatsApp Timestamp & Double Check Footer inside Bubble */}
          <div className="mt-2 pt-1.5 border-t border-emerald-600/15 flex items-center justify-between gap-2 text-[10px] text-emerald-900/75 font-semibold">
            <div className="flex items-center gap-2 min-w-0 truncate">
              <span className="inline-flex items-center gap-1 truncate">
                <Clock className="w-3 h-3 text-emerald-700 shrink-0" />
                {session.startTime}
              </span>
              <span className="inline-flex items-center gap-1 truncate">
                <MapPin className="w-3 h-3 text-emerald-700 shrink-0" />
                {session.room}
              </span>
            </div>
            <span className="inline-flex items-center gap-1 shrink-0 font-bold text-emerald-800">
              {triggeredAt}
              <CheckCheck className="w-3.5 h-3.5 text-sky-600" />
            </span>
          </div>
        </div>

        {/* Action Buttons */}
        <div className="mt-2.5 flex items-center justify-between gap-2">
          <button
            onClick={onClose}
            className="px-3 py-1.5 rounded-lg text-[11px] font-bold text-slate-600 hover:text-slate-900 hover:bg-black/5 transition-colors"
          >
            Tutup
          </button>
          <button
            onClick={() => {
              onClose();
              onOpenSession(session);
            }}
            className="px-3.5 py-1.5 bg-[#075E54] hover:bg-[#064e46] text-white rounded-lg text-xs font-extrabold transition-colors shadow-sm flex items-center gap-1"
          >
            <span>Lihat Detail Sesi</span>
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
};
