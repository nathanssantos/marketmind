import { Flex, Spinner } from '@chakra-ui/react';
import { MM } from '@marketmind/tokens';

export const LoadingSpinner = () => (
  <Flex justify="center" align="center" h="100%" w="100%" minH={MM.spinner.panel.py}>
    <Spinner size={MM.spinner.panel.size} />
  </Flex>
);
