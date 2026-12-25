import {
  allows,
  Amount,
  Box,
  Button,
  CheckField,
  EntryGrid,
  ErrorNotice,
  NetPanel,
  Notice,
  problemOf,
  useCellFocus,
  useShortcuts,
  useToast,
  Workspace,
} from '@zaki/ui';
import { api, type api as Api } from '@zaki/contracts';
import { algiersDate, formatAmount, formatRate } from '@zaki/i18n';
import { keyOf } from '@zaki/ui/data';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { useLocation } from 'wouter';
import { call, useAction, useApi } from '../api.js';
import { compare } from '../decimal.js';
import { NO_LOT, useFollowsLots, useKnownLot } from '../lots/columns.js';
import { GoodsEntry, SupplierPicker, useGoodsScan } from '../pickers/index.js';
import { useSession } from '../session.js';
import { useAllPages } from '../shared/all-pages.js';
import { useAutosave } from '../shared/autosave.js';
import { ChoiceDialog } from '../shared/choice-dialog.js';
import { ConfirmDialog } from '../shared/confirm-dialog.js';
import { InView } from '../shared/in-view.js';
import { useNames } from '../shared/names.js';
import { ChoiceFact, DateFact, SheetHead, TextFact } from '../shared/sheet.js';
import { useNextUnit } from '../shared/units.js';
import { PrimaryAction } from '../shell/primary-action.js';
import { DetailsDialog, PrintedTvaDialog } from './details-dialog.js';
import { KINDS, SUPPLIERS, type Purchase, type PurchaseType } from './documents.js';
import { newKey, oneMore, PurchaseStore, type PurchaseDraftLine } from './draft.js';
import { LotDialog } from './lot-dialog.js';
import { PackagingDialog } from './packaging-dialog.js';
import { toneOf, usePurchaseColumns, type PurchaseRow } from './lines.js';
import { useT } from './messages.js';
import { LinkStrip, PurchaseTotals, SupplierBlock, useNetLabel } from './parts.js';

/** Everything else that shows purchase figures, to be asked again after a validation. */
/** Three ways to buy without TVA, which the books keep apart. */
const EXEMPT: Partial<Record<string, 'tva.franchise' | 'tva.flat'>> = {
  FRANCHISE: 'tva.franchise',
  IFU_NONE: 'tva.flat',
};

const TOUCHED = [
  api.purchaseDocuments.list,
  api.purchaseDocuments.get,
  api.suppliers.list,
  api.suppliers.get,
  api.suppliers.statement,
  api.suppliers.products,
  api.products.search,
  api.stock.levels,
  api.stock.movements,
  api.lots.list,
  api.lots.expiring,
  api.packagingDeposits.balances,
  api.packagingDeposits.ofPartner,
  api.packagingDeposits.movements,
];

export function PurchaseEditor({
  type,
  start,
  onCreated,
  onLeave,
}: {
  type: PurchaseType;
  start?: Purchase;
  onCreated: (document: Purchase) => void;
  onLeave: () => void;
}) {
  const t = useT();
  const name = useNames();
  const toast = useToast();
  const cache = useQueryClient();
  const { can, access } = useSession();
  const lots = useFollowsLots();
  const knownLot = useKnownLot();
  const crates = allows({ module: 'packaging_deposits' }, access);
  const netLabel = useNetLabel();
  const [location, navigate] = useLocation();
  const created = useRef(onCreated);
  useEffect(() => {
    created.current = onCreated;
  });
  const [store] = useState(() => {
    let known = start !== undefined;
    return new PurchaseStore(call, start ?? type, (document) => {
      cache.setQueryData(
        keyOf(api.purchaseDocuments.get, { params: { id: document.id } }),
        document,
      );
      if (known) return;
      known = true;
      created.current(document);
    });
  });
  const state = useAutosave(store);
  const { document, supplier, header, lines, figures, pending } = state;

  // The supplier file comes back here with the supplier already chosen.
  const [given] = useState(() =>
    start ? null : new URLSearchParams(window.location.search).get('supplier'),
  );
  const supplierId = supplier?.id ?? given;
  const record = useApi(
    api.suppliers.get,
    { params: { id: supplierId ?? '' } },
    { enabled: supplierId !== null },
  );
  const known = useAllPages(
    api.suppliers.products,
    { params: { id: supplierId ?? '' }, query: {} },
    { enabled: supplierId !== null },
  );
  const warehouses = useApi(api.warehouses.list, {});
  const rates = useApi(api.legalRates.forDate, { query: { date: algiersDate(new Date()) } });
  const { container, focusCell } = useCellFocus();
  const entry = useRef<HTMLInputElement>(null);
  const [choosing, setChoosing] = useState(start === undefined);
  const [open, setOpen] = useState<'details' | 'discard' | 'tva' | 'packaging' | null>(null);
  const [tvaOf, setTvaOf] = useState<string | null>(null);
  const [lotOf, setLotOf] = useState<string | null>(null);
  const [refusal, setRefusal] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [current, setCurrent] = useState<string | null>(null);
  const toEntry = () => {
    entry.current?.focus();
  };
  const supplierNumber = useRef<HTMLInputElement>(null);
  /** The number on the supplier's paper is typed first. An order has none, and goes to its lines. */
  const afterSupplier = () => {
    if (supplierNumber.current?.value === '') supplierNumber.current.focus();
    else toEntry();
  };
  useEffect(() => {
    if (!record.data || store.snapshot().supplier) return;
    store.setSupplier({ id: record.data.id, name: record.data.legalName });
    setChoosing(false);
    entry.current?.focus();
  }, [record.data, store]);

  const priceOf = (productId: string, packagingId: string) =>
    known.data?.find((item) => item.productId === productId && item.packagingId === packagingId)
      ?.lastPriceHt ?? '0';
  const add = (hit: Api.ProductHit, packagingId?: string, scanned = false) => {
    const pack =
      hit.packagings.find(({ id }) => id === packagingId) ??
      hit.packagings.find((item) => item.isPurchaseDefault) ??
      hit.packagings[0];
    if (!pack) return undefined;
    const twin = store
      .snapshot()
      .lines.findLast((line) => line.productId === hit.id && line.packagingId === pack.id);
    if (scanned && twin) {
      const quantity = oneMore(twin.quantity);
      store.update(twin.key, { quantity });
      return quantity;
    }
    const key = newKey();
    store.insert({
      key,
      productId: hit.id,
      sku: hit.sku,
      name: hit.nameFr,
      nameAr: hit.nameAr,
      packagingId: pack.id,
      packFr: pack.nameFr,
      packAr: pack.nameAr,
      packQuantity: pack.baseQuantity,
      quantity: '1',
      unitPriceHt: priceOf(hit.id, pack.id),
      discountRate: '0',
      sourceLineId: null,
      tracksLots: hit.tracksLots ?? false,
      ...(lots ? NO_LOT : {}),
    });
    if (!scanned) focusCell(key, 'quantity');
    return undefined;
  };
  const tvaRates = rates.data?.content.tvaRates ?? [];
  /** Transport, loading, a deposit: a line that is not goods. */
  const addCharge = (text: string) => {
    const [usual] = tvaRates.toSorted((a, b) => compare(b.rate, a.rate));
    if (!usual) return;
    const key = newKey();
    store.insert({
      key,
      productId: null,
      sku: null,
      name: text,
      nameAr: null,
      packagingId: null,
      packFr: null,
      packAr: null,
      packQuantity: '1',
      quantity: '1',
      unitPriceHt: '0',
      discountRate: '0',
      tvaCode: usual.code,
      sourceLineId: null,
      tracksLots: false,
    });
    focusCell(key, 'price');
  };
  useGoodsScan((hit, packagingId) => add(hit, packagingId, true));

  const unitAfter = useNextUnit();
  const nextUnit = (line: {
    key: string;
    productId: string | null;
    packagingId: string | null;
  }) => {
    const { key, productId, packagingId } = line;
    if (productId === null) return;
    void unitAfter(productId, packagingId ?? undefined).then((pack) => {
      if (!pack) return;
      store.update(key, {
        packagingId: pack.id,
        packFr: pack.nameFr,
        packAr: pack.nameAr,
        packQuantity: pack.baseQuantity,
        unitPriceHt: priceOf(productId, pack.id),
      });
    });
  };
  /** A lot already in stock brings its dates: the same number with other dates is refused. */
  const nameLot = (line: PurchaseDraftLine, lotNumber: string | null) => {
    store.update(line.key, { lotNumber });
    if (lotNumber === null || line.productId === null) return;
    void knownLot(line.productId, lotNumber).then(
      (known) => {
        const now = store.snapshot().lines.find(({ key }) => key === line.key);
        if (!known || now?.lotNumber !== lotNumber || now.expiryDate) return;
        const { productionDate, expiryDate } = known;
        store.update(line.key, { productionDate, expiryDate });
      },
      // Only a convenience: the dates can still be typed.
      () => undefined,
    );
  };
  const warnings = document?.warnings ?? [];
  const rows = lines.map((line): PurchaseRow => {
    const own = figures.get(line.key);
    return {
      ...line,
      figures: own,
      fresh: !pending,
      warnings: own ? warnings.filter(({ params }) => params?.lineNo === String(own.lineNo)) : [],
    };
  });
  const columns = usePurchaseColumns(type, {
    nameLot,
    update: (key, change) => {
      store.update(key, change);
    },
    nextUnit,
    chooseTva: (line) => {
      setTvaOf(line.key);
    },
  });
  const currentLine = lines.find(({ key }) => key === current) ?? lines.at(-1);

  const receives = type === 'BON_RECEPTION' || type === 'FACTURE_FOURNISSEUR';
  const lotLine = type !== 'BON_COMMANDE' && currentLine?.tracksLots ? currentLine : undefined;
  const validate = async () => {
    if (busy) return;
    const typing = globalThis.document.activeElement;
    if (typing instanceof HTMLElement) typing.blur();
    const refused = container.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
    if (refused) {
      refused.focus();
      return;
    }
    if (!supplier) {
      setChoosing(true);
      return;
    }
    if (store.snapshot().lines.length === 0) {
      toast(t('validate.empty'), 'bad');
      toEntry();
      return;
    }
    const bare = receives && lines.find((line) => line.tracksLots && line.lotNumber === null);
    if (bare) {
      toast(t('validate.lot', { product: bare.sku ?? bare.name }), 'bad');
      focusCell(bare.key, 'lot');
      return;
    }
    setBusy(true);
    setRefusal(null);
    try {
      const shown = document?.netPayable;
      const wasPending = store.snapshot().pending;
      const saved = await store.flush();
      if (!saved) return;
      // Nobody validates a total they have not seen.
      if (wasPending && shown !== undefined && compare(shown, saved.netPayable) !== 0) {
        toast(t('validate.newTotal', { total: formatAmount(saved.netPayable) }));
        if (typing instanceof HTMLElement) typing.focus();
        return;
      }
      const done = await call(api.purchaseDocuments.validate, {
        params: { id: saved.id },
        body: { version: saved.version },
      }).catch((error: unknown) => {
        setRefusal(error);
        if (problemOf(error).code === 'purchasing.supplier_reference_missing') {
          supplierNumber.current?.focus();
        }
      });
      if (!done) return;
      toast(t('validate.done', { number: done.number ?? '' }));
      cache.setQueryData(keyOf(api.purchaseDocuments.get, { params: { id: done.id } }), done);
      for (const endpoint of TOUCHED) {
        void cache.invalidateQueries({ queryKey: keyOf(endpoint) });
      }
    } catch {
      // The save failed; its notice is already on the screen.
    } finally {
      setBusy(false);
    }
  };
  const discard = useAction(api.purchaseDocuments.discard, {
    refresh: [api.purchaseDocuments.list],
    onDone: () => {
      navigate(KINDS[type].path);
    },
  });

  useShortcuts([
    {
      combo: 'F4',
      label: t('supplier.key'),
      run: () => {
        setChoosing(true);
      },
    },
    {
      combo: 'F6',
      label: t('key.unit'),
      run: () => {
        if (currentLine && currentLine.sourceLineId === null) nextUnit(currentLine);
      },
    },
    ...(lots && type !== 'BON_COMMANDE'
      ? [
          {
            combo: 'F7',
            label: t('key.lot'),
            run: () => {
              if (lotLine) setLotOf(lotLine.key);
            },
          },
        ]
      : []),
    {
      combo: 'F8',
      label: t('key.discount'),
      run: () => {
        if (currentLine) focusCell(currentLine.key, 'discount');
      },
    },
    {
      combo: 'Ctrl+D',
      label: t('details.key'),
      run: () => {
        setOpen('details');
      },
    },
    { combo: 'Escape', label: t('action.close'), run: onLeave },
  ]);

  const depots = (warehouses.data?.items ?? []).filter((item) => !item.isArchived);
  const depotId =
    header.warehouseId ?? document?.warehouseId ?? depots.find((item) => item.isDefault)?.id ?? '';
  const lotEdited = lines.find(({ key }) => key === lotOf);
  const credit = type === 'AVOIR_FOURNISSEUR';
  const order = type === 'BON_COMMANDE';
  const identity = warnings.find(({ code }) => code === 'supplier_identity_incomplete');
  const cash = warnings.find(({ code }) => code === 'cash_over_limit');
  const refused = refusal === null ? undefined : problemOf(refusal);
  return (
    <>
      <Workspace
        aside={
          document && (
            <>
              <Box
                title={t('total.title')}
                action={
                  (type === 'FACTURE_FOURNISSEUR' || credit) && (
                    <Button
                      variant="quiet"
                      className="text-[13px]"
                      onClick={() => {
                        setOpen('tva');
                      }}
                    >
                      {t('tva.adjust')}
                    </Button>
                  )
                }
              >
                <PurchaseTotals document={document} />
              </Box>
              {crates && (
                <Box
                  title={t('packaging.title')}
                  action={
                    <Button
                      variant="quiet"
                      className="text-[13px]"
                      onClick={() => {
                        setOpen('packaging');
                      }}
                    >
                      {t('action.edit')}
                    </Button>
                  }
                >
                  <p className="text-ink2">
                    {t(
                      document.packagingDepositsTyped
                        ? 'packaging.typed'
                        : (document.packagingDeposits?.length ?? 0) > 0
                          ? 'packaging.computed'
                          : 'packaging.none',
                    )}
                  </p>
                </Box>
              )}
              {credit && (
                <Box title={t('return.title')}>
                  <CheckField
                    label={t('return.goods')}
                    hint={t('return.hint')}
                    checked={header.returnsGoods ?? false}
                    onChange={(returnsGoods) => {
                      store.setHeader({ returnsGoods });
                    }}
                  />
                </Box>
              )}
              <NetPanel label={netLabel(document)} below={t('dza')}>
                {formatAmount(document.netPayable)}
              </NetPanel>
            </>
          )
        }
      >
        <SheetHead
          title={t(`paper.${type}`)}
          state={t(
            state.error
              ? 'draft.unsaved'
              : pending && supplier && lines.length > 0
                ? 'draft.saving'
                : 'draft.hint',
          )}
          party={
            choosing ? (
              <SupplierPicker
                onChoose={(chosen) => {
                  store.setSupplier({ id: chosen.id, name: chosen.legalName });
                  setChoosing(false);
                  setRefusal(null);
                  afterSupplier();
                }}
                {...(supplier
                  ? {
                      onLeave: () => {
                        setChoosing(false);
                        toEntry();
                      },
                    }
                  : {})}
                {...(can(api.suppliers.create)
                  ? {
                      onCreate: (typed: string) => {
                        navigate(
                          `${SUPPLIERS}/new?name=${encodeURIComponent(typed)}&back=${encodeURIComponent(location)}`,
                        );
                      },
                    }
                  : {})}
              />
            ) : (
              supplier && <SupplierBlock withKey supplier={record.data} fallback={supplier.name} />
            )
          }
          facts={
            <div
              className="grid w-full max-w-[330px] content-start"
              onKeyDown={(event) => {
                // Enter goes from field to field, then to the lines, as it does in the grid.
                if (event.key !== 'Enter' || !(event.target instanceof HTMLInputElement)) return;
                event.preventDefault();
                const fields = [...event.currentTarget.querySelectorAll('input')];
                const next = fields[fields.indexOf(event.target) + 1];
                if (next) next.focus();
                else toEntry();
              }}
            >
              {order ? (
                <DateFact
                  label={t('head.expectedOn')}
                  value={header.expectedOn ?? null}
                  onChange={(expectedOn) => {
                    store.setHeader({ expectedOn });
                  }}
                />
              ) : (
                <>
                  <TextFact
                    ref={supplierNumber}
                    label={t('head.supplierNumber')}
                    value={header.supplierNumber ?? ''}
                    onChange={(typed) => {
                      setRefusal(null);
                      store.setHeader({ supplierNumber: typed || null });
                    }}
                  />
                  <DateFact
                    label={t('head.supplierDate')}
                    value={header.supplierDate ?? null}
                    onChange={(supplierDate) => {
                      setRefusal(null);
                      store.setHeader({ supplierDate });
                    }}
                  />
                </>
              )}
              {type === 'FACTURE_FOURNISSEUR' && (
                <DateFact
                  label={t('head.due')}
                  value={header.dueDate ?? document?.dueDate ?? null}
                  onChange={(dueDate) => {
                    store.setHeader({ dueDate });
                  }}
                />
              )}
              {depots.length > 1 && (
                <ChoiceFact
                  label={t('column.warehouse')}
                  value={depotId}
                  options={depots
                    .filter((item) => item.canReceive)
                    .map((item) => ({ value: item.id, label: name(item.name, item.nameAr) }))}
                  onChange={(warehouseId) => {
                    store.setHeader({ warehouseId });
                  }}
                />
              )}
            </div>
          }
          chain={document && document.links.length > 0 && <LinkStrip document={document} />}
        />
        {Boolean(state.error) && (
          <ErrorNotice
            error={state.error}
            onRetry={() => {
              void store.flush().catch(() => null);
            }}
          />
        )}
        {refused && (
          <InView>
            <ErrorNotice error={refusal} />
          </InView>
        )}
        {!refused && identity && supplier && (
          <Notice
            tone="warn"
            action={
              can(api.suppliers.update) && (
                <Button
                  onClick={() => {
                    navigate(`${SUPPLIERS}/${supplier.id}?back=${encodeURIComponent(location)}`);
                  }}
                >
                  {t('supplier.complete')}
                </Button>
              )
            }
          >
            {t('warning.identity')}
          </Notice>
        )}
        {!refused && cash && (
          <Notice tone="warn">
            {t('warning.cash')} {cash.params?.limit && <Amount value={cash.params.limit} unit />}
          </Notice>
        )}
        <EntryGrid
          label={t('lines.title')}
          columns={columns}
          rows={rows}
          rowKey={(row) => row.key}
          rowTone={toneOf}
          container={container}
          onCurrent={(row) => {
            setCurrent(row?.key ?? null);
          }}
          onRemove={(row) => {
            store.remove(row.key);
          }}
          onEnd={toEntry}
          minWidth={lots ? 1000 : 860}
          entry={
            <GoodsEntry
              count={lines.length}
              clientId={undefined}
              inputRef={entry}
              onChoose={(hit) => {
                add(hit);
              }}
              onFreeText={addCharge}
              onUp={() => {
                const last = lines.at(-1);
                if (last) focusCell(last.key, 'quantity');
              }}
            />
          }
        />
        <div className="mt-auto flex flex-wrap items-center gap-x-5 px-5 py-2 text-[13px]">
          <Button
            variant="quiet"
            className="text-[13px]"
            onClick={() => {
              setOpen('details');
            }}
          >
            {t('details.title')}
          </Button>
          {document && can(api.purchaseDocuments.discard) && (
            <Button
              variant="quiet"
              className="text-[13px]"
              onClick={() => {
                setOpen('discard');
              }}
            >
              {t('draft.discard')}
            </Button>
          )}
        </div>
      </Workspace>
      {can(api.purchaseDocuments.validate) && (
        <PrimaryAction busy={busy} onRun={() => void validate()}>
          {t(`validate.${type}`)}
        </PrimaryAction>
      )}
      {open === 'details' && (
        <DetailsDialog
          type={type}
          header={header}
          onSave={(change) => {
            store.setHeader(change);
            setOpen(null);
          }}
          onClose={() => {
            setOpen(null);
          }}
        />
      )}
      {open === 'packaging' && document && (
        <PackagingDialog
          document={document}
          onSave={(items) => {
            store.setPackaging(items);
            setOpen(null);
          }}
          onClose={() => {
            setOpen(null);
          }}
        />
      )}
      {lotEdited && (
        <LotDialog
          line={lotEdited}
          onSave={(fields) => {
            store.update(lotEdited.key, fields);
            setLotOf(null);
            focusCell(lotEdited.key, 'price');
          }}
          onSplit={() => {
            const twin = newKey();
            store.split(lotEdited.key, twin);
            setLotOf(null);
            focusCell(twin, 'quantity');
          }}
          onClose={() => {
            setLotOf(null);
          }}
        />
      )}
      {open === 'tva' && document && (
        <PrintedTvaDialog
          taxes={document.taxes}
          onSave={(supplierTva) => {
            store.setHeader({ supplierTva });
            setOpen(null);
          }}
          onClose={() => {
            setOpen(null);
          }}
        />
      )}
      {open === 'discard' && document && (
        <ConfirmDialog
          danger
          title={t('draft.discard')}
          confirm={t('draft.discard')}
          error={discard.error}
          busy={discard.isPending}
          onConfirm={() => {
            void store.flush().then((saved) => {
              discard.mutate({
                params: { id: document.id },
                body: { version: (saved ?? document).version },
              });
            });
          }}
          onClose={() => {
            setOpen(null);
          }}
        >
          <p>{t('draft.discardText')}</p>
        </ConfirmDialog>
      )}
      {tvaOf && (
        <ChoiceDialog
          title={t('column.vat')}
          current={lines.find(({ key }) => key === tvaOf)?.tvaCode}
          choices={tvaRates.map((rate) => ({
            key: rate.code,
            label: rate.isExempt ? t(EXEMPT[rate.code] ?? 'tva.exempt') : formatRate(rate.rate),
          }))}
          onChoose={(tvaCode) => {
            store.update(tvaOf, { tvaCode });
            setTvaOf(null);
            focusCell(tvaOf, 'price');
          }}
          onClose={() => {
            setTvaOf(null);
          }}
        />
      )}
    </>
  );
}
