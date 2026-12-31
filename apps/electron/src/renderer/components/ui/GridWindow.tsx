import { Box, HStack } from '@chakra-ui/react';
import { IconButton } from '@marketmind/ui';
import { memo, type MouseEvent, type ReactElement, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { LuMaximize2, LuMinimize2, LuMinus } from 'react-icons/lu';
import { GridPanel } from './GridPanel';
import { TooltipWrapper } from './Tooltip';

interface HeaderButtonProps {
  label: string;
  icon: ReactElement;
  onClick: () => void;
}

const HeaderButton = ({ label, icon, onClick }: HeaderButtonProps): ReactElement => {
  const handleClick = (event: MouseEvent): void => {
    event.stopPropagation();
    onClick();
  };

  return (
    <TooltipWrapper label={label} showArrow>
      <IconButton aria-label={label} size="2xs" variant="ghost" onClick={handleClick}>
        {icon}
      </IconButton>
    </TooltipWrapper>
  );
};

interface GridWindowProps {
  id: string;
  isMaximized: boolean;
  isHighlighted: boolean;
  editMode: boolean;
  header: ReactNode;
  children: ReactNode;
  onFocus: (id: string) => void;
  onMinimize: (id: string) => void;
  onMaximize: (id: string) => void;
  onRestore: (id: string) => void;
  onClose: (id: string) => void;
}

export const GridWindow = memo(({ isMaximized, header, onMinimize, onMaximize, onRestore, ...panel }: GridWindowProps) => {
  const { t } = useTranslation();

  return (
    <GridPanel
      {...panel}
      header={
        <>
          <Box flex={1} overflow="hidden">
            {header}
          </Box>
          <HStack gap={0} flexShrink={0}>
            <HeaderButton label={t('common.minimize')} icon={<LuMinus />} onClick={() => onMinimize(panel.id)} />
            {isMaximized
              ? <HeaderButton label={t('common.restore')} icon={<LuMinimize2 />} onClick={() => onRestore(panel.id)} />
              : <HeaderButton label={t('common.maximize')} icon={<LuMaximize2 />} onClick={() => onMaximize(panel.id)} />}
          </HStack>
        </>
      }
    />
  );
});

GridWindow.displayName = 'GridWindow';
