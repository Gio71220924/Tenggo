// Recovery key (WebRecoveryKey) and New recovery key (WebNewRecoveryKey), docs/screens.md. Reveal needs this
// browser's own copy and the network (decision 60); a new key rotates the vault key (decisions 61, 67).
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { DecryptionError } from '@tenggo/core';
import { db, setDeviceState, sync, useApp } from '../app-state';
import { t } from '../i18n';
import { OfflineError } from '../lib/api';
import { lockedUntil, triesLeft } from '../lib/autolock';
import { revealRecoveryKey } from '../lib/recover';
import { rotateVault } from '../lib/rotate';
import { currentSession, stepUpKey } from '../lib/session';
import { Field, KeyBox, countdown, useNow } from '../ui';
import ui from '../ui.module.css';
import css from './Settings.module.css';
import unlock from './Unlock.module.css';

/** Passphrase tries with the same local back-off as Unlock. */
export function useTries() {
  const now = useNow();
  const [failures, setFailures] = useState(0);
  const [lastFailure, setLastFailure] = useState(0);
  const until = lockedUntil(failures, lastFailure);
  const waiting = until !== null && until > now;
  const message = waiting
    ? t('lock.web.lockedOut', { countdown: countdown(Math.ceil(((until ?? 0) - now) / 1000)) })
    : failures > 0 && triesLeft(failures) > 0
      ? t('lock.web.wrongPassphrase', { count: triesLeft(failures) })
      : null;
  const miss = () => {
    setFailures((n) => n + 1);
    setLastFailure(Date.now());
  };
  return { waiting, message, miss };
}

export const failure = (err: unknown) => (err instanceof OfflineError ? t('common.offlineAction') : t('common.requestFailed'));

export function RecoveryKey() {
  const { device, online } = useApp();
  const tries = useTries();
  const [passphrase, setPassphrase] = useState('');
  const [shown, setShown] = useState('');
  const [failed, setFailed] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function reveal() {
    const x = currentSession();
    if (!x) return;
    setBusy(true);
    setFailed(null);
    try {
      const key = await revealRecoveryKey(db, x, passphrase);
      setDeviceState(x.device);
      setPassphrase('');
      setShown(key ?? '');
    } catch (err) {
      if (err instanceof DecryptionError) tries.miss();
      else setFailed(failure(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={css.settings}>
      <Link to="/settings" className={ui.text}>
        ‹ {t('settings.backA11y')}
      </Link>
      <div className={css.group}>
        <h1 className={css.title}>{t('recoveryKey.titleWeb')}</h1>
        <p className={ui.lead}>{t('recoveryKey.body')}</p>
      </div>

      {device?.recoveryKeyWrap || shown ? (
        <section className={`${ui.card} ${css.panel}`} aria-labelledby="yourKey">
          <h2 id="yourKey" className={ui.heading}>
            {t('recoveryKey.yourKey')}
          </h2>
          {shown ? (
            <>
              <KeyBox value={shown} />
              <p className={ui.help}>{t('recoveryKey.hiddenAgainWeb')}</p>
            </>
          ) : (
            <form
              className={css.panel}
              onSubmit={(e) => {
                e.preventDefault();
                if (passphrase && online && !busy && !tries.waiting) void reveal();
              }}
            >
              <Field
                label={t('recoveryKey.showWebPrompt')}
                type="password"
                autoComplete="current-password"
                placeholder={t('common.passphrasePlaceholder')}
                value={passphrase}
                disabled={tries.waiting}
                onChange={(e) => setPassphrase(e.target.value)}
                error={tries.message ?? failed ?? (online ? null : t('common.offlineAction'))}
              />
              <button type="submit" className={ui.secondary} disabled={!passphrase || !online || busy || tries.waiting}>
                {t('recoveryKey.showWeb')}
              </button>
            </form>
          )}
        </section>
      ) : null}

      <section className={`${ui.card} ${css.panel}`} aria-labelledby="createNew">
        <h2 id="createNew" className={ui.heading}>
          {t('recoveryKey.createNewWebTitle')}
        </h2>
        <p className={ui.help}>{t('recoveryKey.createNewWebBody')}</p>
        <Link to="/settings/recovery-key/new" className={`${ui.primary} ${css.buttonLink}`}>
          {t('recoveryKey.createNew')}
        </Link>
      </section>

      <ul className={`${ui.card} ${unlock.notes}`}>
        <li>
          <span className={unlock.noteTitle}>{t('recoveryKey.keepOffWorkTitle')}</span>
          <span className={ui.help}>{t('recoveryKey.keepOffWorkBody')}</span>
        </li>
      </ul>
    </div>
  );
}

/** The done stage of a new key: shown once, Done only after the saved check. Also ends Remove device with rotation. */
export function NewKeyDone({ value, onDone }: { value: string; onDone: () => void }) {
  const [saved, setSaved] = useState(false);
  return (
    <section className={`${ui.card} ${css.panel}`}>
      <div role="status" className={css.rowText}>
        <span className={css.rowLabel}>{t('newRecoveryKey.doneTitle')}</span>
        <span className={ui.help}>{t('newRecoveryKey.doneBody')}</span>
      </div>
      <KeyBox value={value} />
      <label className={ui.check}>
        <input type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} />
        {t('newRecoveryKey.savedCheckWeb')}
      </label>
      <button type="button" className={ui.primary} disabled={!saved} onClick={onDone}>
        {t('common.done')}
      </button>
      <p className={ui.help}>{t('newRecoveryKey.lostBeforeSaving')}</p>
    </section>
  );
}

/**
 * Checks the passphrase (DecryptionError if wrong), syncs first (the outbox must end empty), rotates in one batch, then
 * pulls the renumbered items. Returns the new key.
 */
export async function rotateNow(passphrase: string): Promise<string> {
  const x = currentSession();
  if (!x) throw new Error('Locked');
  const authKey = stepUpKey(x, passphrase);
  try {
    await sync();
    const key = await rotateVault(db, x, authKey);
    setDeviceState(x.device);
    void sync();
    return key;
  } finally {
    authKey.fill(0);
  }
}

export function NewRecoveryKey() {
  const { online } = useApp();
  const navigate = useNavigate();
  const tries = useTries();
  const [passphrase, setPassphrase] = useState('');
  const [key, setKey] = useState('');
  const [failed, setFailed] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function create() {
    if (!currentSession()) return;
    setBusy(true);
    setFailed(null);
    try {
      setKey(await rotateNow(passphrase));
      setPassphrase('');
    } catch (err) {
      if (err instanceof DecryptionError) tries.miss();
      else setFailed(failure(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={css.settings}>
      <Link to="/settings/recovery-key" className={ui.text}>
        ‹ {t('recoveryKey.titleWeb')}
      </Link>
      <div className={css.group}>
        <h1 className={css.title}>{t('newRecoveryKey.titleWeb')}</h1>
        <p className={ui.lead}>{t('newRecoveryKey.subtitleWeb')}</p>
      </div>

      {key ? (
        <NewKeyDone value={key} onDone={() => navigate('/settings', { replace: true })} />
      ) : (
        <form
          className={`${ui.card} ${css.panel}`}
          onSubmit={(e) => {
            e.preventDefault();
            if (passphrase && online && !busy && !tries.waiting) void create();
          }}
        >
          <h2 className={ui.heading}>{t('newRecoveryKey.whatHappens')}</h2>
          <ul className={css.points}>
            <li>{t('newRecoveryKey.point1')}</li>
            <li>{t('newRecoveryKey.point2Web')}</li>
            <li>{t('newRecoveryKey.point3')}</li>
          </ul>
          <Field
            label={t('newRecoveryKey.passphrasePrompt')}
            type="password"
            autoComplete="current-password"
            placeholder={t('common.passphrasePlaceholder')}
            value={passphrase}
            disabled={tries.waiting}
            onChange={(e) => setPassphrase(e.target.value)}
            error={tries.message ?? failed ?? (online ? null : t('newRecoveryKey.offlineWeb'))}
          />
          <button type="submit" className={ui.primary} disabled={!passphrase || !online || busy || tries.waiting}>
            {t('newRecoveryKey.create')}
          </button>
        </form>
      )}
    </div>
  );
}
