import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, History, Loader2, Download, Search, ChevronLeft, ChevronRight, RotateCcw } from 'lucide-react';
import { Header } from '../components/Header';
import { triggerContextualTour } from '../components/GuidedTour';
import { apiClient, getApiErrorMessage, downloadAuthenticatedFile } from '../api/client';
import { toast } from '../components/SdsToast';
import { roleLabel } from '../utils/roles';

interface LogRow {
  id: string;
  createdAt: string;
  userId?: number | null;
  userName: string;
  userRole: string;
  action: string;
  entityType: string;
  entityId?: string | null;
  courseCode?: string | null;
  department?: string | null;
  oldValue?: string | null;
  newValue?: string | null;
  reason?: string | null;
  ipAddress?: string | null;
}

interface LogResponse {
  scope: string;
  total: number;
  page: number;
  pageSize: number;
  items: LogRow[];
  actions: string[];
  users: Array<{ id: number; name: string; role: string }>;
  courses: string[];
}

/** İşlem türlerinin Türkçe karşılıkları (bilinmeyenler kod olarak gösterilir). */
export const ACTION_LABELS: Record<string, string> = {
  LoginSucceeded: 'Giriş yapıldı',
  LoginFailed: 'Hatalı giriş denemesi',
  PasswordChanged: 'Şifre değiştirildi',
  InitialPasswordChanged: 'İlk giriş şifresi değiştirildi',
  UserRemoved: 'Kullanıcı kaldırıldı',
  UserCreated: 'Kullanıcı oluşturuldu',
  UserDeleted: 'Kullanıcı silindi / pasife alındı',
  DeanRoleTransferred: 'Dekanlık devredildi',
  DepartmentHeadAssigned: 'Bölüm başkanı atandı',
  DepartmentCreated: 'Bölüm oluşturuldu',
  DepartmentDeleted: 'Bölüm silindi',
  DepartmentReactivated: 'Bölüm yeniden etkinleştirildi',
  GradingRegulationChanged: 'Not yönetmeliği değiştirildi',
  GradingRegulationReset: 'Not yönetmeliği sıfırlandı',
  AcademicTermOpened: 'Akademik dönem açıldı',
  AcademicTermStatusChanged: 'Dönem durumu değişti',
  CourseInstructorAssigned: 'Derse öğretim elemanı atandı',
  CourseDeleted: 'Ders silindi',
  BolognaSyncApplied: "Bologna'dan dersler aktarıldı",
  AssistantAssigned: 'Yardımcı öğretim elemanı atandı',
  AssistantRemoved: 'Yardımcı öğretim elemanı kaldırıldı',
  OpticalTemplateCreated: 'Optik şablon oluşturuldu',
  OpticalTemplateUpdated: 'Optik şablon güncellendi',
  ExamFinalized: 'Sınav değerlendirmesi kesinleşti',
  ExamDeleted: 'Sınav silindi',
  GradeChanged: 'Not değiştirildi',
  GeneralEvaluationSaved: 'Genel değerlendirme kaydedildi',
  ReportSampleCountsChanged: 'Örnek kağıt sayıları değişti',
  QuestionBookletUploaded: 'Soru kitapçığı yüklendi',
  QuestionBookletDeleted: 'Soru kitapçığı silindi',
  ExamReportSubmitted: 'Rapor Bölüm Başkanlığına gönderildi',
  ExamReportWithdrawn: 'Rapor geri çekildi',
  ExamReportApproved: 'Rapor onaylandı',
  ExamReportRevisionRequested: 'Rapor için revizyon istendi',
  TermReportSubmitted: 'Dönem raporu gönderildi',
  TermReportSentToDean: 'Dönem raporu gönderildi',
  AuditLogExported: 'İşlem kayıtları indirildi',
  SystemError: 'Sistem hatası',
  SystemMigration: 'Sistem güncellemesi',
};

const actionLabel = (a: string) => ACTION_LABELS[a] || a;
const input = 'rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 px-2 py-1.5 text-sm text-gray-800 dark:text-gray-100';

export const AuditLogs: React.FC = () => {
  const empty = { from: '', to: '', userId: '', action: '', courseCode: '', search: '' };
  const [filters, setFilters] = useState(empty);
  const [applied, setApplied] = useState(empty);
  const [page, setPage] = useState(1);
  const [data, setData] = useState<LogResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);

  useEffect(() => { triggerContextualTour('logs'); }, []);

  const params = (f = applied) => Object.fromEntries(Object.entries(f).filter(([, v]) => v !== ''));

  useEffect(() => {
    setLoading(true);
    apiClient.get<LogResponse>('/api/audit-logs', { params: { ...params(), page, pageSize: 50 } })
      .then(r => { setData(r.data); setError(null); })
      .catch(err => setError(getApiErrorMessage(err, 'İşlem kayıtları yüklenemedi.')))
      .finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [applied, page]);

  const apply = (e?: React.FormEvent) => { e?.preventDefault(); setPage(1); setApplied(filters); };
  const reset = () => { setFilters(empty); setApplied(empty); setPage(1); };
  const exportCsv = () => {
    const qs = new URLSearchParams(params() as Record<string, string>).toString();
    downloadAuthenticatedFile(`/api/audit-logs/export${qs ? `?${qs}` : ''}`, 'islem_kayitlari.csv')
      .catch(err => toast.error(getApiErrorMessage(err, 'İndirilemedi.')));
  };
  const totalPages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  return (
    <div className="min-h-screen bg-brand-bg dark:bg-[#070a12] text-brand-dark dark:text-gray-100 flex flex-col">
      <Header />
      <main data-tour-context="logs" className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-8">
        <Link to="/" className="inline-flex items-center gap-1.5 text-xs font-bold text-gray-500 dark:text-gray-300 hover:text-brand-dark dark:hover:text-white no-underline mb-4">
          <ArrowLeft className="w-4 h-4" /> Ana Panele Dön
        </Link>
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-4">
          <div>
            <h1 className="text-2xl font-bold m-0 flex items-center gap-2"><History className="w-6 h-6 text-brand-yellow" /> İşlem Kayıtları</h1>
            <p id="logs-tour-scope" className="text-sm text-gray-500 dark:text-gray-300 mt-1 mb-0">
              Görüntüleme kapsamınız: <strong>{data?.scope || '…'}</strong>. Her işlem, işlemi yapan kullanıcının kendi kimliğiyle kaydedilir.
            </p>
          </div>
          <button id="logs-tour-export" type="button" onClick={exportCsv}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-brand-yellow hover:bg-brand-yellowHover text-brand-dark text-[13px] font-semibold cursor-pointer">
            <Download className="w-4 h-4" /> Filtrelenmiş Kayıtları İndir (CSV)
          </button>
        </div>

        <form id="logs-tour-filters" onSubmit={apply} className="bg-white dark:bg-gray-900 rounded-2xl border border-gray-200 dark:border-gray-800 p-4 mb-4 grid grid-cols-2 md:grid-cols-3 lg:grid-cols-7 gap-3 items-end">
          <label className="text-[11px] font-bold text-gray-600 dark:text-gray-300">Başlangıç
            <input type="date" value={filters.from} onChange={e => setFilters({ ...filters, from: e.target.value })} className={`${input} mt-1 w-full`} />
          </label>
          <label className="text-[11px] font-bold text-gray-600 dark:text-gray-300">Bitiş
            <input type="date" value={filters.to} onChange={e => setFilters({ ...filters, to: e.target.value })} className={`${input} mt-1 w-full`} />
          </label>
          <label className="text-[11px] font-bold text-gray-600 dark:text-gray-300">Kullanıcı
            <select value={filters.userId} onChange={e => setFilters({ ...filters, userId: e.target.value })} className={`${input} mt-1 w-full`}>
              <option value="">Tümü</option>
              {data?.users.map(u => <option key={u.id} value={u.id}>{u.name} ({roleLabel(u.role)})</option>)}
            </select>
          </label>
          <label className="text-[11px] font-bold text-gray-600 dark:text-gray-300">İşlem türü
            <select value={filters.action} onChange={e => setFilters({ ...filters, action: e.target.value })} className={`${input} mt-1 w-full`}>
              <option value="">Tümü</option>
              {data?.actions.map(a => <option key={a} value={a}>{actionLabel(a)}</option>)}
            </select>
          </label>
          <label className="text-[11px] font-bold text-gray-600 dark:text-gray-300">Ders
            <select value={filters.courseCode} onChange={e => setFilters({ ...filters, courseCode: e.target.value })} className={`${input} mt-1 w-full`}>
              <option value="">Tümü</option>
              {data?.courses.map(c => <option key={c} value={c}>{c}</option>)}
            </select>
          </label>
          <label className="text-[11px] font-bold text-gray-600 dark:text-gray-300">Metin ara
            <input type="search" value={filters.search} onChange={e => setFilters({ ...filters, search: e.target.value })} placeholder="öğrenci no, gerekçe…" className={`${input} mt-1 w-full`} />
          </label>
          <div className="flex gap-2">
            <button type="submit" className="inline-flex items-center gap-1 px-3 py-2 rounded-lg bg-brand-dark text-white text-xs font-semibold cursor-pointer"><Search className="w-4 h-4" /> Filtrele</button>
            <button type="button" onClick={reset} title="Filtreleri temizle" aria-label="Filtreleri temizle" className="inline-flex items-center px-2.5 py-2 rounded-lg ring-1 ring-gray-300 dark:ring-gray-700 text-xs cursor-pointer bg-transparent"><RotateCcw className="w-4 h-4" /></button>
          </div>
        </form>

        <div id="logs-tour-table" className="bg-white dark:bg-gray-900 rounded-3xl shadow-sm border border-gray-200 dark:border-gray-800 overflow-x-auto">
          {loading ? (
            <div className="p-8 flex items-center justify-center gap-2 text-sm text-gray-500"><Loader2 className="w-5 h-5 animate-spin" /> Yükleniyor…</div>
          ) : error ? (
            <div className="p-8 text-center text-sm text-red-600">{error}</div>
          ) : !data || data.items.length === 0 ? (
            <div className="p-8 text-center text-sm text-gray-500 dark:text-gray-400">Bu filtrelere uyan kayıt yok.</div>
          ) : (
            <table className="w-full text-sm">
              <thead className="bg-gray-50 dark:bg-gray-800/60 text-left text-xs uppercase text-gray-500 dark:text-gray-400">
                <tr>
                  <th className="px-4 py-3">Tarih</th>
                  <th className="px-4 py-3">Kullanıcı</th>
                  <th className="px-4 py-3">İşlem</th>
                  <th className="px-4 py-3">Ders / Kayıt</th>
                  <th className="px-4 py-3">Önceki → Yeni</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
                {data.items.map(r => {
                  const open = expanded === r.id;
                  const hasDetail = !!(r.oldValue || r.newValue || r.reason);
                  return (
                    <tr key={r.id} className="align-top">
                      <td className="px-4 py-3 whitespace-nowrap text-xs">{new Date(r.createdAt).toLocaleString('tr-TR')}</td>
                      <td className="px-4 py-3">{r.userName}<div className="text-xs text-gray-500">{roleLabel(r.userRole)}</div></td>
                      <td className="px-4 py-3 font-semibold">{actionLabel(r.action)}</td>
                      <td className="px-4 py-3 text-xs">{r.courseCode && <strong>{r.courseCode} </strong>}{r.entityType}{r.entityId ? ` #${r.entityId}` : ''}{r.department && <div className="text-gray-500">{r.department}</div>}</td>
                      <td className="px-4 py-3 text-xs max-w-md">
                        {hasDetail ? (
                          <button type="button" onClick={() => setExpanded(open ? null : r.id)} aria-expanded={open}
                            className={`text-left bg-transparent border-0 p-0 cursor-pointer text-gray-700 dark:text-gray-200 ${open ? '' : 'line-clamp-2'}`}>
                            {r.oldValue && <span className="text-red-700 dark:text-red-300">{r.oldValue}</span>}
                            {r.oldValue && r.newValue && ' → '}
                            {r.newValue && <span className="text-emerald-700 dark:text-emerald-300">{r.newValue}</span>}
                            {r.reason && <div className="text-gray-500 mt-0.5">Gerekçe: {r.reason}</div>}
                          </button>
                        ) : <span className="text-gray-400">-</span>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>

        {data && data.total > data.pageSize && (
          <div className="flex items-center justify-between mt-4 text-sm">
            <span className="text-gray-500">{data.total} kayıt · sayfa {page} / {totalPages}</span>
            <div className="flex gap-2">
              <button type="button" disabled={page <= 1} onClick={() => setPage(p => p - 1)} className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg ring-1 ring-gray-300 dark:ring-gray-700 disabled:opacity-40 cursor-pointer bg-transparent"><ChevronLeft className="w-4 h-4" /> Önceki</button>
              <button type="button" disabled={page >= totalPages} onClick={() => setPage(p => p + 1)} className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg ring-1 ring-gray-300 dark:ring-gray-700 disabled:opacity-40 cursor-pointer bg-transparent">Sonraki <ChevronRight className="w-4 h-4" /></button>
            </div>
          </div>
        )}
      </main>
    </div>
  );
};
