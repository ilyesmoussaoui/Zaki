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
