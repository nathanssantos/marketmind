import { useState } from 'react';

export const useOnChange = (values: readonly unknown[], adjustState: () => void): void => {
  const [previous, setPrevious] = useState(values);
  if (values.every((value, index) => Object.is(value, previous[index]))) return;
  setPrevious(values);
  adjustState();
};
