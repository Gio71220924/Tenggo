// Web routes (docs/screens.md "Navigation map"). Screens are added step by step in milestone 3.
import type { RouteObject } from 'react-router';
import { t } from './i18n';
import styles from './routes.module.css';

function Start() {
  return (
    <main className={styles.start}>
      <h1 className={styles.name}>{t('common.appName')}</h1>
      <p className={styles.tagline}>{t('common.tagline')}</p>
    </main>
  );
}

export const routes: RouteObject[] = [{ path: '*', element: <Start /> }];
