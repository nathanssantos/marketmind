import { Table as ChakraTable } from '@chakra-ui/react';
import type { WithoutCssProp } from './without-css-prop';

export const TableRoot = (props: WithoutCssProp<ChakraTable.RootProps>) => (
  <ChakraTable.Root {...props} />
);

export const TableHeader = (props: WithoutCssProp<ChakraTable.HeaderProps>) => (
  <ChakraTable.Header {...props} />
);

export const TableBody = (props: WithoutCssProp<ChakraTable.BodyProps>) => (
  <ChakraTable.Body {...props} />
);

export const TableRow = (props: WithoutCssProp<ChakraTable.RowProps>) => (
  <ChakraTable.Row {...props} />
);

export const TableColumnHeader = (props: WithoutCssProp<ChakraTable.ColumnHeaderProps>) => (
  <ChakraTable.ColumnHeader {...props} />
);

export const TableCell = (props: WithoutCssProp<ChakraTable.CellProps>) => (
  <ChakraTable.Cell {...props} />
);
