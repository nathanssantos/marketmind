import { Alert as ChakraAlert } from '@chakra-ui/react';
import { AlertRoot } from './alert-root';

export const Alert = {
  Root: AlertRoot,
  Title: ChakraAlert.Title,
  Description: ChakraAlert.Description,
  Indicator: ChakraAlert.Indicator,
  Content: ChakraAlert.Content,
};
