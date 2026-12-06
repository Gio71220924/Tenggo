// Unlock on this browser (WebUnlock artboard, docs/screens.md; decision 43: the new-browser path is milestone 5).
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { DecryptionError } from '@tenggo/core';
import { enterUnlocked, useApp } from '../app-state';
import { t } from '../i18n';
import { lockedUntil, triesLeft } from '../lib/autolock';
import { passkeysAvailable, unlockWithPasskey } from '../lib/passkey';
import { unlockWithPassphrase } from '../lib/session';
import { Field, Mark, countdown, useNow } from '../ui';
import ui from '../ui.module.css';
import css from './Unlock.module.css';

export function Unlock({ autoLockMinutes }: { autoLockMinutes: number }) {
  const { device } = useApp();
  const navigate = useNavigate();
  const now = useNow();
  const [passphrase, setPassphrase] = useState('');
  const [failures, setFailures] = useState(0);
  const [lastFailure, setLastFailure] = useState(0);
  const [passkeyFailed, setPasskeyFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!device) return null;

  const until = lockedUntil(failures, lastFailure);
  const waiting = until !== null && until > now;
  const hasPasskey = !!device.prfSeedWrap && !!device.credentialId;

  async function open() {
    await enterUnlocked();
    navigate('/today', { replace: true });
  }

  async function withPassphrase() {
    setBusy(true);
    try {
      await unlockWithPassphrase(device as NonNullable<typeof device>, passphrase);
      setPassphrase('');
      await open();
    } catch (err) {
      if (!(err instanceof DecryptionError)) throw err;
      setFailures((n) => n + 1);
      setLastFailure(Date.now());
    } finally {
      setBusy(false);
    }
  }

  async function withPasskey() {
    setPasskeyFailed(false);
    try {
      await unlockWithPasskey(device as NonNullable<typeof device>);
      await open();
    } catch {
      setPasskeyFailed(true);
    }
  }

  const wrong = failures > 0 && !waiting && triesLeft(failures) > 0 ? t('lock.web.wrongPassphrase', { count: triesLeft(failures) }) : null;

  return (
    <div className={ui.page}>
      <main className={ui.column}>
        <div className={css.intro}>
          <Mark className={css.mark} />
          <h1 className={ui.title}>{t('common.appName')}</h1>
          <p className={ui.lead}>{t('lock.web.subtitle')}</p>
        </div>

        <form
          className={`${ui.card} ${css.form}`}
          onSubmit={(e) => {
            e.preventDefault();
            if (passphrase && !waiting && !busy) void withPassphrase();
          }}
        >
          <div className={css.who}>
            <span className={css.avatar} aria-hidden="true">
              {device.email.charAt(0).toUpperCase()}
            </span>
            <span className={css.whoText}>
              <span className={ui.help}>{t('lock.web.signedInAs', { email: '' }).trim()}</span>
              <span className={css.email}>{device.email}</span>
            </span>
          </div>

          {passkeyFailed ? <p className={css.note}>{t('lock.web.passkeyFailed')}</p> : null}
          {hasPasskey && passkeysAvailable() ? (
            <>
              <button type="button" className={ui.primary} onClick={() => void withPasskey()}>
                {t('lock.web.unlockPasskey')}
              </button>
              <div className={css.or}>
                <span />
                {t('common.or')}
                <span />
              </div>
            </>
          ) : null}
          {hasPasskey && !passkeysAvailable() ? <p className={css.note}>{t('lock.web.passkeyUnsupported')}</p> : null}

          <Field
            label={t('common.passphrase')}
            type="password"
            autoComplete="current-password"
            placeholder={t('common.passphrasePlaceholder')}
            value={passphrase}
            disabled={waiting}
            onChange={(e) => setPassphrase(e.target.value)}
            error={waiting ? t('lock.web.lockedOut', { countdown: countdown(Math.ceil(((until ?? 0) - now) / 1000)) }) : wrong}
          />
          <button type="submit" className={hasPasskey ? ui.secondary : ui.primary} disabled={!passphrase || waiting || busy}>
            {t('lock.web.unlock')}
          </button>
        </form>

        <ul className={`${ui.card} ${css.notes}`}>
          <li>
            <span className={css.noteTitle}>{t('lock.web.noteE2eeTitle')}</span>
            <span className={ui.help}>{t('lock.web.noteE2eeBody')}</span>
          </li>
          <li>
            <span className={css.noteTitle}>{t('lock.web.notePersonalTitle')}</span>
            <span className={ui.help}>{t('lock.web.notePersonalBody')}</span>
          </li>
          <li>
            <span className={css.noteTitle}>{t('lock.web.noteAutoLockTitle', { minutes: autoLockMinutes })}</span>
            <span className={ui.help}>{t('lock.web.noteAutoLockBody')}</span>
          </li>
        </ul>
      </main>
    </div>
  );
}
