// Waiting for approval on a new browser (WebApprove artboard, docs/screens.md). Polls every 3 s; approved opens the
// seal here, denied and expired drop the keys (decision 56).
import { useEffect, useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router';
import { db, enterUnlocked } from '../app-state';
import { t } from '../i18n';
import { ApiError } from '../lib/api';
import { formatKeyCheck } from '@tenggo/core';
import { checkStatus, currentWaiting, discardWaiting, finishApproval, openApproval } from '../lib/signin';
import { Mark, countdown, useNow } from '../ui';
import ui from '../ui.module.css';
import css from './Approve.module.css';
import unlock from './Unlock.module.css';

/** checking: approved, the key check is on screen and nothing is stored yet (decision 87). */
type Status = 'waiting' | 'checking' | 'approved' | 'denied' | 'expired' | 'mismatch';

const STEPS = ['webApprove.step1Browser', 'webApprove.step2Browser', 'webApprove.step3Browser'] as const;

export function Approve() {
  const navigate = useNavigate();
  const now = useNow();
  const [w] = useState(currentWaiting);
  const [status, setStatus] = useState<Status>('waiting');
  const [check, setCheck] = useState('');
  const left = w ? Math.ceil(w.expiresAt - now / 1000) : 0;
  const expired = status === 'expired' || (status === 'waiting' && left <= 0);

  useEffect(() => {
    if (!w || status !== 'waiting') return;
    let stop = false;
    const poll = async () => {
      try {
        const r = await checkStatus(w);
        if (stop) return;
        if (r.status === 'approved' && r.vkSeal && r.vkVersion) {
          setCheck(openApproval(w, r.vkSeal, r.vkVersion));
          setStatus('checking');
        } else if (r.status === 'denied' || r.status === 'expired') {
          discardWaiting();
          setStatus(r.status);
        }
      } catch (err) {
        if (stop) return;
        if (err instanceof ApiError && err.status === 401) {
          discardWaiting();
          setStatus('denied');
        }
        // Offline or a failed poll: the next one retries.
      }
    };
    const timer = setInterval(() => void poll(), 3000);
    void poll();
    return () => {
      stop = true;
      clearInterval(timer);
    };
  }, [w, status]);

  useEffect(() => {
    if (!expired) return;
    discardWaiting();
    navigate('/unlock', { replace: true, state: { expired: true } });
  }, [expired, navigate]);

  // Leaving while still waiting drops the keys too.
  useEffect(() => () => void (currentWaiting() === w && discardWaiting()), [w]);

  async function matches() {
    if (!w) return;
    await finishApproval(db, w);
    setStatus('approved');
    await enterUnlocked();
  }

  function differs() {
    discardWaiting();
    setStatus('mismatch');
  }

  if (!w) return <Navigate to="/unlock" replace />;

  return (
    <div className={ui.page}>
      <main className={ui.column}>
        <div className={unlock.intro}>
          <Mark className={unlock.mark} />
          <h1 className={ui.title}>{t('webApprove.title')}</h1>
          <p className={ui.lead}>{t('webApprove.bodyBrowser')}</p>
        </div>

        <section aria-label={t('webApprove.title')} className={`${ui.card} ${css.approval}`}>
          <div className={css.codeBox}>
            <span className={ui.help}>{t('webApprove.codeLabelBrowser')}</span>
            <span className={css.code} data-testid="approval-code">
              {w.code}
            </span>
          </div>

          {status === 'waiting' ? (
            <>
              <ol className={css.steps}>
                {STEPS.map((key, i) => (
                  <li key={key}>
                    <span className={css.num}>{i + 1}</span>
                    {t(key)}
                  </li>
                ))}
              </ol>
              <div role="status" className={css.status}>
                <span className={css.grow}>{t('webApprove.waiting')}</span>
                <span className={ui.help}>{t('webApprove.expiresIn', { countdown: countdown(Math.max(0, left)) })}</span>
              </div>
            </>
          ) : null}

          {status === 'checking' ? (
            <>
              <div role="status" className={css.status}>
                <span className={css.stack}>
                  <span className={css.strong}>{t('webApprove.keyCheckTitle')}</span>
                  <span className={ui.help}>{t('webApprove.keyCheckBody')}</span>
                </span>
              </div>
              <span className={css.code} data-testid="key-check">
                {formatKeyCheck(check)}
              </span>
              <button type="button" className={ui.primary} onClick={() => void matches()}>
                {t('webApprove.keyCheckMatches')}
              </button>
              <button type="button" className={ui.secondary} onClick={differs}>
                {t('webApprove.keyCheckDiffers')}
              </button>
            </>
          ) : null}

          {status === 'mismatch' ? (
            <>
              <div role="alert" className={css.status}>
                <span className={css.stack}>
                  <span className={css.strong}>{t('webApprove.keyCheckFailedTitle')}</span>
                  <span className={ui.help}>{t('webApprove.keyCheckFailedBody')}</span>
                </span>
              </div>
              <button type="button" className={ui.secondary} onClick={() => navigate('/unlock', { replace: true })}>
                {t('webApprove.backToUnlock')}
              </button>
            </>
          ) : null}

          {status === 'approved' ? (
            <>
              <div role="status" className={css.status}>
                <span aria-hidden="true" className={css.done}>
                  ✓
                </span>
                <span className={css.stack}>
                  <span className={css.strong}>{t('webApprove.approvedTitleBrowser')}</span>
                  <span className={ui.help}>{t('webApprove.approvedBody')}</span>
                </span>
              </div>
              <button type="button" className={ui.primary} onClick={() => navigate('/today', { replace: true })}>
                {t('webApprove.open')}
              </button>
            </>
          ) : null}

          {status === 'denied' ? (
            <>
              <div role="alert" className={css.status}>
                <span className={css.stack}>
                  <span className={css.strong}>{t('webApprove.deniedTitle')}</span>
                  <span className={ui.help}>{t('webApprove.deniedBody')}</span>
                </span>
              </div>
              <button type="button" className={ui.secondary} onClick={() => navigate('/unlock', { replace: true })}>
                {t('webApprove.backToUnlock')}
              </button>
            </>
          ) : null}
        </section>

        <ul className={`${ui.card} ${unlock.notes}`}>
          <li>
            <span className={unlock.noteTitle}>{t('webApprove.whyTitle')}</span>
            <span className={ui.help}>{t('webApprove.whyBody')}</span>
          </li>
          <li>
            <span className={unlock.noteTitle}>{t('webApprove.workTitle')}</span>
            <span className={ui.help}>{t('webApprove.workBody')}</span>
          </li>
        </ul>
        <p className={ui.foot}>
          {t('webApprove.lostDeviceBrowser')} <Link to="/recover">{t('webApprove.useRecoveryKey')}</Link>
        </p>
      </main>
    </div>
  );
}
