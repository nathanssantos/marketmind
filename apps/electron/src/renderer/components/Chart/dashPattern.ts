interface DashLengths {
  dash: number;
  gap: number;
}

export const dashPattern = ({ dash, gap }: DashLengths): number[] => [dash, gap];
