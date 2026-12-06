// Small shared components for the web screens.
import { useEffect, useId, useState, type InputHTMLAttributes } from 'react';
import markDark from '../../../docs/assets/logo/tenggo-mark-on-dark.svg';
import markLight from '../../../docs/assets/logo/tenggo-mark-on-light.svg';
import { t } from './i18n';
import ui from './ui.module.css';

export function Mark({ className = ui.mark }: { className?: string | undefined }) {
  return (
    <picture>
      <source srcSet={markLight} media="(prefers-color-scheme: light)" />
      <img className={className} src={markDark} alt="" />
    </picture>
  );
}

export function Field({ label, help, error, ...input }: { label: string; help?: string | null; error?: string | null } & InputHTMLAttributes<HTMLInputElement>) {
  const id = useId();
  return (
    <div className={ui.field}>
      <label className={ui.label} htmlFor={id}>
        {label}
      </label>
      <input id={id} className={ui.input} aria-invalid={error ? true : undefined} {...input} />
      {error ? (
        <span className={ui.error} role="alert">
          {error}
        </span>
      ) : help ? (
        <span className={ui.help}>{help}</span>
      ) : null}
    </div>
  );
}

/** The current time, ticking every `ms`. */
export function useNow(ms = 1000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(timer);
  }, [ms]);
  return now;
}

/** "1:05" for a countdown in seconds. */
export const countdown = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.max(0, seconds) % 60).padStart(2, '0')}`;

function download(text: string) {
  const url = URL.createObjectURL(new Blob([`${text}
`], { type: 'text/plain' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = 'tenggo-recovery-key.txt';
  a.click();
  URL.revokeObjectURL(url);
}

/** A recovery key shown once, with Download, Print and Copy. It never leaves this browser except by those. */
export function KeyBox({ value }: { value: string }) {
  return (
    <>
      <output className={ui.key} aria-live="polite">
        {value}
      </output>
      <div className={ui.row}>
        <button type="button" className={ui.pill} onClick={() => download(value)}>
          {t('common.download')}
        </button>
        <button type="button" className={ui.pill} onClick={() => window.print()}>
          {t('common.print')}
        </button>
        <button type="button" className={ui.pill} onClick={() => void navigator.clipboard?.writeText(value)}>
          {t('common.copy')}
        </button>
      </div>
    </>
  );
}
