export const buildItemsById = (items) => {
  const map = new Map();
  if (!Array.isArray(items)) return map;
  items.forEach((item) => {
    if (!item?.id) return;
    map.set(item.id, item);
  });
  return map;
};

export const parsePositiveOrder = (value) => {
  if (value === null || value === undefined || value === '') return NaN;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : NaN;
};

const sortFavoriteItems = (left, right) => {
  const leftOrder = parsePositiveOrder(left?.favorite_order);
  const rightOrder = parsePositiveOrder(right?.favorite_order);
  const hasLeftOrder = Number.isFinite(leftOrder);
  const hasRightOrder = Number.isFinite(rightOrder);

  if (hasLeftOrder && hasRightOrder && leftOrder !== rightOrder) {
    return leftOrder - rightOrder;
  }
  if (hasLeftOrder !== hasRightOrder) {
    return hasLeftOrder ? -1 : 1;
  }

  const favoriteTimeDiff = Number(right?.updated_at || 0) - Number(left?.updated_at || 0);
  if (favoriteTimeDiff !== 0) return favoriteTimeDiff;
  return String(right?.id || '').localeCompare(String(left?.id || ''));
};

export const buildFavoriteItemIds = (items) => (
  Array.isArray(items)
    ? items
      .filter((item) => item?.is_favorite)
      .sort(sortFavoriteItems)
      .map((item) => item.id)
    : []
);

export const buildItemDerivations = (items) => ({
  itemsById: buildItemsById(items),
});
