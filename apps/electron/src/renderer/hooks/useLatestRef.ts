import type { RefObject } from 'react';
import { useLayoutEffect, useRef } from 'react';

export const useLatestRef = <Value>(value: Value): RefObject<Value> => {
  const latestRef = useRef(value);
  useLayoutEffect(() => {
    latestRef.current = value;
  }, [value]);
  return latestRef;
};
