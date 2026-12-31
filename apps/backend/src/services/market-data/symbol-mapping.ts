import type { MarketType } from '@marketmind/types';
import { TIME_MS } from '../../constants';
import { KeyedCache } from '../../utils/cache';
import { getAvailableSymbols } from '../binance/binance-exchange-info';
import { AVAILABLE_SYMBOLS_CACHE_MINUTES } from './constants';

const COINGECKO_TO_BINANCE: Record<string, string> = {
  bitcoin: 'BTCUSDT',
  ethereum: 'ETHUSDT',
  binancecoin: 'BNBUSDT',
  solana: 'SOLUSDT',
  ripple: 'XRPUSDT',
  dogecoin: 'DOGEUSDT',
  cardano: 'ADAUSDT',
  avalanche: 'AVAXUSDT',
  tron: 'TRXUSDT',
  chainlink: 'LINKUSDT',
  polkadot: 'DOTUSDT',
  litecoin: 'LTCUSDT',
  'matic-network': 'MATICUSDT',
  shiba: 'SHIBUSDT',
  cosmos: 'ATOMUSDT',
  uniswap: 'UNIUSDT',
  stellar: 'XLMUSDT',
  near: 'NEARUSDT',
  aave: 'AAVEUSDT',
  aptos: 'APTUSDT',
  'internet-computer': 'ICPUSDT',
  'ethereum-classic': 'ETCUSDT',
  filecoin: 'FILUSDT',
  stacks: 'STXUSDT',
  immutable: 'IMXUSDT',
  injective: 'INJUSDT',
  render: 'RNDRUSDT',
  vechain: 'VETUSDT',
  optimism: 'OPUSDT',
  arbitrum: 'ARBUSDT',
  maker: 'MKRUSDT',
  'the-graph': 'GRTUSDT',
  theta: 'THETAUSDT',
  fantom: 'FTMUSDT',
  algorand: 'ALGOUSDT',
  thorchain: 'RUNEUSDT',
  'lido-dao': 'LDOUSDT',
  celestia: 'TIAUSDT',
  sei: 'SEIUSDT',
  sui: 'SUIUSDT',
  pendle: 'PENDLEUSDT',
  jupiter: 'JUPUSDT',
  worldcoin: 'WLDUSDT',
  ondo: 'ONDOUSDT',
  ethena: 'ENAUSDT',
  pyth: 'PYTHUSDT',
  starknet: 'STRKUSDT',
  jasmycoin: 'JASMYUSDT',
  bonk: 'BONKUSDT',
  dogwifhat: 'WIFUSDT',
  floki: 'FLOKIUSDT',
  pepe: 'PEPEUSDT',
  'fetch-ai': 'FETUSDT',
  singularitynet: 'AGIXUSDT',
  ocean: 'OCEANUSDT',
  hedera: 'HBARUSDT',
  'the-sandbox': 'SANDUSDT',
  decentraland: 'MANAUSDT',
  axie: 'AXSUSDT',
  gala: 'GALAUSDT',
  enjin: 'ENJUSDT',
  flow: 'FLOWUSDT',
  mina: 'MINAUSDT',
  kava: 'KAVAUSDT',
  neo: 'NEOUSDT',
  zilliqa: 'ZILUSDT',
  iota: 'IOTAUSDT',
  eos: 'EOSUSDT',
  astar: 'ASTRUSDT',
  conflux: 'CFXUSDT',
  blur: 'BLURUSDT',
  '1inch': '1INCHUSDT',
  curve: 'CRVUSDT',
  compound: 'COMPUSDT',
  synthetix: 'SNXUSDT',
  yearn: 'YFIUSDT',
  pancakeswap: 'CAKEUSDT',
  sushiswap: 'SUSHIUSDT',
  dydx: 'DYDXUSDT',
  gmx: 'GMXUSDT',
  frax: 'FRAXUSDT',
  rocket: 'RPLETHUSDT',
  mask: 'MASKUSDT',
  ankr: 'ANKRUSDT',
  livepeer: 'LPTUSDT',
  bittensor: 'TAOUSDT',
  kaspa: 'KASUSDT',
  'core-dao': 'COREUSDT',
  beam: 'BEAMUSDT',
  oasis: 'ROSEUSDT',
  harmony: 'ONEUSDT',
  celo: 'CELOUSDT',
  qtum: 'QTUMUSDT',
  iost: 'IOSTUSDT',
  ontology: 'ONTUSDT',
  waves: 'WAVESUSDT',
  dash: 'DASHUSDT',
  zcash: 'ZECUSDT',
  decred: 'DCRUSDT',
  ravencoin: 'RVNUSDT',
  horizen: 'ZENUSDT',
  elrond: 'EGLDUSDT',
  tezos: 'XTZUSDT',
};

const availableSymbolsCache = new KeyedCache<Set<string>>(AVAILABLE_SYMBOLS_CACHE_MINUTES * TIME_MS.MINUTE);

const getAvailableSymbolsSet = async (marketType: MarketType): Promise<Set<string>> => {
  const cached = availableSymbolsCache.get(marketType);
  if (cached) return cached;

  const symbols = new Set(await getAvailableSymbols(marketType));
  availableSymbolsCache.set(marketType, symbols);
  return symbols;
};

export const binanceSymbolOf = (baseAsset: string): string => `${baseAsset.toUpperCase()}USDT`;

const binanceSymbolOfId = (coingeckoId: string): string =>
  COINGECKO_TO_BINANCE[coingeckoId.toLowerCase()] ?? binanceSymbolOf(coingeckoId.replace(/-/g, ''));

export const getValidBinanceSymbols = async (
  coins: { id: string; symbol: string }[],
  marketType: MarketType
): Promise<string[]> => {
  const available = await getAvailableSymbolsSet(marketType);
  return coins.flatMap(({ id, symbol }) =>
    [binanceSymbolOfId(id), binanceSymbolOf(symbol)].filter((candidate) => available.has(candidate)).slice(0, 1));
};
