import { Badge } from '@renderer/components/ui';

interface TestedTimeframesBadgeProps {
  timeframes: string[] | undefined;
}

export const TestedTimeframesBadge = ({ timeframes = [] }: TestedTimeframesBadgeProps) =>
  timeframes.length > 0 ? (
    <Badge size="xs" data-testid="tested-timeframes">
      {timeframes.join(', ')}
    </Badge>
  ) : null;
