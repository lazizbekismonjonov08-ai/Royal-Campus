import React, { useRef } from 'react';
import {
  formatAmountDigits,
  parseAmountDigits,
  sanitizeAmountDigits,
} from '../utils/billingUtils';

interface AmountInputProps {
  /** Clean digits string (e.g. "1000000" or "") or number (0 renders empty with placeholder). */
  value: string | number;
  /** Receives clean digit string ("" when empty/cleared) and exact integer value (0 when empty). */
  onChange: (cleanDigits: string, numericValue: number) => void;
  placeholder?: string;
  className?: string;
  disabled?: boolean;
  ariaLabel?: string;
  id?: string;
  name?: string;
  maxDigits?: number;
}

/**
 * Keyboard-friendly UZS currency input:
 * - Uses type="text" + inputMode="numeric" (zero HTML5 min/step validation bugs like rejecting 1 000 000).
 * - Allows clearing completely to "" (shows gray placeholder="0" instead of forcing a stuck "0").
 * - Automatically strips leading zeros (never produces "01000000") and formats thousands with spaces ("1 000 000").
 * - Preserves cursor position accurately when editing or backspacing mid-number.
 */
export const AmountInput: React.FC<AmountInputProps> = ({
  value,
  onChange,
  placeholder = '0',
  className = '',
  disabled = false,
  ariaLabel,
  id,
  name,
  maxDigits = 12,
}) => {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const displayValue = formatAmountDigits(value);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const rawValue = e.target.value;
    const caretPos = e.target.selectionStart ?? rawValue.length;

    // Count non-leading digits strictly before the cursor so caret stays anchored after space re-formatting
    const rawBeforeCursor = rawValue.slice(0, caretPos);
    const digitsBeforeCursorRaw = rawBeforeCursor.replace(/\D/g, '');
    const allDigitsRaw = rawValue.replace(/\D/g, '');
    const leadingZerosCount = allDigitsRaw.length - allDigitsRaw.replace(/^0+/, '').length;
    const significantDigitsBeforeCursor = Math.max(
      0,
      digitsBeforeCursorRaw.length - Math.min(digitsBeforeCursorRaw.length, leadingZerosCount)
    );

    const cleanDigits = sanitizeAmountDigits(rawValue).slice(0, maxDigits);
    const numericVal = parseAmountDigits(cleanDigits);
    const nextFormatted = formatAmountDigits(cleanDigits);

    onChange(cleanDigits, numericVal);

    // Restore caret position right after the same count of significant digits
    requestAnimationFrame(() => {
      const el = inputRef.current;
      if (!el || document.activeElement !== el) return;
      if (!nextFormatted) {
        el.setSelectionRange(0, 0);
        return;
      }
      let digitsSeen = 0;
      let nextPos = 0;
      for (let i = 0; i < nextFormatted.length; i++) {
        if (digitsSeen >= significantDigitsBeforeCursor) {
          nextPos = i;
          break;
        }
        if (/\d/.test(nextFormatted[i])) {
          digitsSeen += 1;
        }
        nextPos = i + 1;
      }
      el.setSelectionRange(nextPos, nextPos);
    });
  };

  return (
    <input
      ref={inputRef}
      id={id}
      name={name}
      type="text"
      inputMode="numeric"
      autoComplete="off"
      disabled={disabled}
      aria-label={ariaLabel}
      value={displayValue}
      onChange={handleChange}
      placeholder={placeholder}
      className={`${className} placeholder:text-slate-400 placeholder:font-normal`}
    />
  );
};
