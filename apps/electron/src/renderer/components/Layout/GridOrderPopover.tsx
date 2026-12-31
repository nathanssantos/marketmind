import { Box, HStack, Text, VStack } from '@chakra-ui/react';
import { Button, Popover, Slider, Switch } from '@renderer/components/ui';
import { GRID_ORDER_LIMITS, useGridOrderStore } from '@renderer/store/gridOrderStore';
import { memo, useState, type ReactElement, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

const GRID_SIDES = [
  { side: 'BUY', colorPalette: 'green', labelKey: 'chart.gridOrders.buy' },
  { side: 'SELL', colorPalette: 'red', labelKey: 'chart.gridOrders.sell' },
] as const;

interface LabelledSliderProps {
  label: string;
  value: number;
  unit?: string;
  min: number;
  max: number;
  onChange: (value: number) => void;
}

const LabelledSlider = ({ label, value, unit = '', min, max, onChange }: LabelledSliderProps): ReactElement => (
  <VStack gap={0.5} align="stretch">
    <HStack justify="space-between">
      <Text fontSize="xs" color="fg.muted">{label}</Text>
      <Text fontSize="xs" color="fg" fontWeight="medium">{value}{unit}</Text>
    </HStack>
    <Slider
      value={[value]}
      onValueChange={([changed = value]) => onChange(changed)}
      min={min}
      max={max}
      step={1}
    />
  </VStack>
);

export const GridOrderPopover = memo(({ triggerElement }: { triggerElement: ReactNode }) => {
  const { t } = useTranslation();
  const [isOpen, setIsOpen] = useState(false);
  const { gridSide, gridCount, snapEnabled, snapDistancePx, setGridSide, setGridCount, setSnapEnabled, setSnapDistancePx } =
    useGridOrderStore();

  return (
    <Box position="relative" lineHeight={0}>
      <Popover
        open={isOpen}
        onOpenChange={(details) => setIsOpen(details.open)}
        width="220px"
        positioning={{ placement: 'bottom-start', offset: { mainAxis: 8 } }}
        trigger={<Box>{triggerElement}</Box>}
      >
        <VStack gap={2} p={3} align="stretch">
          <Text fontSize="xs" fontWeight="semibold" color="fg">
            {t('chart.gridOrders.title')}
          </Text>

          <HStack gap={1}>
            {GRID_SIDES.map(({ side, colorPalette, labelKey }) => (
              <Button
                key={side}
                size="2xs"
                fontSize="xs"
                h="22px"
                flex={1}
                colorPalette={colorPalette}
                variant={gridSide === side ? 'solid' : 'outline'}
                onClick={() => setGridSide(side)}
              >
                {t(labelKey)}
              </Button>
            ))}
          </HStack>

          <LabelledSlider
            label={t('chart.gridOrders.orderCount')}
            value={gridCount}
            min={GRID_ORDER_LIMITS.MIN_ORDERS}
            max={GRID_ORDER_LIMITS.MAX_ORDERS}
            onChange={setGridCount}
          />

          <HStack justify="space-between">
            <Text fontSize="xs" color="fg.muted">{t('chart.gridOrders.magnet')}</Text>
            <Switch checked={snapEnabled} onCheckedChange={setSnapEnabled} size="sm" />
          </HStack>

          {snapEnabled && (
            <LabelledSlider
              label={t('chart.gridOrders.snapDistance')}
              value={snapDistancePx}
              unit="px"
              min={GRID_ORDER_LIMITS.MIN_SNAP_DISTANCE_PX}
              max={GRID_ORDER_LIMITS.MAX_SNAP_DISTANCE_PX}
              onChange={setSnapDistancePx}
            />
          )}
        </VStack>
      </Popover>
    </Box>
  );
});

GridOrderPopover.displayName = 'GridOrderPopover';
