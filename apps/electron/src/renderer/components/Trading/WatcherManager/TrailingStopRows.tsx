import { Box, Flex, HStack, Text, type BoxProps } from '@chakra-ui/react';
import { TimeframeSelector } from '@renderer/components/Chart/TimeframeSelector';
import { Slider, Switch } from '@renderer/components/ui';
import type { ComponentProps, ReactElement } from 'react';

interface RowTextProps {
  label: string;
  description?: string;
  compact: boolean;
}

const RowText = ({ label, description, compact }: RowTextProps): ReactElement => {
  const title = (
    <Text fontSize={compact ? 'xs' : 'sm'} fontWeight="medium">
      {label}
    </Text>
  );
  if (!description) return title;

  return (
    <Box>
      {title}
      {!compact && (
        <Text fontSize="xs" color="fg.muted">
          {description}
        </Text>
      )}
    </Box>
  );
};

const rowBox = (compact: boolean): Pick<BoxProps, 'p' | 'bg' | 'borderRadius'> => (compact ? { p: 2, bg: 'bg.subtle', borderRadius: 'md' } : {});

interface SwitchSettingProps extends RowTextProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  isPending: boolean;
}

export const SwitchSetting = ({ checked, onChange, isPending, ...text }: SwitchSettingProps): ReactElement => (
  <HStack justify="space-between" {...rowBox(text.compact)}>
    <RowText {...text} />
    <Switch
      checked={checked}
      onCheckedChange={onChange}
      disabled={isPending}
      size={text.compact ? 'sm' : undefined}
    />
  </HStack>
);

type IntervalSettingProps = RowTextProps & ComponentProps<typeof TimeframeSelector>;

export const IntervalSetting = ({ label, description, compact, ...selector }: IntervalSettingProps): ReactElement => (
  <Box {...rowBox(compact)}>
    <Flex justify="space-between" align="center">
      <RowText label={label} description={description} compact={compact} />
      <TimeframeSelector {...selector} />
    </Flex>
  </Box>
);

interface ModeSettingProps<Mode extends string> extends RowTextProps {
  mode: Mode;
  options: { value: Mode; label: string }[];
  activeColor: string;
  onChange: (mode: Mode) => void;
}

export const ModeSetting = <Mode extends string>({ mode, options, activeColor, onChange, ...text }: ModeSettingProps<Mode>): ReactElement => (
  <Box {...rowBox(text.compact)}>
    <Flex justify="space-between" align="center">
      <RowText {...text} />
      <HStack gap={1}>
        {options.map(({ value, label }) => (
          <Box
            key={value}
            as="button"
            px={2}
            py={0.5}
            fontSize="xs"
            fontWeight="semibold"
            borderRadius="full"
            cursor="pointer"
            bg={mode === value ? activeColor : 'bg.emphasized'}
            color={mode === value ? 'white' : 'fg.muted'}
            onClick={() => onChange(value)}
          >
            {label}
          </Box>
        ))}
      </HStack>
    </Flex>
  </Box>
);

interface RatioSettingProps extends RowTextProps {
  ratio: number;
  onChange: (ratio: number) => void;
  percentRange: { min: number; max: number };
  color: string;
}

export const RatioSetting = ({ ratio, onChange, percentRange, color, ...text }: RatioSettingProps): ReactElement => {
  const percent = ratio * 100;

  return (
    <Box {...rowBox(text.compact)}>
      <Flex justify="space-between" align="center" mb={text.compact ? 1 : 2}>
        <RowText {...text} />
        <Text fontSize={text.compact ? 'xs' : 'sm'} fontWeight="bold" color={color}>
          {percent.toFixed(1)}%
        </Text>
      </Flex>
      <Slider
        value={[percent]}
        onValueChange={([changed = percent]) => onChange(changed / 100)}
        {...percentRange}
        step={0.1}
      />
    </Box>
  );
};
