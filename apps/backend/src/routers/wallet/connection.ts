import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { STABLECOINS } from '../../constants';
import { wallets } from '../../db/schema';
import { createBinanceClient, createBinanceFuturesClient, getWalletType, isPaperWallet } from '../../services/binance-client';
import { spotWalletBalanceIn, type SpotWalletBalance } from '../../services/spot/spot-wallet-balance';
import { getFuturesClient } from '../../exchange';
import { protectedProcedure, router } from '../../trpc';
import { serializeError } from '../../utils/errors';
import { internalServerError, notFound } from '../../utils/trpc-errors';
import { assertBinanceFuturesAccountIsSupported } from './binance-futures-account-requirements';

export const walletConnectionRouter = router({
  testConnection: protectedProcedure
    .input(z.object({ id: z.string() }))
    .query(async ({ input, ctx }) => {
      const [wallet] = await ctx.db
        .select()
        .from(wallets)
        .where(and(eq(wallets.id, input.id), eq(wallets.userId, ctx.user.id)))
        .limit(1);

      if (!wallet) throw notFound('Wallet');

      if (isPaperWallet(wallet)) {
        return {
          connected: true,
          walletType: 'paper' as const,
          message: 'Paper wallet - no API connection needed',
        };
      }

      try {
        if (wallet.exchange === 'INTERACTIVE_BROKERS') {
          const net = await import('net');
          const { IB_DEFAULT_HOST, IB_PORTS } = await import('../../exchange/interactive-brokers/constants');
          const port = wallet.walletType === 'live' ? IB_PORTS.GATEWAY_LIVE : IB_PORTS.GATEWAY_PAPER;

          const connected = await new Promise<boolean>((resolve) => {
            const socket = net.createConnection({ host: IB_DEFAULT_HOST, port, timeout: 3000 });
            socket.on('connect', () => { socket.destroy(); resolve(true); });
            socket.on('error', () => { socket.destroy(); resolve(false); });
            socket.on('timeout', () => { socket.destroy(); resolve(false); });
          });

          return {
            connected,
            walletType: wallet.walletType,
            marketType: wallet.marketType,
            serverTime: connected ? Date.now() : undefined,
            ...(!connected && { error: 'IB Gateway not reachable' }),
          };
        }

        let serverTime: number;

        if (wallet.marketType === 'FUTURES') {
          const client = createBinanceFuturesClient(wallet);
          serverTime = await client.getServerTime();
          await assertBinanceFuturesAccountIsSupported({
            futures: client,
            liveKeyPermissions: getWalletType(wallet) === 'testnet' ? null : createBinanceClient(wallet),
          });
        } else {
          const client = createBinanceClient(wallet);
          await client.testConnectivity();
          serverTime = Number(await client.getServerTime());
        }

        return {
          connected: true,
          walletType: wallet.walletType,
          marketType: wallet.marketType,
          serverTime,
        };
      } catch (error) {
        return {
          connected: false,
          walletType: wallet.walletType,
          marketType: wallet.marketType,
          error: serializeError(error),
        };
      }
    }),

  getPortfolio: protectedProcedure
    .input(z.object({ id: z.string() }))
    .query(async ({ input, ctx }) => {
      const [wallet] = await ctx.db
        .select()
        .from(wallets)
        .where(and(eq(wallets.id, input.id), eq(wallets.userId, ctx.user.id)))
        .limit(1);

      if (!wallet) throw notFound('Wallet');

      if (isPaperWallet(wallet)) {
        return {
          totalValueUSDT: wallet.currentBalance ?? '0',
          walletType: 'paper' as const,
          assets: [
            {
              asset: 'USDT',
              free: wallet.currentBalance ?? '0',
              locked: '0',
              valueUSDT: wallet.currentBalance ?? '0',
            },
          ],
        };
      }

      try {
        let totalValueUSDT = 0;
        let realizedBalanceUSDT = 0;
        let storedBalance: Partial<SpotWalletBalance> = {};
        let assets: Array<{ asset: string; free: string; locked: string; valueUSDT: string }> = [];

        if (wallet.marketType === 'FUTURES') {
          const client = getFuturesClient(wallet);
          const accountInfo = await client.getAccountInfo();

          const nonZeroAssets = accountInfo.assets?.filter((a) => {
            const balance = parseFloat(String(a.walletBalance || '0'));
            return balance > 0;
          }) || [];

          for (const asset of nonZeroAssets) {
            const assetWalletBalance = parseFloat(String(asset.walletBalance || '0'));
            const availableBalance = parseFloat(String(asset.availableBalance || '0'));
            const marginBalance = parseFloat(String(asset.marginBalance || '0'));

            if (asset.asset === 'USDT') {
              totalValueUSDT += marginBalance;
              realizedBalanceUSDT += assetWalletBalance;
              storedBalance = { currentBalance: assetWalletBalance.toFixed(2) };
            }

            assets.push({
              asset: asset.asset,
              free: availableBalance.toString(),
              locked: (assetWalletBalance - availableBalance).toFixed(2),
              valueUSDT: marginBalance.toFixed(2),
            });
          }
        } else {
          const client = createBinanceClient(wallet);
          const accountInfo = await client.getAccountInformation();

          const nonZeroBalances = accountInfo.balances?.filter((b) => {
            const free = parseFloat(b.free?.toString() || '0');
            const locked = parseFloat(b.locked?.toString() || '0');
            return free > 0 || locked > 0;
          }) || [];

          const assetsWithValue = await Promise.all(
            nonZeroBalances.map(async (balance) => {
              const free = parseFloat(balance.free?.toString() || '0');
              const locked = parseFloat(balance.locked?.toString() || '0');
              const total = free + locked;

              let valueUSDT: number;

              if (STABLECOINS.includes(balance.asset as typeof STABLECOINS[number])) {
                valueUSDT = total;
              } else {
                try {
                  const ticker = await client.get24hrChangeStatistics({
                    symbol: `${balance.asset}USDT`,
                  });
                  const price = parseFloat(ticker.lastPrice || '0');
                  valueUSDT = total * price;
                } catch {
                  try {
                    const btcTicker = await client.get24hrChangeStatistics({
                      symbol: `${balance.asset}BTC`,
                    });
                    const btcUsdtTicker = await client.get24hrChangeStatistics({
                      symbol: 'BTCUSDT',
                    });
                    const btcPrice = parseFloat(btcTicker.lastPrice || '0');
                    const btcUsdtPrice = parseFloat(btcUsdtTicker.lastPrice || '0');
                    valueUSDT = total * btcPrice * btcUsdtPrice;
                  } catch {
                    valueUSDT = 0;
                  }
                }
              }

              totalValueUSDT += valueUSDT;

              return {
                asset: balance.asset,
                free: free.toString(),
                locked: locked.toString(),
                valueUSDT: valueUSDT.toFixed(2),
              };
            })
          );

          assets = assetsWithValue;
          realizedBalanceUSDT = totalValueUSDT;
          storedBalance = spotWalletBalanceIn(accountInfo.balances);
        }

        const sortedAssets = assets.sort(
          (a, b) => parseFloat(b.valueUSDT) - parseFloat(a.valueUSDT)
        );

        await ctx.db
          .update(wallets)
          .set({
            ...storedBalance,
            updatedAt: new Date(),
          })
          .where(eq(wallets.id, input.id));

        return {
          totalValueUSDT: totalValueUSDT.toFixed(2),
          realizedBalance: realizedBalanceUSDT.toFixed(2),
          walletType: wallet.walletType,
          marketType: wallet.marketType,
          assets: sortedAssets,
        };
      } catch (error) {
        throw internalServerError(
          `Failed to fetch portfolio from Binance ${wallet.walletType} ${wallet.marketType}: ${serializeError(error)}`,
          error,
        );
      }
    }),
});
