import { Box } from '@chakra-ui/react';
import type { Drawing, ShapePart } from '@marketmind/chart-studies';
import { DEFAULT_LINE_WIDTH, isFilledShape, showsPart, togglePart } from '@marketmind/chart-studies';
import { IconButton, TooltipWrapper } from '@renderer/components/ui';
import type { ComponentProps, ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import type { IconType } from 'react-icons';
import { LuBold, LuMinus, LuPaintBucket, LuSquare, LuUnderline } from 'react-icons/lu';
import { TEXT_FONT_SIZES } from './constants';

const COLOR_PRESETS = ['#ffffff', '#ef4444', '#22c55e', '#2196F3', '#eab308', '#f97316', '#a855f7', '#06b6d4'] as const;
const LINE_WIDTHS = [1, 2, 3] as const;
const LINE_WIDTH_LABELS: Record<(typeof LINE_WIDTHS)[number], string> = { 1: 'thin', 2: 'medium', 3: 'thick' };
const SHAPE_PARTS: readonly { part: ShapePart; Icon: IconType }[] = [
  { part: 'border', Icon: LuSquare },
  { part: 'fill', Icon: LuPaintBucket },
];
const LOCKED_OPACITY = 0.4;

interface ControlsProps<ControlledDrawing extends Drawing = Drawing> {
  drawing: ControlledDrawing;
  onUpdate: (updates: Partial<Drawing>, gesture?: string) => void;
}

interface ToolbarButtonProps extends Omit<ComponentProps<typeof IconButton>, 'size' | 'variant' | 'aria-label'> {
  label: string;
  tooltip?: string;
  isActive?: boolean;
}

export const ToolbarButton = ({ label, tooltip = label, isActive = false, ...buttonProps }: ToolbarButtonProps): ReactElement => (
  <TooltipWrapper label={tooltip} showArrow placement="top">
    <Box as="span" display="inline-flex">
      <IconButton size="2xs" variant={isActive ? 'solid' : 'ghost'} aria-label={label} {...buttonProps} />
    </Box>
  </TooltipWrapper>
);

export const ToolbarSeparator = (): ReactElement => <Box w="1px" h="18px" bg="border" mx={0.5} />;

export const ColorControls = ({ drawing: { id, color: currentColor, locked }, onUpdate }: ControlsProps): ReactElement => {
  const { t } = useTranslation();
  const label = t('chart.drawingToolbar.color');
  return (
    <>
      {COLOR_PRESETS.map((color) => (
        <TooltipWrapper key={color} label={label} showArrow placement="top">
          <Box
            as="button"
            w="16px"
            h="16px"
            borderRadius="full"
            bg={color}
            border={currentColor === color ? '2px solid' : '1px solid'}
            borderColor={currentColor === color ? 'accent.solid' : 'border'}
            cursor="pointer"
            flexShrink={0}
            onClick={() => !locked && onUpdate({ color })}
            opacity={locked ? LOCKED_OPACITY : 1}
          />
        </TooltipWrapper>
      ))}
      <input
        type="color"
        value={currentColor ?? COLOR_PRESETS[0]}
        aria-label={label}
        onChange={(e) => onUpdate({ color: e.target.value }, `color-${id}`)}
        disabled={locked}
        style={{ width: '20px', height: '20px', padding: 0, border: 'none', cursor: locked ? 'not-allowed' : 'pointer', background: 'transparent', opacity: locked ? LOCKED_OPACITY : 1 }}
      />
    </>
  );
};

export const LineWidthControls = ({ drawing, onUpdate }: ControlsProps): ReactElement => {
  const { t } = useTranslation();
  const currentWidth = drawing.lineWidth ?? DEFAULT_LINE_WIDTH;
  const isBorderHidden = isFilledShape(drawing) && !showsPart(drawing, 'border');
  return (
    <>
      {LINE_WIDTHS.map((lineWidth) => (
        <ToolbarButton
          key={lineWidth}
          label={t(`chart.drawingToolbar.${LINE_WIDTH_LABELS[lineWidth]}`)}
          isActive={currentWidth === lineWidth}
          aria-pressed={currentWidth === lineWidth}
          onClick={() => onUpdate({ lineWidth })}
          disabled={drawing.locked || isBorderHidden}
        >
          <LuMinus style={{ strokeWidth: lineWidth + 1 }} />
        </ToolbarButton>
      ))}
    </>
  );
};

export const ShapePartControls = ({ drawing, onUpdate }: ControlsProps<Extract<Drawing, { onlyPart?: ShapePart }>>): ReactElement => {
  const { t } = useTranslation();
  return (
    <>
      <ToolbarSeparator />
      {SHAPE_PARTS.map(({ part, Icon }) => {
        const isShown = showsPart(drawing, part);
        const isLastShown = drawing.onlyPart === part;
        return (
          <ToolbarButton
            key={part}
            label={t(`chart.drawingToolbar.${part}`)}
            {...(isLastShown ? { tooltip: t(`chart.drawingToolbar.${part}Required`) } : {})}
            isActive={isShown}
            aria-pressed={isShown}
            onClick={() => onUpdate({ onlyPart: togglePart(drawing, part) })}
            disabled={drawing.locked || isLastShown}
          >
            <Icon />
          </ToolbarButton>
        );
      })}
    </>
  );
};

export const TextStyleControls = ({ drawing: { fontSize, fontWeight, textDecoration, locked }, onUpdate }: ControlsProps<Extract<Drawing, { type: 'text' }>>): ReactElement => {
  const { t } = useTranslation();
  const isBold = fontWeight === 'bold';
  const isUnderlined = textDecoration === 'underline';
  return (
    <>
      <ToolbarSeparator />
      <select
        value={fontSize}
        onChange={(e) => onUpdate({ fontSize: parseInt(e.target.value) })}
        disabled={locked}
        style={{
          background: 'transparent',
          color: 'inherit',
          border: '1px solid var(--chakra-colors-border)',
          borderRadius: '4px',
          padding: '1px 2px',
          fontSize: '11px',
          cursor: locked ? 'not-allowed' : 'pointer',
          width: '42px',
          opacity: locked ? LOCKED_OPACITY : 1,
        }}
      >
        {TEXT_FONT_SIZES.map((size) => <option key={size} value={size}>{size}</option>)}
      </select>
      <ToolbarButton label={t('chart.drawingToolbar.bold')} isActive={isBold} onClick={() => onUpdate({ fontWeight: isBold ? 'normal' : 'bold' })} disabled={locked}>
        <LuBold />
      </ToolbarButton>
      <ToolbarButton label={t('chart.drawingToolbar.underline')} isActive={isUnderlined} onClick={() => onUpdate({ textDecoration: isUnderlined ? 'none' : 'underline' })} disabled={locked}>
        <LuUnderline />
      </ToolbarButton>
    </>
  );
};
