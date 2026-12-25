import type { Catalogs } from '../translate.js';

const fr = {
  'errors.inventory.insufficient_stock':
    'Le stock ne suffit pas pour {sku} au dépôt {warehouse} : il manque {missing}.',
  'errors.inventory.warehouse_archived': 'Le dépôt {warehouse} est archivé.',
  'errors.inventory.warehouse_forbidden':
    'Vous n’avez pas le droit de faire ce mouvement au dépôt {warehouse}.',
  'errors.inventory.already_reversed': 'Cette opération a déjà été annulée.',
  'errors.inventory.count_incomplete': 'Inventaire incomplet : lignes non comptées, {missing}.',
  'errors.inventory.cost_unknown':
    'Le coût de {sku} est inconnu. Saisissez d’abord son stock initial avec son coût.',
  'errors.inventory.lot_required': 'Indiquez le numéro de lot et la date de péremption de {sku}.',
  'errors.inventory.lot_date_mismatch':
    'Le lot {lot} est déjà connu avec une autre date de péremption : {expiryDate}.',
  'errors.inventory.lot_expired': 'Le lot {lot} est périmé depuis le {expiryDate}.',
  'errors.inventory.lot_blocked': 'Le lot {lot} est bloqué ou rappelé.',
  'errors.inventory.lots_not_sellable':
    'Le reste du stock de {sku} est périmé ou bloqué : {quantity}.',
  'errors.inventory.deposit_exceeds_balance':
    'Le retour dépasse les emballages en circulation pour {returnable} : {held}.',
} as const;

export const inventoryErrorMessages: Catalogs<typeof fr> = {
  fr,
  ar: {
    'errors.inventory.insufficient_stock':
      'مخزون {sku} غير كاف في المستودع {warehouse}: ينقص {missing}.',
    'errors.inventory.warehouse_archived': 'المستودع {warehouse} مؤرشف.',
    'errors.inventory.warehouse_forbidden': 'ليس لديك الحق في هذه الحركة في المستودع {warehouse}.',
    'errors.inventory.already_reversed': 'تم إلغاء هذه العملية من قبل.',
    'errors.inventory.count_incomplete': 'الجرد غير مكتمل: أسطر لم تُحسب، {missing}.',
    'errors.inventory.cost_unknown': 'تكلفة {sku} غير معروفة. أدخل أولا مخزونه الأولي مع تكلفته.',
    'errors.inventory.lot_required': 'أدخل رقم الدفعة وتاريخ انتهاء صلاحية {sku}.',
    'errors.inventory.lot_date_mismatch':
      'الدفعة {lot} معروفة من قبل بتاريخ انتهاء آخر: {expiryDate}.',
    'errors.inventory.lot_expired': 'انتهت صلاحية الدفعة {lot} منذ {expiryDate}.',
    'errors.inventory.lot_blocked': 'الدفعة {lot} محجوزة أو مسترجعة.',
    'errors.inventory.lots_not_sellable':
      'ما بقي من مخزون {sku} منتهي الصلاحية أو محجوز: {quantity}.',
    'errors.inventory.deposit_exceeds_balance':
      'الإرجاع يتجاوز الأغلفة المتداولة من {returnable}: {held}.',
  },
};
