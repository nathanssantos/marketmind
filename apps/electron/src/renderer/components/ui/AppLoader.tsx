import { Flex } from '@chakra-ui/react';
import { Logo } from '@marketmind/ui';

export const AppLoader = () => (
  <Flex
    align="center"
    justify="center"
    h="100vh"
    w="100%"
    bg="bg"
  >
    <Logo size={64} />
  </Flex>
);
