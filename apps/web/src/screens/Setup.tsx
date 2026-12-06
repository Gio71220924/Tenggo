// Setup (WebSetup artboard, docs/screens.md): account, email code, recovery key, optional passkey.
import { useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router';
import { CreateAccountResponse, ErrorBody, Ok } from '@tenggo/core';
import { db, enterUnlocked } from '../app-state';
import { t } from '../i18n';
import { finishAccount, prepareAccount, type PendingAccount } from '../lib/account';
import { ApiError, OfflineError, request } from '../lib/api';
import { addPasskey, passkeysAvailable } from '../lib/passkey';
import { currentSession } from '../lib/session';
import { Field, Mark, countdown, useNow } from '../ui';
import ui from '../ui.module.css';
import css from './Setup.module.css';

type Step = 1 | 2 | 3 | 4;

const failure = (err: unknown) => (err instanceof OfflineError ? t('common.offlineAction') : t('common.requestFailed'));

function StepCard({ n, step, title, extra, children }: { n: Step; step: Step; title: string; extra?: ReactNode; children: ReactNode }) {
  const done = step > n;
  return (
    <li className={`${ui.card} ${css.step}`} aria-current={step === n ? 'step' : undefined}>
      <div className={css.stepHead}>
        <span className={done ? css.badgeDone : step === n ? css.badgeNow : css.badge} aria-hidden="true">
          {done ? '✓' : n}
        </span>
        <h2 className={ui.heading}>{title}</h2>
        {extra}
      </div>
      {step === n ? <div className={css.stepBody}>{children}</div> : null}
    </li>
  );
}

export function Setup() {
  const navigate = useNavigate();
  const now = useNow();
  const [step, setStep] = useState<Step>(1);
  const [email, setEmail] = useState('');
  const [passphrase, setPassphrase] = useState('');
  const [confirm, setConfirm] = useState('');
  const [pending, setPending] = useState<PendingAccount | null>(null);
  const [code, setCode] = useState('');
  const [codeError, setCodeError] = useState<string | null>(null);
  const [resendAt, setResendAt] = useState(0);
  const [recoveryKey, setRecoveryKey] = useState('');
  const [saved, setSaved] = useState(false);
  const [passkey, setPasskey] = useState<'idle' | 'added' | 'no-prf' | 'failed'>('idle');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const address = email.trim();
  const accountReady = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address) && passphrase.length >= 12 && passphrase === confirm;
  const resendIn = Math.ceil((resendAt - now) / 1000);

  async function sendCode() {
    setError(null);
    try {
      await request(Ok, 'POST', '/v1/accounts/email-code', { body: { email: address } });
      setResendAt(Date.now() + 60_000);
      return true;
    } catch (err) {
      if (err instanceof ApiError && err.code === 'rate_limited') {
        setResendAt(Date.now() + (ErrorBody.safeParse(err.body).data?.retryAfter ?? 60) * 1000);
        return true;
      }
      setError(failure(err));
      return false;
    }
  }

  async function submitAccount() {
    setBusy(true);
    setError(null);
    try {
      setPending(await prepareAccount(address, passphrase));
      if (await sendCode()) setStep(2);
    } finally {
      setBusy(false);
    }
  }

  async function verify() {
    if (!pending) return;
    setBusy(true);
    setCodeError(null);
    setError(null);
    try {
      const created = await request(CreateAccountResponse, 'POST', '/v1/accounts', { body: { ...pending.body, code } });
      setRecoveryKey(await finishAccount(db, pending, created.accountId, created.deviceId));
      setPassphrase('');
      setConfirm('');
      setStep(3);
    } catch (err) {
      const body = err instanceof ApiError ? ErrorBody.safeParse(err.body).data : undefined;
      if (body?.error === 'invalid_code') setCodeError(t('setup.verifyEmail.wrong', { count: body.triesLeft ?? 0 }));
      else if (body?.error === 'code_expired') setCodeError(t('setup.verifyEmail.expired'));
      else setError(failure(err));
    } finally {
      setBusy(false);
    }
  }

  function download() {
    const url = URL.createObjectURL(new Blob([`${recoveryKey}\n`], { type: 'text/plain' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'tenggo-recovery-key.txt';
    a.click();
    URL.revokeObjectURL(url);
  }

  async function createPasskey() {
    const x = currentSession();
    if (!x) return;
    try {
      setPasskey(await addPasskey(db, x));
    } catch {
      setPasskey('failed');
    }
  }

  async function open() {
    await enterUnlocked();
    navigate('/today', { replace: true });
  }

  return (
    <div className={ui.page}>
      <main className={ui.column}>
        <div className={css.intro}>
          <Mark />
          <h1 className={ui.title}>{t('setup.web.title')}</h1>
          <p className={ui.lead}>{t('setup.web.intro')}</p>
        </div>
        <ol className={css.steps}>
          <StepCard
            n={1}
            step={step}
            title={t('setup.account.title')}
            extra={
              step === 2 ? (
                <button type="button" className={ui.text} aria-label={t('setup.web.editAccountA11y')} onClick={() => setStep(1)}>
                  {t('common.edit')}
                </button>
              ) : null
            }
          >
            <form
              className={css.form}
              onSubmit={(e) => {
                e.preventDefault();
                if (accountReady && !busy) void submitAccount();
              }}
            >
              <p className={ui.lead}>{t('setup.account.web.body')}</p>
              <Field label={t('common.email')} type="email" autoComplete="email" placeholder={t('common.emailPlaceholder')} help={t('setup.account.web.emailHelp')} value={email} onChange={(e) => setEmail(e.target.value)} />
              <Field label={t('common.passphrase')} type="password" autoComplete="new-password" placeholder={t('common.newPassphrasePlaceholder')} value={passphrase} onChange={(e) => setPassphrase(e.target.value)} />
              <Field label={t('common.confirmPassphrase')} type="password" autoComplete="new-password" placeholder={t('common.confirmPassphrasePlaceholder')} value={confirm} onChange={(e) => setConfirm(e.target.value)} />
              <p className={ui.help}>{t('common.passphraseTip')}</p>
              {error ? <p className={ui.error} role="alert">{error}</p> : null}
              <button type="submit" className={ui.primary} disabled={!accountReady || busy}>
                {t('common.continue')}
              </button>
            </form>
          </StepCard>

          <StepCard n={2} step={step} title={t('setup.verifyEmail.web.title')}>
            <form
              className={css.form}
              onSubmit={(e) => {
                e.preventDefault();
                if (code.length === 6 && !busy) void verify();
              }}
            >
              <p className={ui.lead}>{t('setup.verifyEmail.web.body', { email: address })}</p>
              <Field
                label={t('setup.verifyEmail.codeLabel')}
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                error={codeError}
                help={t('setup.verifyEmail.hint')}
              />
              {error ? <p className={ui.error} role="alert">{error}</p> : null}
              <button type="submit" className={ui.primary} disabled={code.length !== 6 || busy}>
                {t('setup.verifyEmail.verify')}
              </button>
              <div className={ui.row}>
                <button type="button" className={ui.text} disabled={resendIn > 0} onClick={() => void sendCode()}>
                  {resendIn > 0 ? t('setup.verifyEmail.web.resendIn', { countdown: countdown(resendIn) }) : t('setup.verifyEmail.web.resend')}
                </button>
                <button type="button" className={ui.text} onClick={() => setStep(1)}>
                  {t('setup.verifyEmail.web.changeEmail')}
                </button>
              </div>
            </form>
          </StepCard>

          <StepCard n={3} step={step} title={t('setup.recoveryKey.title')}>
            <p className={ui.lead}>{t('setup.recoveryKey.web.body')}</p>
            <output className={css.key} aria-live="polite">
              {recoveryKey}
            </output>
            <div className={ui.row}>
              <button type="button" className={ui.pill} onClick={download}>
                {t('common.download')}
              </button>
              <button type="button" className={ui.pill} onClick={() => window.print()}>
                {t('common.print')}
              </button>
              <button type="button" className={ui.pill} onClick={() => void navigator.clipboard?.writeText(recoveryKey)}>
                {t('common.copy')}
              </button>
            </div>
            <div className={ui.notice}>
              <span className={ui.help}>{t('setup.recoveryKey.web.warning')}</span>
            </div>
            <label className={css.check}>
              <input type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} />
              {t('setup.recoveryKey.web.savedCheck')}
            </label>
            <button type="button" className={ui.primary} disabled={!saved} onClick={() => setStep(4)}>
              {t('common.continue')}
            </button>
          </StepCard>

          <StepCard n={4} step={step} title={t('setup.passkey.title')} extra={<span className={ui.help}>{t('common.optional')}</span>}>
            <p className={ui.lead}>{t('setup.passkey.body')}</p>
            {passkey === 'added' ? (
              <div className={ui.notice}>
                <span className={css.strong}>{t('setup.passkey.added')}</span>
              </div>
            ) : passkey === 'idle' && passkeysAvailable() ? (
              <>
                <button type="button" className={ui.primary} onClick={() => void createPasskey()}>
                  {t('setup.passkey.add')}
                </button>
                <button type="button" className={ui.secondary} onClick={() => void open()}>
                  {t('setup.passkey.skip')}
                </button>
              </>
            ) : null}
            {passkey === 'failed' ? <p className={ui.error}>{t('lock.web.passkeyFailed')}</p> : null}
            {passkey !== 'idle' || !passkeysAvailable() ? (
              <button type="button" className={ui.primary} onClick={() => void open()}>
                {t('setup.passkey.open')}
              </button>
            ) : null}
            <p className={ui.help}>{t('setup.passkey.prfNote')}</p>
          </StepCard>
        </ol>
        {step === 1 ? (
          <p className={ui.foot}>
            {t('setup.web.alreadyPrefix')} <Link to="/unlock">{t('setup.web.unlockInstead')}</Link>
          </p>
        ) : null}
      </main>
    </div>
  );
}
