import { platform, type platform as Platform } from '@zaki/contracts';
import { WILAYAS } from '@zaki/i18n';
import {
  Amount,
  Chip,
  Count,
  DateText,
  ErrorNotice,
  Facts,
  LinkTabs,
  LoadingLine,
  PageHead,
  useLocale,
} from '@zaki/ui';
import { can, useApi } from '../../api.js';
import { useT } from '../../messages.js';
import { useMe } from '../../session.js';
import { STATUS_TONE } from '../../status.js';
import { TenantAudit } from './audit.js';
import { CommitmentTab } from './commitment.js';
import { DossiersTab } from './dossiers.js';
import { LicensesTab } from './licenses.js';
import { ModulesTab } from './modules.js';
import { ProfileTab } from './profile.js';
import { ServerTab } from './server.js';
import { SubscriptionTab } from './subscription.js';
import { SupportTab } from './support.js';

type Tenant = Platform.Tenant;

export function TenantScreen({ id, tab }: { id: string; tab: string }) {
  const t = useT();
  const me = useMe();
  const { locale } = useLocale();
  const { data: tenant, error, refetch } = useApi(platform.tenants.get, { params: { id } });
  const subscriptions = useApi(platform.subscriptions.list, { params: { id } });
  if (error) {
    return (
      <div className="p-7">
        <ErrorNotice error={error} onRetry={() => void refetch()} />
      </div>
    );
  }
  if (!tenant) return <LoadingLine active />;

  const wilaya = tenant.wilayaCode && WILAYAS[tenant.wilayaCode]?.[locale === 'ar' ? 'ar' : 'fr'];
  const subscription = subscriptions.data?.items[0];
  const base = `/tenants/${id}`;
  const tabs = [
    { key: 'modules', label: t('tab.modules'), shown: true },
    { key: 'subscription', label: t('tab.subscription'), shown: true },
    { key: 'dossiers', label: t('tab.dossiers'), shown: true },
    { key: 'server', label: t('tab.server'), shown: tenant.status !== 'PROSPECT' },
    { key: 'licenses', label: t('tab.licenses'), shown: tenant.deploymentMode === 'HYBRID_LOCAL' },
    { key: 'commitment', label: t('tab.commitment'), shown: true },
    { key: 'support', label: t('tab.support'), shown: can(me, platform.impersonations.start) },
    { key: 'history', label: t('tab.history'), shown: can(me, platform.platformAudit.list) },
    { key: 'profile', label: t('tab.profile'), shown: true },
  ].filter((item) => item.shown);
  const current = tabs.find((item) => item.key === tab)?.key ?? 'modules';

  return (
    <>
      <div className="border-b border-ink px-7 pt-6">
        <PageHead
          title={tenant.displayName}
          below={
            <>
              <Chip tone={STATUS_TONE[tenant.status]}>{t(`status.${tenant.status}`)}</Chip>
              <Chip>{t(`mode.${tenant.deploymentMode}`)}</Chip>
              {tenant.legalForm && <Chip>{t(`form.${tenant.legalForm}`)}</Chip>}
              {wilaya && <Chip>{wilaya}</Chip>}
            </>
          }
          action={
            <Facts
              columns
              items={[
                ...(subscription
                  ? [
                      {
                        label: t(`cycle.${subscription.billingCycle}`),
                        value: <Amount value={subscription.amountHt} unit />,
                      },
                    ]
                  : []),
                ...(tenant.renewsOn
                  ? [{ label: t('tenants.renews'), value: <DateText value={tenant.renewsOn} /> }]
                  : []),
                ...(tenant.entitlementsVersion === null
                  ? []
                  : [
                      {
                        label: t('tenant.version'),
                        value: <Count value={tenant.entitlementsVersion} />,
                      },
                    ]),
              ]}
            />
          }
        />
        {tenant.suspensionReason && (
          <p className="mt-3 bg-stamp-wash px-3 py-2 font-medium text-stamp">
            {t('tenant.suspendedFor', { reason: tenant.suspensionReason })}
          </p>
        )}
        <div className="mt-3">
          <LinkTabs
            label={tenant.displayName}
            current={`${base}/${current}`}
            items={tabs.map((item) => ({ href: `${base}/${item.key}`, label: item.label }))}
          />
        </div>
      </div>
      <TabContent tab={current} tenant={tenant} />
    </>
  );
}

function TabContent({ tab, tenant }: { tab: string; tenant: Tenant }) {
  switch (tab) {
    case 'subscription':
      return <SubscriptionTab tenant={tenant} />;
    case 'dossiers':
      return <DossiersTab tenant={tenant} />;
    case 'server':
      return <ServerTab tenant={tenant} />;
    case 'licenses':
      return <LicensesTab tenant={tenant} />;
    case 'commitment':
      return <CommitmentTab tenant={tenant} />;
    case 'support':
      return <SupportTab tenant={tenant} />;
    case 'history':
      return <TenantAudit tenant={tenant} />;
    case 'profile':
      return <ProfileTab tenant={tenant} />;
    default:
      return <ModulesTab tenant={tenant} />;
  }
}
