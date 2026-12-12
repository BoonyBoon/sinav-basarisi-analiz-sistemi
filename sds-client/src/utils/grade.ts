import { apiClient } from '../api/client';

/**
 * Selçuk Üniversitesi Sınav Değerlendirme Sistemi (SDS)
 * Dinamik Fakülte Harf Notu Yönetmeliği Motoru
 * Dekanlık (Admin) tarafından yapılan tüm değişiklikler (yeni harf ekleme: DD, FD vb.,
 * katsayı, açıklama ve alt/üst puan güncellemeleri) tüm fakülteye canlı olarak yansır.
 */

export interface GradeScaleItem {
  grade: string;
  min: number;
  max: number;
  coefficient: number;
  description: string;
}

export const DEFAULT_SELCUK_GRADE_SCALES: GradeScaleItem[] = [
  { grade: 'AA', min: 88, max: 100, coefficient: 4.00, description: 'Mükemmel' },
  { grade: 'BA', min: 80, max: 87, coefficient: 3.50, description: 'Çok İyi' },
  { grade: 'BB', min: 73, max: 79, coefficient: 3.00, description: 'İyi' },
  { grade: 'CB', min: 66, max: 72, coefficient: 2.50, description: 'Orta' },
  { grade: 'CC', min: 60, max: 65, coefficient: 2.00, description: 'Yeterli' },
  { grade: 'DC', min: 50, max: 59, coefficient: 1.50, description: 'Şartlı Geçer' },
  { grade: 'FF', min: 0, max: 49, coefficient: 0.00, description: 'Derste Başarısız' }
];

export const SELCUK_GRADE_SCALES: GradeScaleItem[] = [
  ...DEFAULT_SELCUK_GRADE_SCALES,
  { grade: 'G', min: -1, max: -1, coefficient: 0.00, description: 'Sınava Girmedi / Devamsız' }
];

const STORAGE_KEY = 'sds_grading_regulation';

let cachedScales: GradeScaleItem[] = loadStoredScales();
let cachedMidtermWeight = 40;
let cachedFinalWeight = 60;

function loadStoredScales(): GradeScaleItem[] {
  if (typeof window === 'undefined') return [...DEFAULT_SELCUK_GRADE_SCALES];
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed.scales) && parsed.scales.length > 0) {
        return parsed.scales
          .map((s: any) => ({
            grade: String(s.grade || s.Grade || '').trim().toUpperCase(),
            min: Number(s.min ?? s.Min ?? 0),
            max: Number(s.max ?? s.Max ?? 100),
            coefficient: Number(s.coefficient ?? s.Coefficient ?? 0),
            description: String(s.description ?? s.Description ?? '')
          }))
          .filter((s: GradeScaleItem) => s.grade && s.grade !== 'G')
          .sort((a: GradeScaleItem, b: GradeScaleItem) => b.min - a.min);
      }
    }
  } catch {}
  return [...DEFAULT_SELCUK_GRADE_SCALES];
}

export const getActiveGradeScales = (): GradeScaleItem[] => {
  return cachedScales.length > 0 ? cachedScales : [...DEFAULT_SELCUK_GRADE_SCALES];
};

export const getActiveWeights = (): { midtermWeight: number; finalWeight: number } => {
  return { midtermWeight: cachedMidtermWeight, finalWeight: cachedFinalWeight };
};

export const setActiveGradingRegulation = (
  scales: GradeScaleItem[],
  midtermWeight: number = 40,
  finalWeight: number = 60
) => {
  const sanitized = (scales || [])
    .map(s => ({
      grade: String(s.grade || '').trim().toUpperCase(),
      min: Number(s.min ?? 0),
      max: Number(s.max ?? 100),
      coefficient: Number(s.coefficient ?? 0),
      description: String(s.description || '').trim()
    }))
    .filter(s => s.grade.length > 0 && s.grade !== 'G')
    .sort((a, b) => b.min - a.min);

  if (sanitized.length > 0) {
    cachedScales = sanitized;
  }
  if (midtermWeight + finalWeight === 100) {
    cachedMidtermWeight = midtermWeight;
    cachedFinalWeight = finalWeight;
  }

  if (typeof window !== 'undefined') {
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          midtermWeight: cachedMidtermWeight,
          finalWeight: cachedFinalWeight,
          scales: cachedScales
        })
      );
      window.dispatchEvent(new Event('sds-grading-updated'));
    } catch {}
  }
};

export const syncGradingRegulationFromBackend = async (): Promise<{
  midtermWeight: number;
  finalWeight: number;
  scales: GradeScaleItem[];
}> => {
  try {
    const res = await apiClient.get('/api/admin/grading-regulation');
    if (res.data) {
      const mWeight = Number(res.data.midtermWeight ?? res.data.MidtermWeight ?? 40);
      const fWeight = Number(res.data.finalWeight ?? res.data.FinalWeight ?? 60);
      const rawScales = res.data.scales || res.data.Scales;
      if (Array.isArray(rawScales) && rawScales.length > 0) {
        const mapped: GradeScaleItem[] = rawScales.map((s: any) => ({
          grade: String(s.grade ?? s.Grade ?? '').trim().toUpperCase(),
          min: Number(s.min ?? s.Min ?? 0),
          max: Number(s.max ?? s.Max ?? 100),
          coefficient: Number(s.coefficient ?? s.Coefficient ?? 0),
          description: String(s.description ?? s.Description ?? '')
        }));
        setActiveGradingRegulation(mapped, mWeight, fWeight);
      }
    }
  } catch {
    // Offline fallback uses cached/default scales
  }
  return {
    midtermWeight: cachedMidtermWeight,
    finalWeight: cachedFinalWeight,
    scales: getActiveGradeScales()
  };
};

export const getLetterGrade = (score: number, customScales?: GradeScaleItem[]): string => {
  if (score < 0) return 'G'; // Sınava girmeyen (-1) öğrenciler her koşulda 'G' alır
  const rounded = Math.round(score * 100) / 100;
  const scales = (customScales && customScales.length > 0 ? customScales : getActiveGradeScales())
    .slice()
    .sort((a, b) => b.min - a.min);

  for (const item of scales) {
    if (rounded >= item.min) {
      return item.grade;
    }
  }
  return scales[scales.length - 1]?.grade || 'FF';
};

export const calculateLetterGrade = getLetterGrade;

export const getGradeCoefficient = (grade: string): number => {
  if (!grade || grade.toUpperCase() === 'G') return 0.00;
  const item = getActiveGradeScales().find(s => s.grade.toUpperCase() === grade.toUpperCase());
  return item ? item.coefficient : 0.00;
};

export const getGradeDescription = (grade: string): string => {
  if (!grade) return 'Bilinmiyor';
  if (grade.toUpperCase() === 'G') return 'Sınava Girmedi / Devamsız';
  const item = getActiveGradeScales().find(s => s.grade.toUpperCase() === grade.toUpperCase());
  return item ? item.description : 'Bilinmiyor';
};

export const isPassingLetterGrade = (grade: string, score: number): boolean => {
  if (score < 0 || !grade || grade.toUpperCase() === 'G') return false;
  const upper = grade.toUpperCase();
  if (upper === 'FF' || upper === 'FD') return false;
  const item = getActiveGradeScales().find(s => s.grade.toUpperCase() === upper);
  if (item) {
    return item.coefficient > 0;
  }
  return score >= 50;
};
