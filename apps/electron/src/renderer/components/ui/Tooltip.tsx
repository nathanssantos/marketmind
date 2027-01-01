import { useColorMode } from './useColorMode';
import { Portal, Tooltip } from '@chakra-ui/react';
import type { CSSProperties } from 'react';
import { memo, useState, type ReactElement, type ReactNode } from 'react';

interface TooltipWrapperProps {
  label: string;
  children: ReactNode;
  placement?: 'top' | 'bottom' | 'left' | 'right';
  isDisabled?: boolean;
  showArrow?: boolean;
}

interface PointTooltipProps {
  label: string;
  anchor: { x: number; y: number; width: number; height: number };
}

const TooltipBubble = ({ label, showArrow = false }: Pick<TooltipWrapperProps, 'label' | 'showArrow'>): ReactElement => {
  const { colorMode } = useColorMode();
  const color = colorMode === 'dark' ? 'gray.800' : 'gray.700';

  return (
    <Portal>
      <Tooltip.Positioner zIndex={9999}>
        <Tooltip.Content
          bg={color}
          color="white"
          px={3}
          py={2}
          borderRadius="md"
          fontSize="sm"
          fontWeight="medium"
          boxShadow="lg"
          style={{ '--tooltip-bg': `var(--chakra-colors-${color.replace('.', '-')})` } as CSSProperties}
        >
          {showArrow && (
            <Tooltip.Arrow>
              <Tooltip.ArrowTip />
            </Tooltip.Arrow>
          )}
          <span style={{ whiteSpace: 'pre-line' }}>{label}</span>
        </Tooltip.Content>
      </Tooltip.Positioner>
    </Portal>
  );
};

export const TooltipWrapper = memo(({
  label,
  children,
  placement = 'top',
  isDisabled = false,
  showArrow = false,
}: TooltipWrapperProps): ReactElement => {
  const [isOpen, setIsOpen] = useState(false);

  if (isDisabled) return <>{children}</>;

  return (
    <Tooltip.Root
      openDelay={300}
      closeDelay={0}
      closeOnPointerDown
      closeOnEscape
      closeOnScroll
      positioning={{ placement }}
      open={isOpen}
      onOpenChange={(details) => setIsOpen(details.open)}
    >
      <Tooltip.Trigger asChild>
        {children}
      </Tooltip.Trigger>
      {isOpen && (
        <TooltipBubble label={label} showArrow={showArrow} />
      )}
    </Tooltip.Root>
  );
});

TooltipWrapper.displayName = 'TooltipWrapper';

const edgesOf = ({ x, y, width, height }: PointTooltipProps['anchor']): Omit<DOMRect, 'toJSON'> => ({
  x,
  y,
  width,
  height,
  top: y,
  left: x,
  right: x + width,
  bottom: y + height,
});

export const PointTooltip = ({ label, anchor }: PointTooltipProps): ReactElement => (
  <Tooltip.Root
    key={`${anchor.x}:${anchor.y}:${anchor.width}:${anchor.height}`}
    open
    positioning={{ placement: 'top', getAnchorElement: () => ({ getBoundingClientRect: () => edgesOf(anchor) }) }}
  >
    <TooltipBubble label={label} />
  </Tooltip.Root>
);
