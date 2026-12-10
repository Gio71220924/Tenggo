// Today (WebToday artboard, docs/screens.md): the day's form with autosave to the outbox, this week, yesterday.
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router';
import { isoWithOffset, newInstructionId } from '@tenggo/core';
import { db, queueSync, refresh, useApp } from '../app-state';
import { t, type StringKey } from '../i18n';
import { addDays, dayOfMonth, isWorkday, localDate, longDay, narrowWeekday, timeOf, weekOf } from '../lib/dates';
import { saveAppList, saveEntry } from '../lib/diary';
import { answered, draftFrom, emptyDraft, toEntry, type Draft } from '../lib/draft';
import { currentSession } from '../lib/session';
import { countdown, useNow } from '../ui';
import ui from '../ui.module.css';
import { AddApp } from './AddApp';
import css from './Today.module.css';

const FROM: StringKey[] = ['entry.fromLead', 'entry.fromPm', 'entry.fromClient', 'entry.fromSenior', 'entry.fromMe'];
const FIVE_MINUTES = 300;

const blankInstruction = (from: string | null) => ({ id: newInstructionId(currentSession()?.s ?? failLocked()), from, text: '', done: false });
function failLocked(): never {
  throw new Error('Locked');
}

/** The form always offers one instruction row to type into; blank rows are dropped on save. */
const withRow = (d: Draft): Draft => (d.instructions.length ? d : { ...d, instructions: [blankInstruction(null)] });

/** `/today?date=YYYY-MM-DD` edits an earlier day (History's Edit); anything else, or a future date, means today. */
export function Today() {
  const [params] = useSearchParams();
  const asked = params.get('date');
  const now = localDate();
  const date = asked && /^\d{4}-\d{2}-\d{2}$/.test(asked) && asked <= now ? asked : now;
  return <DayForm key={date} today={date} />;
}

function DayForm({ today }: { today: string }) {
  const { diary } = useApp();
  const { pathname, search } = useLocation();
  const navigate = useNavigate();
  const now = useNow();
  const record = diary?.entries.find((e) => e.entry.date === today) ?? null;

  const [draft, setDraft] = useState<Draft>(() => withRow(record ? draftFrom(record.entry) : emptyDraft()));
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const [startedAt] = useState(() => Date.now());
  const idRef = useRef<string | null>(record?.id ?? null);
  const loggedRef = useRef<string | null>(record?.entry.loggedAt ?? null);
  /** The server version the form shows; saves build on it, so a change made elsewhere meets the 409 merge (decision 75). */
  const shownVersion = useRef(record && !record.pending ? record.baseVersion : 0);
  /** Typing not yet saved. While true, nothing from the sync replaces the form. */
  const dirty = useRef(false);
  const draftRef = useRef(draft);
  draftRef.current = draft;

  // Adopt the synced copy of this day whenever nothing is being typed: on arrival from Unlock, and when another
  // device's change (or the merge of crossing edits) comes back from the server (decision 75).
  useEffect(() => {
    if (!record || dirty.current || record.pending) return;
    if (record.id === idRef.current && record.baseVersion === shownVersion.current) return;
    idRef.current = record.id;
    loggedRef.current = record.entry.loggedAt;
    shownVersion.current = record.baseVersion;
    setDraft(withRow(draftFrom(record.entry)));
  }, [record]);

  const save = useCallback(
    async (d: Draft) => {
      const x = currentSession();
      if (!x) return;
      const stamp = isoWithOffset(new Date());
      const loggedAt = loggedRef.current ?? stamp;
      const id = await saveEntry(db, x, idRef.current ? { id: idRef.current, baseVersion: shownVersion.current } : null, toEntry(d, today, loggedAt, stamp));
      if (!id) return;
      idRef.current = id;
      loggedRef.current = loggedAt;
      // Saved what is on screen: the next synced version may replace the form again.
      if (draftRef.current === d) dirty.current = false;
      setSavedAt(stamp);
      queueSync();
    },
    [today],
  );

  // Autosave a moment after typing stops (docs/screens.md, web Today).
  useEffect(() => {
    if (!dirty.current) return;
    const timer = setTimeout(() => void save(draft), 800);
    return () => clearTimeout(timer);
  }, [draft, save]);

  const update = (patch: Partial<Draft>) => {
    dirty.current = true;
    setDraft((d) => ({ ...d, ...patch }));
  };

  const toggleApp = (name: string) => update({ software: draft.software.includes(name) ? draft.software.filter((s) => s !== name) : [...draft.software, name] });

  async function addApp(name: string) {
    const x = currentSession();
    if (!x || !diary) return;
    await saveAppList(db, x, diary.appList, [...(diary.appList?.list.apps ?? []), name]);
    toggleApp(name);
    await refresh();
    queueSync();
  }

  const apps = diary?.appList?.list.apps ?? [];
  const shownApps = [...apps, ...draft.software.filter((s) => !apps.includes(s))];
  const left = Math.max(0, FIVE_MINUTES - Math.floor((now - startedAt) / 1000));
  const week = weekOf(today);
  const logged = new Set(diary?.entries.map((e) => e.entry.date));
  const yesterday = diary?.entries.find((e) => e.entry.date === addDays(today, -1));

  return (
    <div className={css.today}>
      <header className={css.header}>
        <div className={css.titles}>
          <h1 className={css.title}>{t('today.title')}</h1>
          <p className={ui.lead}>{longDay(today)}</p>
        </div>
        <span className={css.timer}>{t('entry.timer', { left: countdown(left), answered: answered(draft) })}</span>
      </header>

      {savedAt ? (
        <p className={`${ui.card} ${css.saved}`} role="status">
          <span className={css.savedDot} aria-hidden="true" />
          {t('entry.savedWeb', { time: timeOf(savedAt) })}
        </p>
      ) : null}

      <div className={css.columns}>
        <form
          className={`${ui.card} ${css.form}`}
          aria-label={t('entry.webTitle')}
          onSubmit={(e) => {
            e.preventDefault();
            void save(draft);
          }}
        >
          <div className={css.section}>
            <label className={css.question} htmlFor="did">
              <span className={css.number}>1</span>
              {t('entry.didWeb')}
            </label>
            <textarea id="did" className={ui.textarea} placeholder={t('entry.didPlaceholder')} value={draft.did} onChange={(e) => update({ did: e.target.value })} />
          </div>

          <hr className={css.rule} />

          <fieldset className={css.section}>
            <legend className={css.question}>
              <span className={css.number}>2</span>
              {t('entry.softwareWeb')}
            </legend>
            <div className={ui.row}>
              {shownApps.map((app) => (
                <button key={app} type="button" className={draft.software.includes(app) ? css.chipOn : css.chip} aria-pressed={draft.software.includes(app)} onClick={() => toggleApp(app)}>
                  {app}
                </button>
              ))}
              <Link to={`/today/apps${search}`} className={css.chip}>
                + {t('entry.addApp')}
              </Link>
            </div>
            <div className={ui.field}>
              <label className={ui.label} htmlFor="whatFor">
                {t('entry.whatForOptional')}
              </label>
              <input id="whatFor" className={ui.input} placeholder={t('entry.whatForPlaceholder')} value={draft.softwareNote} onChange={(e) => update({ softwareNote: e.target.value })} />
            </div>
          </fieldset>

          <hr className={css.rule} />

          <div className={css.section}>
            <span className={css.question}>
              <span className={css.number}>3</span>
              {t('entry.instructionsWeb')}
            </span>
            {draft.instructions.map((ins, index) => (
              <div key={ins.id} className={css.instruction}>
                <fieldset className={css.from}>
                  <legend className={ui.label}>{t('entry.from')}</legend>
                  <div className={css.segments}>
                    {FROM.map((key) => {
                      const label = t(key);
                      return (
                        <button
                          key={key}
                          type="button"
                          className={ins.from === label ? css.segmentOn : css.segment}
                          aria-pressed={ins.from === label}
                          onClick={() => update({ instructions: draft.instructions.map((i, n) => (n === index ? { ...i, from: i.from === label ? null : label } : i)) })}
                        >
                          {label}
                        </button>
                      );
                    })}
                  </div>
                </fieldset>
                <textarea
                  className={ui.textarea}
                  aria-label={t('entry.instructionsWeb')}
                  placeholder={t('entry.instructionPlaceholder')}
                  value={ins.text}
                  onChange={(e) => update({ instructions: draft.instructions.map((i, n) => (n === index ? { ...i, text: e.target.value } : i)) })}
                />
              </div>
            ))}
            <button type="button" className={ui.text} onClick={() => update({ instructions: [...draft.instructions, blankInstruction(draft.instructions.at(-1)?.from ?? null)] })}>
              + {t('entry.addInstruction')}
            </button>
          </div>

          <div className={css.footer}>
            <p className={ui.help}>{t('entry.privacyWeb')}</p>
            <button type="submit" className={ui.primary} aria-label={t('entry.saveA11y')}>
              {t('common.save')}
            </button>
          </div>
        </form>

        <div className={css.aside}>
          <section className={`${ui.card} ${css.week}`} aria-labelledby="thisWeek">
            <div className={css.weekHead}>
              <h2 id="thisWeek" className={css.smallTitle}>
                {t('today.thisWeek')}
              </h2>
              <span className={ui.help}>{t('today.weekProgress', { logged: week.filter((d) => isWorkday(d) && logged.has(d)).length, total: week.filter(isWorkday).length })}</span>
            </div>
            <div className={css.weekGrid}>
              {week.map((d) => (
                <div key={d} className={css.day} aria-current={d === today ? 'date' : undefined}>
                  <span className={css.dow}>{narrowWeekday(d)}</span>
                  <span className={logged.has(d) ? css.dateLogged : d === today ? css.dateToday : css.date}>{dayOfMonth(d)}</span>
                </div>
              ))}
            </div>
          </section>

          {yesterday ? (
            <section className={css.yesterday}>
              <h2 className={css.groupTitle}>{t('today.yesterday')}</h2>
              <button type="button" className={`${ui.card} ${css.summary}`} onClick={() => navigate(`/history?date=${yesterday.entry.date}`)}>
                <span className={css.summaryDid}>{yesterday.entry.did}</span>
                <span className={ui.help}>{t('today.summaryMeta', { software: yesterday.entry.software.join(', '), count: yesterday.entry.instructions.length })}</span>
              </button>
            </section>
          ) : null}

          <section className={`${ui.card} ${css.reminder}`}>
            <span className={css.smallTitle}>{t('today.reminderTitle')}</span>
            <span className={ui.help}>{t('today.reminderWeekdaysOnIphone', { time: '17:30' })}</span>
          </section>
        </div>
      </div>

      {pathname === '/today/apps' ? <AddApp apps={apps} picked={draft.software} onToggle={toggleApp} onAdd={(name) => void addApp(name)} onClose={() => navigate(`/today${search}`)} /> : null}
    </div>
  );
}
