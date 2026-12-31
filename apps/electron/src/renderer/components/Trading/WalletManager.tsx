import { Box, Flex, Portal, Spinner, Stack, Text } from '@chakra-ui/react';
import { MenuContent, MenuItem, MenuPositioner, MenuRoot, MenuTrigger } from '@chakra-ui/react/menu';
import type { ExchangeId, MarketType, Wallet } from '@marketmind/types';
import { Badge, ConfirmationDialog, CreateActionButton, EmptyState, FormSection, IconButton, LoadingSpinner, Separator, TooltipWrapper } from '@renderer/components/ui';
import { BrlValue } from '@renderer/components/BrlValue';
import { useBackendAnalytics } from '@renderer/hooks/useBackendAnalytics';
import { useBackendWallet } from '@renderer/hooks/useBackendWallet';
import { useSpotHoldingsValue } from '@renderer/hooks/useSpotHoldingsValue';
import { useDisclosure } from '@renderer/hooks';
import { useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { BsThreeDotsVertical } from 'react-icons/bs';
import { LuChartBar, LuHistory, LuRefreshCw, LuShieldCheck, LuTrash2 } from 'react-icons/lu';
import { useUIStore } from '../../store/uiStore';
import { formatRatio } from '@renderer/utils/currencyFormatter';
import { toaster } from '@renderer/utils/toaster';
import { isBinanceSpotAccount } from '@renderer/utils/walletKind';
import { trpcErrorCodeOf, trpcRefusalOf } from '@renderer/utils/trpcErrorCode';
import { CreateWalletDialog } from './CreateWalletDialog';

type WalletType = 'paper' | 'testnet' | 'live' | null;

const DEFAULT_EXCHANGE: ExchangeId = 'BINANCE';
const WALLET_STILL_TRADING_CODE = 'PRECONDITION_FAILED';
const EXCHANGE_KEY_REFUSED = 'EXCHANGE_KEY_REFUSED';

const reasonOf = (error: unknown): string | undefined => (error instanceof Error ? error.message : undefined);

interface ExtendedWallet extends Wallet {
  walletType: WalletType;
  marketType: MarketType | null;
  walletBalance: number;
}

export const WalletManager = () => {
  const { t } = useTranslation();

  const {
    wallets: backendWalletsData,
    isLoading,
    deleteWallet,
    createPaperWallet,
    createWallet,
    createWalletWithKeyOf,
    syncBalance,
    syncTransfers,
    fullResyncIncome,
    runFullAudit,
    isDeleting,
    isCreatingPaper,
    isCreating,
    isSyncing,
    isResyncingIncome,
    isRunningAudit,
  } = useBackendWallet();

  const wallets: ExtendedWallet[] = useMemo(() => {
    return backendWalletsData.map((w): ExtendedWallet => ({
      id: w.id,
      name: w.name,
      walletType: (w.walletType ?? 'paper'),
      marketType: w.marketType,
      exchange: (w.exchange as ExchangeId | null) ?? DEFAULT_EXCHANGE,
      balance: parseFloat(w.currentBalance ?? '0'),
      walletBalance: parseFloat(w.totalWalletBalance ?? w.currentBalance ?? '0'),
      initialBalance: parseFloat(w.initialBalance ?? '0'),
      totalDeposits: parseFloat(w.totalDeposits ?? '0'),
      totalWithdrawals: parseFloat(w.totalWithdrawals ?? '0'),
      currency: (w.currency ?? 'USDT') as 'USD' | 'BRL' | 'EUR' | 'USDT' | 'BTC' | 'ETH',
      createdAt: new Date(w.createdAt),
      performance: [],
      makerCommission: 0,
      takerCommission: 0,
      buyerCommission: 0,
      sellerCommission: 0,
      commissionRates: {
        maker: '0',
        taker: '0',
        buyer: '0',
        seller: '0',
      },
      canTrade: true,
      canWithdraw: true,
      canDeposit: true,
      brokered: false,
      requireSelfTradePrevention: false,
      preventSor: false,
      updateTime: Date.now(),
      accountType: 'SPOT',
      balances: [],
      permissions: ['SPOT'],
    }));
  }, [backendWalletsData]);

  const walletsWithKey = useMemo(
    () => backendWalletsData.flatMap(({ id, name, walletType, marketType, exchange }) =>
      walletType && walletType !== 'paper' && marketType && (exchange ?? DEFAULT_EXCHANGE) === 'BINANCE'
        ? [{ id, name, walletType, marketType }]
        : []),
    [backendWalletsData],
  );

  const activeWalletId = wallets[0]?.id ?? null;
  const [syncingWalletId, setSyncingWalletId] = useState<string | null>(null);

  const handleAddPaperWallet = async (params: {
    name: string;
    initialBalance: number;
    currency: 'USD' | 'BRL' | 'EUR' | 'USDT' | 'BTC' | 'ETH';
    marketType: MarketType;
    exchange: ExchangeId;
  }) => {
    await createPaperWallet({
      name: params.name,
      initialBalance: params.initialBalance.toString(),
      currency: params.currency,
      marketType: params.marketType,
      exchange: params.exchange,
    });
  };

  const handleAddRealWallet = async (params: {
    name: string;
    apiKey: string;
    apiSecret: string;
    walletType: 'testnet' | 'live';
    marketType: MarketType;
    exchange: ExchangeId;
  }) => {
    await createWallet(params);
  };

  const handleAddWalletWithKeyOf = async (params: { sourceWalletId: string; name: string; marketType: MarketType }) => {
    await createWalletWithKeyOf(params);
  };

  const [walletPendingDeletion, setWalletPendingDeletion] = useState<ExtendedWallet | null>(null);
  const [isExchangeKeyRefused, setIsExchangeKeyRefused] = useState(false);
  const isDeletionInFlight = useRef(false);

  const closeDeletionDialog = () => {
    setWalletPendingDeletion(null);
    setIsExchangeKeyRefused(false);
  };

  const handleConfirmDeletion = async () => {
    if (!walletPendingDeletion || isDeletionInFlight.current) return;
    isDeletionInFlight.current = true;
    try {
      await deleteWallet({ id: walletPendingDeletion.id, leaveExchangePositionsOpen: isExchangeKeyRefused });
      closeDeletionDialog();
    } catch (error) {
      if (trpcRefusalOf(error) === EXCHANGE_KEY_REFUSED && !isExchangeKeyRefused) {
        setIsExchangeKeyRefused(true);
        return;
      }
      closeDeletionDialog();
      const wasRefused = trpcErrorCodeOf(error) === WALLET_STILL_TRADING_CODE;
      toaster.create({
        type: 'error',
        title: wasRefused ? t('trading.wallets.deleteRefusedTitle') : t('trading.wallets.deleteFailed'),
        description: wasRefused ? t('trading.wallets.deleteRefusedDescription') : reasonOf(error),
      });
    } finally {
      isDeletionInFlight.current = false;
    }
  };

  const showFailure = (title: string, error: unknown): void => {
    toaster.create({ type: 'error', title, description: reasonOf(error) });
  };

  const handleSyncBalance = async (id: string) => {
    setSyncingWalletId(id);
    const [balance, transfers] = await Promise.allSettled([syncBalance(id), syncTransfers(id)]);
    setSyncingWalletId(null);

    if (balance.status === 'rejected') { showFailure(t('trading.wallets.syncFailed'), balance.reason); return; }
    if (transfers.status === 'rejected') showFailure(t('trading.wallets.syncTransfersFailed'), transfers.reason);
  };

  const handleFullResync = async (id: string) => {
    setSyncingWalletId(id);
    let failureTitle = t('trading.wallets.backfillFailed');
    try {
      await fullResyncIncome(id);
      failureTitle = t('trading.wallets.syncFailed');
      await syncBalance(id);
    } catch (error) {
      showFailure(failureTitle, error);
    } finally {
      setSyncingWalletId(null);
    }
  };

  const handleRunFullAudit = async (id: string) => {
    setSyncingWalletId(id);
    try {
      const result = await runFullAudit(id);
      const summary = result.success
        ? t('trading.wallets.auditDone', {
            inserted: result.incomeInserted,
            fixed: result.auditFixed,
          })
        : t('trading.wallets.auditFailed');
      toaster.create({ type: result.success ? 'success' : 'error', title: summary });
    } catch (error) {
      toaster.create({ type: 'error', title: t('trading.wallets.auditFailed'), description: reasonOf(error) });
    } finally {
      setSyncingWalletId(null);
    }
  };

  const createDialog = useDisclosure();

  return (
    <Stack gap={4} w="100%">
      <FormSection
        title={
          <Flex align="center" gap={2}>
            <Text as="span">{t('trading.wallets.title')}</Text>
            {wallets.length > 0 && (
              <Badge size="sm" colorPalette="blue">{wallets.length}</Badge>
            )}
          </Flex>
        }
        action={
          <CreateActionButton
            label={t('trading.wallets.create')}
            onClick={createDialog.open}
            disabled={isCreatingPaper || isCreating}
            data-testid="wallet-create-trigger"
          />
        }
      />

      {isLoading ? (
        <LoadingSpinner />
      ) : wallets.length === 0 ? (
        <EmptyState size="sm" title={t('trading.wallets.emptyReal')} />
      ) : (
        <Stack gap={2}>
          {wallets.map((wallet) => (
            <WalletCard
              key={wallet.id}
              wallet={wallet}
              isActive={wallet.id === activeWalletId}
              onDelete={() => setWalletPendingDeletion(wallet)}
              onViewPerformance={() => useUIStore.getState().setAnalyticsOpen(true)}
              onSync={() => { void handleSyncBalance(wallet.id); }}
              onFullResync={() => { void handleFullResync(wallet.id); }}
              onRunAudit={() => { void handleRunFullAudit(wallet.id); }}
              isDeleting={isDeleting}
              isSyncing={syncingWalletId === wallet.id || isSyncing || isResyncingIncome || isRunningAudit}
            />
          ))}
        </Stack>
      )}

      <CreateWalletDialog
        isOpen={createDialog.isOpen}
        onClose={createDialog.close}
        onCreate={(params) => { void handleAddPaperWallet(params); }}
        onCreateReal={handleAddRealWallet}
        onCreateWithKeyOf={handleAddWalletWithKeyOf}
        walletsWithKey={walletsWithKey}
        isCreating={isCreatingPaper || isCreating}
      />

      <ConfirmationDialog
        isOpen={walletPendingDeletion !== null}
        onClose={closeDeletionDialog}
        onConfirm={() => { void handleConfirmDeletion(); }}
        title={t('trading.dialogs.deleteWallet.title', { name: walletPendingDeletion?.name ?? '' })}
        description={t(isExchangeKeyRefused ? 'trading.dialogs.deleteWallet.exchangeKeyRefused' : 'trading.dialogs.deleteWallet.description')}
        confirmLabel={t('trading.wallets.delete')}
        isDestructive
        ignoreHeldEnter
        isLoading={isDeleting}
      />
    </Stack>
  );
};

interface WalletCardProps {
  wallet: ExtendedWallet;
  isActive: boolean;
  onDelete: () => void;
  onViewPerformance: () => void;
  onSync: () => void;
  onFullResync: () => void;
  onRunAudit: () => void;
  isDeleting?: boolean;
  isSyncing?: boolean;
}

const getWalletTypeBadge = (walletType: WalletType) => {
  switch (walletType) {
    case 'testnet':
      return { label: '🧪 Testnet', colorPalette: 'yellow' };
    case 'live':
      return { label: '🔴 Live', colorPalette: 'red' };
    case 'paper':
    default:
      return { label: '📝 Paper', colorPalette: 'green' };
  }
};

const WalletCard = ({ wallet, isActive, onDelete, onViewPerformance, onSync, onFullResync, onRunAudit, isDeleting = false, isSyncing = false }: WalletCardProps) => {
  const { t } = useTranslation();
  const { performance } = useBackendAnalytics(wallet.id, 'all');

  const spotHoldingsValue = useSpotHoldingsValue(wallet);
  const showsFreeBalance = isBinanceSpotAccount(wallet);
  const balance = showsFreeBalance ? wallet.walletBalance + spotHoldingsValue : wallet.balance;

  const netDeposits = wallet.totalDeposits - wallet.totalWithdrawals;

  // Net P&L sourced from Binance income events (same as Analytics modal
  // headline). Earlier this card derived `netPnL = balance − effectiveInitial`,
  // which baked in unrealized PnL on currently-open positions plus
  // COIN_SWAP movements — and disagreed with Analytics by hundreds of
  // dollars on the same wallet at the same instant. Using `performance.netPnL`
  // keeps the numbers consistent everywhere.
  const totalFees = performance?.totalFees ?? 0;
  const totalFunding = performance?.totalFunding ?? 0;
  const grossPnL = performance?.grossPnL ?? 0;
  const netPnL = performance?.netPnL ?? 0;
  // Single source of truth: the backend's totalReturn already divides netPnL
  // by the deposit-adjusted effectiveCapital, so the card and the Analytics
  // modal never disagree.
  const netPnLPercent = performance?.totalReturn ?? 0;
  const isProfitable = netPnL >= 0;
  const totalTrades = performance?.totalTrades ?? 0;
  const winRate = performance?.winRate ?? 0;
  const maxDrawdown = performance?.maxDrawdown ?? 0;
  const profitFactor = performance ? performance.profitFactor : 0;
  const avgTradeDurationHours = performance?.avgTradeDurationHours ?? 0;
  const hasPnlBreakdown = grossPnL !== 0 || totalFees !== 0 || totalFunding !== 0;
  const hasTradeStats = totalTrades > 0;
  const formatSigned = (v: number) =>
    `${v > 0 ? '+' : ''}${v.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

  const badgeInfo = getWalletTypeBadge(wallet.walletType);
  const canSync = wallet.walletType === 'testnet' || wallet.walletType === 'live';

  return (
    <Box
      p={3}
      bg={isActive ? 'accent.subtle' : 'bg.muted'}
      borderRadius="md"
      borderWidth={isActive ? '1px' : 0}
      borderColor={isActive ? 'accent.solid' : 'transparent'}
    >
      <Flex justify="space-between" align="center" mb={2}>
        <Flex align="center" gap={2}>
          <Text fontWeight="bold" fontSize="sm">
            {wallet.name}
          </Text>
          <Badge size="xs" colorPalette={badgeInfo.colorPalette} variant="subtle" px={2}>
            {badgeInfo.label}
          </Badge>
        </Flex>
        <Flex align="center" gap={1}>
          {canSync && (
            <TooltipWrapper label={t('trading.wallets.syncBalance')}>
              <IconButton
                size="2xs"
                variant="ghost"
                aria-label={t('trading.wallets.syncBalance')}
                onClick={(e) => {
                  e.stopPropagation();
                  onSync();
                }}
                disabled={isSyncing}
              >
                {isSyncing ? <Spinner size="xs" /> : <LuRefreshCw />}
              </IconButton>
            </TooltipWrapper>
          )}
          <MenuRoot id={`wallet-menu-${wallet.id}`} positioning={{ placement: 'bottom-end' }}>
            <MenuTrigger asChild>
              <IconButton
                size="2xs"
                variant="ghost"
                aria-label={t('trading.wallets.options')}
                onClick={(e) => e.stopPropagation()}
                disabled={isDeleting}
              >
                <BsThreeDotsVertical />
              </IconButton>
            </MenuTrigger>
            <Portal>
              <MenuPositioner>
                <MenuContent
                  bg="bg.panel"
                  borderColor="border"
                  shadow="lg"
                  minW="180px"
                  zIndex={99999}
                  p={0}
                >
                  <MenuItem
                    value="performance"
                    onClick={onViewPerformance}
                    px={4}
                    py={2.5}
                    _hover={{ bg: 'bg.muted' }}
                  >
                    <LuChartBar />
                    <Text>{t('trading.wallets.viewPerformance')}</Text>
                  </MenuItem>
                  {canSync && (
                    <MenuItem
                      value="backfill"
                      onClick={onFullResync}
                      px={4}
                      py={2.5}
                      _hover={{ bg: 'bg.muted' }}
                      disabled={isSyncing}
                    >
                      <LuHistory />
                      <Text>{t('trading.wallets.backfillHistory')}</Text>
                    </MenuItem>
                  )}
                  {canSync && (
                    <MenuItem
                      value="audit"
                      onClick={onRunAudit}
                      px={4}
                      py={2.5}
                      _hover={{ bg: 'bg.muted' }}
                      disabled={isSyncing}
                    >
                      <LuShieldCheck />
                      <Text>{t('trading.wallets.runFullAudit')}</Text>
                    </MenuItem>
                  )}
                  <MenuItem
                    value="delete"
                    onClick={onDelete}
                    color="red.fg"
                    px={4}
                    py={2.5}
                    _hover={{ bg: 'bg.muted' }}
                    disabled={isDeleting}
                  >
                    <LuTrash2 />
                    <Text>{t('trading.wallets.delete')}</Text>
                  </MenuItem>
                </MenuContent>
              </MenuPositioner>
            </Portal>
          </MenuRoot>
        </Flex>
      </Flex>

      <Stack gap={1} fontSize="xs">
        <Flex justify="space-between">
          <Text color="fg.muted">{t('trading.wallets.balance')}</Text>
          <Stack gap={0} align="flex-end">
            <Text fontWeight="medium">
              {wallet.currency} {balance.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
            </Text>
            <BrlValue usdtValue={balance} />
          </Stack>
        </Flex>
        {showsFreeBalance && (
          <Flex justify="space-between">
            <Text color="fg.muted">{t('trading.wallets.freeBalance', { currency: wallet.currency })}</Text>
            <Stack gap={0} align="flex-end">
              <Text>
                {wallet.currency} {wallet.balance.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </Text>
              <BrlValue usdtValue={wallet.balance} />
            </Stack>
          </Flex>
        )}
        <Flex justify="space-between">
          <Text color="fg.muted">{t('trading.wallets.initialBalance')}</Text>
          <Stack gap={0} align="flex-end">
            <Text>
              {wallet.currency} {wallet.initialBalance.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
            </Text>
            <BrlValue usdtValue={wallet.initialBalance} />
          </Stack>
        </Flex>
        {netDeposits !== 0 && (
          <Flex justify="space-between">
            <Text color="fg.muted">{t('trading.wallets.netDeposits')}</Text>
            <Stack gap={0} align="flex-end">
              <Text color={netDeposits > 0 ? 'blue.fg' : 'orange.fg'}>
                {netDeposits > 0 ? '+' : ''}{netDeposits.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </Text>
              <BrlValue usdtValue={netDeposits} />
            </Stack>
          </Flex>
        )}
        {hasPnlBreakdown && (
          <>
            <Flex justify="space-between">
              <Text color="fg.muted">{t('trading.analytics.performance.grossPnL')}</Text>
              <Text color={grossPnL >= 0 ? 'trading.profit' : 'trading.loss'}>
                {formatSigned(grossPnL)}
              </Text>
            </Flex>
            {totalFees !== 0 && (
              <Flex justify="space-between">
                <Text color="fg.muted">{t('trading.analytics.performance.fees')}</Text>
                <Text color="fg">
                  {totalFees.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </Text>
              </Flex>
            )}
            {totalFunding !== 0 && (
              <Flex justify="space-between">
                <Text color="fg.muted">{t('trading.analytics.performance.funding')}</Text>
                <Text color={totalFunding >= 0 ? 'trading.profit' : 'trading.loss'}>
                  {formatSigned(totalFunding)}
                </Text>
              </Flex>
            )}
          </>
        )}
        <Flex justify="space-between">
          <Text color="fg.muted">{t('trading.wallets.netPnL')}</Text>
          <Stack gap={0} align="flex-end">
            <Text color={isProfitable ? 'trading.profit' : 'trading.loss'} fontWeight="medium">
              {isProfitable ? '+' : ''}{netPnL.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              {' '}({isProfitable ? '+' : ''}{netPnLPercent.toFixed(2)}%)
            </Text>
            <BrlValue usdtValue={netPnL} />
          </Stack>
        </Flex>
        {hasTradeStats && (
          <>
            <Separator my={1} />
            <Flex justify="space-between">
              <Text color="fg.muted">{t('trading.analytics.performance.totalTrades')}</Text>
              <Text>{totalTrades.toLocaleString()}</Text>
            </Flex>
            <Flex justify="space-between">
              <Text color="fg.muted">{t('trading.analytics.performance.winRate')}</Text>
              <Text>{winRate.toFixed(2)}%</Text>
            </Flex>
            {maxDrawdown > 0 && (
              <Flex justify="space-between">
                <Text color="fg.muted">{t('trading.analytics.performance.maxDrawdown')}</Text>
                <Text color="trading.loss">-{maxDrawdown.toFixed(2)}%</Text>
              </Flex>
            )}
            {profitFactor !== 0 && (
              <Flex justify="space-between">
                <Text color="fg.muted">{t('trading.analytics.performance.profitFactor')}</Text>
                <Text>{formatRatio(profitFactor)}</Text>
              </Flex>
            )}
            {avgTradeDurationHours > 0 && (
              <Flex justify="space-between">
                <Text color="fg.muted">{t('analytics.avgDuration')}</Text>
                <Text>{avgTradeDurationHours < 1 ? `${(avgTradeDurationHours * 60).toFixed(0)}m` : `${avgTradeDurationHours.toFixed(1)}h`}</Text>
              </Flex>
            )}
          </>
        )}
      </Stack>
    </Box>
  );
};
