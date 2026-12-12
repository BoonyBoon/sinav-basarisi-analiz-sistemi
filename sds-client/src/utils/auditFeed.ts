// Dönem & Raporlar → İşlem kayıtları: genel işlem kaydı (AuditLogs) ile not değişikliği kayıtlarını (ScoreChanges)
// tek, okunabilir bir zaman akışına çevirir. Her kayıt: ne oldu (başlık), hangi ders, tek satır özet, kim/ne zaman ve
// istenirse ayrıntı (eski/yeni değer). Yönerge gereği tutulan alanlar (kullanıcı, tarih, eski/yeni değer, gerekçe) korunur.

export type AuditKind = 'grade' | 'exam' | 'staff' | 'term' | 'role' | 'rules' | 'error';

export interface AuditFeedItem {
  key: string;
  date: Date | null;
  kind: AuditKind;
  title: string;
  courseCode?: string;
  courseName?: string;
  summary?: string;
  reason?: string;
  details: { label: string; value: string }[];
  actor: string;
}

export interface SystemAuditRow {
  id: number; createdAt?: string | null; userName?: string | null; action: string;
  entityType?: string | null; entityId?: string | null; courseCode?: string | null; courseName?: string | null;
  oldValue?: string | null; newValue?: string | null; reason?: string | null;
}

export interface ScoreChangeRow {
  id: number; changedAt?: string | null; courseCode?: string | null; examTitle?: string | null;
  studentNumber?: string | null; studentFullName?: string | null;
  oldScore?: number | null; oldLetterGrade?: string | null; newScore?: number | null; newLetterGrade?: string | null;
  reason?: string | null; changedByUserName?: string | null;
}

export const AUDIT_KIND_ORDER: AuditKind[] = ['grade', 'exam', 'staff', 'term', 'role', 'rules', 'error'];

export const AUDIT_KIND_LABEL: Record<AuditKind, string> = {
  grade: 'Not değişiklikleri',
  exam: 'Sınavlar',
  staff: 'Ders atamaları',
  term: 'Dönem',
  role: 'Roller & kullanıcılar',
  rules: 'Bologna & yönetmelik',
  error: 'Sistem hataları'
};

const TERM_STATUS: Record<string, string> = { Active: 'Aktif', Closed: 'Kapalı', Archived: 'Arşivlendi' };

const ACTION: Record<string, { kind: AuditKind; title: string }> = {
  ExamFinalized: { kind: 'exam', title: 'Sınav kesinleşti' },
  ExamDeleted: { kind: 'exam', title: 'Sınav silindi' },
  CourseInstructorAssigned: { kind: 'staff', title: 'Öğretim elemanı atandı' },
  AssistantAssigned: { kind: 'staff', title: 'Yardımcı öğretim elemanı atandı' },
  AssistantRemoved: { kind: 'staff', title: 'Yardımcı öğretim elemanı kaldırıldı' },
  CourseDeleted: { kind: 'staff', title: 'Ders silindi' },
  BolognaSyncApplied: { kind: 'rules', title: "Bologna'dan dersler aktarıldı" },
  AcademicTermOpened: { kind: 'term', title: 'Dönem açıldı' },
  AcademicTermStatusChanged: { kind: 'term', title: 'Dönem durumu değişti' },
  DeanRoleTransferred: { kind: 'role', title: 'Dekanlık devredildi' },
  DepartmentHeadAssigned: { kind: 'role', title: 'Bölüm başkanı atandı' },
  DepartmentCreated: { kind: 'role', title: 'Bölüm oluşturuldu' },
  DepartmentDeleted: { kind: 'role', title: 'Bölüm kapatıldı' },
  DepartmentReactivated: { kind: 'role', title: 'Bölüm yeniden açıldı' },
  UserCreated: { kind: 'role', title: 'Kullanıcı oluşturuldu' },
  UserDeleted: { kind: 'role', title: 'Kullanıcı silindi' },
  GradingRegulationChanged: { kind: 'rules', title: 'Not yönetmeliği değişti' },
  GradingRegulationReset: { kind: 'rules', title: 'Not yönetmeliği sıfırlandı' },
  OpticalTemplateCreated: { kind: 'rules', title: 'Optik şablon oluşturuldu' },
  OpticalTemplateUpdated: { kind: 'rules', title: 'Optik şablon güncellendi' },
  SystemMigration: { kind: 'rules', title: 'Sistem ayarı değişti' },
  SystemError: { kind: 'error', title: 'Sistem hatası' }
};

const EXAM_TYPE_IN_PARENS = /\s*\((Midterm|Final|Resit|MakeUp|Quiz|Project|Homework|Practice)[^)]*\)/;
const USER_ID_SUFFIX = /\s*\(#\d+\)/g;

const parseDate = (v?: string | null): Date | null => {
  if (!v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
};

const clean = (v?: string | null) => (v ?? '').trim();
const isEmptyValue = (v?: string | null) => !clean(v) || clean(v) === '-' || clean(v) === '—';

function fromSystemLog(log: SystemAuditRow): AuditFeedItem {
  const meta = log.action === 'SystemMigration' && log.entityType === 'GradingRegulation'
    ? { kind: 'rules' as AuditKind, title: 'Not yönetmeliği değişti' }
    : ACTION[log.action] ?? { kind: 'rules' as AuditKind, title: log.action };
  const oldV = clean(log.oldValue);
  const newV = clean(log.newValue);
  const item: AuditFeedItem = {
    key: `a-${log.id}`,
    date: parseDate(log.createdAt),
    kind: meta.kind,
    title: meta.title,
    courseCode: log.courseCode || undefined,
    courseName: log.courseName || undefined,
    reason: clean(log.reason) || undefined,
    details: [],
    actor: log.userName || '—'
  };

  switch (log.action) {
    case 'ExamFinalized': {
      // "Vize Sınavı (Midterm/MultipleChoice); 17 öğrenci; anahtar kaynağı: ...; 2 şüpheli eşleşme ..."
      const parts = newV.split(';').map(p => p.trim()).filter(Boolean);
      const exam = (parts[0] ?? '').replace(EXAM_TYPE_IN_PARENS, '');
      const students = parts.find(p => /öğrenci$/i.test(p));
      item.summary = [exam, students].filter(Boolean).join(' · ');
      parts.slice(1).filter(p => p !== students).forEach(p => {
        const idx = p.indexOf(':');
        if (idx > 0 && idx < 30) item.details.push({ label: p.slice(0, idx).trim().replace(/^./, c => c.toUpperCase()), value: p.slice(idx + 1).trim() });
        else item.details.push({ label: 'Ek bilgi', value: p });
      });
      break;
    }
    case 'CourseInstructorAssigned':
      item.summary = newV.replace(/Yardımcı: -$/, 'Yardımcı: yok');
      if (!isEmptyValue(oldV) && oldV !== newV && !/^Sorumlu: -, Yardımcı: -$/.test(oldV)) item.details.push({ label: 'Önceki', value: oldV });
      break;
    case 'AssistantAssigned':
      item.summary = newV || undefined;
      if (!isEmptyValue(oldV) && !/^yok$/i.test(oldV)) item.details.push({ label: 'Önceki yardımcı', value: oldV });
      break;
    case 'AssistantRemoved':
      item.summary = oldV || undefined;
      break;
    case 'AcademicTermOpened':
    case 'AcademicTermStatusChanged':
      item.summary = [log.entityId && !/^\d+$/.test(String(log.entityId)) ? String(log.entityId) : '',
        (oldV || newV) ? `${TERM_STATUS[oldV] ?? (oldV || '—')} → ${TERM_STATUS[newV] ?? (newV || '—')}` : ''].filter(Boolean).join(' · ') || undefined;
      // Dönem kaydında gerekçe alanı dönemin adını taşır ("2026-2027 Güz"): özet olarak gösterilir.
      if (item.reason && !item.summary?.includes(item.reason)) {
        item.summary = [item.reason, item.summary].filter(Boolean).join(' · ');
        item.reason = undefined;
      }
      break;
    case 'DeanRoleTransferred': {
      // "Dekan: Ad Soyad (#4); eski dekan ..." → "Ad Soyad"
      const name = (v: string) => v.replace(/^Dekan:\s*/, '').replace(USER_ID_SUFFIX, '').split(';')[0].trim();
      item.summary = [name(oldV), name(newV)].filter(Boolean).join(' → ') || undefined;
      break;
    }
    case 'DepartmentHeadAssigned':
      item.summary = newV.replace(USER_ID_SUFFIX, '') || undefined;
      if (!isEmptyValue(oldV)) item.details.push({ label: 'Önceki', value: oldV.replace(USER_ID_SUFFIX, '') });
      break;
    case 'SystemError':
      item.summary = item.reason || newV || undefined;
      item.reason = undefined;
      if (oldV) item.details.push({ label: 'Ayrıntı', value: oldV });
      break;
    default:
      if (!isEmptyValue(oldV) && !isEmptyValue(newV)) {
        item.summary = `${oldV} → ${newV}`;
      } else {
        item.summary = newV || oldV || undefined;
      }
  }
  return item;
}

function fromScoreChange(log: ScoreChangeRow): AuditFeedItem {
  const studentNumber = log.studentNumber ?? '';
  const base = {
    key: `s-${log.id}`,
    date: parseDate(log.changedAt),
    courseCode: log.courseCode || undefined,
    actor: log.changedByUserName || '—',
    details: [] as { label: string; value: string }[]
  };

  // Eski sürümde yardımcı atamaları not değişikliği tablosuna yazılıyordu: atama olarak gösterilir.
  if (studentNumber.startsWith('ASST')) {
    const removed = studentNumber === 'ASST-REMOVED';
    return {
      ...base,
      kind: 'staff',
      title: removed ? 'Yardımcı öğretim elemanı kaldırıldı' : 'Yardımcı öğretim elemanı atandı',
      summary: log.studentFullName || undefined
    };
  }
  // Eski sürümde dekanlık/bölüm başkanlığı devirleri de bu tabloya yazılıyordu: rol değişikliği olarak gösterilir.
  if (log.courseCode === 'DEKANLIK' || log.courseCode === 'BOLUM-BSK') {
    const dean = log.courseCode === 'DEKANLIK';
    const dept = clean(log.examTitle).split(' - ')[0];
    return {
      ...base,
      courseCode: undefined,
      kind: 'role',
      title: dean ? 'Dekanlık devredildi' : 'Bölüm başkanı atandı',
      summary: dean ? (log.studentFullName || undefined) : `${dept} Bölüm Başkanı: ${log.studentFullName ?? ''}`.trim(),
      reason: clean(log.reason) || undefined
    };
  }
  if (log.courseCode === 'BOLOGNA-SYNC') {
    const reason = clean(log.reason);
    const m = reason.match(/(\d+) ders ve (\d+) öğrenme çıktısı/i);
    return {
      ...base,
      courseCode: undefined,
      kind: 'rules',
      title: "Bologna'dan dersler aktarıldı",
      summary: m ? `${log.studentFullName ?? ''}: ${m[1]} ders, ${m[2]} öğrenme çıktısı` : (reason || log.examTitle || undefined),
      details: reason ? [{ label: 'Ayrıntı', value: reason }] : []
    };
  }

  // examTitle çoğunlukla "BLM402 Yapay Zeka ve Makine Öğrenmesi - Vize Sınavı" biçimindedir.
  const title = clean(log.examTitle);
  const code = log.courseCode ?? '';
  const withoutCode = code && title.startsWith(code) ? title.slice(code.length).trim() : title;
  const dash = withoutCode.lastIndexOf(' - ');
  const courseName = dash > 0 ? withoutCode.slice(0, dash).trim() : undefined;
  const examName = dash > 0 ? withoutCode.slice(dash + 3).trim() : withoutCode;
  const fmt = (score?: number | null, letter?: string | null) => `${score ?? '—'}${letter ? ` (${letter})` : ''}`;

  return {
    ...base,
    kind: 'grade',
    title: 'Not değiştirildi',
    courseName,
    summary: [examName, `${log.studentFullName ?? ''}${log.studentNumber ? ` (${log.studentNumber})` : ''}`.trim()].filter(Boolean).join(' · '),
    reason: clean(log.reason) || undefined,
    details: [{ label: 'Not', value: `${fmt(log.oldScore, log.oldLetterGrade)} → ${fmt(log.newScore, log.newLetterGrade)}` }]
  };
}

export function buildAuditFeed(systemLogs: SystemAuditRow[], scoreChanges: ScoreChangeRow[]): AuditFeedItem[] {
  const system = (systemLogs ?? []).map(fromSystemLog);
  const scores = (scoreChanges ?? []).map(fromScoreChange).filter(item => {
    // Aynı atama/rol devri iki tabloya da yazıldıysa tek kez göster.
    if ((item.kind !== 'staff' && item.kind !== 'role') || !item.date) return true;
    return !system.some(s => s.kind === item.kind && s.title === item.title && s.courseCode === item.courseCode && s.date
      && Math.abs(s.date.getTime() - item.date!.getTime()) < 2 * 60 * 1000);
  });
  return [...system, ...scores].sort((a, b) => (b.date?.getTime() ?? 0) - (a.date?.getTime() ?? 0));
}

export function matchesAuditQuery(item: AuditFeedItem, query: string): boolean {
  const q = query.trim().toLocaleLowerCase('tr-TR');
  if (!q) return true;
  return [item.title, item.courseCode, item.courseName, item.summary, item.reason, item.actor, ...item.details.map(d => d.value)]
    .filter(Boolean)
    .some(v => String(v).toLocaleLowerCase('tr-TR').includes(q));
}
