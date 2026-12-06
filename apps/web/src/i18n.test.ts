import { describe, expect, it } from 'vitest';
import { t, type StringKey } from './i18n';
import { tokensCss } from './theme/tokens-css';

describe('strings', () => {
  it('reads keys from en.json', () => {
    expect(t('common.appName')).toBe('Tenggo');
  });

  it('fills placeholders and ICU plurals', () => {
    expect(t('exportFile.pageOf', { page: 2, total: 5 })).toBe('Page 2 of 5');
    expect(t('settings.autoLockMinutes', { count: 1 })).toBe('After 1 minute');
    expect(t('settings.autoLockMinutes', { count: 5 })).toBe('After 5 minutes');
  });

  it('refuses keys that do not exist', () => {
    expect(() => t('common.nope' as StringKey)).toThrow('Missing string: common.nope');
  });
});

describe('tokens', () => {
  it('become CSS variables, dark first and light by system setting', () => {
    const css = tokensCss();
    expect(css).toMatch(/^:root\{.*--color-bg:#000000;/);
    expect(css).toContain('@media (prefers-color-scheme: light){:root{');
    expect(css).toContain('--color-accent-ink:#A55C1A;');
    expect(css).toContain('--space-4:16px;');
    expect(css).toContain('--text-body-size:17px;');
    expect(css).toContain('--shadow-thumb:0 3px 8px rgba(0,0,0,0.25);');
    expect(css).toContain('--shadow-float:0 12px 32px rgba(0,0,0,0.12);');
  });
});
