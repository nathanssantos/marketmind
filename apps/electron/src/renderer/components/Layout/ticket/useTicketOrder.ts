import type { MaintenanceMarginBracket, MarketType } from '@marketmind/types';
import { useActiveWallet } from '@renderer/hooks/useActiveWallet';
import { useLeverageBrackets } from '@renderer/hooks/useLeverageBrackets';
import { useOrderQuantity } from '@renderer/hooks/useOrderQuantity';
import { useSymbolOpenPosition, type SymbolOpenPosition } from '@renderer/hooks/useSymbolOpenPosition';
import type { TicketAssetProfile } from '@renderer/hooks/useTicketAssetProfile';
import { useWalletFees } from '@renderer/hooks/useWalletFees';
import { useQuickTradeStore } from '@renderer/store/quickTradeStore';
import { formatChartPrice } from '@renderer/utils/formatters';
import { sizeAgainstPosition, type PositionEffect } from '@renderer/utils/sizeAgainstPosition';
import { isBinanceSpotAccount } from '@renderer/utils/walletKind';
import { useTranslation } from 'react-i18next';
import { ticketBlockReason } from './ticketBlockReason';
import {
  baseAssetOf,
  checkProtection,
  displayedOrderType,
  toPositionSide,
  type DisplayedOrderType,
} from './ticketOrder';
import { liquidationOf, NO_LIQUIDATION, riskOf } from './ticketFigures';
import { roundedSizePercent } from './ticketSize';
import type { TicketDraft } from './useTicketDraft';

export interface TicketOrder {
  quantity: string;
  quantityNumber: number;
  effect: PositionEffect;
  reducesPosition: boolean;
  openPosition: SymbolOpenPosition | null;
  displayedType: DisplayedOrderType;
  baseAsset: string;
  tickSize: number;
  leverage: number;
  brackets: MaintenanceMarginBracket[] | undefined;
  takerFee: number;
  isStopLossInvalid: boolean;
  isTakeProfitInvalid: boolean;
  blockReason: string | null;
  totalValue: number;
  marginRequired: number;
  liquidationPrice: number;
  riskPercent: number | null;
  riskReward: number | null;
  estimatedFeeLabel: string;
}

type ActiveWallet = ReturnType<typeof useActiveWallet>['activeWallet'];

const isLiveSpotOff = (wallet: ActiveWallet, marketType: MarketType): boolean =>
  wallet?.walletType === 'live' && marketType === 'SPOT' && !isBinanceSpotAccount(wallet);

export const useTicketOrder = (symbol: string, profile: TicketAssetProfile, draft: TicketDraft): TicketOrder => {
  const { t } = useTranslation();
  const { activeWallet } = useActiveWallet();
  const sizePercent = useQuickTradeStore((s) => s.sizePercent);
  const { side, orderType, referencePrice, hasReferencePrice, marketPrice } = draft;

  const { taker: takerFee } = useWalletFees(activeWallet?.id, profile.marketType);
  const { getQuantity, getShareOfHolding, leverage, isReady, notReadyReason, tickSize, stepSize, minNotional, balance } =
    useOrderQuantity(symbol, profile.marketType, { takerFee });
  const brackets = useLeverageBrackets(symbol, profile.isFutures);
  const openPosition = useSymbolOpenPosition(symbol, profile.marketType);

  const oppositePosition = openPosition && openPosition.side !== toPositionSide(side) ? openPosition : null;
  const reducesPosition = oppositePosition !== null;
  const sellsHolding = reducesPosition && !profile.isFutures;
  const quantityAtReference = sellsHolding ? getShareOfHolding(oppositePosition.quantity) : getQuantity(referencePrice);
  const { quantity, effect } = sizeAgainstPosition(
    hasReferencePrice ? quantityAtReference : '0',
    oppositePosition?.quantity ?? null,
    stepSize,
  );
  const quantityNumber = parseFloat(quantity);

  const displayedType = displayedOrderType({ orderType, isFutures: profile.isFutures, side, limitPrice: referencePrice, marketPrice });

  const protection = checkProtection({ stopLoss: draft.stopLoss, takeProfit: draft.takeProfit, referencePrice, side, reducesPosition });
  const { isStopLossInvalid, isTakeProfitInvalid } = protection;

  const opensShort = side === 'SELL' && !reducesPosition;
  const baseAsset = baseAssetOf(symbol);
  const blockReason = ticketBlockReason({
    hasWallet: !!activeWallet?.id,
    isLiveSpotOff: isLiveSpotOff(activeWallet, profile.marketType),
    isSizeReady: isReady || sellsHolding,
    notReadyReason,
    hasReferencePrice,
    quantity: quantityNumber,
    referencePrice,
    sizePercentLabel: roundedSizePercent(sizePercent),
    stepSize,
    minNotional,
    baseAsset,
    quoteCurrency: profile.quoteCurrency,
    reducesPosition,
    hasNothingToSell: !profile.isFutures && opensShort,
    isStopLossInvalid,
    isTakeProfitInvalid,
  }, t);

  const totalValue = hasReferencePrice ? quantityNumber * referencePrice : 0;

  return {
    quantity,
    quantityNumber,
    effect,
    reducesPosition,
    openPosition,
    displayedType,
    baseAsset,
    tickSize,
    leverage,
    brackets,
    takerFee,
    isStopLossInvalid,
    isTakeProfitInvalid,
    blockReason,
    totalValue,
    marginRequired: profile.isFutures ? totalValue / leverage : totalValue,
    liquidationPrice: hasReferencePrice
      ? liquidationOf({ isFutures: profile.isFutures, side, price: referencePrice, quantity: quantityNumber, leverage, brackets })
      : NO_LIQUIDATION,
    ...riskOf({ protection, hasReferencePrice, price: referencePrice, quantity: quantityNumber, balance, takerFee }),
    estimatedFeeLabel: `${formatChartPrice(totalValue * takerFee)} ${profile.quoteCurrency}`,
  };
};
