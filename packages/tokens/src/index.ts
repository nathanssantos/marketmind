import { createSystem, defaultConfig, defineConfig } from '@chakra-ui/react';
import { badgeRecipe } from './recipes';
import { semanticTokenColors } from './semanticTokens';

const { fg, border, ...otherColors } = semanticTokenColors;

const config = defineConfig({
  theme: {
    recipes: {
      badge: badgeRecipe,
    },
    semanticTokens: {
      colors: { ...otherColors, fg: { DEFAULT: fg }, border: { DEFAULT: border } },
    },
  },
  globalCss: {
    body: {
      bg: 'bg.panel',
      color: 'fg',
      userSelect: 'text',
    },
    '.recharts-wrapper, .recharts-surface, .recharts-wrapper *:focus, .recharts-surface:focus': {
      outline: 'none',
    },
    '[data-scope="dialog"][data-part="backdrop"], [data-scope="drawer"][data-part="backdrop"]': {
      backdropFilter: 'blur(8px)',
    },
  },
});

export const system = createSystem(defaultConfig, config);

export * from './tokens';
export * from './semanticTokens';
export * from './colorResolvers';
export * from './chartIndicatorTokens';
