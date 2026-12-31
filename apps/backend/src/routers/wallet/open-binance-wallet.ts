import { DEFAULT_CURRENCY, type MarketType } from '@marketmind/types';
import { TRPCError } from '@trpc/server';
import { and, eq } from 'drizzle-orm';
import type { DatabaseType } from '../../db/client';
import { wallets, type Wallet } from '../../db/schema';
import {
  createBinanceFuturesClientFromCredentials,
  createBinanceSpotClientFromCredentials,
  getWalletType,
} from '../../services/binance/binance-client';
import { decryptApiKey, encryptApiKey } from '../../services/account/encryption';
import { spotWalletBalanceIn, type SpotWalletBalance } from '../../services/spot/spot-wallet-balance';
import { serializeError } from '../../utils/errors';
import { generateEntityId } from '../../utils/id';
import { restorePemLineBreaks } from '../../utils/pem-text';
import { badRequest, conflict } from '../../utils/trpc-errors';
import { assertBinanceFuturesAccountIsSupported } from './binance-futures-account-requirements';
import { assertKeyCanTrade } from './binance-key-permissions';

const ONLY_BINANCE_KEYS_ARE_SHARED = 'Only a Binance wallet that has its own API key can share it.';

interface WalletOwnerContext {
  db: DatabaseType;
  user: { id: string };
}

interface NewBinanceWallet {
  name: string;
  apiKey: string;
  apiSecret: string;
  walletType: 'live' | 'testnet';
  marketType: MarketType;
}

interface OpenedWallet extends Pick<NewBinanceWallet, 'name' | 'walletType' | 'marketType'> {
  id: string;
  exchange: 'BINANCE';
  initialBalance: string;
  currentBalance: string;
  currency: string;
}

interface OpeningBalance {
  initialBalance: number;
  storedBalance?: SpotWalletBalance;
}

type BinanceCredentials = Pick<NewBinanceWallet, 'apiKey' | 'apiSecret'> & { testnet: boolean };

type FuturesAccountAnswer = { assets?: { asset: string; marginBalance?: number | string }[] } | null | undefined;
type SpotAccountAnswer = { balances: Parameters<typeof spotWalletBalanceIn>[0] } | null | undefined;

const marginBalanceIn = (account: FuturesAccountAnswer): number => {
  if (!account) throw badRequest('Invalid Binance Futures API credentials');
  const marginBalance = account.assets?.find(({ asset }) => asset === DEFAULT_CURRENCY)?.marginBalance;
  return marginBalance ? parseFloat(String(marginBalance)) : 0;
};

const balanceInSpotAccount = (account: SpotAccountAnswer): SpotWalletBalance => {
  if (!account) throw badRequest('Invalid Binance API credentials');
  return spotWalletBalanceIn(account.balances);
};

const readFuturesAccount = async (credentials: BinanceCredentials): Promise<OpeningBalance> => {
  const client = createBinanceFuturesClientFromCredentials(credentials);
  await assertBinanceFuturesAccountIsSupported({
    futures: client,
    liveKeyPermissions: credentials.testnet ? null : createBinanceSpotClientFromCredentials(credentials),
  });
  const accountInfo = await client.getAccountInformationV3();
  return { initialBalance: marginBalanceIn(accountInfo) };
};

const readSpotAccount = async (credentials: BinanceCredentials): Promise<OpeningBalance> => {
  const client = createBinanceSpotClientFromCredentials(credentials);
  const storedBalance = balanceInSpotAccount(await client.getAccountInformation());
  if (!credentials.testnet) await assertKeyCanTrade(client, 'SPOT');

  return { initialBalance: parseFloat(storedBalance.totalWalletBalance), storedBalance };
};

const ACCOUNT_READER_OF: Record<MarketType, (credentials: BinanceCredentials) => Promise<OpeningBalance>> = {
  FUTURES: readFuturesAccount,
  SPOT: readSpotAccount,
};

export const openBinanceWallet = async (ctx: WalletOwnerContext, wallet: NewBinanceWallet): Promise<OpenedWallet> => {
  const { name, apiKey, walletType, marketType } = wallet;
  const apiSecret = restorePemLineBreaks(wallet.apiSecret);

  try {
    const { initialBalance, storedBalance } = await ACCOUNT_READER_OF[marketType]({ apiKey, apiSecret, testnet: walletType === 'testnet' });

    const walletId = generateEntityId();
    await ctx.db.insert(wallets).values({
      id: walletId,
      userId: ctx.user.id,
      name,
      walletType,
      marketType,
      exchange: 'BINANCE',
      apiKeyEncrypted: encryptApiKey(apiKey),
      apiSecretEncrypted: encryptApiKey(apiSecret),
      initialBalance: initialBalance.toString(),
      currentBalance: initialBalance.toString(),
      ...storedBalance,
      currency: DEFAULT_CURRENCY,
      isActive: true,
    });

    return {
      id: walletId,
      name,
      walletType,
      marketType,
      exchange: 'BINANCE',
      initialBalance: initialBalance.toString(),
      currentBalance: storedBalance?.currentBalance ?? initialBalance.toString(),
      currency: DEFAULT_CURRENCY,
    };
  } catch (error) {
    if (error instanceof TRPCError) throw error;

    throw badRequest(`Failed to connect to Binance ${marketType} ${walletType}: ${serializeError(error)}`, error);
  }
};

export const openBinanceWalletWithKeyOf = async (
  ctx: WalletOwnerContext,
  { source, name, marketType }: { source: Wallet; name: string; marketType: MarketType },
): Promise<OpenedWallet> => {
  const walletType = getWalletType(source);
  if (walletType === 'paper' || source.exchange === 'INTERACTIVE_BROKERS') throw badRequest(ONLY_BINANCE_KEYS_ARE_SHARED);

  const apiKey = decryptApiKey(source.apiKeyEncrypted);
  const walletsOfThatMarket = await ctx.db
    .select({ name: wallets.name, apiKeyEncrypted: wallets.apiKeyEncrypted })
    .from(wallets)
    .where(and(
      eq(wallets.userId, ctx.user.id),
      eq(wallets.walletType, walletType),
      eq(wallets.marketType, marketType),
    ));
  const sameAccount = walletsOfThatMarket.find((wallet) => decryptApiKey(wallet.apiKeyEncrypted) === apiKey);
  if (sameAccount) throw conflict(`The wallet "${sameAccount.name}" already uses this API key for the same market.`);

  return openBinanceWallet(ctx, { name, apiKey, apiSecret: decryptApiKey(source.apiSecretEncrypted), walletType, marketType });
};
