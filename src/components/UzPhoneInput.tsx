import React, { useRef } from 'react';
import {
  UZ_PHONE_PREFIX,
  formatUzPhoneInput,
  parsePastedUzPhone,
} from '../utils/maskUtils';

interface UzPhoneInputProps {
  value: string;
  onChange: (formattedValue: string) => void;
  required?: boolean;
  disabled?: boolean;
  className?: string;
  ariaLabel?: string;
  id?: string;
  name?: string;
}

const PREFIX_LEN = UZ_PHONE_PREFIX.length; // 5 ("+998 ")

export const UzPhoneInput: React.FC<UzPhoneInputProps> = ({
  value,
  onChange,
  required = false,
  disabled = false,
  className = '',
  ariaLabel,
  id,
  name,
}) => {
  const inputRef = useRef<HTMLInputElement>(null);

  // Always render with "+998 " as actual input value (never empty / never gray placeholder)
  const displayValue =
    value && value.startsWith(UZ_PHONE_PREFIX)
      ? value
      : formatUzPhoneInput(value || UZ_PHONE_PREFIX);

  const placeCursorAfterPrefix = (el: HTMLInputElement | null, minPos = PREFIX_LEN) => {
    if (!el) return;
    window.requestAnimationFrame(() => {
      try {
        const len = el.value.length;
        const pos = Math.min(len, Math.max(PREFIX_LEN, minPos));
        el.setSelectionRange(pos, pos);
      } catch {
        // Ignore selection errors on unsupported inputs
      }
    });
  };

  const clampCursorIfInsidePrefix = (el: HTMLInputElement) => {
    const start = el.selectionStart ?? PREFIX_LEN;
    const end = el.selectionEnd ?? PREFIX_LEN;
    if (start === end && start < PREFIX_LEN) {
      placeCursorAfterPrefix(el, PREFIX_LEN);
    }
  };

  const handleFocus = (e: React.FocusEvent<HTMLInputElement>) => {
    const el = e.currentTarget;
    if ((el.selectionStart ?? 0) < PREFIX_LEN) {
      placeCursorAfterPrefix(el, el.value.length);
    }
  };

  const handleClick = (e: React.MouseEvent<HTMLInputElement>) => {
    clampCursorIfInsidePrefix(e.currentTarget);
  };

  const handleMouseUp = (e: React.MouseEvent<HTMLInputElement>) => {
    clampCursorIfInsidePrefix(e.currentTarget);
  };

  const handleSelect = (e: React.SyntheticEvent<HTMLInputElement>) => {
    clampCursorIfInsidePrefix(e.currentTarget);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    const el = e.currentTarget;
    const start = el.selectionStart ?? PREFIX_LEN;
    const end = el.selectionEnd ?? PREFIX_LEN;

    // Prevent cursor from moving inside the locked "+998 " prefix
    if (e.key === 'Home') {
      e.preventDefault();
      placeCursorAfterPrefix(el, PREFIX_LEN);
      return;
    }

    if (e.key === 'ArrowLeft' && !e.shiftKey && start <= PREFIX_LEN && end <= PREFIX_LEN) {
      e.preventDefault();
      placeCursorAfterPrefix(el, PREFIX_LEN);
      return;
    }

    // Prevent deleting characters inside "+998 "
    if (e.key === 'Backspace') {
      if (start === end && start <= PREFIX_LEN) {
        e.preventDefault();
        return;
      }
      if (start < PREFIX_LEN) {
        e.preventDefault();
        if (end > PREFIX_LEN) {
          const kept = el.value.slice(end);
          onChange(formatUzPhoneInput(`${UZ_PHONE_PREFIX}${kept}`));
          placeCursorAfterPrefix(el, PREFIX_LEN);
        }
        return;
      }
    }

    if (e.key === 'Delete') {
      if (start < PREFIX_LEN) {
        e.preventDefault();
        if (end > PREFIX_LEN) {
          const kept = el.value.slice(end);
          onChange(formatUzPhoneInput(`${UZ_PHONE_PREFIX}${kept}`));
          placeCursorAfterPrefix(el, PREFIX_LEN);
        }
        return;
      }
    }
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    e.preventDefault();
    const pastedText = e.clipboardData?.getData('text') || '';
    const el = e.currentTarget;
    const start = Math.max(PREFIX_LEN, el.selectionStart ?? PREFIX_LEN);
    const end = Math.max(PREFIX_LEN, el.selectionEnd ?? el.value.length);

    const existingSubscriber = el.value.slice(PREFIX_LEN);
    const pastedClean = pastedText.trim();

    // If pasting a full number or replacing everything, parse directly
    const looksLikeFullNumber =
      /^\+?998/.test(pastedClean) || pastedClean.replace(/\D/g, '').length >= 9;

    const nextFormatted =
      looksLikeFullNumber ||
      existingSubscriber.trim() === '' ||
      (start === PREFIX_LEN && end >= el.value.length)
        ? parsePastedUzPhone(pastedText)
        : formatUzPhoneInput(
            `${UZ_PHONE_PREFIX}${el.value.slice(PREFIX_LEN, start)}${pastedText}${el.value.slice(end)}`
          );

    onChange(nextFormatted);
    placeCursorAfterPrefix(el, nextFormatted.length);
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.value;
    const nextFormatted = formatUzPhoneInput(raw);
    onChange(nextFormatted);
    placeCursorAfterPrefix(e.currentTarget, nextFormatted.length);
  };

  return (
    <input
      ref={inputRef}
      id={id}
      name={name}
      type="tel"
      inputMode="numeric"
      autoComplete="tel"
      required={required}
      disabled={disabled}
      aria-label={ariaLabel}
      maxLength={17}
      value={displayValue}
      onFocus={handleFocus}
      onClick={handleClick}
      onMouseUp={handleMouseUp}
      onSelect={handleSelect}
      onKeyDown={handleKeyDown}
      onPaste={handlePaste}
      onChange={handleChange}
      className={className}
    />
  );
};

export default UzPhoneInput;
