// Unlock on this browser (WebUnlock artboard, docs/screens.md). With no device here it is the new-browser state:
// email and passphrase, then `/approve` (milestone 5).
import { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import { DecryptionError } from '@tenggo/core';
import { enterUnlocked, useApp } from '../app-state';
import { t } from '../i18n';
import { ApiError, OfflineError } from '../lib/api';
import { lockedUntil, triesLeft } from '../lib/autolock';
import { passkeysAvailable, unlockWithPasskey } from '../lib/passkey';
import { unlockWithPassphrase } from '../lib/session';
import { signIn } from '../lib/signin';
import { Field, Mark, countdown, useNow } from '../ui';
import ui from '../ui.module.css';
import css from './Unlock.module.css';

export function Unlock({ autoLockMinutes }: { autoLockMinutes: number }) {
  const { device: stored } = useApp();
  /** Switch (decision 77): this browser's account steps aside for the new-browser form until another device approves. */
  const [switching, setSwitching] = useState(false);
  const device = switching ? null : stored;
  const navigate = useNavigate();
  const expiredNote = (useLocation().state as { expired?: boolean } | null)?.expired === true;
  const now = useNow();
  const [email, setEmail] = useState('');
  const [passphrase, setPassphrase] = useState('');
  const [failures, setFailures] = useState(0);
  const [lastFailure, setLastFailure] = useState(0);
  /** The API's own wait after too many sign-in tries (429). */
  const [blockedUntil, setBlockedUntil] = useState(0);
  const [failed, setFailed] = useState<string | null>(null);
  const [passkeyFailed, setPasskeyFailed] = useState(false);
  const [busy, setBusy] = useState(false);

  const until = Math.max(lockedUntil(failures, lastFailure) ?? 0, blockedUntil);
  const waiting = until > now;
  const hasPasskey = !!device?.prfSeedWrap && !!device.credentialId;

  async function open() {
    await enterUnlocked();
    navigate('/today', { replace: true });
  }

  const miss = () => {
    setFailures((n) => n + 1);
    setLastFailure(Date.now());
  };

  async function withPassphrase() {
    setBusy(true);
    setFailed(null);
    try {
      if (device) {
        await unlockWithPassphrase(device, passphrase);
        setPassphrase('');
        await open();
      } else {
        await signIn(email.trim(), passphrase);
        setPassphrase('');
        navigate('/approve');
      }
    } catch (err) {
      if (err instanceof DecryptionError || (err instanceof ApiError && err.status === 401)) miss();
      else if (err instanceof ApiError && err.status === 429) {
        const retryAfter = (err.body as { retryAfter?: number } | null)?.retryAfter ?? 60;
        setBlockedUntil(Date.now() + retryAfter * 1000);
      } else setFailed(err instanceof OfflineError ? t('common.offlineAction') : t('common.requestFailed'));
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

  const wrong =
    failures > 0 && !waiting && triesLeft(failures) > 0
      ? t(device ? 'lock.web.wrongPassphrase' : 'lock.web.wrongEmailOrPassphrase', { count: triesLeft(failures) })
      : failed;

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
            if (passphrase && (device || email.trim()) && !waiting && !busy) void withPassphrase();
          }}
        >
          {expiredNote && !device ? (
            <p className={css.note} role="status">
              {t('webApprove.expired')}
            </p>
          ) : null}
          {device ? (
            <div className={css.who}>
              <span className={css.avatar} aria-hidden="true">
                {device.email.charAt(0).toUpperCase()}
              </span>
              <span className={css.whoText}>
                <span className={ui.help}>{t('lock.web.signedInAs', { email: '' }).trim()}</span>
                <span className={css.email}>{device.email}</span>
              </span>
              <button type="button" className={ui.text} onClick={() => setSwitching(true)}>
                {t('lock.web.switch')}
              </button>
            </div>
          ) : (
            <Field
              label={t('common.email')}
              type="email"
              autoComplete="username"
              autoCapitalize="none"
              placeholder={t('common.emailPlaceholder')}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          )}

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
            error={waiting ? t('lock.web.lockedOut', { countdown: countdown(Math.ceil((until - now) / 1000)) }) : wrong}
          />
          <button type="submit" className={hasPasskey ? ui.secondary : ui.primary} disabled={!passphrase || (!device && !email.trim()) || waiting || busy}>
            {t('lock.web.unlock')}
          </button>
          {switching ? (
            <button type="button" className={ui.secondary} onClick={() => setSwitching(false)}>
              {t('common.cancel')}
            </button>
          ) : null}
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
        <p className={ui.foot}>
          {t('lock.web.forgotPrefix')} <Link to="/recover">{t('lock.web.useRecoveryKey')}</Link>
        </p>
        {device ? null : (
          <p className={ui.foot}>
            {t('lock.web.newPrefix')} <Link to="/setup">{t('lock.web.setUp')}</Link>
          </p>
        )}
      </main>
    </div>
  );
}
