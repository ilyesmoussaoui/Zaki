import {
  Amount,
  allows,
  Box,
  Button,
  Dialog,
  EntryGrid,
  ErrorNotice,
  Figure,
  Kbd,
  NetPanel,
  Notice,
  problemOf,
  useCellFocus,
  useScanner,
  useShortcuts,
  useToast,
  Workspace,
  type Shortcut,
} from '@zaki/ui';
import { api, type BodyOf, type ResponseOf } from '@zaki/contracts';
import { formatAmount, formatQuantity } from '@zaki/i18n';
import { keyOf } from '@zaki/ui/data';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useLocation } from 'wouter';
import { call, useApi } from '../api.js';
import { compare } from '../decimal.js';
import { useSession } from '../session.js';
import { PrimaryAction } from '../shell/primary-action.js';
import { ApprovalDialog, approvableBy } from '../shared/approval.js';
import { ChoiceDialog } from '../shared/choice-dialog.js';
import { useNames } from '../shared/names.js';
import {
  CreditBox,
  modeOf,
  NO_PAYMENT,
  paymentBody,
  PaymentBox,
  TotalsLines,
  usePayment,
  type Mode,
} from './aside.js';
import { followBonus } from './bonus.js';
import { DetailsDialog } from './details-dialog.js';
import { KINDS, type DocumentType, type SalesDocument } from './documents.js';
import { DraftStore, newKey, oneMore, sameGoods, type DraftLine } from './draft.js';
import { ChainStrip, ClientBlock, HeadFacts, SheetHead } from './head.js';
import { toneOf, useLineColumns, type LineRow } from './lines.js';
import { useT } from './messages.js';
import { ClientPicker, ProductPicker } from './pickers.js';

export type Receipt = ResponseOf<typeof api.salesDocuments.validate>['receipts'][number];

type ValidateBody = BodyOf<typeof api.salesDocuments.validate>;

/** Everything else that shows sales figures, to be asked again after a validation. */
const TOUCHED = [
  api.salesDocuments.list,
  api.salesDocuments.get,
  api.clients.list,
  api.clients.get,
  api.products.search,
  api.stock.levels,
  api.treasuryAccounts.list,
  api.receivables.aging,
];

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
  type: DocumentType;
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
  const credit = type === 'AVOIR';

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
  useEffect(
    () => () => {
      store.close();
    },
    [store],
  );
  const state = useSyncExternalStore(store.subscribe, store.snapshot);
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
  const modes = useRef<HTMLDivElement>(null);
  const [current, setCurrent] = useState<string | null>(null);
  const [choosingClient, setChoosingClient] = useState(start === undefined);
  const [open, setOpen] = useState<'details' | 'discard' | null>(null);
  const [depotOf, setDepotOf] = useState<string | null>(null);
  const [payment, setPayment] = useState(NO_PAYMENT);
  const [missing, setMissing] = useState<string | null>(null);
  const [refusal, setRefusal] = useState<{ error: unknown; body: ValidateBody } | null>(null);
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
  const promotions = allows({ flag: 'enable_promo_free_units' }, access) && !credit;
  const severalDepots =
    allows({ module: 'multi_warehouse' }, access) && (warehouses.data?.items.length ?? 0) > 1;

  const mode: Mode = modeOf(header.paymentTerms ?? document?.paymentTerms ?? null);
  const paying = usePayment(type === 'FACTURE' ? document : null, mode, payment);

  const toEntry = () => {
    entry.current?.focus();
  };
  const bonus = (key: string) => {
    // A promotion that cannot be read now is not lost: the server has the last word on prices.
    if (promotions && can(api.pricing.quote)) void followBonus(call, store, key).catch(() => null);
  };
  const add = (hit: api.ProductHit, packagingId?: string, scanned = false) => {
    const pack =
      hit.packagings.find(({ id }) => id === (packagingId ?? hit.price?.packagingId)) ??
      hit.packagings.find(({ isSalesDefault }) => isSalesDefault) ??
      hit.packagings[0];
    if (!pack) return;
    const twin = scanned ? sameGoods(store.snapshot().lines, hit.id, pack.id) : undefined;
    if (twin) {
      store.update(twin.key, { quantity: oneMore(twin) });
      bonus(twin.key);
      toast(
        t('scan.again', {
          product: name(hit.nameFr, hit.nameAr),
          quantity: formatQuantity(oneMore(twin)),
        }),
      );
      return;
    }
    const key = newKey();
    store.insert({
      key,
      productId: hit.id,
      sku: hit.sku,
      name: hit.nameFr,
      nameAr: hit.nameAr,
      packagingId: pack.id,
      packagingLabel: name(pack.nameFr, pack.nameAr),
      unitFactor: pack.baseQuantity,
      quantity: '1',
      isFreeGoods: false,
    });
    bonus(key);
    if (!scanned) focusCell(key, 'quantity');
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
      unitFactor: '1',
      quantity: '1',
      unitPriceHt: '0',
      isFreeGoods: false,
    });
    focusCell(key, 'price');
  };

  useScanner((code) => {
    if (credit) return;
    cache
      .fetchQuery({
        queryKey: keyOf(api.barcodes.lookup, {
          params: { code },
          query: client ? { clientId: client.id } : {},
        }),
        queryFn: () =>
          call(api.barcodes.lookup, {
            params: { code },
            query: client ? { clientId: client.id } : {},
          }),
      })
      .then(
        ({ product, packagingId }) => {
          add(product, packagingId, true);
        },
        (error: unknown) => {
          toast(
            problemOf(error).code === 'resource.not_found'
              ? t('scan.unknown', { code })
              : t('scan.failed'),
            'bad',
          );
        },
      );
  });

  const nextUnit = (line: DraftLine) => {
    const { productId } = line;
    if (productId === null || line.isFreeGoods) return;
    void cache
      .fetchQuery({
        queryKey: keyOf(api.products.get, { params: { id: productId } }),
        queryFn: () => call(api.products.get, { params: { id: productId } }),
        staleTime: 60_000,
      })
      .then(({ packagings }) => {
        const at = packagings.findIndex(({ id }) => id === line.packagingId);
        const pack = packagings[(at + 1) % packagings.length];
        if (!pack || pack.id === line.packagingId) return;
        store.update(line.key, {
          packagingId: pack.id,
          packagingLabel: name(pack.nameFr, pack.nameAr),
          unitFactor: pack.baseQuantity,
          // The typed price was for the other unit.
          unitPriceHt: undefined,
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
    credit,
    actions: {
      update: (key, change) => {
        store.update(key, change);
        if ('quantity' in change) bonus(key);
      },
      nextUnit,
      chooseWarehouse: (line) => {
        setDepotOf(line.key);
      },
      priceEditable:
        !credit || ['PRICE_CORRECTION', 'DISCOUNT', 'OTHER'].includes(document?.avoirReason ?? ''),
      unitEditable: !credit,
    },
  });
  const currentLine = lines.find(({ key }) => key === current) ?? lines.at(-1);

  const validate = async (approval?: string, again?: ValidateBody) => {
    if (busy) return;
    // The cell being typed counts too. When it refuses its text, it keeps the cursor and says so.
    if (globalThis.document.activeElement instanceof HTMLElement) {
      globalThis.document.activeElement.blur();
    }
    if (container.current?.querySelector('[aria-invalid="true"]')) return;
    if (!client) {
      setChoosingClient(true);
      return;
    }
    setBusy(true);
    try {
      const shown = document?.totals.ttc;
      const wasPending = store.snapshot().pending;
      const saved = await store.flush();
      if (!saved) return;
      if (saved.blockers.includes('NO_LINES')) {
        toast(t('validate.empty'), 'bad');
        toEntry();
        return;
      }
      // Nobody validates a total they have not seen.
      if (wasPending && shown !== undefined && compare(shown, saved.totals.ttc) !== 0) {
        toast(t('validate.newTotal', { total: formatAmount(saved.totals.ttc) }));
        return;
      }
      let body = again;
      if (!body) {
        const paid = type === 'FACTURE' ? paymentBody(mode, payment, paying) : { body: undefined };
        if ('missing' in paid) {
          setMissing(paid.missing);
          setTimeout(() => {
            globalThis.document.querySelector<HTMLElement>('aside [aria-invalid="true"]')?.focus();
          });
          return;
        }
        body = {
          version: saved.version,
          expectedTotalTtc: saved.totals.ttc,
          ...(paid.body ? { payment: paid.body } : {}),
        };
      }
      try {
        const answer = await call(
          api.salesDocuments.validate,
          { params: { id: saved.id }, body },
          { idempotencyKey: crypto.randomUUID(), ...(approval ? { approval } : {}) },
        );
        setRefusal(null);
        const [receipt] = answer.receipts;
        onValidated(
          answer.document,
          // The change is for the counter only: the cash put down is not sent.
          receipt ? { ...receipt, change: paying.change ?? receipt.change } : null,
        );
        cache.setQueryData(
          keyOf(api.salesDocuments.get, { params: { id: saved.id } }),
          answer.document,
        );
        for (const endpoint of TOUCHED) {
          void cache.invalidateQueries({ queryKey: keyOf(endpoint) });
        }
      } catch (error) {
        setRefusal({ error, body });
      }
    } catch {
      // The save failed; its notice is already on the screen.
    } finally {
      setBusy(false);
    }
  };

  const keys: Shortcut[] = [
    ...(credit
      ? []
      : [
          { combo: 'F2', label: t('key.product'), run: toEntry },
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
        ]),
    ...(type === 'FACTURE'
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
  const refused = refusal && problemOf(refusal.error);
  const depotName = (id: string | null | undefined) => {
    const depot = warehouses.data?.items.find((item) => item.id === id);
    return depot ? name(depot.name, depot.nameAr) : null;
  };
  const depotId = header.warehouseId ?? document?.warehouseId;
  const total = document?.totals.ttc ?? '0';

  return (
    <>
      <Workspace
        aside={
          document && (
            <>
              {document.credit && !credit && <CreditBox credit={document.credit} paid={paid} />}
              {type === 'FACTURE' ? (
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
                </PaymentBox>
              ) : (
                <Box title={t('total.title')}>
                  <TotalsLines document={document} />
                </Box>
              )}
              <NetPanel
                label={t(credit ? 'net.credit' : 'net.title')}
                below={t(paying.active && mode === 'CASH' ? 'net.withStamp' : 'net.currency')}
              >
                {formatAmount(paying.active ? paying.due : total)}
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
          client={
            choosingClient ? (
              <ClientPicker
                onChoose={(chosen) => {
                  store.setClient({
                    id: chosen.id,
                    name: chosen.legalName,
                    nameAr: chosen.legalNameAr,
                  });
                  setChoosingClient(false);
                  setRefusal(null);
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
                  withKey={!credit}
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
                  <label className="grid grid-cols-[84px_1fr] items-baseline gap-2">
                    <span className="text-[13px] text-ink2">{t('head.warehouse')}</span>
                    <select
                      className="w-full min-w-0 border-b border-rule bg-transparent py-[3px] font-medium"
                      value={depotId ?? warehouses.data?.items.find((item) => item.isDefault)?.id}
                      onChange={(event) => {
                        store.setHeader({ warehouseId: event.target.value });
                      }}
                    >
                      {warehouses.data?.items
                        .filter((item) => !item.isArchived && item.canIssue)
                        .map((item) => (
                          <option key={item.id} value={item.id}>
                            {name(item.name, item.nameAr)}
                          </option>
                        ))}
                    </select>
                  </label>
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
        {refusal && refused && !refused.approvable && <ErrorNotice error={refusal.error} />}
        {!refusal && document && client && (
          <Blockers
            blockers={document.blockers.filter((item) => item !== 'NO_LINES')}
            clientId={client.id}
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
            !credit && (
              <div
                className="flex h-10 items-center gap-3 ps-5 pe-3"
                onKeyDown={(event) => {
                  // Up from an empty line goes back to the last one.
                  const last = lines.at(-1);
                  if (event.key === 'ArrowUp' && entry.current?.value === '' && last) {
                    event.preventDefault();
                    focusCell(last.key, 'quantity');
                  }
                }}
              >
                <Figure className="w-6 text-ink3">{lines.length + 1}</Figure>
                <Kbd combo="F2" />
                <ProductPicker
                  clientId={client?.id}
                  inputRef={entry}
                  onChoose={add}
                  onFreeText={addText}
                />
              </div>
            )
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
              {t('draft.discard')}
            </Button>
          )}
        </div>
      </Workspace>

      {can(api.salesDocuments.validate) && (
        <PrimaryAction busy={busy} onRun={() => void validate()}>
          {t('validate.run')}
        </PrimaryAction>
      )}

      {open === 'details' && (
        <DetailsDialog
          type={type}
          document={document}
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
      {open === 'discard' && document && (
        <DiscardDialog
          title={t('draft.discard')}
          onClose={() => {
            setOpen(null);
          }}
          onConfirm={async () => {
            const saved = (await store.flush()) ?? document;
            await call(api.salesDocuments.discard, {
              params: { id: saved.id },
              body: { version: saved.version },
            });
            void cache.invalidateQueries({ queryKey: keyOf(api.salesDocuments.list) });
            cache.removeQueries({
              queryKey: keyOf(api.salesDocuments.get, { params: { id: saved.id } }),
            });
            navigate(KINDS[type].path);
          }}
        />
      )}
      {depotOf && (
        <ChoiceDialog
          title={t('column.warehouse')}
          current={lines.find(({ key }) => key === depotOf)?.warehouseId ?? depotId ?? undefined}
          choices={(warehouses.data?.items ?? [])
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
      {refusal && refused && approvableBy(refusal.error) && document && (
        <ApprovalDialog
          subject={{
            error: refusal.error,
            type: 'sales_document',
            id: document.id,
            figures: refused.code === 'sales.credit_limit_exceeded' &&
              typeof refused.params?.exposureAfter === 'string' &&
              typeof refused.params.limit === 'string' && (
                <>
                  {t('credit.after')} <Amount value={refused.params.exposureAfter} unit />.{' '}
                  {t('credit.limit')} <Amount value={refused.params.limit} unit />.
                </>
              ),
          }}
          onClose={() => {
            setRefusal(null);
          }}
          onApproved={(token) => {
            void validate(token, refusal.body);
          }}
        />
      )}
    </>
  );
}

/** What the server will refuse, said while there is still time to fix it. */
function Blockers({
  blockers,
  clientId,
}: {
  blockers: SalesDocument['blockers'];
  clientId: string;
}) {
  const t = useT();
  const [first] = blockers;
  const [, navigate] = useLocation();
  if (!first) return null;
  const aboutClient = first.startsWith('CLIENT_');
  return (
    <Notice
      tone="warn"
      action={
        aboutClient && (
          <Button
            onClick={() => {
              navigate(`/clients/directory/${clientId}`);
            }}
          >
            {t('blocker.openClient')}
          </Button>
        )
      }
    >
      {blockers.map((item) => (
        <p key={item}>{t(`blocker.${item}`)}</p>
      ))}
    </Notice>
  );
}

function DiscardDialog({
  title,
  onConfirm,
  onClose,
}: {
  title: string;
  onConfirm: () => Promise<void>;
  onClose: () => void;
}) {
  const t = useT();
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  return (
    <Dialog
      title={title}
      onClose={onClose}
      onSubmit={() => {
        setBusy(true);
        onConfirm().catch((reason: unknown) => {
          setError(reason);
          setBusy(false);
        });
      }}
      footer={
        <>
          <Button onClick={onClose}>{t('action.cancel')}</Button>
          <Button type="submit" variant="danger" busy={busy}>
            {title}
          </Button>
        </>
      }
    >
      {Boolean(error) && <ErrorNotice error={error} />}
      <p>{t('draft.discardText')}</p>
    </Dialog>
  );
}
