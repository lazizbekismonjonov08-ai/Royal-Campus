import React, { useEffect, useMemo, useState } from 'react';
import { useDorm } from '../context/DormContext';
import { useI18n } from '../i18n/I18nContext';
import {
  ACADEMIC_BILLING_MONTHS,
  computeNextPaidUntilDate,
  computePaymentExpiryInfo,
  computeStudentBillingSummary,
  ensureDateTimeValue,
  findLinkedApplication,
  formatAmountDigits,
  formatShortDateDisplay,
  getCurrentBillingPeriod,
  getCurrentLocalDateTime,
  normalizeSelectableMethod,
  parseAmountDigits,
  safeAmount,
  sanitizeAmountDigits,
} from '../utils/billingUtils';
import { BILLING_PAYMENT_METHODS, BillingPaymentMethod } from '../types';
import { PaymentExpiryBadge } from '../components/PaymentExpiryBadge';
import { DatePickerDDMMYYYY } from '../components/DatePickerDDMMYYYY';
import { PaymentDurationSelector } from '../components/PaymentDurationSelector';
import { AmountInput } from '../components/AmountInput';
import {
  CreditCard,
  AlertTriangle,
  RotateCcw,
  Save,
  Calendar,
} from 'lucide-react';
import { ModalHeader } from '../components/ModalHeader';
import { useModalDismiss } from '../hooks/useModalDismiss';

interface AddPaymentProps {
  initialStudentId?: string;
  onClose: () => void;
}

export const S52_AddPaymentModal: React.FC<AddPaymentProps> = ({ initialStudentId, onClose }) => {
  const {
    students,
    applications,
    contracts,
    rooms,
    settings,
    payments,
    billingLedgers,
    recordPayment,
  } = useDorm();
  const { t, language, formatCurrency } = useI18n();

  const activeStudents = useMemo(
    () => students.filter((s) => s.status !== 'deleted_pending_purge'),
    [students]
  );

  const payableEntities = useMemo(() => {
    const items: Array<{
      id: string;
      label: string;
      student?: (typeof students)[number];
      app?: (typeof applications)[number];
    }> = [];
    const coveredAppIds = new Set<string>();

    activeStudents.forEach((s) => {
      const linkedApp = findLinkedApplication(s, applications);
      if (linkedApp) coveredAppIds.add(linkedApp.id);
      const bedLabel = s.bedIdentifier || (s.bedNumber ? String(s.bedNumber) : '');
      const locLabel = s.roomNumber
        ? bedLabel
          ? t('student.roomBedFormat', { room: s.roomNumber, bed: bedLabel })
          : `${t('common.room')} ${s.roomNumber}`
        : t('student.awaitingRoom');
      items.push({
        id: s.id,
        label: `${s.fullName} (${locLabel})`,
        student: s,
        app: linkedApp,
      });
    });

    applications
      .filter(
        (a) =>
          a.status !== 'rejected' &&
          !coveredAppIds.has(a.id) &&
          !(a.studentId && students.some((s) => s.id === a.studentId))
      )
      .forEach((a) => {
        items.push({
          id: a.id,
          label: `${a.fullName} (${a.id} • ${t('student.awaitingRoom')})`,
          app: a,
        });
      });

    return items;
  }, [activeStudents, applications, students, t]);

  const defaultId = initialStudentId || payableEntities[0]?.id || '';

  const [studentId, setStudentId] = useState(defaultId);
  const [periodMonth, setPeriodMonth] = useState<string>(() => getCurrentBillingPeriod());
  const [monthlyRateOverrideInput, setMonthlyRateOverrideInput] = useState<string>('');
  const [amountInput, setAmountInput] = useState<string>('');
  const [durationMonths, setDurationMonths] = useState<number>(1);
  const [paymentDate, setPaymentDate] = useState<string>(() => getCurrentLocalDateTime());
  const [paidUntilDate, setPaidUntilDate] = useState<string>(() =>
    computeNextPaidUntilDate(undefined, getCurrentLocalDateTime(), 1)
  );
  const [paidUntilManual, setPaidUntilManual] = useState<boolean>(false);
  const [paymentMethod, setPaymentMethod] = useState<BillingPaymentMethod>('cash');
  const [notes, setNotes] = useState<string>('');
  const [formError, setFormError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState<boolean>(false);

  const { handleDismiss, handleBackdropClick } = useModalDismiss({
    onClose,
    closeOnEscape: true,
  });

  const selectedEntity = payableEntities.find((e) => e.id === studentId);
  const selectedStudent = selectedEntity?.student;

  const selectedSummary = useMemo(() => {
    if (!selectedEntity) return undefined;
    const activeCnt = selectedEntity.student
      ? contracts.find((c) => c.studentId === selectedEntity.student!.id && c.status === 'active')
      : undefined;
    return computeStudentBillingSummary({
      entityId: selectedEntity.id,
      student: selectedEntity.student,
      application: selectedEntity.app,
      contract: activeCnt,
      rooms,
      settings,
      payments,
      ledger: billingLedgers[selectedEntity.id],
    });
  }, [selectedEntity, contracts, rooms, settings, payments, billingLedgers]);

  useEffect(() => {
    const existingOverride = studentId ? billingLedgers[studentId]?.monthlyRateOverride : undefined;
    setMonthlyRateOverrideInput(existingOverride && existingOverride > 0 ? String(existingOverride) : '');
  }, [studentId, billingLedgers]);

  const parsedOverride =
    monthlyRateOverrideInput.trim() !== '' ? parseAmountDigits(monthlyRateOverrideInput) : 0;
  const defaultRoomRate = selectedSummary?.defaultRoomRate ?? settings.roomTariffs.comfort;
  const effectiveMonthlyRate =
    parsedOverride > 0 ? parsedOverride : selectedSummary?.monthlyRate ?? defaultRoomRate;
  const numericAmount = parseAmountDigits(amountInput);

  const currentItemMetrics = useMemo(() => {
    if (!selectedSummary) {
      const expected = effectiveMonthlyRate * durationMonths;
      return { expected, alreadyPaid: 0, remaining: expected };
    }
    if (durationMonths > 1) {
      const expected = effectiveMonthlyRate * durationMonths;
      return { expected, alreadyPaid: 0, remaining: expected };
    }
    const row = selectedSummary.months.find((m) => m.period === periodMonth);
    const alreadyPaid = row ? row.paidAmount : 0;
    const periodRemaining = Math.max(0, effectiveMonthlyRate - alreadyPaid);
    const remaining =
      periodRemaining > 0
        ? periodRemaining
        : selectedSummary.remainingBalance > 0
        ? selectedSummary.remainingBalance
        : 0;
    return { expected: effectiveMonthlyRate, alreadyPaid, remaining };
  }, [selectedSummary, periodMonth, effectiveMonthlyRate, durationMonths]);

  // Compute anchored auto expiration date:
  // - If resident is completing an active (non-overdue) partial shortfall on the selected period (1 mo),
  //   keep their existing active paidUntilDate so paying the remainder doesn't add an unpaid extra month.
  // - Otherwise (overdue renewal, full/early renewal, or multi-month payment), anchor to
  //   selectedSummary.paidUntilDate + N months so overdue days are never unfairly erased.
  // - If resident has no previous paidUntilDate (first payment), anchor to paymentDate + N months.
  const computeAutoPaidUntil = (
    targetPaymentDateTime: string,
    targetMonths: number
  ): string => {
    const prevPaidUntil = selectedSummary?.paidUntilDate;
    if (prevPaidUntil && targetMonths === 1) {
      const expiry = computePaymentExpiryInfo(prevPaidUntil);
      const row = selectedSummary?.months.find((m) => m.period === periodMonth);
      const alreadyPaid = row ? row.paidAmount : 0;
      const isActivePartialShortfall =
        expiry.status !== 'overdue' &&
        alreadyPaid > 0 &&
        effectiveMonthlyRate > 0 &&
        alreadyPaid < effectiveMonthlyRate;
      if (isActivePartialShortfall) {
        return prevPaidUntil;
      }
    }
    return computeNextPaidUntilDate(prevPaidUntil, targetPaymentDateTime, targetMonths);
  };

  // Preload fields when resident or period changes
  useEffect(() => {
    if (!selectedSummary) return;
    setFormError(null);
    const nowDt = getCurrentLocalDateTime();
    setDurationMonths(1);
    setPaymentDate(nowDt);
    setPaidUntilDate(computeAutoPaidUntil(nowDt, 1));
    setPaidUntilManual(false);
    setNotes('');

    const row = selectedSummary.months.find((m) => m.period === periodMonth);
    const alreadyPaid = row ? row.paidAmount : 0;
    const periodRem = Math.max(0, effectiveMonthlyRate - alreadyPaid);
    const initialTarget =
      periodRem > 0
        ? periodRem
        : selectedSummary.remainingBalance > 0
        ? selectedSummary.remainingBalance
        : effectiveMonthlyRate;
    setAmountInput(sanitizeAmountDigits(initialTarget));
    setPaymentMethod(normalizeSelectableMethod(row?.paymentMethod));
  }, [studentId, periodMonth, Boolean(selectedSummary), selectedSummary?.paidUntilDate]);

  const handlePaymentDateChange = (nextDateTime: string) => {
    setPaymentDate(nextDateTime);
    if (!paidUntilManual && nextDateTime) {
      setPaidUntilDate(computeAutoPaidUntil(nextDateTime, durationMonths));
    }
  };

  const handleDurationChange = (months: number) => {
    setDurationMonths(months);
    setPaidUntilDate(computeAutoPaidUntil(paymentDate, months));
    setPaidUntilManual(false);
    const row = selectedSummary?.months.find((m) => m.period === periodMonth);
    const alreadyPaid = row ? row.paidAmount : 0;
    const singleMonthRem = Math.max(0, effectiveMonthlyRate - alreadyPaid);
    const targetAmt =
      months === 1
        ? singleMonthRem > 0
          ? singleMonthRem
          : selectedSummary && selectedSummary.remainingBalance > 0
          ? selectedSummary.remainingBalance
          : effectiveMonthlyRate
        : effectiveMonthlyRate * months;
    setAmountInput(sanitizeAmountDigits(targetAmt));
  };

  const handleOverrideChange = (valStr: string) => {
    const cleanVal = sanitizeAmountDigits(valStr);
    setMonthlyRateOverrideInput(cleanVal);
    const nextOv = parseAmountDigits(cleanVal);
    const nextRate = nextOv > 0 ? nextOv : selectedSummary?.monthlyRate ?? defaultRoomRate;
    const row = selectedSummary?.months.find((m) => m.period === periodMonth);
    const alreadyPaid = row ? row.paidAmount : 0;
    if (durationMonths === 1) {
      const rem = Math.max(0, nextRate - alreadyPaid);
      setAmountInput(sanitizeAmountDigits(rem > 0 ? rem : nextRate));
    } else {
      setAmountInput(sanitizeAmountDigits(nextRate * durationMonths));
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!studentId || isSaving) return;
    setFormError(null);

    const payAmt = safeAmount(numericAmount, 0);
    if (payAmt <= 0) {
      setFormError(t('students.modal.errPartialAmount'));
      return;
    }

    const normalizedDateTime = ensureDateTimeValue(paymentDate);
    const resolvedPaidUntil =
      paidUntilDate && /^\d{4}-\d{2}-\d{2}$/.test(paidUntilDate)
        ? paidUntilDate
        : computeAutoPaidUntil(normalizedDateTime, durationMonths);

    setIsSaving(true);
    try {
      const res = await recordPayment({
        studentId,
        amount: payAmt,
        periodMonth,
        paymentDate: normalizedDateTime,
        paidUntil: resolvedPaidUntil,
        paymentMethod,
        notes: notes.trim() || undefined,
        monthlyRateOverride: parsedOverride > 0 ? parsedOverride : undefined,
      });
      if (!res.ok) {
        setFormError(res.error);
        return;
      }
      onClose();
    } finally {
      setIsSaving(false);
    }
  };

  const getMonthLabel = (m: (typeof ACADEMIC_BILLING_MONTHS)[number]) => {
    if (language === 'ru') return m.ru;
    if (language === 'en') return m.en;
    return m.uz;
  };

  const selectedRoomType =
    selectedSummary?.roomType || selectedStudent?.roomType || selectedEntity?.app?.preferredRoomType;

  const remainingAfterRecord = Math.max(0, currentItemMetrics.remaining - numericAmount);

  return (
    <div
      onClick={handleBackdropClick}
      className="fixed inset-0 bg-slate-900/70 backdrop-blur-xs z-50 flex items-center justify-center p-3 sm:p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="add-payment-modal-title"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="bg-white rounded-3xl max-w-lg w-full p-5 sm:p-6 shadow-2xl border border-slate-200 text-xs my-auto max-h-[92vh] flex flex-col relative"
      >
        <ModalHeader
          icon={<CreditCard className="w-5 h-5 text-emerald-600" />}
          title={<span id="add-payment-modal-title">{t('payments.addModalTitle')}</span>}
          subtitle={t('payments.subtitle')}
          onClose={handleDismiss}
          ariaLabel={t('common.close')}
        />

        <div className="overflow-y-auto flex-1 pr-0.5">
          {payableEntities.length === 0 ? (
            <div className="p-8 text-center text-slate-500">{t('common.noData')}</div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-3.5">
              {formError && (
                <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-[11px] font-semibold flex items-center gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                  <span>{formError}</span>
                </div>
              )}

              {/* Resident Selector */}
              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  {t('payments.selectStudent')}:
                </label>
                <select
                  value={studentId}
                  onChange={(e) => setStudentId(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-500 font-semibold text-slate-900"
                >
                  {payableEntities.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.label}
                    </option>
                  ))}
                </select>
              </div>

              {/* Resident Rate + Current Paid-Through Snapshot */}
              {selectedEntity && selectedSummary && (
                <div className="p-3 bg-slate-50 rounded-2xl border border-slate-200 text-[11px] space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-500 flex items-center gap-1.5">
                      <span>{t('billing.monthlyRate')}:</span>
                      {selectedRoomType && (
                        <span className="px-1.5 py-0.5 rounded text-[9px] font-extrabold bg-slate-200 text-slate-700">
                          {t(`rooms.${selectedRoomType}`)}
                        </span>
                      )}
                    </span>
                    <span className="font-bold text-slate-900 tabular-nums">
                      {formatCurrency(effectiveMonthlyRate)}
                    </span>
                  </div>

                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <span className="text-slate-500">
                      {t('payments.paidUntilLabel')}:{' '}
                      <strong className="text-slate-800 tabular-nums">
                        {formatShortDateDisplay(selectedSummary.paidUntilDate)}
                      </strong>
                    </span>
                    <PaymentExpiryBadge paidUntilDate={selectedSummary.paidUntilDate} compact />
                  </div>

                  <div className="pt-2 border-t border-slate-200 flex items-center justify-between gap-2 flex-wrap">
                    <label className="text-[10px] font-bold text-slate-600">
                      {t('billing.rateOverrideLabel')}:
                    </label>
                    <div className="flex items-center gap-1.5">
                      <AmountInput
                        value={monthlyRateOverrideInput}
                        onChange={(cleanDigits) => handleOverrideChange(cleanDigits)}
                        placeholder={formatAmountDigits(defaultRoomRate) || '0'}
                        className="w-32 px-2 py-1 bg-white border border-slate-200 rounded-lg text-[11px] font-bold text-slate-900 tabular-nums"
                      />
                      {parsedOverride > 0 && (
                        <button
                          type="button"
                          onClick={() => handleOverrideChange('')}
                          className="px-2 py-1 bg-white hover:bg-slate-100 border border-slate-200 rounded-lg text-[10px] font-bold text-slate-600 inline-flex items-center gap-1 cursor-pointer"
                          title={t('billing.resetToRoomRate')}
                        >
                          <RotateCcw className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {/* Billing Period (12 academic months) */}
              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  {t('payments.periodLabel')}:
                </label>
                <select
                  value={periodMonth}
                  onChange={(e) => setPeriodMonth(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-500 font-semibold text-slate-800"
                >
                  {ACADEMIC_BILLING_MONTHS.map((m) => {
                    const rowStatus = selectedSummary?.months.find((r) => r.period === m.period)?.status;
                    return (
                      <option key={m.period} value={m.period}>
                        {getMonthLabel(m)}
                        {rowStatus ? ` — ${t(`billing.status.${rowStatus}`)}` : ''}
                      </option>
                    );
                  })}
                </select>
              </div>

              {/* Amount & Quick Fill */}
              <div className="p-3 rounded-2xl bg-emerald-50/60 border border-emerald-200 space-y-2 text-[11px]">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-600">{t('billing.currentItemRemaining')}:</span>
                  <span className="font-extrabold text-slate-900 tabular-nums">
                    {formatCurrency(currentItemMetrics.remaining)}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-600">{t('billing.remainingAfterPayment')}:</span>
                  <span
                    className={`font-extrabold tabular-nums ${
                      remainingAfterRecord > 0 ? 'text-amber-700' : 'text-emerald-700'
                    }`}
                  >
                    {formatCurrency(remainingAfterRecord)}
                  </span>
                </div>
                {currentItemMetrics.remaining > 0 && (
                  <div className="flex items-center gap-1.5 pt-1 flex-wrap">
                    <button
                      type="button"
                      onClick={() => {
                        setFormError(null);
                        setAmountInput(sanitizeAmountDigits(currentItemMetrics.remaining));
                      }}
                      className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-[10px] cursor-pointer"
                    >
                      {t('billing.fillFullRemaining')} ({formatCurrency(currentItemMetrics.remaining)})
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setFormError(null);
                        setAmountInput(sanitizeAmountDigits(Math.round(currentItemMetrics.remaining / 2)));
                      }}
                      className="px-2.5 py-1 rounded-lg bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 font-bold text-[10px] cursor-pointer"
                    >
                      {t('billing.halfRemaining')}
                    </button>
                  </div>
                )}
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  {t('payments.amountLabel')}:
                </label>
                <AmountInput
                  value={amountInput}
                  onChange={(cleanDigits) => {
                    setFormError(null);
                    setAmountInput(cleanDigits);
                  }}
                  placeholder="0"
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-500 font-bold text-slate-900 tabular-nums"
                />
              </div>

              {/* Payment Method & Exact Date + 24-Hour Time (DD.MM.YYYY, HH:MM) */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    {t('payments.methodLabel')}:
                  </label>
                  <select
                    value={normalizeSelectableMethod(paymentMethod)}
                    onChange={(e) => setPaymentMethod(e.target.value as BillingPaymentMethod)}
                    className="w-full px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-500 font-medium text-slate-800"
                  >
                    {BILLING_PAYMENT_METHODS.map((m) => (
                      <option key={m} value={m}>
                        {t(`payments.method.${m}`)}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    {t('payments.dateLabel')} (DD.MM.YYYY, 24h):
                  </label>
                  <DatePickerDDMMYYYY
                    mode="datetime"
                    value={paymentDate}
                    onChange={handlePaymentDateChange}
                  />
                </div>
              </div>

              {/* Compact Duration Selector ("Necha oyga to'landi") directly below Payment Date */}
              <PaymentDurationSelector
                months={durationMonths}
                monthlyRate={effectiveMonthlyRate}
                onChange={handleDurationChange}
                accent="emerald"
              />

              {/* Paid-Through / Coverage End Date (DD.MM.YYYY, auto-calculated from paymentDate + durationMonths) */}
              <div className="px-3 py-2.5 rounded-2xl bg-sky-50/70 border border-sky-200/80 space-y-1.5">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <label className="font-bold text-slate-800 flex items-center gap-1.5">
                    <Calendar className="w-3.5 h-3.5 text-sky-600" />
                    <span>{t('payments.paidUntilLabel')}:</span>
                  </label>
                  <PaymentExpiryBadge paidUntilDate={paidUntilDate} compact />
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <DatePickerDDMMYYYY
                    mode="date"
                    value={paidUntilDate}
                    onChange={(nextVal) => {
                      setPaidUntilDate(nextVal);
                      setPaidUntilManual(true);
                    }}
                  />
                  {paidUntilManual && (
                    <button
                      type="button"
                      onClick={() => {
                        setPaidUntilDate(computeAutoPaidUntil(paymentDate, durationMonths));
                        setPaidUntilManual(false);
                      }}
                      className="px-2 py-1.5 rounded-lg bg-white hover:bg-slate-100 border border-slate-200 text-slate-600 font-bold text-[10px] inline-flex items-center gap-1 cursor-pointer shrink-0"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>{t('payments.resetAutoDate')}</span>
                    </button>
                  )}
                </div>
                <p className="text-[10px] text-slate-500 leading-snug">
                  {t('payments.paidUntilAutoHint')}
                </p>
              </div>

              {/* Notes */}
              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  {t('payments.notesLabel')}:
                </label>
                <input
                  type="text"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder={t('billing.notePlaceholder')}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
              </div>

              {/* Actions */}
              <div className="pt-3 border-t border-slate-100 flex justify-end gap-2">
                <button
                  type="button"
                  disabled={isSaving}
                  onClick={handleDismiss}
                  className="px-4 py-2 bg-slate-100 hover:bg-slate-200 disabled:opacity-50 text-slate-700 font-bold rounded-xl transition-colors cursor-pointer"
                >
                  {t('common.cancel')}
                </button>
                <button
                  type="submit"
                  disabled={isSaving}
                  className="px-5 py-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-bold rounded-xl shadow-sm transition-colors flex items-center gap-1.5 cursor-pointer"
                >
                  <Save className="w-4 h-4" /> {isSaving ? '...' : t('payments.savePayment')}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
