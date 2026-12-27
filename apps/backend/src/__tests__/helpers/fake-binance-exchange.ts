import { vi } from 'vitest';

interface ClientOptions {
  testnet?: boolean;
}

export interface BinanceRejection {
  code: number;
  message: string;
}

interface FakeBinanceState {
  keyRejection: BinanceRejection | Error | null;
  publicRejection: BinanceRejection | Error | null;
  keyPermissions: Record<string, unknown>;
  futuresAccountSettings: Record<string, unknown>;
  futuresUsdtMarginBalance: string;
  spotUsdtFree: string;
  signedRequests: string[];
}

const SERVER_TIME = 1_766_700_000_000;

const KEY_PERMISSIONS_MISSING_ON_TESTNET: BinanceRejection = {
  code: -5000,
  message: 'Path /sapi/v1/account/apiRestrictions, Method GET is invalid',
};

const freshState = (): FakeBinanceState => ({
  keyRejection: null,
  publicRejection: null,
  keyPermissions: { enableReading: true, enableFutures: true },
  futuresAccountSettings: { canTrade: true, dualSidePosition: false, multiAssetsMargin: false },
  futuresUsdtMarginBalance: '1500.5',
  spotUsdtFree: '320.25',
  signedRequests: [],
});

let state = freshState();

const answerSignedRequest = <T>(endpoint: string, body: T): T => {
  state.signedRequests.push(endpoint);
  if (state.keyRejection) throw state.keyRejection;
  return body;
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
    return answerSignedRequest(`${this.options.testnet ? 'spot-testnet' : 'spot-live'}/api/v3/account`, {
      balances: [{ asset: 'USDT', free: state.spotUsdtFree }],
    });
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
});
