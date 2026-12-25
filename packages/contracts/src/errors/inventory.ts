export const inventoryErrors = {
  /** `params`: sku, warehouse, missing, products. `fields` names every product that is short. */
  'inventory.insufficient_stock': 409,
  'inventory.warehouse_archived': 409,
  /** The user sees the warehouse, but may not take goods out of it or bring goods in. */
  'inventory.warehouse_forbidden': 403,
  'inventory.already_reversed': 409,
  /** A full count is validated only once every line is counted. `params.missing`: how many are not. */
  'inventory.count_incomplete': 409,
  /** Goods were found that never came in, so nobody knows what they cost. */
  'inventory.cost_unknown': 409,
} as const satisfies Record<string, number>;
