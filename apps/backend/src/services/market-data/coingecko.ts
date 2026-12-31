import { logger } from '../../logging/logger';

const COINGECKO_BASE_URL = 'https://api.coingecko.com/api/v3';
const HTTP_TOO_MANY_REQUESTS = 429;

export const requestCoinGecko = (path: string): Promise<Response> =>
  fetch(`${COINGECKO_BASE_URL}${path}`, { headers: { Accept: 'application/json' } });

export const readCoinGecko = async (path: string): Promise<unknown> => {
  try {
    const response = await requestCoinGecko(path);
    if (response.ok) return await response.json();

    if (response.status === HTTP_TOO_MANY_REQUESTS) logger.warn({ path }, 'CoinGecko rate limit reached');
    else logger.warn({ path, status: response.status }, 'Failed to fetch from CoinGecko');
    return null;
  } catch (error) {
    logger.error({ error, path }, 'Error fetching from CoinGecko');
    return null;
  }
};
