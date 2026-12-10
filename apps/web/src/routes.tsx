// Web routes (docs/screens.md "Navigation map"). The root sends each phase to its screen and runs auto-lock.
import { useEffect } from 'react';
import { Navigate, Outlet, useLocation, useNavigate, type RouteObject } from 'react-router';
import { boot, lockApp, sync, useApp } from './app-state';
import { t } from './i18n';
import { startAutoLock } from './lib/autolock';
import styles from './routes.module.css';
import { Approve } from './screens/Approve';
import { ChangePassphrase } from './screens/ChangePassphrase';
import { DeleteData, Deleted } from './screens/DeleteData';
import { Export } from './screens/Export';
import { Recover } from './screens/Recover';
import { NewRecoveryKey, RecoveryKey } from './screens/RecoveryKey';
import { History } from './screens/History';
import { Settings } from './screens/Settings';
import { Setup } from './screens/Setup';
import { Shell } from './screens/Shell';
import { Today } from './screens/Today';
import { Unlock } from './screens/Unlock';

function Start() {
  return (
    <main className={styles.start}>
      <h1 className={styles.name}>{t('common.appName')}</h1>
      <p className={styles.tagline}>{t('common.tagline')}</p>
    </main>
  );
}

function Root() {
  const { phase, autoLockMinutes: minutes } = useApp();
  const { pathname } = useLocation();
  const navigate = useNavigate();

  useEffect(() => {
    void boot();
  }, []);

  // While unlocked: pull other devices' changes every 30 s with the tab visible, and on coming back to it.
  useEffect(() => {
    if (phase !== 'unlocked') return;
    const pull = () => {
      if (document.visibilityState === 'visible') void sync();
    };
    const timer = setInterval(pull, 30_000);
    document.addEventListener('visibilitychange', pull);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', pull);
    };
  }, [phase]);

  useEffect(() => {
    if (phase !== 'unlocked') return;
    return startAutoLock(document, () => document.visibilityState === 'hidden', minutes, () => {
      lockApp();
      navigate('/unlock', { replace: true });
    });
  }, [phase, minutes, navigate]);

  if (phase === 'loading') return null;
  // A browser with no device: Setup, or sign in as a new browser and wait for approval (milestone 5).
  if (phase === 'setup' && !['/setup', '/unlock', '/approve', '/recover', '/deleted'].includes(pathname)) return <Navigate to="/setup" replace />;
  if (phase === 'locked' && !['/unlock', '/recover', '/approve'].includes(pathname)) return <Navigate to="/unlock" replace />;
  if ((phase === 'locked' || phase === 'setup') && pathname === '/unlock') return <Unlock autoLockMinutes={minutes} />;
  if (phase === 'unlocked' && ['/unlock', '/setup', '/recover', '/'].includes(pathname)) return <Navigate to="/today" replace />;
  return <Outlet />;
}

export const routes: RouteObject[] = [
  {
    element: <Root />,
    children: [
      { path: '/setup', element: <Setup /> },
      { path: '/approve', element: <Approve /> },
      { path: '/recover', element: <Recover /> },
      { path: '/deleted', element: <Deleted /> },
      {
        element: <Shell />,
        children: [
          { path: '/today/*', element: <Today /> },
          { path: '/history', element: <History /> },
          { path: '/settings', element: <Settings /> },
          { path: '/settings/approve/:requestId', element: <Settings /> },
          { path: '/settings/devices/:deviceId/remove', element: <Settings /> },
          { path: '/settings/export', element: <Export /> },
          { path: '/settings/passphrase', element: <ChangePassphrase /> },
          { path: '/settings/delete', element: <DeleteData /> },
          { path: '/settings/recovery-key', element: <RecoveryKey /> },
          { path: '/settings/recovery-key/new', element: <NewRecoveryKey /> },
          { path: '*', element: <Start /> },
        ],
      },
    ],
  },
];
