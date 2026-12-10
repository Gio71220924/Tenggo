import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import react from '@vitejs/plugin-react';
import { loadEnv, type Plugin } from 'vite';
import { defineConfig } from 'vitest/config';
import en from '../../docs/strings/en.json';
// Relative on purpose, like tokens-css.ts: Vite bundles relative imports into the config.
import { colors } from '../../packages/ui-tokens/src/index';
import { tokensCss } from './src/theme/tokens-css';

/** `import 'virtual:tokens.css'` gets the design tokens as CSS variables, built at compile time (no inline styles). */
const tokens = (): Plugin => ({
  name: 'tenggo-tokens',
  resolveId: (id) => (id === 'virtual:tokens.css' ? '\0virtual:tokens.css' : undefined),
  load: (id) => (id === '\0virtual:tokens.css' ? tokensCss() : undefined),
});

/** The installable app (decision 46): web app manifest and home screen tags, copy from en.json, colors from the tokens. */
const installable = (): Plugin => {
  const manifest = JSON.stringify({
    id: '/',
    name: en.common.appName,
    short_name: en.common.appName,
    description: en.common.tagline,
    lang: 'en',
    start_url: '/today',
    scope: '/',
    display: 'standalone',
    background_color: colors.dark.bg,
    theme_color: colors.dark.bg,
    icons: [192, 512].map((n) => ({ src: `/icon-${String(n)}.png`, sizes: `${String(n)}x${String(n)}`, type: 'image/png', purpose: 'any' })),
  });
  return {
    name: 'tenggo-installable',
    configureServer(server) {
      server.middlewares.use('/manifest.webmanifest', (_req, res) => {
        res.setHeader('Content-Type', 'application/manifest+json');
        res.end(manifest);
      });
    },
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'manifest.webmanifest', source: manifest });
    },
    transformIndexHtml: () => [
      { tag: 'meta', injectTo: 'head', attrs: { name: 'description', content: en.common.tagline } },
      { tag: 'meta', injectTo: 'head', attrs: { name: 'theme-color', media: '(prefers-color-scheme: dark)', content: colors.dark.bg } },
      { tag: 'meta', injectTo: 'head', attrs: { name: 'theme-color', media: '(prefers-color-scheme: light)', content: colors.light.bg } },
      { tag: 'meta', injectTo: 'head', attrs: { name: 'apple-mobile-web-app-title', content: en.common.appName } },
      { tag: 'link', injectTo: 'head', attrs: { rel: 'manifest', href: '/manifest.webmanifest' } },
      { tag: 'link', injectTo: 'head', attrs: { rel: 'icon', type: 'image/svg+xml', href: '/favicon.svg' } },
      { tag: 'link', injectTo: 'head', attrs: { rel: 'icon', type: 'image/png', sizes: '32x32', href: '/favicon-32.png' } },
      { tag: 'link', injectTo: 'head', attrs: { rel: 'apple-touch-icon', href: '/apple-touch-icon.png' } },
    ],
  };
};

/**
 * Production build only: a strict CSP and Subresource Integrity on every script and stylesheet in index.html.
 * No inline script or style is allowed; 'wasm-unsafe-eval' lets libsodium compile its WebAssembly, nothing more.
 * frame-ancestors only works as a header, so the host sets it too (deploy config).
 */
const security = (apiOrigin: string): Plugin => ({
  name: 'tenggo-security',
  apply: 'build',
  enforce: 'post',
  generateBundle(_options, bundle) {
    const html = bundle['index.html'];
    if (html?.type !== 'asset') throw new Error('index.html missing from the bundle');
    const csp = [
      "default-src 'none'",
      "script-src 'self' 'wasm-unsafe-eval'",
      "style-src 'self'",
      "img-src 'self' data:",
      "font-src 'self'",
      `connect-src 'self' ${apiOrigin}`,
      "manifest-src 'self'",
      "base-uri 'none'",
      "form-action 'none'",
      "object-src 'none'",
    ].join('; ');
    const charset = '<meta charset="utf-8" />';
    let source = String(html.source);
    if (!source.includes(charset)) throw new Error('index.html needs its charset meta first');
    source = source.replace(charset, `${charset}\n    <meta http-equiv="Content-Security-Policy" content="${csp}" />`);
    source = source.replace(/<(script|link)\b([^>]*?)\s(src|href)="\/([^"]+)"/g, (tag, el: string, attrs: string, _attr: string, file: string) => {
      if (el === 'link' && !/rel="(stylesheet|modulepreload)"/.test(attrs)) return tag;
      const out = bundle[file];
      if (!out && el === 'script') throw new Error(`No bundle file for ${file}`);
      if (!out) return tag;
      const bytes = out.type === 'chunk' ? out.code : out.source;
      return `${tag} integrity="sha384-${createHash('sha384').update(bytes).digest('base64')}"`;
    });
    html.source = source;
  },
});

/**
 * Production build only: the app shell service worker (decision 49), from sw.js with this build's file list and a
 * version taken from the final index.html, so every deploy gets a fresh cache. Runs after `security` so the hash
 * covers the CSP and SRI too.
 */
const serviceWorker = (): Plugin => ({
  name: 'tenggo-service-worker',
  apply: 'build',
  enforce: 'post',
  generateBundle(_options, bundle) {
    const html = bundle['index.html'];
    if (html?.type !== 'asset') throw new Error('index.html missing from the bundle');
    const publicFiles = readdirSync(new URL('../../docs/assets/web/', import.meta.url)).map((f) => `/${f}`);
    const shell = ['/index.html', ...Object.keys(bundle).filter((f) => f !== 'index.html').map((f) => `/${f}`), ...publicFiles].sort();
    const version = createHash('sha256').update(String(html.source)).digest('hex').slice(0, 16);
    const source = readFileSync(new URL('./sw.js', import.meta.url), 'utf8')
      .replace('/* __SHELL__ */ []', JSON.stringify(shell))
      .replace('__VERSION__', version)
      .replace("/* __REMINDER__ */ { title: '', body: '' }", JSON.stringify({ title: en.notifications.reminderTitle, body: en.notifications.reminderBody }));
    this.emitFile({ type: 'asset', fileName: 'sw.js', source });
  },
});

/** Decision 90: a build must name its API, over https (plain http only for this machine, as the Playwright run does). */
function apiOrigin(url: string | undefined) {
  const parsed = url ? new URL(url) : null;
  if (!parsed || (parsed.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(parsed.hostname))) {
    throw new Error('VITE_API_URL must be set to the https address of the API');
  }
  return parsed.origin;
}

export default defineConfig(({ mode, command }) => ({
  // Icons are served straight from the handoff assets.
  publicDir: '../../docs/assets/web',
  plugins: [react(), tokens(), installable(), security(command === 'build' ? apiOrigin(loadEnv(mode, process.cwd(), 'VITE_').VITE_API_URL) : 'http://localhost:8787'), serviceWorker()],
  test: { environment: 'node', include: ['src/**/*.test.{ts,tsx}'] },
}));
