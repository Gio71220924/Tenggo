// Settings Reminders group (WebSettings artboard; decisions 80 to 84): Daily Reminder on this browser through Web
// Push, the time in 15-minute steps, and Mon to Fri or every day. Explains when this browser can't do it.
import { useEffect, useState } from 'react';
import { db, useApp } from '../app-state';
import { t } from '../i18n';
import {
  DEFAULT_REMINDER,
  EVERY_DAY,
  REMINDER_TIMES,
  WEEKDAYS,
  disableReminder,
  enableReminder,
  getReminder,
  reminderSupport,
  type Reminder,
} from '../lib/reminders';
import ui from '../ui.module.css';
import { failure } from './RecoveryKey';
import css from './Settings.module.css';

const NOTES = {
  install: 'settings.remindersInstallFirst',
  unsupported: 'settings.remindersUnsupported',
  blocked: 'settings.remindersBlocked',
} as const;

export function RemindersGroup() {
  const { online } = useApp();
  const [reminder, setReminder] = useState<Reminder | null>(null);
  const [support, setSupport] = useState(reminderSupport);
  const [failed, setFailed] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void getReminder(db).then((r) => setReminder(r ?? null));
  }, []);

  async function apply(next: Reminder | null) {
    setBusy(true);
    setFailed(null);
    try {
      if (next) await enableReminder(db, next);
      else await disableReminder(db);
      setReminder(next);
    } catch (err) {
      if (err instanceof Error && err.message === 'blocked') setSupport('blocked');
      else setFailed(failure(err));
    } finally {
      setBusy(false);
    }
  }

  const blocked = support !== 'ok' || !online || busy;
  const note = support === 'ok' ? failed : t(NOTES[support]);

  return (
    <section className={css.group} aria-labelledby="reminders">
      <h2 id="reminders" className={css.groupTitle}>
        {t('settings.reminders')}
      </h2>
      <div className={`${ui.card} ${css.rows}`}>
        <label className={css.row}>
          <span className={css.rowLabel}>{t('settings.dailyReminder')}</span>
          <input
            type="checkbox"
            role="switch"
            className={css.switch}
            checked={!!reminder}
            disabled={blocked && !reminder}
            onChange={() => void apply(reminder ? null : DEFAULT_REMINDER)}
          />
        </label>
        {reminder ? (
          <>
            <div className={css.row}>
              <label className={css.rowLabel} htmlFor="reminderTime">
                {t('settings.time')}
              </label>
              <select id="reminderTime" className={css.select} value={reminder.time} disabled={blocked} onChange={(e) => void apply({ ...reminder, time: e.target.value })}>
                {REMINDER_TIMES.map((time) => (
                  <option key={time} value={time}>
                    {time}
                  </option>
                ))}
              </select>
            </div>
            <div className={css.row}>
              <label className={css.rowLabel} htmlFor="reminderDays">
                {t('settings.days')}
              </label>
              <select id="reminderDays" className={css.select} value={reminder.days} disabled={blocked} onChange={(e) => void apply({ ...reminder, days: Number(e.target.value) })}>
                <option value={WEEKDAYS}>{t('settings.daysWeekdays')}</option>
                <option value={EVERY_DAY}>{t('settings.daysEveryDay')}</option>
              </select>
            </div>
          </>
        ) : null}
      </div>
      {note ? (
        <p className={ui.help} role="status">
          {note}
        </p>
      ) : null}
      <p className={`${ui.help} ${css.footer}`}>{t('settings.remindersFooterBrowser')}</p>
    </section>
  );
}
