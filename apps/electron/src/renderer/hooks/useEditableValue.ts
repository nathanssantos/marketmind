import { useState, type Dispatch, type SetStateAction } from 'react';
import { useOnChange } from './useOnChange';

export const useEditableValue = <Value>(stored: Value): [Value, Dispatch<SetStateAction<Value>>] => {
  const [value, setValue] = useState(stored);
  useOnChange([stored], () => setValue(stored));
  return [value, setValue];
};
