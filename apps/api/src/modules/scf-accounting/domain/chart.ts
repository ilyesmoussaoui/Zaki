/**
 * The SCF chart given to a new company: law 07-11, and the nomenclature of the order of
 * 26 July 2008. Accounts of four digits and more are common subdivisions, not part of the
 * order. Sources and open points: docs/spec/accounting-scf.md.
 */
export type AccountType = 'ASSET' | 'LIABILITY' | 'EQUITY' | 'INCOME' | 'EXPENSE';
export interface ChartAccount {
  readonly code: string;
  readonly fr: string;
  readonly ar: string;
}

const CHART: readonly (readonly [code: string, fr: string, ar: string])[] = [
  // Class 1: capital
  ['10', 'Capital, réserves et assimilés', 'رأس المال والاحتياطات وما يماثلها'],
  ['101', 'Capital émis', 'رأس المال الصادر'],
  ['103', 'Primes liées au capital social', 'العلاوات المرتبطة برأس مال الشركة'],
  ['104', "Écart d'évaluation", 'فارق التقييم'],
  ['105', 'Écart de réévaluation', 'فارق إعادة التقييم'],
  ['106', 'Réserves (légale, statutaire, ordinaire)', 'الاحتياطات (القانونية والأساسية والعادية)'],
  ['107', "Écart d'équivalence", 'فارق المعادلة'],
  ['108', "Compte de l'exploitant", 'حساب المستغل'],
  ['109', 'Capital souscrit non appelé', 'رأس المال المكتتب غير المطلوب'],
  ['11', 'Report à nouveau', 'الترحيل من جديد'],
  ['110', 'Report à nouveau créditeur', 'الترحيل من جديد الدائن'],
  ['119', 'Report à nouveau débiteur', 'الترحيل من جديد المدين'],
  ['12', "Résultat de l'exercice", 'نتيجة السنة المالية'],
  ['120', "Résultat de l'exercice (bénéfice)", 'نتيجة السنة المالية (ربح)'],
  ['129', "Résultat de l'exercice (perte)", 'نتيجة السنة المالية (خسارة)'],
  [
    '13',
    'Produits et charges différés hors cycle d’exploitation',
    'المنتوجات والأعباء المؤجلة خارج دورة الاستغلال',
  ],
  ['131', "Subventions d'équipement", 'إعانات التجهيز'],
  ['132', "Autres subventions d'investissement", 'إعانات الاستثمار الأخرى'],
  ['133', 'Impôts différés actif', 'الضرائب المؤجلة على الأصول'],
  ['134', 'Impôts différés passif', 'الضرائب المؤجلة على الخصوم'],
  ['138', 'Autres produits et charges différés', 'المنتوجات والأعباء الأخرى المؤجلة'],
  ['15', 'Provisions pour charges, passifs non courants', 'مؤونات الأعباء، الخصوم غير الجارية'],
  [
    '153',
    'Provisions pour pensions et obligations similaires',
    'مؤونات المعاشات والالتزامات المماثلة',
  ],
  ['155', 'Provisions pour impôts', 'مؤونات الضرائب'],
  [
    '156',
    'Provisions pour renouvellement des immobilisations concédées',
    'مؤونات تجديد التثبيتات الممنوحة امتيازا',
  ],
  [
    '158',
    'Autres provisions pour charges, passifs non courants',
    'المؤونات الأخرى للأعباء، الخصوم غير الجارية',
  ],
  ['16', 'Emprunts et dettes assimilées', 'الاقتراضات والديون المماثلة'],
  ['161', 'Titres participatifs', 'السندات المساهمية'],
  ['162', 'Emprunts obligataires convertibles', 'الاقتراضات السندية القابلة للتحويل'],
  ['163', 'Autres emprunts obligataires', 'الاقتراضات السندية الأخرى'],
  ['164', 'Emprunts auprès des établissements de crédit', 'الاقتراضات لدى مؤسسات القرض'],
  ['165', 'Dépôts et cautionnements reçus', 'الودائع والكفالات المقبوضة'],
  ['167', 'Dettes sur contrat de location-financement', 'الديون المترتبة على عقد الإيجار التمويلي'],
  ['168', 'Autres emprunts et dettes assimilées', 'الاقتراضات والديون المماثلة الأخرى'],
  ['169', 'Primes de remboursement des obligations', 'علاوات تسديد السندات'],
  ['17', 'Dettes rattachées à des participations', 'الديون المرتبطة بالمساهمات'],
  ['171', 'Dettes rattachées à des participations du groupe', 'الديون المرتبطة بمساهمات المجمع'],
  [
    '172',
    'Dettes rattachées à des participations hors groupe',
    'الديون المرتبطة بمساهمات خارج المجمع',
  ],
  ['173', 'Dettes rattachées à des sociétés en participation', 'الديون المرتبطة بشركات المحاصة'],
  ['178', 'Autres dettes rattachées à des participations', 'الديون الأخرى المرتبطة بالمساهمات'],
  ['18', 'Comptes de liaison des établissements', 'حسابات الارتباط الخاصة بالمؤسسات'],
  ['181', 'Comptes de liaison entre établissements', 'حسابات الارتباط بين المؤسسات'],
  [
    '188',
    'Comptes de liaison entre sociétés en participation',
    'حسابات الارتباط بين شركات المحاصة',
  ],

  // Class 2: fixed assets
  ['20', 'Immobilisations incorporelles', 'التثبيتات المعنوية'],
  ['203', 'Frais de développement immobilisables', 'مصاريف التطوير القابلة للتثبيت'],
  ['204', 'Logiciels informatiques et assimilés', 'برمجيات المعلوماتية وما شابهها'],
  ['205', 'Concessions, brevets, licences et marques', 'الامتيازات والبراءات والرخص والعلامات'],
  ['207', "Écart d'acquisition (goodwill)", 'فارق الاقتناء'],
  ['208', 'Autres immobilisations incorporelles', 'التثبيتات المعنوية الأخرى'],
  ['21', 'Immobilisations corporelles', 'التثبيتات العينية'],
  ['211', 'Terrains', 'الأراضي'],
  ['212', 'Agencements et aménagements de terrains', 'عمليات ترتيب وتهيئة الأراضي'],
  ['213', 'Constructions', 'البناءات'],
  ['215', 'Installations techniques, matériel et outillage', 'المنشآت التقنية والمعدات والأدوات'],
  ['218', 'Autres immobilisations corporelles', 'التثبيتات العينية الأخرى'],
  ['2182', 'Matériel de transport', 'معدات النقل'],
  ['2183', 'Matériel de bureau et informatique', 'معدات المكتب والمعلوماتية'],
  ['2184', 'Mobilier', 'الأثاث'],
  ['22', 'Immobilisations en concession', 'التثبيتات في شكل امتياز'],
  ['221', 'Terrains en concession', 'الأراضي الممنوحة امتيازا'],
  ['222', 'Agencements de terrains en concession', 'ترتيبات الأراضي الممنوحة امتيازا'],
  ['223', 'Constructions en concession', 'البناءات الممنوحة امتيازا'],
  ['225', 'Installations techniques en concession', 'المنشآت التقنية الممنوحة امتيازا'],
  ['228', 'Autres immobilisations en concession', 'التثبيتات الأخرى الممنوحة امتيازا'],
  ['229', 'Droits du concédant', 'حقوق مانح الامتياز'],
  ['23', 'Immobilisations en cours', 'التثبيتات الجاري إنجازها'],
  ['232', 'Immobilisations corporelles en cours', 'التثبيتات العينية الجاري إنجازها'],
  ['237', 'Immobilisations incorporelles en cours', 'التثبيتات المعنوية الجاري إنجازها'],
  ['238', 'Avances et acomptes sur immobilisations', 'التسبيقات والمدفوعات على الحساب للتثبيتات'],
  ['26', 'Participations et créances rattachées', 'المساهمات والحسابات الدائنة الملحقة بها'],
  ['261', 'Titres de filiales', 'سندات الفروع المنتسبة'],
  ['262', 'Autres titres de participation', 'سندات المساهمة الأخرى'],
  ['265', 'Titres mis en équivalence', 'سندات المساهمة المقومة بالمعادلة'],
  [
    '266',
    'Créances rattachées à des participations du groupe',
    'الحسابات الدائنة الملحقة بمساهمات المجمع',
  ],
  [
    '267',
    'Créances rattachées à des participations hors groupe',
    'الحسابات الدائنة الملحقة بمساهمات خارج المجمع',
  ],
  [
    '268',
    'Créances rattachées à des sociétés en participation',
    'الحسابات الدائنة الملحقة بشركات المحاصة',
  ],
  [
    '269',
    'Versements à effectuer sur titres non libérés',
    'الدفعات الباقية على السندات غير المسددة',
  ],
  ['27', 'Autres immobilisations financières', 'التثبيتات المالية الأخرى'],
  ['271', 'Titres immobilisés autres que de portefeuille', 'السندات المثبتة غير سندات المحفظة'],
  ['272', 'Titres représentatifs de droit de créance', 'السندات الممثلة لحق الدين'],
  ['273', "Titres immobilisés de l'activité de portefeuille", 'السندات المثبتة لنشاط المحفظة'],
  [
    '274',
    'Prêts et créances sur contrat de location-financement',
    'القروض والحسابات الدائنة على عقد الإيجار التمويلي',
  ],
  ['275', 'Dépôts et cautionnements versés', 'الودائع والكفالات المدفوعة'],
  ['276', 'Autres créances immobilisées', 'الحسابات الدائنة الأخرى المثبتة'],
  ['28', 'Amortissements des immobilisations', 'اهتلاك التثبيتات'],
  ['280', 'Amortissements des immobilisations incorporelles', 'اهتلاك التثبيتات المعنوية'],
  ['281', 'Amortissements des immobilisations corporelles', 'اهتلاك التثبيتات العينية'],
  ['2812', 'Amortissements des aménagements de terrains', 'اهتلاك ترتيبات وتهيئة الأراضي'],
  ['2813', 'Amortissements des constructions', 'اهتلاك البناءات'],
  [
    '2815',
    'Amortissements des installations, matériel et outillage',
    'اهتلاك المنشآت التقنية والمعدات والأدوات',
  ],
  [
    '2818',
    'Amortissements des autres immobilisations corporelles',
    'اهتلاك التثبيتات العينية الأخرى',
  ],
  ['282', 'Amortissements des immobilisations en concession', 'اهتلاك التثبيتات الممنوحة امتيازا'],
  ['29', 'Pertes de valeur sur immobilisations', 'خسائر القيمة عن التثبيتات'],
  [
    '290',
    'Pertes de valeur sur immobilisations incorporelles',
    'خسائر القيمة عن التثبيتات المعنوية',
  ],
  ['291', 'Pertes de valeur sur immobilisations corporelles', 'خسائر القيمة عن التثبيتات العينية'],
  [
    '292',
    'Pertes de valeur sur immobilisations en concession',
    'خسائر القيمة عن التثبيتات الممنوحة امتيازا',
  ],
  [
    '293',
    'Pertes de valeur sur immobilisations en cours',
    'خسائر القيمة عن التثبيتات الجاري إنجازها',
  ],
  ['296', 'Pertes de valeur sur participations', 'خسائر القيمة عن المساهمات'],
  [
    '297',
    'Pertes de valeur sur autres titres immobilisés',
    'خسائر القيمة عن السندات المثبتة الأخرى',
  ],
  [
    '298',
    'Pertes de valeur sur autres actifs financiers immobilisés',
    'خسائر القيمة عن الأصول المالية المثبتة الأخرى',
  ],

  // Class 3: stocks
  ['30', 'Stocks de marchandises', 'المخزونات من البضائع'],
  ['31', 'Matières premières et fournitures', 'المواد الأولية واللوازم'],
  ['32', 'Autres approvisionnements', 'التموينات الأخرى'],
  ['321', 'Matières consommables', 'المواد القابلة للاستهلاك'],
  ['322', 'Fournitures consommables', 'اللوازم القابلة للاستهلاك'],
  ['326', 'Emballages', 'الأغلفة'],
  ['33', 'En-cours de production de biens', 'سلع قيد الإنتاج'],
  ['331', 'Produits en cours', 'المنتجات الجاري إنجازها'],
  ['335', 'Travaux en cours', 'الأشغال الجاري إنجازها'],
  ['34', 'En-cours de production de services', 'خدمات قيد الإنتاج'],
  ['341', 'Études en cours', 'الدراسات الجاري إنجازها'],
  ['345', 'Prestations de services en cours', 'الخدمات الجاري تقديمها'],
  ['35', 'Stocks de produits', 'المخزونات من المنتجات'],
  ['351', 'Produits intermédiaires', 'المنتجات الوسيطة'],
  ['355', 'Produits finis', 'المنتجات تامة الصنع'],
  ['358', 'Produits résiduels', 'المنتجات المتبقية'],
  [
    '37',
    "Stocks à l'extérieur (en cours de route, en dépôt)",
    'المخزونات في الخارج (في الطريق أو في الإيداع)',
  ],
  ['38', 'Achats stockés', 'المشتريات المخزنة'],
  ['380', 'Marchandises stockées', 'البضائع المخزنة'],
  ['381', 'Matières premières et fournitures stockées', 'المواد الأولية واللوازم المخزنة'],
  ['382', 'Autres approvisionnements stockés', 'التموينات الأخرى المخزنة'],
  [
    '39',
    'Pertes de valeur sur stocks et en-cours',
    'خسائر القيمة عن المخزونات والمنتجات قيد التنفيذ',
  ],
  ['390', 'Pertes de valeur sur stocks de marchandises', 'خسائر القيمة عن مخزونات البضائع'],
  [
    '391',
    'Pertes de valeur sur matières premières et fournitures',
    'خسائر القيمة عن المواد الأولية واللوازم',
  ],
  ['392', 'Pertes de valeur sur autres approvisionnements', 'خسائر القيمة عن التموينات الأخرى'],
  ['393', 'Pertes de valeur sur en-cours de biens', 'خسائر القيمة عن السلع قيد الإنتاج'],
  ['394', 'Pertes de valeur sur en-cours de services', 'خسائر القيمة عن الخدمات قيد الإنتاج'],
  ['395', 'Pertes de valeur sur stocks de produits', 'خسائر القيمة عن مخزونات المنتجات'],
  ['397', "Pertes de valeur sur stocks à l'extérieur", 'خسائر القيمة عن المخزونات في الخارج'],

  // Class 4: third parties
  ['40', 'Fournisseurs et comptes rattachés', 'الموردون والحسابات الملحقة'],
  ['401', 'Fournisseurs de stocks et services', 'موردو المخزونات والخدمات'],
  ['403', 'Fournisseurs, effets à payer', 'الموردون، السندات الواجب دفعها'],
  ['404', "Fournisseurs d'immobilisations", 'موردو التثبيتات'],
  [
    '405',
    "Fournisseurs d'immobilisations, effets à payer",
    'موردو التثبيتات، السندات الواجب دفعها',
  ],
  ['408', 'Fournisseurs, factures non parvenues', 'الموردون، الفواتير التي لم تصل'],
  ['409', 'Fournisseurs débiteurs', 'الموردون المدينون'],
  [
    '4091',
    'Avances et acomptes versés sur commandes',
    'التسبيقات والمدفوعات على الحساب عن الطلبات',
  ],
  ['4096', 'Créances pour emballages à rendre', 'حسابات دائنة عن أغلفة واجب إرجاعها'],
  ['4098', 'Rabais, remises et ristournes à obtenir', 'تخفيضات وتنزيلات ومحسومات منتظرة'],
  ['41', 'Clients et comptes rattachés', 'الزبائن والحسابات الملحقة'],
  ['411', 'Clients', 'الزبائن'],
  ['413', 'Clients, effets à recevoir', 'الزبائن، السندات المطلوب تحصيلها'],
  ['416', 'Clients douteux', 'الزبائن المشكوك فيهم'],
  [
    '417',
    'Créances sur travaux ou prestations en cours',
    'حسابات دائنة عن أشغال أو خدمات جاري إنجازها',
  ],
  ['418', 'Clients, produits non encore facturés', 'الزبائن، منتوجات لم تعد فواتيرها بعد'],
  ['419', 'Clients créditeurs', 'الزبائن الدائنون'],
  [
    '4191',
    'Avances et acomptes reçus sur commandes',
    'التسبيقات والمدفوعات على الحساب المقبوضة عن الطلبات',
  ],
  ['4196', 'Dettes pour emballages consignés', 'ديون عن أغلفة مؤتمنة'],
  ['4198', 'Rabais, remises et ristournes à accorder', 'تخفيضات وتنزيلات ومحسومات للمنح'],
  ['42', 'Personnel et comptes rattachés', 'المستخدمون والحسابات الملحقة'],
  ['421', 'Personnel, rémunérations dues', 'المستخدمون، الأجور المستحقة'],
  ['422', 'Fonds des œuvres sociales', 'أموال الخدمات الاجتماعية'],
  ['423', 'Participation des salariés au résultat', 'مساهمة الأجراء في النتيجة'],
  ['425', 'Personnel, avances et acomptes accordés', 'المستخدمون، التسبيقات والمدفوعات على الحساب'],
  ['426', 'Personnel, dépôts reçus', 'المستخدمون، الودائع المقبوضة'],
  ['427', 'Personnel, oppositions sur salaires', 'المستخدمون، الاعتراضات على الأجور'],
  [
    '428',
    'Personnel, charges à payer et produits à recevoir',
    'المستخدمون، أعباء للدفع ومنتوجات للاستلام',
  ],
  ['43', 'Organismes sociaux et comptes rattachés', 'الهيئات الاجتماعية والحسابات الملحقة'],
  ['431', 'Sécurité sociale (CNAS)', 'الضمان الاجتماعي'],
  ['432', 'Autres organismes sociaux (CACOBATPH)', 'الهيئات الاجتماعية الأخرى (كاكوبات)'],
  ['438', 'Organismes sociaux, charges à payer', 'الهيئات الاجتماعية، أعباء للدفع'],
  [
    '44',
    'État, collectivités publiques et comptes rattachés',
    'الدولة والجماعات العمومية والحسابات الملحقة',
  ],
  ['441', 'État, subventions à recevoir', 'الدولة، الإعانات المطلوب استلامها'],
  [
    '442',
    'État, impôts recouvrables sur des tiers',
    'الدولة، الضرائب القابلة للتحصيل من أطراف أخرى',
  ],
  ['4421', 'IRG retenu sur salaires', 'الضريبة على الدخل الإجمالي المقتطعة من الأجور'],
  ['4428', 'Autres retenues à la source', 'الاقتطاعات الأخرى من المصدر'],
  ['443', "Opérations particulières avec l'État", 'العمليات الخاصة مع الدولة'],
  ['444', 'État, impôts sur les résultats', 'الدولة، الضرائب على النتائج'],
  ['445', "État, taxes sur le chiffre d'affaires", 'الدولة، الرسوم على رقم الأعمال'],
  ['4455', 'Taxes à décaisser (G50)', 'رسوم للتسديد (ج 50)'],
  ['4456', 'TVA déductible', 'الرسم على القيمة المضافة القابل للاسترجاع'],
  ['44562', 'TVA déductible sur immobilisations', 'الرسم القابل للاسترجاع على التثبيتات'],
  ['44566', 'TVA déductible sur biens et services', 'الرسم القابل للاسترجاع على السلع والخدمات'],
  ['44568', 'Crédit de TVA à reporter', 'رصيد الرسم الواجب ترحيله'],
  ['4457', 'TVA et droits collectés', 'الرسم والحقوق المحصلة'],
  ['44571', 'TVA collectée sur ventes', 'الرسم على القيمة المضافة المحصل على المبيعات'],
  ['44575', 'Droit de timbre collecté pour le Trésor', 'حقوق الطابع المحصلة لفائدة الخزينة'],
  ['4458', 'Taxes à régulariser ou en attente', 'رسوم للتسوية أو في الانتظار'],
  ['446', 'Organismes internationaux', 'الهيئات الدولية'],
  [
    '447',
    'Autres impôts, taxes et versements assimilés',
    'الضرائب والرسوم والمدفوعات المماثلة الأخرى',
  ],
  ['448', 'État, charges à payer et produits à recevoir', 'الدولة، أعباء للدفع ومنتوجات للاستلام'],
  ['45', 'Groupe et associés', 'المجمع والشركاء'],
  ['451', 'Opérations du groupe', 'عمليات المجمع'],
  ['455', 'Associés, comptes courants', 'الشركاء، الحسابات الجارية'],
  ['456', 'Associés, opérations sur le capital', 'الشركاء، العمليات على رأس المال'],
  ['457', 'Associés, dividendes à payer', 'الشركاء، الحصص الواجب دفعها'],
  ['458', 'Associés, opérations faites en commun', 'الشركاء، العمليات المنجزة بالاشتراك'],
  ['46', 'Débiteurs divers et créditeurs divers', 'مدينون مختلفون ودائنون مختلفون'],
  ['462', "Créances sur cessions d'immobilisations", 'حسابات دائنة عن التنازل عن التثبيتات'],
  ['464', 'Dettes sur acquisitions de valeurs mobilières', 'ديون عن اقتناء القيم المنقولة'],
  [
    '465',
    'Créances sur cessions de valeurs mobilières',
    'حسابات دائنة عن التنازل عن القيم المنقولة',
  ],
  ['467', 'Autres comptes débiteurs ou créditeurs', 'الحسابات الأخرى المدينة أو الدائنة'],
  [
    '468',
    'Diverses charges à payer et produits à recevoir',
    'أعباء مختلفة للدفع ومنتوجات للاستلام',
  ],
  ['47', "Comptes transitoires ou d'attente", 'الحسابات الانتقالية أو الانتظارية'],
  ['471', "Compte d'attente", 'حساب انتظار'],
  [
    '48',
    "Charges ou produits constatés d'avance et provisions",
    'الأعباء أو المنتوجات المعاينة مسبقا والمؤونات',
  ],
  ['481', 'Provisions, passifs courants', 'المؤونات، الخصوم الجارية'],
  ['486', "Charges constatées d'avance", 'الأعباء المعاينة مسبقا'],
  ['487', "Produits constatés d'avance", 'المنتوجات المعاينة مسبقا'],
  ['49', 'Pertes de valeur sur comptes de tiers', 'خسائر القيمة عن حسابات الغير'],
  ['491', 'Pertes de valeur sur comptes de clients', 'خسائر القيمة عن حسابات الزبائن'],
  [
    '495',
    'Pertes de valeur sur comptes du groupe et associés',
    'خسائر القيمة عن حسابات المجمع والشركاء',
  ],
  ['496', 'Pertes de valeur sur débiteurs divers', 'خسائر القيمة عن حسابات المدينين المختلفين'],
  ['498', 'Pertes de valeur sur autres comptes de tiers', 'خسائر القيمة عن حسابات الغير الأخرى'],

  // Class 5: cash and investments
  ['50', 'Valeurs mobilières de placement', 'القيم المنقولة للتوظيف'],
  ['501', 'Parts dans des entreprises liées', 'الحصص في المؤسسات المرتبطة'],
  ['502', 'Actions propres', 'الأسهم الخاصة'],
  [
    '503',
    'Autres actions ou titres conférant un droit de propriété',
    'الأسهم الأخرى أو السندات المخولة حقا في الملكية',
  ],
  ['506', 'Obligations, bons du Trésor et bons de caisse', 'السندات وقسائم الخزينة وقسائم الصندوق'],
  ['508', 'Autres valeurs mobilières de placement', 'قيم التوظيف المنقولة الأخرى'],
  [
    '509',
    'Versements à effectuer sur valeurs non libérées',
    'الدفعات الباقية على قيم التوظيف غير المسددة',
  ],
  ['51', 'Banques, établissements financiers et assimilés', 'البنوك والمؤسسات المالية وما يماثلها'],
  ['511', "Valeurs à l'encaissement", 'قيم للتحصيل'],
  ['512', 'Banques, comptes courants', 'البنوك، الحسابات الجارية'],
  ['515', 'Trésor public et établissements publics', 'الخزينة العمومية والمؤسسات العمومية'],
  ['517', 'Autres organismes financiers (CCP)', 'الهيئات المالية الأخرى (الحساب البريدي الجاري)'],
  ['518', 'Intérêts courus', 'الفوائد المنتظرة'],
  ['519', 'Concours bancaires courants', 'المساهمات البنكية الجارية'],
  ['52', 'Instruments financiers dérivés', 'الأدوات المالية المشتقة'],
  ['53', 'Caisse', 'الصندوق'],
  ['531', 'Caisses', 'الصناديق'],
  ['532', 'Caisses des camions', 'صناديق الشاحنات'],
  ['54', "Régies d'avances et accréditifs", 'وكالات التسبيقات والاعتمادات'],
  ['541', "Régies d'avances", 'وكالات التسبيقات'],
  ['542', 'Accréditifs', 'الاعتمادات'],
  ['58', 'Virements internes', 'التحويلات الداخلية'],
  ['581', 'Virements de fonds', 'تحويلات الأموال'],
  ['588', 'Autres virements internes', 'التحويلات الداخلية الأخرى'],
  [
    '59',
    'Pertes de valeur sur actifs financiers courants',
    'خسائر القيمة عن الأصول المالية الجارية',
  ],
  [
    '591',
    'Pertes de valeur sur banques et établissements financiers',
    'خسائر القيمة عن البنوك والمؤسسات المالية',
  ],
  [
    '594',
    "Pertes de valeur sur régies d'avances et accréditifs",
    'خسائر القيمة عن وكالات التسبيقات والاعتمادات',
  ],

  // Class 6: expenses
  ['60', 'Achats consommés', 'المشتريات المستهلكة'],
  ['600', 'Achats de marchandises vendues', 'مشتريات البضائع المبيعة'],
  ['601', 'Matières premières', 'المواد الأولية'],
  ['602', 'Autres approvisionnements', 'التموينات الأخرى'],
  ['603', 'Variations des stocks', 'تغيرات المخزونات'],
  ['604', "Achats d'études et de prestations de services", 'مشتريات الدراسات والخدمات المؤداة'],
  ['605', 'Achats de matériel, équipements et travaux', 'مشتريات المعدات والتجهيزات والأشغال'],
  [
    '607',
    'Achats non stockés de matières et fournitures',
    'المشتريات غير المخزنة من المواد والتوريدات',
  ],
  ['608', "Frais accessoires d'achat", 'مصاريف الشراء التابعة'],
  [
    '609',
    'Rabais, remises et ristournes obtenus sur achats',
    'التخفيضات والتنزيلات والمحسومات المتحصل عليها عن المشتريات',
  ],
  ['61', 'Services extérieurs', 'الخدمات الخارجية'],
  ['611', 'Sous-traitance générale', 'التقاول العام'],
  ['613', 'Locations', 'الإيجارات'],
  [
    '614',
    'Charges locatives et charges de copropriété',
    'الأعباء الإيجارية وأعباء الملكية المشتركة',
  ],
  ['615', 'Entretien, réparations et maintenance', 'الصيانة والتصليحات والرعاية'],
  ['616', "Primes d'assurances", 'أقساط التأمينات'],
  ['617', 'Études et recherches', 'الدراسات والأبحاث'],
  ['618', 'Documentation et divers', 'التوثيق والمستجدات'],
  [
    '619',
    'Rabais, remises et ristournes obtenus sur services',
    'التخفيضات المتحصل عليها عن الخدمات الخارجية',
  ],
  ['62', 'Autres services extérieurs', 'الخدمات الخارجية الأخرى'],
  ['621', "Personnel extérieur à l'entité", 'العاملون الخارجيون عن المؤسسة'],
  ['622', "Rémunérations d'intermédiaires et honoraires", 'أجور الوسطاء والأتعاب'],
  ['623', 'Publicité, publications, relations publiques', 'الإشهار والنشر والعلاقات العامة'],
  [
    '624',
    'Transports de biens et transport collectif du personnel',
    'نقل السلع والنقل الجماعي للمستخدمين',
  ],
  ['625', 'Déplacements, missions et réceptions', 'التنقلات والمهمات والاستقبالات'],
  ['626', 'Frais postaux et de télécommunications', 'مصاريف البريد والاتصالات السلكية واللاسلكية'],
  ['627', 'Services bancaires et assimilés', 'الخدمات المصرفية وما شابهها'],
  ['628', 'Cotisations et divers', 'الاشتراكات والمستجدات'],
  [
    '629',
    'Rabais, remises et ristournes obtenus sur autres services',
    'التخفيضات المتحصل عليها عن الخدمات الخارجية الأخرى',
  ],
  ['63', 'Charges de personnel', 'أعباء المستخدمين'],
  ['631', 'Rémunérations du personnel', 'أجور المستخدمين'],
  ['634', "Rémunération de l'exploitant individuel", 'أجر المستغل الفردي'],
  ['635', 'Cotisations aux organismes sociaux', 'الاشتراكات المدفوعة للهيئات الاجتماعية'],
  ['6351', 'Cotisations patronales CNAS', 'اشتراكات صاحب العمل في الضمان الاجتماعي'],
  ['6355', 'Cotisations patronales CACOBATPH', 'اشتراكات صاحب العمل في كاكوبات'],
  ['636', "Charges sociales de l'exploitant individuel", 'الأعباء الاجتماعية للمستغل الفردي'],
  ['637', 'Autres charges sociales', 'الأعباء الاجتماعية الأخرى'],
  ['638', 'Autres charges de personnel', 'أعباء المستخدمين الأخرى'],
  ['64', 'Impôts, taxes et versements assimilés', 'الضرائب والرسوم والمدفوعات المماثلة'],
  ['641', 'Impôts et taxes sur rémunérations', 'الضرائب والرسوم على الأجور'],
  [
    '642',
    "Taxes non récupérables sur le chiffre d'affaires",
    'الرسوم غير المسترجعة على رقم الأعمال',
  ],
  ['645', 'Autres impôts et taxes', 'الضرائب والرسوم الأخرى'],
  ['6457', 'Droits de timbre', 'حقوق الطابع'],
  ['65', 'Autres charges opérationnelles', 'الأعباء العملياتية الأخرى'],
  [
    '651',
    'Redevances pour concessions, brevets et licences',
    'الأتاوى المترتبة على الامتيازات والبراءات والرخص',
  ],
  ['652', "Moins-values sur cessions d'actifs immobilisés", 'نواقص القيم عن التنازل عن أصول مثبتة'],
  ['653', 'Jetons de présence', 'أتعاب الحضور'],
  ['654', 'Pertes sur créances irrécouvrables', 'خسائر عن حسابات دائنة غير قابلة للتحصيل'],
  [
    '655',
    'Quote-part de résultat sur opérations en commun',
    'قسط النتيجة عن العمليات المنجزة بصورة مشتركة',
  ],
  [
    '656',
    'Amendes, pénalités, subventions accordées, dons',
    'الغرامات والعقوبات والإعانات الممنوحة والهبات',
  ],
  ['657', 'Charges exceptionnelles de gestion courante', 'أعباء التسيير الجاري الاستثنائية'],
  [
    '6571',
    'Écarts d’inventaire négatifs et pertes de marchandises',
    'فوارق الجرد السلبية وخسائر البضائع',
  ],
  ['658', 'Autres charges de gestion courante', 'أعباء التسيير الجاري الأخرى'],
  ['6578', 'Écarts de caisse négatifs', 'فوارق الصندوق السلبية'],
  ['66', 'Charges financières', 'الأعباء المالية'],
  ['661', "Charges d'intérêts", 'أعباء الفوائد'],
  [
    '664',
    'Pertes sur créances liées à des participations',
    'خسائر عن حسابات دائنة مرتبطة بمساهمات',
  ],
  [
    '665',
    "Écart d'évaluation sur actifs financiers, moins-values",
    'فارق التقييم عن أصول مالية، نواقص القيمة',
  ],
  ['666', 'Pertes de change', 'خسائر الصرف'],
  [
    '667',
    "Pertes nettes sur cessions d'actifs financiers",
    'الخسائر الصافية عن التنازل عن أصول مالية',
  ],
  ['668', 'Autres charges financières', 'الأعباء المالية الأخرى'],
  ['67', 'Éléments extraordinaires, charges', 'العناصر غير العادية، أعباء'],
  [
    '68',
    'Dotations aux amortissements, provisions et pertes de valeur',
    'المخصصات للاهتلاكات والمؤونات وخسائر القيمة',
  ],
  ['681', 'Dotations, actifs non courants', 'المخصصات، الأصول غير الجارية'],
  ['682', 'Dotations, biens mis en concession', 'المخصصات، السلع الموضوعة في شكل امتياز'],
  ['685', 'Dotations, actifs courants', 'المخصصات، الأصول الجارية'],
  ['686', 'Dotations, éléments financiers', 'المخصصات، العناصر المالية'],
  ['69', 'Impôts sur les résultats et assimilés', 'الضرائب عن النتائج وما يماثلها'],
  ['692', 'Imposition différée actif', 'فرض الضريبة المؤجلة عن الأصول'],
  ['693', 'Imposition différée passif', 'فرض الضريبة المؤجلة عن الخصوم'],
  ['695', 'Impôts sur les bénéfices, activités ordinaires', 'الضرائب على الأرباح، الأنشطة العادية'],
  ['698', 'Autres impôts sur les résultats', 'الضرائب الأخرى عن النتائج'],

  // Class 7: income
  [
    '70',
    'Ventes de marchandises et de produits, services',
    'المبيعات من البضائع والمنتجات والخدمات',
  ],
  ['700', 'Ventes de marchandises', 'المبيعات من البضائع'],
  ['701', 'Ventes de produits finis', 'المبيعات من المنتجات التامة الصنع'],
  ['702', 'Ventes de produits intermédiaires', 'المبيعات من المنتجات الوسيطة'],
  ['703', 'Ventes de produits résiduels', 'المبيعات من المنتجات المتبقية'],
  ['704', 'Ventes de travaux', 'مبيعات الأشغال'],
  ['705', "Ventes d'études", 'مبيعات الدراسات'],
  ['706', 'Autres prestations de services', 'تقديم الخدمات الأخرى'],
  ['708', 'Produits des activités annexes', 'منتوجات الأنشطة الملحقة'],
  ['709', 'Rabais, remises et ristournes accordés', 'التخفيضات والتنزيلات والمحسومات الممنوحة'],
  ['72', 'Production stockée ou déstockée', 'الإنتاج المخزن أو المنتقص من المخزون'],
  ['723', "Variation de stocks d'en-cours", 'تغير المخزونات الجارية'],
  ['724', 'Variation de stocks de produits', 'تغير المخزونات من المنتجات'],
  ['73', 'Production immobilisée', 'الإنتاج المثبت'],
  ['731', "Production immobilisée d'actifs incorporels", 'الإنتاج المثبت للأصول المعنوية'],
  ['732', "Production immobilisée d'actifs corporels", 'الإنتاج المثبت للأصول العينية'],
  ['74', "Subventions d'exploitation", 'إعانات الاستغلال'],
  ['741', "Subventions d'équilibre", 'إعانات الموازنة'],
  ['748', "Autres subventions d'exploitation", 'إعانات الاستغلال الأخرى'],
  ['75', 'Autres produits opérationnels', 'المنتوجات العملياتية الأخرى'],
  [
    '751',
    'Redevances pour concessions, brevets et licences',
    'الأتاوى عن الامتيازات والبراءات والرخص',
  ],
  ['752', "Plus-values sur cessions d'actifs immobilisés", 'فوائض القيمة عن خروج الأصول المثبتة'],
  ['753', 'Jetons de présence reçus', 'أتعاب الحضور المقبوضة'],
  [
    '754',
    "Quote-part de subventions d'investissement",
    'أقساط إعانات الاستثمار المحولة إلى النتيجة',
  ],
  [
    '755',
    'Quote-part de résultat sur opérations en commun',
    'قسط النتيجة عن العمليات المنجزة بصورة مشتركة',
  ],
  ['756', 'Rentrées sur créances amorties', 'المداخيل عن حسابات دائنة مهتلكة'],
  [
    '757',
    'Produits exceptionnels sur opérations de gestion',
    'المنتوجات الاستثنائية عن عمليات التسيير',
  ],
  ['7571', 'Écarts d’inventaire positifs', 'فوارق الجرد الإيجابية'],
  ['7578', 'Écarts de caisse positifs', 'فوارق الصندوق الإيجابية'],
  ['758', 'Autres produits de gestion courante', 'منتوجات التسيير الجاري الأخرى'],
  ['76', 'Produits financiers', 'المنتوجات المالية'],
  ['761', 'Produits des participations', 'منتوجات المساهمات'],
  ['762', 'Revenus des actifs financiers', 'عائدات الأصول المالية'],
  ['763', 'Revenus de créances', 'عائدات الحسابات الدائنة'],
  [
    '765',
    "Écart d'évaluation sur actifs financiers, plus-values",
    'فارق التقييم عن أصول مالية، فوائض القيمة',
  ],
  ['766', 'Gains de change', 'أرباح الصرف'],
  [
    '767',
    "Profits nets sur cessions d'actifs financiers",
    'الأرباح الصافية عن عمليات التنازل عن أصول مالية',
  ],
  ['768', 'Autres produits financiers', 'المنتوجات المالية الأخرى'],
  ['77', 'Éléments extraordinaires, produits', 'العناصر غير العادية، منتوجات'],
  ['78', 'Reprises sur pertes de valeur et provisions', 'الاسترجاعات عن خسائر القيمة والمؤونات'],
  [
    '781',
    "Reprises d'exploitation, actifs non courants",
    'استرجاعات الاستغلال، الأصول غير الجارية',
  ],
  ['785', "Reprises d'exploitation, actifs courants", 'استرجاعات الاستغلال، الأصول الجارية'],
  ['786', 'Reprises financières', 'الاسترجاعات المالية'],
];

export const SCF_CHART: readonly ChartAccount[] = CHART.map(([code, fr, ar]) => ({ code, fr, ar }));

const starts = (code: string, ...prefixes: string[]) => prefixes.some((p) => code.startsWith(p));

export function accountType(code: string): AccountType {
  switch (code[0]) {
    case '1':
      return starts(code, '133')
        ? 'ASSET'
        : starts(code, '10', '11', '12')
          ? 'EQUITY'
          : 'LIABILITY';
    case '4':
      return starts(code, '40', '419', '42', '43', '44', '45', '48') &&
        !starts(code, '409', '425', '441', '4456', '486')
        ? 'LIABILITY'
        : 'ASSET';
    case '5':
      return starts(code, '509', '519') ? 'LIABILITY' : 'ASSET';
    case '6':
      return 'EXPENSE';
    case '7':
      return 'INCOME';
    default:
      return starts(code, '229', '269') ? 'LIABILITY' : 'ASSET';
  }
}

/** Every line on these accounts names a client or a supplier. */
export const needsPartner = (code: string): boolean => starts(code, '40', '41');

/** Accounts whose lines are matched with each other. */
export const isMatched = (code: string): boolean =>
  starts(code, '40', '41', '42', '43', '45', '46', '47', '511', '581');

/** The accounts under which each cashbox and bank account gets its own. */
export const TREASURY_PARENTS: Readonly<Record<string, string>> = {
  CASHBOX: '531',
  VAN_CASHBOX: '532',
  BANK: '512',
  CCP: '517',
  CHECK_PORTFOLIO: '511',
};
const headings = new Set([
  ...Object.values(TREASURY_PARENTS),
  ...SCF_CHART.map(({ code }) => code).filter((code) =>
    SCF_CHART.some((other) => other.code !== code && other.code.startsWith(code)),
  ),
]);

/** A heading only adds up the accounts below it. */
export const isHeading = (code: string): boolean => headings.has(code);

/** The closest account above `code`, among `codes`. */
export function parentCode(code: string, codes: ReadonlySet<string>): string | null {
  for (let length = code.length - 1; length > 0; length -= 1) {
    const candidate = code.slice(0, length);
    if (codes.has(candidate)) return candidate;
  }
  return null;
}

/** Names of the seven classes, for the subtotals of a balance. */
export const CLASSES: Readonly<Record<string, { readonly fr: string; readonly ar: string }>> = {
  '1': { fr: 'Comptes de capitaux', ar: 'حسابات رؤوس الأموال' },
  '2': { fr: "Comptes d'immobilisations", ar: 'حسابات التثبيتات' },
  '3': { fr: 'Comptes de stocks et en-cours', ar: 'حسابات المخزونات والمنتجات قيد التنفيذ' },
  '4': { fr: 'Comptes de tiers', ar: 'حسابات الغير' },
  '5': { fr: 'Comptes financiers', ar: 'الحسابات المالية' },
  '6': { fr: 'Comptes de charges', ar: 'حسابات الأعباء' },
  '7': { fr: 'Comptes de produits', ar: 'حسابات المنتوجات' },
};
