import {
  TOUR_SECTIONS,
  type LegalParty,
  type SectionUpdate,
  type Tariff,
  type TourSection,
  type TourSections,
} from '@zaki/contracts';
import { sha256Hex } from '@zaki/fiscal-engine';
import type { TenantTx } from '../../../platform/database/index.js';
import {
  AppError,
  type DeviceContext,
  type DossierContext,
} from '../../../platform/kernel/index.js';
import {
  D,
  dateOrNull,
  dateText,
  findProducts,
  text4,
  type ProductRow,
} from '../../catalog-colisage/index.js';
import { addDays, DAYS_ALONE } from '../domain/series.js';
import type { CashVanDeps } from '../ports.js';
import { findTour, loadingSlip, type TourParts } from '../repository/tours.js';

type Slip = NonNullable<Awaited<ReturnType<typeof loadingSlip>>>;

/** The tour of this phone, if there is one, and what was put in the van for it. */
interface Preparation {
  readonly deps: CashVanDeps;
  readonly tx: TenantTx;
  readonly ctx: DossierContext;
  readonly device: DeviceContext['device'];
  readonly tour: { readonly row: TourParts; readonly slip: Slip } | null;
  /** The day the prices and rates are for. */
  readonly day: string;
}

/**
 * Everything a phone needs to work alone. Costs and margins are never part of it. Only the
 * sections whose content changed since the phone's last visit travel.
 */
export async function prepareTour(
  deps: CashVanDeps,
  request: DeviceContext,
  known: Partial<Record<TourSection, string>>,
): Promise<SectionUpdate[]> {
  const { tenantId, nodeId } = request.device;
  return deps.db.withTenant({ tenantId }, async (tx) => {
    const vehicle = await tx.vehicle.findFirst({ where: { nodeId } });
    if (!vehicle) throw new AppError('resource.not_found');
    const { dossierId } = vehicle;
    const ctx: DossierContext = {
      tenantId,
      dossierId,
      userId: null,
      requestId: request.requestId,
      now: request.now,
      fiscalDate: request.fiscalDate,
      entitlements: request.entitlements,
    };
    const current = await tx.vanTour.findFirst({
      where: { nodeId, status: { in: ['LOADED', 'OPEN'] } },
      orderBy: { id: 'desc' },
      select: { id: true },
    });
    const row = current && (await findTour(tx, ctx, current.id));
    const slip = row && (await loadingSlip(tx, row.id));
    const tour = row && slip ? { row, slip } : null;
    const p: Preparation = {
      ...{ deps, tx, ctx, device: request.device, tour },
      day: tour ? dateText(tour.row.tourDate) : request.fiscalDate,
    };
    const goods = await saleable(p);
    const { clients, tariffs } = await clientsAndTariffs(p, goods);
    const sections: TourSections = {
      company: await companyOf(p),
      device: await deviceOf(p),
      features: request.entitlements,
      rulesets: await rulesetsOf(p),
      products: goods.map(presentProduct),
      tariffs,
      clients,
      expenseCategories: await categoriesOf(p),
      tour: await planOf(p),
    };
    return TOUR_SECTIONS.flatMap((name) => {
      const data = sections[name];
      const hash = sha256Hex(JSON.stringify(data));
      return known[name] === hash ? [] : [{ name, hash, data } as SectionUpdate];
    });
  });
}

async function companyOf({ tx, ctx }: Preparation): Promise<TourSections['company']> {
  const d = await tx.dossier.findFirstOrThrow({ where: { id: ctx.dossierId } });
  const date = dateOrNull(d.blAuthorizationDate);
  return {
    id: d.id,
    legalName: d.legalName,
    legalNameAr: d.legalNameAr,
    tradeName: d.tradeName,
    legalForm: d.legalForm,
    activity: d.activityLabel,
    shareCapital: d.shareCapital && text4(D(d.shareCapital)),
    rc: d.rc,
    nif: d.nif,
    nis: d.nis,
    ai: d.ai,
    address: d.address,
    addressAr: d.addressAr,
    phone: d.phone,
    blAuthorization:
      d.blAuthorizationNo !== null && date !== null ? { number: d.blAuthorizationNo, date } : null,
    vanIssueMode: d.vanIssueMode,
  };
}

async function deviceOf({ tx, device }: Preparation): Promise<TourSections['device']> {
  const { nodeId, code } = device;
  const chain = await tx.iscaChain.findFirstOrThrow({ where: { nodeId } });
  const series = await tx.numberingSeries.findMany({
    where: { ownerNodeId: nodeId, status: 'OPEN' },
    orderBy: [{ fiscalYear: 'asc' }, { documentType: 'asc' }],
  });
  return {
    nodeId,
    code,
    chain: {
      chainId: chain.id,
      sequenceNo: chain.headSequenceNo.toString(),
      recordHash: chain.headHash,
    },
    series: series.map((s) => ({
      id: s.id,
      documentType: s.documentType as TourSections['device']['series'][number]['documentType'],
      prefix: s.prefix,
      seriesCode: s.seriesCode,
      fiscalYear: s.fiscalYear,
      padding: s.padding,
      lastValue: s.lastValue.toString(),
      lastIssueDate: dateOrNull(s.lastIssueDate),
    })),
  };
}

/** Today's law, and the one that may start while the van is on the road. */
async function rulesetsOf({ deps, tx, day }: Preparation): Promise<TourSections['rulesets']> {
  const today = await deps.fiscal.rulesetOn(tx, day);
  if (today.effectiveTo === null || today.effectiveTo > addDays(day, 2 * DAYS_ALONE)) {
    return [plain(today)];
  }
  const next = await tx.legalRuleset.findFirst({
    where: { status: 'PUBLISHED', effectiveFrom: new Date(addDays(today.effectiveTo, 1)) },
    select: { id: true },
  });
  return next ? [plain(today), plain(await deps.fiscal.rulesetById(tx, next.id))] : [plain(today)];
}
/** Drops `readonly`, which the wire format does not know. */
const plain = (ruleset: unknown) => structuredClone(ruleset) as TourSections['rulesets'][number];

/** Every product a client may hand back, not only what is loaded. */
async function saleable({ tx }: Preparation): Promise<ProductRow[]> {
  const ids = await tx.product.findMany({
    where: { kind: 'GOODS', status: 'ACTIVE' },
    select: { id: true },
  });
  const rows = await findProducts(
    tx,
    ids.map((row) => row.id),
  );
  return rows.sort((a, b) => a.sku.localeCompare(b.sku));
}

function presentProduct(p: ProductRow): TourSections['products'][number] {
  const base = p.productPackagings.find((k) => k.level === 'BASE');
  const usual = p.productPackagings.find((k) => k.isSalesDefault) ?? base;
  if (!usual) throw new Error(`Product ${p.sku} has no packaging`);
  return {
    id: p.id,
    sku: p.sku,
    nameFr: p.nameFr,
    nameAr: p.nameAr,
    tvaCode: p.tvaCode,
    allowsDecimals: p.baseUnit.allowsDecimals,
    salesPackagingId: usual.id,
    packagings: p.productPackagings.map((k) => ({
      id: k.id,
      labelFr: k.nameFr,
      labelAr: k.nameAr,
      factor: D(k.baseQuantity).toFixed(),
      isBase: k.level === 'BASE',
      barcodes: k.productBarcodes.map((b) => b.code),
    })),
  };
}

async function clientsAndTariffs(
  p: Preparation,
  goods: readonly ProductRow[],
): Promise<Pick<TourSections, 'clients' | 'tariffs'>> {
  const { deps, tx, ctx, tour, day } = p;
  const accounts = await tx.customerAccount.findMany({
    where: { dossierId: ctx.dossierId, partner: { archivedAt: null, isCustomer: true } },
    include: { partner: true },
  });
  accounts.sort((a, b) => a.partner.code.localeCompare(b.partner.code));
  const balances = new Map(
    (
      await tx.partnerBalance.findMany({ where: { dossierId: ctx.dossierId, side: 'CUSTOMER' } })
    ).map((row) => [row.partnerId, row]),
  );
  const open = Map.groupBy(
    (await deps.partners.ledger.allOpenItems(tx, ctx, 'CUSTOMER')).filter((item) =>
      D(item.remaining).gt(0),
    ),
    (item) => item.partnerId,
  );
  const stops = new Map(
    tour?.row.routeId
      ? (await tx.deliveryRouteStop.findMany({ where: { routeId: tour.row.routeId } })).map(
          (stop) => [stop.partnerId, stop.position],
        )
      : [],
  );
  const { tariffs, tariffOf } = await deps.catalog.tariffsFor(tx, ctx, {
    date: day,
    clients: accounts.map(({ partnerId, priceTierId }) => ({ partnerId, priceTierId })),
    productIds: [...new Set((tour?.slip.stockTransferLines ?? []).map((l) => l.productId))],
  });
  const hardBlock = ctx.entitlements.flags.hard_block_credit_limit;
  const clients = accounts.map((a): TourSections['clients'][number] => {
    const { partner } = a;
    const balance = balances.get(a.partnerId);
    const policy = a.creditPolicy === 'INHERIT' && hardBlock ? 'BLOCK' : a.creditPolicy;
    return {
      ...partyOf(partner),
      code: partner.code,
      kind: partner.kind,
      isRegular: a.isRegular,
      // The phone cannot check a certificate, so a sale without TVA is made in the office.
      isBlocked: a.isBlocked || partner.tvaExempt,
      flaggedForBouncedCheck: a.flaggedForBouncedCheck,
      tariffId: tariffOf.get(a.partnerId) ?? '',
      priceTierId: a.priceTierId,
      paymentTermDays: a.paymentTermDays,
      creditLimit: policy === 'UNLIMITED' ? null : text4(D(a.creditLimit)),
      blocksOnCreditLimit: policy === 'BLOCK',
      owed: text4(D(balance?.balance ?? '0').plus(D(balance?.uninvoicedDeliveries ?? '0'))),
      pendingInstruments: text4(D(balance?.checksInPortfolio ?? '0')),
      openItems: (open.get(a.partnerId) ?? []).map((item) => ({
        entryId: item.entryId,
        documentId: item.salesDocumentId,
        reference: item.reference ?? '',
        date: item.date,
        dueDate: item.dueDate,
        amount: item.amount,
        remaining: item.remaining,
      })),
      position: stops.get(a.partnerId) ?? null,
      note: a.isBlocked ? a.blockedReason : partner.tvaExempt ? 'Exonéré de TVA' : null,
    };
  });
  return { clients, tariffs: tariffs.map((t) => presentTariff(t, goods)) };
}

const partyOf = (row: {
  readonly id: string;
  readonly legalName: string;
  readonly legalNameAr: string | null;
  readonly tradeName: string | null;
  readonly legalForm: string | null;
  readonly activityLabel: string | null;
  readonly rc: string | null;
  readonly nif: string | null;
  readonly nis: string | null;
  readonly ai: string | null;
  readonly address: string | null;
  readonly addressAr: string | null;
  readonly phone: string | null;
}): LegalParty => ({
  id: row.id,
  legalName: row.legalName,
  legalNameAr: row.legalNameAr,
  tradeName: row.tradeName,
  legalForm: row.legalForm,
  activity: row.activityLabel,
  shareCapital: null,
  rc: row.rc,
  nif: row.nif,
  nis: row.nis,
  ai: row.ai,
  address: row.address,
  addressAr: row.addressAr,
  phone: row.phone,
});

/** From one list per packaging to one entry per product, which is how a phone looks prices up. */
function presentTariff(
  tariff: Awaited<ReturnType<CashVanDeps['catalog']['tariffsFor']>>['tariffs'][number],
  goods: readonly ProductRow[],
): Tariff {
  return {
    id: tariff.id,
    products: goods.flatMap((product) => {
      const own = new Set(product.productPackagings.map((k) => k.id));
      const prices = tariff.prices
        .filter((price) => own.has(price.packagingId))
        .flatMap(({ packagingId, steps }) =>
          steps.map((step) => ({
            id: step.priceListItemId,
            packagingId,
            minQuantity: step.minQuantity,
            unitPriceHt: step.unitPriceHt,
            discountRate: step.discountRate,
          })),
        );
      if (prices.length === 0) return [];
      const offers = tariff.promotions
        .filter((offer) => offer.productId === product.id)
        .map((offer) => ({
          promotionId: offer.id,
          kind: offer.kind,
          countedPackagingId: offer.packagingId,
          buyQuantity: offer.buyQuantity,
          isRepeatable: offer.isRepeatable,
          discountValue: offer.discountValue,
          free:
            offer.freeProductId !== null &&
            offer.freePackagingId !== null &&
            offer.freeQuantity !== null
              ? {
                  productId: offer.freeProductId,
                  packagingId: offer.freePackagingId,
                  quantity: offer.freeQuantity,
                }
              : null,
        }));
      return [{ productId: product.id, prices, offers }];
    }),
  };
}

async function categoriesOf({ tx }: Preparation): Promise<TourSections['expenseCategories']> {
  const rows = await tx.expenseCategory.findMany({
    where: { archivedAt: null },
    orderBy: { nameFr: 'asc' },
  });
  return rows.map((row) => ({ id: row.id, nameFr: row.nameFr, nameAr: row.nameAr }));
}

async function planOf({ tx, ctx, tour }: Preparation): Promise<TourSections['tour']> {
  if (!tour) return null;
  const { row, slip } = tour;
  const { driver, vehicle } = row;
  const { userId } = driver;
  const cashbox = await tx.treasuryAccount.findFirst({ where: { id: vehicle.cashboxId ?? '' } });
  const warehouse = await tx.warehouse.findFirstOrThrow({ where: { id: vehicle.warehouseId } });
  if (!cashbox || userId === null) throw new Error(`Tour ${row.id} was loaded without a drawer`);
  const last = await tx.dailyClosing.findFirst({
    where: { accountId: cashbox.id },
    orderBy: { zNumber: 'desc' },
  });
  const portfolio = ctx.entitlements.flags.enable_check_portfolio
    ? await tx.treasuryAccount.findFirst({
        where: { dossierId: ctx.dossierId, kind: 'CHECK_PORTFOLIO', archivedAt: null },
        select: { id: true, code: true },
      })
    : null;
  const tourDate = dateText(row.tourDate);
  const from = ctx.fiscalDate > tourDate ? ctx.fiscalDate : tourDate;
  return {
    id: row.id,
    number: row.number ?? '',
    status: row.status,
    tourDate,
    mustSyncBy: `${addDays(from, DAYS_ALONE)}T22:59:59.000Z`,
    route: row.route,
    driver: { id: driver.id, userId, fullName: driver.fullName, idNumber: driver.idCardNumber },
    vehicle: { id: vehicle.id, plate: vehicle.plate, label: vehicle.label },
    warehouse: { id: warehouse.id, code: warehouse.code, name: slip.fromWarehouse.name },
    cashbox: {
      id: cashbox.id,
      code: cashbox.code,
      openingBalance: text4(D(row.openingCash)),
      lastZNumber: last?.zNumber.toString() ?? '0',
      lastClosedOn: dateOrNull(last?.businessDate ?? null),
      cumulativeSalesTtc: text4(D(last?.cumulativeSalesTtc ?? '0')),
    },
    checkPortfolio: portfolio,
    loadingSlip: {
      transferId: slip.id,
      number: slip.number ?? '',
      date: dateText(slip.transferDate),
    },
    load: slip.stockTransferLines.map((l) => ({
      productId: l.productId,
      packagingId: l.packagingId,
      packagingQuantity: text4(D(l.packagingQuantity)),
      quantity: text4(D(l.quantity)),
      lotId: l.lotId,
      lotNumber: l.lot?.lotNumber ?? null,
      expiryDate: dateOrNull(l.lot?.expiryDate ?? null),
    })),
  };
}
