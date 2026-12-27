import react from '@vitejs/plugin-react';
import { playwright } from '@vitest/browser-playwright';
import { availableParallelism } from 'os';
import path from 'path';
import { defineConfig } from 'vitest/config';

const WORKER_CAP = 2;
const maxWorkers = Math.max(1, Math.min(WORKER_CAP, availableParallelism() - 1));

export default defineConfig({
  plugins: [react()],
  test: {
    globals: true,
    include: ['**/*.browser.test.{ts,tsx}'],
    setupFiles: './src/tests/setup.browser.ts',
    pool: 'threads',
    maxWorkers,
    isolate: true,
    browser: {
      enabled: true,
      provider: playwright(),
      instances: [{ browser: 'chromium' }],
      headless: true,
      screenshotFailures: false,
    },
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
      '@shared': path.resolve(__dirname, './src/shared'),
      '@renderer': path.resolve(__dirname, './src/renderer'),
      '@main': path.resolve(__dirname, './src/main'),
      '@marketmind/trading-core': path.resolve(__dirname, '../../packages/trading-core/src/index.ts'),
    },
  },
  optimizeDeps: {
    include: [
      '@testing-library/jest-dom',
      '@testing-library/react',
      '@testing-library/user-event',
      '@chakra-ui/react',
      'react-i18next',
      '@emotion/react/jsx-dev-runtime',
      'react-icons/lu',
      'nanoid',
      'zustand',
      'date-fns',
    ],
    rolldownOptions: {
      transform: {
        define: {
          'process.env.NODE_ENV': JSON.stringify('test'),
        },
      },
    },
  },
});
