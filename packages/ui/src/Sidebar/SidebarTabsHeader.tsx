import { Flex } from '@chakra-ui/react';
import type { ReactNode } from 'react';

interface SidebarTabsHeaderProps {
    children: ReactNode;
    closeAction?: ReactNode;
}

export const SidebarTabsHeader = ({ children, closeAction }: SidebarTabsHeaderProps) => (
    <Flex>
        {children}
        {closeAction && (
            <Flex align="center" mr={1} mt={0.5}>
                {closeAction}
            </Flex>
        )}
    </Flex>
);
