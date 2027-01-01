import path from 'node:path';
import { LOGS_DIR } from '../utils/runtime-dirs';

export const TRADING_ENGINE_LOG_FILE = path.join(LOGS_DIR, 'trading-engine.log');
export const BINANCE_EVENTS_LOG_DIR = path.join(LOGS_DIR, 'binance-events');
