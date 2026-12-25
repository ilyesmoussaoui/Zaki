import { api, type ResponseOf } from '@zaki/contracts';
import { Button, CheckField, Dialog, ErrorNotice, TextField, useFormCheck } from '@zaki/ui';
import { useState } from 'react';
import { useSession } from '../session.js';
import { useT } from './messages.js';

export type TemplateDetail = ResponseOf<typeof api.printTemplates.get>;
export interface TemplateSettings {
  name: string;
  isDefault: boolean;
  isShared: boolean;
}

/** Asked once before the first version is published, and changed later at any time. */
export function SettingsDialog({
  template,
  suggested,
  error,
  busy,
  onSave,
  onCopy,
  onArchive,
  onClose,
}: {
  /** Null before the first version. */
  template: TemplateDetail | null;
  suggested: string;
  error: unknown;
  busy: boolean;
  onSave: (settings: TemplateSettings) => void;
  onCopy?: () => void;
  onArchive?: () => void;
  onClose: () => void;
}) {
  const t = useT();
  const { me } = useSession();
  const [name, setName] = useState(template?.name ?? suggested);
  const [isDefault, setDefault] = useState(template?.isDefault ?? true);
  const [isShared, setShared] = useState(false);
  const form = useFormCheck(api.printTemplates.update.body, { name, isDefault, version: 1 });
  return (
    <Dialog
      title={t(template ? 'edit.settings' : 'settings.firstTitle')}
      onClose={onClose}
      onSubmit={() => {
        if (form.check()) onSave({ name: name.trim(), isDefault, isShared });
      }}
      footer={
        <>
          {onArchive && (
            <Button variant="danger" className="me-auto" disabled={busy} onClick={onArchive}>
              {t('settings.archive')}
            </Button>
          )}
          <Button onClick={onClose}>{t('action.cancel')}</Button>
          <Button type="submit" variant="primary" busy={busy}>
            {t(template ? 'action.save' : 'edit.publish')}
          </Button>
        </>
      }
    >
      {error != null && <ErrorNotice error={error} />}
      <TextField
        label={t('settings.name')}
        dir="auto"
        autoFocus
        maxLength={160}
        value={name}
        error={form.errors.name}
        onChange={(event) => {
          setName(event.target.value);
        }}
      />
      <div>
        <CheckField
          label={t('settings.default')}
          hint={t('settings.defaultHint')}
          checked={isDefault}
          onChange={setDefault}
        />
        {!template && me.dossiers.length > 1 && (
          <CheckField
            label={t('settings.shared')}
            hint={t('settings.sharedHint')}
            checked={isShared}
            onChange={setShared}
          />
        )}
      </div>
      {onCopy && (
        <Button className="justify-self-start" onClick={onCopy}>
          {t('settings.copy')}
        </Button>
      )}
    </Dialog>
  );
}
