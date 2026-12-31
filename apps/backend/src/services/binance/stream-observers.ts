import { logger, serializeError } from '../../logging/logger';

type Observer<Update> = (update: Update) => void;

export class StreamObservers<Update> {
  private readonly observers: Observer<Update>[] = [];

  constructor(private readonly failureMessage: string) {}

  add(observer: Observer<Update>): () => void {
    this.observers.push(observer);
    return () => {
      const index = this.observers.indexOf(observer);
      if (index >= 0) this.observers.splice(index, 1);
    };
  }

  notify(update: Update): void {
    for (const observer of this.observers) {
      try {
        observer(update);
      } catch (error) {
        logger.warn({ error: serializeError(error) }, this.failureMessage);
      }
    }
  }
}
