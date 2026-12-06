// All UI copy comes from docs/strings/en.json (hard rule 4). Keys are typed; ICU plurals are supported.
import { IntlMessageFormat } from 'intl-messageformat';
import en from '../../../docs/strings/en.json';

type Leaves<T, P extends string = ''> = {
  [K in keyof T & string]: T[K] extends string ? `${P}${K}` : T[K] extends object ? Leaves<T[K], `${P}${K}.`> : never;
}[keyof T & string];

export type StringKey = Leaves<typeof en>;

const formats = new Map<string, IntlMessageFormat>();

export function t(key: StringKey, values?: Record<string, string | number>): string {
  const template = key.split('.').reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], en);
  if (typeof template !== 'string') throw new Error(`Missing string: ${key}`);
  let format = formats.get(key);
  if (!format) {
    format = new IntlMessageFormat(template, 'en');
    formats.set(key, format);
  }
  return String(format.format(values));
}
