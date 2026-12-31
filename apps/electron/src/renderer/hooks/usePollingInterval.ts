import { useApiBanStore } from '../store/apiBanStore';
import { useConnectionStore } from '../store/connectionStore';

const WS_CONNECTED_POLLING_MS = 5_000;

interface PollingOptions {
  wsBacked?: boolean;
}

export const usePollingInterval = (
  fallbackMs: number,
  options?: PollingOptions,
): number | false => {
  const wsConnected = useConnectionStore((s) => s.wsConnected);
  const banExpiresAt = useApiBanStore((s) => s.banExpiresAt);
  const isBanned = banExpiresAt > Date.now();
  const isFedBySocket = wsConnected && options?.wsBacked;
  const pollingMs = wsConnected ? WS_CONNECTED_POLLING_MS : fallbackMs;
  return !isBanned && !isFedBySocket && pollingMs;
};
