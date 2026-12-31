import { HStack, Text } from '@chakra-ui/react';
import { IconButton, TooltipWrapper } from '@renderer/components/ui';
import type { ReactElement, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { LuZoomIn, LuZoomOut } from 'react-icons/lu';
import { ZOOM_MAX, ZOOM_MIN } from '../../constants/defaults';
import { useUIZoom } from '../../hooks/useUIZoom';

interface ZoomButtonProps {
  label: string;
  icon: ReactNode;
  onClick: () => void;
  isAtLimit: boolean;
}

const ZoomButton = ({ label, icon, onClick, isAtLimit }: ZoomButtonProps): ReactElement => (
  <TooltipWrapper label={label} showArrow>
    <IconButton size="2xs" aria-label={label} onClick={onClick} variant="outline" color="fg.muted" disabled={isAtLimit}>
      {icon}
    </IconButton>
  </TooltipWrapper>
);

export const ZoomControls = (): ReactElement => {
  const { t } = useTranslation();
  const { zoomLevel, zoomIn, zoomOut } = useUIZoom();

  return (
    <HStack gap={1} flexShrink={0} pr={2}>
      <ZoomButton label={t('header.zoomOut')} icon={<LuZoomOut />} onClick={zoomOut} isAtLimit={zoomLevel <= ZOOM_MIN} />
      <Text fontSize="xs" color="fg.muted" minW="36px" textAlign="center" userSelect="none">
        {zoomLevel}%
      </Text>
      <ZoomButton label={t('header.zoomIn')} icon={<LuZoomIn />} onClick={zoomIn} isAtLimit={zoomLevel >= ZOOM_MAX} />
    </HStack>
  );
};
