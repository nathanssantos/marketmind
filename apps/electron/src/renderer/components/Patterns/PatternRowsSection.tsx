import { Flex, Stack, Text } from '@chakra-ui/react';
import { Button, IconButton } from '@renderer/components/ui';
import type { ReactElement, ReactNode } from 'react';
import { LuPlus, LuTrash2 } from 'react-icons/lu';

interface PatternRowsSectionProps {
  title: string;
  addLabel: string;
  onAdd: () => void;
  children: ReactNode;
}

export const PatternRowsSection = ({ title, addLabel, onAdd, children }: PatternRowsSectionProps): ReactElement => (
  <Stack gap={2}>
    <Flex justify="space-between" align="center">
      <Text fontSize="sm" fontWeight="semibold">{title}</Text>
      <Button size="2xs" variant="outline" onClick={onAdd}>
        <LuPlus />
        {addLabel}
      </Button>
    </Flex>
    {children}
  </Stack>
);

interface RemoveRowButtonProps {
  label: string;
  onRemove: () => void;
}

export const RemoveRowButton = ({ label, onRemove }: RemoveRowButtonProps): ReactElement => (
  <IconButton aria-label={label} size="2xs" variant="ghost" colorPalette="red" onClick={onRemove}>
    <LuTrash2 />
  </IconButton>
);
