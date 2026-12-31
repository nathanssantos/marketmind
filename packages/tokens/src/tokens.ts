export const MM = {
  spacing: {
    section: { gap: 4 },
    row: { gap: 2.5 },
    inline: { gap: 1.5 },
    sectionPadding: 2.5,
    calloutCompact: { px: 2.5, py: 1.5 },
    callout: { px: 3, py: 2.5 },
  },

  font: {
    pageTitle: { size: 'lg' as const, weight: 'bold' as const },
    sectionTitle: { size: 'sm' as const, weight: 'semibold' as const },
    subsection: { size: '2xs' as const, weight: 'bold' as const },
    body: { size: 'xs' as const, weight: 'normal' as const },
    hint: { size: '2xs' as const, weight: 'normal' as const },
  },

  lineHeight: {
    title: 1.2,
    body: 1.45,
    hint: 1.4,
  },

  buttonSize: {
    nav: '2xs' as const,
  },

  spinner: {
    panel: { size: 'md' as const, py: 6 },
  },

  borderRadius: {
    card: 'md' as const,
  },

  dialog: {
    size: {
      sm: { maxW: '400px' },
      md: { maxW: '560px' },
      lg: { maxW: '840px' },
      xl: { maxW: '1100px', w: '90vw' },
      full: { maxW: '100vw', w: '100vw' },
    },
    bodyPadding: 4,
    headerPadding: { x: 4, top: 4, bottom: 3 },
    footerPadding: { x: 4, y: 3 },
    sectionGap: 4,
  },

  typography: {
    dialogTitle: { fontSize: 'md' as const, fontWeight: 'semibold' as const, lineHeight: 'short' as const },
    dialogDescription: { fontSize: 'xs' as const, color: 'fg.muted', lineHeight: 'tall' as const },
    sectionTitle: { fontSize: 'sm' as const, fontWeight: 'semibold' as const },
    sectionDescription: { fontSize: '2xs' as const, color: 'fg.muted', lineHeight: 'tall' as const },
  },
} as const;

