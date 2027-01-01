import { useCallback, useEffect, useState } from 'react';

interface EmbeddedDataDir {
  dataDir: string | null;
  openDataDir: () => Promise<void>;
}

export const useEmbeddedDataDir = (): EmbeddedDataDir => {
  const [dataDir, setDataDir] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void window.electron?.app.getDataDir().then((dir) => {
      if (!cancelled) setDataDir(dir);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const openDataDir = useCallback(async () => {
    await window.electron?.app.openDataDir();
  }, []);

  return { dataDir, openDataDir };
};
