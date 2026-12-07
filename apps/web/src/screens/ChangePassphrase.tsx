// Change passphrase (WebChangePassphrase artboard, docs/screens.md; decision 65). Online only. Other browsers sign
// in again with one approval (decision 36); the iPhone row waits for the native app (decision 66).
import { useState } from 'react';
import { Link } from 'react-router';
import { DecryptionError } from '@tenggo/core';
import { db, setDeviceState, useApp } from '../app-state';
import { t } from '../i18n';
import { ApiError, OfflineError } from '../lib/api';
import { lockedUntil, triesLeft } from '../lib/autolock';
import { changePassphrase } from '../lib/passphrase';
import { currentSession } from '../lib/session';
import { Field, countdown, useNow } from '../ui';
import ui from '../ui.module.css';
import css from './Settings.module.css';
import unlock from './Unlock.module.css';

export function ChangePassphrase() {
  const { online } = useApp();
  const now = useNow();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [failures, setFailures] = useState(0);
  const [lastFailure, setLastFailure] = useState(0);
  const [failed, setFailed] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  const until = lockedUntil(failures, lastFailure);
  const waiting = until !== null && until > now;
  const ready = !!current && next.length >= 12 && next === confirm && online && !busy && !waiting;

  async function submit() {
    const x = currentSession();
    if (!x) return;
    setBusy(true);
    setFailed(null);
    try {
      setDeviceState(await changePassphrase(db, x, current, next));
      setCurrent('');
      setNext('');
      setConfirm('');
      setDone(true);
    } catch (err) {
      if (err instanceof DecryptionError || (err instanceof ApiError && err.status === 401)) {
        setFailures((n) => n + 1);
        setLastFailure(Date.now());
      } else setFailed(err instanceof OfflineError ? t('common.offlineAction') : t('common.requestFailed'));
    } finally {
      setBusy(false);
    }
  }

  const wrong = waiting
    ? t('lock.web.lockedOut', { countdown: countdown(Math.ceil(((until ?? 0) - now) / 1000)) })
    : failures > 0 && triesLeft(failures) > 0
      ? t('lock.web.wrongPassphrase', { count: triesLeft(failures) })
      : null;

  return (
    <div className={css.settings}>
      <Link to="/settings" className={ui.text}>
        ‹ {t('settings.backA11y')}
      </Link>
      <div className={css.group}>
        <h1 className={css.title}>{t('changePassphrase.titleWeb')}</h1>
        <p className={ui.lead}>{t('changePassphrase.bodyWeb')}</p>
      </div>

      {done ? (
        <section className={`${ui.card} ${css.panel}`}>
          <div role="status" className={css.rowText}>
            <span className={css.rowLabel}>{t('changePassphrase.doneTitle')}</span>
            <span className={ui.help}>{t('changePassphrase.doneBodyWeb')}</span>
          </div>
          <Link to="/settings" className={`${ui.primary} ${css.buttonLink}`}>
            {t('changePassphrase.backToSettings')}
          </Link>
        </section>
      ) : (
        <form
          className={`${ui.card} ${css.panel}`}
          onSubmit={(e) => {
            e.preventDefault();
            if (ready) void submit();
          }}
        >
          <Field
            label={t('common.currentPassphrase')}
            type="password"
            autoComplete="current-password"
            placeholder={t('common.currentPassphrasePlaceholder')}
            value={current}
            disabled={waiting}
            onChange={(e) => setCurrent(e.target.value)}
            error={wrong ?? failed ?? (online ? null : t('common.offlineAction'))}
          />
          <Field
            label={t('common.newPassphrase')}
            type="password"
            autoComplete="new-password"
            placeholder={t('common.newPassphrasePlaceholder')}
            value={next}
            onChange={(e) => setNext(e.target.value)}
            help={t('common.passphraseTip')}
          />
          <Field
            label={t('common.confirmNewPassphrase')}
            type="password"
            autoComplete="new-password"
            placeholder={t('common.confirmPassphrasePlaceholder')}
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
          />
          <button type="submit" className={ui.primary} disabled={!ready}>
            {t('changePassphrase.submit')}
          </button>
        </form>
      )}

      <ul className={`${ui.card} ${unlock.notes}`}>
        <li>
          <span className={unlock.noteTitle}>{t('changePassphrase.infoEntriesTitle')}</span>
          <span className={ui.help}>{t('changePassphrase.infoEntriesBody')}</span>
        </li>
        <li>
          <span className={unlock.noteTitle}>{t('changePassphrase.infoRecoveryTitle')}</span>
          <span className={ui.help}>{t('changePassphrase.infoRecoveryBody')}</span>
        </li>
        <li>
          <span className={unlock.noteTitle}>{t('changePassphrase.infoBrowsersTitle')}</span>
          <span className={ui.help}>{t('changePassphrase.infoBrowsersBodyWeb')}</span>
        </li>
      </ul>
    </div>
  );
}
