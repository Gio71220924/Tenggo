// The unlocked frame (web artboards): sidebar with navigation, sync status and Lock; the screen on the right.
// On phones the sidebar is a bottom tab bar (Shell.module.css).
import { useEffect } from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router';
import { lockApp, sync, useApp } from '../app-state';
import { t } from '../i18n';
import { ago } from '../lib/dates';
import { Mark, useNow } from '../ui';
import ui from '../ui.module.css';
import css from './Shell.module.css';

/** Sync status and the Lock button: in the sidebar, and at the top of Settings on phones (decision 47). */
export function SyncStatus({ className }: { className: string | undefined }) {
  const { online, syncedAt, devices } = useApp();
  const navigate = useNavigate();
  const now = useNow(30_000);
  const count = devices?.filter((d) => d.status === 'active').length ?? 1;
  const status = !online
    ? t('common.offlineSyncLater')
    : syncedAt === null
      ? null
      : now - syncedAt < 60_000
        ? t('status.syncedJustNow', { count })
        : t('status.syncedAgo', { ago: ago(syncedAt, now), count });

  return (
    <div className={`${css.status} ${className ?? ''}`}>
      <div className={css.statusText}>
        <span className={css.statusTitle}>{t('status.e2ee')}</span>
        {status ? (
          <span className={ui.help} role="status">
            {status}
          </span>
        ) : null}
      </div>
      <button
        type="button"
        className={css.lock}
        aria-label={t('status.lockNowA11y')}
        onClick={() => {
          lockApp();
          navigate('/unlock', { replace: true });
        }}
      >
        {t('status.lock')}
      </button>
    </div>
  );
}

export function Shell() {
  useEffect(() => {
    const timer = setInterval(() => void sync(), 60_000);
    const reconnect = () => void sync();
    window.addEventListener('online', reconnect);
    return () => {
      clearInterval(timer);
      window.removeEventListener('online', reconnect);
    };
  }, []);

  const link = ({ isActive }: { isActive: boolean }) => (isActive ? `${css.link} ${css.active}` : css.link);

  return (
    <div className={css.shell}>
      <aside className={css.side}>
        <div className={css.brand}>
          <Mark className={css.brandMark} />
          <span className={css.brandName}>{t('common.appName')}</span>
        </div>
        <nav className={css.nav}>
          <NavLink to="/today" className={link}>
            {t('tabs.today')}
          </NavLink>
          <NavLink to="/history" className={link}>
            {t('tabs.history')}
          </NavLink>
          <NavLink to="/settings" className={link}>
            {t('tabs.settings')}
          </NavLink>
        </nav>
        <SyncStatus className={css.sideStatus} />
      </aside>
      <main className={css.main}>
        <Outlet />
      </main>
    </div>
  );
}
