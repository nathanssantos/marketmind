import type { Kline } from '@marketmind/types';
import { and, desc, eq } from 'drizzle-orm';
import type { DatabaseType } from '../../db/client';
import { klines } from '../../db/schema';
import { mapDbKlinesReversed } from '../../utils/kline-mapper';

export const readLatestBtcKlines = async (db: DatabaseType, { interval, limit }: { interval: string; limit: number }): Promise<Kline[]> =>
  mapDbKlinesReversed(await db.query.klines.findMany({
    where: and(eq(klines.symbol, 'BTCUSDT'), eq(klines.interval, interval)),
    orderBy: [desc(klines.openTime)],
    limit,
  }));
