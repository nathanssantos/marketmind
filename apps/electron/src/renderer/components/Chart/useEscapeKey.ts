import { useEffect } from 'react';
import { useLatestRef } from '@renderer/hooks/useLatestRef';

export const useEscapeKey = (onEscape: () => void): void => {
  const onEscapeRef = useLatestRef(onEscape);

  useEffect(() => {
    const handleKeyDown = ({ key }: KeyboardEvent): void => {
      if (key === 'Escape') onEscapeRef.current();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onEscapeRef]);
};
