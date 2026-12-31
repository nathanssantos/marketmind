import { Box, Flex, Stack, Text } from '@chakra-ui/react';
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { LuPlus, LuX } from 'react-icons/lu';
import { Button, IconButton, Input } from '../ui';
import { EMPTY_COMPONENT, FEWEST_COMPONENTS, type CustomSymbolComponent } from './customSymbolForm';

interface CustomSymbolComponentsFieldProps {
  components: CustomSymbolComponent[];
  onChange: (components: CustomSymbolComponent[]) => void;
}

export const CustomSymbolComponentsField = ({ components, onChange }: CustomSymbolComponentsFieldProps): ReactElement => {
  const { t } = useTranslation();
  const changeComponent = (index: number, component: CustomSymbolComponent): void => onChange(components.with(index, component));

  return (
    <Box>
      <Flex justify="space-between" align="center" mb={2}>
        <Text fontSize="xs" fontWeight="medium">{t('customSymbols.components')}</Text>
        <IconButton size="2xs" variant="ghost" aria-label={t('common.add')} onClick={() => onChange([...components, EMPTY_COMPONENT])}>
          <LuPlus />
        </IconButton>
      </Flex>
      <Stack gap={2}>
        {components.map((component, index) => (
          <Flex key={index} gap={2} align="center">
            <Input
              size="xs"
              placeholder={t('customSymbols.symbolExample')}
              value={component.symbol}
              onChange={(e) => changeComponent(index, { ...component, symbol: e.target.value.toUpperCase() })}
              flex={1}
            />
            <Input
              size="xs"
              placeholder={t('customSymbols.coingeckoId')}
              value={component.coingeckoId}
              onChange={(e) => changeComponent(index, { ...component, coingeckoId: e.target.value })}
              flex={1}
            />
            <Button
              size="2xs"
              variant={component.marketType === 'SPOT' ? 'solid' : 'outline'}
              onClick={() => changeComponent(index, { ...component, marketType: component.marketType === 'SPOT' ? 'FUTURES' : 'SPOT' })}
            >
              {component.marketType}
            </Button>
            {components.length > FEWEST_COMPONENTS && (
              <IconButton
                size="2xs"
                variant="ghost"
                colorPalette="red"
                aria-label={t('common.remove')}
                onClick={() => onChange(components.toSpliced(index, 1))}
              >
                <LuX />
              </IconButton>
            )}
          </Flex>
        ))}
      </Stack>
    </Box>
  );
};
