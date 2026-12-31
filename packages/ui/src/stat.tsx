import { Box, type BoxProps, HStack, Text } from '@chakra-ui/react';
import type { ReactNode } from 'react';
import type { WithoutCssProp } from './without-css-prop';

interface StatProps extends WithoutCssProp<BoxProps> {
    label: string;
    value: ReactNode;
    helpText?: ReactNode;
    valueColor?: string;
}

export const Stat = ({ label, value, helpText, valueColor, ...rest }: StatProps) => {
    return (
        <Box {...rest}>
            <Text fontSize="sm" color="fg.muted" mb={1}>
                {label}
            </Text>
            <Text fontSize="2xl" fontWeight="bold" color={valueColor}>
                {value}
            </Text>
            {helpText && (
                <Text fontSize="sm" color="fg.muted" mt={1}>
                    {helpText}
                </Text>
            )}
        </Box>
    );
};

interface StatRowProps {
    label: string;
    value: string | number;
}

export const StatRow = ({ label, value }: StatRowProps) => {
    return (
        <HStack>
            <Text fontSize="sm" color="fg.muted">
                {label}:
            </Text>
            <Text fontSize="sm" fontWeight="medium">
                {value}
            </Text>
        </HStack>
    );
};
