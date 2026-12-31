export interface CategoryGroup<Category extends string, Item> {
  category: Category;
  titleKey: string;
  items: Item[];
}

interface GroupingRules<Category extends string, Item> {
  order: readonly Category[];
  categoryOf: (item: Item) => Category | undefined;
  titleKeyPrefix: string;
}

export const groupByCategory = <Category extends string, Item>(
  items: Item[],
  { order, categoryOf, titleKeyPrefix }: GroupingRules<Category, Item>,
): CategoryGroup<Category, Item>[] =>
  order
    .map((category) => ({
      category,
      titleKey: `${titleKeyPrefix}.${category}`,
      items: items.filter((item) => categoryOf(item) === category),
    }))
    .filter((group) => group.items.length > 0);
