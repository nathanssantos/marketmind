import { getFuturesClient } from '../../../exchange';
import { isPaperWallet } from '../../../services/binance/binance-client';
import { closeSpotTradeInTurn } from '../../../services/spot/place-spot-order';
import { holdsSide, readPositionToClose } from '../../../services/trading/position-to-close';
import { isLiveBinanceSpotWallet } from '../../../services/wallets/wallet-snapshot';
import { notFound } from '../../../utils/trpc-errors';
import { bookExit } from './book-exit';
import { summarizeSpotClose, type ClosedExecution } from './close-summaries';
import { describeGoneClose, readAfterTheClose } from './describe-close';
import { closeGoneTrades } from './gone-position';
import { sendLiveExit, simulatePaperExit } from './send-exit';
import { readTradesToClose, type CloseRequest } from './trades-to-close';

export const closeOpenExecution = async (request: CloseRequest, askedPrice: string | undefined): Promise<ClosedExecution> => {
  const { wallet, execution } = request;
  const close = await readTradesToClose(request);

  if (isLiveBinanceSpotWallet(wallet)) {
    const closed = await closeSpotTradeInTurn(wallet, execution);
    return { ...summarizeSpotClose(closed), ...await readAfterTheClose(request) };
  }

  const { closesTheExchangeSize } = close;
  const position = closesTheExchangeSize
    ? await readPositionToClose({
        symbol: execution.symbol,
        read: () => getFuturesClient(wallet).getPosition(execution.symbol),
      })
    : null;

  if (closesTheExchangeSize && !holdsSide(position, execution.side)) {
    const gone = await closeGoneTrades(wallet, execution);
    if (!gone) throw notFound('Open position for this symbol');
    return describeGoneClose(close, gone);
  }

  if (isPaperWallet(wallet)) return bookExit(close, position, simulatePaperExit(close, askedPrice));

  const answer = await sendLiveExit(close, { position, exitPrice: askedPrice ? parseFloat(askedPrice) : 0 });
  return 'closed' in answer ? answer.closed : bookExit(close, position, answer.sent);
};
