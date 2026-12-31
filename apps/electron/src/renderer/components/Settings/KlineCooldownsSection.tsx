import { Button, FormSection, Slider } from '@renderer/components/ui';
import { useDebounceCallback } from '@renderer/hooks/useDebounceCallback';
import { trpc } from '@renderer/utils/trpc';
import { Box, Text } from '@chakra-ui/react';
import { TIME_MS } from '@marketmind/types';
import { useEditableValue } from '@renderer/hooks/useEditableValue';
import { useMemo, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { LuRefreshCw } from 'react-icons/lu';

const DEFAULT_COOLDOWN_HOURS = 2;
const SAVE_DEBOUNCE_MS = 500;

interface CooldownHours {
  gapCheck: number;
  corruptionCheck: number;
}

const DEFAULT_COOLDOWNS: CooldownHours = { gapCheck: DEFAULT_COOLDOWN_HOURS, corruptionCheck: DEFAULT_COOLDOWN_HOURS };

export const KlineCooldownsSection = (): ReactElement => {
  const { t } = useTranslation();
  const utils = trpc.useUtils();
  const { data: cooldowns } = trpc.kline.getCooldowns.useQuery();
  const storedHours = useMemo(() => (cooldowns ? {
    gapCheck: cooldowns.gapCheckMs / TIME_MS.HOUR,
    corruptionCheck: cooldowns.corruptionCheckMs / TIME_MS.HOUR,
  } : DEFAULT_COOLDOWNS), [cooldowns]);
  const [hours, setHours] = useEditableValue(storedHours);

  const setCooldownsMutation = trpc.kline.setCooldowns.useMutation({
    onSuccess: () => utils.kline.getCooldowns.invalidate(),
  });

  const save = ({ gapCheck, corruptionCheck }: CooldownHours): void => setCooldownsMutation.mutate({
    gapCheckMs: gapCheck * TIME_MS.HOUR,
    corruptionCheckMs: corruptionCheck * TIME_MS.HOUR,
  });
  const saveSoon = useDebounceCallback(save, SAVE_DEBOUNCE_MS);

  const changeHours = (changes: Partial<CooldownHours>): void => {
    const next = { ...hours, ...changes };
    setHours(next);
    saveSoon(next);
  };

  const resetHours = (): void => {
    setHours(DEFAULT_COOLDOWNS);
    save(DEFAULT_COOLDOWNS);
  };

  return (
    <FormSection
      title={t('settings.data.cooldowns.title')}
      description={t('settings.data.cooldowns.description')}
      action={
        <Button variant="outline" size="2xs" onClick={resetHours}>
          <LuRefreshCw />
          {t('settings.resetToDefaults')}
        </Button>
      }
    >
      <Box>
        <Text fontSize="xs" mb={1.5}>{t('settings.data.cooldowns.gapCheck', { hours: hours.gapCheck })}</Text>
        <Slider
          value={[hours.gapCheck]}
          onValueChange={([gapCheck = DEFAULT_COOLDOWN_HOURS]) => changeHours({ gapCheck })}
          min={0.5}
          max={24}
          step={0.5}
        />
      </Box>
      <Box>
        <Text fontSize="xs" mb={1.5}>{t('settings.data.cooldowns.corruptionCheck', { hours: hours.corruptionCheck })}</Text>
        <Slider
          value={[hours.corruptionCheck]}
          onValueChange={([corruptionCheck = DEFAULT_COOLDOWN_HOURS]) => changeHours({ corruptionCheck })}
          min={0.5}
          max={24}
          step={0.5}
        />
      </Box>
    </FormSection>
  );
};
