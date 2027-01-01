import { BACKEND_DEFAULT_PORT, findLocalBackendPort, localBackendUrl } from '@marketmind/utils/backend-discovery';

const PROCEDURE_PATH = /^[a-z][\w.]*$/i;
const REPLY_EXCERPT_LENGTH = 200;
const HEALTH_PROCEDURE = 'health.check';

interface TrpcReply {
  result?: { data: unknown };
  error?: { message: string };
}

export interface TrpcHealth {
  ok: boolean;
  status: number;
  baseUrl: string;
}

export interface TrpcClient {
  baseUrl: () => Promise<string>;
  query: (path: string, input?: unknown) => Promise<unknown>;
  mutate: (path: string, input?: unknown) => Promise<unknown>;
  health: () => Promise<TrpcHealth>;
}

const trpcUrlOf = (port: number): string => `${localBackendUrl(port)}/trpc`;

const requestHeaders = (): Record<string, string> => {
  const cookie = process.env.MM_MCP_SESSION_COOKIE;
  return { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) };
};

const parseReply = (path: string, status: number, text: string): TrpcReply => {
  try {
    return JSON.parse(text) as TrpcReply;
  } catch {
    throw new Error(`tRPC ${path}: non-JSON response (${String(status)}): ${text.slice(0, REPLY_EXCERPT_LENGTH)}`);
  }
};

const dataOf = async (path: string, response: Response): Promise<unknown> => {
  const reply = parseReply(path, response.status, await response.text());
  if (reply.error) throw new Error(`tRPC ${path}: ${reply.error.message}`);
  return reply.result?.data;
};

const assertProcedurePath = (path: string): void => {
  if (!PROCEDURE_PATH.test(path)) throw new Error(`invalid tRPC path: ${path}`);
};

export const createTrpcClient = (): TrpcClient => {
  let discoveredUrl: string | null = null;

  const baseUrl = async (): Promise<string> => {
    const configuredUrl = process.env.MM_MCP_TRPC_URL;
    if (configuredUrl) return configuredUrl;
    if (discoveredUrl) return discoveredUrl;
    const port = await findLocalBackendPort();
    if (port === null) return trpcUrlOf(BACKEND_DEFAULT_PORT);
    discoveredUrl = trpcUrlOf(port);
    return discoveredUrl;
  };

  return {
    baseUrl,
    query: async (path, input = {}) => {
      assertProcedurePath(path);
      const search = new URLSearchParams({ input: JSON.stringify(input) }).toString();
      return dataOf(path, await fetch(`${await baseUrl()}/${path}?${search}`, { headers: requestHeaders() }));
    },
    mutate: async (path, input = {}) => {
      assertProcedurePath(path);
      const request = { method: 'POST', headers: requestHeaders(), body: JSON.stringify(input) };
      return dataOf(path, await fetch(`${await baseUrl()}/${path}`, request));
    },
    health: async () => {
      const url = await baseUrl();
      try {
        const response = await fetch(`${url}/${HEALTH_PROCEDURE}`, { headers: requestHeaders() });
        return { ok: response.ok, status: response.status, baseUrl: url };
      } catch {
        return { ok: false, status: 0, baseUrl: url };
      }
    },
  };
};
