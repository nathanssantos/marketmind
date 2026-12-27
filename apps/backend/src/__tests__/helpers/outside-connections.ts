import type { Socket } from 'node:net';

interface ConnectionTarget {
  host?: string;
  port?: number | string;
  path?: string | null;
}

const LOCAL_HOST = /^(localhost|127(\.\d{1,3}){3}|0\.0\.0\.0|::1?|::ffff:127(\.\d{1,3}){3})$/i;

const isTarget = (value: unknown): value is ConnectionTarget => typeof value === 'object' && value !== null;

const targetOf = (args: unknown[]): ConnectionTarget => {
  const [first, second] = Array.isArray(args[0]) ? (args[0] as unknown[]) : args;
  if (isTarget(first)) return first;
  if (typeof first === 'string' && Number.isNaN(Number(first))) return { path: first };
  return { port: Number(first), host: typeof second === 'string' ? second : undefined };
};

const outsideAddressOf = (args: unknown[]): string | null => {
  const { host, port } = targetOf(args);
  return !host || LOCAL_HOST.test(host) ? null : `${host}:${port}`;
};

interface OutsideConnections {
  takeAttempts: () => string[];
  allowAgain: () => void;
}

export const blockOutsideConnections = (prototype: Socket): OutsideConnections => {
  const originalConnect = prototype.connect;
  const attempts: string[] = [];

  const guardedConnect = function (this: Socket, ...args: unknown[]): Socket {
    const address = outsideAddressOf(args);
    if (address) {
      attempts.push(address);
      process.nextTick(() => this.destroy(new Error(`Blocked a connection from a test to ${address}`)));
      return this;
    }
    return Reflect.apply(originalConnect as (...connectArgs: unknown[]) => Socket, this, args);
  };
  prototype.connect = guardedConnect as Socket['connect'];

  return {
    takeAttempts: () => attempts.splice(0),
    allowAgain: () => {
      prototype.connect = originalConnect;
    },
  };
};
