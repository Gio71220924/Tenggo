// Web routes (docs/screens.md "Navigation map"). The root sends each phase to its screen.
import { useEffect } from 'react';
import { Navigate, Outlet, useLocation, type RouteObject } from 'react-router';
import { boot, useApp } from './app-state';
import { t } from './i18n';
import styles from './routes.module.css';
import { Setup } from './screens/Setup';

function Start() {
  return (
    <main className={styles.start}>
      <h1 className={styles.name}>{t('common.appName')}</h1>
      <p className={styles.tagline}>{t('common.tagline')}</p>
    </main>
  );
}

function Root() {
  const { phase } = useApp();
  const { pathname } = useLocation();
  useEffect(() => {
    void boot();
  }, []);
  if (phase === 'loading') return null;
  if (phase === 'setup' && pathname !== '/setup') return <Navigate to="/setup" replace />;
  return <Outlet />;
}

export const routes: RouteObject[] = [
  {
    element: <Root />,
    children: [
      { path: '/setup', element: <Setup /> },
      { path: '*', element: <Start /> },
    ],
  },
];
