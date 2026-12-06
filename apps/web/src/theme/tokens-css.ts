// Design tokens as CSS custom properties. Dark is the primary theme; light follows the system setting.
// Relative path on purpose: vite.config.ts imports this file, and Vite bundles relative imports into the
// config but leaves workspace packages external, where Node cannot load their .ts source.
import { colors, fontFamily, radius, shadow, space, text } from '../../../../packages/ui-tokens/src/index';

const kebab = (s: string) => s.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`);
const colorVars = (theme: Record<string, string>) =>
  Object.entries(theme)
    .map(([k, v]) => `--color-${kebab(k)}:${v};`)
    .join('');
const shadowVars = (theme: 'dark' | 'light') =>
  Object.entries(shadow)
    .map(([k, v]) => `--shadow-${kebab(k)}:${v[theme]};`)
    .join('');

export function tokensCss(): string {
  const scale = [
    ...Object.entries(space).map(([k, v]) => `--space-${k}:${v}px;`),
    ...Object.entries(radius).map(([k, v]) => `--radius-${k}:${v}px;`),
    ...Object.entries(fontFamily).map(([k, v]) => `--font-${k}:${v};`),
    ...Object.entries(text).flatMap(([k, t]) => [
      `--text-${kebab(k)}-size:${t.size}px;`,
      `--text-${kebab(k)}-line:${t.lineHeight}px;`,
      `--text-${kebab(k)}-weight:${t.weight};`,
    ]),
  ].join('');
  return `:root{${scale}${colorVars(colors.dark)}${shadowVars('dark')}color-scheme:dark}@media (prefers-color-scheme: light){:root{${colorVars(colors.light)}${shadowVars('light')}color-scheme:light}}`;
}
