import { supabase } from '../supabaseClient';
import {
  Application,
  ApplicationStatus,
  Bed,
  BedStatus,
  BillingPaymentMethod,
  Contract,
  DormSettings,
  MonthlyBillingEntry,
  Payment,
  Room,
  RoomType,
  StaffUser,
  Student,
  StudentBillingLedger,
} from '../types';
import { generateInitialRooms, INITIAL_SETTINGS } from '../data/seedData';
import {
  ACADEMIC_BILLING_MONTHS,
  addDaysToDateStr,
  comparePaymentsChronoDesc,
  computePaymentExpiryInfo,
  computeStudentBillingSummary,
  ensureDateTimeValue,
  extractDatePart,
  extractTimePart,
  findLinkedApplication,
  getCurrentBillingPeriod,
  getCurrentLocalDateTime,
  isValidBillingPeriod,
  isValidIsoDate,
  safeAmount,
} from '../utils/billingUtils';
import { displayToIsoDate, normalizeToDisplayDate } from '../utils/dateValidation';
import { formatUzPhoneDisplay, normalizePhoneKey, phonesMatch } from '../utils/authCrypto';

// ==========================================
// SUPABASE PUBLIC SCHEMA ROW DEFINITIONS
// ==========================================

export interface SupabaseRoomRow {
  id: string;
  floor: number;
  room_number: string | number;
  capacity: number;
  tier: string;
  monthly_rate: number;
}

export interface SupabaseBedRow {
  id: string;
  room_id: string;
  floor: number;
  room_number: string | number;
  bed_number: number | string;
  status: string;
  resident_id: string | null;
  application_id: string | null;
}

export interface SupabaseApplicationRow {
  id: string;
  full_name: string;
  phone: string;
  birth_date: string | null;
  passport: string;
  university: string;
  faculty: string;
  degree: string | null;
  course: string | number | null;
  group_name: string | null;
  parent_phone: string | null;
  address: string | null;
  tier: string | null;
  status: string;
  assigned_bed_id: string | null;
  created_at: string | null;
}

export interface SupabaseResidentRow {
  id: string;
  application_id: string | null;
  full_name: string;
  phone: string;
  password: string | null;
  birth_date: string | null;
  passport: string;
  university: string;
  faculty: string;
  degree: string | null;
  course: string | number | null;
  group_name: string | null;
  parent_phone: string | null;
  address: string | null;
  tier: string | null;
  monthly_rate: number;
  floor: number | null;
  room_number: string | number | null;
  bed_number: number | string | null;
  bed_id: string | null;
  paid_until: string | null;
  created_at: string | null;
}

export interface SupabasePaymentRow {
  id: string;
  resident_id: string;
  period_label: string;
  amount: number;
  method: string;
  paid_at: string;
  paid_until: string | null;
  note: string | null;
}

export interface SupabaseStaffUserRow {
  id: string;
  full_name: string;
  role_title: string;
  login: string;
  password: string;
  is_active: boolean;
  created_at: string | null;
}

export interface SupabaseHydrationResult {
  rooms: Room[];
  applications: Application[];
  students: Student[];
  payments: Payment[];
  billingLedgers: Record<string, StudentBillingLedger>;
  contracts: Contract[];
  staffUsers: StaffUser[];
}

export type SyncResult<T = void> =
  | { ok: true; data?: T }
  | { ok: false; error: string };

interface PostgrestErrorLike {
  message?: string;
  details?: string | null;
  hint?: string | null;
  code?: string | null;
}

export function formatSupabaseError(action: string, err: unknown): string {
  if (!err) return `${action}: Unknown Supabase error`;
  if (typeof err === 'string') return `${action}: ${err}`;
  if (err instanceof Error) return `${action}: ${err.message}`;
  const pg = err as PostgrestErrorLike;
  const parts: string[] = [];
  if (pg.message) parts.push(pg.message);
  if (pg.details && pg.details !== pg.message) parts.push(pg.details);
  if (pg.hint) parts.push(`Hint: ${pg.hint}`);
  if (pg.code) parts.push(`[${pg.code}]`);
  return parts.length > 0 ? `${action}: ${parts.join(' — ')}` : `${action}: Unknown Supabase error`;
}

// ==========================================
// CANONICAL FIELD MAPPERS & PAYLOAD SANITIZERS
// ==========================================

const TIER_DB_LABELS: Record<RoomType, string> = {
  standard: 'Standard',
  standard_plus: 'Standard plus',
  comfort: 'Comfort',
  comfort_plus: 'Comfort plus',
  lux: 'Lux',
};

export function formatTierForDb(type?: RoomType): string {
  if (!type) return 'Comfort';
  return TIER_DB_LABELS[type] || 'Comfort';
}

export function parseTierFromDb(raw?: string | null): RoomType {
  const norm = String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
  if (norm === 'standard') return 'standard';
  if (norm === 'standard_plus') return 'standard_plus';
  if (norm === 'comfort') return 'comfort';
  if (norm === 'comfort_plus') return 'comfort_plus';
  if (norm === 'lux') return 'lux';
  return 'comfort';
}

export function formatBedStatusForDb(status?: BedStatus): string {
  switch (status) {
    case 'occupied':
      return 'Occupied';
    case 'maintenance':
      return 'Maintenance';
    case 'reserved':
      return 'Reserved';
    case 'available':
    default:
      return 'Available';
  }
}

export function parseBedStatusFromDb(raw?: string | null): BedStatus {
  const norm = String(raw || '')
    .trim()
    .toLowerCase();
  if (norm === 'occupied') return 'occupied';
  if (norm === 'maintenance') return 'maintenance';
  if (norm === 'reserved') return 'reserved';
  return 'available';
}

export function parseApplicationStatusFromDb(raw?: string | null): ApplicationStatus {
  const norm = String(raw || '')
    .trim()
    .toLowerCase();
  if (norm === 'under_review') return 'under_review';
  if (norm === 'approved') return 'approved';
  if (norm === 'rejected') return 'rejected';
  if (norm === 'correction_requested') return 'correction_requested';
  return 'new';
}

export function parseMethodFromDb(raw?: string | null): BillingPaymentMethod {
  const norm = String(raw || '')
    .trim()
    .toLowerCase();
  if (norm === 'cash' || norm === 'naqd' || norm === 'наличные') return 'cash';
  if (norm === 'card' || norm === 'karta' || norm === 'карта') return 'card';
  if (norm === 'click') return 'click';
  if (norm === 'payme') return 'payme';
  if (
    norm === 'bank_transfer' ||
    norm === 'bank transfer' ||
    norm === 'перевод' ||
    norm.includes('o‘tkaz') ||
    norm.includes("o'tkaz") ||
    norm.includes('transfer')
  ) {
    return 'bank_transfer';
  }
  if (norm === 'click_payme') return 'click';
  return 'cash';
}

export function parsePeriodLabelFromDb(raw?: string | null): string {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return getCurrentBillingPeriod();
  if (isValidBillingPeriod(trimmed)) return trimmed;

  const isoMatch = trimmed.match(/(\d{4}-\d{2})/);
  if (isoMatch && isValidBillingPeriod(isoMatch[1])) {
    return isoMatch[1];
  }

  const lower = trimmed.toLowerCase();
  const matched = ACADEMIC_BILLING_MONTHS.find(
    (m) =>
      m.uz.toLowerCase() === lower ||
      m.uzCyrl.toLowerCase() === lower ||
      m.ru.toLowerCase() === lower ||
      m.en.toLowerCase() === lower
  );
  if (matched) return matched.period;

  return getCurrentBillingPeriod();
}

const pad2 = (n: number): string => String(n).padStart(2, '0');

/**
 * Sanitizes a required text value (trims whitespace, guarantees non-null string).
 */
export function cleanRequiredText(val?: string | number | null, fallback = ''): string {
  if (val === undefined || val === null) return fallback;
  const trimmed = String(val).trim();
  return trimmed || fallback;
}

/**
 * Sanitizes an optional text value (trims whitespace; empty strings become null).
 */
export function cleanOptionalText(val?: string | number | null): string | null {
  if (val === undefined || val === null) return null;
  const trimmed = String(val).trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Sanitizes an optional phone value: strips untouched "+998" / "+998 " prefixes to null.
 */
export function cleanOptionalPhone(val?: string | null): string | null {
  if (!val) return null;
  const trimmed = val.trim();
  if (!trimmed) return null;
  const digits = trimmed.replace(/\D/g, '');
  if (!digits || digits === '998') return null;
  return trimmed;
}

/**
 * Sanitizes an optional ID/FK column: empty strings or placeholders ("---") become null.
 */
export function cleanOptionalId(val?: string | null): string | null {
  if (!val) return null;
  const trimmed = String(val).trim();
  if (!trimmed || trimmed === '---' || trimmed === 'null' || trimmed === 'undefined') {
    return null;
  }
  return trimmed;
}

/**
 * Sanitizes an optional integer (e.g. floor): non-finite or empty values become null.
 */
export function cleanOptionalInt(val?: string | number | null): number | null {
  if (val === undefined || val === null || val === '') return null;
  const num = typeof val === 'number' ? val : Number(String(val).trim());
  if (!Number.isFinite(num)) return null;
  return Math.trunc(num);
}

/**
 * Converts local 'YYYY-MM-DDTHH:mm' into an ISO-8601 string with local timezone offset
 * so Postgres timestamptz / timestamp / text columns store the exact instant cleanly.
 */
export function toSupabaseTimestamp(val?: string): string {
  const normalized = ensureDateTimeValue(val);
  const match = normalized.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
  if (!match) return new Date().toISOString();

  const localDate = new Date(
    Number(match[1]),
    Number(match[2]) - 1,
    Number(match[3]),
    Number(match[4]),
    Number(match[5]),
    0,
    0
  );
  if (Number.isNaN(localDate.getTime())) return new Date().toISOString();

  const tzOffsetMin = -localDate.getTimezoneOffset();
  const sign = tzOffsetMin >= 0 ? '+' : '-';
  const absMin = Math.abs(tzOffsetMin);
  const offH = pad2(Math.floor(absMin / 60));
  const offM = pad2(absMin % 60);

  return `${match[1]}-${match[2]}-${match[3]}T${match[4]}:${match[5]}:00${sign}${offH}:${offM}`;
}

/**
 * Converts a Supabase timestamp string back into local 'YYYY-MM-DDTHH:mm'.
 */
export function fromSupabaseTimestampToLocalDateTime(raw?: string | null): string {
  if (!raw || !raw.trim()) return getCurrentLocalDateTime();
  const trimmed = raw.trim();

  // If timestamp contains timezone offset or Z, convert accurately to local wall time
  if (/(?:Z|[+-]\d{2}:?\d{2})$/i.test(trimmed)) {
    const parsed = new Date(trimmed);
    if (!Number.isNaN(parsed.getTime())) {
      return `${parsed.getFullYear()}-${pad2(parsed.getMonth() + 1)}-${pad2(parsed.getDate())}T${pad2(
        parsed.getHours()
      )}:${pad2(parsed.getMinutes())}`;
    }
  }

  return ensureDateTimeValue(trimmed);
}

/**
 * Converts a display date ('DD.MM.YYYY') or ISO date ('YYYY-MM-DD') to ISO 'YYYY-MM-DD' or null.
 * Ensures compatibility with both Postgres DATE and TEXT columns.
 */
export function toSupabaseDateOrNull(val?: string | null): string | null {
  if (!val || !val.trim()) return null;
  const trimmed = val.trim();
  const isoPart = extractDatePart(trimmed);
  if (isValidIsoDate(isoPart)) return isoPart;
  const converted = displayToIsoDate(trimmed);
  if (isValidIsoDate(converted)) return converted;
  return null;
}

function toNumericOrString(val?: string | number | null): string | number | null {
  if (val === undefined || val === null) return null;
  if (typeof val === 'number') return Number.isFinite(val) ? Math.trunc(val) : null;
  const trimmed = String(val).trim();
  if (!trimmed || trimmed === '---') return null;
  if (/^\d+$/.test(trimmed)) return Number(trimmed);
  return trimmed;
}

function formatCreatedAtDisplay(raw?: string | null): string {
  if (!raw) return getCurrentLocalDateTime().replace('T', ' ').slice(0, 16);
  const localDt = fromSupabaseTimestampToLocalDateTime(raw);
  return localDt.replace('T', ' ').slice(0, 16);
}

// ==========================================
// PAGINATED FULL-TABLE READER (NO 1000-ROW CUTOFF)
// ==========================================

const FETCH_PAGE_SIZE = 1000;
const FETCH_MAX_ROWS = 50000;

/**
 * Fetches EVERY row from a Supabase table using deterministic ordering and range pagination
 * so large datasets (79+ residents, 344+ beds, 1000+ payments) are NEVER silently truncated.
 */
export async function fetchAllRows<T extends { id?: string | number }>(
  table: string,
  orderByCol = 'id',
  ascending = true
): Promise<SyncResult<T[]>> {
  const allRows: T[] = [];
  const seenIds = new Set<string>();
  let activeOrderCol = orderByCol;
  let offset = 0;

  while (offset < FETCH_MAX_ROWS) {
    const query = supabase
      .from(table)
      .select('*')
      .order(activeOrderCol, { ascending })
      .range(offset, offset + FETCH_PAGE_SIZE - 1);

    const { data, error } = await query;

    if (error) {
      // If a table doesn't have the requested order column (e.g. created_at), retry ordered by id
      if (offset === 0 && activeOrderCol !== 'id') {
        activeOrderCol = 'id';
        continue;
      }
      return { ok: false, error: formatSupabaseError(`Load ${table}`, error) };
    }

    const chunk = (data || []) as T[];
    for (const row of chunk) {
      const idKey = row && row.id !== undefined && row.id !== null ? String(row.id) : '';
      if (idKey) {
        if (seenIds.has(idKey)) continue;
        seenIds.add(idKey);
      }
      allRows.push(row);
    }

    if (chunk.length < FETCH_PAGE_SIZE) {
      break;
    }
    offset += FETCH_PAGE_SIZE;
  }

  return { ok: true, data: allRows };
}

// ==========================================
// DOMAIN -> SUPABASE ROW SERIALIZERS
// ==========================================

export function roomToSupabaseRow(room: Room): SupabaseRoomRow {
  const cleanRoomNum = cleanRequiredText(room.roomNumber, '101');
  return {
    id: cleanRequiredText(room.id),
    floor: cleanOptionalInt(room.floor) ?? 2,
    room_number: toNumericOrString(cleanRoomNum) ?? cleanRoomNum,
    capacity: cleanOptionalInt(room.capacity) ?? (room.beds.length || 1),
    tier: formatTierForDb(room.type),
    monthly_rate: safeAmount(room.priceMonthly, INITIAL_SETTINGS.roomTariffs[room.type]),
  };
}

export function bedToSupabaseRow(
  bed: Bed,
  room: Pick<Room, 'id' | 'floor' | 'roomNumber'>,
  applicationId?: string | null
): SupabaseBedRow {
  const cleanRoomNum = cleanRequiredText(room.roomNumber, '101');
  return {
    id: cleanRequiredText(bed.id),
    room_id: cleanRequiredText(room.id),
    floor: cleanOptionalInt(room.floor) ?? 2,
    room_number: toNumericOrString(cleanRoomNum) ?? cleanRoomNum,
    bed_number: toNumericOrString(bed.bedIdentifier || bed.bedNumber) ?? 1,
    status: formatBedStatusForDb(bed.status),
    resident_id: cleanOptionalId(bed.studentId),
    application_id: cleanOptionalId(applicationId),
  };
}

export function applicationToSupabaseRow(
  app: Application,
  assignedBedId?: string | null
): SupabaseApplicationRow {
  return {
    id: cleanRequiredText(app.id),
    full_name: cleanRequiredText(app.fullName),
    phone: cleanRequiredText(app.phone),
    birth_date: toSupabaseDateOrNull(app.birthDate),
    passport: cleanRequiredText(app.passportNumber).toUpperCase(),
    university: cleanRequiredText(app.university),
    faculty: cleanRequiredText(app.faculty),
    degree: cleanOptionalText(app.degreeLevel) ?? 'Bakalavr',
    course: toNumericOrString(app.course) ?? 1,
    group_name: cleanOptionalText(app.group),
    parent_phone: cleanOptionalPhone(app.parentPhone),
    address: cleanOptionalText(app.permanentAddress),
    tier: formatTierForDb(app.preferredRoomType),
    status: app.status || 'new',
    assigned_bed_id: cleanOptionalId(assignedBedId),
    created_at: app.submittedAt ? toSupabaseTimestamp(app.submittedAt) : new Date().toISOString(),
  };
}

export function studentToSupabaseRow(student: Student): SupabaseResidentRow {
  return {
    id: cleanRequiredText(student.id),
    application_id: cleanOptionalId(student.applicationId),
    full_name: cleanRequiredText(student.fullName),
    phone: cleanRequiredText(student.phone),
    password: cleanOptionalText(student.tempPassword),
    birth_date: toSupabaseDateOrNull(student.birthDate),
    passport: cleanRequiredText(student.passportNumber).toUpperCase(),
    university: cleanRequiredText(student.university),
    faculty: cleanRequiredText(student.faculty),
    degree: cleanOptionalText(student.degreeLevel) ?? 'Bakalavr',
    course: toNumericOrString(student.course) ?? 1,
    group_name: cleanOptionalText(student.group),
    parent_phone: cleanOptionalPhone(student.parentPhone),
    address: cleanOptionalText(student.permanentAddress),
    tier: formatTierForDb(student.roomType),
    monthly_rate: safeAmount(student.monthlyTariff, 0),
    floor: cleanOptionalInt(student.floor),
    room_number: toNumericOrString(student.roomNumber),
    bed_number: toNumericOrString(student.bedIdentifier ?? student.bedNumber),
    bed_id: cleanOptionalId(student.bedId),
    paid_until: toSupabaseDateOrNull(student.paidUntil),
    created_at: student.createdAt
      ? toSupabaseTimestamp(student.createdAt)
      : new Date().toISOString(),
  };
}

export function paymentToSupabaseRow(payment: Payment): SupabasePaymentRow {
  const paidAt = toSupabaseTimestamp(payment.paymentDate || payment.date);
  const paidUntil =
    toSupabaseDateOrNull(payment.paidUntil) ||
    toSupabaseDateOrNull(addDaysToDateStr(payment.paymentDate || payment.date, 30));

  return {
    id: cleanRequiredText(payment.id),
    resident_id: cleanRequiredText(payment.studentId),
    period_label: cleanRequiredText(payment.periodMonth, getCurrentBillingPeriod()),
    amount: safeAmount(payment.amount, 0),
    method: cleanRequiredText(payment.paymentMethod, 'cash'),
    paid_at: paidAt,
    paid_until: paidUntil,
    note: cleanOptionalText(payment.notes),
  };
}

export function staffUserToSupabaseRow(staff: StaffUser): SupabaseStaffUserRow {
  return {
    id: cleanRequiredText(staff.id),
    full_name: cleanRequiredText(staff.fullName),
    role_title: cleanRequiredText(staff.roleTitle),
    login: cleanRequiredText(staff.login),
    password: String(staff.password ?? ''),
    is_active: Boolean(staff.isActive),
    created_at: staff.createdAt
      ? toSupabaseTimestamp(staff.createdAt)
      : new Date().toISOString(),
  };
}

export function supabaseRowToStaffUser(row: SupabaseStaffUserRow): StaffUser {
  return {
    id: String(row.id),
    fullName: String(row.full_name || '').trim(),
    roleTitle: String(row.role_title || '').trim(),
    login: String(row.login || '').trim(),
    password: String(row.password || ''),
    isActive: row.is_active !== false,
    createdAt: formatCreatedAtDisplay(row.created_at),
  };
}

// ==========================================
// INITIAL LOAD & ONE-TIME SEEDING
// ==========================================

let inFlightHydration: Promise<SyncResult<SupabaseHydrationResult>> | null = null;

async function upsertInBatches(
  table: string,
  rows: Record<string, unknown>[],
  batchSize = 100
): Promise<SyncResult<number>> {
  let savedCount = 0;
  for (let i = 0; i < rows.length; i += batchSize) {
    const chunk = rows.slice(i, i + batchSize);
    const { data, error } = await supabase
      .from(table)
      .upsert(chunk, { onConflict: 'id' })
      .select('id');
    if (error) {
      const msg = formatSupabaseError(`Save ${table}`, error);
      console.error(`[SupabaseSync] ${msg}`);
      return { ok: false, error: msg };
    }
    if (!Array.isArray(data) || data.length < chunk.length) {
      const msg = `Save ${table}: Expected ${chunk.length} verified rows, Supabase returned ${Array.isArray(data) ? data.length : 0}. Check RLS policies.`;
      console.error(`[SupabaseSync] ${msg}`);
      return { ok: false, error: msg };
    }
    savedCount += data.length;
  }
  return { ok: true, data: savedCount };
}

/**
 * Loads rooms, beds, applications, residents, payments, and staff_users from Supabase
 * using paginated range queries (never silently truncated at 1000 rows).
 * Automatically seeds all 56 rooms (Floors 2–5) and 344 beds (1–86 per floor, Available)
 * once when `rooms` or `beds` are empty in Supabase.
 */
export async function loadAndSeedSupabaseDataDetailed(
  settings: DormSettings = INITIAL_SETTINGS
): Promise<SyncResult<SupabaseHydrationResult>> {
  if (inFlightHydration) {
    return inFlightHydration;
  }

  inFlightHydration = (async (): Promise<SyncResult<SupabaseHydrationResult>> => {
    try {
      const [roomsRes, bedsRes, appsRes, residentsRes, paymentsRes, staffRes] = await Promise.all([
        fetchAllRows<SupabaseRoomRow>('rooms', 'id', true),
        fetchAllRows<SupabaseBedRow>('beds', 'id', true),
        fetchAllRows<SupabaseApplicationRow>('applications', 'created_at', false),
        fetchAllRows<SupabaseResidentRow>('residents', 'created_at', false),
        fetchAllRows<SupabasePaymentRow>('payments', 'paid_at', false),
        fetchAllRows<SupabaseStaffUserRow>('staff_users', 'created_at', false),
      ]);

      const coreFailure = [roomsRes, bedsRes, appsRes, residentsRes, paymentsRes].find(
        (res) => !res.ok
      );
      if (coreFailure && !coreFailure.ok) {
        console.warn('[SupabaseSync] Could not load tables from Supabase:', coreFailure.error);
        return { ok: false, error: coreFailure.error };
      }

      if (!staffRes.ok) {
        console.warn('[SupabaseSync] Could not load staff_users from Supabase:', staffRes.error);
      }

      let roomRows = roomsRes.ok && roomsRes.data ? roomsRes.data : [];
      let bedRows = bedsRes.ok && bedsRes.data ? bedsRes.data : [];
      const appRows = appsRes.ok && appsRes.data ? appsRes.data : [];
      const residentRows = residentsRes.ok && residentsRes.data ? residentsRes.data : [];
      const paymentRows = paymentsRes.ok && paymentsRes.data ? paymentsRes.data : [];
      const staffRows = staffRes.ok && staffRes.data ? staffRes.data : [];

      const seedRooms = generateInitialRooms();

      // 1. Seed 56 rooms once if `rooms` table is empty
      if (roomRows.length === 0) {
        const rowsToInsert = seedRooms.map(roomToSupabaseRow);
        const seedRes = await upsertInBatches(
          'rooms',
          rowsToInsert as unknown as Record<string, unknown>[]
        );
        if (!seedRes.ok) {
          return { ok: false, error: seedRes.error };
        }
        roomRows = rowsToInsert;
      }

      // 2. Seed all beds (1–86 per floor across Floors 2–5, Available) once if `beds` table is empty
      if (bedRows.length === 0 && roomRows.length > 0) {
        const roomLookupByFloorNum = new Map<string, SupabaseRoomRow>();
        roomRows.forEach((rr) => {
          roomLookupByFloorNum.set(`${rr.floor}-${String(rr.room_number).trim()}`, rr);
        });

        const bedsToInsert: SupabaseBedRow[] = [];
        seedRooms.forEach((seedRoom) => {
          const matchedDbRoom = roomLookupByFloorNum.get(
            `${seedRoom.floor}-${String(seedRoom.roomNumber).trim()}`
          );
          const resolvedRoomId = matchedDbRoom ? matchedDbRoom.id : seedRoom.id;
          seedRoom.beds.forEach((b) => {
            bedsToInsert.push({
              id: b.id,
              room_id: resolvedRoomId,
              floor: seedRoom.floor,
              room_number: toNumericOrString(seedRoom.roomNumber) ?? seedRoom.roomNumber,
              bed_number: toNumericOrString(b.bedNumber) ?? b.bedNumber,
              status: 'Available',
              resident_id: null,
              application_id: null,
            });
          });
        });

        const bedSeedRes = await upsertInBatches(
          'beds',
          bedsToInsert as unknown as Record<string, unknown>[]
        );
        if (!bedSeedRes.ok) {
          return { ok: false, error: bedSeedRes.error };
        }
        bedRows = bedsToInsert;
      }

      // 3. Reconstruct Rooms & Beds
      const bedsByRoomId = new Map<string, SupabaseBedRow[]>();
      const bedsByFloorRoom = new Map<string, SupabaseBedRow[]>();
      const bedRowById = new Map<string, SupabaseBedRow>();

      bedRows.forEach((b) => {
        bedRowById.set(b.id, b);
        const byRoom = bedsByRoomId.get(b.room_id) || [];
        byRoom.push(b);
        bedsByRoomId.set(b.room_id, byRoom);

        const frKey = `${b.floor}-${String(b.room_number).trim()}`;
        const byFr = bedsByFloorRoom.get(frKey) || [];
        byFr.push(b);
        bedsByFloorRoom.set(frKey, byFr);
      });

      const residentRowById = new Map<string, SupabaseResidentRow>();
      const residentRowByBedId = new Map<string, SupabaseResidentRow>();
      const residentRowByAppId = new Map<string, SupabaseResidentRow>();
      residentRows.forEach((r) => {
        residentRowById.set(r.id, r);
        if (r.bed_id) residentRowByBedId.set(r.bed_id, r);
        if (r.application_id) residentRowByAppId.set(r.application_id, r);
      });

      const sortNumericAsc = (a: string | number, b: string | number): number => {
        const na = Number(a);
        const nb = Number(b);
        if (!Number.isNaN(na) && !Number.isNaN(nb)) return na - nb;
        return String(a).localeCompare(String(b));
      };

      const sortedRoomRows = [...roomRows].sort((a, b) => {
        if (a.floor !== b.floor) return a.floor - b.floor;
        return sortNumericAsc(a.room_number, b.room_number);
      });

      const hydratedRooms: Room[] = sortedRoomRows.map((rr) => {
        const roomType = parseTierFromDb(rr.tier);
        const roomNumberStr = String(rr.room_number);
        const matchedBedRows =
          bedsByRoomId.get(rr.id) ||
          bedsByFloorRoom.get(`${rr.floor}-${roomNumberStr.trim()}`) ||
          [];

        const sortedBeds = [...matchedBedRows].sort((a, b) =>
          sortNumericAsc(a.bed_number, b.bed_number)
        );

        const beds: Bed[] = sortedBeds.map((br) => {
          const linkedResident =
            (br.resident_id ? residentRowById.get(br.resident_id) : undefined) ||
            residentRowByBedId.get(br.id);

          let status = parseBedStatusFromDb(br.status);
          if (linkedResident) {
            status = 'occupied';
          } else if (status === 'occupied' && !br.resident_id) {
            status = 'available';
          }

          const bedNumVal = Number(br.bed_number);
          return {
            id: br.id,
            roomId: rr.id,
            bedNumber: Number.isNaN(bedNumVal) ? String(br.bed_number) : bedNumVal,
            bedIdentifier: String(br.bed_number),
            status,
            studentId: linkedResident?.id || (status === 'occupied' ? br.resident_id || undefined : undefined),
            studentName: linkedResident?.full_name || undefined,
          };
        });

        const priceMonthly =
          safeAmount(rr.monthly_rate, 0) > 0
            ? safeAmount(rr.monthly_rate)
            : settings.roomTariffs?.[roomType] ?? INITIAL_SETTINGS.roomTariffs[roomType];

        return {
          id: rr.id,
          roomNumber: roomNumberStr,
          floor: Number(rr.floor) || 2,
          type: roomType,
          capacity: Number(rr.capacity) || beds.length || 6,
          priceMonthly,
          beds,
          status: 'available',
        };
      });

      const roomById = new Map<string, Room>();
      const roomByFloorNum = new Map<string, Room>();
      const bedToRoom = new Map<string, { room: Room; bed: Bed }>();
      hydratedRooms.forEach((rm) => {
        roomById.set(rm.id, rm);
        roomByFloorNum.set(`${rm.floor}-${rm.roomNumber.trim()}`, rm);
        rm.beds.forEach((b) => {
          bedToRoom.set(b.id, { room: rm, bed: b });
        });
      });

      // 4. Reconstruct Applications
      const sortedAppRows = [...appRows].sort((a, b) =>
        String(b.created_at || '').localeCompare(String(a.created_at || ''))
      );

      const hydratedApplications: Application[] = sortedAppRows.map((ar) => {
        const prefType = parseTierFromDb(ar.tier);
        const linkedRes = residentRowByAppId.get(ar.id);
        const assignedBedInfo = ar.assigned_bed_id
          ? bedToRoom.get(ar.assigned_bed_id)
          : linkedRes?.bed_id
          ? bedToRoom.get(linkedRes.bed_id)
          : undefined;

        const assignedBedRow = ar.assigned_bed_id ? bedRowById.get(ar.assigned_bed_id) : undefined;
        const resolvedRoomNum =
          assignedBedInfo?.room.roomNumber ||
          (assignedBedRow ? String(assignedBedRow.room_number) : undefined) ||
          (linkedRes?.room_number != null ? String(linkedRes.room_number) : undefined);
        const resolvedBedIdent =
          assignedBedInfo?.bed.bedIdentifier ||
          (assignedBedRow ? String(assignedBedRow.bed_number) : undefined) ||
          (linkedRes?.bed_number != null ? String(linkedRes.bed_number) : undefined);
        const resolvedBedNum = resolvedBedIdent ? Number(resolvedBedIdent) : undefined;

        const phoneKey = normalizePhoneKey(ar.phone || '');
        const formattedPhone =
          phoneKey.length >= 9 ? formatUzPhoneDisplay(ar.phone) : ar.phone || '';

        return {
          id: ar.id,
          fullName: ar.full_name || '',
          phone: formattedPhone,
          birthDate: ar.birth_date ? normalizeToDisplayDate(ar.birth_date) : '',
          passportNumber: (ar.passport || '').toUpperCase(),
          university: ar.university || '',
          faculty: ar.faculty || '',
          degreeLevel: ar.degree || 'Bakalavr',
          course:
            ar.course !== null && ar.course !== undefined && /^\d+$/.test(String(ar.course))
              ? Number(ar.course)
              : ar.course || 1,
          group: ar.group_name || '',
          parentPhone: ar.parent_phone || '',
          permanentAddress: ar.address || '',
          status: parseApplicationStatusFromDb(ar.status),
          submittedAt: formatCreatedAtDisplay(ar.created_at),
          preferredRoomType: prefType,
          monthlyTariff:
            linkedRes && safeAmount(linkedRes.monthly_rate, 0) > 0
              ? safeAmount(linkedRes.monthly_rate)
              : settings.roomTariffs?.[prefType] ?? INITIAL_SETTINGS.roomTariffs[prefType],
          studentId: linkedRes?.id,
          assignedRoomNumber: resolvedRoomNum,
          assignedBedNumber:
            resolvedBedNum !== undefined && !Number.isNaN(resolvedBedNum)
              ? resolvedBedNum
              : undefined,
          assignedBedIdentifier: resolvedBedIdent,
          tempLogin: linkedRes ? formattedPhone : undefined,
          tempPassword: linkedRes?.password || undefined,
        };
      });

      // 5. Reconstruct Base Students (Residents)
      const sortedResidentRows = [...residentRows].sort((a, b) =>
        String(b.created_at || '').localeCompare(String(a.created_at || ''))
      );

      const baseStudents: Student[] = sortedResidentRows.map((rr) => {
        const bedInfo = rr.bed_id ? bedToRoom.get(rr.bed_id) : undefined;
        const matchedRoom =
          bedInfo?.room ||
          (rr.floor != null && rr.room_number != null
            ? roomByFloorNum.get(`${rr.floor}-${String(rr.room_number).trim()}`)
            : undefined);

        const roomType: RoomType = matchedRoom?.type || parseTierFromDb(rr.tier);
        const monthlyTariff =
          safeAmount(rr.monthly_rate, 0) > 0
            ? safeAmount(rr.monthly_rate)
            : matchedRoom?.priceMonthly ??
              settings.roomTariffs?.[roomType] ??
              INITIAL_SETTINGS.roomTariffs[roomType];

        const phoneKey = normalizePhoneKey(rr.phone || '');
        const formattedPhone =
          phoneKey.length >= 9 ? formatUzPhoneDisplay(rr.phone) : rr.phone || '';

        const bedIdent =
          bedInfo?.bed.bedIdentifier ||
          (rr.bed_number !== null && rr.bed_number !== undefined ? String(rr.bed_number) : undefined);
        const bedNumParsed = bedIdent !== undefined ? Number(bedIdent) : undefined;

        const paidUntilIso = toSupabaseDateOrNull(rr.paid_until) || '';
        const createdDateIso =
          extractDatePart(rr.created_at || '') || new Date().toISOString().slice(0, 10);

        return {
          id: rr.id,
          applicationId: rr.application_id || undefined,
          fullName: rr.full_name || '',
          phone: formattedPhone,
          birthDate: rr.birth_date ? normalizeToDisplayDate(rr.birth_date) : '',
          passportNumber: (rr.passport || '').toUpperCase(),
          university: rr.university || '',
          faculty: rr.faculty || '',
          degreeLevel: rr.degree || 'Bakalavr',
          course:
            rr.course !== null && rr.course !== undefined && /^\d+$/.test(String(rr.course))
              ? Number(rr.course)
              : rr.course || 1,
          group: rr.group_name || '',
          parentPhone: rr.parent_phone || '',
          permanentAddress: rr.address || '',
          status: 'active',
          roomId: matchedRoom?.id,
          bedId: rr.bed_id || undefined,
          roomNumber:
            matchedRoom?.roomNumber ||
            (rr.room_number !== null && rr.room_number !== undefined
              ? String(rr.room_number)
              : undefined),
          bedNumber:
            bedNumParsed !== undefined && !Number.isNaN(bedNumParsed) ? bedNumParsed : bedIdent,
          bedIdentifier: bedIdent,
          floor: matchedRoom?.floor ?? (rr.floor !== null ? Number(rr.floor) : undefined),
          roomType,
          monthlyTariff,
          paidUntil: paidUntilIso,
          nextPaymentDueDate: paidUntilIso,
          nextPaymentDate: paidUntilIso,
          debtAmount: 0,
          createdAt: createdDateIso,
          tempLogin: formattedPhone,
          tempPassword: rr.password || undefined,
        };
      });

      const studentById = new Map<string, Student>();
      baseStudents.forEach((s) => studentById.set(s.id, s));

      // 6. Reconstruct Payments
      const hydratedPayments: Payment[] = paymentRows
        .map((pr): Payment => {
          const std = studentById.get(pr.resident_id);
          const localDateTime = fromSupabaseTimestampToLocalDateTime(pr.paid_at);
          const dateOnly = extractDatePart(localDateTime);
          const timeOnly = extractTimePart(localDateTime);
          const periodMonth = parsePeriodLabelFromDb(pr.period_label);
          const method = parseMethodFromDb(pr.method);
          const paidUntilIso =
            toSupabaseDateOrNull(pr.paid_until) || addDaysToDateStr(localDateTime, 30);

          return {
            id: pr.id,
            studentId: pr.resident_id,
            studentName: std?.fullName || 'Rezident',
            floor: std?.floor,
            roomNumber: std?.roomNumber || '---',
            bedLabel:
              std?.bedIdentifier || (std?.bedNumber != null ? String(std.bedNumber) : undefined),
            amount: safeAmount(pr.amount, 0),
            paymentDate: localDateTime,
            paymentTime: timeOnly,
            date: dateOnly,
            paidUntil: paidUntilIso,
            type: 'income',
            periodMonth,
            paymentMethod: method,
            recordedBy: 'Admin',
            status: 'completed',
            notes: pr.note || undefined,
          };
        })
        .sort(comparePaymentsChronoDesc);

      // 7. Reconstruct Contracts for placed residents
      const hydratedContracts: Contract[] = [];
      baseStudents.forEach((s) => {
        if (s.roomNumber && (s.bedIdentifier || s.bedNumber !== undefined)) {
          const bedLabel = s.bedIdentifier || String(s.bedNumber);
          hydratedContracts.push({
            id: `cnt-${s.id}`,
            contractNumber: `RC-2026/${s.roomNumber}-${bedLabel}`,
            studentId: s.id,
            studentName: s.fullName,
            passportNumber: s.passportNumber,
            roomNumber: s.roomNumber,
            bedNumber: s.bedNumber ?? bedLabel,
            bedIdentifier: bedLabel,
            roomType: s.roomType || 'comfort',
            tariffMonthly: s.monthlyTariff,
            startDate: s.createdAt || new Date().toISOString().slice(0, 10),
            endDate: '2027-06-30',
            status: 'active',
            createdAt: s.createdAt || new Date().toISOString().slice(0, 10),
          });
        }
      });

      // 8. Reconstruct Billing Ledgers & sync final Student financial snapshot
      const hydratedLedgers: Record<string, StudentBillingLedger> = {};
      const nowIso = new Date().toISOString();

      const finalStudents: Student[] = baseStudents.map((s) => {
        const stdPayments = hydratedPayments.filter((p) => p.studentId === s.id);
        const room = s.roomId ? roomById.get(s.roomId) : undefined;
        const defaultTierRate =
          (s.roomType ? settings.roomTariffs?.[s.roomType] : undefined) ??
          room?.priceMonthly ??
          s.monthlyTariff;
        const hasRateOverride =
          s.monthlyTariff > 0 && defaultTierRate > 0 && s.monthlyTariff !== defaultTierRate;

        const monthsMap: Record<string, MonthlyBillingEntry> = {};
        ACADEMIC_BILLING_MONTHS.forEach((m) => {
          const monthPayments = stdPayments.filter((p) => p.periodMonth === m.period);
          const totalPaidForMonth = monthPayments.reduce((acc, p) => acc + safeAmount(p.amount), 0);
          if (totalPaidForMonth > 0) {
            const latestForMonth = monthPayments[0];
            monthsMap[m.period] = {
              period: m.period,
              paidAmount: totalPaidForMonth,
              status:
                s.monthlyTariff > 0 && totalPaidForMonth >= s.monthlyTariff ? 'paid' : 'partial',
              paymentDate: latestForMonth?.paymentDate,
              paidUntil:
                latestForMonth?.paidUntil ||
                (latestForMonth?.paymentDate
                  ? addDaysToDateStr(latestForMonth.paymentDate, 30)
                  : undefined),
              paymentMethod: latestForMonth?.paymentMethod || 'cash',
              notes: latestForMonth?.notes,
              updatedAt: nowIso,
            };
          } else {
            monthsMap[m.period] = {
              period: m.period,
              status: 'pending',
              paidAmount: 0,
            };
          }
        });

        const candidatePaidUntil: string[] = [];
        if (isValidIsoDate(s.paidUntil)) {
          candidatePaidUntil.push(s.paidUntil);
        }
        stdPayments.forEach((p) => {
          if (isValidIsoDate(p.paidUntil)) {
            candidatePaidUntil.push(p.paidUntil!);
          }
        });
        candidatePaidUntil.sort();
        const resolvedPaidUntil =
          candidatePaidUntil.length > 0
            ? candidatePaidUntil[candidatePaidUntil.length - 1]
            : undefined;

        const ledger: StudentBillingLedger = {
          studentId: s.id,
          ...(hasRateOverride ? { monthlyRateOverride: s.monthlyTariff } : {}),
          ...(resolvedPaidUntil ? { paidUntil: resolvedPaidUntil } : {}),
          months: monthsMap,
          updatedAt: nowIso,
        };
        hydratedLedgers[s.id] = ledger;

        const linkedApp = findLinkedApplication(s, hydratedApplications);
        const activeCnt = hydratedContracts.find((c) => c.studentId === s.id);
        const summary = computeStudentBillingSummary({
          entityId: s.id,
          student: s,
          application: linkedApp,
          contract: activeCnt,
          rooms: hydratedRooms,
          settings,
          payments: hydratedPayments,
          ledger,
        });

        const finalPaidUntil = summary.paidUntilDate || resolvedPaidUntil || '';
        const expiryInfo = computePaymentExpiryInfo(finalPaidUntil);
        const computedPaymentStatus: 'paid' | 'due_soon' | 'overdue' =
          expiryInfo.status === 'overdue'
            ? 'overdue'
            : expiryInfo.status === 'expiring_soon'
            ? 'due_soon'
            : expiryInfo.status === 'active'
            ? 'paid'
            : summary.remainingBalance > 0
            ? 'overdue'
            : 'paid';

        return {
          ...s,
          monthlyTariff: summary.monthlyRate,
          debtAmount: summary.remainingBalance,
          paymentStatus: computedPaymentStatus,
          paidUntil: finalPaidUntil,
          nextPaymentDueDate: finalPaidUntil,
          nextPaymentDate: finalPaidUntil,
          lastPaymentDate: summary.lastPaymentDate,
        };
      });

      const hydratedStaffUsers: StaffUser[] = [...staffRows]
        .sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')))
        .map(supabaseRowToStaffUser);

      return {
        ok: true,
        data: {
          rooms: hydratedRooms,
          applications: hydratedApplications,
          students: finalStudents,
          payments: hydratedPayments,
          billingLedgers: hydratedLedgers,
          contracts: hydratedContracts,
          staffUsers: hydratedStaffUsers,
        },
      };
    } catch (err) {
      const msg = formatSupabaseError('Startup sync', err);
      console.warn(`[SupabaseSync] ${msg}`);
      return { ok: false, error: msg };
    } finally {
      inFlightHydration = null;
    }
  })();

  return inFlightHydration;
}

export async function loadAndSeedSupabaseData(
  settings: DormSettings = INITIAL_SETTINGS
): Promise<SupabaseHydrationResult | null> {
  const res = await loadAndSeedSupabaseDataDetailed(settings);
  return res.ok && res.data ? res.data : null;
}

// ==========================================
// MUTATION PERSISTENCE HELPERS (VERIFIED & FK-SAFE)
// ==========================================

export async function syncUpsertApplication(
  app: Application,
  assignedBedId?: string | null
): Promise<SyncResult<SupabaseApplicationRow>> {
  try {
    const row = applicationToSupabaseRow(app, assignedBedId);
    const { data, error } = await supabase
      .from('applications')
      .upsert(row, { onConflict: 'id' })
      .select('*')
      .maybeSingle();

    if (error) {
      const msg = formatSupabaseError('Save application', error);
      console.error(`[SupabaseSync] ${msg}`);
      return { ok: false, error: msg };
    }
    if (!data) {
      const msg = `Save application (${row.id}): Supabase returned no verified record. Check RLS policies.`;
      console.error(`[SupabaseSync] ${msg}`);
      return { ok: false, error: msg };
    }
    return { ok: true, data: data as SupabaseApplicationRow };
  } catch (err) {
    const msg = formatSupabaseError('Save application', err);
    console.error(`[SupabaseSync] ${msg}`);
    return { ok: false, error: msg };
  }
}

export async function syncUpdateApplication(
  id: string,
  updates: { status?: ApplicationStatus; assigned_bed_id?: string | null }
): Promise<SyncResult<SupabaseApplicationRow>> {
  try {
    const payload: Record<string, unknown> = {};
    if (updates.status !== undefined) payload.status = updates.status;
    if (updates.assigned_bed_id !== undefined) {
      payload.assigned_bed_id = cleanOptionalId(updates.assigned_bed_id);
    }
    if (Object.keys(payload).length === 0) return { ok: true };

    const { data, error } = await supabase
      .from('applications')
      .update(payload)
      .eq('id', cleanRequiredText(id))
      .select('*')
      .maybeSingle();

    if (error) {
      const msg = formatSupabaseError('Update application', error);
      console.error(`[SupabaseSync] ${msg}`);
      return { ok: false, error: msg };
    }
    if (!data) {
      const msg = `Update application (${id}): Record not found or blocked by RLS policy.`;
      console.error(`[SupabaseSync] ${msg}`);
      return { ok: false, error: msg };
    }
    return { ok: true, data: data as SupabaseApplicationRow };
  } catch (err) {
    const msg = formatSupabaseError('Update application', err);
    console.error(`[SupabaseSync] ${msg}`);
    return { ok: false, error: msg };
  }
}

export async function syncUpsertResident(
  student: Student
): Promise<SyncResult<SupabaseResidentRow>> {
  try {
    const row = studentToSupabaseRow(student);
    const { data, error } = await supabase
      .from('residents')
      .upsert(row, { onConflict: 'id' })
      .select('*')
      .maybeSingle();

    if (error) {
      const msg = formatSupabaseError('Save resident', error);
      console.error(`[SupabaseSync] ${msg}`);
      return { ok: false, error: msg };
    }
    if (!data) {
      const msg = `Save resident (${row.id}): Supabase returned no verified record. Check RLS policies.`;
      console.error(`[SupabaseSync] ${msg}`);
      return { ok: false, error: msg };
    }
    return { ok: true, data: data as SupabaseResidentRow };
  } catch (err) {
    const msg = formatSupabaseError('Save resident', err);
    console.error(`[SupabaseSync] ${msg}`);
    return { ok: false, error: msg };
  }
}

export async function syncUpdateResidentPaidUntil(
  residentId: string,
  paidUntil?: string | null,
  monthlyRate?: number
): Promise<SyncResult<{ id: string; paid_until: string | null; monthly_rate: number }>> {
  try {
    const payload: Record<string, unknown> = {
      paid_until: toSupabaseDateOrNull(paidUntil),
    };
    if (monthlyRate !== undefined && Number.isFinite(monthlyRate) && monthlyRate > 0) {
      payload.monthly_rate = safeAmount(monthlyRate);
    }

    const { data, error } = await supabase
      .from('residents')
      .update(payload)
      .eq('id', cleanRequiredText(residentId))
      .select('id, paid_until, monthly_rate')
      .maybeSingle();

    if (error) {
      const msg = formatSupabaseError('Update resident payment status', error);
      console.error(`[SupabaseSync] ${msg}`);
      return { ok: false, error: msg };
    }
    if (!data) {
      const msg = `Update resident payment status (${residentId}): Resident record not found or blocked by RLS policy.`;
      console.error(`[SupabaseSync] ${msg}`);
      return { ok: false, error: msg };
    }
    return {
      ok: true,
      data: data as { id: string; paid_until: string | null; monthly_rate: number },
    };
  } catch (err) {
    const msg = formatSupabaseError('Update resident payment status', err);
    console.error(`[SupabaseSync] ${msg}`);
    return { ok: false, error: msg };
  }
}

export async function syncUpdateBedAssignment(params: {
  bedId: string;
  status: BedStatus;
  residentId: string | null;
  applicationId?: string | null;
}): Promise<SyncResult<SupabaseBedRow>> {
  try {
    const cleanBedId = cleanRequiredText(params.bedId);
    const { data, error } = await supabase
      .from('beds')
      .update({
        status: formatBedStatusForDb(params.status),
        resident_id: cleanOptionalId(params.residentId),
        application_id: cleanOptionalId(params.applicationId),
      })
      .eq('id', cleanBedId)
      .select('*')
      .maybeSingle();

    if (error) {
      const msg = formatSupabaseError('Update bed assignment', error);
      console.error(`[SupabaseSync] ${msg}`);
      return { ok: false, error: msg };
    }
    if (!data) {
      const msg = `Update bed assignment (${cleanBedId}): Bed not found or blocked by RLS policy.`;
      console.error(`[SupabaseSync] ${msg}`);
      return { ok: false, error: msg };
    }
    return { ok: true, data: data as SupabaseBedRow };
  } catch (err) {
    const msg = formatSupabaseError('Update bed assignment', err);
    console.error(`[SupabaseSync] ${msg}`);
    return { ok: false, error: msg };
  }
}

export async function syncUpsertPayments(
  paymentsToSave: Payment[]
): Promise<SyncResult<SupabasePaymentRow[]>> {
  if (!paymentsToSave.length) return { ok: true, data: [] };
  try {
    const rows = paymentsToSave.map(paymentToSupabaseRow);
    const { data, error } = await supabase
      .from('payments')
      .upsert(rows, { onConflict: 'id' })
      .select('*');

    if (error) {
      const msg = formatSupabaseError('Save payment(s)', error);
      console.error(`[SupabaseSync] ${msg}`);
      return { ok: false, error: msg };
    }
    if (!Array.isArray(data) || data.length < rows.length) {
      const msg = `Save payment(s): Expected ${rows.length} verified row(s), Supabase returned ${Array.isArray(data) ? data.length : 0}. Check RLS policies.`;
      console.error(`[SupabaseSync] ${msg}`);
      return { ok: false, error: msg };
    }
    return { ok: true, data: data as SupabasePaymentRow[] };
  } catch (err) {
    const msg = formatSupabaseError('Save payment(s)', err);
    console.error(`[SupabaseSync] ${msg}`);
    return { ok: false, error: msg };
  }
}

export async function syncCreateResidentWithPlacement(params: {
  student: Student;
  bedId?: string;
  initialPayments?: Payment[];
}): Promise<SyncResult<{ resident: SupabaseResidentRow }>> {
  // 1. Insert resident first (satisfies beds.resident_id and payments.resident_id FKs)
  const residentRes = await syncUpsertResident(params.student);
  if (!residentRes.ok || !residentRes.data) {
    return { ok: false, error: residentRes.ok ? 'Failed to verify resident save.' : residentRes.error };
  }

  // 2. Mark selected bed as Occupied
  if (params.bedId) {
    const bedRes = await syncUpdateBedAssignment({
      bedId: params.bedId,
      status: 'occupied',
      residentId: params.student.id,
      applicationId: params.student.applicationId || null,
    });
    if (!bedRes.ok) {
      // Best-effort rollback of newly created resident so database stays consistent
      await supabase.from('residents').delete().eq('id', params.student.id);
      return { ok: false, error: bedRes.error };
    }
  }

  // 3. Insert initial payment(s) if entered and verify paid_until update
  if (params.initialPayments && params.initialPayments.length > 0) {
    const payRes = await syncUpsertPayments(params.initialPayments);
    if (!payRes.ok) {
      // Best-effort rollback of bed + resident
      if (params.bedId) {
        await supabase
          .from('beds')
          .update({ status: 'Available', resident_id: null, application_id: null })
          .eq('id', params.bedId);
      }
      await supabase.from('residents').delete().eq('id', params.student.id);
      return { ok: false, error: payRes.error };
    }

    if (params.student.paidUntil) {
      const paidUntilRes = await syncUpdateResidentPaidUntil(
        params.student.id,
        params.student.paidUntil,
        params.student.monthlyTariff
      );
      if (!paidUntilRes.ok) {
        return { ok: false, error: paidUntilRes.error };
      }
    }
  }

  return { ok: true, data: { resident: residentRes.data } };
}

export async function syncAssignBedFlow(params: {
  student: Student;
  newBedId: string;
  oldBedId?: string;
  applicationId?: string;
  initialPayments?: Payment[];
  replacedPeriod?: string;
}): Promise<SyncResult<SupabaseResidentRow>> {
  // 1. Upsert resident with room/bed placement, password, and paid_until
  const residentRes = await syncUpsertResident(params.student);
  if (!residentRes.ok || !residentRes.data) {
    return { ok: false, error: residentRes.ok ? 'Failed to verify resident placement.' : residentRes.error };
  }

  // 2. Release previous bed if changing beds
  if (params.oldBedId && params.oldBedId !== params.newBedId) {
    const oldBedRes = await syncUpdateBedAssignment({
      bedId: params.oldBedId,
      status: 'available',
      residentId: null,
      applicationId: null,
    });
    if (!oldBedRes.ok) {
      return { ok: false, error: oldBedRes.error };
    }
  }

  // 3. Occupy new bed
  const newBedRes = await syncUpdateBedAssignment({
    bedId: params.newBedId,
    status: 'occupied',
    residentId: params.student.id,
    applicationId: params.applicationId || null,
  });
  if (!newBedRes.ok) {
    return { ok: false, error: newBedRes.error };
  }

  // 4. Update linked application status + assigned_bed_id
  if (params.applicationId) {
    const appRes = await syncUpdateApplication(params.applicationId, {
      status: 'approved',
      assigned_bed_id: params.newBedId,
    });
    if (!appRes.ok) {
      return { ok: false, error: appRes.error };
    }
  }

  // 5. Persist initial payment(s) safely: UPSERT FIRST, then clean up only superseded period rows
  if (params.initialPayments && params.initialPayments.length > 0) {
    const payRes = await syncUpsertPayments(params.initialPayments);
    if (!payRes.ok) {
      return { ok: false, error: payRes.error };
    }

    if (params.replacedPeriod) {
      const savedIds = new Set(params.initialPayments.map((p) => p.id));
      const { data: existingForPeriod, error: fetchErr } = await supabase
        .from('payments')
        .select('id')
        .eq('resident_id', params.student.id)
        .eq('period_label', params.replacedPeriod);

      if (fetchErr) {
        return { ok: false, error: formatSupabaseError('Verify replaced period payments', fetchErr) };
      }

      const staleIds = (existingForPeriod || [])
        .map((r: { id: string }) => String(r.id))
        .filter((id) => !savedIds.has(id));

      if (staleIds.length > 0) {
        const { error: delErr } = await supabase
          .from('payments')
          .delete()
          .eq('resident_id', params.student.id)
          .in('id', staleIds);
        if (delErr) {
          return { ok: false, error: formatSupabaseError('Clean up replaced period payment', delErr) };
        }
      }
    }

    if (params.student.paidUntil) {
      const paidUntilRes = await syncUpdateResidentPaidUntil(
        params.student.id,
        params.student.paidUntil,
        params.student.monthlyTariff
      );
      if (!paidUntilRes.ok) {
        return { ok: false, error: paidUntilRes.error };
      }
    }
  }

  return { ok: true, data: residentRes.data };
}

export async function syncRecordPaymentFlow(params: {
  payment: Payment;
  residentId: string;
  paidUntil?: string;
  monthlyRate?: number;
  hasResidentRecord: boolean;
}): Promise<SyncResult<SupabasePaymentRow>> {
  const payRes = await syncUpsertPayments([params.payment]);
  if (!payRes.ok || !payRes.data || payRes.data.length === 0) {
    return { ok: false, error: payRes.ok ? 'Payment write could not be verified.' : payRes.error };
  }

  if (params.hasResidentRecord) {
    const updRes = await syncUpdateResidentPaidUntil(
      params.residentId,
      params.paidUntil,
      params.monthlyRate
    );
    if (!updRes.ok) {
      return { ok: false, error: updRes.error };
    }
  }

  return { ok: true, data: payRes.data[0] };
}

/**
 * Safe diff-based ledger sync for a single resident:
 * NEVER deletes existing payments before verifying the new/updated rows are saved in Supabase.
 * NEVER touches any other resident's payment rows.
 */
export async function syncReplaceResidentPayments(params: {
  residentId: string;
  payments: Payment[];
  paidUntil?: string;
  monthlyRate?: number;
  hasResidentRecord: boolean;
}): Promise<SyncResult<SupabasePaymentRow[]>> {
  try {
    const cleanResidentId = cleanRequiredText(params.residentId);

    // 1. Fetch existing payment IDs strictly for THIS resident
    const { data: existingRows, error: fetchErr } = await supabase
      .from('payments')
      .select('id')
      .eq('resident_id', cleanResidentId);

    if (fetchErr) {
      const msg = formatSupabaseError('Fetch resident payments', fetchErr);
      console.error(`[SupabaseSync] ${msg}`);
      return { ok: false, error: msg };
    }

    const existingIds = (existingRows || []).map((r: { id: string }) => String(r.id));

    // 2. UPSERT all kept/new payments FIRST so a failed write NEVER destroys historical rows
    let verifiedRows: SupabasePaymentRow[] = [];
    if (params.payments.length > 0) {
      const upsertRes = await syncUpsertPayments(params.payments);
      if (!upsertRes.ok) {
        return { ok: false, error: upsertRes.error };
      }
      verifiedRows = upsertRes.data || [];
    }

    // 3. Delete ONLY specific payment IDs explicitly removed from THIS resident's ledger
    const keepIds = new Set(params.payments.map((p) => p.id));
    const idsToDelete = existingIds.filter((id) => !keepIds.has(id));
    if (idsToDelete.length > 0) {
      const { error: delErr } = await supabase
        .from('payments')
        .delete()
        .eq('resident_id', cleanResidentId)
        .in('id', idsToDelete);

      if (delErr) {
        const msg = formatSupabaseError('Remove obsolete payment rows', delErr);
        console.error(`[SupabaseSync] ${msg}`);
        return { ok: false, error: msg };
      }
    }

    // 4. Update resident's paid_until & monthly_rate
    if (params.hasResidentRecord) {
      const updRes = await syncUpdateResidentPaidUntil(
        cleanResidentId,
        params.paidUntil,
        params.monthlyRate
      );
      if (!updRes.ok) {
        return { ok: false, error: updRes.error };
      }
    }

    return { ok: true, data: verifiedRows };
  } catch (err) {
    const msg = formatSupabaseError('Sync resident billing ledger', err);
    console.error(`[SupabaseSync] ${msg}`);
    return { ok: false, error: msg };
  }
}

export async function syncDeleteResidentCascade(params: {
  residentId: string;
  bedId?: string;
  linkedAppIds?: string[];
}): Promise<SyncResult<void>> {
  try {
    const cleanResidentId = cleanRequiredText(params.residentId);

    // 1. Release assigned bed(s) back to Available first (clears beds.resident_id FK)
    if (params.bedId) {
      const bedRes = await syncUpdateBedAssignment({
        bedId: params.bedId,
        status: 'available',
        residentId: null,
        applicationId: null,
      });
      if (!bedRes.ok) {
        return { ok: false, error: bedRes.error };
      }
    }

    const { error: bedByResErr } = await supabase
      .from('beds')
      .update({ status: 'Available', resident_id: null, application_id: null })
      .eq('resident_id', cleanResidentId);
    if (bedByResErr) {
      return { ok: false, error: formatSupabaseError('Release resident beds', bedByResErr) };
    }

    // 2. Delete resident's payments (clears payments.resident_id FK)
    const { error: payDelErr } = await supabase
      .from('payments')
      .delete()
      .eq('resident_id', cleanResidentId);
    if (payDelErr) {
      return { ok: false, error: formatSupabaseError('Delete resident payments', payDelErr) };
    }

    // 3. Delete resident row
    const { error: resDelErr } = await supabase
      .from('residents')
      .delete()
      .eq('id', cleanResidentId);
    if (resDelErr) {
      return { ok: false, error: formatSupabaseError('Delete resident', resDelErr) };
    }

    // 4. Delete linked application(s) if any
    if (params.linkedAppIds && params.linkedAppIds.length > 0) {
      const { error: appPayErr } = await supabase
        .from('payments')
        .delete()
        .in('resident_id', params.linkedAppIds);
      if (appPayErr) {
        return { ok: false, error: formatSupabaseError('Delete linked application payments', appPayErr) };
      }

      const { error: appBedErr } = await supabase
        .from('beds')
        .update({ status: 'Available', resident_id: null, application_id: null })
        .in('application_id', params.linkedAppIds);
      if (appBedErr) {
        return { ok: false, error: formatSupabaseError('Release linked application beds', appBedErr) };
      }

      const { error: appDelErr } = await supabase
        .from('applications')
        .delete()
        .in('id', params.linkedAppIds);
      if (appDelErr) {
        return { ok: false, error: formatSupabaseError('Delete linked applications', appDelErr) };
      }
    }

    return { ok: true };
  } catch (err) {
    const msg = formatSupabaseError('Delete resident', err);
    console.error(`[SupabaseSync] ${msg}`);
    return { ok: false, error: msg };
  }
}

export async function syncDeleteApplicationCascade(params: {
  applicationId: string;
  linkedStudentIds?: string[];
  linkedBedIds?: string[];
}): Promise<SyncResult<void>> {
  try {
    const cleanAppId = cleanRequiredText(params.applicationId);
    const studentIds = params.linkedStudentIds || [];
    const bedIds = params.linkedBedIds || [];

    if (bedIds.length > 0) {
      const { error } = await supabase
        .from('beds')
        .update({ status: 'Available', resident_id: null, application_id: null })
        .in('id', bedIds);
      if (error) {
        return { ok: false, error: formatSupabaseError('Release beds for application', error) };
      }
    }

    const { error: appBedErr } = await supabase
      .from('beds')
      .update({ status: 'Available', resident_id: null, application_id: null })
      .eq('application_id', cleanAppId);
    if (appBedErr) {
      return { ok: false, error: formatSupabaseError('Release application beds', appBedErr) };
    }

    if (studentIds.length > 0) {
      const { error: stdBedErr } = await supabase
        .from('beds')
        .update({ status: 'Available', resident_id: null, application_id: null })
        .in('resident_id', studentIds);
      if (stdBedErr) {
        return { ok: false, error: formatSupabaseError('Release resident beds', stdBedErr) };
      }

      const { error: stdPayErr } = await supabase
        .from('payments')
        .delete()
        .in('resident_id', studentIds);
      if (stdPayErr) {
        return { ok: false, error: formatSupabaseError('Delete linked resident payments', stdPayErr) };
      }

      const { error: stdDelErr } = await supabase
        .from('residents')
        .delete()
        .in('id', studentIds);
      if (stdDelErr) {
        return { ok: false, error: formatSupabaseError('Delete linked residents', stdDelErr) };
      }
    }

    const { error: appPayErr } = await supabase
      .from('payments')
      .delete()
      .eq('resident_id', cleanAppId);
    if (appPayErr) {
      return { ok: false, error: formatSupabaseError('Delete application payments', appPayErr) };
    }

    const { error: appDelErr } = await supabase
      .from('applications')
      .delete()
      .eq('id', cleanAppId);
    if (appDelErr) {
      return { ok: false, error: formatSupabaseError('Delete application', appDelErr) };
    }

    return { ok: true };
  } catch (err) {
    const msg = formatSupabaseError('Delete application', err);
    console.error(`[SupabaseSync] ${msg}`);
    return { ok: false, error: msg };
  }
}

export async function syncReleaseBedCascade(params: {
  bedId: string;
  affectedStudentIds: string[];
  affectedAppIds: string[];
}): Promise<SyncResult<void>> {
  try {
    const bedRes = await syncUpdateBedAssignment({
      bedId: params.bedId,
      status: 'available',
      residentId: null,
      applicationId: null,
    });
    if (!bedRes.ok) {
      return { ok: false, error: bedRes.error };
    }

    if (params.affectedStudentIds.length > 0) {
      const { error } = await supabase
        .from('residents')
        .update({ bed_id: null, floor: null, room_number: null, bed_number: null })
        .in('id', params.affectedStudentIds);
      if (error) {
        return { ok: false, error: formatSupabaseError('Unassign resident from bed', error) };
      }
    }

    if (params.affectedAppIds.length > 0) {
      const { error } = await supabase
        .from('applications')
        .update({ assigned_bed_id: null })
        .in('id', params.affectedAppIds);
      if (error) {
        return { ok: false, error: formatSupabaseError('Unassign application from bed', error) };
      }
    }

    return { ok: true };
  } catch (err) {
    const msg = formatSupabaseError('Release bed', err);
    console.error(`[SupabaseSync] ${msg}`);
    return { ok: false, error: msg };
  }
}

export async function syncResetAllBeds(): Promise<SyncResult<void>> {
  try {
    const { error: bedErr } = await supabase
      .from('beds')
      .update({ status: 'Available', resident_id: null, application_id: null })
      .neq('id', '');
    if (bedErr) {
      return { ok: false, error: formatSupabaseError('Reset all beds', bedErr) };
    }

    const { error: resErr } = await supabase
      .from('residents')
      .update({ bed_id: null, floor: null, room_number: null, bed_number: null })
      .neq('id', '');
    if (resErr) {
      return { ok: false, error: formatSupabaseError('Clear resident room assignments', resErr) };
    }

    const { error: appErr } = await supabase
      .from('applications')
      .update({ assigned_bed_id: null })
      .neq('id', '');
    if (appErr) {
      return { ok: false, error: formatSupabaseError('Clear application bed assignments', appErr) };
    }

    return { ok: true };
  } catch (err) {
    const msg = formatSupabaseError('Reset all beds', err);
    console.error(`[SupabaseSync] ${msg}`);
    return { ok: false, error: msg };
  }
}

export async function syncUpsertRoomAndBeds(
  room: Room,
  removedBedIds: string[] = [],
  affectedStudents: Student[] = []
): Promise<SyncResult<SupabaseRoomRow>> {
  try {
    const roomRow = roomToSupabaseRow(room);
    const { data: savedRoom, error: roomErr } = await supabase
      .from('rooms')
      .upsert(roomRow, { onConflict: 'id' })
      .select('*')
      .maybeSingle();

    if (roomErr) {
      return { ok: false, error: formatSupabaseError('Save room', roomErr) };
    }
    if (!savedRoom) {
      return { ok: false, error: `Save room (${roomRow.id}): Supabase returned no verified record.` };
    }

    const bedRows = room.beds.map((b) => bedToSupabaseRow(b, room, null));
    if (bedRows.length > 0) {
      const { data: savedBeds, error: bedsErr } = await supabase
        .from('beds')
        .upsert(bedRows, { onConflict: 'id' })
        .select('id');
      if (bedsErr) {
        return { ok: false, error: formatSupabaseError('Save room beds', bedsErr) };
      }
      if (!Array.isArray(savedBeds) || savedBeds.length < bedRows.length) {
        return {
          ok: false,
          error: `Save room beds: Expected ${bedRows.length} verified beds, got ${Array.isArray(savedBeds) ? savedBeds.length : 0}.`,
        };
      }
    }

    if (removedBedIds.length > 0) {
      const { error: delBedErr } = await supabase
        .from('beds')
        .delete()
        .in('id', removedBedIds);
      if (delBedErr) {
        return { ok: false, error: formatSupabaseError('Delete removed beds', delBedErr) };
      }
    }

    if (affectedStudents.length > 0) {
      const stdResults = await Promise.all(affectedStudents.map((s) => syncUpsertResident(s)));
      const failedStd = stdResults.find((r) => !r.ok);
      if (failedStd && !failedStd.ok) {
        return { ok: false, error: failedStd.error };
      }
    }

    return { ok: true, data: savedRoom as SupabaseRoomRow };
  } catch (err) {
    const msg = formatSupabaseError('Save room & beds', err);
    console.error(`[SupabaseSync] ${msg}`);
    return { ok: false, error: msg };
  }
}

export async function syncDeleteRoomAndBeds(roomId: string): Promise<SyncResult<void>> {
  try {
    const cleanRoomId = cleanRequiredText(roomId);
    const { error: bedsErr } = await supabase.from('beds').delete().eq('room_id', cleanRoomId);
    if (bedsErr) {
      return { ok: false, error: formatSupabaseError('Delete room beds', bedsErr) };
    }

    const { error: roomErr } = await supabase.from('rooms').delete().eq('id', cleanRoomId);
    if (roomErr) {
      return { ok: false, error: formatSupabaseError('Delete room', roomErr) };
    }

    return { ok: true };
  } catch (err) {
    const msg = formatSupabaseError('Delete room', err);
    console.error(`[SupabaseSync] ${msg}`);
    return { ok: false, error: msg };
  }
}

export async function syncUpdateSingleBed(
  bedId: string,
  updates: { bedIdentifier?: string; status?: BedStatus }
): Promise<SyncResult<SupabaseBedRow>> {
  try {
    const payload: Record<string, unknown> = {};
    if (updates.bedIdentifier !== undefined) {
      payload.bed_number = toNumericOrString(updates.bedIdentifier) ?? updates.bedIdentifier.trim();
    }
    if (updates.status !== undefined) {
      payload.status = formatBedStatusForDb(updates.status);
    }
    if (Object.keys(payload).length === 0) return { ok: true };

    const { data, error } = await supabase
      .from('beds')
      .update(payload)
      .eq('id', cleanRequiredText(bedId))
      .select('*')
      .maybeSingle();

    if (error) {
      return { ok: false, error: formatSupabaseError('Update bed', error) };
    }
    if (!data) {
      return { ok: false, error: `Update bed (${bedId}): Record not found or blocked by RLS policy.` };
    }
    return { ok: true, data: data as SupabaseBedRow };
  } catch (err) {
    const msg = formatSupabaseError('Update bed', err);
    console.error(`[SupabaseSync] ${msg}`);
    return { ok: false, error: msg };
  }
}

export async function syncRoomTariffChanges(
  updatedRooms: Room[],
  updatedStudents: Student[]
): Promise<SyncResult<void>> {
  try {
    if (updatedRooms.length > 0) {
      const rows = updatedRooms.map(roomToSupabaseRow);
      const roomRes = await upsertInBatches('rooms', rows as unknown as Record<string, unknown>[]);
      if (!roomRes.ok) {
        return { ok: false, error: roomRes.error };
      }
    }
    if (updatedStudents.length > 0) {
      const resRows = updatedStudents.map(studentToSupabaseRow);
      const stdRes = await upsertInBatches('residents', resRows as unknown as Record<string, unknown>[]);
      if (!stdRes.ok) {
        return { ok: false, error: stdRes.error };
      }
    }
    return { ok: true };
  } catch (err) {
    const msg = formatSupabaseError('Save tariff settings', err);
    console.error(`[SupabaseSync] ${msg}`);
    return { ok: false, error: msg };
  }
}

// ==========================================
// STAFF_USERS TABLE SYNC & LOGIN VERIFICATION
// ==========================================

export async function fetchStaffUsersFromSupabase(): Promise<StaffUser[] | null> {
  const res = await fetchAllRows<SupabaseStaffUserRow>('staff_users', 'created_at', false);
  if (!res.ok || !res.data) {
    if (!res.ok) {
      console.warn('[SupabaseSync] Failed to fetch staff_users:', res.error);
    }
    return null;
  }
  return [...res.data]
    .sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')))
    .map(supabaseRowToStaffUser);
}

export async function syncInsertStaffUser(
  staff: StaffUser
): Promise<{ ok: boolean; error?: string; saved?: StaffUser }> {
  try {
    const row = staffUserToSupabaseRow(staff);
    const { data, error } = await supabase
      .from('staff_users')
      .upsert(row, { onConflict: 'id' })
      .select('*')
      .maybeSingle();

    if (error) {
      const msg = formatSupabaseError('Save staff account', error);
      console.error(`[SupabaseSync] ${msg}`);
      return { ok: false, error: msg };
    }
    if (!data) {
      const msg = `Save staff account (${row.login}): Supabase returned no verified record. Check RLS policies.`;
      console.error(`[SupabaseSync] ${msg}`);
      return { ok: false, error: msg };
    }
    return {
      ok: true,
      saved: supabaseRowToStaffUser(data as SupabaseStaffUserRow),
    };
  } catch (err) {
    const msg = formatSupabaseError('Save staff account', err);
    console.error(`[SupabaseSync] ${msg}`);
    return { ok: false, error: msg };
  }
}

export async function syncUpdateStaffUser(
  id: string,
  updates: {
    fullName?: string;
    roleTitle?: string;
    login?: string;
    password?: string;
    isActive?: boolean;
  }
): Promise<{ ok: boolean; error?: string; saved?: StaffUser }> {
  try {
    const payload: Record<string, unknown> = {};
    if (updates.fullName !== undefined) payload.full_name = updates.fullName.trim();
    if (updates.roleTitle !== undefined) payload.role_title = updates.roleTitle.trim();
    if (updates.login !== undefined) payload.login = updates.login.trim();
    if (updates.password !== undefined) payload.password = updates.password;
    if (updates.isActive !== undefined) payload.is_active = Boolean(updates.isActive);

    if (Object.keys(payload).length === 0) return { ok: true };

    const { data, error } = await supabase
      .from('staff_users')
      .update(payload)
      .eq('id', cleanRequiredText(id))
      .select('*')
      .maybeSingle();

    if (error) {
      const msg = formatSupabaseError('Update staff account', error);
      console.error(`[SupabaseSync] ${msg}`);
      return { ok: false, error: msg };
    }
    if (!data) {
      const msg = `Update staff account (${id}): Record not found or blocked by RLS policy.`;
      console.error(`[SupabaseSync] ${msg}`);
      return { ok: false, error: msg };
    }
    return { ok: true, saved: supabaseRowToStaffUser(data as SupabaseStaffUserRow) };
  } catch (err) {
    const msg = formatSupabaseError('Update staff account', err);
    console.error(`[SupabaseSync] ${msg}`);
    return { ok: false, error: msg };
  }
}

export async function syncDeleteStaffUser(id: string): Promise<{ ok: boolean; error?: string }> {
  try {
    const { data, error } = await supabase
      .from('staff_users')
      .delete()
      .eq('id', cleanRequiredText(id))
      .select('id');

    if (error) {
      const msg = formatSupabaseError('Delete staff account', error);
      console.error(`[SupabaseSync] ${msg}`);
      return { ok: false, error: msg };
    }
    if (!Array.isArray(data) || data.length === 0) {
      const msg = `Delete staff account (${id}): Record not found or blocked by RLS policy.`;
      console.error(`[SupabaseSync] ${msg}`);
      return { ok: false, error: msg };
    }
    return { ok: true };
  } catch (err) {
    const msg = formatSupabaseError('Delete staff account', err);
    console.error(`[SupabaseSync] ${msg}`);
    return { ok: false, error: msg };
  }
}

export type StaffLoginVerificationResult =
  | { status: 'ok'; staffUser: StaffUser }
  | { status: 'inactive'; staffUser: StaffUser }
  | { status: 'invalid_password' }
  | { status: 'not_found' };

/**
 * Verifies staff credentials against Supabase `staff_users` (falling back to cached records if offline).
 * Exact case-insensitive login matching in TypeScript avoids wildcard injection from SQL ILIKE.
 */
export async function verifyStaffLoginWithSupabase(
  loginInput: string,
  passwordInput: string,
  cachedStaffUsers: StaffUser[] = []
): Promise<StaffLoginVerificationResult> {
  const normalizedLogin = loginInput.trim().toLowerCase();
  if (!normalizedLogin || !passwordInput) {
    return { status: 'not_found' };
  }

  const remoteList = await fetchStaffUsersFromSupabase();
  const sourceList = remoteList !== null ? remoteList : cachedStaffUsers;

  const matched = sourceList.find(
    (u) => u.login.trim().toLowerCase() === normalizedLogin
  );
  if (!matched) {
    return { status: 'not_found' };
  }

  if (!matched.isActive) {
    return { status: 'inactive', staffUser: matched };
  }

  if (matched.password !== passwordInput) {
    return { status: 'invalid_password' };
  }

  return { status: 'ok', staffUser: matched };
}

// ==========================================
// RESIDENT LOGIN VERIFICATION & PASSWORD SYNC
// ==========================================

export function supabaseRowToBasicStudent(rr: SupabaseResidentRow): Student {
  const roomType: RoomType = parseTierFromDb(rr.tier);
  const phoneKey = normalizePhoneKey(rr.phone || '');
  const formattedPhone =
    phoneKey.length >= 9 ? formatUzPhoneDisplay(rr.phone) : String(rr.phone || '').trim();
  const bedIdent =
    rr.bed_number !== null && rr.bed_number !== undefined ? String(rr.bed_number) : undefined;
  const bedNumParsed = bedIdent !== undefined ? Number(bedIdent) : undefined;
  const paidUntilIso = toSupabaseDateOrNull(rr.paid_until) || '';
  const createdDateIso =
    extractDatePart(rr.created_at || '') || new Date().toISOString().slice(0, 10);

  return {
    id: String(rr.id),
    applicationId: rr.application_id || undefined,
    fullName: String(rr.full_name || '').trim(),
    phone: formattedPhone,
    birthDate: rr.birth_date ? normalizeToDisplayDate(rr.birth_date) : '',
    passportNumber: String(rr.passport || '').trim().toUpperCase(),
    university: String(rr.university || '').trim(),
    faculty: String(rr.faculty || '').trim(),
    degreeLevel: rr.degree || 'Bakalavr',
    course:
      rr.course !== null && rr.course !== undefined && /^\d+$/.test(String(rr.course))
        ? Number(rr.course)
        : rr.course || 1,
    group: String(rr.group_name || '').trim(),
    parentPhone: String(rr.parent_phone || '').trim(),
    permanentAddress: String(rr.address || '').trim(),
    status: 'active',
    bedId: rr.bed_id || undefined,
    roomNumber:
      rr.room_number !== null && rr.room_number !== undefined
        ? String(rr.room_number)
        : undefined,
    bedNumber:
      bedNumParsed !== undefined && !Number.isNaN(bedNumParsed) ? bedNumParsed : bedIdent,
    bedIdentifier: bedIdent,
    floor: rr.floor !== null && rr.floor !== undefined ? Number(rr.floor) : undefined,
    roomType,
    monthlyTariff:
      safeAmount(rr.monthly_rate, 0) > 0
        ? safeAmount(rr.monthly_rate)
        : INITIAL_SETTINGS.roomTariffs[roomType],
    paidUntil: paidUntilIso,
    nextPaymentDueDate: paidUntilIso,
    nextPaymentDate: paidUntilIso,
    debtAmount: 0,
    createdAt: createdDateIso,
    tempLogin: formattedPhone,
    tempPassword: rr.password ? String(rr.password).trim() : undefined,
  };
}

export async function syncUpdateResidentPassword(
  residentId: string,
  newPassword: string,
  fallbackStudent?: Student
): Promise<{ ok: boolean; error?: string }> {
  const trimmedPw = newPassword.trim();
  if (!trimmedPw) {
    return { ok: false, error: 'Empty password' };
  }
  try {
    const { data, error } = await supabase
      .from('residents')
      .update({ password: trimmedPw })
      .eq('id', cleanRequiredText(residentId))
      .select('id');

    if (error) {
      const msg = formatSupabaseError('Update resident password', error);
      console.error(`[SupabaseSync] ${msg}`);
      return { ok: false, error: msg };
    }

    if (!data || data.length === 0) {
      if (fallbackStudent) {
        const upsertRes = await syncUpsertResident({
          ...fallbackStudent,
          tempPassword: trimmedPw,
        });
        if (!upsertRes.ok) {
          return { ok: false, error: upsertRes.error };
        }
        return { ok: true };
      }
      return {
        ok: false,
        error: `Update resident password (${residentId}): Resident not found or blocked by RLS policy.`,
      };
    }

    return { ok: true };
  } catch (err) {
    const msg = formatSupabaseError('Update resident password', err);
    console.error(`[SupabaseSync] ${msg}`);
    return { ok: false, error: msg };
  }
}

export type ResidentLoginVerificationResult =
  | { status: 'ok'; resident: Student }
  | { status: 'invalid_password' }
  | { status: 'no_password'; resident: Student }
  | { status: 'not_found' };

/**
 * Queries ALL Supabase `residents` rows (paginated, no 1000-row cutoff) during login
 * and matches residents by normalized phone (last 9 digits, stripped +, 998, spaces, dashes,
 * parentheses, or exact), passport, or application ID, then verifies trimmed password against `residents.password`.
 */
export async function verifyResidentLoginWithSupabase(
  identifierInput: string,
  passwordInput: string,
  cachedStudents: Student[] = []
): Promise<ResidentLoginVerificationResult> {
  const trimmedId = identifierInput.trim();
  const trimmedPassword = passwordInput.trim();
  if (!trimmedId || !trimmedPassword) {
    return { status: 'not_found' };
  }

  const loweredId = trimmedId.toLowerCase();
  let sourceStudents: Student[] = [];

  try {
    const res = await fetchAllRows<SupabaseResidentRow>('residents', 'created_at', false);
    if (res.ok && Array.isArray(res.data)) {
      const rows = [...res.data].sort((a, b) =>
        String(b.created_at || '').localeCompare(String(a.created_at || ''))
      );
      sourceStudents = rows.map(supabaseRowToBasicStudent);
    } else {
      if (!res.ok) {
        console.warn('[SupabaseSync] Could not query residents during login:', res.error);
      }
      sourceStudents = cachedStudents.filter((s) => s.status !== 'deleted_pending_purge');
    }
  } catch (err) {
    console.warn(
      '[SupabaseSync] Error querying residents during login:',
      err instanceof Error ? err.message : 'Unknown error'
    );
    sourceStudents = cachedStudents.filter((s) => s.status !== 'deleted_pending_purge');
  }

  const matchingResidents = sourceStudents.filter((s) => {
    const phoneMatched = phonesMatch(s.phone, trimmedId);
    const passportMatched =
      Boolean(s.passportNumber) && s.passportNumber.trim().toLowerCase() === loweredId;
    const appIdMatched =
      Boolean(s.applicationId) && s.applicationId!.trim().toLowerCase() === loweredId;
    return phoneMatched || passportMatched || appIdMatched;
  });

  if (matchingResidents.length === 0) {
    return { status: 'not_found' };
  }

  // Prefer an exact password match among any matching resident rows
  const passwordMatched = matchingResidents.find(
    (s) => Boolean(s.tempPassword && s.tempPassword.trim()) && s.tempPassword!.trim() === trimmedPassword
  );
  if (passwordMatched) {
    return { status: 'ok', resident: passwordMatched };
  }

  // If any matching resident has a saved password in Supabase, reject wrong password
  const hasSavedPassword = matchingResidents.some((s) => Boolean(s.tempPassword && s.tempPassword.trim()));
  if (hasSavedPassword) {
    return { status: 'invalid_password' };
  }

  return { status: 'no_password', resident: matchingResidents[0] };
}
