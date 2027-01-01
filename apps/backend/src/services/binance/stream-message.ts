import type { EventEmitter } from 'node:events';

export type StreamMessage = Record<string, unknown>;

export const asStreamMessage = (data: unknown): StreamMessage | null =>
  typeof data === 'object' && data !== null ? data as StreamMessage : null;

const asText = (value: unknown): string | undefined => {
  if (typeof value === 'string') return value;
  return typeof value === 'number' ? String(value) : undefined;
};

export const textIn = (message: StreamMessage, ...names: string[]): string | undefined => {
  for (const name of names) {
    const text = asText(message[name]);
    if (text !== undefined) return text;
  }
  return undefined;
};

export const listenToUntypedEvent = (client: EventEmitter, event: string, listener: (payload: unknown) => void): void => {
  client.on(event, listener);
};
