import react from '@vitejs/plugin-react';
import { availableParallelism } from 'os';
import path from 'path';
import { defineConfig } from 'vitest/config';

const WORKER_CAP = 4;
const maxWorkers = Math.max(1, Math.min(WORKER_CAP, availableParallelism() - 1));

export default defineConfig({
  plugins: [react()],
  test: {
    globals: true,
    expect: { requireAssertions: true },
    environment: 'jsdom',
    setupFiles: ['./src/tests/setup.ts', './src/tests/chakra-first-render.tsx'],
    exclude: ['**/*.browser.test.{ts,tsx}', '**/node_modules/**', '**/e2e/**'],
    css: true,
    pool: 'threads',
    maxWorkers,
    isolate: true,
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json', 'html'],
      exclude: [
        'node_modules/',
        'src/tests/',
        '**/*.d.ts',
        '**/*.config.*',
        '**/dist/',
        '**/dist-electron/',
      ],
    },
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
      '@shared': path.resolve(__dirname, './src/shared'),
      '@renderer': path.resolve(__dirname, './src/renderer'),
      '@main': path.resolve(__dirname, './src/main'),
      '@marketmind/types': path.resolve(__dirname, '../../packages/types/src/index.ts'),
      '@marketmind/trading-core': path.resolve(__dirname, '../../packages/trading-core/src/index.ts'),
    },
  },
});
