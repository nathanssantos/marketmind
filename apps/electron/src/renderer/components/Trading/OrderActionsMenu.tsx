import type { Order } from '@marketmind/types';
import { getOrderId } from '@marketmind/utils';
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { LuX } from 'react-icons/lu';
import { OptionsMenu, type MenuOption } from './OptionsMenu';
import { isOpenTrade, restsOnTheExchange } from './orderHelpers';

export interface OrderActions {
  onCancel: (id: string) => void;
  onClose: (id: string) => void;
}

interface OrderActionsMenuProps extends OrderActions {
  order: Order;
  shownIn: 'card' | 'row';
}

const LAYOUTS = {
  card: { minW: '150px' },
  row: { minW: '120px', triggerSize: 'xs', isCompact: true, fontSize: 'sm' },
} as const;

export const OrderActionsMenu = ({ order, shownIn, onCancel, onClose }: OrderActionsMenuProps): ReactElement | null => {
  const { t } = useTranslation();
  const canCancel = restsOnTheExchange(order);
  const canClose = isOpenTrade(order);
  if (!canCancel && !canClose) return null;

  const options: MenuOption[] = [
    ...(canClose ? [{
      value: 'close',
      label: t('trading.orders.close'),
      icon: <LuX />,
      onSelect: () => onClose(getOrderId(order)),
      hasDividerBelow: canCancel && shownIn === 'card',
    }] : []),
    ...(canCancel ? [{
      value: 'cancel',
      label: t('trading.orders.cancel'),
      icon: <LuX />,
      onSelect: () => onCancel(getOrderId(order)),
      isDestructive: true,
    }] : []),
  ];

  return <OptionsMenu label={t('trading.orders.options')} options={options} {...LAYOUTS[shownIn]} />;
};
