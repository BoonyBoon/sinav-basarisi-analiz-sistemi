import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, ClipboardCheck, Loader2, ExternalLink, Filter } from 'lucide-react';
import { Header } from '../components/Header';
import { triggerContextualTour } from '../components/GuidedTour';
import { apiClient, getApiErrorMessage } from '../api/client';
import { ReportStatusBadge, REPORT_STATUS_LABEL, type ReportStatus } from '../components/ExamReportPanels';

interface ReportRow {
  examId: number;
  courseId: number;
  courseCode: string;
  courseName: string;
  department: string;
  academicYear: string;
  semester: string;
  examTitle: string;
  examType: string;
  instructorName?: string | null;
  assistantName?: string | null;
  reportStatus: ReportStatus;
  reportSubmittedAt?: string | null;
  reportSubmittedByUserName?: string | null;
  reportReviewedAt?: string | null;
  reportReviewedByUserName?: string | null;
  reportReviewNote?: string | null;
  hasGeneralEvaluation: boolean;
  isOwnCourse: boolean;
  canReview: boolean;
  canOpen: boolean;
}

/**
 * Sınav analiz raporları (Teslim Gereksinimleri 11).
 * Bölüm Başkanı: bölümüne gönderilen raporlar (taslaklar görünmez) ve inceleme bekleyenler.
 * Dekanlık: gönderilmiş / onaylanmış raporlar (salt okunur).
 * Öğretim elemanı: kendi derslerinin raporları ve durumları.
 */
export const Reports: React.FC = () => {
  const [rows, setRows] = useState<ReportRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string>('');
  const role = useMemo(() => {
    try { return JSON.parse(localStorage.getItem('sds_user') || '{}').role as string | undefined; } catch { return undefined; }
  }, []);

  useEffect(() => { triggerContextualTour('reports'); }, []);

  useEffect(() => {
    setLoading(true);
    apiClient.get<ReportRow[]>('/api/exam-reports', { params: status ? { status } : {} })
      .then(r => { setRows(r.data); setError(null); })
      .catch(err => setError(getApiErrorMessage(err, 'Raporlar yüklenemedi.')))
      .finally(() => setLoading(false));
  }, [status]);

  const pending = rows.filter(r => r.canReview).length;
  const intro = role === 'AdminInstructor'
    ? 'Bölümünüzdeki öğretim elemanlarının "Bölüm Başkanlığına Gönder" ile ilettiği sınav analiz raporları. Taslak raporlar burada görünmez. Raporu açıp inceleyerek onaylayabilir veya revizyon isteyebilirsiniz. Kendi verdiğiniz derslerin raporları da listelenir.'
    : role === 'Admin'
      ? 'Fakültede Bölüm Başkanlığına gönderilmiş ve onaylanmış sınav analiz raporları (salt okunur).'
      : 'Derslerinizin sınav analiz raporları ve Bölüm Başkanlığına gönderim durumları.';

  return (
    <div className="min-h-screen bg-brand-bg dark:bg-[#070a12] text-brand-dark dark:text-gray-100 flex flex-col">
      <Header />
      <main data-tour-context="reports" className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-8">
        <Link to="/" className="inline-flex items-center gap-1.5 text-xs font-bold text-gray-500 dark:text-gray-300 hover:text-brand-dark dark:hover:text-white no-underline mb-4">
          <ArrowLeft className="w-4 h-4" /> Ana Panele Dön
        </Link>
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-6">
          <div>
            <h1 className="text-2xl font-bold m-0 flex items-center gap-2"><ClipboardCheck className="w-6 h-6 text-brand-yellow" /> Sınav Analiz Raporları</h1>
            <p className="text-sm text-gray-500 dark:text-gray-300 mt-1 mb-0 max-w-3xl">{intro}</p>
            {pending > 0 && <p className="mt-2 mb-0 text-sm font-semibold text-blue-700 dark:text-blue-300">{pending} rapor incelemenizi bekliyor.</p>}
          </div>
          <label id="reports-tour-filter" className="text-xs font-bold text-gray-600 dark:text-gray-300 flex items-center gap-2">
            <Filter className="w-4 h-4" /> Durum
            <select value={status} onChange={e => setStatus(e.target.value)}
              className="rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 px-2 py-1.5 text-sm">
              <option value="">Tümü</option>
              {(Object.keys(REPORT_STATUS_LABEL) as ReportStatus[])
                .filter(s => role === 'Instructor' || role === 'AssistantInstructor' || role === 'AdminInstructor' || s !== 'Draft')
                .map(s => <option key={s} value={s}>{REPORT_STATUS_LABEL[s]}</option>)}
            </select>
          </label>
        </div>

        <div id="reports-tour-table" className="bg-white dark:bg-gray-900 rounded-3xl shadow-sm border border-gray-200 dark:border-gray-800 overflow-x-auto">
          {loading ? (
            <div className="p-8 flex items-center justify-center gap-2 text-sm text-gray-500"><Loader2 className="w-5 h-5 animate-spin" /> Yükleniyor…</div>
          ) : error ? (
            <div className="p-8 text-center text-sm text-red-600">{error}</div>
          ) : rows.length === 0 ? (
            <div className="p-8 text-center text-sm text-gray-500 dark:text-gray-400">Gösterilecek rapor yok.</div>
          ) : (
            <table className="w-full text-sm">
              <thead className="bg-gray-50 dark:bg-gray-800/60 text-left text-xs uppercase text-gray-500 dark:text-gray-400">
                <tr>
                  <th className="px-4 py-3">Ders</th>
                  <th className="px-4 py-3">Sınav</th>
                  <th className="px-4 py-3">Öğretim Elemanı</th>
                  <th className="px-4 py-3">Durum</th>
                  <th className="px-4 py-3">Gönderim</th>
                  <th className="px-4 py-3">İnceleme</th>
                  <th className="px-4 py-3" />
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
                {rows.map(r => (
                  <tr key={r.examId} className={r.canReview ? 'bg-blue-50/50 dark:bg-blue-950/20' : ''}>
                    <td className="px-4 py-3"><strong>{r.courseCode}</strong> {r.courseName}<div className="text-xs text-gray-500">{r.department} · {r.academicYear} {r.semester}</div></td>
                    <td className="px-4 py-3">{r.examTitle}</td>
                    <td className="px-4 py-3">{r.instructorName || '-'}{r.assistantName && <div className="text-xs text-gray-500">Yardımcı: {r.assistantName}</div>}</td>
                    <td className="px-4 py-3"><ReportStatusBadge status={r.reportStatus} /></td>
                    <td className="px-4 py-3 text-xs">{r.reportSubmittedAt ? <>{new Date(r.reportSubmittedAt).toLocaleString('tr-TR')}<div className="text-gray-500">{r.reportSubmittedByUserName}</div></> : '-'}</td>
                    <td className="px-4 py-3 text-xs max-w-xs">{r.reportReviewedAt ? <>{new Date(r.reportReviewedAt).toLocaleString('tr-TR')} · {r.reportReviewedByUserName}{r.reportReviewNote && <div className="text-gray-600 dark:text-gray-300 mt-0.5">“{r.reportReviewNote}”</div>}</> : '-'}</td>
                    <td className="px-4 py-3 text-right">
                      {r.canOpen && (
                        <Link to={`/analysis/${r.examId}`} className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-brand-yellow hover:bg-brand-yellowHover text-brand-dark text-xs font-semibold no-underline whitespace-nowrap">
                          {r.canReview ? 'İncele' : 'Aç'} <ExternalLink className="w-3.5 h-3.5" />
                        </Link>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </main>
    </div>
  );
};
