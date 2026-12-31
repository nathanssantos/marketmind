import { Select } from '@renderer/components/ui';
import type { OrdersFilterOption } from '@renderer/store/uiStore';
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';

interface OrdersStatusSelectProps {
  value: OrdersFilterOption;
  onChange: (value: OrdersFilterOption) => void;
  usePortal?: boolean;
}

export const OrdersStatusSelect = ({ value, onChange, usePortal }: OrdersStatusSelectProps): ReactElement => {
  const { t } = useTranslation();

  return (
    <Select
      size="xs"
      value={value}
      onChange={(chosen) => onChange(chosen as OrdersFilterOption)}
      options={[
        { value: 'all', label: t('trading.orders.allStatuses') },
        { value: 'pending', label: t('trading.orders.statusPending') },
        { value: 'active', label: t('trading.orders.statusActive') },
        { value: 'filled', label: t('trading.orders.statusFilled') },
        { value: 'closed', label: t('trading.orders.statusClosed') },
        { value: 'cancelled', label: t('trading.orders.statusCancelled') },
        { value: 'expired', label: t('trading.orders.statusExpired') },
      ]}
      {...(usePortal ? { usePortal } : {})}
    />
  );
};
