import { defineRecipe } from '@chakra-ui/react';

export const badgeRecipe = defineRecipe({
  base: { borderRadius: 'sm', fontWeight: 'medium', display: 'inline-flex', alignItems: 'center' },
  variants: {
    size: {
      xs: { textStyle: '2xs', px: '2', minH: '5', gap: '1' },
      sm: { textStyle: 'xs', px: '2.5', minH: '6', gap: '1.5' },
      md: { textStyle: 'sm', px: '3', minH: '7', gap: '1.5' },
      lg: { textStyle: 'sm', px: '3.5', minH: '8', gap: '2' },
    },
  },
  defaultVariants: { size: 'sm' },
});
