import {
  Amount,
  Box,
  Button,
  Dialog,
  ErrorNotice,
  Figure,
  InstantText,
  Quantity,
  TextAreaField,
  useToast,
} from '@zaki/ui';
import { api, type VanAnomaly } from '@zaki/contracts';
import { useState, type ReactNode } from 'react';
import { useAction, useApiPages } from '../api.js';
import { useSession } from '../session.js';
import { useT } from './messages.js';

const KNOWN = [
  'CREDIT_NOTE_DUE',
  'STARTED_AFTER_CANCEL',
  'LOAD_DIFFERS',
  'OPENING_CASH_DIFFERS',
  'CHECKS_DIFFER',
  'CREDIT_LIMIT_EXCEEDED',
  'CLIENT_BLOCKED',
  'CLIENT_WITHOUT_ACCOUNT',
  'PARTLY_UNALLOCATED',
  'BALANCE_DIFFERS',
  'STAMP_DIFFERS',
  'RULESET_DIFFERS',
  'CLOCK_SKEW',
  'UNKNOWN_PARTNER',
  'van_stock_negative',
] as const;
type Known = (typeof KNOWN)[number];
const isKnown = (code: string): code is Known => (KNOWN as readonly string[]).includes(code);

const MONEY = new Set<string>([
  'OPENING_CASH_DIFFERS',
  'CHECKS_DIFFER',
  'BALANCE_DIFFERS',
  'STAMP_DIFFERS',
]);

/** The figures behind it: what the office expected, what the van recorded. */
function Cause({ code, details }: Pick<VanAnomaly, 'code' | 'details'>): ReactNode {
  const t = useT();
  const { expected, found, amount, limit, exposure, quantity } = details;
  if (code === 'CLOCK_SKEW' && expected && found)
    return (
      <>
        <InstantText value={found} /> {t('anomaly.insteadOf')} <InstantText value={expected} />
      </>
    );
  if (limit && exposure)
    return (
      <>
        <Amount value={exposure} /> {t('anomaly.forLimit')} <Amount value={limit} />
      </>
    );
  if (amount) return <Amount value={amount} unit />;
  if (quantity) return <Quantity value={quantity} />;
  if (!expected || !found) return null;
  if (code === 'RULESET_DIFFERS') return null;
  const Value = MONEY.has(code) ? Amount : Quantity;
  return (
    <>
      <Value value={found} /> {t('anomaly.insteadOf')} <Value value={expected} />
    </>
  );
}

export function useAnomalies(tourId?: string) {
  const { can } = useSession();
  const allowed = can(api.vanAnomalies.list);
  const pages = useApiPages(api.vanAnomalies.list, {
    query: { status: 'OPEN', limit: 20, ...(tourId ? { tourId } : {}) },
  });
  return allowed ? pages : null;
}

/** What a van recorded and the office would not have allowed, still to be looked at. */
export function AnomalyBox({ tourId }: { tourId?: string }) {
  const t = useT();
  const { can } = useSession();
  const [settling, setSettling] = useState<VanAnomaly | null>(null);
  const list = useAnomalies(tourId);
  if (!list) return null;
  const items = list.items ?? [];
  return (
    <Box
      title={t('anomaly.title')}
      action={items.length > 0 && <Figure className="font-semibold">{items.length}</Figure>}
    >
      {list.error && <ErrorNotice error={list.error} />}
      {list.items?.length === 0 && <p className="text-ink2">{t('anomaly.none')}</p>}
      <ul>
        {items.map((item) => (
          <li key={item.id} className="border-b border-rule2 py-2.5 last:border-0 last:pb-0">
            <AnomalyText anomaly={item} withTour={!tourId} />
            {can(api.vanAnomalies.resolve) && (
              <Button
                variant="quiet"
                className="-ms-1 mt-0.5 text-[13px]"
                onClick={() => {
                  setSettling(item);
                }}
              >
                {t('anomaly.settle')}
              </Button>
            )}
          </li>
        ))}
      </ul>
      {list.hasNextPage && (
        <Button
          className="mt-2"
          busy={list.isFetchingNextPage}
          onClick={() => void list.fetchNextPage()}
        >
          {t('action.loadMore')}
        </Button>
      )}
      {settling && (
        <SettleDialog
          anomaly={settling}
          onClose={() => {
            setSettling(null);
          }}
        />
      )}
    </Box>
  );
}

function AnomalyText({ anomaly, withTour }: { anomaly: VanAnomaly; withTour: boolean }) {
  const t = useT();
  const { code, details, entity, tour } = anomaly;
  const about = details.client ?? details.sku;
  return (
    <div>
      <p className="font-medium">
        {isKnown(code) ? t(`anomaly.${code}`) : t('anomaly.other')}
        {!isKnown(code) && <Figure className="ms-1.5 text-label text-ink2">{code}</Figure>}
      </p>
      <p className="mt-0.5 flex flex-wrap gap-x-3 text-label text-ink2">
        {about && <bdi>{about}</bdi>}
        <span>
          <Cause code={code} details={details} />
        </span>
        {entity.label && entity.label !== tour?.number && <Figure>{entity.label}</Figure>}
        {withTour && tour && <Figure>{tour.number}</Figure>}
      </p>
    </div>
  );
}

function SettleDialog({ anomaly, onClose }: { anomaly: VanAnomaly; onClose: () => void }) {
  const t = useT();
  const toast = useToast();
  const [status, setStatus] = useState<'ACCEPTED' | 'CORRECTED'>(
    anomaly.code === 'CREDIT_NOTE_DUE' ? 'CORRECTED' : 'ACCEPTED',
  );
  const [typed, setTyped] = useState('');
  const [tried, setTried] = useState(false);
  const resolution = typed.trim();
  const resolve = useAction(api.vanAnomalies.resolve, {
    refresh: [api.vanAnomalies.list, api.vanTours.list, api.vanTours.get],
    onDone: () => {
      toast(t('anomaly.settled'));
      onClose();
    },
  });
  return (
    <Dialog
      title={t('anomaly.settle')}
      onClose={onClose}
      onSubmit={() => {
        setTried(true);
        if (resolution.length >= 5)
          resolve.mutate({ params: { id: anomaly.id }, body: { status, resolution } });
      }}
      footer={
        <>
          <Button onClick={onClose}>{t('action.cancel')}</Button>
          <Button type="submit" variant="primary" busy={resolve.isPending}>
            {t('action.save')}
          </Button>
        </>
      }
    >
      {resolve.error && <ErrorNotice error={resolve.error} />}
      <AnomalyText anomaly={anomaly} withTour />
      {(['ACCEPTED', 'CORRECTED'] as const).map((value) => (
        <label key={value} className="flex cursor-pointer gap-3">
          <input
            type="radio"
            name="outcome"
            className="mt-px size-[18px] accent-carbon"
            checked={status === value}
            onChange={() => {
              setStatus(value);
            }}
          />
          <span>
            {t(`anomaly.${value}`)}
            <span className="block text-label text-ink2">{t(`anomaly.${value}.hint`)}</span>
          </span>
        </label>
      ))}
      <TextAreaField
        label={t('anomaly.note')}
        hint={t('field.reasonHint')}
        maxLength={500}
        value={typed}
        error={tried && resolution.length < 5 ? t('field.tooShort', { min: 5 }) : undefined}
        onChange={(event) => {
          setTyped(event.target.value);
        }}
      />
    </Dialog>
  );
}
