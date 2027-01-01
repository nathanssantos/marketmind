import { PasswordInput as BasePasswordInput, type PasswordInputProps as BasePasswordInputProps } from '@marketmind/ui';
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';

type PasswordInputProps = Omit<BasePasswordInputProps, 'showLabel' | 'hideLabel'>;

export const PasswordInput = (props: PasswordInputProps): ReactElement => {
  const { t } = useTranslation();
  return <BasePasswordInput {...props} showLabel={t('common.showPassword')} hideLabel={t('common.hidePassword')} />;
};
