export function normalizeStorehouseQuantity(value) {
  const quantity = Number(value);
  const scaled = quantity * 1_000_000;
  if (!Number.isFinite(quantity) || quantity <= 0 || !Number.isSafeInteger(Math.round(scaled)) || Math.abs(scaled - Math.round(scaled)) > 1e-6) return null;
  return quantity.toFixed(6);
}
