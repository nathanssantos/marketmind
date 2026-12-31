import { LAYOUT_TEMPLATES, type LayoutTemplateKey } from '@renderer/grid/layoutTemplates';
import { useLayoutStore } from '@renderer/store/layoutStore';
import { useState } from 'react';

const DEFAULT_TEMPLATE: LayoutTemplateKey = 'tradingSwing';

interface OpenForm {
  renamedLayoutId: string | null;
  name: string;
  template: LayoutTemplateKey;
}

export interface LayoutNameForm {
  isOpen: boolean;
  isRenaming: boolean;
  name: string;
  template: LayoutTemplateKey;
  openToCreate: () => void;
  openToRename: (layoutId: string, currentName: string) => void;
  changeName: (name: string) => void;
  changeTemplate: (key: string) => void;
  close: () => void;
  save: () => void;
}

const templateNamed = (key: string): (typeof LAYOUT_TEMPLATES)[number] | undefined =>
  LAYOUT_TEMPLATES.find((template) => template.key === key);

export const useLayoutNameForm = (): LayoutNameForm => {
  const [form, setForm] = useState<OpenForm | null>(null);
  const name = form?.name ?? '';
  const template = form?.template ?? DEFAULT_TEMPLATE;
  const renamedLayoutId = form?.renamedLayoutId ?? null;

  const changeForm = (change: Partial<OpenForm>): void => setForm((open) => (open ? { ...open, ...change } : open));
  const close = (): void => setForm(null);

  const changeTemplate = (key: string): void => {
    const chosen = templateNamed(key);
    if (chosen) changeForm({ template: chosen.key, name: chosen.defaultName });
  };

  const save = (): void => {
    const trimmedName = name.trim();
    if (!trimmedName) return;
    const { renameLayout, addLayout } = useLayoutStore.getState();
    if (renamedLayoutId) renameLayout(renamedLayoutId, trimmedName);
    else addLayout(trimmedName, template);
    close();
  };

  return {
    isOpen: form !== null,
    isRenaming: renamedLayoutId !== null,
    name,
    template,
    openToCreate: () => setForm({
      renamedLayoutId: null,
      name: templateNamed(DEFAULT_TEMPLATE)?.defaultName ?? '',
      template: DEFAULT_TEMPLATE,
    }),
    openToRename: (layoutId, currentName) => setForm({ renamedLayoutId: layoutId, name: currentName, template: DEFAULT_TEMPLATE }),
    changeName: (changed) => changeForm({ name: changed }),
    changeTemplate,
    close,
    save,
  };
};
