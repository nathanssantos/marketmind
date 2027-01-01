export const LOCKED_READ_LIMIT_MS = 5_000;
export const ORDER_REQUEST_LIMIT_MS = 10_000;
export const ORDER_LOOKUP_LIMIT_MS = 3_000;

export const withinTimeLimit = async <T>(call: Promise<T>, limitMs: number): Promise<T> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(`The exchange did not answer within ${limitMs} ms`)), limitMs);
  });
  try {
    return await Promise.race([call, limit]);
  } finally {
    clearTimeout(timer);
  }
};

export const withinReadLimit = <T>(read: Promise<T>): Promise<T> => withinTimeLimit(read, LOCKED_READ_LIMIT_MS);
