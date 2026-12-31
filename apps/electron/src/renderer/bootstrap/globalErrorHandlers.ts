const CHUNK_RELOAD_DELAY_MS = 1000;

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : '');

const isResizeObserverError = (error: unknown): boolean => messageOf(error).includes('ResizeObserver');

const isChunkLoadError = (error: unknown): boolean => {
  const message = messageOf(error);
  return message.includes('ChunkLoadError') || message.includes('Loading chunk');
};

export const installGlobalErrorHandlers = (): void => {
  window.onerror = (message, source, lineno, colno, error) => {
    console.error('[Global Error]', { message, source, lineno, colno, error });
    return isResizeObserverError(error);
  };

  window.onunhandledrejection = (event: PromiseRejectionEvent) => {
    console.error('[Unhandled Promise Rejection]', event.reason);
  };

  window.addEventListener('error', (event) => {
    console.error('[Window Error Event]', event.error);
    if (isResizeObserverError(event.error)) {
      event.preventDefault();
      return;
    }
    if (!isChunkLoadError(event.error)) return;
    console.warn('[Chunk Load Error] Attempting to reload...');
    setTimeout(() => window.location.reload(), CHUNK_RELOAD_DELAY_MS);
  });
};
