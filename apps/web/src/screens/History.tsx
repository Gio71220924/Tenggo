// History (WebHistory, WebHistoryEmpty, WebDeleteEntry artboards; docs/screens.md): calendar, search, entries,
// the selected entry, and delete with a 5-second Undo before anything reaches the server.
import { useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { isoWithOffset, UNDO_WINDOW_MS } from '@tenggo/core';
import { db, queueSync, refresh, useApp } from '../app-state';
import { t } from '../i18n';
import { localDate, longDay, timeOf } from '../lib/dates';
import { deleteEntry, saveEntry, undoDeleteEntry, type EntryRecord } from '../lib/diary';
import { dayState, hasOpenInstructions, matches, monthCells, monthProgress, monthTitle, shiftMonth } from '../lib/history';
import { currentSession } from '../lib/session';
import ui from '../ui.module.css';
import css from './History.module.css';

const fmt = (iso: string, opts: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-GB', { ...opts, timeZone: 'UTC' }).format(new Date(`${iso.slice(0, 10)}T12:00:00Z`));
const dayMonth = (iso: string) => fmt(iso, { day: 'numeric', month: 'long' });
const WEEK = ['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06'];

function DeleteDialog({ record, onCancel, onConfirm }: { record: EntryRecord; onCancel: () => void; onConfirm: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (ref.current && !ref.current.open) ref.current.showModal();
  }, []);
  const open = record.entry.instructions.filter((i) => !i.done).length;
  return (
    <dialog ref={ref} className={css.dialog} aria-labelledby="deleteTitle" onClose={onCancel}>
      <h2 id="deleteTitle" className={ui.heading}>
        {t('deleteEntry.title', { date: dayMonth(record.entry.date) })}
      </h2>
      <p className={ui.lead}>{t('deleteEntry.bodyWeb')}</p>
      {open > 0 ? <p className={css.warning}>{t('deleteEntry.openInstructions', { count: open })}</p> : null}
      <div className={css.dialogActions}>
        <button type="button" className={ui.secondary} onClick={() => ref.current?.close()}>
          {t('common.cancel')}
        </button>
        <button type="button" className={css.danger} onClick={onConfirm}>
          {t('deleteEntry.confirm')}
        </button>
      </div>
    </dialog>
  );
}

function EntryView({ record, onDelete }: { record: EntryRecord; onDelete: () => void }) {
  const navigate = useNavigate();
  const e = record.entry;

  async function toggle(id: string) {
    const x = currentSession();
    if (!x) return;
    const instructions = e.instructions.map((i) => (i.id === id ? { ...i, done: !i.done } : i));
    await saveEntry(db, x, { id: record.id, baseVersion: record.baseVersion }, { ...e, instructions, editedAt: isoWithOffset(new Date()) });
    await refresh();
    queueSync();
  }

  return (
    <article className={`${ui.card} ${css.entry}`} aria-labelledby="entryTitle">
      <header className={css.entryHead}>
        <div className={css.titles}>
          <h2 id="entryTitle" className={css.entryTitle}>
            {fmt(e.date, { day: 'numeric', month: 'long', year: 'numeric' })}
          </h2>
          <span className={ui.help}>{t('entry.detailMeta', { weekday: fmt(e.date, { weekday: 'long' }), time: timeOf(e.loggedAt) })}</span>
        </div>
        <button type="button" className={ui.pill} onClick={() => navigate(`/today?date=${e.date}`)}>
          {t('common.edit')}
        </button>
        <button type="button" className={css.pillDanger} onClick={onDelete}>
          {t('entry.deleteEntry')}
        </button>
      </header>
      <section className={css.part}>
        <h3 className={css.partTitle}>{t('entry.didWeb')}</h3>
        <p className={css.text}>{e.did}</p>
      </section>
      {e.software.length > 0 ? (
        <section className={css.part}>
          <h3 className={css.partTitle}>{t('entry.softwareWeb')}</h3>
          <p className={css.text}>{e.software.join(', ')}</p>
          {e.softwareNote ? <p className={ui.help}>{t('entry.whatForPrefix', { text: e.softwareNote })}</p> : null}
        </section>
      ) : null}
      <section className={css.part}>
        <h3 className={css.partTitle}>{t('entry.instructionsWeb')}</h3>
        {e.instructions.length === 0 ? (
          <p className={ui.help}>{t('entry.noInstructions')}</p>
        ) : (
          <ul className={css.instructions}>
            {e.instructions.map((i) => (
              <li key={i.id}>
                <label className={css.instruction}>
                  <input type="checkbox" checked={i.done} aria-label={t('entry.markDoneA11y')} onChange={() => void toggle(i.id)} />
                  <span>
                    <span className={i.done ? css.done : undefined}>{i.text}</span>
                    {i.from ? <span className={ui.help}> · {i.from}</span> : null}
                  </span>
                </label>
              </li>
            ))}
          </ul>
        )}
      </section>
      <p className={ui.help}>{t('entry.lastEdited', { datetime: `${fmt(e.editedAt, { day: 'numeric', month: 'short', year: 'numeric' })}, ${timeOf(e.editedAt)}` })}</p>
    </article>
  );
}

export function History() {
  const { diary, online } = useApp();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const today = localDate();
  const [query, setQuery] = useState('');
  const [openOnly, setOpenOnly] = useState(false);
  const [month, setMonth] = useState(() => (params.get('date') ?? today).slice(0, 7));
  const [confirming, setConfirming] = useState<EntryRecord | null>(null);
  const [toast, setToast] = useState<{ id: string; date: string } | null>(null);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), UNDO_WINDOW_MS);
    return () => clearTimeout(timer);
  }, [toast]);

  if (!diary) return null;

  async function confirmDelete(record: EntryRecord) {
    const x = currentSession();
    if (!x) return;
    await deleteEntry(db, x, record);
    setConfirming(null);
    setToast({ id: record.id, date: record.entry.date });
    setParams({});
    await refresh();
    queueSync(UNDO_WINDOW_MS + 500);
  }

  async function undo() {
    if (!toast) return;
    await undoDeleteEntry(db, toast.id);
    setParams({ date: toast.date });
    setToast(null);
    await refresh();
  }

  const toastView = toast ? (
    <div className={css.toast} role="status">
      <span className={css.toastText}>
        <span>{t('deleteEntry.toast', { date: dayMonth(toast.date) })}</span>
        <span className={ui.help}>{online ? t('common.undoWindow') : t('common.offlineSyncLater')}</span>
      </span>
      <button type="button" className={ui.text} onClick={() => void undo()}>
        {t('common.undo')}
      </button>
    </div>
  ) : null;

  if (diary.entries.length === 0) {
    return (
      <div className={css.history}>
        <h1 className={css.title}>{t('history.title')}</h1>
        <section className={`${ui.card} ${css.empty}`}>
          <h2 className={ui.heading}>{t('history.emptyTitle')}</h2>
          <p className={ui.lead}>{t('history.emptyBody')}</p>
          <button type="button" className={ui.primary} onClick={() => navigate('/today')}>
            {t('history.emptyCta')}
          </button>
        </section>
        {toastView}
      </div>
    );
  }

  const logged = new Set(diary.entries.map((e) => e.entry.date));
  const firstEntry = diary.entries.at(-1)?.entry.date ?? null;
  const shown = diary.entries.filter((r) => matches(r.entry, query) && (!openOnly || hasOpenInstructions(r.entry)));
  const selectedDate = params.get('date') ?? shown[0]?.entry.date ?? null;
  const selected = diary.entries.find((r) => r.entry.date === selectedDate) ?? null;
  const select = (date: string) => setParams({ date });

  return (
    <div className={css.history}>
      <header className={css.header}>
        <h1 className={css.title}>{t('history.title')}</h1>
        <input
          type="search"
          className={css.search}
          aria-label={t('history.searchA11y')}
          placeholder={t('history.searchPlaceholderWeb')}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </header>

      <div className={css.columns}>
        <div className={css.left}>
          <div className={css.segments} role="group" aria-label={t('history.filterOpenA11y')}>
            <button type="button" className={openOnly ? css.segment : css.segmentOn} aria-pressed={!openOnly} onClick={() => setOpenOnly(false)}>
              {t('history.filterAll')}
            </button>
            <button type="button" className={openOnly ? css.segmentOn : css.segment} aria-pressed={openOnly} onClick={() => setOpenOnly(true)}>
              {t('history.filterWithInstructions')}
            </button>
          </div>

          <section className={`${ui.card} ${css.calendar}`} aria-labelledby="monthTitle">
            <div className={css.monthHead}>
              <div className={css.titles}>
                <h2 id="monthTitle" className={css.smallTitle}>
                  {monthTitle(month)}
                </h2>
                <span className={ui.help}>{t('history.monthProgress', monthProgress(month, logged, today))}</span>
              </div>
              <button type="button" className={css.arrow} aria-label={t('history.prevMonthA11y')} onClick={() => setMonth(shiftMonth(month, -1))}>
                ‹
              </button>
              <button type="button" className={css.arrow} aria-label={t('history.nextMonthA11y')} onClick={() => setMonth(shiftMonth(month, 1))}>
                ›
              </button>
            </div>
            <div className={css.grid}>
              {WEEK.map((d) => (
                <span key={d} className={css.dow} aria-hidden="true">
                  {fmt(d, { weekday: 'narrow' })}
                </span>
              ))}
              {monthCells(month).map((d, i) =>
                d ? (
                  <button key={d} type="button" className={d === selectedDate ? css.cellOn : css.cell} aria-pressed={d === selectedDate} aria-label={longDay(d)} onClick={() => select(d)}>
                    <span>{Number(d.slice(8))}</span>
                    <span className={css[dayState(d, logged, today, firstEntry) ?? 'none']} />
                  </button>
                ) : (
                  <span key={`lead-${String(i)}`} />
                ),
              )}
            </div>
            <div className={css.legend}>
              <span>
                <span className={css.logged} /> {t('history.legendLogged')}
              </span>
              <span>
                <span className={css.missed} /> {t('history.legendMissed')}
              </span>
            </div>
          </section>

          <section className={css.list} aria-labelledby="entriesTitle">
            <h2 id="entriesTitle" className={css.groupTitle}>
              {t('history.entries')}
            </h2>
            {shown.length === 0 ? (
              <p className={ui.lead}>{t('history.noMatch')}</p>
            ) : (
              <ul className={`${ui.card} ${css.rows}`}>
                {shown.map((r) => (
                  <li key={r.id}>
                    <button type="button" className={r.entry.date === selectedDate ? css.rowOn : css.row} onClick={() => select(r.entry.date)}>
                      <span className={css.rowDay}>
                        <span className={css.rowNum}>{Number(r.entry.date.slice(8))}</span>
                        <span className={ui.help}>{fmt(r.entry.date, { weekday: 'short' })}</span>
                      </span>
                      <span className={css.rowText}>
                        <span className={css.rowTitle}>{r.entry.did}</span>
                        <span className={ui.help}>{t('today.summaryMeta', { software: r.entry.software.join(', '), count: r.entry.instructions.length })}</span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>

        {selected ? (
          <EntryView key={selected.id} record={selected} onDelete={() => setConfirming(selected)} />
        ) : selectedDate ? (
          <article className={`${ui.card} ${css.entry}`}>
            <h2 className={css.entryTitle}>{longDay(selectedDate)}</h2>
            {dayState(selectedDate, logged, today, firstEntry) === 'missed' ? <p className={ui.lead}>{t('history.legendMissed')}</p> : null}
            {selectedDate <= today ? (
              <button type="button" className={ui.primary} onClick={() => navigate(`/today?date=${selectedDate}`)}>
                {t('history.emptyCta')}
              </button>
            ) : null}
          </article>
        ) : null}
      </div>

      {confirming ? <DeleteDialog record={confirming} onCancel={() => setConfirming(null)} onConfirm={() => void confirmDelete(confirming)} /> : null}
      {toastView}
    </div>
  );
}
