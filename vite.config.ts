import { defineConfig } from 'vitest/config';
import type { Plugin } from 'vite';
import { CSP } from './src/csp';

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
    // Node 25 ships its own localStorage, which hides jsdom's and breaks every app test; Node 22 (CI) accepts the flag too.
    execArgv: ['--no-experimental-webstorage'],
    coverage: {
      include: ['src/**/*.ts', 'public/**/*.js'], // the worklet is plain JS, tested from src
      exclude: ['src/**/*.test.ts', 'src/main.ts', 'src/listen/demo.ts', 'src/room/fake-relay.ts'],
      reporter: ['text-summary', 'lcov'], // crapper and mutator read LCOV
    },
  },
});
