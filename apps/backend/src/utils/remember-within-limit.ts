export const rememberWithinLimit = <T>({ remembered, value, limit }: { remembered: Set<T>; value: T; limit: number }): void => {
  remembered.delete(value);
  remembered.add(value);
  for (const oldest of remembered) {
    if (remembered.size <= limit) return;
    remembered.delete(oldest);
  }
};
