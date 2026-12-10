// Settings (WebSettings artboard, docs/screens.md). Rows that work now (decision 43): passkey, Auto-Lock, devices
// read only, export, plus waiting device requests (milestone 5). Devices come from GET /devices; offline, the last
// list stays. With no push on web, the list refreshes every 5 s and on focus while Settings is open (decision 52).
import { useEffect, useState } from 'react';
import type { DeviceInfoBody } from '@tenggo/core';
import { Link, useNavigate, useParams } from 'react-router';
import { db, loadDevices, setAutoLockMinutes, setDeviceState, useApp } from '../app-state';
import { t } from '../i18n';
import { AUTO_LOCK_CHOICES } from '../lib/autolock';
import { ago, dayTime } from '../lib/dates';

const dayMonth = (ms: number) => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' }).format(new Date(ms));
import { setDevice } from '../lib/db';
import { install, useInstall } from '../lib/install';
import { addPasskey, passkeysAvailable } from '../lib/passkey';
import { currentSession } from '../lib/session';
import { useNow } from '../ui';
import ui from '../ui.module.css';
import { ApproveDevice } from './ApproveDevice';
import { RemindersGroup } from './Reminders';
import { RemoveDevice } from './RemoveDevice';
import css from './Settings.module.css';
import { SyncStatus } from './Shell';
import shell from './Shell.module.css';

export function Settings() {
  const { device, devices, rosterIds, autoLockMinutes } = useApp();
  const installMode = useInstall();
  const navigate = useNavigate();
  const { requestId, deviceId } = useParams();
  const now = useNow();
  const [passkeyError, setPasskeyError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Kept while the Remove dialog is open, so its done stage survives the list refresh that drops the device.
  const [removing, setRemoving] = useState<DeviceInfoBody | null>(null);
  useEffect(() => {
    const found = devices?.find((d) => d.id === deviceId) ?? null;
    setRemoving((prev) => (!deviceId ? null : prev?.id === deviceId ? prev : found));
  }, [deviceId, devices]);

  useEffect(() => {
    void loadDevices();
    const timer = setInterval(() => void loadDevices(), 5000);
    const onFocus = () => void loadDevices();
    window.addEventListener('focus', onFocus);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', onFocus);
    };
  }, []);

  if (!device) return null;
  const passkeyOn = !!device.credentialId && !!device.prfSeedWrap;

  async function togglePasskey() {
    const x = currentSession();
    if (!x) return;
    setBusy(true);
    setPasskeyError(null);
    try {
      if (passkeyOn) {
        x.device = { ...x.device, credentialId: null, prfSeedWrap: null };
        await setDevice(db, x.device);
      } else if ((await addPasskey(db, x)) === 'no-prf') {
        setPasskeyError(t('lock.web.passkeyUnsupported'));
      }
      setDeviceState(x.device);
    } catch {
      setPasskeyError(t('lock.web.passkeyFailed'));
    } finally {
      setBusy(false);
    }
  }

  const active = (devices ?? []).filter((d) => d.status === 'active');
  const pending = (devices ?? []).filter((d) => d.status === 'pending' && !d.current && (d.expiresAt ?? 0) * 1000 > now);

  return (
    <div className={css.settings}>
      <h1 className={css.title}>{t('settings.title')}</h1>
      <SyncStatus className={shell.phoneStatus} />

      {pending.map((d) => (
        <Link key={d.id} to={`/settings/approve/${d.id}`} className={css.banner}>
          <span className={css.rowText}>
            <span className={css.bannerTitle}>{t(d.platform === 'ios' ? 'approveDevice.bannerPhone' : 'approveDevice.bannerBrowser')}</span>
            <span className={css.bannerSub}>{t('approveDevice.requestedAgo', { ago: ago(d.createdAt * 1000, now) })}</span>
          </span>
          <span className={css.bannerAction}>{t('common.review')}</span>
        </Link>
      ))}
      {deviceId && removing ? <RemoveDevice key={deviceId} device={removing} onClose={() => navigate('/settings', { replace: true })} /> : null}
      {requestId && devices ? (
        <ApproveDevice key={requestId} request={devices.find((d) => d.id === requestId) ?? null} onClose={() => navigate('/settings', { replace: true })} />
      ) : null}

      <section className={css.group} aria-labelledby="security">
        <h2 id="security" className={css.groupTitle}>
          {t('settings.security')}
        </h2>
        <div className={`${ui.card} ${css.rows}`}>
          <div className={css.row}>
            <span className={css.rowLabel}>{t('settings.account')}</span>
            <span className={ui.help}>{device.email}</span>
          </div>
          {passkeysAvailable() ? (
            <label className={css.row}>
              <span className={css.rowLabel}>{t('settings.unlockPasskey')}</span>
              <input type="checkbox" role="switch" className={css.switch} checked={passkeyOn} disabled={busy} onChange={() => void togglePasskey()} />
            </label>
          ) : null}
          <div className={css.row}>
            <label className={css.rowLabel} htmlFor="autoLock">
              {t('settings.autoLock')}
            </label>
            <select id="autoLock" className={css.select} value={autoLockMinutes} onChange={(e) => void setAutoLockMinutes(Number(e.target.value))}>
              {AUTO_LOCK_CHOICES.map((m) => (
                <option key={m} value={m}>
                  {m === 0 ? t('settings.autoLockImmediately') : t('settings.autoLockMinutes', { count: m })}
                </option>
              ))}
            </select>
          </div>
          <Link to="/settings/passphrase" className={`${css.row} ${css.link}`}>
            <span className={css.rowLabel}>{t('settings.changePassphrase')}</span>
            <span className={css.chevron} aria-hidden="true">
              ›
            </span>
          </Link>
          <Link to="/settings/recovery-key" className={`${css.row} ${css.link}`}>
            <span className={css.rowText}>
              <span className={css.rowLabel}>{t('settings.recoveryKey')}</span>
              {device.recoveryKeyWrap && device.recoveryKeySavedAt ? (
                <span className={ui.help}>{t('settings.savedOn', { date: dayMonth(device.recoveryKeySavedAt) })}</span>
              ) : null}
            </span>
            <span className={css.chevron} aria-hidden="true">
              ›
            </span>
          </Link>
        </div>
        {passkeyError ? (
          <p className={ui.error} role="alert">
            {passkeyError}
          </p>
        ) : null}
        <p className={`${ui.help} ${css.footer}`}>{t('settings.securityFooterWeb')}</p>
      </section>

      <section className={css.group} aria-labelledby="devices">
        <h2 id="devices" className={css.groupTitle}>
          {t('settings.devices')}
        </h2>
        {active.length > 0 ? (
          <ul className={`${ui.card} ${css.rows}`}>
            {active.map((d) => (
              <li key={d.id} className={css.row}>
                <span className={css.rowText}>
                  <span className={css.rowLabel}>{d.label}</span>
                  <span className={ui.help}>
                    {d.current
                      ? t('common.thisDevice')
                      : rosterIds && !rosterIds.includes(d.id)
                        ? t('settings.notVerified')
                        : d.lastSeenAt !== null
                          ? t('settings.lastUnlocked', { datetime: dayTime(d.lastSeenAt) })
                          : null}
                  </span>
                </span>
                {d.current ? null : (
                  <Link to={`/settings/devices/${d.id}/remove`} className={`${ui.pill} ${css.pillLink}`} aria-label={t('removeDevice.title', { device: d.label })}>
                    {t('common.remove')}
                  </Link>
                )}
              </li>
            ))}
          </ul>
        ) : null}
        <p className={`${ui.help} ${css.footer}`}>{t('settings.devicesFooterWeb')}</p>
      </section>

      <RemindersGroup />

      {installMode ? (
        <section className={css.group} aria-labelledby="app">
          <h2 id="app" className={css.groupTitle}>
            {t('settings.app')}
          </h2>
          <div className={`${ui.card} ${css.rows}`}>
            <div className={css.row}>
              <span className={css.rowText}>
                <span className={css.rowLabel}>{t('settings.installApp')}</span>
                {installMode === 'ios' ? <span className={ui.help}>{t('settings.installIos')}</span> : null}
              </span>
              {installMode === 'prompt' ? (
                <button type="button" className={ui.pill} onClick={() => void install()}>
                  {t('settings.install')}
                </button>
              ) : null}
            </div>
          </div>
          <p className={`${ui.help} ${css.footer}`}>{t('settings.installFooter')}</p>
        </section>
      ) : null}

      <section className={css.group} aria-labelledby="yourData">
        <h2 id="yourData" className={css.groupTitle}>
          {t('settings.yourData')}
        </h2>
        <div className={`${ui.card} ${css.rows}`}>
          <Link to="/settings/export" className={`${css.row} ${css.link}`}>
            <span className={css.rowLabel}>{t('settings.exportAll')}</span>
            <span className={css.chevron} aria-hidden="true">
              ›
            </span>
          </Link>
        </div>
        <p className={`${ui.help} ${css.footer}`}>{t('settings.exportFooter')}</p>
      </section>

      <section className={css.group} aria-label={t('settings.deleteAll')}>
        <Link to="/settings/delete" className={css.dangerRow}>
          {t('settings.deleteAll')}
        </Link>
        <p className={`${ui.help} ${css.footer}`}>{t('settings.deleteFooter')}</p>
      </section>
    </div>
  );
}
