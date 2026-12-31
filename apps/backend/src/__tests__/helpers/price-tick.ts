import { binancePriceStreamService, type PriceUpdate } from '../../services/binance/binance-price-stream';
import { positionMonitorService } from '../../services/position-monitor';

const priceStream = binancePriceStreamService as unknown as {
  lastPositionCheck: Map<string, number>;
  processPriceUpdate: (update: PriceUpdate) => Promise<void>;
};

export const deliverFuturesTick = async ({ symbol, price }: Pick<PriceUpdate, 'symbol' | 'price'>): Promise<void> => {
  binancePriceStreamService.watchPositionsWith(positionMonitorService);
  priceStream.lastPositionCheck.clear();
  await priceStream.processPriceUpdate({ symbol, price, timestamp: Date.now(), marketType: 'FUTURES' });
};
