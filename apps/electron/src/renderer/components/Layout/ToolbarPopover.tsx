import { Flex, HStack, Text } from '@chakra-ui/react';
import { Button, Popover, PopoverList, PopoverListHeader } from '@renderer/components/ui';
import { useState, type ReactElement, type ReactNode } from 'react';
import { LuPlus } from 'react-icons/lu';
import { PopoverButton, type TriggerPlacement, type TriggerVariant } from './PopoverButton';

export interface ToolbarPopoverTrigger {
  triggerVariant?: TriggerVariant;
  popoverPlacement?: TriggerPlacement;
}

interface ToolbarPopoverProps extends ToolbarPopoverTrigger {
  icon: ReactNode;
  title: string;
  tooltip: string;
  testId?: string;
  width: string;
  maxH?: string;
  action: ReactNode;
  emptyMessage?: string;
  children: ReactNode;
}

export const ToolbarPopover = ({
  triggerVariant = 'labeled',
  popoverPlacement = 'bottom-start',
  icon,
  title,
  tooltip,
  testId,
  width,
  maxH,
  action,
  emptyMessage,
  children,
}: ToolbarPopoverProps): ReactElement => {
  const [isOpen, setIsOpen] = useState(false);

  return (
    <Popover
      open={isOpen}
      onOpenChange={(e) => setIsOpen(e.open)}
      showArrow={false}
      width={width}
      positioning={{ placement: popoverPlacement, offset: { mainAxis: 8 } }}
      trigger={
        <Flex>
          <PopoverButton
            variant={triggerVariant}
            placement={popoverPlacement}
            icon={icon}
            title={title}
            tooltip={tooltip}
            isOpen={isOpen}
            testId={testId}
          />
        </Flex>
      }
    >
      <PopoverList p={2} maxH={maxH}>
        <PopoverListHeader title={title} action={action} />
        {emptyMessage ? (
          <Text fontSize="xs" color="fg.muted" py={2} textAlign="center">
            {emptyMessage}
          </Text>
        ) : children}
      </PopoverList>
    </Popover>
  );
};

export const EnabledCount = ({ enabled, total }: { enabled: number; total: number }): ReactElement => (
  <Text fontSize="xs" color="fg.muted">
    {enabled}/{total}
  </Text>
);

interface EnabledCountWithNewProps {
  enabled: number;
  total: number;
  newLabel: string;
  onNew: () => void;
}

export const EnabledCountWithNew = ({ enabled, total, newLabel, onNew }: EnabledCountWithNewProps): ReactElement => (
  <HStack gap={2}>
    <EnabledCount enabled={enabled} total={total} />
    <Button size="2xs" variant="outline" color="fg.muted" onClick={onNew}>
      <LuPlus />
      {newLabel}
    </Button>
  </HStack>
);
