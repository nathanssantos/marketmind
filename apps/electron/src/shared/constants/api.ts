const DEFAULT_BACKEND_URL = 'http://localhost:3001';

const envBackendUrl = import.meta.env['VITE_BACKEND_URL'];
const isBrowser = typeof window !== 'undefined';
const bridgeBackendUrl = isBrowser ? window.electron?.backend.url : null;
const devServerBackendUrl = isBrowser ? window.__MM_BACKEND_URL__ : undefined;

export const BACKEND_URL = typeof envBackendUrl === 'string' ? envBackendUrl : (bridgeBackendUrl ?? devServerBackendUrl ?? DEFAULT_BACKEND_URL);
export const BACKEND_TRPC_URL = `${BACKEND_URL}/trpc`;
