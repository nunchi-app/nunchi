import { defineConfig } from 'vitest/config';
import type { Plugin } from 'vite';

// Any https API (the user picks the provider); the key only ever goes to the base URL they set.
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  'connect-src https:',
  "img-src 'self' data:",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

/** CSP only in production builds: the dev server relies on inline scripts for HMR. */
function productionCsp(): Plugin {
  return {
    name: 'nunchi-csp',
    apply: 'build',
    transformIndexHtml: () => [
      {
        tag: 'meta',
        attrs: { 'http-equiv': 'Content-Security-Policy', content: CSP },
        injectTo: 'head-prepend',
      },
    ],
  };
}

export default defineConfig({
  base: './', // works under any GitHub Pages sub-path
  plugins: [productionCsp()],
  // Mutation testing runs in a symlink overlay; resolving symlinks would test the original files instead of the mutant.
  resolve: { preserveSymlinks: true },
  test: {
    coverage: {
      include: ['src/**/*.ts'],
      exclude: ['src/**/*.test.ts', 'src/main.ts'],
      reporter: ['text-summary', 'lcov'], // crapper and mutator read LCOV
    },
  },
});
