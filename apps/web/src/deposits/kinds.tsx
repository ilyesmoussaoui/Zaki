import {
  Amount,
  AmountField,
  Button,
  Chip,
  DataTable,
  Dialog,
  EmptyState,
  ErrorNotice,
  Figure,
  TextField,
  useFormCheck,
  useServerFieldErrors,
  type Column,
} from '@zaki/ui';
import { api, type api as Api } from '@zaki/contracts';
import { useState } from 'react';
import { useAction, useApi } from '../api.js';
import { typing } from '../decimal.js';
import { useSession } from '../session.js';
import { changesOf } from '../shared/form.js';
import { useNames } from '../shared/names.js';
import { useT } from './messages.js';

const REFRESH = [api.returnables.list];

/** Crates, pallets and bottles, each with its deposit. */
export function Kinds({ onEdit }: { onEdit: (kind: Api.Returnable) => void }) {
  const t = useT();
  const name = useNames();
  const { can } = useSession();
  const open = useApi(api.returnables.list, { query: {} });
  const archived = useApi(api.returnables.list, { query: { archived: 'true' } });
  const mayEdit = can(api.returnables.update);
  const update = useAction(api.returnables.update, { refresh: REFRESH });
  const columns: Column<Api.Returnable>[] = [
    {
      key: 'name',
      header: t('kind.name'),
      share: 3,
      cell: (row) => <b className="font-semibold">{name(row.nameFr, row.nameAr)}</b>,
    },
    {
      key: 'code',
      header: t('kind.code'),
      share: 1.4,
      cell: (row) => <Figure className="text-ink2">{row.code}</Figure>,
    },
    {
      key: 'deposit',
      header: t('kind.deposit'),
      share: 1.4,
      figure: true,
      cell: (row) => <Amount value={row.depositAmount} />,
    },
    {
      key: 'state',
      header: '',
      share: 1.2,
      cell: (row) => row.isArchived && <Chip>{t('kind.archived')}</Chip>,
    },
    {
      key: 'actions',
      header: '',
      share: 2,
      pinned: true,
      cell: (row) =>
        mayEdit && (
          <span className="flex justify-end gap-4">
            {!row.isArchived && (
              <Button
                variant="quiet"
                onClick={() => {
                  onEdit(row);
                }}
              >
                {t('action.edit')}
              </Button>
            )}
            <Button
              variant="quiet"
              onClick={() => {
                update.mutate({
                  params: { id: row.id },
                  body: { isArchived: !row.isArchived, version: row.version },
                });
              }}
            >
              {t(row.isArchived ? 'kind.restore' : 'kind.archive')}
            </Button>
          </span>
        ),
    },
  ];
  const failure = open.error ?? archived.error ?? update.error;
  return (
    <>
      {failure && <ErrorNotice className="mb-4" error={failure} />}
      <DataTable
        label={t('view.kinds')}
        columns={columns}
        rows={
          open.data && [
            ...new Map(
              [...open.data.items, ...(archived.data?.items ?? [])].map((row) => [row.id, row]),
            ).values(),
          ]
        }
        rowKey={(row) => row.id}
        loading={open.isFetching}
        empty={<EmptyState title={t('none.kinds')}>{t('none.kindsHint')}</EmptyState>}
      />
    </>
  );
}

export function KindDialog({
  kind,
  onClose,
}: {
  kind: Api.Returnable | null;
  onClose: () => void;
}) {
  const t = useT();
  const start = {
    nameFr: kind?.nameFr ?? '',
    nameAr: kind?.nameAr ?? '',
    depositAmount: kind ? typing(kind.depositAmount) : '',
  };
  const [draft, setDraft] = useState({ ...start, code: kind?.code ?? '' });
  const [amount, setAmount] = useState<string | null>(kind?.depositAmount ?? null);
  const body = {
    nameFr: draft.nameFr,
    nameAr: draft.nameAr.trim() || null,
    // What is not a figure is kept, so the check can point at it.
    depositAmount: amount ?? draft.depositAmount,
  };
  const createForm = useFormCheck(api.returnables.create.body, { ...body, code: draft.code });
  const editForm = useFormCheck(api.returnables.update.body, {
    ...(kind
      ? changesOf(
          { nameFr: kind.nameFr, nameAr: kind.nameAr, depositAmount: kind.depositAmount },
          body,
        )
      : {}),
    version: kind?.version ?? 1,
  });
  const options = { refresh: REFRESH, onDone: onClose };
  const create = useAction(api.returnables.create, options);
  const update = useAction(api.returnables.update, options);
  const failure = create.error ?? update.error;
  const errors = { ...useServerFieldErrors(failure), ...(kind ? editForm : createForm).errors };
  const text = (key: 'nameFr' | 'nameAr' | 'code') => ({
    label: t(`kind.${key}`),
    value: draft[key],
    error: errors[key],
    onChange: (event: React.ChangeEvent<HTMLInputElement>) => {
      setDraft({ ...draft, [key]: event.target.value });
    },
  });
  return (
    <Dialog
      title={t(kind ? 'kind.edit' : 'kind.new')}
      onClose={onClose}
      onSubmit={() => {
        if (kind) {
          const checked = editForm.check();
          if (checked) update.mutate({ params: { id: kind.id }, body: checked });
        } else {
          const checked = createForm.check();
          if (checked) create.mutate({ body: checked });
        }
      }}
      footer={
        <>
          <Button onClick={onClose}>{t('action.cancel')}</Button>
          <Button type="submit" variant="primary" busy={create.isPending || update.isPending}>
            {t('action.save')}
          </Button>
        </>
      }
    >
      {failure && <ErrorNotice error={failure} />}
      <TextField autoFocus dir="ltr" maxLength={120} {...text('nameFr')} />
      <TextField optional dir="rtl" lang="ar" maxLength={120} {...text('nameAr')} />
      <div className="grid grid-cols-2 gap-4">
        {!kind && <TextField code maxLength={30} hint={t('kind.codeHint')} {...text('code')} />}
        <AmountField
          label={t('kind.deposit')}
          hint={t(kind ? 'kind.later' : 'kind.depositHint')}
          value={draft.depositAmount}
          error={errors.depositAmount}
          onChange={(depositAmount, figure) => {
            setDraft({ ...draft, depositAmount });
            setAmount(figure);
          }}
        />
      </div>
    </Dialog>
  );
}
