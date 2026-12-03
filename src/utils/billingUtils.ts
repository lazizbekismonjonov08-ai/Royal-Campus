import {
  Application,
  BillingEntryStatus,
  BillingPaymentMethod,
  Contract,
  DormSettings,
  MonthlyBillingEntry,
  Payment,
  Room,
  ROOM_TYPE_CAPACITY,
  RoomType,
  Student,
  StudentBillingLedger,
} from '../types';
import { Language } from '../i18n/types';
import { normalizePhoneKey } from './authCrypto';

export interface AcademicMonthMeta {
  period: string;
  uz: string;
  uzCyrl: string;
  ru: string;
  en: string;
}

export const ACADEMIC_BILLING_MONTHS: AcademicMonthMeta[] = [
  { period: '2026-09', uz: '2026-yil sentyabr', uzCyrl: '2026 йил сентябрь', ru: 'Сентябрь 2026', en: 'September 2026' },
  { period: '2026-10', uz: '2026-yil oktyabr', uzCyrl: '2026 йил октябрь', ru: 'Октябрь 2026', en: 'October 2026' },
  { period: '2026-11', uz: '2026-yil noyabr', uzCyrl: '2026 йил ноябрь', ru: 'Ноябрь 2026', en: 'November 2026' },
  { period: '2026-12', uz: '2026-yil dekabr', uzCyrl: '2026 йил декабрь', ru: 'Декабрь 2026', en: 'December 2026' },
  { period: '2027-01', uz: '2027-yil yanvar', uzCyrl: '2027 йил январь', ru: 'Январь 2027', en: 'January 2027' },
  { period: '2027-02', uz: '2027-yil fevral', uzCyrl: '2027 йил февраль', ru: 'Февраль 2027', en: 'February 2027' },
  { period: '2027-03', uz: '2027-yil mart', uzCyrl: '2027 йил март', ru: 'Март 2027', en: 'March 2027' },
  { period: '2027-04', uz: '2027-yil aprel', uzCyrl: '2027 йил апрель', ru: 'Апрель 2027', en: 'April 2027' },
  { period: '2027-05', uz: '2027-yil may', uzCyrl: '2027 йил май', ru: 'Май 2027', en: 'May 2027' },
  { period: '2027-06', uz: '2027-yil iyun', uzCyrl: '2027 йил июнь', ru: 'Июнь 2027', en: 'June 2027' },
  { period: '2027-07', uz: '2027-yil iyul', uzCyrl: '2027 йил июль', ru: 'Июль 2027', en: 'July 2027' },
  { period: '2027-08', uz: '2027-yil avgust', uzCyrl: '2027 йил август', ru: 'Август 2027', en: 'August 2027' },
];

export const safeAmount = (value: unknown, fallback = 0): number => {
  const normalized =
    typeof value === 'string' ? value.replace(/[\s\u00A0_]/g, '') : value;
  const num = typeof normalized === 'number' ? normalized : Number(normalized);
  if (!Number.isFinite(num) || num < 0) return fallback;
  return Math.round(num);
};

/**
 * Strips all non-digit characters and leading zeros from a user-entered currency string.
 * Returns "" when empty or zero so inputs can be fully cleared and show a gray placeholder="0"
 * instead of forcing "0" and causing leading-zero typing bugs like "01000000".
 */
export function sanitizeAmountDigits(raw: string | number | null | undefined): string {
  if (raw === null || raw === undefined) return '';
  const digits = String(raw).replace(/\D/g, '');
  if (!digits) return '';
  return digits.replace(/^0+/, '');
}

/**
 * Formats a clean digit string or number with space thousands separators (e.g. "1000000" -> "1 000 000").
 * Returns "" for empty or zero values so the input stays blank with placeholder="0".
 */
export function formatAmountDigits(raw: string | number | null | undefined): string {
  const clean = sanitizeAmountDigits(raw);
  if (!clean) return '';
  return clean.replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
}

/**
 * Parses a raw or space-formatted currency input string into a non-negative integer amount.
 */
export function parseAmountDigits(raw: string | number | null | undefined): number {
  const clean = sanitizeAmountDigits(raw);
  if (!clean) return 0;
  const num = Number(clean);
  return Number.isFinite(num) && num > 0 ? Math.round(num) : 0;
}

export function isValidBillingPeriod(period?: string): boolean {
  return Boolean(period && /^\d{4}-\d{2}$/.test(period.trim()));
}

export function isValidIsoDate(val?: string): boolean {
  return Boolean(val && /^\d{4}-\d{2}-\d{2}$/.test(val.trim()));
}

export function isMonthlyPaymentRecord(p?: Pick<Payment, 'periodMonth' | 'status'>): boolean {
  return Boolean(p && isValidBillingPeriod(p.periodMonth));
}

export function normalizeBillingMethod(
  method?: string
): BillingPaymentMethod | undefined {
  if (!method) return undefined;
  if (method === 'cash') return 'cash';
  if (method === 'card') return 'card';
  if (method === 'click') return 'click';
  if (method === 'payme') return 'payme';
  if (method === 'bank_transfer') return 'bank_transfer';
  if (method === 'click_payme') return 'click_payme';
  return 'cash';
}

export function normalizeSelectableMethod(
  method?: string
): 'cash' | 'card' | 'click' | 'payme' | 'bank_transfer' {
  if (method === 'cash') return 'cash';
  if (method === 'card') return 'card';
  if (method === 'click' || method === 'click_payme') return 'click';
  if (method === 'payme') return 'payme';
  if (method === 'bank_transfer') return 'bank_transfer';
  return 'cash';
}

export function formatMethodLabel(
  method: string | undefined,
  lang: Language | 'uzCyrl'
): string {
  const norm = normalizeBillingMethod(method);
  if (!norm) return '';
  if (norm === 'cash') {
    if (lang === 'ru') return 'Наличные';
    if (lang === 'en') return 'Cash';
    if (lang === 'uzCyrl') return 'Нақд';
    return 'Naqd';
  }
  if (norm === 'card') {
    if (lang === 'ru') return 'Карта';
    if (lang === 'en') return 'Card';
    if (lang === 'uzCyrl') return 'Карта';
    return 'Karta';
  }
  if (norm === 'click') {
    return 'Click';
  }
  if (norm === 'payme') {
    return 'Payme';
  }
  if (norm === 'bank_transfer') {
    if (lang === 'ru') return 'Перевод';
    if (lang === 'en') return 'Bank Transfer';
    if (lang === 'uzCyrl') return 'Банк ўтказмаси';
    return 'Bank o‘tkazmasi';
  }
  return 'Click / Payme';
}

const pad2 = (n: number): string => String(n).padStart(2, '0');

export function getCurrentLocalDateStr(): string {
  const now = new Date();
  return `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`;
}

export function getCurrentLocalTimeStr(): string {
  const now = new Date();
  return `${pad2(now.getHours())}:${pad2(now.getMinutes())}`;
}

export function getCurrentLocalDateTime(): string {
  return `${getCurrentLocalDateStr()}T${getCurrentLocalTimeStr()}`;
}

export function extractDatePart(val?: string): string {
  if (!val) return '';
  const match = val.trim().match(/^(\d{4}-\d{2}-\d{2})/);
  return match ? match[1] : val.split(/[T ]/)[0] || '';
}

export function extractTimePart(val?: string, fallbackTime?: string): string {
  if (val) {
    const match = val.trim().match(/^\d{4}-\d{2}-\d{2}[T ](\d{2}:\d{2})/);
    if (match) return match[1];
  }
  if (fallbackTime && /^\d{2}:\d{2}/.test(fallbackTime.trim())) {
    return fallbackTime.trim().slice(0, 5);
  }
  return '';
}

export function ensureDateTimeValue(val?: string, fallbackTime?: string): string {
  if (!val || !val.trim()) return getCurrentLocalDateTime();
  const datePart = extractDatePart(val);
  if (!datePart) return getCurrentLocalDateTime();
  const timePart = extractTimePart(val, fallbackTime) || getCurrentLocalTimeStr();
  return `${datePart}T${timePart}`;
}

export function toDateTimeLocalInputValue(val?: string, fallbackTime?: string): string {
  if (!val || !val.trim()) return '';
  const datePart = extractDatePart(val);
  if (!datePart) return '';
  const timePart = extractTimePart(val, fallbackTime) || '09:00';
  return `${datePart}T${timePart}`;
}

/**
 * Adds a fixed number of calendar days (default 30) to a YYYY-MM-DD or YYYY-MM-DDTHH:mm string
 * using local date arithmetic without timezone drift.
 * Example: addDaysToDateStr('2026-11-09T14:30', 30) -> '2026-12-09'
 */
export function addDaysToDateStr(dateOrDateTimeStr?: string, days = 30): string {
  const datePart = extractDatePart(dateOrDateTimeStr) || getCurrentLocalDateStr();
  const match = datePart.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return '';
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const target = new Date(year, month - 1, day + days);
  return `${target.getFullYear()}-${pad2(target.getMonth() + 1)}-${pad2(target.getDate())}`;
}

export const DURATION_MONTH_OPTIONS = [1, 2, 3, 6, 12] as const;

/**
 * Adds a whole number of calendar months to a YYYY-MM-DD or YYYY-MM-DDTHH:mm string
 * using local date arithmetic with month-end clamping (e.g. 31.01.2026 + 1 mo -> 28.02.2026,
 * 09.09.2026 + 1 mo -> 09.10.2026, 09.09.2026 + 3 mo -> 09.12.2026).
 */
export function addMonthsToDateStr(dateOrDateTimeStr?: string, months = 1): string {
  const datePart = extractDatePart(dateOrDateTimeStr) || getCurrentLocalDateStr();
  const match = datePart.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return '';
  const year = Number(match[1]);
  const month = Number(match[2]); // 1-12
  const day = Number(match[3]);
  const safeMonths = Math.max(1, Math.round(Number(months) || 1));

  const totalMonths = (month - 1) + safeMonths;
  const targetYear = year + Math.floor(totalMonths / 12);
  const targetMonthIndex = ((totalMonths % 12) + 12) % 12; // 0-11
  const lastDayOfTargetMonth = new Date(targetYear, targetMonthIndex + 1, 0).getDate();
  const clampedDay = Math.min(day, lastDayOfTargetMonth);

  return `${targetYear}-${pad2(targetMonthIndex + 1)}-${pad2(clampedDay)}`;
}

/**
 * Computes the next payment expiration date ("Amal qilish muddati (gacha)") in YYYY-MM-DD:
 * - If the resident already has a previous expiration date (`previousPaidUntil`, whether active
 *   or overdue), adds `durationMonths` calendar months directly to `previousPaidUntil`
 *   (preserving billing cycle day-of-month safely with month-end clamping) instead of resetting
 *   a brand-new 30-day window from today.
 * - If no previous expiration date exists (first payment), adds `durationMonths` to `paymentDate`.
 */
export function computeNextPaidUntilDate(
  previousPaidUntil?: string,
  paymentDate?: string,
  durationMonths = 1
): string {
  const safeMonths = Math.max(1, Math.round(Number(durationMonths) || 1));
  const prevClean = extractDatePart(previousPaidUntil);
  if (isValidIsoDate(prevClean)) {
    return addMonthsToDateStr(prevClean, safeMonths);
  }
  return addMonthsToDateStr(paymentDate || getCurrentLocalDateTime(), safeMonths);
}

export function getLocalizedMonthShortNames(lang: Language): string[] {
  if (lang === 'ru') {
    return ['Янв', 'Фев', 'Мар', 'Апр', 'Май', 'Июн', 'Июл', 'Авг', 'Сен', 'Окт', 'Ноя', 'Дек'];
  }
  if (lang === 'en') {
    return ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  }
  return ['Yan', 'Fev', 'Mar', 'Apr', 'May', 'Iyn', 'Iyl', 'Avg', 'Sen', 'Okt', 'Noy', 'Dek'];
}

export function formatShortDateDisplay(val?: string, emptyFallback = '—'): string {
  if (!val || !val.trim()) return emptyFallback;
  const datePart = extractDatePart(val);
  const match = datePart.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (match) {
    return `${match[3]}.${match[2]}.${match[1]}`;
  }
  return val;
}

export function formatDateTimeDisplay(
  val?: string,
  fallbackTime?: string,
  emptyFallback = '—'
): string {
  if (!val || !val.trim()) return emptyFallback;
  const match = val
    .trim()
    .match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/);
  if (match) {
    const [, y, m, d, hh, mm] = match;
    const explicitTime = hh && mm ? `${hh}:${mm}` : extractTimePart(undefined, fallbackTime);
    return explicitTime ? `${d}.${m}.${y} ${explicitTime}` : `${d}.${m}.${y}`;
  }
  const parsed = new Date(val);
  if (!Number.isNaN(parsed.getTime())) {
    const d = pad2(parsed.getDate());
    const m = pad2(parsed.getMonth() + 1);
    const y = parsed.getFullYear();
    const hh = pad2(parsed.getHours());
    const mm = pad2(parsed.getMinutes());
    return `${d}.${m}.${y} ${hh}:${mm}`;
  }
  return val;
}

export function formatDateTimeCommaDisplay(
  val?: string,
  fallbackTime?: string,
  emptyFallback = '—'
): string {
  if (!val || !val.trim()) return emptyFallback;
  const match = val
    .trim()
    .match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/);
  if (match) {
    const [, y, m, d, hh, mm] = match;
    const explicitTime = hh && mm ? `${hh}:${mm}` : extractTimePart(undefined, fallbackTime);
    return explicitTime ? `${d}.${m}.${y}, ${explicitTime}` : `${d}.${m}.${y}`;
  }
  const parsed = new Date(val);
  if (!Number.isNaN(parsed.getTime())) {
    const d = pad2(parsed.getDate());
    const m = pad2(parsed.getMonth() + 1);
    const y = parsed.getFullYear();
    const hh = pad2(parsed.getHours());
    const mm = pad2(parsed.getMinutes());
    return `${d}.${m}.${y}, ${hh}:${mm}`;
  }
  return val;
}

export type PaymentExpiryStatus = 'none' | 'active' | 'expiring_soon' | 'overdue';

export interface PaymentExpiryInfo {
  status: PaymentExpiryStatus;
  daysRemaining: number | null;
  paidUntilDate: string;
}

/**
 * Computes exact remaining days from today's local date (00:00:00) to the resident's
 * paid-through coverage end date (YYYY-MM-DD). Never truncates to end of calendar month.
 */
export function computePaymentExpiryInfo(
  paidUntilDate?: string,
  referenceDate?: Date
): PaymentExpiryInfo {
  const cleanDate = extractDatePart(paidUntilDate);
  const match = cleanDate.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) {
    return { status: 'none', daysRemaining: null, paidUntilDate: '' };
  }

  const ref = referenceDate || new Date();
  const todayMidnight = new Date(ref.getFullYear(), ref.getMonth(), ref.getDate()).getTime();
  const targetMidnight = new Date(
    Number(match[1]),
    Number(match[2]) - 1,
    Number(match[3])
  ).getTime();

  const diffDays = Math.round((targetMidnight - todayMidnight) / 86400000);

  if (diffDays < 0) {
    return { status: 'overdue', daysRemaining: diffDays, paidUntilDate: cleanDate };
  }
  if (diffDays <= 5) {
    return { status: 'expiring_soon', daysRemaining: diffDays, paidUntilDate: cleanDate };
  }
  return { status: 'active', daysRemaining: diffDays, paidUntilDate: cleanDate };
}

export function getPaymentSortableTimestamp(p: Pick<Payment, 'paymentDate' | 'paymentTime' | 'date'>): string {
  const base = p.paymentDate || p.date || '';
  const datePart = extractDatePart(base) || '0000-00-00';
  const timePart = extractTimePart(base, p.paymentTime) || '00:00';
  return `${datePart}T${timePart}`;
}

export function comparePaymentsChronoDesc(a: Payment, b: Payment): number {
  const ta = getPaymentSortableTimestamp(a);
  const tb = getPaymentSortableTimestamp(b);
  if (tb !== ta) return tb.localeCompare(ta);
  return (b.id || '').localeCompare(a.id || '');
}

export function formatFloorRoomBedDisplay(params: {
  floor?: number;
  roomNumber?: string;
  bedLabel?: string;
  lang: Language | 'uzCyrl';
}): string {
  const { floor, roomNumber, bedLabel, lang } = params;
  const hasRoom = Boolean(roomNumber && roomNumber !== '---');
  if (!hasRoom && !floor && !bedLabel) {
    if (lang === 'ru') return 'Ожидает комнату';
    if (lang === 'en') return 'Awaiting room';
    if (lang === 'uzCyrl') return 'Хона кутилмоқда';
    return 'Xona kutilmoqda';
  }
  const parts: string[] = [];
  if (floor !== undefined && floor > 0) {
    parts.push(
      lang === 'ru'
        ? `${floor}-этаж`
        : lang === 'en'
        ? `Floor ${floor}`
        : lang === 'uzCyrl'
        ? `${floor}-қават`
        : `${floor}-qavat`
    );
  }
  if (hasRoom) {
    parts.push(
      lang === 'ru'
        ? `Комн. ${roomNumber}`
        : lang === 'en'
        ? `Room ${roomNumber}`
        : lang === 'uzCyrl'
        ? `Хона ${roomNumber}`
        : `Xona ${roomNumber}`
    );
  }
  if (bedLabel) {
    parts.push(
      lang === 'ru'
        ? `Место ${bedLabel}`
        : lang === 'en'
        ? `Bed ${bedLabel}`
        : lang === 'uzCyrl'
        ? `Ўрин ${bedLabel}`
        : `Yotoq ${bedLabel}`
    );
  }
  return parts.join(' · ');
}

export function getCurrentBillingPeriod(): string {
  const now = new Date();
  const isoMonth = `${now.getFullYear()}-${pad2(now.getMonth() + 1)}`;
  const first = ACADEMIC_BILLING_MONTHS[0].period;
  const last = ACADEMIC_BILLING_MONTHS[ACADEMIC_BILLING_MONTHS.length - 1].period;
  if (isoMonth < first) return first;
  if (isoMonth > last) return last;
  return isoMonth;
}

export function resolveMonthlyRateInfo(params: {
  student?: Student;
  application?: Application;
  rooms: Room[];
  settings: DormSettings;
  contract?: Contract;
  ledger?: StudentBillingLedger;
}): {
  monthlyRate: number;
  defaultRoomRate: number;
  hasCustomOverride: boolean;
  roomType?: RoomType;
  capacity?: number;
  room?: Room;
} {
  const { student, application, rooms, settings, contract, ledger } = params;

  const assignedRoom = rooms.find(
    (r) =>
      (student?.roomId && r.id === student.roomId) ||
      (student?.roomNumber && r.roomNumber === student.roomNumber) ||
      (application?.assignedRoomNumber && r.roomNumber === application.assignedRoomNumber) ||
      (contract?.roomNumber && r.roomNumber === contract.roomNumber)
  );

  const rawRoomType =
    assignedRoom?.type ||
    student?.roomType ||
    contract?.roomType ||
    application?.preferredRoomType;

  // Guard against any legacy tier string
  const validTypes: RoomType[] = ['standard', 'standard_plus', 'comfort', 'comfort_plus', 'lux'];
  const roomType: RoomType | undefined =
    rawRoomType && validTypes.includes(rawRoomType as RoomType)
      ? (rawRoomType as RoomType)
      : rawRoomType
      ? 'lux'
      : undefined;

  let defaultRoomRate = 0;
  if (roomType && settings?.roomTariffs?.[roomType] !== undefined) {
    defaultRoomRate = safeAmount(settings.roomTariffs[roomType]);
  } else if (assignedRoom?.priceMonthly) {
    defaultRoomRate = safeAmount(assignedRoom.priceMonthly);
  } else if (student?.monthlyTariff) {
    defaultRoomRate = safeAmount(student.monthlyTariff);
  } else if (application?.monthlyTariff) {
    defaultRoomRate = safeAmount(application.monthlyTariff);
  } else if (contract?.tariffMonthly) {
    defaultRoomRate = safeAmount(contract.tariffMonthly);
  }

  const hasCustomOverride = Boolean(
    ledger?.monthlyRateOverride !== undefined &&
      Number.isFinite(ledger.monthlyRateOverride) &&
      ledger.monthlyRateOverride > 0
  );
  const monthlyRate = hasCustomOverride
    ? safeAmount(ledger!.monthlyRateOverride, defaultRoomRate)
    : defaultRoomRate;

  const capacity =
    assignedRoom?.capacity ||
    (roomType ? ROOM_TYPE_CAPACITY[roomType] : undefined);

  return {
    monthlyRate,
    defaultRoomRate,
    hasCustomOverride,
    roomType,
    capacity,
    room: assignedRoom,
  };
}

export function findLinkedApplication(
  student: Student | undefined,
  applications: Application[]
): Application | undefined {
  if (!student) return undefined;
  const phoneKey = normalizePhoneKey(student.phone || '');
  return applications.find(
    (a) =>
      (student.applicationId && a.id === student.applicationId) ||
      a.studentId === student.id ||
      (phoneKey.length >= 7 && normalizePhoneKey(a.phone) === phoneKey)
  );
}

export function createEmptyLedger(studentId: string): StudentBillingLedger {
  const months: Record<string, MonthlyBillingEntry> = {};
  ACADEMIC_BILLING_MONTHS.forEach((m) => {
    months[m.period] = {
      period: m.period,
      status: 'pending',
      paidAmount: 0,
    };
  });
  return {
    studentId,
    months,
    updatedAt: new Date().toISOString(),
  };
}

export interface ComputedMonthRow {
  period: string;
  labelUz: string;
  labelUzCyrl: string;
  labelRu: string;
  labelEn: string;
  rate: number;
  status: BillingEntryStatus;
  paidAmount: number;
  remainingAmount: number;
  isActiveMonth: boolean;
  paymentDate?: string;
  paidUntil?: string;
  paymentMethod?: BillingPaymentMethod;
  notes?: string;
}

export interface StudentBillingSummary {
  entityId: string;
  monthlyRate: number;
  defaultRoomRate: number;
  hasCustomOverride: boolean;
  roomType?: RoomType;
  capacity?: number;
  room?: Room;
  months: ComputedMonthRow[];
  activeMonthsCount: number;
  totalActiveExpected: number;
  totalMonthlyPaid: number;
  monthlyRemaining: number;
  totalExpected: number;
  totalPaid: number;
  remainingBalance: number;
  paidUntilPeriod?: string;
  paidUntilDate?: string;
  nextDuePeriod?: string;
  lastPaymentDate?: string;
  lastPaymentMethod?: BillingPaymentMethod;
  lastPaymentAmount?: number;
}

export interface ResidentDebtCalculation {
  totalPaid: number;
  totalExpected: number;
  remainingBalance: number;
  coveredMonths: number;
  overdueMonths: number;
  billedMonths: number;
  paidUntilDate?: string;
}

/**
 * Estimates the integer number of monthly billing cycles between two ISO dates (YYYY-MM-DD).
 * Uses calendar-aware month arithmetic (e.g. 09.09 -> 09.10 = 1, 09.09 -> 09.11 = 2,
 * 31.01 -> 28.02 = 1). Returns `minMonths` when dates are invalid or end <= start.
 */
export function estimateCalendarMonthsDuration(
  startDateStr?: string,
  endDateStr?: string,
  minMonths = 1
): number {
  const s = extractDatePart(startDateStr);
  const e = extractDatePart(endDateStr);
  const sm = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const em = e.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!sm || !em) return minMonths;

  const sy = Number(sm[1]);
  const sMon = Number(sm[2]);
  const sd = Number(sm[3]);
  const ey = Number(em[1]);
  const eMon = Number(em[2]);
  const ed = Number(em[3]);

  const startMs = new Date(sy, sMon - 1, sd).getTime();
  const endMs = new Date(ey, eMon - 1, ed).getTime();
  const diffDays = Math.round((endMs - startMs) / 86400000);
  if (diffDays <= 0) return minMonths;

  const calendarMonths = (ey - sy) * 12 + (eMon - sMon) + (ed - sd) / 30;
  return Math.max(minMonths, Math.round(calendarMonths));
}

interface BillingCoverageRecord {
  amount: number;
  paymentDate?: string;
  paidUntil?: string;
  periodMonth?: string;
  sortKey: string;
}

/**
 * Single source of truth for calculating a resident's total paid amount, expected charge,
 * paid-through date, and outstanding debt (`remainingBalance`) across the entire application.
 *
 * Rules:
 * 1. `totalPaid` sums ALL completed payments for the resident (regardless of whether their
 *    periodMonth falls inside the 12-month academic array), or falls back to explicit ledger
 *    entries when no payment rows are provided (e.g. Billing Editor live preview).
 * 2. Covered billing months are derived chronologically from actual payment coverage windows
 *    so multi-month lump-sum payments (e.g. 2 000 000 UZS for 2 months), early renewals,
 *    and split partial installments for the same period are all credited accurately without
 *    arbitrary dependence on `createdAt` or `contract.startDate`.
 * 3. Overdue cycles are derived strictly from `paidUntilDate`:
 *    - Not overdue (`daysRemaining >= 0`): `overdueMonths = 0`.
 *    - Overdue (`daysRemaining < 0`): `overdueMonths = Math.ceil(Math.abs(daysRemaining) / 30)`
 *      so 1–30 days past due (e.g. 3 days overdue) adds strictly 1 monthly rate, never 2.
 * 4. Active residents with 0 paid owe 1 monthly rate; unassigned pending applicants owe 0.
 * 5. `remainingBalance = Math.max(0, totalExpected - totalPaid)` always holds transparently.
 */
export function computeResidentDebtBalance(params: {
  monthlyRate: number;
  hasStartedResidency: boolean;
  completedPayments: Payment[];
  ledger?: StudentBillingLedger;
  studentPaidUntil?: string;
  referenceDate?: Date;
}): ResidentDebtCalculation {
  const {
    monthlyRate,
    hasStartedResidency,
    completedPayments,
    ledger,
    studentPaidUntil,
    referenceDate,
  } = params;

  const cleanRate = safeAmount(monthlyRate, 0);

  // Build authoritative chronological payment records (oldest -> newest)
  const records: BillingCoverageRecord[] = [];

  if (completedPayments.length > 0) {
    completedPayments.forEach((p, idx) => {
      const amt = safeAmount(p.amount, 0);
      const startDate = extractDatePart(p.paymentDate || p.date);
      const explicitPaidUntil = isValidIsoDate(p.paidUntil) ? p.paidUntil!.trim() : '';
      const resolvedEnd =
        explicitPaidUntil || (startDate ? addMonthsToDateStr(startDate, 1) : '');
      records.push({
        amount: amt,
        paymentDate: startDate || undefined,
        paidUntil: resolvedEnd || undefined,
        periodMonth: p.periodMonth,
        sortKey: `${startDate || p.periodMonth || '0000-00-00'}|${resolvedEnd || '0000-00-00'}|${String(idx).padStart(4, '0')}`,
      });
    });
  } else if (ledger?.months) {
    Object.values(ledger.months)
      .filter((entry) => entry && entry.status !== 'pending')
      .sort((a, b) => a.period.localeCompare(b.period))
      .forEach((entry, idx) => {
        const entryRate =
          entry.scheduledAmount && entry.scheduledAmount > 0
            ? safeAmount(entry.scheduledAmount)
            : cleanRate;
        const amt =
          entry.status === 'paid' && safeAmount(entry.paidAmount) === 0
            ? entryRate
            : safeAmount(entry.paidAmount);
        if (amt <= 0 && entry.status !== 'partial') return;
        const startDate = extractDatePart(entry.paymentDate) || `${entry.period}-01`;
        const explicitPaidUntil = isValidIsoDate(entry.paidUntil) ? entry.paidUntil!.trim() : '';
        const resolvedEnd = explicitPaidUntil || addMonthsToDateStr(startDate, 1);
        records.push({
          amount: amt,
          paymentDate: startDate,
          paidUntil: resolvedEnd,
          periodMonth: entry.period,
          sortKey: `${entry.period}|${startDate}|${resolvedEnd}|${String(idx).padStart(4, '0')}`,
        });
      });
  }

  records.sort((a, b) => a.sortKey.localeCompare(b.sortKey));

  const totalPaid = records.reduce((sum, r) => sum + r.amount, 0);

  // Resolve authoritative latest paidUntilDate when payments exist
  const candidatePaidUntilDates: string[] = [];
  if (totalPaid > 0 || records.length > 0) {
    records.forEach((r) => {
      if (isValidIsoDate(r.paidUntil)) {
        candidatePaidUntilDates.push(r.paidUntil!);
      }
    });
    if (completedPayments.length === 0 && isValidIsoDate(ledger?.paidUntil)) {
      candidatePaidUntilDates.push(ledger!.paidUntil!.trim());
    }
    if (candidatePaidUntilDates.length === 0 && isValidIsoDate(studentPaidUntil)) {
      candidatePaidUntilDates.push(studentPaidUntil!.trim());
    }
  }
  candidatePaidUntilDates.sort();
  const paidUntilDate =
    candidatePaidUntilDates.length > 0
      ? candidatePaidUntilDates[candidatePaidUntilDates.length - 1]
      : undefined;

  if (cleanRate <= 0) {
    return {
      totalPaid,
      totalExpected: 0,
      remainingBalance: 0,
      coveredMonths: 0,
      overdueMonths: 0,
      billedMonths: 0,
      paidUntilDate,
    };
  }

  // Case 1: No payments recorded yet
  if (totalPaid <= 0 && records.length === 0) {
    if (!hasStartedResidency) {
      return {
        totalPaid: 0,
        totalExpected: 0,
        remainingBalance: 0,
        coveredMonths: 0,
        overdueMonths: 0,
        billedMonths: 0,
        paidUntilDate: undefined,
      };
    }
    return {
      totalPaid: 0,
      totalExpected: cleanRate,
      remainingBalance: cleanRate,
      coveredMonths: 0,
      overdueMonths: 1,
      billedMonths: 1,
      paidUntilDate: undefined,
    };
  }

  // Case 2: One or more payments recorded — compute exact covered months chronologically
  let coveredMonths = 0;
  let highWaterPaidUntil = '';

  records.forEach((r) => {
    const start = r.paymentDate || '';
    const end = r.paidUntil || '';

    if (!highWaterPaidUntil) {
      // First recorded payment window
      let monthsForFirst = 1;
      if (start && end && end > start) {
        monthsForFirst = estimateCalendarMonthsDuration(start, end, 1);
      } else if (r.amount > 0) {
        monthsForFirst = Math.max(1, Math.round(r.amount / cleanRate));
      }
      coveredMonths += monthsForFirst;
      if (end) highWaterPaidUntil = end;
      return;
    }

    if (end && end <= highWaterPaidUntil) {
      // Additional installment for an already-covered window (does not add a new month)
      return;
    }

    if (end) {
      // Measure continuous billing cycle months extended beyond highWaterPaidUntil so
      // overdue renewals anchored to previousPaidUntil (e.g. 23 days overdue + 1 or 2 months),
      // early renewals, and partial-installment date tweaks are all counted accurately.
      const extensionMonths = estimateCalendarMonthsDuration(highWaterPaidUntil, end, 0);
      coveredMonths += extensionMonths;
      highWaterPaidUntil = end;
    } else if (r.amount > 0) {
      coveredMonths += Math.max(1, Math.round(r.amount / cleanRate));
    }
  });

  if (coveredMonths < 1) {
    coveredMonths = 1;
  }

  // Compute overdue cycles strictly from paidUntilDate (1..30 days past due = 1 month)
  const expiry = computePaymentExpiryInfo(paidUntilDate, referenceDate);
  const overdueMonths =
    expiry.status === 'overdue' && expiry.daysRemaining !== null
      ? Math.ceil(Math.abs(expiry.daysRemaining) / 30)
      : 0;

  const billedMonths = coveredMonths + overdueMonths;
  const totalExpected = billedMonths * cleanRate;
  const remainingBalance = Math.max(0, totalExpected - totalPaid);

  return {
    totalPaid,
    totalExpected,
    remainingBalance,
    coveredMonths,
    overdueMonths,
    billedMonths,
    paidUntilDate,
  };
}

export function computeStudentBillingSummary(params: {
  entityId: string;
  student?: Student;
  application?: Application;
  contract?: Contract;
  rooms: Room[];
  settings: DormSettings;
  payments: Payment[];
  ledger?: StudentBillingLedger;
  referenceDate?: Date;
}): StudentBillingSummary {
  const {
    entityId,
    student,
    application,
    contract,
    rooms,
    settings,
    payments,
    ledger,
    referenceDate,
  } = params;

  const rateInfo = resolveMonthlyRateInfo({
    student,
    application,
    rooms,
    settings,
    contract,
    ledger,
  });
  const monthlyRate = rateInfo.monthlyRate;
  const currentPeriod = getCurrentBillingPeriod();

  // Determine residency start month within 2026-09 .. 2027-08 (for schedule row indicators)
  const rawStartDate =
    contract?.startDate ||
    (student?.roomNumber ? student.createdAt : undefined) ||
    application?.submittedAt;
  const rawStartPeriod = rawStartDate ? rawStartDate.slice(0, 7) : currentPeriod;
  const firstAcademic = ACADEMIC_BILLING_MONTHS[0].period;
  const lastAcademic = ACADEMIC_BILLING_MONTHS[ACADEMIC_BILLING_MONTHS.length - 1].period;
  const startPeriod =
    rawStartPeriod < firstAcademic
      ? firstAcademic
      : rawStartPeriod > lastAcademic
      ? lastAcademic
      : rawStartPeriod;

  // Include ALL completed monthly payments for this entity (including any valid YYYY-MM period)
  const completedStudentPayments = payments
    .filter(
      (p) =>
        p.studentId === entityId &&
        p.status === 'completed' &&
        (isValidBillingPeriod(p.periodMonth) || safeAmount(p.amount) > 0)
    )
    .sort(comparePaymentsChronoDesc);

  const combinePaymentDateTime = (p?: Payment): string | undefined => {
    if (!p?.paymentDate) return undefined;
    const d = extractDatePart(p.paymentDate);
    const t = extractTimePart(p.paymentDate, p.paymentTime);
    if (d && t) return `${d}T${t}`;
    return p.paymentDate;
  };

  const hasStartedResidency = Boolean(
    student?.status === 'active' ||
      student?.roomNumber ||
      application?.status === 'approved'
  );

  // Unified, single-source-of-truth debt & balance calculation
  const debtCalc = computeResidentDebtBalance({
    monthlyRate,
    hasStartedResidency,
    completedPayments: completedStudentPayments,
    ledger,
    studentPaidUntil: student?.paidUntil,
    referenceDate,
  });

  // Build 12-month schedule rows (2026-09 through 2027-08)
  const months: ComputedMonthRow[] = ACADEMIC_BILLING_MONTHS.map((meta) => {
    const ledgerEntry = ledger?.months?.[meta.period];
    const matchedPayments = completedStudentPayments.filter(
      (p) => p.periodMonth === meta.period
    );
    const paymentsSum = matchedPayments.reduce(
      (sum, p) => sum + safeAmount(p.amount),
      0
    );

    const rowRate =
      ledgerEntry?.scheduledAmount !== undefined && ledgerEntry.scheduledAmount > 0
        ? safeAmount(ledgerEntry.scheduledAmount)
        : monthlyRate;

    let status: BillingEntryStatus = ledgerEntry?.status || 'pending';
    let paidAmount = ledgerEntry ? safeAmount(ledgerEntry.paidAmount) : 0;
    let paymentDate =
      ledgerEntry?.paymentDate ||
      (paidAmount > 0 ? combinePaymentDateTime(matchedPayments[0]) : undefined);
    let paymentMethod =
      normalizeBillingMethod(ledgerEntry?.paymentMethod) ||
      (paidAmount > 0 ? normalizeBillingMethod(matchedPayments[0]?.paymentMethod) : undefined);
    let notes = ledgerEntry?.notes;

    if (!ledgerEntry && paymentsSum > 0) {
      paidAmount = paymentsSum;
      status = rowRate > 0 && paymentsSum >= rowRate ? 'paid' : 'partial';
      paymentDate = combinePaymentDateTime(matchedPayments[0]);
      paymentMethod = normalizeBillingMethod(matchedPayments[0]?.paymentMethod);
      notes = matchedPayments[0]?.notes;
    } else if (status === 'paid' && paidAmount === 0 && rowRate > 0) {
      paidAmount = rowRate;
    } else if (status === 'pending') {
      paidAmount = 0;
    }

    // Resolve coverage end date for this month row (explicit paidUntil or paymentDate + 1 month)
    const explicitRowPaidUntil =
      (isValidIsoDate(ledgerEntry?.paidUntil) ? ledgerEntry!.paidUntil!.trim() : '') ||
      (isValidIsoDate(matchedPayments[0]?.paidUntil) ? matchedPayments[0]!.paidUntil!.trim() : '');
    const paidUntil =
      paidAmount > 0
        ? explicitRowPaidUntil || (paymentDate ? addMonthsToDateStr(paymentDate, 1) : undefined)
        : undefined;

    const isElapsedOrCurrent =
      hasStartedResidency &&
      meta.period >= startPeriod &&
      meta.period <= currentPeriod;
    const isActiveMonth = isElapsedOrCurrent;

    const remainingAmount =
      status === 'paid'
        ? 0
        : Math.max(0, rowRate - paidAmount);

    return {
      period: meta.period,
      labelUz: meta.uz,
      labelUzCyrl: meta.uzCyrl,
      labelRu: meta.ru,
      labelEn: meta.en,
      rate: rowRate,
      status,
      paidAmount,
      remainingAmount,
      isActiveMonth,
      paymentDate,
      paidUntil,
      paymentMethod,
      notes,
    };
  });

  // Carry over multi-month lump-sum payment surpluses across consecutive unpaid schedule months
  // (e.g. a single 2 000 000 UZS payment on 2026-09 at 1 000 000 UZS/mo covers 2026-09 and 2026-10)
  for (let i = 0; i < months.length; i++) {
    const row = months[i];
    if (row.rate > 0 && row.paidAmount > row.rate) {
      let surplus = row.paidAmount - row.rate;
      const sourcePaymentDate = row.paymentDate;
      const sourceMethod = row.paymentMethod;
      const sourcePaidUntil = row.paidUntil;
      const sourceNotes = row.notes;

      row.paidAmount = row.rate;
      row.status = 'paid';
      row.remainingAmount = 0;

      for (let j = i + 1; j < months.length && surplus > 0; j++) {
        const nextRow = months[j];
        if (nextRow.status === 'paid' || nextRow.rate <= 0) continue;
        const needed = Math.max(0, nextRow.rate - nextRow.paidAmount);
        if (needed <= 0) continue;
        const allocate = Math.min(surplus, needed);
        nextRow.paidAmount += allocate;
        surplus -= allocate;
        nextRow.status = nextRow.paidAmount >= nextRow.rate ? 'paid' : 'partial';
        nextRow.remainingAmount =
          nextRow.status === 'paid' ? 0 : Math.max(0, nextRow.rate - nextRow.paidAmount);
        if (!nextRow.paymentDate) nextRow.paymentDate = sourcePaymentDate;
        if (!nextRow.paymentMethod) nextRow.paymentMethod = sourceMethod;
        if (!nextRow.paidUntil) nextRow.paidUntil = sourcePaidUntil;
        if (!nextRow.notes) nextRow.notes = sourceNotes;
      }

      if (surplus > 0) {
        // Keep any remaining overpayment beyond the 12th month on the source row so totals never lose money
        row.paidAmount += surplus;
      }
    }
  }

  const paidMonths = months.filter((m) => m.status === 'paid');
  const paidUntilPeriod =
    paidMonths.length > 0 ? paidMonths[paidMonths.length - 1].period : undefined;
  const firstUnpaidActive = months.find(
    (m) => m.status !== 'paid' && m.period >= startPeriod
  );

  const latestPayment = completedStudentPayments[0];

  return {
    entityId,
    monthlyRate,
    defaultRoomRate: rateInfo.defaultRoomRate,
    hasCustomOverride: rateInfo.hasCustomOverride,
    roomType: rateInfo.roomType,
    capacity: rateInfo.capacity,
    room: rateInfo.room,
    months,
    activeMonthsCount: debtCalc.billedMonths,
    totalActiveExpected: debtCalc.totalExpected,
    totalMonthlyPaid: debtCalc.totalPaid,
    monthlyRemaining: debtCalc.remainingBalance,
    totalExpected: debtCalc.totalExpected,
    totalPaid: debtCalc.totalPaid,
    remainingBalance: debtCalc.remainingBalance,
    paidUntilPeriod,
    paidUntilDate: debtCalc.paidUntilDate,
    nextDuePeriod: firstUnpaidActive?.period,
    lastPaymentDate: combinePaymentDateTime(latestPayment),
    lastPaymentMethod: normalizeBillingMethod(latestPayment?.paymentMethod),
    lastPaymentAmount: latestPayment ? safeAmount(latestPayment.amount) : undefined,
  };
}
