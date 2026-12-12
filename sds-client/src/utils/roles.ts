/** Sistem rol kodlarının yönergedeki Türkçe karşılıkları. */
export const ROLE_LABELS: Record<string, string> = {
  Admin: 'Dekanlık Yönetimi',
  AdminInstructor: 'Bölüm Başkanı',
  Instructor: 'Öğretim Elemanı',
  AssistantInstructor: 'Yardımcı Öğretim Elemanı',
};

export const roleLabel = (role?: string | null): string =>
  (role && ROLE_LABELS[role]) || role || '';
