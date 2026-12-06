// Add App dialog (WebAddApp artboard): search the owner's software list, tick apps for today, add a new name.
import { useEffect, useId, useRef, useState } from 'react';
import { t } from '../i18n';
import ui from '../ui.module.css';
import css from './Today.module.css';

export function AddApp({
  apps,
  picked,
  onToggle,
  onAdd,
  onClose,
}: {
  apps: string[];
  picked: string[];
  onToggle: (name: string) => void;
  onAdd: (name: string) => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [query, setQuery] = useState('');
  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);

  const name = query.trim();
  const lower = name.toLowerCase();
  const shown = apps.filter((a) => a.toLowerCase().includes(lower));
  const duplicate = name ? apps.find((a) => a.toLowerCase() === lower) : undefined;

  return (
    <dialog ref={ref} className={css.dialog} aria-labelledby={titleId} onClose={onClose}>
      <h2 id={titleId} className={ui.heading}>
        {t('addApp.title')}
      </h2>
      <input
        className={ui.input}
        aria-label={t('addApp.searchWeb')}
        placeholder={t('addApp.searchWeb')}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && name && !duplicate) {
            e.preventDefault();
            onAdd(name);
            setQuery('');
          }
        }}
      />
      {name && !duplicate ? (
        <button
          type="button"
          className={css.addRow}
          onClick={() => {
            onAdd(name);
            setQuery('');
          }}
        >
          {t('addApp.addWeb', { name })}
        </button>
      ) : null}
      {duplicate ? <p className={ui.help}>{t('addApp.duplicate', { name: duplicate })}</p> : null}
      {shown.length > 0 ? (
        <ul className={css.appList}>
          {shown.map((app) => (
            <li key={app}>
              <label className={css.appRow}>
                <input type="checkbox" checked={picked.includes(app)} onChange={() => onToggle(app)} />
                {app}
              </label>
            </li>
          ))}
        </ul>
      ) : (
        <p className={ui.help}>{t('addApp.noMatch')}</p>
      )}
      <p className={ui.help}>{t('addApp.footerWeb')}</p>
      <button type="button" className={ui.primary} onClick={() => ref.current?.close()}>
        {t('common.done')}
      </button>
    </dialog>
  );
}
