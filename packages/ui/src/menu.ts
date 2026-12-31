import { Menu as ChakraMenu } from '@chakra-ui/react';
import { MenuContent } from './menu-content';

export const Menu = {
  Root: ChakraMenu.Root,
  Trigger: ChakraMenu.Trigger,
  Positioner: ChakraMenu.Positioner,
  Content: MenuContent,
  Item: ChakraMenu.Item,
  ItemGroup: ChakraMenu.ItemGroup,
  ItemGroupLabel: ChakraMenu.ItemGroupLabel,
  Separator: ChakraMenu.Separator,
  ContextTrigger: ChakraMenu.ContextTrigger,
};
