import { Grid, GridItem, VStack } from '@chakra-ui/react';
import { CollapsibleSection, Field, Select } from '@renderer/components/ui';
import { FILTER_DEFAULTS, type SimpleBacktestInput } from '@marketmind/types';
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import type { FibonacciTargetLevel } from '@marketmind/fibonacci';
import type { SetField } from '../BacktestForm';
import { NumberSetting, ToggleSetting } from './RiskSettings';

const TAKER_FEE_RATE = 0.0004;
const SLIPPAGE_RATE = 0.0005;

interface RiskTabProps {
  state: SimpleBacktestInput;
  setField: SetField;
  fieldErrors: Record<string, string>;
}

const FIBONACCI_LEVEL_OPTIONS = [
  { value: 'auto', label: 'auto' },
  { value: '1', label: '1.0' },
  { value: '1.272', label: '1.272' },
  { value: '1.382', label: '1.382' },
  { value: '1.618', label: '1.618' },
  { value: '2', label: '2.0' },
  { value: '2.618', label: '2.618' },
  { value: '3', label: '3.0' },
  { value: '3.618', label: '3.618' },
  { value: '4.236', label: '4.236' },
];

const TP_MODE_OPTIONS = [
  { value: 'default', label: 'Default (R:R based)' },
  { value: 'fibonacci', label: 'Fibonacci projection' },
];

const SWING_RANGE_OPTIONS = [
  { value: 'nearest', label: 'Nearest swing' },
  { value: 'extended', label: 'Extended (full window)' },
];

const STOP_MODE_OPTIONS = [
  { value: 'fibo_target', label: 'Fibonacci-based' },
  { value: 'nearest_swing', label: 'Nearest swing' },
];

const DIRECTION_OPTIONS = [
  { value: '', label: 'Both directions' },
  { value: 'long_only', label: 'Long only' },
  { value: 'short_only', label: 'Short only' },
];

export const RiskTab = ({ state, setField, fieldErrors }: RiskTabProps): ReactElement => {
  const { t } = useTranslation();

  return (
    <VStack align="stretch" gap={3} maxH="440px" overflowY="auto" pr={2}>
      <CollapsibleSection title={t('backtest.risk.sizing')} defaultOpen size="sm" variant="static">
        <Grid templateColumns="repeat(2, 1fr)" gap={3}>
          <NumberSetting
            name="positionSizePercent"
            value={state.positionSizePercent ?? 10}
            setField={setField}
            error={fieldErrors['positionSizePercent']}
            min={0.1} max={100} step={1}
          />
          <NumberSetting
            name="commission"
            value={state.commission ?? TAKER_FEE_RATE}
            setField={setField}
            error={fieldErrors['commission']}
            min={0} max={0.1} step={0.0001}
          />
          <NumberSetting
            name="slippagePercent"
            value={state.slippagePercent ?? SLIPPAGE_RATE}
            setField={setField}
            error={fieldErrors['slippagePercent']}
            min={0} max={0.1} step={0.0001}
          />
          <NumberSetting
            name="minRiskRewardRatioLong"
            value={state.minRiskRewardRatioLong ?? 1}
            setField={setField}
            error={fieldErrors['minRiskRewardRatioLong']}
            min={0} step={0.1}
          />
          <NumberSetting
            name="minRiskRewardRatioShort"
            value={state.minRiskRewardRatioShort ?? 1}
            setField={setField}
            error={fieldErrors['minRiskRewardRatioShort']}
            min={0} step={0.1}
          />
          <NumberSetting
            name="maxConcurrentPositions"
            value={state.maxConcurrentPositions ?? 10}
            setField={setField}
            error={fieldErrors['maxConcurrentPositions']}
            helperText={t('backtest.risk.maxConcurrentPositionsHelper')}
            min={1} max={100} step={1}
          />
          <NumberSetting
            name="minProfitPercent"
            value={state.minProfitPercent ?? 0}
            setField={setField}
            error={fieldErrors['minProfitPercent']}
            min={0} step={0.1}
          />
        </Grid>
      </CollapsibleSection>

      <CollapsibleSection title={t('backtest.risk.stops')} size="sm" variant="static">
        <Grid templateColumns="repeat(2, 1fr)" gap={3}>
          <GridItem colSpan={2}>
            <ToggleSetting name="useAlgorithmicLevels" checked={state.useAlgorithmicLevels === true} setField={setField} />
          </GridItem>
          <NumberSetting
            name="stopLossPercent"
            value={state.stopLossPercent ?? 0}
            setField={setField}
            error={fieldErrors['stopLossPercent']}
            min={0} step={0.1}
            disabled={state.useAlgorithmicLevels === true}
          />
          <NumberSetting
            name="takeProfitPercent"
            value={state.takeProfitPercent ?? 0}
            setField={setField}
            error={fieldErrors['takeProfitPercent']}
            min={0} step={0.1}
            disabled={state.useAlgorithmicLevels === true}
          />
        </Grid>
      </CollapsibleSection>

      <CollapsibleSection title={t('backtest.risk.fibonacci')} size="sm" variant="static">
        <Grid templateColumns="repeat(2, 1fr)" gap={3}>
          <Field label={t('backtest.risk.tpCalculationMode')}>
            <Select
              value={state.tpCalculationMode ?? 'fibonacci'}
              options={TP_MODE_OPTIONS}
              onChange={(v) => setField('tpCalculationMode', v as 'default' | 'fibonacci')}
              size="sm"
            />
          </Field>
          <Field label={t('backtest.risk.fibonacciSwingRange')}>
            <Select
              value={state.fibonacciSwingRange ?? 'nearest'}
              options={SWING_RANGE_OPTIONS}
              onChange={(v) => setField('fibonacciSwingRange', v as 'nearest' | 'extended')}
              size="sm"
            />
          </Field>
          <Field label={t('backtest.risk.fibonacciTargetLevelLong')}>
            <Select
              value={state.fibonacciTargetLevelLong ?? '1.272'}
              options={FIBONACCI_LEVEL_OPTIONS}
              onChange={(v) => setField('fibonacciTargetLevelLong', v as FibonacciTargetLevel)}
              size="sm"
            />
          </Field>
          <Field label={t('backtest.risk.fibonacciTargetLevelShort')}>
            <Select
              value={state.fibonacciTargetLevelShort ?? '1.272'}
              options={FIBONACCI_LEVEL_OPTIONS}
              onChange={(v) => setField('fibonacciTargetLevelShort', v as FibonacciTargetLevel)}
              size="sm"
            />
          </Field>
          <NumberSetting
            name="maxFibonacciEntryProgressPercentLong"
            value={state.maxFibonacciEntryProgressPercentLong ?? FILTER_DEFAULTS.maxFibonacciEntryProgressPercentLong}
            setField={setField}
            min={0} max={400} step={1}
          />
          <NumberSetting
            name="maxFibonacciEntryProgressPercentShort"
            value={state.maxFibonacciEntryProgressPercentShort ?? FILTER_DEFAULTS.maxFibonacciEntryProgressPercentShort}
            setField={setField}
            min={0} max={400} step={1}
          />
          <Field label={t('backtest.risk.initialStopMode')}>
            <Select
              value={state.initialStopMode ?? 'fibo_target'}
              options={STOP_MODE_OPTIONS}
              onChange={(v) => setField('initialStopMode', v as 'fibo_target' | 'nearest_swing')}
              size="sm"
            />
          </Field>
        </Grid>
      </CollapsibleSection>

      <CollapsibleSection title={t('backtest.risk.cooldown')} size="sm" variant="static">
        <Grid templateColumns="repeat(2, 1fr)" gap={3}>
          <GridItem colSpan={2}>
            <ToggleSetting name="useCooldown" checked={state.useCooldown !== false} setField={setField} />
          </GridItem>
          <NumberSetting
            name="cooldownMinutes"
            value={state.cooldownMinutes ?? FILTER_DEFAULTS.cooldownMinutes}
            setField={setField}
            min={0} step={1}
            disabled={state.useCooldown === false}
          />
          <Field label={t('backtest.risk.directionMode')}>
            <Select
              value={state.directionMode ?? ''}
              options={DIRECTION_OPTIONS}
              onChange={(v) => {
                if (v === '') setField('directionMode', undefined);
                else setField('directionMode', v as 'long_only' | 'short_only');
              }}
              size="sm"
            />
          </Field>
        </Grid>
      </CollapsibleSection>

      <CollapsibleSection title={t('backtest.risk.futures')} size="sm" variant="static">
        <Grid templateColumns="repeat(2, 1fr)" gap={3}>
          <GridItem colSpan={2}>
            <ToggleSetting name="simulateFundingRates" checked={state.simulateFundingRates === true} setField={setField} />
          </GridItem>
          <GridItem colSpan={2}>
            <ToggleSetting name="simulateLiquidation" checked={state.simulateLiquidation === true} setField={setField} />
          </GridItem>
          <GridItem colSpan={2}>
            <ToggleSetting name="useBnbDiscount" checked={state.useBnbDiscount === true} setField={setField} />
          </GridItem>
        </Grid>
      </CollapsibleSection>
    </VStack>
  );
};
