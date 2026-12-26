import {
  allows,
  Box,
  Button,
  EntryGrid,
  ErrorNotice,
  Figure,
  NetPanel,
  useCellFocus,
  useShortcuts,
  useToast,
  Workspace,
  type Shortcut,
} from '@zaki/ui';
import { api } from '@zaki/contracts';
import { formatAmount } from '@zaki/i18n';
import { keyOf } from '@zaki/ui/data';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation } from 'wouter';
import { call, useApi } from '../api.js';
import { compare, isZero } from '../decimal.js';
import { ClientPicker, GoodsEntry, useGoodsScan } from '../pickers/index.js';
import { printsWithValidation } from '../desk/print-choice.js';
import { PackagingBox, PackagingDialog } from '../packaging/index.js';
import { useSession } from '../session.js';
import { useNextUnit } from '../shared/units.js';
import { PrimaryAction } from '../shell/primary-action.js';
import { ChoiceDialog } from '../shared/choice-dialog.js';
import { useAutosave } from '../shared/autosave.js';
import { useNames } from '../shared/names.js';
import { ChoiceFact, SheetHead } from '../shared/sheet.js';
import {
  CreditBox,
  dueOf,
  modeOf,
  NO_PAYMENT,
  paymentBody,
  PaymentBox,
  PrepaidBox,
  PrepaidLines,
  TotalsLines,
  usePayment,
  type Mode,
} from './aside.js';
import { followBonus } from './bonus.js';
import { DetailsDialog } from './details-dialog.js';
import { KINDS, type DocumentType, type SalesDocument } from './documents.js';
import { DraftStore, lacksPrice, newKey, oneMore, sameGoods, type DraftLine } from './draft.js';
import { ChainStrip, ClientBlock, HeadFacts } from './head.js';
import { toneOf, useLineColumns, type LineRow } from './lines.js';
import { useT } from './messages.js';
import {
  Blockers,
  DiscardDialog,
  RefusalApproval,
  PortalNotice,
  RefusalNotice,
  useValidation,
  type Receipt,
} from './validation.js';

/** An avoir is made from its invoice, never written. */
export type DraftType = Exclude<DocumentType, 'AVOIR'>;

/**
 * A document being written, without a mouse: F4 the client, F2 the goods, Enter from cell to
 * cell, F9 to validate. It is saved by itself.
 */
export function DraftEditor({
  type,
  start,
  onCreated,
  onValidated,
  onLeave,
}: {
  type: DraftType;
  /** An existing draft. Without it the paper is blank. */
  start?: SalesDocument;
  onCreated: (document: SalesDocument) => void;
  onValidated: (document: SalesDocument, receipt: Receipt | null) => void;
  onLeave: () => void;
}) {
  const t = useT();
  const name = useNames();
  const toast = useToast();
  const cache = useQueryClient();
  const { access, can, me } = useSession();
  const [location, navigate] = useLocation();

  const created = useRef(onCreated);
  useEffect(() => {
    created.current = onCreated;
  });
  const [store] = useState(() => {
    let known = start !== undefined;
    return new DraftStore(call, start ?? type, (document) => {
      cache.setQueryData(keyOf(api.salesDocuments.get, { params: { id: document.id } }), document);
      if (known) return;
      known = true;
      created.current(document);
    });
  });
  const state = useAutosave(store);
  const { document, client, header, lines, figures, pending } = state;

  // The client file and the "new client" form come back here with the client already chosen.
  const [given] = useState(() =>
    start ? null : new URLSearchParams(window.location.search).get('client'),
  );
  const arriving = useApi(
    api.clients.get,
    { params: { id: given ?? '' } },
    { enabled: given !== null && client === null && can(api.clients.get) },
  );
  useEffect(() => {
    const found = arriving.data;
    if (!found || store.snapshot().client) return;
    store.setClient({ id: found.id, name: found.legalName, nameAr: found.legalNameAr });
    setChoosingClient(false);
    entry.current?.focus();
  }, [arriving.data, store]);

  const { container, focusCell } = useCellFocus();
  const entry = useRef<HTMLInputElement>(null);
  // An order just turned into a delivery, or a draft opened again: the hands stay on the keys.
  const reopened = start !== undefined;
  useEffect(() => {
    if (reopened) entry.current?.focus();
  }, [reopened]);
  const modes = useRef<HTMLDivElement>(null);
  const [current, setCurrent] = useState<string | null>(null);
  const [choosingClient, setChoosingClient] = useState(start === undefined);
  const [open, setOpen] = useState<'details' | 'discard' | 'packaging' | null>(null);
  const [depotOf, setDepotOf] = useState<string | null>(null);
  const [payment, setPayment] = useState(NO_PAYMENT);
  const [missing, setMissing] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const warehouses = useApi(api.warehouses.list, {});
  const tiers = useApi(api.priceTiers.list, {}, { enabled: can(api.priceTiers.list) });
  const record = useApi(
    api.clients.get,
    { params: { id: client?.id ?? '' } },
    { enabled: client !== null && can(api.clients.get) },
  );
  const depots = useMemo(
    () => new Map(warehouses.data?.items.map((item) => [item.id, item.code])),
    [warehouses.data],
  );
  const promotions = allows({ flag: 'enable_promo_free_units' }, access);
  const crates = allows({ module: 'packaging_deposits' }, access);
  // The goods of a van leave it through its tour, not through a sale at the office.
  const sources = (warehouses.data?.items ?? []).filter((item) => item.kind !== 'VAN');
  const severalDepots = allows({ module: 'multi_warehouse' }, access) && sources.length > 1;

  const mode: Mode = modeOf(header.paymentTerms ?? document?.paymentTerms ?? null);
  const paying = usePayment(type === 'FACTURE' ? document : null, mode, payment);
  const isPrepaid = document !== null && document.prepayments.length > 0 && isZero(dueOf(document));
  const validation = useValidation(({ document: done, receipts: [receipt] }) => {
    onValidated(
      done,
      // The change is for the counter only: the cash put down is not sent.
      receipt ? { ...receipt, change: paying.change ?? receipt.change } : null,
    );
  });

  const toEntry = () => {
    entry.current?.focus();
  };
  const bonus = (key: string) => {
    // A promotion that cannot be read now is not lost: the server has the last word on prices.
    if (promotions && can(api.pricing.quote)) void followBonus(call, store, key).catch(() => null);
  };
  /** Returns the new quantity when a scan added to a line that was already there. */
  const add = (hit: api.ProductHit, packagingId?: string, scanned = false): string | undefined => {
    const pack =
      hit.packagings.find(({ id }) => id === (packagingId ?? hit.price?.packagingId)) ??
      hit.packagings.find(({ isSalesDefault }) => isSalesDefault) ??
      hit.packagings[0];
    if (!pack) return undefined;
    const twin = scanned ? sameGoods(store.snapshot().lines, hit.id, pack.id) : undefined;
    if (twin) {
      const quantity = oneMore(twin);
      store.update(twin.key, { quantity });
      bonus(twin.key);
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
      packagingLabel: pack.nameFr,
      packagingLabelAr: pack.nameAr,
      unitFactor: pack.baseQuantity,
      quantity: '1',
      needsPrice: hit.price === null,
      isFreeGoods: false,
    });
    bonus(key);
    if (!scanned) focusCell(key, 'quantity');
    return undefined;
  };
  const addText = (text: string) => {
    const key = newKey();
    store.insert({
      key,
      productId: null,
      sku: null,
      name: text,
      nameAr: null,
      description: text,
      packagingLabel: null,
      packagingLabelAr: null,
      unitFactor: '1',
      quantity: '1',
      unitPriceHt: '0',
      isFreeGoods: false,
    });
    focusCell(key, 'price');
  };

  useGoodsScan((product, packagingId) => add(product, packagingId, true), {
    clientId: client?.id,
  });

  const unitAfter = useNextUnit();
  const nextUnit = (line: DraftLine) => {
    const { productId } = line;
    if (productId === null || line.isFreeGoods) return;
    void unitAfter(productId, line.packagingId).then((pack) => {
      if (!pack) return;
      store.update(line.key, {
        packagingId: pack.id,
        packagingLabel: pack.nameFr,
        packagingLabelAr: pack.nameAr,
        unitFactor: pack.baseQuantity,
        // The typed price was for the other unit.
        unitPriceHt: undefined,
        needsPrice: undefined,
      });
      bonus(line.key);
    });
  };

  const rows: LineRow[] = lines.map((line) => ({
    ...line,
    figures: figures.get(line.key),
    fresh: !pending,
  }));
  const columns = useLineColumns({
    warehouses: depots,
    movesStock: type === 'BL' || type === 'FACTURE',
    shortages: validation.shortages,
    actions: {
      update: (key, change) => {
        store.update(key, change);
        if ('quantity' in change) bonus(key);
      },
      nextUnit,
      chooseWarehouse: (line) => {
        setDepotOf(line.key);
      },
    },
  });
  const currentLine = lines.find(({ key }) => key === current) ?? lines.at(-1);

  const validate = async () => {
    if (busy) return;
    // The cell being typed counts too. When it refuses its text, it keeps the cursor and says so.
    const typing = globalThis.document.activeElement;
    if (typing instanceof HTMLElement) typing.blur();
    const refused = container.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
    if (refused) {
      refused.focus();
      return;
    }
    if (!client) {
      setChoosingClient(true);
      return;
    }
    setBusy(true);
    try {
      const shown = document?.owedAmount;
      const wasPending = store.snapshot().pending;
      const saved = await store.flush();
      const unpriced = store.snapshot().lines.find(lacksPrice);
      if (unpriced) {
        toast(t('validate.noPrice', { product: unpriced.sku ?? unpriced.name }), 'bad');
        focusCell(unpriced.key, 'price');
        return;
      }
      if (!saved) return;
      if (saved.blockers.includes('NO_LINES')) {
        toast(t('validate.empty'), 'bad');
        toEntry();
        return;
      }
      // Nobody validates a total they have not seen.
      if (wasPending && shown !== undefined && compare(shown, saved.owedAmount) !== 0) {
        toast(t('validate.newTotal', { total: formatAmount(saved.owedAmount) }));
        if (typing instanceof HTMLElement) typing.focus();
        return;
      }
      const paid = type === 'FACTURE' ? paymentBody(mode, payment, paying) : { body: undefined };
      if ('missing' in paid) {
        setMissing(paid.missing);
        setTimeout(() => {
          globalThis.document.querySelector<HTMLElement>('aside [aria-invalid="true"]')?.focus();
        });
        return;
      }
      await validation.run(saved.id, {
        version: saved.version,
        expectedTotalTtc: saved.totals.ttc,
        ...(paid.body ? { payment: paid.body } : {}),
      });
    } catch {
      // The save failed; its notice is already on the screen.
    } finally {
      setBusy(false);
    }
  };

  const keys: Shortcut[] = [
    {
      combo: 'F4',
      label: t('key.client'),
      run: () => {
        setChoosingClient(true);
      },
    },
    {
      combo: 'F6',
      label: t('key.unit'),
      run: () => {
        if (currentLine) nextUnit(currentLine);
      },
    },
    {
      combo: 'F8',
      label: t('key.discount'),
      run: () => {
        if (currentLine) focusCell(currentLine.key, 'discount');
      },
    },
    ...(crates && document
      ? [
          {
            combo: 'F7',
            label: t('packaging.key'),
            run: () => {
              setOpen('packaging');
            },
          },
        ]
      : []),
    ...(type === 'FACTURE' && !isPrepaid
      ? [
          {
            combo: 'F10',
            label: t('payment.title'),
            run: () => modes.current?.querySelector<HTMLElement>(':checked')?.focus(),
          },
        ]
      : []),
    {
      combo: 'Ctrl+D',
      label: t('details.key'),
      run: () => {
        setOpen('details');
      },
    },
    {
      combo: 'Escape',
      label: t('action.close'),
      run: onLeave,
    },
  ];
  useShortcuts(keys);

  const paid = type === 'FACTURE' && paying.settles;
  const depotName = (id: string | null | undefined) => {
    const depot = warehouses.data?.items.find((item) => item.id === id);
    return depot ? name(depot.name, depot.nameAr) : null;
  };
  const depotId = header.warehouseId ?? document?.warehouseId;

  return (
    <>
      <Workspace
        aside={
          document && (
            <>
              {document.credit && <CreditBox credit={document.credit} paid={paid} />}
              {isPrepaid ? (
                <PrepaidBox document={document} />
              ) : type === 'FACTURE' ? (
                <PaymentBox
                  mode={mode}
                  onMode={(paymentTerms) => {
                    store.setHeader({ paymentTerms });
                    setMissing(null);
                  }}
                  draft={payment}
                  onDraft={(change) => {
                    setPayment({ ...payment, ...change });
                    setMissing(null);
                  }}
                  payment={paying}
                  missing={missing}
                  modesRef={modes}
                >
                  <TotalsLines document={document} />
                  <PrepaidLines document={document} />
                </PaymentBox>
              ) : (
                <Box title={t('total.title')}>
                  <TotalsLines document={document} />
                </Box>
              )}
              {crates && (
                <PackagingBox
                  items={document.packagingDeposits}
                  typed={document.packagingDepositsTyped ?? false}
                  onEdit={() => {
                    setOpen('packaging');
                  }}
                />
              )}
              <NetPanel
                label={t(document.prepayments.length > 0 ? 'net.left' : 'net.title')}
                below={t(paying.active && mode === 'CASH' ? 'net.withStamp' : 'net.currency')}
              >
                {formatAmount(paying.active ? paying.due : dueOf(document))}
              </NetPanel>
            </>
          )
        }
      >
        <SheetHead
          title={t(`doc.${type}`)}
          state={
            <>
              {document?.draftRef && (
                <>
                  <Figure>{document.draftRef}</Figure>.{' '}
                </>
              )}
              {t(state.error ? 'draft.unsaved' : pending && client ? 'draft.saving' : 'draft.hint')}
            </>
          }
          party={
            choosingClient ? (
              <ClientPicker
                onChoose={(chosen) => {
                  store.setClient({
                    id: chosen.id,
                    name: chosen.legalName,
                    nameAr: chosen.legalNameAr,
                  });
                  setChoosingClient(false);
                  validation.clear();
                  toEntry();
                }}
                {...(client
                  ? {
                      onLeave: () => {
                        setChoosingClient(false);
                        toEntry();
                      },
                    }
                  : {})}
                {...(can(api.clients.create)
                  ? {
                      onCreate: (typed: string) => {
                        navigate(
                          `/clients/directory/new?name=${encodeURIComponent(typed)}&back=${encodeURIComponent(location)}`,
                        );
                      },
                    }
                  : {})}
              />
            ) : (
              client && (
                <ClientBlock
                  withKey
                  client={record.data}
                  fallback={client}
                  tier={
                    record.data?.priceTierId
                      ? tiers.data?.items
                          .filter(({ id }) => id === record.data.priceTierId)
                          .map((tier) => name(tier.nameFr, tier.nameAr))[0]
                      : undefined
                  }
                />
              )
            )
          }
          facts={
            <HeadFacts
              type={type}
              values={{
                issueDate: header.issueDate ?? document?.issueDate ?? null,
                dueDate: header.dueDate ?? document?.dueDate ?? null,
                validUntil: header.validUntil ?? document?.validUntil ?? null,
                seller: document?.createdBy ?? name(me.user.fullName, me.user.fullNameAr),
                warehouse: severalDepots ? depotName(depotId) : null,
              }}
              onChange={(change) => {
                store.setHeader(change);
              }}
              warehouseControl={
                severalDepots && (
                  <ChoiceFact
                    label={t('head.warehouse')}
                    value={
                      depotId ?? warehouses.data?.items.find((item) => item.isDefault)?.id ?? ''
                    }
                    options={sources
                      .filter((item) => !item.isArchived && item.canIssue)
                      .map((item) => ({ value: item.id, label: name(item.name, item.nameAr) }))}
                    onChange={(warehouseId) => {
                      store.setHeader({ warehouseId });
                    }}
                  />
                )
              }
            />
          }
          chain={document && document.chain.length > 1 && <ChainStrip chain={document.chain} />}
        />
        {Boolean(state.error) && (
          <ErrorNotice
            error={state.error}
            onRetry={() => {
              void store.flush().catch(() => null);
            }}
          />
        )}
        {document && <PortalNotice document={document} />}
        <RefusalNotice validation={validation} clientId={client?.id} />
        {!validation.refusal && document && client && (
          <Blockers
            blockers={document.blockers.filter((item) => item !== 'NO_LINES')}
            clientId={client.id}
            missing={(record.data?.warnings ?? []).flatMap(({ field, code }) =>
              code === 'missing' ? [field] : [],
            )}
          />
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
          minWidth={900}
          entry={
            <GoodsEntry
              count={lines.length}
              clientId={client?.id}
              inputRef={entry}
              onChoose={add}
              onFreeText={addText}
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
          {document && can(api.salesDocuments.discard) && (
            <Button
              variant="quiet"
              className="text-[13px]"
              onClick={() => {
                setOpen('discard');
              }}
            >
              {t(document.channel === 'PORTAL' ? 'portalOrder.refuse' : 'draft.discard')}
            </Button>
          )}
        </div>
      </Workspace>

      {can(api.salesDocuments.validate) && (
        <PrimaryAction busy={busy} onRun={() => void validate()}>
          {t(printsWithValidation() ? 'validate.print' : 'validate.run')}
        </PrimaryAction>
      )}

      {(open === 'details' || validation.lacksCustomField) && (
        <DetailsDialog
          type={type}
          document={document}
          header={header}
          error={validation.refusal?.error}
          onSave={(change) => {
            store.setHeader(change);
            setOpen(null);
            validation.clear();
          }}
          onClose={() => {
            setOpen(null);
            validation.clear();
          }}
        />
      )}
      {open === 'packaging' && document && (
        <PackagingDialog
          items={document.packagingDeposits}
          isTyped={document.packagingDepositsTyped ?? false}
          onSave={(items) => {
            store.setHeader({ packagingDeposits: items ?? undefined });
            setOpen(null);
            toEntry();
          }}
          onClose={() => {
            setOpen(null);
            toEntry();
          }}
        />
      )}
      {open === 'discard' && document && (
        <DiscardDialog
          current={async () => (await store.flush()) ?? document}
          isFromPortal={document.channel === 'PORTAL'}
          onDone={() => {
            navigate(KINDS[type].path);
          }}
          onClose={() => {
            setOpen(null);
          }}
        />
      )}
      {depotOf && (
        <ChoiceDialog
          title={t('column.warehouse')}
          current={lines.find(({ key }) => key === depotOf)?.warehouseId ?? depotId ?? undefined}
          choices={sources
            .filter((item) => !item.isArchived && item.canIssue)
            .map((item) => ({
              key: item.id,
              label: name(item.name, item.nameAr),
              note: <Figure>{item.code}</Figure>,
            }))}
          onChoose={(warehouseId) => {
            store.update(depotOf, { warehouseId });
            setDepotOf(null);
            focusCell(depotOf, 'quantity');
          }}
          onClose={() => {
            setDepotOf(null);
          }}
        />
      )}
      <RefusalApproval validation={validation} />
    </>
  );
}
