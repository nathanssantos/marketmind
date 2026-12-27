const LONGEST_TIMER_MS = 2 ** 31 - 1;

export const runAt = (deadline: Date, action: () => void): (() => void) => {
  let timer: ReturnType<typeof setTimeout>;

  const wait = (): void => {
    const remainingMs = deadline.getTime() - Date.now();
    timer = remainingMs > LONGEST_TIMER_MS
      ? setTimeout(wait, LONGEST_TIMER_MS)
      : setTimeout(action, Math.max(remainingMs, 0));
  };

  wait();
  return () => clearTimeout(timer);
};
