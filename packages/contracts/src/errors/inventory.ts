export const inventoryErrors = {
  /** `params`: sku, warehouse, missing, products. `fields` names every product that is short. */
  'inventory.insufficient_stock': 409,
  'inventory.warehouse_archived': 409,
  /** The user sees the warehouse, but may not take goods out of it or bring goods in. */
  'inventory.warehouse_forbidden': 403,
} as const satisfies Record<string, number>;
