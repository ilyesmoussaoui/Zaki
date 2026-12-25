import type { Catalogs } from '../translate.js';

const fr = {
  'errors.payroll.run_in_progress': 'La paie de ce mois est déjà en préparation.',
  'errors.payroll.run_blocked': 'Corrigez d’abord les points bloquants de cette paie.',
  'errors.payroll.total_changed': 'Le net à payer a changé. Vérifiez la paie avant de valider.',
  'errors.payroll.nothing_to_correct': 'Rien n’a changé depuis la validation de ce mois.',
  'errors.payroll.no_employee': 'Aucun employé n’était en poste ce mois-là.',
  'errors.payroll.month_not_started': 'Ce mois n’a pas encore commencé.',
  'errors.payroll.nothing_to_declare': 'Aucune paie validée pour cette période.',
  'errors.payroll.declaration_blocked':
    'Complétez d’abord les fiches des employés signalés : la caisse refuserait le fichier.',
  'errors.payroll.leave_overlap': 'Cet employé a déjà un congé sur ces jours.',
  'errors.payroll.advance_started':
    'Une partie de cette avance a déjà été retenue sur un bulletin.',
  'errors.payroll.attendance_file_empty': 'Aucune ligne de ce fichier n’a pu être lue.',
} as const;

export const payrollErrorMessages: Catalogs<typeof fr> = {
  fr,
  ar: {
    'errors.payroll.run_in_progress': 'أجور هذا الشهر قيد التحضير.',
    'errors.payroll.run_blocked': 'عالج أولا النقاط التي تمنع المصادقة على هذه الأجور.',
    'errors.payroll.total_changed': 'تغير صافي الدفع. راجع الأجور قبل المصادقة.',
    'errors.payroll.nothing_to_correct': 'لم يتغير شيء منذ المصادقة على هذا الشهر.',
    'errors.payroll.no_employee': 'لم يكن أي موظف في منصبه خلال ذلك الشهر.',
    'errors.payroll.month_not_started': 'لم يبدأ هذا الشهر بعد.',
    'errors.payroll.nothing_to_declare': 'لا توجد أجور مصادق عليها لهذه الفترة.',
    'errors.payroll.declaration_blocked':
      'أكمل أولا ملفات الموظفين المشار إليهم، وإلا رفض الصندوق الملف.',
    'errors.payroll.leave_overlap': 'لهذا الموظف عطلة في هذه الأيام.',
    'errors.payroll.advance_started': 'خُصم جزء من هذا التسبيق في كشف أجر.',
    'errors.payroll.attendance_file_empty': 'تعذرت قراءة أي سطر من هذا الملف.',
  },
};
