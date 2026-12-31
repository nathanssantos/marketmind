import { Group, type GroupProps } from '@chakra-ui/react';
import { IconButton } from '@renderer/components/ui';
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { BsGrid, BsTable } from 'react-icons/bs';

export type ViewMode = 'cards' | 'table';

interface ViewModeToggleProps extends Pick<GroupProps, 'ml'> {
  viewMode: ViewMode;
  onChange: (viewMode: ViewMode) => void;
  size?: '2xs' | 'xs';
}

export const ViewModeToggle = ({ viewMode, onChange, size = '2xs', ml }: ViewModeToggleProps): ReactElement => {
  const { t } = useTranslation();

  return (
    <Group attached ml={ml}>
      <IconButton
        aria-label={t('trading.viewMode.cards')}
        size={size}
        variant={viewMode === 'cards' ? 'solid' : 'outline'}
        onClick={() => onChange('cards')}
      >
        <BsGrid />
      </IconButton>
      <IconButton
        aria-label={t('trading.viewMode.table')}
        size={size}
        variant={viewMode === 'table' ? 'solid' : 'outline'}
        onClick={() => onChange('table')}
      >
        <BsTable />
      </IconButton>
    </Group>
  );
};
