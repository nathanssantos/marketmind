import { Box } from '@chakra-ui/react';
import type { ReactNode } from 'react';

type RecordRowTone = 'surface' | 'muted' | 'panel' | 'transparent';

const TONE_BACKGROUND: Record<RecordRowTone, string | undefined> = {
  surface: 'bg.surface',
  muted: 'bg.muted',
  panel: 'bg.panel',
  transparent: undefined,
};

interface RecordRowProps {
  children: ReactNode;
  density?: 'compact' | 'card';
  tone?: RecordRowTone;
  onClick?: () => void;
  'data-testid'?: string;
}

export const RecordRow = ({
  children,
  density = 'compact',
  tone = 'surface',
  onClick,
  'data-testid': dataTestId,
}: RecordRowProps) => {
  const interactive = onClick != null;
  const padding = density === 'card' ? { p: 3 } : { px: 2.5, py: 2 };
  return (
    <Box
      {...padding}
      borderWidth="1px"
      borderColor="border"
      borderRadius="md"
      bg={TONE_BACKGROUND[tone]}
      cursor={interactive ? 'pointer' : undefined}
      _hover={interactive ? { bg: 'bg.subtle' } : undefined}
      onClick={onClick}
      data-testid={dataTestId}
    >
      {children}
    </Box>
  );
};
