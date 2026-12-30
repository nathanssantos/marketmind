import { vi } from 'vitest';

interface ClientOptions {
  api_key?: string;
  testnet?: boolean;
}

export interface BinanceRejection {
  code: number;
  message: string;
}

export interface FakeFuturesPosition {
  symbol: string;
  positionAmt: string;
  entryPrice: string;
}

export interface FakeFuturesOrder {
  symbol: string;
  side: 'BUY' | 'SELL';
  type: string;
  quantity: number;
  reduceOnly: boolean;
}

interface NewFuturesOrderRequest {
  symbol: string;
  side: 'BUY' | 'SELL';
  type: string;
  quantity: number;
  reduceOnly?: 'true' | 'false';
}

interface FakeBinanceState {
  keyRejection: BinanceRejection | Error | null;
  publicRejection: BinanceRejection | Error | null;
  isSilent: boolean;
  keyPermissions: Record<string, unknown>;
  futuresAccountSettings: Record<string, unknown>;
  futuresUsdtMarginBalance: string;
  spotUsdtFree: string;
  signedRequests: string[];
  openUserDataStreams: string[];
  futuresPositions: FakeFuturesPosition[];
  futuresOrders: FakeFuturesOrder[];
}

const SERVER_TIME = 1_766_700_000_000;

const KEY_PERMISSIONS_MISSING_ON_TESTNET: BinanceRejection = {
  code: -5000,
  message: 'Path /sapi/v1/account/apiRestrictions, Method GET is invalid',
};

const freshState = (): FakeBinanceState => ({
  keyRejection: null,
  publicRejection: null,
  isSilent: false,
  keyPermissions: { enableReading: true, enableFutures: true },
  futuresAccountSettings: { canTrade: true, dualSidePosition: false, multiAssetsMargin: false },
  futuresUsdtMarginBalance: '1500.5',
  spotUsdtFree: '320.25',
  signedRequests: [],
  openUserDataStreams: [],
  futuresPositions: [],
  futuresOrders: [],
});

let state = freshState();

const answerSignedRequest = <T>(endpoint: string, body: T): T | Promise<T> => {
  state.signedRequests.push(endpoint);
  if (state.isSilent) return new Promise<T>(() => undefined);
  if (state.keyRejection) throw state.keyRejection;
  return body;
};

const FIRST_FUTURES_ORDER_ID = 5_000_000_001;

const signedAmount = (position: FakeFuturesPosition): number => parseFloat(position.positionAmt);

const positionRow = (position: FakeFuturesPosition): Record<string, unknown> => ({
  symbol: position.symbol,
  positionSide: 'BOTH',
  positionAmt: position.positionAmt,
  entryPrice: position.entryPrice,
  breakEvenPrice: position.entryPrice,
  markPrice: position.entryPrice,
  unRealizedProfit: '0',
  liquidationPrice: '0',
  isolatedMargin: '0',
  notional: String(signedAmount(position) * parseFloat(position.entryPrice)),
  isolatedWallet: '0',
  updateTime: SERVER_TIME,
});

const fillFuturesMarketOrder = (request: NewFuturesOrderRequest): Record<string, unknown> => {
  const order: FakeFuturesOrder = {
    symbol: request.symbol,
    side: request.side,
    type: request.type,
    quantity: request.quantity,
    reduceOnly: request.reduceOnly === 'true',
  };
  state.futuresOrders = [...state.futuresOrders, order];
  const signedQuantity = order.side === 'BUY' ? order.quantity : -order.quantity;
  state.futuresPositions = state.futuresPositions
    .map((position) =>
      position.symbol === order.symbol
        ? { ...position, positionAmt: String(signedAmount(position) + signedQuantity) }
        : position,
    )
    .filter((position) => signedAmount(position) !== 0);
  return {
    orderId: FIRST_FUTURES_ORDER_ID + state.futuresOrders.length,
    symbol: order.symbol,
    status: 'FILLED',
    side: order.side,
    type: order.type,
    origQty: String(order.quantity),
    executedQty: String(order.quantity),
    reduceOnly: order.reduceOnly,
    updateTime: SERVER_TIME,
  };
};

const answerPublicRequest = <T>(body: T): T => {
  if (state.publicRejection) throw state.publicRejection;
  return body;
};

class FakeUsdmClient {
  constructor(private readonly options: ClientOptions = {}) {}

  setTimeOffset(): void {}

  getTimeOffset(): number {
    return 0;
  }

  async getServerTime(): Promise<number> {
    return answerPublicRequest(SERVER_TIME);
  }

  async getFuturesAccountConfig(): Promise<Record<string, unknown>> {
    return answerSignedRequest(`${this.host()}/fapi/v1/accountConfig`, state.futuresAccountSettings);
  }

  async getAccountInformationV3(): Promise<{ assets: Array<{ asset: string; marginBalance: string }> }> {
    return answerSignedRequest(`${this.host()}/fapi/v3/account`, {
      assets: [{ asset: 'USDT', marginBalance: state.futuresUsdtMarginBalance }],
    });
  }

  async getCurrentPositionMode(): Promise<{ dualSidePosition: unknown }> {
    return answerSignedRequest(`${this.host()}/fapi/v1/positionSide/dual`, {
      dualSidePosition: state.futuresAccountSettings['dualSidePosition'],
    });
  }

  async getPositionsV3(): Promise<Array<Record<string, unknown>>> {
    return answerSignedRequest(`${this.host()}/fapi/v3/positionRisk`, state.futuresPositions.map(positionRow));
  }

  async submitNewOrder(request: NewFuturesOrderRequest): Promise<Record<string, unknown>> {
    return answerSignedRequest(`${this.host()}/fapi/v1/order`, fillFuturesMarketOrder(request));
  }

  async setLeverage(): Promise<Record<string, never>> {
    return answerSignedRequest(`${this.host()}/fapi/v1/leverage`, {});
  }

  async setMarginType(): Promise<Record<string, never>> {
    return answerSignedRequest(`${this.host()}/fapi/v1/marginType`, {});
  }

  async getFuturesSymbolConfig(): Promise<unknown[]> {
    return answerSignedRequest(`${this.host()}/fapi/v1/symbolConfig`, []);
  }

  async getIncomeHistory(): Promise<unknown[]> {
    return answerSignedRequest(`${this.host()}/fapi/v1/income`, []);
  }

  private host(): string {
    return this.options.testnet ? 'futures-testnet' : 'futures-live';
  }
}

class FakeMainClient {
  constructor(private readonly options: ClientOptions = {}) {}

  setTimeOffset(): void {}

  getTimeOffset(): number {
    return 0;
  }

  async testConnectivity(): Promise<Record<string, never>> {
    return answerPublicRequest({});
  }

  async getServerTime(): Promise<number> {
    return answerPublicRequest(SERVER_TIME);
  }

  async getApiKeyPermissions(): Promise<Record<string, unknown>> {
    if (this.options.testnet) throw KEY_PERMISSIONS_MISSING_ON_TESTNET;
    return answerSignedRequest('spot-live/sapi/v1/account/apiRestrictions', state.keyPermissions);
  }

  async getAccountInformation(): Promise<{ balances: Array<{ asset: string; free: string }> }> {
    return answerSignedRequest(`${this.host()}/api/v3/account`, {
      balances: [{ asset: 'USDT', free: state.spotUsdtFree }],
    });
  }

  async getSpotUserDataListenKey(): Promise<{ listenKey: string }> {
    return answerSignedRequest(`${this.host()}/api/v3/userDataStream`, {
      listenKey: `listen-key-of-${this.options.api_key}`,
    });
  }

  async keepAliveSpotUserDataListenKey(): Promise<Record<string, never>> {
    return answerSignedRequest(`${this.host()}/api/v3/userDataStream/keepalive`, {});
  }

  private host(): string {
    return this.options.testnet ? 'spot-testnet' : 'spot-live';
  }
}

class FakeWebsocketClient {
  private readonly ownStreams: string[] = [];

  constructor(private readonly options: ClientOptions = {}) {}

  on(): this {
    return this;
  }

  async subscribeUsdFuturesUserDataStream(): Promise<Record<string, never>> {
    this.open(`${this.options.testnet ? 'futures-testnet' : 'futures-live'}:${this.options.api_key}`);
    return {};
  }

  async subscribeSpotUserDataStreamWithListenKey(_wsKey: string, listenKey: string): Promise<Record<string, never>> {
    this.open(`spot:${listenKey}`);
    return {};
  }

  closeAll(): void {
    state.openUserDataStreams = state.openUserDataStreams.filter((stream) => !this.ownStreams.includes(stream));
    this.ownStreams.length = 0;
  }

  private open(stream: string): void {
    this.ownStreams.push(stream);
    state.openUserDataStreams.push(stream);
  }
}

export const fakeBinance = {
  SERVER_TIME,
  get state(): FakeBinanceState {
    return state;
  },
  reset: (): void => {
    state = freshState();
  },
};

export const binanceSdkWithFakeClients = async (): Promise<Record<string, unknown>> => ({
  ...(await vi.importActual<typeof import('binance')>('binance')),
  USDMClient: FakeUsdmClient,
  MainClient: FakeMainClient,
  WebsocketClient: FakeWebsocketClient,
});
