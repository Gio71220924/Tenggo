// Delete all data (WebDeleteData artboard, docs/screens.md): type DELETE and the passphrase, then DELETE /account,
// then this browser wipes itself (decision 63). The done stage lives at /deleted, outside the unlocked shell.
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { DecryptionError } from '@tenggo/core';
import { useApp, wipeDevice } from '../app-state';
import { t } from '../i18n';
import { ApiError } from '../lib/api';
import { deleteAccount } from '../lib/passphrase';
import { currentSession } from '../lib/session';
import { Field, Mark } from '../ui';
import ui from '../ui.module.css';
import { failure, useTries } from './RecoveryKey';
import css from './Settings.module.css';
import unlock from './Unlock.module.css';

export function DeleteData() {
  const { online } = useApp();
  const navigate = useNavigate();
  const tries = useTries();
  const [typed, setTyped] = useState('');
  const [passphrase, setPassphrase] = useState('');
  const [failed, setFailed] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const ready = typed.trim() === t('deleteData.confirmWord') && !!passphrase && online && !busy && !tries.waiting;

  async function submit() {
    const x = currentSession();
    if (!x) return;
    setBusy(true);
    setFailed(null);
    try {
      await deleteAccount(x, passphrase);
      navigate('/deleted', { replace: true });
      await wipeDevice();
    } catch (err) {
      if (err instanceof DecryptionError || (err instanceof ApiError && err.status === 401)) tries.miss();
      else setFailed(failure(err));
      setBusy(false);
    }
  }

  return (
    <div className={css.settings}>
      <Link to="/settings" className={ui.text}>
        ‹ {t('settings.backA11y')}
      </Link>
      <div className={css.group}>
        <h1 className={css.title}>{t('deleteData.titleWeb')}</h1>
        <p className={ui.lead}>{t('deleteData.cantUndoWeb')}</p>
      </div>
      <form
        className={`${ui.card} ${css.panel}`}
        onSubmit={(e) => {
          e.preventDefault();
          if (ready) void submit();
        }}
      >
        <h2 className={ui.heading}>{t('deleteData.removesWeb')}</h2>
        <ul className={css.points}>
          <li>{t('deleteData.removes1Browser')}</li>
          <li>{t('deleteData.removes2')}</li>
          <li>{t('deleteData.removes3')}</li>
        </ul>
        <Link to="/settings/export" className={css.inlineLink}>
          {t('deleteData.exportFirstWeb')}
        </Link>
        <Field
          label={t('deleteData.typeToConfirm')}
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          placeholder={t('deleteData.confirmWord')}
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
        />
        <Field
          label={t('common.passphrase')}
          type="password"
          autoComplete="current-password"
          placeholder={t('common.passphrasePlaceholder')}
          value={passphrase}
          disabled={tries.waiting}
          onChange={(e) => setPassphrase(e.target.value)}
          error={tries.message ?? failed ?? (online ? null : t('common.offlineAction'))}
        />
        <button type="submit" className={css.dangerButton} disabled={!ready}>
          {t('deleteData.confirmWeb')}
        </button>
      </form>
    </div>
  );
}

/** After Delete all data: nothing is left here; Start Over goes to Setup. */
export function Deleted() {
  return (
    <div className={ui.page}>
      <main className={ui.column}>
        <div className={unlock.intro}>
          <Mark className={unlock.mark} />
          <h1 className={ui.title}>{t('deleteData.doneTitle')}</h1>
          <p className={ui.lead} role="status">
            {t('deleteData.doneBody')}
          </p>
        </div>
        <Link to="/setup" replace className={`${ui.primary} ${css.buttonLink}`}>
          {t('deleteData.startOver')}
        </Link>
      </main>
    </div>
  );
}
