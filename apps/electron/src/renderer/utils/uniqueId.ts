type RandomSource = Pick<Crypto, 'getRandomValues'> & Partial<Pick<Crypto, 'randomUUID'>>;

export const createUniqueId = (): string => {
  const source: RandomSource = crypto;
  return source.randomUUID?.() ?? Array.from(source.getRandomValues(new Uint32Array(4))).join('-');
};
