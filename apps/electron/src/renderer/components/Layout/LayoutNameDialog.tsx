import { Stack } from '@chakra-ui/react';
import { Field as ChakraField } from '@chakra-ui/react/field';
import { FormDialog, Input, Select } from '@renderer/components/ui';
import { LAYOUT_TEMPLATES, type LayoutTemplateKey } from '@renderer/grid/layoutTemplates';
import type { ReactElement, ReactNode } from 'react';
import type { LayoutNameForm } from './useLayoutNameForm';

const TEMPLATE_LABELS: Record<LayoutTemplateKey, string> = {
  empty: 'Empty',
  tradingScalp: '1m / 5m / 15m',
  tradingDay: '5m / 15m / 1h',
  tradingSwing: '15m / 1h / 4h',
  tradingMidterm: '1h / 4h / 1d',
  tradingPosition: '4h / 1d / 1w',
  tradingLong: '1d / 1w / 1M',
  autoTrading: 'Auto-Trading',
  marketIndicators: 'Market Indicators',
};

const TEMPLATE_OPTIONS = LAYOUT_TEMPLATES.map(({ key }) => ({ value: key, label: TEMPLATE_LABELS[key] }));

const MutedLabelField = ({ label, children }: { label: string; children: ReactNode }): ReactElement => (
  <ChakraField.Root>
    <ChakraField.Label fontSize="xs" color="fg.muted">{label}</ChakraField.Label>
    {children}
  </ChakraField.Root>
);

export const LayoutNameDialog = ({ form }: { form: LayoutNameForm }): ReactElement => (
  <FormDialog
    isOpen={form.isOpen}
    onClose={form.close}
    onSubmit={form.save}
    title={form.isRenaming ? 'Rename Layout' : 'New Layout'}
    submitLabel={form.isRenaming ? 'Save' : 'Create'}
    submitDisabled={!form.name.trim()}
    size="sm"
  >
    <Stack gap={3}>
      {!form.isRenaming && (
        <MutedLabelField label="Template">
          <Select size="sm" value={form.template} onChange={form.changeTemplate} options={TEMPLATE_OPTIONS} />
        </MutedLabelField>
      )}
      <MutedLabelField label="Name">
        <Input
          placeholder="Layout name"
          value={form.name}
          onChange={(e) => form.changeName(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') form.save(); }}
          autoFocus
        />
      </MutedLabelField>
    </Stack>
  </FormDialog>
);
