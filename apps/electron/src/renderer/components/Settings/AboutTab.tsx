import { Callout, Button, FormSection, Link, Logo, PageTitle } from '@renderer/components/ui';
import { Box, Flex, HStack, Stack, Text } from '@chakra-ui/react';
import { APP_VERSION } from '@shared/constants';
import { useEmbeddedDataDir } from '@/renderer/hooks/useEmbeddedDataDir';
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { LuExternalLink, LuFolderOpen } from 'react-icons/lu';
import { AutoUpdateSection } from './about/AutoUpdateSection';

const REPOSITORY_URL = 'https://github.com/nathanssantos/marketmind';

const RESOURCES = [
  { labelKey: 'about.resourcesList.github', href: REPOSITORY_URL },
  { labelKey: 'about.resourcesList.documentation', href: `${REPOSITORY_URL}/blob/main/.github/copilot-instructions.md` },
  { labelKey: 'about.resourcesList.changelog', href: `${REPOSITORY_URL}/blob/main/docs/CHANGELOG.md` },
];

export const AboutTab = (): ReactElement => {
  const { t } = useTranslation();
  const { dataDir, openDataDir } = useEmbeddedDataDir();

  return (
    <Stack gap={5}>
      <Box>
        <Flex align="center" gap={2} mb={1}>
          <Logo size={28} />
          <PageTitle>{t('app.title')}</PageTitle>
        </Flex>
        <HStack gap={2} align="center" mb={2}>
          <Text fontSize="xs" color="fg.muted">
            {t('about.version', { version: APP_VERSION })}
          </Text>
        </HStack>
        <Text fontSize="xs" color="fg.muted">
          {t('about.description')}
        </Text>
      </Box>

      <AutoUpdateSection />

      {dataDir && (
        <FormSection title={t('about.dataFolder.title')} description={t('about.dataFolder.description')}>
          <HStack gap={3} align="center" flexWrap="wrap">
            <Text fontSize="xs" fontFamily="mono" color="fg.muted" wordBreak="break-all" data-testid="about-data-dir">
              {dataDir}
            </Text>
            <Button size="xs" variant="outline" onClick={() => void openDataDir()} data-testid="about-open-data-dir">
              <LuFolderOpen />
              {t('about.dataFolder.open')}
            </Button>
          </HStack>
        </FormSection>
      )}

      <FormSection title={t('about.resources')}>
        <Stack gap={1.5} fontSize="xs">
          {RESOURCES.map(({ labelKey, href }) => (
            <Link key={labelKey} href={href} target="_blank" color="blue.fg" display="inline-flex" alignItems="center" gap={1}>
              {t(labelKey)} <LuExternalLink />
            </Link>
          ))}
        </Stack>
      </FormSection>

      <Callout tone="neutral" compact>
        {t('about.copyright', { year: new Date().getFullYear() })}
      </Callout>
    </Stack>
  );
};
