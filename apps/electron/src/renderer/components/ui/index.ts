// Tier-1 + Tier-2 primitives extracted into @marketmind/ui
// (v1.6 Track B.1 + B.2). Re-exported here so existing app-site imports
// (`@renderer/components/ui`) keep working without per-callsite churn.
export {
  Alert,
  Badge,
  BetaBadge,
  Button,
  Callout,
  Card,
  Checkbox,
  CloseButton,
  CollapsibleSection,
  ColorPicker,
  CreateActionButton,
  DataCard,
  DEFAULT_COLOR_PRESETS,
  Dialog,
  DialogActionTrigger,
  DialogBackdrop,
  DialogBody,
  DialogCloseTrigger,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogPositioner,
  DialogRoot,
  DialogSection,
  DialogTitle,
  Field,
  FieldHint,
  FormRow,
  FormSection,
  IconButton,
  Image,
  Input,
  Link,
  Logo,
  Menu,
  MetaText,
  MiniLineChart,
  NumberInput,
  PageTitle,
  PanelHeader,
  PasswordInput,
  Popover,
  ProgressBar,
  ProgressRoot,
  Radio,
  RadioGroup,
  RecordRow,
  SectionDescription,
  SectionTitle,
  Select,
  Separator,
  SidebarContainer,
  SidebarHeader,
  SidebarTabsHeader,
  Skeleton,
  Slider,
  Stat,
  StatRow,
  SubsectionTitle,
  Switch,
  Table,
  Tabs,
  Textarea,
  ToggleIconButton,
  TradingSideCard,
  type AlertRootProps,
  type BadgeProps,
  type BetaBadgeProps,
  type ButtonProps,
  type CalloutTone,
  type CheckboxProps,
  type CloseButtonProps,
  type CollapsibleSectionProps,
  type ColorPickerProps,
  type CreateActionButtonProps,
  type DialogSectionProps,
  type IconButtonProps,
  type ImageProps,
  type LinkProps,
  type MiniLineChartProps,
  type MiniLineChartReferenceLine,
  type MiniLineChartSeries,
  type NumberInputProps,
  type PasswordInputProps,
  type RadioGroupProps,
  type RadioProps,
  type SelectOption,
  type SelectProps,
  type SeparatorProps,
  type SkeletonProps,
  type TextareaProps,
  type ToggleIconButtonProps,
  type TradingSideCardProps,
} from '@marketmind/ui';

// Stays app-side — i18n / runtime-coupled (Tier 3).
export { ColorModeProvider, useColorMode } from './color-mode';
export { ConfirmationDialog } from './ConfirmationDialog';
export { CryptoIcon } from './CryptoIcon';
export { DialogShell, type DialogShellProps, type DialogSize } from './dialog-shell';
export { DirectionModeSelector } from './DirectionModeSelector';
export type { DirectionMode } from './DirectionModeSelector';
export { EmptyState } from './EmptyState';
export { ErrorMessage } from './ErrorMessage';
export { FormDialog } from './FormDialog';
export { GridEditOverlay } from './GridEditOverlay';
export { GridPanel } from './GridPanel';
export type { GridPanelMode, GridPanelProps, GridPanelWindowState } from './GridPanel';
export { GridWindow } from './GridWindow';
export type { GridWindowState } from './GridWindow';
export { AppLoader } from './AppLoader';
export { LoadingSpinner } from './LoadingSpinner';
export { MetricCard } from './MetricCard';
export { PasswordStrengthMeter } from './PasswordStrengthMeter';
export { PnLDisplay } from './PnLDisplay';
export { PopoverList, PopoverListHeader, PopoverSectionLabel, PopoverActionItem, PopoverToggleItem } from './popover-list';
export { PointTooltip, TooltipWrapper } from './Tooltip';
export { UnavailableForIndex } from './UnavailableForIndex';
