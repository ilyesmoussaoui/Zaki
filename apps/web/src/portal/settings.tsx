import { api, type api as Api } from '@zaki/contracts';
import { parseDecimalInput } from '@zaki/i18n';
import {
  AmountField,
  Button,
  buttonClass,
  CheckField,
  ErrorNotice,
  LoadingLine,
  TextAreaField,
  useToast,
} from '@zaki/ui';
import { useState, type ReactNode } from 'react';
import { useAction, useApi } from '../api.js';
import { isPositive, typing } from '../decimal.js';
import { FULL, HALF, Part } from '../shared/form.js';
import { LedgerPage } from '../shared/ledger.js';
import { useNames } from '../shared/names.js';
import { PrimaryAction } from '../shell/primary-action.js';
import { useT } from './messages.js';

export function PortalSettingsScreen() {
  const t = useT();
  const settings = useApi(api.portalAdmin.settings, {});
  return (
    <LedgerPage title={t('page.portal.settings')} hint={t('settings.hint')}>
      {settings.error ? (
        <ErrorNotice error={settings.error} onRetry={() => void settings.refetch()} />
      ) : settings.data ? (
        <Form key={settings.data.version} settings={settings.data} />
      ) : (
        <LoadingLine active />
      )}
    </LedgerPage>
  );
}

const orNull = (typed: string) => typed.trim() || null;

function Form({ settings }: { settings: Api.PortalSettings }) {
  const t = useT();
  const toast = useToast();
  const [isCopied, setCopied] = useState(false);
  const [draft, setDraft] = useState({
    acceptsOrders: settings.acceptsOrders,
    showsAvailability: settings.showsAvailability,
    minimum: typing(settings.minimumOrderHt),
    welcomeFr: settings.welcomeFr ?? '',
    welcomeAr: settings.welcomeAr ?? '',
    hiddenFamilyIds: settings.hiddenFamilyIds,
  });
  const change = (part: Partial<typeof draft>) => {
    setDraft({ ...draft, ...part });
  };
  const save = useAction(api.portalAdmin.saveSettings, {
    refresh: [api.portalAdmin.settings],
    onDone: () => {
      toast(t('settings.saved'));
    },
  });
  const minimum = parseDecimalInput(draft.minimum);
  const isWrong = draft.minimum.trim() !== '' && (minimum === null || minimum.startsWith('-'));
  const run = () => {
    if (isWrong) return;
    save.mutate({
      body: {
        acceptsOrders: draft.acceptsOrders,
        showsAvailability: draft.showsAvailability,
        minimumOrderHt: minimum !== null && isPositive(minimum) ? minimum : null,
        welcomeFr: orNull(draft.welcomeFr),
        welcomeAr: orNull(draft.welcomeAr),
        hiddenFamilyIds: [...draft.hiddenFamilyIds],
        version: settings.version,
      },
    });
  };
  return (
    <form
      noValidate
      className="max-w-[980px] space-y-7"
      onSubmit={(event) => {
        event.preventDefault();
        run();
      }}
    >
      {save.error && <ErrorNotice error={save.error} />}
      <Part title={t('settings.address')}>
        <div className={FULL}>
          <p dir="ltr" className="font-figure text-name font-semibold break-all rtl:text-right">
            {settings.address}
          </p>
          <p className="mt-0.5 text-label text-ink2">{t('settings.addressHint')}</p>
          <p className="mt-2.5 flex gap-3">
            <Button
              onClick={() => {
                void navigator.clipboard.writeText(settings.address).then(() => {
                  setCopied(true);
                });
              }}
            >
              {t(isCopied ? 'action.copied' : 'action.copy')}
            </Button>
            <a
              href={settings.address}
              target="_blank"
              rel="noopener"
              className={buttonClass('outline')}
            >
              {t('settings.open')}
            </a>
          </p>
        </div>
      </Part>
      <Part title={t('settings.ordering')}>
        <div className={FULL}>
          <CheckField
            label={t('settings.acceptsOrders')}
            hint={t('settings.acceptsOrdersHint')}
            checked={draft.acceptsOrders}
            onChange={(acceptsOrders) => {
              change({ acceptsOrders });
            }}
          />
        </div>
        <AmountField
          label={t('settings.minimum')}
          hint={t('settings.minimumHint')}
          className={HALF}
          value={draft.minimum}
          error={isWrong ? t('field.invalid') : undefined}
          onChange={(typed) => {
            change({ minimum: typed });
          }}
        />
      </Part>
      <Part title={t('settings.shelf')}>
        <div className={FULL}>
          <CheckField
            label={t('settings.showsAvailability')}
            hint={t('settings.showsAvailabilityHint')}
            checked={draft.showsAvailability}
            onChange={(showsAvailability) => {
              change({ showsAvailability });
            }}
          />
        </div>
        <HiddenFamilies
          hidden={draft.hiddenFamilyIds}
          onChange={(hiddenFamilyIds) => {
            change({ hiddenFamilyIds });
          }}
        />
      </Part>
      <Part title={t('settings.welcome')}>
        <TextAreaField
          label={t('settings.welcomeFr')}
          hint={t('settings.welcomeHint')}
          className={HALF}
          maxLength={300}
          lang="fr"
          dir="ltr"
          value={draft.welcomeFr}
          onChange={(event) => {
            change({ welcomeFr: event.target.value });
          }}
        />
        <TextAreaField
          label={t('settings.welcomeAr')}
          className={HALF}
          maxLength={300}
          lang="ar"
          dir="rtl"
          value={draft.welcomeAr}
          onChange={(event) => {
            change({ welcomeAr: event.target.value });
          }}
        />
      </Part>
      <PrimaryAction busy={save.isPending} onRun={run}>
        {t('action.save')}
      </PrimaryAction>
    </form>
  );
}

function HiddenFamilies({
  hidden,
  onChange,
}: {
  hidden: readonly string[];
  onChange: (hidden: string[]) => void;
}) {
  const t = useT();
  const name = useNames();
  const families = useApi(api.productFamilies.list, {});
  const items = families.data?.items ?? [];
  /** Hidden by itself, or by a family above it. */
  const isUnderHidden = (parentId: string | null): boolean => {
    const parent = items.find(({ id }) => id === parentId);
    return parent !== undefined && (hidden.includes(parent.id) || isUnderHidden(parent.parentId));
  };
  const branch = (parentId: string | null, depth: number): ReactNode[] =>
    items
      .filter((item) => item.parentId === parentId)
      .flatMap((item) => {
        const isInherited = isUnderHidden(item.parentId);
        return [
          <div key={item.id} style={{ paddingInlineStart: `${depth * 26}px` }}>
            <CheckField
              label={<bdi>{name(item.nameFr, item.nameAr)}</bdi>}
              checked={isInherited || hidden.includes(item.id)}
              disabled={isInherited}
              onChange={(isHidden) => {
                onChange(
                  isHidden ? [...hidden, item.id] : hidden.filter((other) => other !== item.id),
                );
              }}
            />
          </div>,
          ...branch(item.id, depth + 1),
        ];
      });
  return (
    <fieldset className={FULL}>
      <legend className="font-medium">{t('settings.families')}</legend>
      <p className="text-label text-ink2">{t('settings.familiesHint')}</p>
      {families.error && <ErrorNotice error={families.error} />}
      <div className="mt-1.5 max-h-72 overflow-y-auto border border-rule px-3 py-1.5">
        {families.data && items.length === 0 ? (
          <p className="text-ink2">{t('settings.familiesNone')}</p>
        ) : (
          branch(null, 0)
        )}
      </div>
    </fieldset>
  );
}
