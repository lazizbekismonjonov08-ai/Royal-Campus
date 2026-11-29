import { Language } from '../i18n/types';

/**
 * Utility functions for input masking and validation across the application.
 */

/**
 * Strict regex for passport number: exactly 2 uppercase Latin letters followed by 7 digits.
 * Example format: "XX1234567" (e.g. "AA1234567" or "FA7766554")
 */
export const PASSPORT_REGEX = /^[A-Z]{2}\d{7}$/;

/**
 * Strips whitespace and non-alphanumeric characters, converts to uppercase,
 * and caps at exactly 9 characters to strictly fit the "XX1234567" format.
 */
export function formatPassportNumber(value: string): string {
  if (!value) return '';
  return value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 9);
}

/**
 * Validates whether a passport number strictly follows the "XX1234567" pattern:
 * 2 uppercase Latin letters + 7 numeric digits (length 9).
 */
export function isValidPassportNumber(value: string): boolean {
  if (!value) return false;
  return PASSPORT_REGEX.test(value.trim());
}

/**
 * Provides real-time localized validation error message for the passport number field.
 * Returns null if the value strictly matches the pattern.
 */
export function getPassportValidationError(value: string, language: Language = 'uz'): string | null {
  if (!value || !value.trim()) {
    if (language === 'ru') return 'Серия и номер паспорта обязательны! (Формат: XX1234567)';
    if (language === 'en') return 'Passport series and number are required! (Format: XX1234567)';
    return 'Pasport seriya va raqami kiritilishi shart! (Format: XX1234567)';
  }

  const clean = value.trim().toUpperCase();

  if (PASSPORT_REGEX.test(clean)) {
    return null;
  }

  if (!/^[A-Z]/.test(clean)) {
    if (language === 'ru') return 'Паспорт должен начинаться с 2 заглавных латинских букв (например: AA1234567)';
    if (language === 'en') return 'Passport must start with 2 uppercase Latin letters (e.g. AA1234567)';
    return 'Pasport 2 ta bosh lotin harfidan boshlanishi kerak (masalan: AA1234567)';
  }

  if (clean.length === 1 || !/^[A-Z]{2}/.test(clean)) {
    if (language === 'ru') return 'Серия паспорта должна состоять из 2 заглавных латинских букв (например: FA)';
    if (language === 'en') return 'Passport series must be 2 uppercase Latin letters (e.g. FA)';
    return 'Pasport seriyasi 2 ta bosh lotin harfi bo‘lishi kerak (masalan: FA)';
  }

  if (clean.length < 9) {
    if (language === 'ru') return `Паспорт в формате 'XX1234567' должен содержать 9 символов (${clean.length}/9)`;
    if (language === 'en') return `Passport must be 9 characters in 'XX1234567' format (${clean.length}/9)`;
    return `Pasport 'XX1234567' formatida 9 ta belgi bo‘lishi kerak (${clean.length}/9)`;
  }

  if (language === 'ru') return "Паспорт должен строго соответствовать формату 'XX1234567' (например: AA1234567)";
  if (language === 'en') return "Passport must strictly match the 'XX1234567' format (e.g. AA1234567)";
  return "Pasport 'XX1234567' formatiga qat'iy mos kelishi shart (masalan: AA1234567)";
}

/**
 * Locked Uzbekistan phone prefix. Users only type the 9 subscriber digits after "+998 ".
 */
export const UZ_PHONE_PREFIX = '+998 ';

/**
 * Extracts up to 9 Uzbekistan subscriber digits from an input string that may
 * already include the locked "+998 " prefix or a pasted "+998..." / "998..." prefix.
 * Preserves legitimate operator codes like 99 (Uzmobile) and 98 (Perfectum)
 * such as "+998 99 812 34 56" without falsely stripping "998".
 */
export function extractUzSubscriberDigits(raw: string): string {
  if (!raw) return '';
  const trimmed = raw.trim();

  // If the user somehow reduced the prefix itself (e.g. "+99", "+9", "+") on a mobile keyboard,
  // treat it as 0 subscriber digits so the locked prefix stays clean.
  if (
    trimmed === '' ||
    trimmed === '+' ||
    trimmed === '+9' ||
    trimmed === '+99' ||
    trimmed === '+998'
  ) {
    return '';
  }

  let remainder = raw;
  const startsWithPlus998 = /^\s*\+998/.test(raw);
  if (startsWithPlus998) {
    remainder = raw.replace(/^\s*\+998\s*/, '');
    // If the user pasted "+998901234567" right after "+998 ", strip the duplicated "+998"
    if (/^\s*\+998/.test(remainder)) {
      remainder = remainder.replace(/^\s*\+998\s*/, '');
    }
    let digits = remainder.replace(/\D/g, '');
    if (digits.length > 9 && digits.startsWith('998')) {
      digits = digits.slice(3);
    }
    return digits.slice(0, 9);
  }

  // Value did not start with "+998" (e.g., pasted "998901234567", "+998...", or "901234567")
  let digits = raw.replace(/\D/g, '');
  if (digits.length > 9 && digits.startsWith('998')) {
    digits = digits.slice(3);
  }
  return digits.slice(0, 9);
}

/**
 * Formats a Uzbekistan phone input value with a locked "+998 " prefix and
 * "+998 XX XXX XX XX" grouping capped at 9 subscriber digits.
 */
export function formatUzPhoneInput(raw: string): string {
  const digits = extractUzSubscriberDigits(raw);
  if (digits.length === 0) return UZ_PHONE_PREFIX;

  const p1 = digits.slice(0, 2);
  const p2 = digits.slice(2, 5);
  const p3 = digits.slice(5, 7);
  const p4 = digits.slice(7, 9);

  let out = `${UZ_PHONE_PREFIX}${p1}`;
  if (p2) out += ` ${p2}`;
  if (p3) out += ` ${p3}`;
  if (p4) out += ` ${p4}`;
  return out;
}

/**
 * Parses a pasted phone string (e.g. "+998901234567", "998901234567",
 * "+998 (90) 123-45-67", "90 123 45 67") into "+998 XX XXX XX XX".
 */
export function parsePastedUzPhone(pasted: string): string {
  return formatUzPhoneInput(pasted);
}

/**
 * Returns true if the phone field has no subscriber digits typed yet ("" or untouched "+998 ").
 */
export function isUzPhoneEmpty(value: string): boolean {
  return extractUzSubscriberDigits(value).length === 0;
}

/**
 * Returns true if the phone field contains exactly 9 Uzbekistan subscriber digits after "+998 ".
 */
export function isValidUzPhone(value: string): boolean {
  return extractUzSubscriberDigits(value).length === 9;
}

/**
 * For optional phone fields (e.g. parentPhone), returns "" when untouched ("+998 "),
 * or the cleanly formatted "+998 XX XXX XX XX" when digits were entered.
 */
export function getNormalizedOptionalUzPhone(value: string): string {
  if (isUzPhoneEmpty(value)) return '';
  return formatUzPhoneInput(value);
}

