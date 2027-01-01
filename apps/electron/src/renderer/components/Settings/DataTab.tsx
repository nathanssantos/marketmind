import { Stack } from '@chakra-ui/react';
import type { ReactElement } from 'react';
import { HeatmapAlwaysCollectSection } from './HeatmapAlwaysCollectSection';
import { KlineCooldownsSection } from './KlineCooldownsSection';
import { KlineMaintenanceSection } from './KlineMaintenanceSection';
import { KlineStorageSection } from './KlineStorageSection';
import { LayoutSnapshotsSection } from './LayoutSnapshotsSection';

export const DataTab = (): ReactElement => (
  <Stack gap={5}>
    <KlineMaintenanceSection />
    <KlineCooldownsSection />
    <KlineStorageSection />
    <LayoutSnapshotsSection />
    <HeatmapAlwaysCollectSection />
  </Stack>
);
