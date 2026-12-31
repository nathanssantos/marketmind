import { colorize, type ColorName } from '@marketmind/logger';
import { TIME_MS } from '@marketmind/types';
import { CONSOLE_LOG } from '../constants/logging';

export type LogRecord = Record<string, unknown> & { level: string; time: number; msg?: string };

interface RepeatedMessage {
  text: string;
  level: string;
  windowIndex: number;
  windowEndsAt: number;
  hidden: number;
}

interface ConsoleLogOptions {
  write: (line: string) => void;
  useColors: boolean;
  now?: () => number;
}

const LEVEL_COLORS: Record<string, ColorName> = {
  debug: 'gray',
  info: 'green',
  warn: 'yellow',
  error: 'red',
  fatal: 'red',
};

const RECORD_KEYS = new Set(['level', 'time', 'pid', 'hostname', 'msg', 'name', 'service', 'error', 'err', 'stack', 'event', 'timestamp', 'userAgent']);
const PROBLEM_LEVELS = new Set(['warn', 'error', 'fatal']);
const VOLATILE_KEY =
  /(Ms|Count|[pP]rice|^attempts?|^retries|^count|^total|^elapsed|^duration|^age|^latency|^offset|^delay|[pP]nl|[pP]ercent)$/;
const DURATION = /(?<!\d)\d+(\.\d+)?\s?ms\b/g;
const DATABASE_QUERY = /(Failed query: \w+)\b[\s\S]*/;
const LEVEL_WIDTH = 5;

const oneLine = (text: string, maxLength: number): string => {
  const flat = text.replace(DATABASE_QUERY, '$1 (full query in the log file)').replace(/\s+/g, ' ').trim();
  return flat.length <= maxLength ? flat : `${flat.slice(0, maxLength)}…`;
};

const textOf = (value: unknown): string | null => (typeof value === 'string' && value.length > 0 ? value : null);

const isScalar = (value: unknown): value is string | number | boolean =>
  typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean';

const describeError = (error: unknown): string => {
  if (isScalar(error)) return String(error);
  if (typeof error !== 'object' || error === null) return '';
  const fields = error as Record<string, unknown>;
  const message = textOf(fields['message']) ?? textOf(fields['msg']) ?? '';
  const cause = fields['cause'] === undefined ? '' : describeError(fields['cause']);
  const text = [cause, message].filter(Boolean).join(' | ') || (textOf(fields['type']) ?? 'Unknown error');
  const code = fields['code'];
  const isCodeMissing = (typeof code === 'string' || typeof code === 'number') && !text.includes(String(code));
  return isCodeMissing ? `${text} (${String(code)})` : text;
};

const flattenField = ([key, value]: [string, unknown]): [string, unknown][] => {
  if (Array.isArray(value)) return [[key, value.map((item) => (isScalar(item) ? item : JSON.stringify(item))).join(',')]];
  if (typeof value !== 'object' || value === null) return [[key, value]];
  return Object.entries(value).map(([innerKey, item]) => [`${key}.${innerKey}`, isScalar(item) ? item : JSON.stringify(item)]);
};

const scalarFields = (record: LogRecord): [string, string][] =>
  Object.entries(record)
    .filter(([key]) => !RECORD_KEYS.has(key))
    .flatMap(flattenField)
    .filter(([, value]) => isScalar(value) && value !== '')
    .map(([key, value]) => [key, String(value)]);

const clockOf = (time: number): string => new Date(time).toLocaleTimeString('en-GB', { hour12: false });

const minutesOf = (ms: number): number => Math.max(1, Math.round(ms / TIME_MS.MINUTE));

export class ConsoleLog {
  private readonly repeated = new Map<string, RepeatedMessage>();
  private readonly now: () => number;

  constructor(private readonly options: ConsoleLogOptions) {
    this.now = options.now ?? Date.now;
  }

  print(record: LogRecord): void {
    const errorText = oneLine(describeError(record['error'] ?? record['err']), CONSOLE_LOG.MAX_ERROR_LENGTH);
    const fields = scalarFields(record);
    const headline = [oneLine(record.msg ?? '', CONSOLE_LOG.MAX_ERROR_LENGTH), errorText].filter(Boolean).join(': ');
    const now = this.now();
    const key = this.keyOf(record.level, headline, fields);
    const known = this.repeated.get(key);

    if (known && now < known.windowEndsAt) {
      known.hidden += 1;
      return;
    }

    const windowIndex = known ? Math.min(known.windowIndex + 1, CONSOLE_LOG.REPEAT_WINDOWS_MS.length - 1) : 0;
    const note = known && known.hidden > 0 ? ` (${known.hidden} more like this since the last line)` : '';
    const text = `${headline}${this.paint(this.describeFields(fields), 'dim')}`;
    this.remember(key, { text, level: record.level, windowIndex, windowEndsAt: now + this.windowOf(windowIndex), hidden: 0 });
    this.writeLine(record.time, record.level, `${text}${note}`);
  }

  flushFinished(): void {
    const now = this.now();
    for (const [key, message] of this.repeated) {
      const windowMs = this.windowOf(message.windowIndex);
      if (now < message.windowEndsAt) continue;
      if (message.hidden > 0) {
        this.writeLine(now, message.level, `${message.text} (${message.hidden} more in ${minutesOf(windowMs)} min)`);
        message.hidden = 0;
        message.windowIndex = Math.min(message.windowIndex + 1, CONSOLE_LOG.REPEAT_WINDOWS_MS.length - 1);
        message.windowEndsAt = now + this.windowOf(message.windowIndex);
        continue;
      }
      this.repeated.delete(key);
    }
  }

  private keyOf(level: string, headline: string, fields: [string, string][]): string {
    const identity = PROBLEM_LEVELS.has(level) ? fields.filter(([key]) => !VOLATILE_KEY.test(key)) : fields;
    return JSON.stringify([level, headline.replace(DURATION, '#'), identity]);
  }

  private windowOf(index: number): number {
    return CONSOLE_LOG.REPEAT_WINDOWS_MS[index] ?? CONSOLE_LOG.REPEAT_WINDOWS_MS[0];
  }

  private remember(key: string, message: RepeatedMessage): void {
    this.repeated.delete(key);
    this.repeated.set(key, message);
    if (this.repeated.size <= CONSOLE_LOG.MAX_TRACKED_MESSAGES) return;
    const oldest = this.repeated.keys().next().value;
    if (oldest !== undefined) this.repeated.delete(oldest);
  }

  private describeFields(fields: [string, string][]): string {
    if (fields.length === 0) return '';
    const described = fields.map(([key, value]) => `${key}=${oneLine(value, CONSOLE_LOG.MAX_FIELD_LENGTH)}`).join(' ');
    return ` ${oneLine(described, CONSOLE_LOG.MAX_FIELDS_LENGTH)}`;
  }

  private writeLine(time: number, level: string, text: string): void {
    const label = level.toUpperCase().padEnd(LEVEL_WIDTH);
    this.options.write(`${this.paint(clockOf(time), 'gray')} ${this.paint(label, LEVEL_COLORS[level] ?? 'gray')} ${text}\n`);
  }

  private paint(text: string, color: ColorName): string {
    return this.options.useColors && text ? colorize(text, color) : text;
  }
}
