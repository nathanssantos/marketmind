import type { CreateFastifyContextOptions } from '@trpc/server/adapters/fastify';
import { db, type DatabaseType } from '../db/client';
import type { User } from '../db/schema';
import { validateSession, type Session } from '../services/account/auth';
import type { WebSocketService } from '../services/websocket';

interface RequestWithCookies {
  cookies?: Record<string, string>;
}

export interface Context {
  db: DatabaseType;
  req: CreateFastifyContextOptions['req'];
  res: CreateFastifyContextOptions['res'];
  sessionId: string | undefined;
  user: User | null;
  session: Session | null;
  websocket: WebSocketService | null;
}

let websocketService: WebSocketService | null = null;

export const setWebSocketService = (ws: WebSocketService): void => {
  websocketService = ws;
};

export const createContext = async ({ req, res }: CreateFastifyContextOptions): Promise<Context> => {
  const sessionId = (req as RequestWithCookies).cookies?.['session'];

  if (!sessionId) {
    return {
      db,
      req,
      res,
      sessionId: undefined,
      user: null,
      session: null,
      websocket: websocketService,
    };
  }

  const result = await validateSession(sessionId);

  return {
    db,
    req,
    res,
    sessionId,
    user: result?.user ?? null,
    session: result?.session ?? null,
    websocket: websocketService,
  };
};
