import http from 'node:http';
import https from 'node:https';
import net, { Socket, type AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebSocket as WsClient } from 'ws';
import { blockOutsideConnections } from './outside-connections';

const OUTSIDE_HOST = 'exchange.invalid';

const errorOf = (source: { once: (event: 'error', listener: (error: Error) => void) => unknown }): Promise<Error> =>
  new Promise((resolve) => source.once('error', resolve));

const causeOf = (error: Error): Error => (error.cause instanceof Error ? error.cause : error);

const outsideClients: Array<[client: string, port: number, connect: () => Promise<Error>]> = [
  ['fetch', 443, () => fetch(`https://${OUTSIDE_HOST}/`).then(() => new Error('connected'), causeOf)],
  ['http', 80, () => errorOf(http.get(`http://${OUTSIDE_HOST}/`))],
  ['https', 443, () => errorOf(https.get(`https://${OUTSIDE_HOST}/`))],
  ['the ws package', 443, () => errorOf(new WsClient(`wss://${OUTSIDE_HOST}/`))],
  ['a raw socket', 5432, () => errorOf(net.connect(5432, OUTSIDE_HOST))],
];

describe('connections opened by a test', () => {
  let outside: ReturnType<typeof blockOutsideConnections>;

  beforeEach(() => {
    outside = blockOutsideConnections(Socket.prototype);
  });

  afterEach(() => {
    outside.allowAgain();
  });

  it.each(outsideClients)('are refused to an outside host through %s, with the address asked for', async (_client, port, connect) => {
    const error = await connect();

    expect(error.message).toBe(`Blocked a connection from a test to ${OUTSIDE_HOST}:${port}`);
    expect(outside.takeAttempts()).toEqual([`${OUTSIDE_HOST}:${port}`]);
  });

  it('are refused to an outside host through the global WebSocket', async () => {
    const client = new WebSocket(`wss://${OUTSIDE_HOST}/`);

    await new Promise((resolve) => client.addEventListener('error', resolve, { once: true }));

    expect(outside.takeAttempts()).toEqual([`${OUTSIDE_HOST}:443`]);
  });

  it('are let through to a local server', async () => {
    const server = http.createServer((_request, response) => response.end('local'));
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;

    const bodies = await Promise.all(['127.0.0.1', 'localhost'].map(async (host) => (await fetch(`http://${host}:${port}/`)).text()));
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));

    expect(bodies).toEqual(['local', 'local']);
    expect(outside.takeAttempts()).toEqual([]);
  });
});
