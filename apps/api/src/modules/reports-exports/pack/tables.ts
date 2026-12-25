import type { Prisma, TenantTx } from '../../../platform/database/index.js';
import type { CellType } from '../../../platform/archive/index.js';

/**
 * The CSV files of the pack, with the meaning of every column in French and Arabic. The cells
 * come in this order from the `zaki_pack_*` functions (migration 20261226040300_audit_pack).
 */
export interface PackColumn {
  readonly name: string;
  readonly type: CellType;
  readonly fr: string;
  readonly ar: string;
}
export interface PackRow {
  /** The chain entry that proves the line. Null where the line proves nothing by itself. */
  readonly chain_id?: string | null;
  readonly sequence_no?: bigint | null;
  readonly cells: (string | null)[];
}
export interface Scope {
  readonly tenantId: string;
  readonly dossierId: string;
}
export interface PackTable {
  readonly path: string;
  readonly fr: string;
  readonly ar: string;
  readonly columns: readonly PackColumn[];
  /** Reads it a month at a time, so that no single query grows with the period. */
  readonly byMonth: boolean;
  rows(tx: TenantTx, s: Scope, from: Date, to: Date): Prisma.PrismaPromise<PackRow[]>;
}

const col =
  (type: CellType) =>
  (name: string, fr: string, ar: string): PackColumn => ({ name, type, fr, ar });
const text = col('text');
const amount = col('amount');
const quantity = col('quantity');
const integer = col('integer');
const date = col('date');

const sequence = text('sequence', "Position dans la chaîne d'intégrité", 'الرتبة في سلسلة السلامة');
const hash = text(
  'empreinte',
  "Empreinte SHA-256 de l'enregistrement dans la chaîne",
  'بصمة SHA-256 للتسجيل في السلسلة',
);
const id = text('id', 'Identifiant interne', 'المعرّف الداخلي');
const documentId = text(
  'id_piece',
  'Identifiant interne de la pièce, celui de la colonne id',
  'المعرّف الداخلي للوثيقة، وهو نفسه في عمود id',
);
const recordedAt = text(
  'valide_le',
  "Date et heure de validation, heure d'Alger",
  'تاريخ وساعة التصديق بتوقيت الجزائر',
);
const ht = amount('total_ht', 'Total hors taxe, après remises', 'المجموع خارج الرسم بعد التخفيضات');
const tva = amount('total_tva', 'Total de la TVA', 'مجموع الرسم على القيمة المضافة');
const ttc = amount('total_ttc', 'Total toutes taxes comprises', 'المجموع بكل الرسوم');
const stamp = amount('droit_timbre', 'Droit de timbre', 'حق الطابع');
const netPayable = amount('net_a_payer', 'Net à payer', 'الصافي للدفع');
const mode = text('mode_paiement', 'Mode de paiement', 'طريقة الدفع');
const tvaCode = text('code_tva', 'Code du taux de TVA', 'رمز نسبة الرسم على القيمة المضافة');
const tvaRate = quantity('taux_tva', 'Taux de TVA, en pour cent', 'نسبة الرسم بالمائة');
const line = integer('ligne', 'Numéro de la ligne dans la pièce', 'رقم السطر في الوثيقة');
const sku = text('reference', "Référence de l'article", 'مرجع السلعة');
const label = text('designation', 'Désignation', 'التعيين');
const qty = quantity('quantite', 'Quantité en unité de base', 'الكمية بالوحدة الأساسية');
const price = quantity('prix_unitaire_ht', 'Prix unitaire hors taxe', 'سعر الوحدة خارج الرسم');
const discountRate = quantity('remise_taux', 'Remise en pour cent', 'التخفيض بالمائة');
const discount = amount('remise_montant', 'Montant de la remise', 'مبلغ التخفيض');
const lineHt = amount('montant_ht', 'Montant hors taxe de la ligne', 'مبلغ السطر خارج الرسم');
const ruleset = text(
  'regles',
  'Jeu de règles légales appliqué, voir 06_regles',
  'مجموعة القواعد القانونية المطبقة، أنظر 06_regles',
);

const SALES = [
  text('numero', 'Numéro légal de la pièce', 'الرقم القانوني للوثيقة'),
  text('type', 'BL, facture, bon de commande, devis ou avoir', 'نوع الوثيقة'),
  date('date', 'Date de la pièce', 'تاريخ الوثيقة'),
  date('echeance', "Date d'échéance", 'تاريخ الاستحقاق'),
  date('date_livraison', 'Date de livraison', 'تاريخ التسليم'),
  text('piece_corrigee', "Facture corrigée par l'avoir", 'الفاتورة المصححة بالإشعار الدائن'),
  text('motif_avoir', "Motif de l'avoir", 'سبب الإشعار الدائن'),
  text('client', 'Raison sociale du client, telle qu’imprimée', 'اسم الزبون كما هو مطبوع'),
  text('client_nif', 'NIF du client', 'رقم التعريف الجبائي للزبون'),
  text('client_rc', 'Registre du commerce du client', 'السجل التجاري للزبون'),
  text('client_ai', "Article d'imposition du client", 'رقم المادة الجبائية للزبون'),
  text('client_adresse', 'Adresse du client', 'عنوان الزبون'),
  mode,
  amount('brut_ht', 'Total hors taxe avant remises', 'المجموع خارج الرسم قبل التخفيضات'),
  amount('remises', 'Remises de ligne et de pied', 'تخفيضات الأسطر والمجموع'),
  ht,
  tva,
  ttc,
  stamp,
  amount('consigne', "Consigne d'emballages", 'أمانة التغليف'),
  netPayable,
  recordedAt,
  sequence,
  hash,
  id,
];

const STATEMENT = [
  text('etat', 'Annuel (État 104) ou mensuel', 'سنوي (الكشف 104) أو شهري'),
  text('periode', 'Année ou mois déclaré', 'السنة أو الشهر المصرح به'),
  integer('rectificatif', '0 pour le premier dépôt, puis 1, 2...', '0 للإيداع الأول ثم 1، 2...'),
  date('depose_le', 'Date de dépôt', 'تاريخ الإيداع'),
  text('recu', 'Référence du dépôt', 'مرجع الإيداع'),
  integer('ligne', "Numéro de ligne dans l'état", 'رقم السطر في الكشف'),
  text('nom', 'Nom ou raison sociale', 'الاسم أو العنوان التجاري'),
  text('nif', 'NIF', 'رقم التعريف الجبائي'),
  text('rc', 'Registre du commerce', 'السجل التجاري'),
  text('ai', "Article d'imposition", 'رقم المادة الجبائية'),
  text('adresse', 'Adresse', 'العنوان'),
  text('numero_dgi', "Numéro d'enregistrement DGI", 'رقم التسجيل لدى المديرية العامة للضرائب'),
  text('facture', 'Numéro de facture, état mensuel', 'رقم الفاتورة في الكشف الشهري'),
  date('date_facture', 'Date de facture, état mensuel', 'تاريخ الفاتورة في الكشف الشهري'),
  amount('montant_ht', 'Montant hors taxe', 'المبلغ خارج الرسم'),
  amount('montant_tva', 'TVA', 'الرسم على القيمة المضافة'),
];

const IDENTITY: readonly (readonly [string, string, string])[] = [
  ['raison_sociale', 'Raison sociale', 'العنوان التجاري'],
  ['raison_sociale_ar', 'Raison sociale en arabe', 'العنوان التجاري بالعربية'],
  ['nom_commercial', 'Nom commercial', 'الاسم التجاري'],
  ['forme_juridique', 'Forme juridique', 'الشكل القانوني'],
  ['regime_fiscal', "Régime d'imposition", 'النظام الجبائي'],
  ['activite', 'Activité', 'النشاط'],
  ['code_activite', "Code d'activité", 'رمز النشاط'],
  ['capital', 'Capital social', 'رأس المال'],
  ['rc', 'Registre du commerce', 'السجل التجاري'],
  ['nif', "Numéro d'identification fiscale", 'رقم التعريف الجبائي'],
  ['nis', "Numéro d'identification statistique", 'رقم التعريف الإحصائي'],
  ['ai', "Article d'imposition", 'رقم المادة الجبائية'],
  ['adresse', 'Adresse', 'العنوان'],
  ['adresse_ar', 'Adresse en arabe', 'العنوان بالعربية'],
  ['wilaya', 'Wilaya', 'الولاية'],
  ['telephone', 'Téléphone', 'الهاتف'],
  ['email', 'Courriel', 'البريد الإلكتروني'],
  ['inspection', 'Service des impôts', 'مصلحة الضرائب'],
  ['autorisation_bl', "Numéro d'autorisation de BL", 'رقم الترخيص بسند التسليم'],
];

export const TABLES: readonly PackTable[] = [
  {
    path: '01_identite/dossier',
    fr: "Identité légale de l'entreprise à la date de l'export",
    ar: 'الهوية القانونية للمؤسسة بتاريخ الاستخراج',
    byMonth: false,
    columns: [
      ...IDENTITY.map(([name, fr, ar]) => text(name, fr, ar)),
      date('date_autorisation_bl', "Date de l'autorisation de BL", 'تاريخ الترخيص بسند التسليم'),
    ],
    rows: (tx, s) =>
      tx.$queryRaw`SELECT * FROM zaki_pack_company(${s.tenantId}::uuid, ${s.dossierId}::uuid)`,
  },
  {
    path: '01_identite/modifications',
    fr: "Modifications de l'identité légale pendant la période",
    ar: 'التعديلات على الهوية القانونية خلال الفترة',
    byMonth: false,
    columns: [
      text('date', "Date et heure, heure d'Alger", 'التاريخ والساعة بتوقيت الجزائر'),
      text('champ', 'Champ modifié', 'الحقل المعدل'),
      text('avant', 'Valeur précédente', 'القيمة السابقة'),
      text('apres', 'Nouvelle valeur', 'القيمة الجديدة'),
      text('utilisateur', 'Auteur de la modification', 'صاحب التعديل'),
    ],
    rows: (tx, s, from, to) =>
      tx.$queryRaw`SELECT * FROM zaki_pack_company_changes(
        ${s.tenantId}::uuid, ${s.dossierId}::uuid, ${from}::date, ${to}::date)`,
  },
  {
    path: '02_documents/ventes',
    fr: 'Pièces de vente validées, hors avoirs',
    ar: 'وثائق البيع المصدقة دون الإشعارات الدائنة',
    byMonth: true,
    columns: SALES,
    rows: (tx, s, from, to) =>
      tx.$queryRaw`SELECT * FROM zaki_pack_sales(
        ${s.tenantId}::uuid, ${s.dossierId}::uuid, ${from}::date, ${to}::date, false)`,
  },
  {
    path: '02_documents/avoirs',
    fr: 'Avoirs clients validés',
    ar: 'الإشعارات الدائنة المصدقة',
    byMonth: true,
    columns: SALES,
    rows: (tx, s, from, to) =>
      tx.$queryRaw`SELECT * FROM zaki_pack_sales(
        ${s.tenantId}::uuid, ${s.dossierId}::uuid, ${from}::date, ${to}::date, true)`,
  },
  {
    path: '02_documents/ventes_lignes',
    fr: 'Lignes des pièces de vente et des avoirs',
    ar: 'أسطر وثائق البيع والإشعارات الدائنة',
    byMonth: true,
    columns: [
      text('numero', 'Numéro de la pièce', 'رقم الوثيقة'),
      date('date', 'Date de la pièce', 'تاريخ الوثيقة'),
      line,
      sku,
      label,
      text('conditionnement', 'Conditionnement', 'التوضيب'),
      quantity('quantite_conditionnee', 'Nombre de conditionnements', 'عدد وحدات التوضيب'),
      qty,
      price,
      discountRate,
      discount,
      amount('part_remise_pied', 'Part de la remise de pied', 'حصة السطر من تخفيض المجموع'),
      lineHt,
      tvaCode,
      tvaRate,
      text('gratuit', 'oui pour une unité gratuite', 'oui للسلعة المجانية'),
      documentId,
    ],
    rows: (tx, s, from, to) =>
      tx.$queryRaw`SELECT * FROM zaki_pack_sales_lines(
        ${s.tenantId}::uuid, ${s.dossierId}::uuid, ${from}::date, ${to}::date)`,
  },
  {
    path: '02_documents/achats',
    fr: "Pièces d'achat validées, avoirs fournisseurs compris",
    ar: 'وثائق الشراء المصدقة بما فيها الإشعارات الدائنة',
    byMonth: true,
    columns: [
      text('numero', 'Numéro interne', 'الرقم الداخلي'),
      text('type', 'Bon de commande, réception, facture ou avoir', 'نوع الوثيقة'),
      date('date', 'Date de la pièce', 'تاريخ الوثيقة'),
      text('numero_fournisseur', 'Numéro donné par le fournisseur', 'رقم وثيقة المورد'),
      date('date_fournisseur', 'Date de la pièce du fournisseur', 'تاريخ وثيقة المورد'),
      text('piece_corrigee', "Facture corrigée par l'avoir", 'الفاتورة المصححة'),
      text('fournisseur', 'Raison sociale du fournisseur', 'اسم المورد'),
      text('fournisseur_nif', 'NIF du fournisseur', 'رقم التعريف الجبائي للمورد'),
      text('fournisseur_rc', 'Registre du commerce du fournisseur', 'السجل التجاري للمورد'),
      text('devise', 'Devise de la pièce', 'عملة الوثيقة'),
      // Eight decimals, so not a cell that shows four.
      text('taux_change', 'Cours en dinars', 'سعر الصرف بالدينار'),
      ht,
      tva,
      ttc,
      stamp,
      netPayable,
      mode,
      recordedAt,
      sequence,
      hash,
      id,
    ],
    rows: (tx, s, from, to) =>
      tx.$queryRaw`SELECT * FROM zaki_pack_purchases(
        ${s.tenantId}::uuid, ${s.dossierId}::uuid, ${from}::date, ${to}::date)`,
  },
  {
    path: '02_documents/achats_lignes',
    fr: "Lignes des pièces d'achat",
    ar: 'أسطر وثائق الشراء',
    byMonth: true,
    columns: [
      text('numero', 'Numéro de la pièce', 'رقم الوثيقة'),
      date('date', 'Date de la pièce', 'تاريخ الوثيقة'),
      line,
      sku,
      label,
      qty,
      price,
      discountRate,
      discount,
      lineHt,
      tvaCode,
      tvaRate,
      text('lot', 'Numéro de lot', 'رقم الحصة'),
      date('peremption', 'Date de péremption', 'تاريخ انتهاء الصلاحية'),
      documentId,
    ],
    rows: (tx, s, from, to) =>
      tx.$queryRaw`SELECT * FROM zaki_pack_purchase_lines(
        ${s.tenantId}::uuid, ${s.dossierId}::uuid, ${from}::date, ${to}::date)`,
  },
  {
    path: '03_tresorerie/encaissements',
    fr: 'Mouvements de caisse et de banque, entrées et sorties',
    ar: 'حركات الصندوق والبنك، المقبوضات والمدفوعات',
    byMonth: true,
    columns: [
      date('date', 'Date du mouvement', 'تاريخ الحركة'),
      text('code_compte', 'Code de la caisse ou du compte', 'رمز الصندوق أو الحساب'),
      text('compte', 'Caisse ou compte', 'الصندوق أو الحساب'),
      text('type_compte', 'Nature du compte', 'طبيعة الحساب'),
      text('nature', 'Nature du mouvement', 'طبيعة الحركة'),
      text('sens', 'IN pour une entrée, OUT pour une sortie', 'IN للقبض و OUT للدفع'),
      mode,
      amount('montant', 'Montant, droit de timbre compris', 'المبلغ شاملا حق الطابع'),
      stamp,
      amount('solde_apres', 'Solde du compte après le mouvement', 'رصيد الحساب بعد الحركة'),
      text('reglement', 'Numéro du règlement', 'رقم التسديد'),
      text('tiers', 'Client ou fournisseur', 'الزبون أو المورد'),
      text('reference', 'Numéro de chèque ou de virement', 'رقم الشيك أو التحويل'),
      text('libelle', 'Libellé', 'البيان'),
      text('annule', 'Identifiant du mouvement annulé', 'معرّف الحركة الملغاة'),
      text('enregistre_le', "Date et heure, heure d'Alger", 'التاريخ والساعة بتوقيت الجزائر'),
      sequence,
      hash,
      id,
    ],
    rows: (tx, s, from, to) =>
      tx.$queryRaw`SELECT * FROM zaki_pack_treasury(
        ${s.tenantId}::uuid, ${s.dossierId}::uuid, ${from}::date, ${to}::date)`,
  },
  {
    path: '03_tresorerie/timbre',
    fr: 'Calcul du droit de timbre de chaque règlement en espèces',
    ar: 'حساب حق الطابع لكل تسديد نقدي',
    byMonth: true,
    columns: [
      text('reglement', 'Numéro du règlement', 'رقم التسديد'),
      date('date', 'Date du règlement', 'تاريخ التسديد'),
      text('tiers', 'Client ou fournisseur', 'الزبون أو المورد'),
      mode,
      amount('montant', 'Montant du règlement', 'مبلغ التسديد'),
      amount('base', 'Montant soumis au droit', 'المبلغ الخاضع للحق'),
      integer('tranches', 'Nombre de tranches de 100 DA', 'عدد شرائح 100 دج'),
      quantity('tarif', 'Droit par tranche', 'الحق عن كل شريحة'),
      amount('droit_avant_plafond', 'Droit avant plafond', 'الحق قبل تطبيق الحد الأقصى'),
      stamp,
      ruleset,
      id,
    ],
    rows: (tx, s, from, to) =>
      tx.$queryRaw`SELECT * FROM zaki_pack_stamp_duty(
        ${s.tenantId}::uuid, ${s.dossierId}::uuid, ${from}::date, ${to}::date)`,
  },
  {
    path: '03_tresorerie/clotures_z',
    fr: 'Clôtures journalières de caisse',
    ar: 'الإقفال اليومي للصندوق',
    byMonth: true,
    columns: [
      integer('numero_z', 'Numéro de clôture, continu par caisse', 'رقم الإقفال، متسلسل لكل صندوق'),
      text('code_caisse', 'Code de la caisse', 'رمز الصندوق'),
      text('caisse', 'Caisse', 'الصندوق'),
      date('du', 'Premier jour couvert', 'أول يوم مشمول'),
      date('au', 'Jour de la clôture', 'يوم الإقفال'),
      amount('ouverture', "Solde d'ouverture", 'رصيد الافتتاح'),
      amount('entrees', 'Total des entrées', 'مجموع المقبوضات'),
      amount('sorties', 'Total des sorties', 'مجموع المدفوعات'),
      amount('theorique', 'Solde théorique', 'الرصيد النظري'),
      amount('compte', 'Solde compté', 'الرصيد المحسوب فعليا'),
      amount('ecart', 'Écart', 'الفارق'),
      text('motif_ecart', "Explication de l'écart", 'تفسير الفارق'),
      integer('nb_ventes', 'Nombre de factures', 'عدد الفواتير'),
      integer('nb_avoirs', "Nombre d'avoirs", 'عدد الإشعارات الدائنة'),
      amount('ventes_ht', 'Ventes hors taxe', 'المبيعات خارج الرسم'),
      tva,
      stamp,
      amount('ventes_ttc', 'Ventes toutes taxes comprises', 'المبيعات بكل الرسوم'),
      amount('avoirs_ttc', 'Avoirs toutes taxes comprises', 'الإشعارات الدائنة بكل الرسوم'),
      amount('cumul_ventes_ttc', 'Cumul perpétuel des ventes', 'المجموع التراكمي للمبيعات'),
      text('cloture_par', 'Personne qui a clôturé', 'القائم بالإقفال'),
      text('cloture_le', "Date et heure, heure d'Alger", 'التاريخ والساعة بتوقيت الجزائر'),
      sequence,
      hash,
    ],
    rows: (tx, s, from, to) =>
      tx.$queryRaw`SELECT * FROM zaki_pack_closings(
        ${s.tenantId}::uuid, ${s.dossierId}::uuid, ${from}::date, ${to}::date)`,
  },
  {
    path: '04_stock/mouvements',
    fr: 'Mouvements de stock validés, avec leur coût',
    ar: 'حركات المخزون المصدقة مع تكلفتها',
    byMonth: true,
    columns: [
      date('date', "Date de l'opération", 'تاريخ العملية'),
      text('operation', "Nature de l'opération", 'طبيعة العملية'),
      text('numero', "Numéro de l'opération", 'رقم العملية'),
      text('piece', "Pièce de vente ou d'achat liée", 'وثيقة البيع أو الشراء المرتبطة'),
      line,
      text('code_depot', 'Code du dépôt', 'رمز المستودع'),
      text('depot', 'Dépôt', 'المستودع'),
      sku,
      label,
      text('lot', 'Numéro de lot', 'رقم الحصة'),
      quantity('quantite', 'Quantité, négative pour une sortie', 'الكمية، سالبة عند الخروج'),
      quantity('cout_unitaire', 'Coût unitaire', 'تكلفة الوحدة'),
      amount('valeur', 'Valeur du mouvement', 'قيمة الحركة'),
      quantity('quantite_apres', 'Quantité en stock après', 'الكمية بعد الحركة'),
      amount('valeur_apres', 'Valeur du stock après', 'قيمة المخزون بعد الحركة'),
      quantity('pmp_apres', 'Prix moyen pondéré après', 'متوسط السعر المرجح بعد الحركة'),
      text('motif', 'Motif', 'السبب'),
      sequence,
      hash,
      id,
    ],
    rows: (tx, s, from, to) =>
      tx.$queryRaw`SELECT * FROM zaki_pack_stock(
        ${s.tenantId}::uuid, ${s.dossierId}::uuid, ${from}::date, ${to}::date)`,
  },
  {
    path: '05_fiscal/tva_ecritures',
    fr: "Écritures fiscales, source de la G50 et de l'État 104",
    ar: 'القيود الجبائية، مصدر التصريح G50 والكشف 104',
    byMonth: true,
    columns: [
      text('nature', 'TVA, droit de timbre ou IRG', 'رسم على القيمة المضافة أو طابع أو ضريبة'),
      text('piece', 'Numéro de la pièce', 'رقم الوثيقة'),
      date('date_piece', 'Date de la pièce', 'تاريخ الوثيقة'),
      date('fait_generateur', 'Date du fait générateur', 'تاريخ الواقعة المنشئة للرسم'),
      text('mois_declare', 'Mois de la G50 qui la porte', 'شهر التصريح G50'),
      text('tardive', 'oui si le mois d’origine était déposé', 'oui إذا كان شهرها الأصلي مودعا'),
      text('tiers', 'Client ou fournisseur', 'الزبون أو المورد'),
      text('tiers_nif', 'NIF', 'رقم التعريف الجبائي'),
      text('tiers_rc', 'Registre du commerce', 'السجل التجاري'),
      tvaCode,
      tvaRate,
      amount('base_ht', 'Base hors taxe, négative pour un avoir', 'الأساس خارج الرسم'),
      amount('taxe', 'Montant de la taxe', 'مبلغ الرسم'),
      text('deductible', 'oui si la TVA est déductible', 'oui إذا كان الرسم قابلا للخصم'),
      text('motif_non_deductible', 'Motif du refus', 'سبب رفض الخصم'),
      quantity('prorata', 'Prorata en pour cent', 'نسبة الخصم بالمائة'),
      text('immobilisation', 'oui pour un équipement', 'oui للتجهيزات'),
      text('vente_en_gros', 'oui pour une vente en gros', 'oui للبيع بالجملة'),
      ruleset,
      text('source', 'Nature de la pièce source', 'طبيعة الوثيقة المصدر'),
      text('id_source', 'Identifiant de la pièce source', 'معرّف الوثيقة المصدر'),
    ],
    rows: (tx, s, from, to) =>
      tx.$queryRaw`SELECT * FROM zaki_pack_tax_entries(
        ${s.tenantId}::uuid, ${s.dossierId}::uuid, ${from}::date, ${to}::date)`,
  },
  {
    path: '05_fiscal/g50',
    fr: 'Lignes des déclarations G50 déposées',
    ar: 'أسطر التصريحات G50 المودعة',
    byMonth: false,
    columns: [
      text('mois', 'Mois déclaré', 'الشهر المصرح به'),
      integer('rectificatif', '0 pour le premier dépôt', '0 للإيداع الأول'),
      date('deposee_le', 'Date de dépôt', 'تاريخ الإيداع'),
      text('recu', 'Référence du dépôt', 'مرجع الإيداع'),
      text('ligne', 'Clé de la ligne', 'مفتاح السطر'),
      text('code_officiel', 'Code officiel de la ligne', 'الرمز الرسمي للسطر'),
      text('libelle', 'Libellé', 'البيان'),
      quantity('taux', 'Taux en pour cent', 'النسبة بالمائة'),
      amount('base_ht', 'Base hors taxe', 'الأساس خارج الرسم'),
      amount('montant', 'Montant', 'المبلغ'),
      integer('pieces', 'Nombre de pièces', 'عدد الوثائق'),
      amount('total_a_payer', 'Total à payer de la déclaration', 'المجموع الواجب دفعه'),
      sequence,
      hash,
    ],
    rows: (tx, s, from, to) =>
      tx.$queryRaw`SELECT * FROM zaki_pack_g50(
        ${s.tenantId}::uuid, ${s.dossierId}::uuid, ${from}::date, ${to}::date)`,
  },
  {
    path: '05_fiscal/etat_clients',
    fr: 'États des clients déposés, annuels et mensuels',
    ar: 'كشوف الزبائن المودعة، السنوية والشهرية',
    byMonth: false,
    columns: STATEMENT,
    rows: (tx, s, from, to) =>
      tx.$queryRaw`SELECT * FROM zaki_pack_statements(
        ${s.tenantId}::uuid, ${s.dossierId}::uuid, ${from}::date, ${to}::date, true)`,
  },
  {
    path: '05_fiscal/etat_fournisseurs',
    fr: 'États des fournisseurs déposés avec les G50',
    ar: 'كشوف الموردين المودعة مع التصريحات G50',
    byMonth: false,
    columns: STATEMENT,
    rows: (tx, s, from, to) =>
      tx.$queryRaw`SELECT * FROM zaki_pack_statements(
        ${s.tenantId}::uuid, ${s.dossierId}::uuid, ${from}::date, ${to}::date, false)`,
  },
];
