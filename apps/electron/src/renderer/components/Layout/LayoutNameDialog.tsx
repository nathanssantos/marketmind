import { Stack } from '@chakra-ui/react';
import { Field as ChakraField } from '@chakra-ui/react/field';
import { FormDialog, Input, Select } from '@renderer/components/ui';
import { LAYOUT_TEMPLATES, type LayoutTemplateKey } from '@renderer/grid/layoutTemplates';
import type { ReactElement, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { LayoutNameForm } from './useLayoutNameForm';

const TIMEFRAMES_OF_TEMPLATE: Partial<Record<LayoutTemplateKey, string>> = {
  tradingScalp: '1m / 5m / 15m',
  tradingDay: '5m / 15m / 1h',
  tradingSwing: '15m / 1h / 4h',
  tradingMidterm: '1h / 4h / 1d',
  tradingPosition: '4h / 1d / 1w',
  tradingLong: '1d / 1w / 1M',
};

const MutedLabelField = ({ label, children }: { label: string; children: ReactNode }): ReactElement => (
  <ChakraField.Root>
    <ChakraField.Label fontSize="xs" color="fg.muted">{label}</ChakraField.Label>
    {children}
  </ChakraField.Root>
);

export const LayoutNameDialog = ({ form }: { form: LayoutNameForm }): ReactElement => {
  const { t } = useTranslation();
  const templateOptions = LAYOUT_TEMPLATES.map(({ key }) => ({
    value: key,
    label: TIMEFRAMES_OF_TEMPLATE[key] ?? t(`panels.layouts.templates.${key}`),
  }));

  return (
    <FormDialog
      isOpen={form.isOpen}
      onClose={form.close}
      onSubmit={form.save}
      title={form.isRenaming ? t('panels.layouts.rename') : t('panels.layouts.new')}
      submitLabel={form.isRenaming ? t('common.save') : t('common.create')}
      submitDisabled={!form.name.trim()}
      size="sm"
    >
      <Stack gap={3}>
        {!form.isRenaming && (
          <MutedLabelField label={t('panels.layouts.template')}>
            <Select size="sm" value={form.template} onChange={form.changeTemplate} options={templateOptions} />
          </MutedLabelField>
        )}
        <MutedLabelField label={t('panels.layouts.name')}>
          <Input
            placeholder={t('panels.layouts.namePlaceholder')}
            value={form.name}
            onChange={(e) => form.changeName(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') form.save(); }}
            autoFocus
          />
        </MutedLabelField>
      </Stack>
    </FormDialog>
  );
};
