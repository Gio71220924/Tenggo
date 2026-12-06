// Web routes (docs/screens.md "Navigation map"). The root sends each phase to its screen and runs auto-lock.
import { useEffect, useState } from 'react';
import { Navigate, Outlet, useLocation, useNavigate, type RouteObject } from 'react-router';
import { boot, db, lockApp, useApp } from './app-state';
import { t } from './i18n';
import { DEFAULT_AUTO_LOCK_MINUTES, startAutoLock } from './lib/autolock';
import { getMeta } from './lib/db';
import styles from './routes.module.css';
import { History } from './screens/History';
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

function useAutoLockMinutes() {
  const [minutes, setMinutes] = useState(DEFAULT_AUTO_LOCK_MINUTES);
  useEffect(() => {
    void getMeta<number>(db, 'autoLockMinutes').then((m) => setMinutes(m ?? DEFAULT_AUTO_LOCK_MINUTES));
  }, []);
  return minutes;
}

function Root() {
  const { phase } = useApp();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const minutes = useAutoLockMinutes();

  useEffect(() => {
    void boot();
  }, []);

  useEffect(() => {
    if (phase !== 'unlocked') return;
    return startAutoLock(document, () => document.visibilityState === 'hidden', minutes, () => {
      lockApp();
      navigate('/unlock', { replace: true });
    });
  }, [phase, minutes, navigate]);

  if (phase === 'loading') return null;
  if (phase === 'setup' && pathname !== '/setup') return <Navigate to="/setup" replace />;
  if (phase === 'locked' && pathname !== '/unlock') return <Navigate to="/unlock" replace />;
  if (phase === 'locked') return <Unlock autoLockMinutes={minutes} />;
  if (phase === 'unlocked' && (pathname === '/unlock' || pathname === '/setup' || pathname === '/')) return <Navigate to="/today" replace />;
  return <Outlet />;
}

export const routes: RouteObject[] = [
  {
    element: <Root />,
    children: [
      { path: '/setup', element: <Setup /> },
      {
        element: <Shell />,
        children: [
          { path: '/today/*', element: <Today /> },
          { path: '/history', element: <History /> },
          { path: '*', element: <Start /> },
        ],
      },
    ],
  },
];
