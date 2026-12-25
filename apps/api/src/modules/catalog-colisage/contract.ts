import type { $Enums, TenantTx } from '../../platform/database/index.js';
import type { DossierContext } from '../../platform/kernel/index.js';

export interface Catalog {
  /** Facts a document copies onto its lines. Throws `resource.not_found` for an unknown id. */
  products(tx: TenantTx, ids: readonly string[]): Promise<Map<string, ProductFacts>>;

  /**
   * Price rules of SPEC.md, section 7. Used by the price check, by drafts, and again at
   * validation. Bonus goods come back separately: the caller adds them as their own lines.
   */
  price(tx: TenantTx, ctx: DossierContext, request: PriceRequest): Promise<PriceResult>;

  /** The same rules worked out ahead, for a van that sells without network. */
  tariffsFor(tx: TenantTx, ctx: DossierContext, request: TariffRequest): Promise<Tariffs>;
}

export interface TariffRequest {
  readonly date: string;
  readonly clients: readonly { readonly partnerId: string; readonly priceTierId: string | null }[];
  readonly productIds: readonly string[];
}
export interface Tariffs {
  readonly tariffs: readonly Tariff[];
  /** Tariff of each client. */
  readonly tariffOf: ReadonlyMap<string, string>;
}
/** `steps` feed `priceLine()` of the fiscal engine as one source, `promotions` as its offers. */
export interface Tariff {
  readonly id: string;
  readonly prices: readonly {
    readonly packagingId: string;
    /** Rising quantities. The last one reached applies. */
    readonly steps: readonly {
      readonly minQuantity: string;
      readonly unitPriceHt: string;
      readonly discountRate: string;
      readonly priceListItemId: string | null;
    }[];
  }[];
  readonly promotions: readonly {
    readonly id: string;
    readonly kind: $Enums.PromotionKind;
    readonly productId: string;
    /** Packaging that is counted. Null: base units. */
    readonly packagingId: string | null;
    readonly buyQuantity: string;
    readonly freeProductId: string | null;
    readonly freePackagingId: string | null;
    readonly freeQuantity: string | null;
    readonly discountValue: string | null;
    readonly isRepeatable: boolean;
  }[];
}

export interface ProductFacts {
  readonly id: string;
  readonly sku: string;
  readonly kind: $Enums.ProductKind;
  readonly nameFr: string;
  readonly nameAr: string | null;
  readonly tvaCode: string;
  readonly tracksLots: boolean;
  /** A percentage. Null: no minimum. */
  readonly minMarginRate: string | null;
  readonly archived: boolean;
  readonly packagings: readonly {
    readonly id: string;
    readonly labelFr: string;
    readonly labelAr: string | null;
    /** Base units in one of this packaging. */
    readonly factor: string;
    readonly isBase: boolean;
  }[];
}

export interface PriceRequest {
  readonly date: string;
  /** Null for a counter sale to nobody in particular. */
  readonly partnerId: string | null;
  readonly priceTierId: string | null;
  readonly lines: readonly {
    readonly key: string;
    readonly productId: string;
    readonly packagingId: string;
    /** Number of packagings, not of base units. */
    readonly packagingQuantity: string;
  }[];
}
export interface PriceResult {
  readonly lines: readonly {
    readonly key: string;
    /** For one unit of the packaging, excluding tax, before discount. Null: no price is defined. */
    readonly unitPriceHt: string | null;
    readonly discountRate: string;
    readonly rule: 'CLIENT' | 'TIER' | 'BASE' | 'NONE';
    readonly priceListItemId: string | null;
    readonly promotionId: string | null;
  }[];
  readonly freeGoods: readonly {
    readonly forKey: string;
    readonly promotionId: string;
    readonly productId: string;
    readonly packagingId: string;
    readonly packagingQuantity: string;
  }[];
}
