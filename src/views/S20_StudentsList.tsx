import React, { useState, useMemo } from 'react';
import { useDorm } from '../context/DormContext';
import { useI18n } from '../i18n/I18nContext';
import {
  Search,
  Plus,
  BedDouble,
  AlertTriangle,
  Clock,
  CheckCircle2,
  AlertCircle,
  ArrowUpDown,
  Calendar,
  ChevronLeft,
  ChevronRight,
  X,
  Trash2,
  KeyRound,
  Copy,
  Check,
  RefreshCw,
} from 'lucide-react';
import { Student } from '../types';
import { HighlightText } from '../components/HighlightText';
import { ConfirmDeleteModal } from '../components/ConfirmDeleteModal';
import { PaymentExpiryBadge } from '../components/PaymentExpiryBadge';
import {
  computePaymentExpiryInfo,
  computeStudentBillingSummary,
  findLinkedApplication,
  formatShortDateDisplay,
} from '../utils/billingUtils';

interface StudentsListProps {
  onSelectStudent: (id: string) => void;
  onOpenAddModal: () => void;
  onOpenAssignModal?: (stdId: string) => void;
}

export const S20_StudentsList: React.FC<StudentsListProps> = ({
  onSelectStudent,
  onOpenAddModal,
  onOpenAssignModal,
}) => {
  const {
    students,
    applications,
    contracts,
    rooms,
    settings,
    billingLedgers,
    payments,
    role,
    deleteStudent,
    resetResidentTempPassword,
  } = useDorm();
  const { t, formatCurrency, formatDate } = useI18n();
  const [search, setSearch] = useState('');
  const [floorFilter, setFloorFilter] = useState<number | 'all'>('all');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [paymentFilter] = useState<string>('all');
  const [sortBy, setSortBy] = useState<'deadline' | 'overdue' | 'name'>('deadline');
  const [currentPage, setCurrentPage] = useState(1);
  const [itemsPerPage, setItemsPerPage] = useState<number>(25);
  const [confirmDeleteStudent, setConfirmDeleteStudent] = useState<Student | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteToast, setDeleteToast] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [resettingId, setResettingId] = useState<string | null>(null);
  const canManageCredentials = role !== 'security' && role !== 'student';

  const handleCopyPassword = (value: string, key: string) => {
    if (!value) return;
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(value);
    }
    setCopiedKey(key);
    window.setTimeout(() => {
      setCopiedKey((prev) => (prev === key ? null : prev));
    }, 1800);
  };

  const handleResetPassword = async (std: Student) => {
    if (!canManageCredentials || resettingId === std.id) return;
    setActionError(null);
    setResettingId(std.id);
    try {
      const res = await resetResidentTempPassword(std.id);
      if (res.success && res.tempPassword) {
        setDeleteToast(`${std.fullName} — ${t('students.passwordResetToast', { password: res.tempPassword })}`);
        window.setTimeout(() => setDeleteToast(null), 4500);
      } else if (!res.success) {
        setActionError(res.errorMessage || t('sync.errorTitle'));
      }
    } finally {
      setResettingId(null);
    }
  };

  // 1. Eligible approved students awaiting bed assignment
  const unassignedStudents = useMemo(() => {
    return students.filter((s) => {
      const isUnassigned =
        (s.status === 'active' || s.status === 'applicant') &&
        (!s.roomId || !s.bedId || !s.roomNumber || s.roomNumber === '---');
      if (!isUnassigned) return false;

      if (search.trim()) {
        const q = search.toLowerCase();
        const qClean = q.replace(/\s+/g, '');
        const fullNameLower = (s.fullName || '').toLowerCase();
        const passLower = (s.passportNumber || '').toLowerCase();
        const phoneStr = s.phone || '';
        const matchName = fullNameLower.includes(q);
        const matchPass =
          passLower.includes(q) ||
          passLower.replace(/\s+/g, '').includes(qClean);
        const matchPhone = Boolean(phoneStr) && (phoneStr.includes(q) || phoneStr.replace(/\s+/g, '').includes(qClean));
        const matchUniv = Boolean(s.university) && s.university.toLowerCase().includes(q);
        const matchGroup = Boolean(s.group) && s.group.toLowerCase().includes(q);
        return matchName || matchPass || matchPhone || matchUniv || matchGroup;
      }

      return true;
    });
  }, [students, search]);

  // Precompute unified billing summary + expiry info per student
  const studentBillingMap = useMemo(() => {
    const map = new Map<
      string,
      {
        summary: ReturnType<typeof computeStudentBillingSummary>;
        expiry: ReturnType<typeof computePaymentExpiryInfo>;
      }
    >();

    students.forEach((s) => {
      const linkedApp = findLinkedApplication(s, applications);
      const activeCnt = contracts.find((c) => c.studentId === s.id && c.status === 'active');
      const summary = computeStudentBillingSummary({
        entityId: s.id,
        student: s,
        application: linkedApp,
        contract: activeCnt,
        rooms,
        settings,
        payments,
        ledger: billingLedgers[s.id],
      });
      const expiry = computePaymentExpiryInfo(summary.paidUntilDate);
      map.set(s.id, { summary, expiry });
    });

    return map;
  }, [students, applications, contracts, rooms, settings, payments, billingLedgers]);

  const getStudentSortInfo = (s: Student) => {
    const entry = studentBillingMap.get(s.id);
    const expiry = entry?.expiry ?? computePaymentExpiryInfo(s.paidUntil);
    const remainingBalance = entry?.summary.remainingBalance ?? s.debtAmount ?? 0;

    let sortRank = 5;
    if (expiry.status === 'overdue' || remainingBalance > 0) sortRank = 1;
    else if (expiry.status === 'expiring_soon' && expiry.daysRemaining === 0) sortRank = 2;
    else if (expiry.status === 'expiring_soon') sortRank = 3;
    else if (expiry.status === 'active') sortRank = 4;

    const sortDays = expiry.daysRemaining !== null ? expiry.daysRemaining : Number.POSITIVE_INFINITY;
    return { sortRank, sortDays, remainingBalance };
  };

  // Filtered & sorted student list (never hides a resident because of pending/missing room or bed)
  const sortedAndFilteredStudents = useMemo(() => {
    const filtered = students.filter((s) => {
      if (search.trim()) {
        const q = search.toLowerCase();
        const qClean = q.replace(/\s+/g, '');
        const fullNameLower = (s.fullName || '').toLowerCase();
        const passLower = (s.passportNumber || '').toLowerCase();
        const roomLower = (s.roomNumber || '').toLowerCase();
        const phoneStr = s.phone || '';
        const matchName = fullNameLower.includes(q);
        const matchPass =
          passLower.includes(q) ||
          passLower.replace(/\s+/g, '').includes(qClean);
        const matchRoom =
          (roomLower && roomLower.includes(q)) ||
          (s.bedNumber && String(s.bedNumber).includes(q));
        const matchPhone =
          Boolean(phoneStr) &&
          (phoneStr.includes(q) || phoneStr.replace(/\s+/g, '').includes(qClean));
        const matchUniv = Boolean(s.university) && s.university.toLowerCase().includes(q);
        const matchGroup = Boolean(s.group) && s.group.toLowerCase().includes(q);
        if (!matchName && !matchPass && !matchRoom && !matchPhone && !matchUniv && !matchGroup) return false;
      }

      if (floorFilter !== 'all' && s.floor !== floorFilter) return false;
      if (statusFilter === 'all') {
        if (s.status === 'deleted_pending_purge') return false;
      } else if (statusFilter === 'active') {
        if (s.status !== 'active' && s.status !== 'applicant') return false;
      } else if (s.status !== statusFilter) {
        return false;
      }

      const billing = studentBillingMap.get(s.id);
      const balance = billing?.summary.remainingBalance ?? s.debtAmount ?? 0;
      if (paymentFilter === 'overdue' && balance === 0) return false;
      if (paymentFilter === 'paid' && balance > 0) return false;

      return true;
    });

    return filtered.sort((a, b) => {
      if (sortBy === 'name') {
        return (a.fullName || '').localeCompare(b.fullName || '');
      }
      const sortA = getStudentSortInfo(a);
      const sortB = getStudentSortInfo(b);
      if (sortBy === 'overdue' && sortA.remainingBalance !== sortB.remainingBalance) {
        return sortB.remainingBalance - sortA.remainingBalance;
      }
      if (sortA.sortRank !== sortB.sortRank) {
        return sortA.sortRank - sortB.sortRank;
      }
      if (sortA.sortDays !== sortB.sortDays) {
        return sortA.sortDays - sortB.sortDays;
      }
      return (a.fullName || '').localeCompare(b.fullName || '');
    });
  }, [students, studentBillingMap, search, floorFilter, statusFilter, paymentFilter, sortBy]);

  // Pagination calculation
  const totalPages = Math.ceil(sortedAndFilteredStudents.length / itemsPerPage) || 1;
  const safePage = Math.min(currentPage, totalPages);

  const paginatedStudents = useMemo(() => {
    const startIndex = (safePage - 1) * itemsPerPage;
    return sortedAndFilteredStudents.slice(startIndex, startIndex + itemsPerPage);
  }, [sortedAndFilteredStudents, safePage, itemsPerPage]);

  const handleConfirmDeleteResident = async () => {
    if (!confirmDeleteStudent || isDeleting) return;
    const deletedName = confirmDeleteStudent.fullName;
    setActionError(null);
    setIsDeleting(true);
    try {
      const res = await deleteStudent(confirmDeleteStudent.id);
      if (!res.ok) {
        setActionError(res.error);
        setConfirmDeleteStudent(null);
        return;
      }
      setConfirmDeleteStudent(null);
      setDeleteToast(t('students.deletedToast', { name: deletedName }));
      window.setTimeout(() => setDeleteToast(null), 4000);
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <div className="p-4 md:p-6 space-y-6 max-w-7xl mx-auto">
      {deleteToast && (
        <div className="fixed top-5 right-5 z-50 bg-[#101C32] text-white text-xs px-4 py-2.5 rounded-xl shadow-2xl border border-[#C6A15B] flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          <span className="font-semibold">{deleteToast}</span>
        </div>
      )}
      {actionError && (
        <div className="p-3.5 rounded-2xl bg-rose-50 border border-rose-300 text-rose-800 text-xs font-semibold flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
            <span className="break-words">{actionError}</span>
          </div>
          <button
            type="button"
            onClick={() => setActionError(null)}
            className="p-1 rounded-lg hover:bg-rose-100 text-rose-600 cursor-pointer shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-white p-5 rounded-2xl border border-slate-200 shadow-2xs">
        <div>
          <h1 className="text-lg font-extrabold text-slate-900">{t('students.title')}</h1>
          <p className="text-xs text-slate-500">{t('students.subtitle')}</p>
        </div>
        {role !== 'security' && (
          <button
            onClick={onOpenAddModal}
            className="px-4 py-2.5 bg-[#101C32] hover:bg-[#1A2D4F] border border-[#C6A15B]/50 text-[#C6A15B] hover:text-white font-bold text-xs rounded-xl shadow-sm transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-4 h-4 text-[#C6A15B]" />
            {t('students.addStudent')}
          </button>
        )}
      </div>

      {/* Priority Section: Students who need bed assignments */}
      <div className="bg-white rounded-2xl border border-amber-200/90 shadow-2xs overflow-hidden">
        <div className="bg-gradient-to-r from-amber-500/10 via-amber-500/5 to-transparent border-b border-amber-200/70 p-4 sm:p-5 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center shrink-0">
              <BedDouble className="w-5 h-5 text-amber-700" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-base font-extrabold text-slate-900">
                  {t('students.awaitingCount', { count: unassignedStudents.length })}
                </h2>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-amber-100 text-amber-800 border border-amber-300">
                  {unassignedStudents.length}
                </span>
              </div>
              <p className="text-xs text-slate-500">
                {unassignedStudents.length > 0
                  ? t('students.awaitingDesc')
                  : t('students.noAwaiting')}
              </p>
            </div>
          </div>
        </div>

        {unassignedStudents.length === 0 ? (
          <div className="p-8 text-center text-slate-400 flex flex-col items-center justify-center gap-2">
            <CheckCircle2 className="w-8 h-8 text-emerald-500" />
            <p className="text-xs font-semibold text-slate-600">{t('students.noAwaiting')}</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-amber-50/50 text-slate-500 font-bold border-b border-amber-100 uppercase tracking-wider text-[10px]">
                <tr>
                  <th className="p-3.5">{t('students.fullName')}</th>
                  <th className="p-3.5">{t('students.phone')}</th>
                  <th className="p-3.5">{t('students.university')}</th>
                  <th className="p-3.5">{t('students.status')}</th>
                  <th className="p-3.5">{t('rooms.title')}</th>
                  <th className="p-3.5">{t('applications.submittedAt')}</th>
                  <th className="p-3.5 text-right">{t('common.actions')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-medium text-slate-800">
                {unassignedStudents.map((std) => (
                  <tr key={std.id} className="hover:bg-amber-50/30 transition-colors">
                    <td className="p-3.5">
                      <div className="font-extrabold text-slate-900">
                        <HighlightText text={std.fullName} query={search} />
                      </div>
                      <div className="text-[10px] text-slate-400 font-mono">
                        <HighlightText text={std.passportNumber} query={search} />
                      </div>
                    </td>
                    <td className="p-3.5 font-mono text-[11px]">
                      <div>
                        <HighlightText text={std.phone} query={search} />
                      </div>
                      {canManageCredentials && (
                        <div className="mt-1 inline-flex items-center gap-1 bg-slate-100 border border-slate-200 rounded-md px-1.5 py-0.5 text-[10px]">
                          <KeyRound className="w-3 h-3 text-[#B5893F] shrink-0" />
                          <span className={std.tempPassword ? 'font-bold text-slate-800 tracking-wider' : 'text-slate-400 font-sans'}>
                            {std.tempPassword || t('students.passwordNotSet')}
                          </span>
                          {std.tempPassword && (
                            <button
                              type="button"
                              onClick={() => handleCopyPassword(std.tempPassword!, `unassigned-pw-${std.id}`)}
                              className="p-0.5 text-slate-500 hover:text-slate-900 cursor-pointer"
                              title={t('applications.copyCredentials')}
                            >
                              {copiedKey === `unassigned-pw-${std.id}` ? (
                                <Check className="w-3 h-3 text-emerald-600" />
                              ) : (
                                <Copy className="w-3 h-3" />
                              )}
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => void handleResetPassword(std)}
                            disabled={resettingId === std.id}
                            className="p-0.5 text-slate-500 hover:text-[#101C32] disabled:opacity-40 cursor-pointer"
                            title={std.tempPassword ? t('students.resetPassword') : t('students.generatePassword')}
                          >
                            <RefreshCw className={`w-3 h-3 ${resettingId === std.id ? 'animate-spin' : ''}`} />
                          </button>
                        </div>
                      )}
                    </td>
                    <td className="p-3.5 max-w-[180px] truncate">
                      <div>
                        <HighlightText text={std.university} query={search} />
                      </div>
                      <div className="text-[10px] text-slate-400">
                        {std.course}-{t('common.course')} (<HighlightText text={std.group} query={search} />)
                      </div>
                    </td>
                    <td className="p-3.5">
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-full uppercase bg-emerald-100 text-emerald-800">
                        {t(`students.status.${std.status}`) || std.status}
                      </span>
                    </td>
                    <td className="p-3.5">
                      <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-700 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-md">
                        <AlertCircle className="w-3 h-3 text-amber-600 shrink-0" />
                        {t('beds.available')}
                      </span>
                    </td>
                    <td className="p-3.5 text-slate-500">{formatDate(std.createdAt)}</td>
                    <td className="p-3.5 text-right">
                      <div className="flex items-center justify-end gap-1.5">
                        {role !== 'security' && onOpenAssignModal && (
                          <button
                            type="button"
                            onClick={() => onOpenAssignModal(std.id)}
                            className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold transition-all shadow-sm inline-flex items-center justify-center gap-1.5 cursor-pointer"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            {t('students.assignBed')}
                          </button>
                        )}
                        {role !== 'security' && (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteStudent(std)}
                            className="px-2.5 py-1.5 bg-rose-50 hover:bg-rose-600 text-rose-700 hover:text-white border border-rose-200 rounded-xl text-xs font-bold transition-colors inline-flex items-center gap-1 cursor-pointer"
                            title={t('students.deleteResident')}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>{t('common.delete')}</span>
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Search, Filters & Sorting Toolbar */}
      <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-2xs space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 text-xs">
          {/* Search bar */}
          <div className="relative sm:col-span-2 lg:col-span-2">
            <Search className="w-4 h-4 absolute left-3 top-2.5 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setCurrentPage(1);
              }}
              placeholder={t('header.searchPlaceholder')}
              className="w-full bg-slate-50 border border-slate-200 pl-9 pr-8 py-2 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#C6A15B] focus:bg-white text-xs"
            />
            {search && (
              <button
                type="button"
                onClick={() => {
                  setSearch('');
                  setCurrentPage(1);
                }}
                className="absolute right-2.5 top-2.5 text-slate-400 hover:text-slate-600 cursor-pointer"
                title={t('common.clearSearch')}
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          {/* Floor filter */}
          <div>
            <select
              value={floorFilter}
              onChange={(e) => {
                setFloorFilter(e.target.value === 'all' ? 'all' : Number(e.target.value));
                setCurrentPage(1);
              }}
              className="w-full bg-slate-50 border border-slate-200 px-3 py-2 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#C6A15B] focus:bg-white font-medium text-slate-700"
            >
              <option value="all">{t('students.filterAllFloors')}</option>
              <option value={2}>2-{t('common.floor')}</option>
              <option value={3}>3-{t('common.floor')}</option>
              <option value={4}>4-{t('common.floor')}</option>
              <option value={5}>5-{t('common.floor')}</option>
            </select>
          </div>

          {/* Status filter */}
          <div>
            <select
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value);
                setCurrentPage(1);
              }}
              className="w-full bg-slate-50 border border-slate-200 px-3 py-2 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#C6A15B] focus:bg-white font-medium text-slate-700"
            >
              <option value="all">{t('students.filterAllStatuses')}</option>
              <option value="active">{t('students.filterActive')}</option>
              <option value="former">{t('students.status.former')}</option>
              <option value="deleted_pending_purge">{t('students.status.deleted')}</option>
            </select>
          </div>

          {/* Sorting rule */}
          <div>
            <select
              value={sortBy}
              onChange={(e) => {
                setSortBy(e.target.value as any);
                setCurrentPage(1);
              }}
              className="w-full bg-slate-50 border border-slate-200 px-3 py-2 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#C6A15B] focus:bg-white font-medium text-slate-700"
            >
              <option value="deadline">{t('students.sortDeadline')}</option>
              <option value="overdue">{t('students.sortOverdue')}</option>
              <option value="name">{t('students.sortName')}</option>
            </select>
          </div>
        </div>

        {search.trim() && (
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs pt-2 border-t border-slate-100 text-slate-500">
            <span className="flex items-center gap-1.5 flex-wrap">
              <span className="inline-block w-2 h-2 rounded-full bg-amber-400"></span>
              <span>
                {t('students.searchSummary', {
                  query: search,
                  count: sortedAndFilteredStudents.length,
                })}
              </span>
            </span>
            <button
              type="button"
              onClick={() => {
                setSearch('');
                setCurrentPage(1);
              }}
              className="text-sky-600 hover:text-sky-700 font-semibold cursor-pointer text-left sm:text-right"
            >
              {t('common.clearSearch')}
            </button>
          </div>
        )}
      </div>

      {/* Main Students & Payment Deadline Table */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-2xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-slate-500 font-bold border-b border-slate-200 uppercase tracking-wider text-[10px]">
              <tr>
                <th className="p-3.5">{t('students.fullName')}</th>
                <th className="p-3.5">{t('students.roomBed')}</th>
                <th className="p-3.5">{t('students.monthlyTariff')}</th>
                <th className="p-3.5">{t('students.amountPaid')}</th>
                <th className="p-3.5">{t('students.debt')}</th>
                <th className="p-3.5">{t('students.paymentDeadline')}</th>
                <th className="p-3.5">{t('payments.collectionStatus')}</th>
                <th className="p-3.5 text-right">{t('students.actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 font-medium text-slate-800">
              {paginatedStudents.length === 0 ? (
                <tr>
                  <td colSpan={8} className="p-8 text-center text-slate-400">
                    {search ? (
                      <div className="flex flex-col items-center justify-center gap-2">
                        <Search className="w-8 h-8 text-slate-300" />
                        <p className="text-sm font-semibold text-slate-600">
                          {t('students.searchNoResults', { query: search })}
                        </p>
                        <button
                          type="button"
                          onClick={() => {
                            setSearch('');
                            setCurrentPage(1);
                          }}
                          className="mt-1 text-xs text-sky-600 hover:text-sky-700 font-bold underline cursor-pointer"
                        >
                          {t('common.clearSearch')}
                        </button>
                      </div>
                    ) : (
                      t('students.noStudents')
                    )}
                  </td>
                </tr>
              ) : (
                paginatedStudents.map((std) => {
                  const billing = studentBillingMap.get(std.id);
                  const summary = billing?.summary;
                  const monthlyRate = summary?.monthlyRate ?? std.monthlyTariff;
                  const totalPaid = summary?.totalPaid ?? 0;
                  const remainingBalance = summary?.remainingBalance ?? std.debtAmount ?? 0;
                  const paidUntilDate = summary?.paidUntilDate ?? std.paidUntil;
                  const hasDebt = remainingBalance > 0;

                  return (
                    <tr key={std.id} className="hover:bg-slate-50 transition-colors">
                      {/* Full Name & Passport & Phone */}
                      <td className="p-3.5">
                        <div className="font-extrabold text-slate-900">
                          <HighlightText text={std.fullName} query={search} />
                        </div>
                        <div className="text-[10px] text-slate-400 font-mono flex items-center gap-1.5 flex-wrap mt-0.5">
                          <HighlightText text={std.passportNumber} query={search} />
                          {std.phone && (
                            <>
                              <span>•</span>
                              <HighlightText text={std.phone} query={search} />
                            </>
                          )}
                        </div>
                        {canManageCredentials && (
                          <div className="mt-1 inline-flex items-center gap-1 bg-slate-100/90 border border-slate-200 rounded-md px-1.5 py-0.5 text-[10px]">
                            <KeyRound className="w-3 h-3 text-[#B5893F] shrink-0" />
                            <span className={std.tempPassword ? 'font-mono font-bold text-slate-800 tracking-wider' : 'text-slate-400'}>
                              {std.tempPassword || t('students.passwordNotSet')}
                            </span>
                            {std.tempPassword && (
                              <button
                                type="button"
                                onClick={() => handleCopyPassword(std.tempPassword!, `row-pw-${std.id}`)}
                                className="p-0.5 text-slate-500 hover:text-slate-900 cursor-pointer"
                                title={t('applications.copyCredentials')}
                              >
                                {copiedKey === `row-pw-${std.id}` ? (
                                  <Check className="w-3 h-3 text-emerald-600" />
                                ) : (
                                  <Copy className="w-3 h-3" />
                                )}
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => void handleResetPassword(std)}
                              disabled={resettingId === std.id}
                              className="p-0.5 text-slate-500 hover:text-[#101C32] disabled:opacity-40 cursor-pointer"
                              title={std.tempPassword ? t('students.resetPassword') : t('students.generatePassword')}
                            >
                              <RefreshCw className={`w-3 h-3 ${resettingId === std.id ? 'animate-spin' : ''}`} />
                            </button>
                          </div>
                        )}
                      </td>

                      {/* Room & Bed */}
                      <td className="p-3.5">
                        {std.roomNumber ? (
                          <div>
                            <span className="font-bold text-sky-700">
                              {(std.bedIdentifier || std.bedNumber) ? (
                                t('student.roomBedFormat', {
                                  room: std.roomNumber,
                                  bed: String(std.bedIdentifier || std.bedNumber),
                                })
                              ) : (
                                <>
                                  {t('common.room')}{' '}
                                  <HighlightText text={std.roomNumber} query={search} />
                                </>
                              )}
                            </span>
                            <span className="text-[10px] text-slate-500 block">
                              {typeof std.floor === 'number' && std.floor > 0
                                ? `${std.floor}-${t('common.floor')}`
                                : ''}
                              {std.roomType
                                ? `${typeof std.floor === 'number' && std.floor > 0 ? ' · ' : ''}${t(`rooms.${std.roomType}`)}`
                                : ''}
                            </span>
                          </div>
                        ) : (
                          <span className="text-amber-600 font-semibold text-[11px]">{t('student.awaitingRoom')}</span>
                        )}
                      </td>

                      {/* Monthly Tariff */}
                      <td className="p-3.5 font-bold text-slate-700 tabular-nums whitespace-nowrap">
                        {formatCurrency(monthlyRate)}
                      </td>

                      {/* Amount Paid */}
                      <td className="p-3.5 font-semibold text-emerald-600 tabular-nums whitespace-nowrap">
                        {formatCurrency(totalPaid)}
                      </td>

                      {/* Outstanding Balance / Debt */}
                      <td className="p-3.5 whitespace-nowrap">
                        {hasDebt ? (
                          <span className="font-bold text-rose-600 tabular-nums">
                            {formatCurrency(remainingBalance)}
                          </span>
                        ) : (
                          <span className="text-emerald-600 font-semibold">{t('student.noDebt')}</span>
                        )}
                      </td>

                      {/* Paid-Through Date */}
                      <td className="p-3.5 whitespace-nowrap">
                        <div className="font-semibold text-slate-800 tabular-nums">
                          {formatShortDateDisplay(paidUntilDate)}
                        </div>
                      </td>

                      {/* Live Days Remaining Badge */}
                      <td className="p-3.5 whitespace-nowrap">
                        <PaymentExpiryBadge paidUntilDate={paidUntilDate} compact />
                      </td>

                      {/* Actions */}
                      <td className="p-3.5 text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          {role !== 'security' && !std.roomNumber && onOpenAssignModal && (
                            <button
                              type="button"
                              onClick={() => onOpenAssignModal(std.id)}
                              className="px-2.5 py-1 bg-emerald-50 hover:bg-emerald-600 text-emerald-800 hover:text-white border border-emerald-300 rounded-lg text-[11px] font-bold transition-all shadow-2xs cursor-pointer"
                            >
                              + {t('students.assignBed')}
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => onSelectStudent(std.id)}
                            className="px-2.5 py-1 bg-slate-100 hover:bg-[#101C32] hover:text-[#C6A15B] text-slate-700 rounded-lg text-xs font-semibold transition-colors cursor-pointer"
                          >
                            {t('common.details')}
                          </button>
                          {role !== 'security' && (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteStudent(std)}
                              className="px-2.5 py-1 bg-rose-50 hover:bg-rose-600 text-rose-700 hover:text-white border border-rose-200 rounded-lg text-xs font-semibold transition-colors inline-flex items-center gap-1 cursor-pointer"
                              title={t('students.deleteResident')}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              <span>{t('common.delete')}</span>
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination Controller */}
        {sortedAndFilteredStudents.length > 0 && (
          <div className="p-4 bg-slate-50 border-t border-slate-200 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-slate-600">
            <div className="flex flex-wrap items-center gap-3">
              <span>
                {t('common.total')}: <strong className="text-slate-900">{sortedAndFilteredStudents.length}</strong> {t('nav.students').toLowerCase()} (
                {safePage} / {totalPages} {t('common.page')})
              </span>
              <div className="inline-flex items-center gap-1.5">
                <label className="text-slate-500">{t('students.perPage')}:</label>
                <select
                  value={itemsPerPage}
                  onChange={(e) => {
                    setItemsPerPage(Number(e.target.value));
                    setCurrentPage(1);
                  }}
                  className="bg-white border border-slate-200 rounded-lg px-2 py-1 text-xs font-bold text-slate-700 focus:outline-none focus:ring-2 focus:ring-[#C6A15B]"
                >
                  <option value={10}>10</option>
                  <option value={25}>25</option>
                  <option value={50}>50</option>
                  <option value={100}>100</option>
                </select>
              </div>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setCurrentPage((prev) => Math.max(prev - 1, 1))}
                disabled={safePage === 1}
                aria-label="Previous Page"
                className="p-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer transition-colors shadow-2xs"
              >
                <ChevronLeft className="w-4 h-4 text-slate-700" />
              </button>

              <div className="flex items-center gap-1">
                {Array.from({ length: totalPages }, (_, i) => i + 1)
                  .filter((page) => {
                    if (totalPages <= 7) return true;
                    if (page === 1 || page === totalPages) return true;
                    return Math.abs(page - safePage) <= 1;
                  })
                  .reduce<(number | string)[]>((acc, page, idx, arr) => {
                    if (idx > 0 && page - (arr[idx - 1] as number) > 1) {
                      acc.push('...');
                    }
                    acc.push(page);
                    return acc;
                  }, [])
                  .map((item, idx) => {
                    if (item === '...') {
                      return (
                        <span key={`dots-${idx}`} className="px-2 text-slate-400 font-medium">
                          ...
                        </span>
                      );
                    }
                    const pageNum = item as number;
                    const isActive = safePage === pageNum;
                    return (
                      <button
                        key={pageNum}
                        type="button"
                        onClick={() => setCurrentPage(pageNum)}
                        className={`min-w-[32px] h-8 px-2.5 text-xs font-bold rounded-xl border transition-all cursor-pointer ${
                          isActive
                            ? 'bg-[#101C32] text-[#C6A15B] border-[#101C32] shadow-sm'
                            : 'bg-white hover:bg-slate-100 text-slate-700 border-slate-200'
                        }`}
                      >
                        {pageNum}
                      </button>
                    );
                  })}
              </div>

              <button
                type="button"
                onClick={() => setCurrentPage((prev) => Math.min(prev + 1, totalPages))}
                disabled={safePage === totalPages}
                aria-label="Next Page"
                className="p-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer transition-colors shadow-2xs"
              >
                <ChevronRight className="w-4 h-4 text-slate-700" />
              </button>
            </div>
          </div>
        )}
      </div>

      <ConfirmDeleteModal
        isOpen={Boolean(confirmDeleteStudent)}
        title={t('students.confirmDeleteTitle')}
        badgeText={confirmDeleteStudent?.fullName}
        description={t('students.confirmDeleteDesc', {
          name: confirmDeleteStudent?.fullName || '',
        })}
        detailNote={
          confirmDeleteStudent?.roomNumber
            ? t('students.confirmDeleteBedRelease', {
                room: confirmDeleteStudent.roomNumber,
                bed: String(
                  confirmDeleteStudent.bedIdentifier || confirmDeleteStudent.bedNumber || '—'
                ),
              })
            : t('students.confirmDeleteNoBed')
        }
        confirmLabel={t('common.delete')}
        cancelLabel={t('common.cancel')}
        onConfirm={() => void handleConfirmDeleteResident()}
        onCancel={() => {
          if (!isDeleting) setConfirmDeleteStudent(null);
        }}
      />
    </div>
  );
};
