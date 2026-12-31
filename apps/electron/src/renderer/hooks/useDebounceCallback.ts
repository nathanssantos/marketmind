import { useCallback, useEffect, useRef } from 'react';
import { useLatestRef } from './useLatestRef';

export const useDebounceCallback = <Args extends unknown[]>(
  callback: (...args: Args) => void,
  delay: number,
): ((...args: Args) => void) => {
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const callbackRef = useLatestRef(callback);

  useEffect(() => () => clearTimeout(timeoutRef.current), []);

  return useCallback((...args: Args): void => {
    clearTimeout(timeoutRef.current);
    timeoutRef.current = setTimeout(() => callbackRef.current(...args), delay);
  }, [delay, callbackRef]);
};
