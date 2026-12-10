// Remove device (WebRemoveDevice artboard, docs/screens.md), a dialog over Settings at /settings/devices/:id/remove.
// "Someone else used it" also rotates the vault key, which shows the new recovery key once (decision 67).
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { DecryptionError, Ok, base64UrlNoPad, type DeviceInfoBody } from '@tenggo/core';
import { loadDevices, useApp } from '../app-state';
import { t } from '../i18n';
import { request } from '../lib/api';
import { dayTime } from '../lib/dates';
import { accessToken, currentSession, stepUpKey } from '../lib/session';
import { Field } from '../ui';
import ui from '../ui.module.css';
import css from './ApproveDevice.module.css';
import { NewKeyDone, failure, rotateNow, useTries } from './RecoveryKey';

export function RemoveDevice({ device, onClose }: { device: DeviceInfoBody; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const { online } = useApp();
  const tries = useTries();
  const [someoneElse, setSomeoneElse] = useState(false);
  const [passphrase, setPassphrase] = useState('');
  const [done, setDone] = useState(false);
  const [newKey, setNewKey] = useState('');
  const [failed, setFailed] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (ref.current && !ref.current.open) ref.current.showModal();
  }, []);

  async function remove() {
    const x = currentSession();
    if (!x) return;
    setBusy(true);
    setFailed(null);
    try {
      // Decision 92: the passphrase, checked here first so a typo doesn't count on the server.
      const authKey = stepUpKey(x, passphrase);
      try {
        await request(Ok, 'DELETE', `/v1/devices/${device.id}?rotate=${someoneElse}`, { token: await accessToken(), body: { authKey: base64UrlNoPad(authKey) } });
      } finally {
        authKey.fill(0);
      }
      setDone(true);
      void loadDevices();
      if (someoneElse) setNewKey(await rotateNow(passphrase));
      setPassphrase('');
    } catch (err) {
      // A failed rotation after the removal: the device is out, and a new key can be made from Recovery key.
      if (err instanceof DecryptionError) tries.miss();
      else setFailed(failure(err));
    } finally {
      setBusy(false);
    }
  }

  const close = () => ref.current?.close();
  const error = failed ? (
    <p className={ui.error} role="alert">
      {failed}
    </p>
  ) : null;

  return (
    <dialog ref={ref} className={css.dialog} aria-labelledby="removeTitle" onClose={onClose}>
      {!done ? (
        <>
          <h2 id="removeTitle" className={ui.heading}>
            {t('removeDevice.title', { device: device.label })}
          </h2>
          <p className={ui.lead}>{t('removeDevice.body', { datetime: dayTime(device.lastSeenAt ?? device.createdAt) })}</p>
          <label className={ui.check}>
            <input type="checkbox" checked={someoneElse} onChange={(e) => setSomeoneElse(e.target.checked)} />
            {t('removeDevice.someoneElseWeb')}
          </label>
          <Field
            label={t('removeDevice.passphrasePrompt')}
            type="password"
            autoComplete="current-password"
            placeholder={t('common.passphrasePlaceholder')}
            value={passphrase}
            disabled={tries.waiting}
            onChange={(e) => setPassphrase(e.target.value)}
            error={tries.message}
          />
          {online ? error : <p className={ui.error}>{t('common.offlineAction')}</p>}
          <div className={css.actions}>
            <button type="button" className={ui.secondary} onClick={close}>
              {t('common.cancel')}
            </button>
            <button type="button" className={css.deny} disabled={!online || busy || !passphrase || tries.waiting} onClick={() => void remove()}>
              {t('removeDevice.confirm')}
            </button>
          </div>
        </>
      ) : (
        <>
          <div role="status" className={css.stack}>
            <h2 id="removeTitle" className={ui.heading}>
              {t('removeDevice.doneTitle', { device: device.label })}
            </h2>
            <p className={ui.help}>{t('removeDevice.doneBodyWeb')}</p>
          </div>
          {error}
          {newKey ? <NewKeyDone value={newKey} onDone={close} /> : null}
          {someoneElse ? <p className={ui.lead}>{t('removeDevice.changeNowWeb')}</p> : null}
          <div className={css.actions}>
            {someoneElse ? (
              <Link to="/settings/passphrase" className={`${ui.secondary} ${css.linkButton}`}>
                {t('removeDevice.changePassphrase')}
              </Link>
            ) : (
              <button type="button" className={ui.primary} onClick={close}>
                {t('common.done')}
              </button>
            )}
          </div>
        </>
      )}
    </dialog>
  );
}
