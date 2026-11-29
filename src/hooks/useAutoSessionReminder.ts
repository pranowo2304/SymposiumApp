import { useState, useEffect, useCallback, useRef } from 'react';
import { AutoSessionReminderConfig, Session, SymposiumInfo } from '../types';
import {
  normalizeAutoSessionReminder,
  parseSessionStartDateTime,
  renderWhatsAppReminderMessage,
} from '../utils/sessionAutoReminder';
import { playBroadcastChime } from '../utils/broadcastSound';

export interface ActiveSessionReminder {
  session: Session;
  message: string;
  senderName: string;
  minutesBefore: number;
  triggeredAt: string;
  isPreview?: boolean;
}

const NOTIFIED_STORAGE_KEY = 'simposium_auto_notified_sessions_v1';

function readNotifiedMap(): Record<string, number> {
  try {
    const raw = localStorage.getItem(NOTIFIED_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeNotifiedMap(map: Record<string, number>) {
  try {
    // Prune entries older than 7 days to keep storage tiny
    const cutoff = Date.now() - 7 * 24 * 60 * 60 * 1000;
    const pruned: Record<string, number> = {};
    Object.entries(map).forEach(([k, ts]) => {
      if (typeof ts === 'number' && ts > cutoff) {
        pruned[k] = ts;
      }
    });
    localStorage.setItem(NOTIFIED_STORAGE_KEY, JSON.stringify(pruned));
  } catch {
    // Ignore storage quota errors
  }
}

function formatNowClock(): string {
  const now = new Date();
  return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
}

async function sendNativeSystemNotification(
  senderName: string,
  plainMessage: string,
  tag: string
): Promise<void> {
  if (typeof window === 'undefined' || !('Notification' in window)) return;
  if (Notification.permission !== 'granted') return;

  const cleanBody = plainMessage.replace(/[*_]/g, '');
  const options: NotificationOptions = {
    body: cleanBody,
    icon: '/api/pwa/icon?size=192',
    badge: '/api/pwa/icon?size=192',
    tag,
    requireInteraction: false,
  };

  try {
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg && typeof reg.showNotification === 'function') {
        await reg.showNotification(senderName, options);
        return;
      }
    }
    new Notification(senderName, options);
  } catch {
    // Ignore OS notification errors on unsupported browsers
  }
}

export function useAutoSessionReminder({
  sessions,
  bookmarkedIds,
  eventInfo,
}: {
  sessions: Session[];
  bookmarkedIds: string[];
  eventInfo: SymposiumInfo;
}) {
  const [activeReminder, setActiveReminder] = useState<ActiveSessionReminder | null>(null);
  const [notificationPermission, setNotificationPermission] = useState<NotificationPermission>(() => {
    if (typeof window !== 'undefined' && 'Notification' in window) {
      return Notification.permission;
    }
    return 'default';
  });

  const config: AutoSessionReminderConfig = normalizeAutoSessionReminder(
    eventInfo?.autoSessionReminder
  );

  const latestRef = useRef({ sessions, bookmarkedIds, eventInfo, config });
  latestRef.current = { sessions, bookmarkedIds, eventInfo, config };

  const requestNotificationPermission = useCallback(async () => {
    if (typeof window === 'undefined' || !('Notification' in window)) {
      return 'denied' as NotificationPermission;
    }
    try {
      const result = await Notification.requestPermission();
      setNotificationPermission(result);
      return result;
    } catch {
      return Notification.permission;
    }
  }, []);

  const dismissReminder = useCallback(() => {
    setActiveReminder(null);
  }, []);

  const triggerPreviewReminder = useCallback(
    (session: Session, overrideConfig?: Partial<AutoSessionReminderConfig>) => {
      const effectiveConfig = normalizeAutoSessionReminder({
        ...latestRef.current.config,
        ...overrideConfig,
      });
      const message = renderWhatsAppReminderMessage(
        effectiveConfig.messageTemplate,
        session,
        latestRef.current.eventInfo,
        effectiveConfig.minutesBefore
      );
      if (effectiveConfig.sound) {
        playBroadcastChime('success');
      }
      setActiveReminder({
        session,
        message,
        senderName: effectiveConfig.senderName,
        minutesBefore: effectiveConfig.minutesBefore,
        triggeredAt: formatNowClock(),
        isPreview: true,
      });
      void sendNativeSystemNotification(
        effectiveConfig.senderName,
        message,
        `preview-session-${session.id}`
      );
    },
    []
  );

  // Automatic 15-second scheduler loop checking upcoming sessions
  useEffect(() => {
    const checkUpcomingSessions = () => {
      const {
        sessions: currentSessions,
        bookmarkedIds: currentBookmarks,
        eventInfo: currentInfo,
        config: currentConfig,
      } = latestRef.current;

      if (!currentConfig.enabled || currentSessions.length === 0) return;

      const now = Date.now();
      const targetSessions =
        currentConfig.scope === 'bookmarked'
          ? currentSessions.filter((s) => currentBookmarks.includes(s.id))
          : currentSessions;

      if (targetSessions.length === 0) return;

      const notifiedMap = readNotifiedMap();

      for (const session of targetSessions) {
        const startDate = parseSessionStartDateTime(session, currentInfo);
        if (!startDate) continue;

        const diffMs = startDate.getTime() - now;
        const diffMinutes = diffMs / 60000;

        // Fire when inside the configured pre-session window (e.g. 0 < diff <= 15 min)
        if (diffMinutes > 0 && diffMinutes <= currentConfig.minutesBefore) {
          const dedupeKey = `${session.id}_${startDate.toISOString().slice(0, 16)}`;
          if (notifiedMap[dedupeKey]) continue;

          notifiedMap[dedupeKey] = now;
          writeNotifiedMap(notifiedMap);

          const remainingRounded = Math.max(1, Math.ceil(diffMinutes));
          const message = renderWhatsAppReminderMessage(
            currentConfig.messageTemplate,
            session,
            currentInfo,
            remainingRounded
          );

          if (currentConfig.sound) {
            playBroadcastChime('success');
          }

          setActiveReminder({
            session,
            message,
            senderName: currentConfig.senderName,
            minutesBefore: remainingRounded,
            triggeredAt: formatNowClock(),
            isPreview: false,
          });

          void sendNativeSystemNotification(
            currentConfig.senderName,
            message,
            `auto-session-${dedupeKey}`
          );

          // Show one reminder toast at a time; next tick handles any other concurrent session
          break;
        }
      }
    };

    checkUpcomingSessions();
    const timer = window.setInterval(checkUpcomingSessions, 15_000);
    return () => window.clearInterval(timer);
  }, [config.enabled, config.minutesBefore, config.scope]);

  return {
    activeReminder,
    dismissReminder,
    triggerPreviewReminder,
    notificationPermission,
    requestNotificationPermission,
    autoReminderConfig: config,
  };
}
