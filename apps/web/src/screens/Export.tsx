// Export (WebExport artboard). Milestone 3 offers JSON only; PDF arrives in milestone 6.
import { useState } from 'react';
import { Link } from 'react-router';
import { useApp } from '../app-state';
import { t, type StringKey } from '../i18n';
import { localDate } from '../lib/dates';
import { downloadJson, exportRange, type RangeKind } from '../lib/export';
import ui from '../ui.module.css';
import css from './Settings.module.css';

const RANGES: [RangeKind, StringKey][] = [
  ['all', 'export.rangeAll'],
  ['month', 'export.rangeMonth'],
  ['custom', 'export.rangeCustom'],
];

export function Export() {
  const { diary } = useApp();
  const [kind, setKind] = useState<RangeKind>('all');
  const [custom, setCustom] = useState({ from: '', to: '' });
  if (!diary) return null;

  const entries = diary.entries.map((r) => r.entry);
  const range = exportRange(
    kind,
    entries.map((e) => e.date),
    localDate(),
    custom,
  );

  return (
    <div className={css.settings}>
      <Link to="/settings" className={ui.text}>
        ‹ {t('settings.backA11y')}
      </Link>
      <div className={css.group}>
        <h1 className={css.title}>{t('export.titleWeb')}</h1>
        <p className={ui.lead}>{t('export.bodyWeb')}</p>
      </div>

      <section className={`${ui.card} ${css.panel}`}>
        <div className={css.group}>
          <span className={ui.label}>{t('export.format')}</span>
          <span className={css.chipOn}>{t('export.formatJson')}</span>
          <p className={ui.help}>{t('export.jsonHint')}</p>
        </div>

        <fieldset className={css.group}>
          <legend className={ui.label}>{t('export.entries')}</legend>
          <div className={css.segments}>
            {RANGES.map(([k, key]) => (
              <button key={k} type="button" className={kind === k ? css.segmentOn : css.segment} aria-pressed={kind === k} onClick={() => setKind(k)}>
                {t(key)}
              </button>
            ))}
          </div>
          {kind === 'custom' ? (
            <div className={ui.row}>
              <label className={ui.field}>
                <span className={ui.label}>{t('export.from')}</span>
                <input type="date" className={ui.input} value={custom.from} onChange={(e) => setCustom({ ...custom, from: e.target.value })} />
              </label>
              <label className={ui.field}>
                <span className={ui.label}>{t('export.to')}</span>
                <input type="date" className={ui.input} value={custom.to} onChange={(e) => setCustom({ ...custom, to: e.target.value })} />
              </label>
            </div>
          ) : null}
          {range ? null : <p className={ui.help}>{t('export.emptyRange')}</p>}
        </fieldset>

        <button type="button" className={ui.primary} disabled={!range} onClick={() => range && downloadJson(entries, range)}>
          {t('export.exportAs', { format: t('export.formatJson') })}
        </button>

        <div className={ui.notice}>
          <span className={css.rowText}>
            <span className={css.rowLabel}>{t('export.warningWebTitle')}</span>
            <span className={ui.help}>{t('export.warningWebBody')}</span>
          </span>
        </div>
      </section>
    </div>
  );
}
