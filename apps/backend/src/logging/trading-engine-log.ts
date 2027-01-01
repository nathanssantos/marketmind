import fs from 'node:fs';
import path from 'node:path';
import { TRADING_ENGINE_LOG_FILE } from './log-config';

let stream: fs.WriteStream | null = null;

const openStream = (): fs.WriteStream => {
  fs.mkdirSync(path.dirname(TRADING_ENGINE_LOG_FILE), { recursive: true });
  const opened = fs.createWriteStream(TRADING_ENGINE_LOG_FILE, { flags: 'a' });
  opened.on('error', () => {
    if (stream === opened) stream = null;
  });
  return opened;
};

export const appendToTradingEngineLog = (content: string): void => {
  stream ??= openStream();
  stream.write(content);
};
