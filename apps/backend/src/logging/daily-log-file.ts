import fs from 'node:fs';
import path from 'node:path';
import { LOG_FILE } from '../constants/logging';

const DAY_MS = 86_400_000;
const DATE_LENGTH = 'YYYY-MM-DD'.length;

interface DailyLogFileOptions {
  dir: string;
  baseName: string;
  maxBytes: number;
  retentionDays: number;
  now?: () => number;
}

const utcDay = (time: number): string => new Date(time).toISOString().slice(0, DATE_LENGTH);

export class DailyLogFile {
  private descriptor: number | null = null;
  private day = '';
  private part = 1;
  private size = 0;
  private reportedFailure = false;
  private readonly now: () => number;

  constructor(private readonly options: DailyLogFileOptions) {
    this.now = options.now ?? Date.now;
  }

  write(line: string): void {
    try {
      const bytes = Buffer.byteLength(line);
      this.prepareFor(bytes);
      if (this.descriptor === null) return;
      fs.writeSync(this.descriptor, line);
      this.size += bytes;
      this.reportedFailure = false;
    } catch (error) {
      this.close();
      if (this.reportedFailure) return;
      this.reportedFailure = true;
      process.stderr.write(`Log file could not be written: ${error instanceof Error ? error.message : String(error)}\n`);
    }
  }

  close(): void {
    if (this.descriptor === null) return;
    const descriptor = this.descriptor;
    this.descriptor = null;
    try {
      fs.closeSync(descriptor);
    } catch {
      return;
    }
  }

  private prepareFor(bytes: number): void {
    const today = utcDay(this.now());
    if (this.descriptor === null || today !== this.day) {
      this.close();
      this.day = today;
      this.part = 1;
      this.open();
      this.removeExpired();
    }
    while (this.size > 0 && this.size + bytes > this.options.maxBytes) {
      this.close();
      this.part += 1;
      this.open();
    }
  }

  private open(): void {
    fs.mkdirSync(this.options.dir, { recursive: true });
    const suffix = this.part === 1 ? '' : `.${this.part}`;
    const file = path.join(this.options.dir, `${this.options.baseName}-${this.day}${suffix}.log`);
    this.descriptor = fs.openSync(file, 'a', LOG_FILE.OWNER_ONLY_MODE);
    this.size = fs.fstatSync(this.descriptor).size;
  }

  private removeExpired(): void {
    const oldestKept = utcDay(this.now() - this.options.retentionDays * DAY_MS);
    const ownFile = new RegExp(`^${this.options.baseName}-(\\d{4}-\\d{2}-\\d{2})(\\.\\d+)?\\.log$`);
    for (const name of fs.readdirSync(this.options.dir)) {
      const day = ownFile.exec(name)?.[1];
      if (day && day < oldestKept) fs.rmSync(path.join(this.options.dir, name), { force: true });
    }
  }
}
