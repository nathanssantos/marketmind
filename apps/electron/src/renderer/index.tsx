import { createRoot } from 'react-dom/client';
import { showFatalErrorScreen } from './bootstrap/fatalErrorScreen';
import { installGlobalErrorHandlers } from './bootstrap/globalErrorHandlers';
import { startPerformanceEntriesCleanup } from './bootstrap/performanceEntriesCleanup';
import './global.d.ts';
import './i18n';
import { Root } from './Root';
import { installE2EBridge } from './utils/e2eBridge';

const stopPerformanceEntriesCleanup = startPerformanceEntriesCleanup();

installE2EBridge();
installGlobalErrorHandlers();

const rootElement = document.getElementById('root');

if (!rootElement) {
  throw new Error('Root element not found');
}

window.addEventListener('beforeunload', stopPerformanceEntriesCleanup);

try {
  createRoot(rootElement).render(<Root />);
} catch (error) {
  console.error('[Fatal Render Error]', error);
  showFatalErrorScreen(rootElement, error instanceof Error ? error : new Error(String(error)));
}
