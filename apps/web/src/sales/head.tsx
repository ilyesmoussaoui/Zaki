import { Chip, cx, DateText, Figure, Kbd, Link, PAPER_CLASS, type Tone } from '@zaki/ui';
import type { api } from '@zaki/contracts';
import type { ReactNode } from 'react';
import { useNames } from '../shared/names.js';
import { DateFact, Fact } from '../shared/sheet.js';
import { hrefOf, KINDS, type DocumentType, type SalesDocument } from './documents.js';
import { useT } from './messages.js';

export interface HeadValues {
  issueDate: string | null;
  dueDate: string | null;
  validUntil: string | null;
  seller: string | null;
  warehouse: string | null;
}

/** The dates and places at the top of the paper. Without `onChange` they are only read. */
export function HeadFacts({
  type,
  values,
  onChange,
  warehouseControl,
}: {
  type: DocumentType;
  values: HeadValues;
  onChange?: (change: { issueDate?: string; dueDate?: string; validUntil?: string }) => void;
  warehouseControl?: ReactNode;
}) {
  const t = useT();
  const date = (key: 'issueDate' | 'dueDate' | 'validUntil', label: string) =>
    onChange ? (
      <DateFact
        label={label}
        value={values[key]}
        onChange={(value) => {
          onChange({ [key]: value });
        }}
      />
    ) : (
      <Fact label={label}>{values[key] ? <DateText value={values[key]} /> : '–'}</Fact>
    );
  return (
    <div className="grid w-full max-w-[330px] content-start">
      {date('issueDate', t('head.date'))}
      {type === 'FACTURE' && date('dueDate', t('head.due'))}
      {type === 'DEVIS' && date('validUntil', t('head.validUntil'))}
      <Fact label={t('head.seller')}>{values.seller ?? '–'}</Fact>
      {warehouseControl ??
        (values.warehouse && <Fact label={t('head.warehouse')}>{values.warehouse}</Fact>)}
    </div>
  );
}

const TRUST: Record<'VERIFIED' | 'STALE' | 'UNVERIFIED' | 'INVALID', Tone> = {
  VERIFIED: 'ok',
  STALE: 'warn',
  UNVERIFIED: 'warn',
  INVALID: 'bad',
};

/** Who the paper is for, and what is known about them. */
export function ClientBlock({
  client,
  fallback,
  tier,
  withKey = false,
}: {
  client: api.Client | undefined;
  /** What the document itself remembers, while the record loads or when it may not be read. */
  fallback: { name: string; nameAr: string | null };
  tier?: string | undefined;
  withKey?: boolean;
}) {
  const t = useT();
  const name = useNames();
  const worst = client
    ? (['INVALID', 'UNVERIFIED', 'STALE', 'VERIFIED'] as const).find(
        (state) => client.verification.rc === state || client.verification.nif === state,
      )
    : undefined;
  return (
    <div className="min-w-0">
      <p className="flex items-center gap-2 text-[13px] text-ink2">
        {withKey && <Kbd combo="F4" />}
        {t('key.client')}
      </p>
      <p className="mt-0.5 truncate text-name font-semibold">
        <bdi>{name(fallback.name, fallback.nameAr)}</bdi>
      </p>
      <p className="truncate text-ink2">
        <bdi>
          {[client?.address, client?.commune && name(client.commune.nameFr, client.commune.nameAr)]
            .filter(Boolean)
            .join(', ')}
        </bdi>
        &nbsp;
      </p>
      <p className="mt-1.5 flex min-h-[22px] flex-wrap gap-1.5">
        {client?.isBlocked && <Chip tone="bad">{t('client.blocked')}</Chip>}
        {worst && <Chip tone={TRUST[worst]}>{t(`client.${worst}`)}</Chip>}
        {tier && <Chip>{t('client.tier', { name: tier })}</Chip>}
      </p>
    </div>
  );
}

/** Where this paper stands between the devis and the avoir. Each step opens its paper. */
export function ChainStrip({ chain }: { chain: SalesDocument['chain'] }) {
  const t = useT();
  if (chain.length < 2) return null;
  return (
    <nav aria-label={t('chain.label')} className="flex flex-wrap">
      {chain.map((step) => {
        const short = step.number?.replace(/^\D+-\d+-0*/, '');
        const body = (
          <>
            {t(`doc.short.${step.type}`)} {short ? <Figure>{short}</Figure> : t('doc.draft')}
          </>
        );
        const look = cx(
          'flex h-[26px] items-center gap-1 border border-ink px-2.5 text-[13px] -ms-px first:ms-0',
          PAPER_CLASS[KINDS[step.type].paper],
        );
        return step.isCurrent ? (
          <span key={step.id} aria-current="page" className={cx(look, 'border-2 font-semibold')}>
            {body}
          </span>
        ) : (
          <Link key={step.id} href={hrefOf(step)} className={cx(look, 'hover:underline')}>
            {body}
          </Link>
        );
      })}
    </nav>
  );
}
