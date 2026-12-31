export const forEachWithLimit = async <Item>(
  items: readonly Item[],
  limit: number,
  run: (item: Item) => Promise<void>,
): Promise<void> => {
  const pending = items.values();
  const runNext = async (): Promise<void> => {
    for (const item of pending) await run(item);
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, runNext));
};
