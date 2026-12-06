// Recover access (WebRecovery artboard, docs/screens.md): recovery key and a new passphrase, then the new recovery
// key once. Reached from Unlock and /approve. A browser with no device also asks for the email.
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { db, enterUnlocked, useApp } from '../app-state';
import { t } from '../i18n';
import { ApiError, OfflineError } from '../lib/api';
import { BadRecoveryKey, recover } from '../lib/recover';
import { Field, KeyBox, Mark, countdown, useNow } from '../ui';
import ui from '../ui.module.css';
import unlock from './Unlock.module.css';

export function Recover() {
  const { device, online } = useApp();
  const navigate = useNavigate();
  const now = useNow();
  const [email, setEmail] = useState('');
  const [key, setKey] = useState('');
  const [passphrase, setPassphrase] = useState('');
  const [confirm, setConfirm] = useState('');
  const [wrongKey, setWrongKey] = useState(false);
  const [blockedUntil, setBlockedUntil] = useState(0);
  const [failed, setFailed] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [newKey, setNewKey] = useState('');
  const [saved, setSaved] = useState(false);

  const address = device?.email ?? email.trim();
  const blocked = blockedUntil > now;
  const ready = !!address && key.trim().length > 0 && passphrase.length >= 12 && passphrase === confirm && online && !busy && !blocked;

  async function submit() {
    setBusy(true);
    setWrongKey(false);
    setFailed(null);
    try {
      setNewKey(await recover(db, address, key, passphrase, device));
      setKey('');
      setPassphrase('');
      setConfirm('');
    } catch (err) {
      if (err instanceof BadRecoveryKey || (err instanceof ApiError && err.status === 401)) setWrongKey(true);
      else if (err instanceof ApiError && err.status === 429) {
        setBlockedUntil(Date.now() + ((err.body as { retryAfter?: number } | null)?.retryAfter ?? 60) * 1000);
      } else setFailed(err instanceof OfflineError ? t('common.offlineAction') : t('common.requestFailed'));
    } finally {
      setBusy(false);
    }
  }

  async function open() {
    await enterUnlocked();
    navigate('/today', { replace: true });
  }

  return (
    <div className={ui.page}>
      <main className={ui.column}>
        <div className={unlock.intro}>
          <Mark className={unlock.mark} />
          <h1 className={ui.title}>{t('recovery.title')}</h1>
          {newKey ? null : <p className={ui.lead}>{t('recovery.bodyWeb')}</p>}
        </div>

        {newKey ? (
          <section className={`${ui.card} ${unlock.form}`} aria-labelledby="recoveredTitle">
            <h2 id="recoveredTitle" className={ui.heading}>
              {t('recovery.doneTitle')}
            </h2>
            <p className={ui.help}>{t('recovery.doneBodyWeb')}</p>
            <span className={unlock.noteTitle}>{t('recovery.newKeyTitle')}</span>
            <p className={ui.help}>{t('recovery.newKeyBody')}</p>
            <KeyBox value={newKey} />
            <label className={ui.check}>
              <input type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} />
              {t('recovery.savedCheckWeb')}
            </label>
            <button type="button" className={ui.primary} disabled={!saved} onClick={() => void open()}>
              {t('recovery.open')}
            </button>
          </section>
        ) : (
          <>
            <form
              className={`${ui.card} ${unlock.form}`}
              onSubmit={(e) => {
                e.preventDefault();
                if (ready) void submit();
              }}
            >
              {device ? null : (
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
              <Field
                label={t('recovery.keyLabel')}
                autoComplete="off"
                autoCapitalize="characters"
                spellCheck={false}
                placeholder={t('recoveryKey.placeholder')}
                value={key}
                onChange={(e) => setKey(e.target.value)}
                help={t('recoveryKey.format')}
                error={
                  blocked
                    ? t('lock.web.lockedOut', { countdown: countdown(Math.ceil((blockedUntil - now) / 1000)) })
                    : wrongKey
                      ? t('recovery.wrongWeb')
                      : (failed ?? (online ? null : t('common.offlineAction')))
                }
              />
              <Field
                label={t('common.newPassphrase')}
                type="password"
                autoComplete="new-password"
                placeholder={t('common.newPassphrasePlaceholder')}
                value={passphrase}
                onChange={(e) => setPassphrase(e.target.value)}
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
                {t('recovery.submit')}
              </button>
            </form>

            <ul className={`${ui.card} ${unlock.notes}`}>
              <li>
                <span className={unlock.noteTitle}>{t('recovery.checkedLocallyWebTitle')}</span>
                <span className={ui.help}>{t('recovery.checkedLocallyWebBody')}</span>
              </li>
              <li>
                <span className={unlock.noteTitle}>{t('recovery.newKeyInfoTitle')}</span>
                <span className={ui.help}>{t('recovery.newKeyInfoBody')}</span>
              </li>
            </ul>
            <p className={ui.foot}>
              {t('recovery.lostBoth')} <Link to="/unlock">{t('recovery.backToUnlock')}</Link>
            </p>
          </>
        )}
      </main>
    </div>
  );
}
