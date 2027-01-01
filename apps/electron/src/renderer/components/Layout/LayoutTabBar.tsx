import { Box, Flex } from '@chakra-ui/react';
import { IconButton, TooltipWrapper } from '@renderer/components/ui';
import { useLayoutStore } from '@renderer/store/layoutStore';
import { memo } from 'react';
import { useTranslation } from 'react-i18next';
import { LuPlus } from 'react-icons/lu';
import { LayoutNameDialog } from './LayoutNameDialog';
import { LayoutTab } from './LayoutTab';
import { useLayoutNameForm } from './useLayoutNameForm';
import { ZoomControls } from './ZoomControls';

export const LayoutTabBar = memo(() => {
  const { t } = useTranslation();
  const layoutPresets = useLayoutStore((s) => s.layoutPresets);
  const nameForm = useLayoutNameForm();

  return (
    <>
      <Flex align="center" h="30px" bg="bg.panel" borderTop="1px solid" borderColor="border" overflow="hidden">
        <Flex align="center" overflow="auto" flex={1} css={{ '&::-webkit-scrollbar': { display: 'none' } }}>
          {layoutPresets.map(({ id, name }) => (
            <LayoutTab key={id} layoutId={id} name={name} onRename={() => nameForm.openToRename(id, name)} />
          ))}
        </Flex>
        <TooltipWrapper label={t('panels.layouts.new')} showArrow>
          <IconButton aria-label={t('panels.layouts.new')} size="2xs" variant="outline" color="fg.muted" mx={1} onClick={nameForm.openToCreate}>
            <LuPlus />
          </IconButton>
        </TooltipWrapper>

        <Box w="1px" h="22px" bg="border" flexShrink={0} mx={1} />

        <ZoomControls />
      </Flex>

      <LayoutNameDialog form={nameForm} />
    </>
  );
});

LayoutTabBar.displayName = 'LayoutTabBar';
