import { NotificationItem, Role } from '../types';

/**
 * Legacy demo/seed notification IDs from older builds that must never reappear
 * from stale localStorage caches.
 */
const LEGACY_SEED_NOTIFICATION_IDS = new Set(['notif-1', 'notif-2', 'notif-3']);

const MAX_STORED_NOTIFICATIONS = 100;
const DEFAULT_TASHKENT_TZ = 'Asia/Tashkent';

/**
 * Resolves the display timezone for 24-hour local timestamps.
 * Uses the user's device local timezone when available (e.g. Asia/Tashkent in Uzbekistan),
 * and falls back to Asia/Tashkent when the runtime reports UTC/GMT so raw UTC hours
 * are never shown as local time.
 */
export function resolveNotificationTimeZone(explicitTimeZone?: string): string {
  if (explicitTimeZone && explicitTimeZone.trim()) {
    return explicitTimeZone.trim();
  }
  try {
    const resolved = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (
      resolved &&
      resolved !== 'UTC' &&
      resolved !== 'Etc/UTC' &&
      resolved !== 'Etc/GMT' &&
      resolved !== 'GMT'
    ) {
      return resolved;
    }
  } catch {
    // Fall back to Asia/Tashkent
  }
  return DEFAULT_TASHKENT_TZ;
}

const pad2 = (value: number): string => String(value).padStart(2, '0');

function getZonedDateParts(
  date: Date,
  timeZone: string
): { dd: string; mm: string; yyyy: string; hh: string; min: string } {
  try {
    const formatter = new Intl.DateTimeFormat('en-GB', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
    const parts = formatter.formatToParts(date);
    const map: Record<string, string> = {};
    for (const part of parts) {
      if (part.type !== 'literal') {
        map[part.type] = part.value;
      }
    }
    const hourNum = Number(map.hour);
    const hh = Number.isFinite(hourNum) ? pad2(hourNum % 24) : pad2(date.getHours());
    return {
      dd: map.day || pad2(date.getDate()),
      mm: map.month || pad2(date.getMonth() + 1),
      yyyy: map.year || String(date.getFullYear()),
      hh,
      min: map.minute || pad2(date.getMinutes()),
    };
  } catch {
    return {
      dd: pad2(date.getDate()),
      mm: pad2(date.getMonth() + 1),
      yyyy: String(date.getFullYear()),
      hh: pad2(date.getHours()),
      min: pad2(date.getMinutes()),
    };
  }
}

/**
 * Checks whether an ISO timestamp string carries an explicit timezone offset or 'Z'.
 */
export function hasExplicitTimezone(raw: string): boolean {
  return /(?:Z|[+-]\d{2}:?\d{2})$/i.test(raw.trim());
}

/**
 * Parses a notification timestamp into epoch milliseconds for consistent newest-first sorting.
 */
export function parseNotificationTimestampMs(raw?: string): number {
  if (!raw || !raw.trim()) return 0;
  const trimmed = raw.trim();
  const parsed = new Date(trimmed);
  if (!Number.isNaN(parsed.getTime())) {
    return parsed.getTime();
  }
  // Support naive 'YYYY-MM-DD HH:MM' strings
  const naive = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/);
  if (naive) {
    const dt = new Date(
      Number(naive[1]),
      Number(naive[2]) - 1,
      Number(naive[3]),
      Number(naive[4]),
      Number(naive[5])
    );
    return Number.isNaN(dt.getTime()) ? 0 : dt.getTime();
  }
  return 0;
}

/**
 * Formats a notification ISO timestamp strictly in 24-hour local time ('HH:MM').
 */
export function formatNotificationTimeLocal(
  raw?: string | Date,
  explicitTimeZone?: string
): string {
  if (!raw) return '';
  if (raw instanceof Date) {
    if (Number.isNaN(raw.getTime())) return '';
    const tz = resolveNotificationTimeZone(explicitTimeZone);
    const { hh, min } = getZonedDateParts(raw, tz);
    return `${hh}:${min}`;
  }

  const trimmed = raw.trim();
  if (!trimmed) return '';

  // Full ISO timestamp with timezone (e.g. '2026-11-29T07:24:58.123Z' or '+05:00')
  if (hasExplicitTimezone(trimmed)) {
    const parsed = new Date(trimmed);
    if (!Number.isNaN(parsed.getTime())) {
      const tz = resolveNotificationTimeZone(explicitTimeZone);
      const { hh, min } = getZonedDateParts(parsed, tz);
      return `${hh}:${min}`;
    }
  }

  // Legacy naive local wall-clock string ('YYYY-MM-DD HH:MM' or 'YYYY-MM-DDTHH:MM')
  const naiveMatch = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/);
  if (naiveMatch) {
    return `${naiveMatch[4]}:${naiveMatch[5]}`;
  }

  // DD.MM.YYYY, HH:MM
  const dmyMatch = trimmed.match(/(\d{2}):(\d{2})/);
  if (dmyMatch) {
    return `${dmyMatch[1]}:${dmyMatch[2]}`;
  }

  return '';
}

/**
 * Formats a notification ISO timestamp strictly as 'DD.MM.YYYY, HH:MM' in 24-hour local time.
 */
export function formatNotificationDateTimeLocal(
  raw?: string | Date,
  explicitTimeZone?: string
): string {
  if (!raw) return '';
  if (raw instanceof Date) {
    if (Number.isNaN(raw.getTime())) return '';
    const tz = resolveNotificationTimeZone(explicitTimeZone);
    const { dd, mm, yyyy, hh, min } = getZonedDateParts(raw, tz);
    return `${dd}.${mm}.${yyyy}, ${hh}:${min}`;
  }

  const trimmed = raw.trim();
  if (!trimmed) return '';

  // Full ISO timestamp with timezone ('Z' or '+05:00') -> convert accurately to local 24h time
  if (hasExplicitTimezone(trimmed)) {
    const parsed = new Date(trimmed);
    if (!Number.isNaN(parsed.getTime())) {
      const tz = resolveNotificationTimeZone(explicitTimeZone);
      const { dd, mm, yyyy, hh, min } = getZonedDateParts(parsed, tz);
      return `${dd}.${mm}.${yyyy}, ${hh}:${min}`;
    }
  }

  // Local wall-clock string ('YYYY-MM-DD HH:MM' or 'YYYY-MM-DDTHH:MM')
  const isoLocalMatch = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/);
  if (isoLocalMatch) {
    const [, y, m, d, hh, min] = isoLocalMatch;
    if (hh && min) {
      return `${d}.${m}.${y}, ${hh}:${min}`;
    }
    return `${d}.${m}.${y}`;
  }

  const dmyMatch = trimmed.match(/^(\d{2})\.(\d{2})\.(\d{4})(?:[, ]+(\d{2}):(\d{2}))?/);
  if (dmyMatch) {
    const [, d, m, y, hh, min] = dmyMatch;
    if (hh && min) {
      return `${d}.${m}.${y}, ${hh}:${min}`;
    }
    return `${d}.${m}.${y}`;
  }

  const parsed = new Date(trimmed);
  if (!Number.isNaN(parsed.getTime())) {
    const tz = resolveNotificationTimeZone(explicitTimeZone);
    const { dd, mm, yyyy, hh, min } = getZonedDateParts(parsed, tz);
    return `${dd}.${mm}.${yyyy}, ${hh}:${min}`;
  }

  return trimmed;
}

/**
 * Computes a stable deduplication key for any notification item.
 */
export function getNotificationDedupeKey(item: NotificationItem): string {
  if (item.eventKey && item.eventKey.trim()) {
    return item.eventKey.trim();
  }
  return item.id.trim();
}

/**
 * Strips legacy fake/seed notifications and deduplicates by eventKey and id.
 */
export function sanitizeAndDedupeNotifications(
  list: NotificationItem[] | undefined | null
): NotificationItem[] {
  if (!Array.isArray(list) || list.length === 0) return [];

  const seenKeys = new Set<string>();
  const seenIds = new Set<string>();
  const cleaned: NotificationItem[] = [];

  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const id = typeof item.id === 'string' ? item.id.trim() : '';
    if (!id || LEGACY_SEED_NOTIFICATION_IDS.has(id)) continue;

    const dedupeKey = getNotificationDedupeKey(item);
    if (seenIds.has(id) || seenKeys.has(dedupeKey)) continue;

    seenIds.add(id);
    seenKeys.add(dedupeKey);
    cleaned.push({
      ...item,
      id,
      eventKey: dedupeKey,
      isRead: Boolean(item.isRead),
    });
  }

  // Keep newest-first ordering based on timestamp
  cleaned.sort(
    (a, b) => parseNotificationTimestampMs(b.date) - parseNotificationTimestampMs(a.date)
  );

  return cleaned.slice(0, MAX_STORED_NOTIFICATIONS);
}

/**
 * Appends a single real event notification if and only if no notification
 * with the same eventKey or id already exists.
 */
export function appendUniqueNotification(
  existing: NotificationItem[] | undefined | null,
  incoming: NotificationItem
): NotificationItem[] {
  const current = sanitizeAndDedupeNotifications(existing);
  const incomingKey = getNotificationDedupeKey(incoming);

  const alreadyExists = current.some(
    (n) => n.id === incoming.id || getNotificationDedupeKey(n) === incomingKey
  );
  if (alreadyExists) {
    return current;
  }

  return sanitizeAndDedupeNotifications([
    {
      ...incoming,
      eventKey: incomingKey,
      date: incoming.date || new Date().toISOString(),
      isRead: false,
    },
    ...current,
  ]);
}

/**
 * Filters notifications visible for the active user session.
 * - Students only see notifications targeting their own studentId.
 * - Owner / Manager / Staff see operational notifications.
 */
export function filterNotificationsForSession(
  notifications: NotificationItem[],
  role: Role,
  activeStudentId?: string
): NotificationItem[] {
  const clean = sanitizeAndDedupeNotifications(notifications);
  if (role === 'student') {
    if (!activeStudentId) return [];
    return clean.filter(
      (n) =>
        n.studentId === activeStudentId ||
        (n.recipientRole === 'student' && !n.studentId)
    );
  }
  return clean;
}

/**
 * Resolves localized title and message for a notification across UZ / RU / EN,
 * falling back cleanly to stored title/message strings for legacy entries.
 */
export function getNotificationDisplayText(
  item: NotificationItem,
  t: (key: string, params?: Record<string, string | number>) => string
): { title: string; message: string } {
  const title = item.titleKey ? t(item.titleKey, item.params) : item.title;
  const message = item.messageKey ? t(item.messageKey, item.params) : item.message;
  return { title, message };
}
