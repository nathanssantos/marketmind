import { useCallback, useEffect, useRef, useState } from 'react';
import { useSignedInUiPreferences } from '../../hooks/useSignedInUiPreferences';
import { trpc } from '../../utils/trpc';
import { exposeColorModeForE2E } from '../../utils/e2eBridge';
import { ColorModeContext, type ColorMode, type ColorModeContextValue } from './color-mode-context';

const COLOR_MODE_KEY = 'colorMode';
const COLOR_MODE_STORAGE_KEY = 'chakra-ui-color-mode';
const DEFAULT_COLOR_MODE: ColorMode = 'dark';

const isColorMode = (value: unknown): value is ColorMode => value === 'light' || value === 'dark';

const readStoredColorMode = (): ColorMode | null => {
  try {
    const stored = localStorage.getItem(COLOR_MODE_STORAGE_KEY);
    return isColorMode(stored) ? stored : null;
  } catch {
    return null;
  }
};

const storeColorMode = (colorMode: ColorMode): void => {
  try {
    localStorage.setItem(COLOR_MODE_STORAGE_KEY, colorMode);
  } catch (error) {
    console.warn('[ColorMode] The colour mode was not stored', error);
  }
};

const getInitialColorModeFromDocument = (): ColorMode => {
  if (typeof window === 'undefined') return DEFAULT_COLOR_MODE;
  const root = document.documentElement;
  if (root.classList.contains('light')) return 'light';
  if (root.classList.contains('dark')) return 'dark';
  return readStoredColorMode() ?? DEFAULT_COLOR_MODE;
};

interface ColorModeProviderProps {
  children: React.ReactNode;
}

export const ColorModeProvider = ({ children }: ColorModeProviderProps) => {
  const [colorMode, setColorModeState] = useState<ColorMode>(getInitialColorModeFromDocument);
  const [mounted, setMounted] = useState(false);
  const isHydratedRef = useRef(false);
  const utils = trpc.useUtils();

  const { isAuthenticated, preferences } = useSignedInUiPreferences();

  const setMutation = trpc.preferences.set.useMutation({
    onSuccess: () => {
      void utils.preferences.getByCategory.invalidate({ category: 'ui' });
    },
  });

  useEffect(() => {
    if (preferences && !isHydratedRef.current) {
      const storedMode = preferences[COLOR_MODE_KEY];
      if (isColorMode(storedMode)) setColorModeState(storedMode);
      isHydratedRef.current = true;
    }
  }, [preferences]);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (!mounted) return;

    const root = document.documentElement;
    root.classList.remove('light', 'dark');
    root.classList.add(colorMode);
    root.style.colorScheme = colorMode;
    root.setAttribute('data-theme', colorMode);
  }, [colorMode, mounted]);

  const setColorModeAndSync = useCallback((newMode: ColorMode) => {
    setColorModeState(newMode);
    storeColorMode(newMode);
    if (isAuthenticated) {
      setMutation.mutate({
        category: 'ui',
        key: COLOR_MODE_KEY,
        value: newMode,
      });
    }
  }, [isAuthenticated, setMutation]);

  const toggleColorMode = useCallback(() => {
    const newMode = colorMode === 'light' ? 'dark' : 'light';
    setColorModeAndSync(newMode);
  }, [colorMode, setColorModeAndSync]);

  const setColorMode = useCallback((mode: ColorMode) => {
    setColorModeAndSync(mode);
  }, [setColorModeAndSync]);

  useEffect(() => {
    exposeColorModeForE2E(setColorMode);
  }, [setColorMode]);

  const value: ColorModeContextValue = {
    colorMode,
    toggleColorMode,
    setColorMode,
  };

  return (
    <ColorModeContext.Provider value={value}>
      {children}
    </ColorModeContext.Provider>
  );
};
