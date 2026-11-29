import React from 'react';
import { Bell, CheckCheck, Trash2, X } from 'lucide-react';
import { useDorm } from '../context/DormContext';
import { useI18n } from '../i18n/I18nContext';
import {
  filterNotificationsForSession,
  formatNotificationDateTimeLocal,
  getNotificationDisplayText,
} from '../utils/notificationUtils';

export const S120_NotificationsView: React.FC = () => {
  const {
    role,
    activeStudentId,
    notifications,
    markNotificationAsRead,
    markAllNotificationsAsRead,
    clearNotifications,
    deleteNotification,
  } = useDorm();
  const { t } = useI18n();

  const visibleNotifs = filterNotificationsForSession(notifications, role, activeStudentId);
  const unreadCount = visibleNotifs.filter((n) => !n.isRead).length;

  return (
    <div className="p-4 md:p-6 space-y-6 max-w-5xl mx-auto">
      <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-2xs flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-[#101C32] text-[#C6A15B] flex items-center justify-center shrink-0">
            <Bell className="w-5 h-5" />
          </div>
          <div>
            <div className="flex items-center gap-2.5 flex-wrap">
              <h1 className="text-lg font-extrabold text-slate-900">{t('notifications.title')}</h1>
              {unreadCount > 0 ? (
                <span className="text-[11px] font-bold bg-[#101C32] text-[#C6A15B] px-2.5 py-0.5 rounded-full tabular-nums">
                  {t('notifications.unreadCount', { count: unreadCount })}
                </span>
              ) : visibleNotifs.length > 0 ? (
                <span className="text-[11px] font-semibold bg-slate-100 text-slate-600 px-2.5 py-0.5 rounded-full">
                  {t('notifications.allRead')}
                </span>
              ) : null}
            </div>
            <p className="text-xs text-slate-500 mt-0.5">{t('notifications.subtitle')}</p>
          </div>
        </div>

        {visibleNotifs.length > 0 && (
          <div className="flex items-center gap-2 flex-wrap">
            {unreadCount > 0 && (
              <button
                type="button"
                onClick={markAllNotificationsAsRead}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#101C32] hover:bg-[#1A2D4F] text-white text-xs font-semibold transition-colors cursor-pointer"
              >
                <CheckCheck className="w-3.5 h-3.5 text-[#C6A15B]" />
                <span>{t('notifications.markAllRead')}</span>
              </button>
            )}
            <button
              type="button"
              onClick={clearNotifications}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 hover:border-rose-300 bg-white hover:bg-rose-50 text-slate-700 hover:text-rose-700 text-xs font-semibold transition-colors cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>{t('notifications.clearAll')}</span>
            </button>
          </div>
        )}
      </div>

      <div className="bg-white p-4 sm:p-6 rounded-2xl border border-slate-200 shadow-2xs space-y-3">
        {visibleNotifs.length === 0 ? (
          <div className="py-10 text-center space-y-2">
            <div className="w-11 h-11 rounded-full bg-slate-100 text-slate-400 flex items-center justify-center mx-auto">
              <Bell className="w-5 h-5" />
            </div>
            <p className="text-slate-500 text-sm font-medium">{t('notifications.empty')}</p>
          </div>
        ) : (
          visibleNotifs.map((n) => {
            const { title, message } = getNotificationDisplayText(n, t);
            const formattedTimestamp = formatNotificationDateTimeLocal(n.date);
            return (
              <div
                key={n.id}
                onClick={() => {
                  if (!n.isRead) markNotificationAsRead(n.id);
                }}
                className={`p-4 rounded-xl border text-xs transition-all flex items-start justify-between gap-3 ${
                  !n.isRead
                    ? 'bg-[#F7F5F0] border-[#C6A15B] shadow-xs cursor-pointer'
                    : 'bg-white border-slate-200'
                }`}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-3 mb-1 flex-wrap">
                    <div className="flex items-center gap-2 min-w-0">
                      {!n.isRead && (
                        <span className="w-2 h-2 rounded-full bg-[#C6A15B] shrink-0" />
                      )}
                      <span className="font-bold text-slate-900 text-sm">{title}</span>
                    </div>
                    <span className="text-[11px] font-medium text-slate-500 tabular-nums shrink-0">
                      {formattedTimestamp}
                    </span>
                  </div>
                  <p className="text-slate-700 leading-relaxed">{message}</p>
                </div>

                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    deleteNotification(n.id);
                  }}
                  title={t('notifications.deleteItem')}
                  aria-label={t('notifications.deleteItem')}
                  className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition-colors cursor-pointer shrink-0"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};
