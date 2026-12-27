import { Socket } from 'node:net';
import { afterAll, afterEach } from 'vitest';
import { blockOutsideConnections } from './helpers/outside-connections';

const outside = blockOutsideConnections(Socket.prototype);

const failOnOutsideConnections = (): void => {
  const addresses = outside.takeAttempts();
  if (addresses.length > 0) throw new Error(`This test tried to reach the network: ${addresses.join(', ')}`);
};

afterEach(failOnOutsideConnections);
afterAll(failOnOutsideConnections);
