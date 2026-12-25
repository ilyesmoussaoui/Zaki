import { api } from '@zaki/contracts';
import { formatAmount } from '@zaki/i18n';
import {
  AmountField,
  Button,
  CheckField,
  Dialog,
  ErrorNotice,
  LoadingLine,
  Segmented,
  Switch,
  TextField,
  useToast,
  cx,
} from '@zaki/ui';
import { useState } from 'react';
import { useAction, useApi } from '../api.js';
import { isPositive, typing } from '../decimal.js';
import { useSession } from '../session.js';
import { Recipients } from './recipients.js';
import { useT } from './messages.js';

type Rule = api.AlertRule;
type Channel = api.AlertChannel;

export function AlertSettings() {
  const t = useT();
  const rules = useApi(api.alertRules.list, {});
  const channels = useApi(api.alertChannels.list, {});
  const failed = rules.error ? rules : channels.error ? channels : null;
  return (
    <div className="flex flex-1 flex-col min-[1100px]:flex-row">
      <section className="min-w-0 flex-1 px-7 pt-5 pb-10">
        <h2 className="text-name">{t('rules.title')}</h2>
        <p className="mt-1 max-w-[70ch] text-ink2">{t('rules.hint')}</p>
        <div className="mt-3">
          <LoadingLine active={rules.isFetching || channels.isFetching} />
        </div>
        {failed && <ErrorNotice error={failed.error} onRetry={() => void failed.refetch()} />}
        {rules.data && channels.data && (
          <ul className="border-t border-ink">
            {rules.data.items.map((rule) => (
              <RuleLine key={rule.id} rule={rule} channels={channels.data.items} />
            ))}
          </ul>
        )}
      </section>
      <aside className="shrink-0 bg-well px-7 pt-5 pb-10 min-[1100px]:w-[372px]">
        {channels.data && <Recipients {...channels.data} />}
      </aside>
    </div>
  );
}

function RuleLine({ rule, channels }: { rule: Rule; channels: readonly Channel[] }) {
  const t = useT();
  const { can } = useSession();
  const [open, setOpen] = useState(false);
  const toggle = useAction(api.alertRules.update, { refresh: [api.alertRules.list] });
  const recipients = channels.filter(({ id }) => rule.channelIds.includes(id));
  const settings = [
    rule.threshold !== null &&
      (isPositive(rule.threshold)
        ? t('rule.from', { amount: formatAmount(rule.threshold) })
        : t('rule.anyAmount')),
    rule.days !== null && t('rule.before', { days: rule.days }),
    rule.sendAt !== null && t('rule.latest', { time: rule.sendAt }),
  ].filter((text) => text !== false);
  const name = t(`rule.${rule.code}`);
  const canChange = can(api.alertRules.update);
  return (
    <li className="border-b border-rule2 py-2.5">
      <div className="flex items-start gap-3">
        <Switch
          label={name}
          checked={toggle.isPending ? !rule.isActive : rule.isActive}
          locked={!canChange || toggle.isPending}
          onChange={(isActive) => {
            toggle.mutate({ params: { id: rule.id }, body: { version: rule.version, isActive } });
          }}
        />
        <div className={cx('min-w-0 flex-1 pt-1', !rule.isActive && 'text-ink3')}>
          <p className="text-[15px] font-semibold">{name}</p>
          <p className={cx(rule.isActive && 'text-ink2')}>{t(`rule.${rule.code}.hint`)}</p>
          {rule.isActive && (
            <p className="mt-1 text-[13px]">
              {settings.map((text) => (
                <span key={text}>{text}. </span>
              ))}
              {recipients.length > 0
                ? t('rule.sentTo', { names: recipients.map(({ label }) => label).join(', ') })
                : t('rule.screenOnly')}
              .
            </p>
          )}
        </div>
        {canChange && (
          <Button
            variant="quiet"
            aria-label={`${t('rule.adjust')} : ${name}`}
            onClick={() => {
              setOpen(true);
            }}
          >
            {t('rule.adjust')}
          </Button>
        )}
      </div>
      {toggle.error && <ErrorNotice error={toggle.error} />}
      {open && (
        <RuleDialog
          rule={rule}
          channels={channels}
          onClose={() => {
            setOpen(false);
          }}
        />
      )}
    </li>
  );
}

/** `20:30`, `20h30` or `2030`. The browser's own field shows AM and PM on an English computer. */
export function parseTime(typed: string): string | null {
  const [, hour = '', minute = ''] = /^\s*(\d{1,2})\s*[:hH.]?\s*(\d{2})\s*$/.exec(typed) ?? [];
  const time = `${hour.padStart(2, '0')}:${minute}`;
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(time) ? time : null;
}

const DAYS = ['30', '60', '90'] as const;

function RuleDialog({
  rule,
  channels,
  onClose,
}: {
  rule: Rule;
  channels: readonly Channel[];
  onClose: () => void;
}) {
  const t = useT();
  const toast = useToast();
  const [amount, setAmount] = useState<{ typed: string; wire: string | null }>({
    typed: typing(rule.threshold),
    wire: rule.threshold,
  });
  const [days, setDays] = useState(String(rule.days ?? 30));
  const [sendAt, setSendAt] = useState(rule.sendAt ?? '');
  const [chosen, setChosen] = useState<readonly string[]>(rule.channelIds);
  const save = useAction(api.alertRules.update, {
    refresh: [api.alertRules.list],
    onDone: () => {
      toast(t('rule.saved'));
      onClose();
    },
  });
  const badAmount =
    rule.threshold !== null && (amount.wire === null || amount.wire.startsWith('-'));
  const time = parseTime(sendAt);
  const badTime = rule.sendAt !== null && time === null;
  return (
    <Dialog
      title={t(`rule.${rule.code}`)}
      onClose={onClose}
      onSubmit={() => {
        if (badAmount || badTime) return;
        save.mutate({
          params: { id: rule.id },
          body: {
            version: rule.version,
            channelIds: [...chosen],
            ...(rule.threshold !== null && amount.wire !== null ? { threshold: amount.wire } : {}),
            ...(rule.days === null ? {} : { days: days === '90' ? 90 : days === '60' ? 60 : 30 }),
            ...(rule.sendAt !== null && time !== null ? { sendAt: time } : {}),
          },
        });
      }}
      footer={
        <>
          <Button onClick={onClose}>{t('action.cancel')}</Button>
          <Button type="submit" variant="primary" busy={save.isPending}>
            {t('action.save')}
          </Button>
        </>
      }
    >
      {save.error && <ErrorNotice error={save.error} />}
      {rule.threshold !== null && (
        <AmountField
          label={t('rule.threshold')}
          hint={t('rule.thresholdHint')}
          error={badAmount ? t('field.invalid') : undefined}
          value={amount.typed}
          onChange={(typed, wire) => {
            setAmount({ typed, wire });
          }}
        />
      )}
      {rule.days !== null && (
        <div>
          <p className="mb-1.5 font-medium">{t('rule.days')}</p>
          <Segmented
            label={t('rule.days')}
            value={days}
            options={DAYS.map((value) => ({ value, label: t('rule.dayCount', { days: value }) }))}
            onChange={setDays}
          />
        </div>
      )}
      {rule.sendAt !== null && (
        <TextField
          label={t('rule.sendAt')}
          hint={t('rule.sendAtHint')}
          error={badTime ? t('field.invalid') : undefined}
          code
          inputMode="numeric"
          autoComplete="off"
          placeholder="20:30"
          value={sendAt}
          onChange={(event) => {
            setSendAt(event.target.value);
          }}
        />
      )}
      <fieldset>
        <legend className="mb-1 font-medium">{t('rule.recipients')}</legend>
        {channels.length === 0 && <p className="text-ink2">{t('rule.noRecipient')}</p>}
        {channels.map(({ id, label, kind }) => (
          <CheckField
            key={id}
            label={<bdi>{label}</bdi>}
            hint={t(`kind.${kind}`)}
            checked={chosen.includes(id)}
            onChange={(checked) => {
              setChosen((now) => (checked ? [...now, id] : now.filter((other) => other !== id)));
            }}
          />
        ))}
      </fieldset>
    </Dialog>
  );
}
