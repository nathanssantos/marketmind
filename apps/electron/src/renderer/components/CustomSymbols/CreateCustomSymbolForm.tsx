import { Box, Flex, Stack } from '@chakra-ui/react';
import { useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Field, Input } from '../ui';
import { CustomSymbolComponentsField } from './CustomSymbolComponentsField';
import {
  BLANK_IDENTITY,
  CUSTOM_SYMBOL_CATEGORIES,
  NEW_CUSTOM_SYMBOL,
  WEIGHTING_METHODS,
  categoryColor,
  customSymbolInputOf,
  isCustomSymbolComplete,
  type CustomSymbolForm,
} from './customSymbolForm';
import { useCustomSymbolActions } from './useCustomSymbolActions';

export const CreateCustomSymbolForm = (): ReactElement => {
  const { t } = useTranslation();
  const { create, isCreating } = useCustomSymbolActions();
  const [form, setForm] = useState(NEW_CUSTOM_SYMBOL);
  const changeForm = (patch: Partial<CustomSymbolForm>): void => setForm((previous) => ({ ...previous, ...patch }));

  const submit = async (): Promise<void> => {
    if (await create(customSymbolInputOf(form))) changeForm(BLANK_IDENTITY);
  };

  return (
    <Stack gap={3} pt={3}>
      <Flex gap={3}>
        <Box flex={1}>
          <Field label={t('customSymbols.newIndex')}>
            <Input
              size="xs"
              placeholder={t('customSymbols.symbolPlaceholder')}
              value={form.symbol}
              onChange={(e) => changeForm({ symbol: e.target.value.toUpperCase() })}
            />
          </Field>
        </Box>
        <Box flex={2}>
          <Field label={t('customSymbols.name')}>
            <Input
              size="xs"
              placeholder={t('customSymbols.namePlaceholder')}
              value={form.name}
              onChange={(e) => changeForm({ name: e.target.value })}
            />
          </Field>
        </Box>
      </Flex>

      <Flex gap={3}>
        <Box flex={1}>
          <Field label={t('customSymbols.category')}>
            <Flex gap={1} flexWrap="wrap">
              {CUSTOM_SYMBOL_CATEGORIES.map((category) => (
                <Button
                  key={category}
                  size="2xs"
                  variant={form.category === category ? 'solid' : 'outline'}
                  colorPalette={form.category === category ? categoryColor(category) : 'gray'}
                  onClick={() => changeForm({ category })}
                >
                  {t(`customSymbols.categories.${category}`)}
                </Button>
              ))}
            </Flex>
          </Field>
        </Box>
        <Box flex={1}>
          <Field label={t('customSymbols.baseValue')}>
            <Input
              size="xs"
              type="number"
              value={form.baseValue}
              onChange={(e) => changeForm({ baseValue: Number(e.target.value) })}
            />
          </Field>
        </Box>
      </Flex>

      <Flex gap={3}>
        <Box flex={1}>
          <Field label={t('customSymbols.weightingMethod')}>
            <Flex gap={1} flexWrap="wrap">
              {WEIGHTING_METHODS.map((weightingMethod) => (
                <Button
                  key={weightingMethod}
                  size="2xs"
                  variant="outline"
                  color={form.weightingMethod === weightingMethod ? 'accent.solid' : 'fg.muted'}
                  onClick={() => changeForm({ weightingMethod })}
                >
                  {t(`customSymbols.methods.${weightingMethod}`)}
                </Button>
              ))}
            </Flex>
          </Field>
        </Box>
        {form.weightingMethod === 'CAPPED_MARKET_CAP' && (
          <Box w="100px">
            <Field label={t('customSymbols.capPercent')}>
              <Input
                size="xs"
                type="number"
                value={form.capPercent}
                onChange={(e) => changeForm({ capPercent: Number(e.target.value) })}
              />
            </Field>
          </Box>
        )}
      </Flex>

      <CustomSymbolComponentsField components={form.components} onChange={(components) => changeForm({ components })} />

      <Button
        size="sm"
        variant="outline"
        onClick={() => { void submit(); }}
        disabled={!isCustomSymbolComplete(form) || isCreating}
      >
        {t('customSymbols.createIndex')}
      </Button>
    </Stack>
  );
};
