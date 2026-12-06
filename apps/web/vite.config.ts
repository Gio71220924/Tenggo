import react from '@vitejs/plugin-react';
import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';
import { tokensCss } from './src/theme/tokens-css';

/** `import 'virtual:tokens.css'` gets the design tokens as CSS variables, built at compile time (no inline styles). */
const tokens = (): Plugin => ({
  name: 'tenggo-tokens',
  resolveId: (id) => (id === 'virtual:tokens.css' ? '\0virtual:tokens.css' : undefined),
  load: (id) => (id === '\0virtual:tokens.css' ? tokensCss() : undefined),
});

export default defineConfig({
  plugins: [react(), tokens()],
  test: { environment: 'node', include: ['src/**/*.test.{ts,tsx}'] },
});
