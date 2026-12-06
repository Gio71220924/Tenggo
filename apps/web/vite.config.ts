import { createHash } from 'node:crypto';
import react from '@vitejs/plugin-react';
import { loadEnv, type Plugin } from 'vite';
import { defineConfig } from 'vitest/config';
import { tokensCss } from './src/theme/tokens-css';

/** `import 'virtual:tokens.css'` gets the design tokens as CSS variables, built at compile time (no inline styles). */
const tokens = (): Plugin => ({
  name: 'tenggo-tokens',
  resolveId: (id) => (id === 'virtual:tokens.css' ? '\0virtual:tokens.css' : undefined),
  load: (id) => (id === '\0virtual:tokens.css' ? tokensCss() : undefined),
});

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
    source = source.replace(/<(script|link)\b([^>]*?)\s(src|href)="\/([^"]+)"/g, (tag, el: string, _attrs: string, _attr: string, file: string) => {
      const out = bundle[file];
      if (!out && el === 'script') throw new Error(`No bundle file for ${file}`);
      if (!out) return tag;
      const bytes = out.type === 'chunk' ? out.code : out.source;
      return `${tag} integrity="sha384-${createHash('sha384').update(bytes).digest('base64')}"`;
    });
    html.source = source;
  },
});

export default defineConfig(({ mode }) => ({
  plugins: [react(), tokens(), security(new URL(loadEnv(mode, process.cwd(), 'VITE_').VITE_API_URL ?? 'http://localhost:8787').origin)],
  test: { environment: 'node', include: ['src/**/*.test.{ts,tsx}'] },
}));
