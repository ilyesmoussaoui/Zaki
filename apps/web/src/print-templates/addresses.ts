import type { Paper, TemplateKind } from '@zaki/contracts';

export const TEMPLATES = '/settings/templates';

export const newTemplate = (kind: TemplateKind, paper: Paper, from?: string) =>
  `${TEMPLATES}/new?kind=${kind}&paper=${paper}${from ? `&from=${from}` : ''}`;
