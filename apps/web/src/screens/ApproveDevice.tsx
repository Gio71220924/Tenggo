// Approve or deny a waiting browser (WebApproveDevice artboard, docs/screens.md), opened from the Settings banner at
// /settings/approve/:requestId. No location row (decision 54); no Change Passphrase after a deny yet (decision 55).
import { useEffect, useRef, useState } from 'react';
import { DecryptionError, formatKeyCheck, type DeviceInfoBody } from '@tenggo/core';
import { db, loadDevices, useApp } from '../app-state';
import { t } from '../i18n';
import { ApiError, OfflineError } from '../lib/api';
import { approveDevice, denyDevice, requestCode } from '../lib/approve';
import { lockedUntil, triesLeft } from '../lib/autolock';
import { ago } from '../lib/dates';
import { currentSession } from '../lib/session';
import { Field, countdown, useNow } from '../ui';
import ui from '../ui.module.css';
import css from './ApproveDevice.module.css';

type Result = 'pending' | 'approved' | 'denied' | 'expired';

export function ApproveDevice({ request, onClose }: { request: DeviceInfoBody | null; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const { online } = useApp();
  const now = useNow();
  const [passphrase, setPassphrase] = useState('');
  const [result, setResult] = useState<Result>('pending');
  const [failures, setFailures] = useState(0);
  const [lastFailure, setLastFailure] = useState(0);
  const [failed, setFailed] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** Shown after approving, for the new browser to compare (decision 87). */
  const [check, setCheck] = useState('');

  useEffect(() => {
    if (ref.current && !ref.current.open) ref.current.showModal();
  }, []);

  const x = currentSession();
  const expired = result === 'expired' || (result === 'pending' && (request?.status !== 'pending' || (request.expiresAt ?? 0) * 1000 <= now));
  const until = lockedUntil(failures, lastFailure);
  const waiting = until !== null && until > now;
  const isPhone = request?.platform === 'ios';

  async function act(kind: 'approve' | 'deny') {
    if (!x || !request) return;
    setBusy(true);
    setFailed(null);
    try {
      if (kind === 'approve') setCheck(await approveDevice(db, x, request, passphrase));
      else await denyDevice(request.id);
      setPassphrase('');
      setResult(kind === 'approve' ? 'approved' : 'denied');
      void loadDevices();
    } catch (err) {
      if (err instanceof DecryptionError) {
        setFailures((n) => n + 1);
        setLastFailure(Date.now());
      } else if (err instanceof ApiError && (err.status === 404 || err.code === 'expired')) setResult('expired');
      else setFailed(err instanceof OfflineError ? t('common.offlineAction') : t('common.requestFailed'));
    } finally {
      setBusy(false);
    }
  }

  const wrong = waiting
    ? t('lock.web.lockedOut', { countdown: countdown(Math.ceil(((until ?? 0) - now) / 1000)) })
    : failures > 0 && triesLeft(failures) > 0
      ? t('lock.web.wrongPassphrase', { count: triesLeft(failures) })
      : null;
  const blocked = !online || busy || !x;

  return (
    <dialog ref={ref} className={css.dialog} aria-labelledby="approveTitle" onClose={onClose}>
      {result === 'approved' ? (
        <>
          <div role="status" className={css.stack}>
            <h2 id="approveTitle" className={ui.heading}>
              {t('approveDevice.approvedTitle', { device: request?.label ?? '' })}
            </h2>
            <p className={ui.help}>{t('approveDevice.approvedBody')}</p>
          </div>
          {check ? (
            <div className={css.codeBox}>
              <span className={ui.help}>{t('approveDevice.keyCheckLabel')}</span>
              <span className={css.code} data-testid="key-check">
                {formatKeyCheck(check)}
              </span>
            </div>
          ) : null}
          <div className={css.actions}>
            <button type="button" className={ui.primary} onClick={() => ref.current?.close()}>
              {t('common.done')}
            </button>
          </div>
        </>
      ) : result === 'denied' ? (
        <>
          <h2 id="approveTitle" className={ui.heading}>
            {t('approveDevice.deniedTitle')}
          </h2>
          <p className={ui.lead}>{t(isPhone ? 'approveDevice.deniedBodyPhone' : 'approveDevice.deniedBodyBrowser')}</p>
          <div className={css.actions}>
            <button type="button" className={ui.secondary} onClick={() => ref.current?.close()}>
              {t('approveDevice.itWasMe')}
            </button>
          </div>
        </>
      ) : (
        <form
          className={css.stack}
          onSubmit={(e) => {
            e.preventDefault();
            if (passphrase && !blocked && !waiting && !expired) void act('approve');
          }}
        >
          <h2 id="approveTitle" className={ui.heading}>
            {t(isPhone ? 'approveDevice.web.title' : 'approveDevice.webBrowser.title')}
          </h2>
          <p className={ui.lead}>{t(isPhone ? 'approveDevice.web.body' : 'approveDevice.webBrowser.body')}</p>
          {request ? (
            <div className={css.facts}>
              <div className={css.fact}>
                <span>{t('approveDevice.web.deviceLabel')}</span>
                <span className={css.muted}>{request.label}</span>
              </div>
              <div className={css.fact}>
                <span className={css.muted}>{t('approveDevice.requestedAgo', { ago: ago(request.createdAt * 1000, now) })}</span>
              </div>
            </div>
          ) : null}

          {expired ? (
            <p className={css.note} role="status">
              {t('approveDevice.expired')}
            </p>
          ) : (
            <>
              {request && x ? (
                <div className={css.codeBox}>
                  <span className={ui.help}>{t(isPhone ? 'approveDevice.web.match' : 'approveDevice.webBrowser.match')}</span>
                  <span className={css.code} data-testid="request-code">
                    {requestCode(x, request)}
                  </span>
                </div>
              ) : null}
              <Field
                label={t('approveDevice.web.confirmPassphrase')}
                type="password"
                autoComplete="current-password"
                placeholder={t('common.passphrasePlaceholder')}
                value={passphrase}
                disabled={waiting}
                onChange={(e) => setPassphrase(e.target.value)}
                error={wrong ?? failed ?? (online ? null : t('common.offlineAction'))}
              />
              <p className={ui.help}>{t(isPhone ? 'approveDevice.web.workWarning' : 'approveDevice.webBrowser.workWarning')}</p>
            </>
          )}

          <div className={css.actions}>
            {expired ? (
              <button type="button" className={ui.secondary} onClick={() => ref.current?.close()}>
                {t('common.close')}
              </button>
            ) : (
              <>
                <button type="button" className={css.deny} disabled={blocked} onClick={() => void act('deny')}>
                  {t('approveDevice.web.deny')}
                </button>
                <button type="submit" className={ui.primary} disabled={blocked || waiting || !passphrase}>
                  {t('approveDevice.web.approve')}
                </button>
              </>
            )}
          </div>
        </form>
      )}
    </dialog>
  );
}
