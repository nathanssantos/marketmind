type ReleaseFn = () => void;

class WalletLockService {
  private locks = new Map<string, Promise<void>>();

  async acquire(walletId: string): Promise<ReleaseFn> {
    while (this.locks.has(walletId)) {
      await this.locks.get(walletId);
    }

    let release: ReleaseFn = () => undefined;
    const lockPromise = new Promise<void>((resolve) => {
      release = resolve;
    });

    this.locks.set(walletId, lockPromise);

    return () => {
      this.locks.delete(walletId);
      release();
    };
  }

  isLocked(walletId: string): boolean {
    return this.locks.has(walletId);
  }
}

export const walletLockService = new WalletLockService();
