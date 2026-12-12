import React, { useState, useEffect } from 'react';
import { useParams, Link } from 'react-router-dom';
import { Header } from '../components/Header';
import { 
  ArrowLeft, Printer, Download, BarChart3,
  CheckCircle, AlertCircle, Loader2, Send
} from 'lucide-react';
import { toast, sdsConfirm } from '../components/SdsToast';
import { apiClient, getApiErrorMessage } from '../api/client';
import {
  getActiveGradeScales,
  syncGradingRegulationFromBackend,
  type GradeScaleItem
} from '../utils/grade';
import type { CourseDetail as CourseDetailType } from '../types';
import { triggerContextualTour } from '../components/GuidedTour';

interface StudentTermGrade {
  studentNo: string;
  fullName: string;
  midtermScore: number;
  finalScore: number;
  resitScore?: number | null;
  effectiveFinalScore?: number;
  termAverage: number;
  letterGrade: string;
  isPassed: boolean;
}

interface TermAnalysisResponse {
  courseId: number;
  courseCode: string;
  courseName: string;
  department: string;
  instructorName: string;
  isOwner: boolean;
  midtermWeight: number;
  finalWeight: number;
  vizeAverage: number;
  finalAverage: number;
  generalAverage: number;
  passRate: number;
  students: StudentTermGrade[];
  termReportSentToDeanAt?: string | null;
  termReportSentByUserName?: string | null;
  canSendToDean?: boolean;
  isDeanView?: boolean;
  evaluationPlan?: Array<{
    group: string; termWeight: number; examTitle?: string | null; isDefined: boolean; componentWeightTotal: number;
    components: Array<{ name: string; groupWeight: number; effectiveTermWeight: number }>;
  }>;
  bonusPolicy?: string;
}

export const TermAnalysis: React.FC = () => {
  const { courseId } = useParams<{ courseId: string }>();
  const [course, setCourse] = useState<CourseDetailType | null>(null);
  const [loading, setLoading] = useState(true);
  const [downloading, setDownloading] = useState(false);
  const [termData, setTermData] = useState<TermAnalysisResponse | null>(null);
  const [activeScales, setActiveScales] = useState<GradeScaleItem[]>(getActiveGradeScales());
  const [activeWeights, setActiveWeights] = useState<{ midtermWeight: number; finalWeight: number }>({
    midtermWeight: 40,
    finalWeight: 60
  });

  const [loadError, setLoadError] = useState<string | null>(null);
  const [termError, setTermError] = useState<string | null>(null);
  const [sendingToDean, setSendingToDean] = useState(false);

  useEffect(() => {
    const fetchData = async () => {
      setLoading(true);
      try {
        const reg = await syncGradingRegulationFromBackend();
        setActiveScales(reg.scales);
        setActiveWeights({ midtermWeight: reg.midtermWeight, finalWeight: reg.finalWeight });

        // 1. Dönem Analizi Verisi (Dekanlık yalnızca kendisine gönderilmiş raporu görür)
        const termRes = await apiClient.get<TermAnalysisResponse>(`/api/courses/${courseId}/term-analysis`);
        setTermData(termRes.data);

        // 2. Ders Detayı (yalnızca dersin öğretim elemanları için)
        if (!termRes.data.isDeanView) {
          try {
            const courseRes = await apiClient.get<CourseDetailType>(`/api/courses/${courseId}`);
            setCourse(courseRes.data);
          } catch (courseErr) {
            setTermError(getApiErrorMessage(courseErr, 'Ders bilgileri yüklenemedi.'));
          }
        }
      } catch (err) {
        // Sahte ders/öğrenci verisi gösterilmez
        setCourse(null);
        setLoadError(getApiErrorMessage(err, 'Dönem raporu yüklenemedi.'));
      } finally {
        setLoading(false);
      }
    };

    fetchData();
    const timer = setTimeout(() => {
      triggerContextualTour('term_analysis');
    }, 550);
    return () => clearTimeout(timer);
  }, [courseId]);

  const midtermWeight = termData?.midtermWeight ?? activeWeights.midtermWeight;
  const finalWeight = termData?.finalWeight ?? activeWeights.finalWeight;

  // Dönem ortalaması, harf notu ve geçme durumu SUNUCUDA, dersin kesinleşmiş sınavlarının dondurulmuş not kurallarıyla
  // (ağırlıklar, harf aralıkları, bütünleme politikası) hesaplanır. Ekranda ve indirilen raporda aynı değerler görünür.
  const students = (termData?.students ?? []).map(s => ({
    ...s,
    effectiveFinalScore: s.effectiveFinalScore ?? s.finalScore
  }));

  const validVizeScores = students.map(s => s.midtermScore).filter(score => score >= 0);
  const validFinalScores = students.map(s => s.effectiveFinalScore ?? s.finalScore).filter(score => score >= 0);
  const validTermAverages = students.map(s => s.termAverage).filter(avg => avg >= 0);

  const vizeAvg = termData?.vizeAverage ?? (validVizeScores.length ? Math.round(validVizeScores.reduce((a, b) => a + b, 0) / validVizeScores.length * 10) / 10 : 0);
  const finalAvg = termData?.finalAverage ?? (validFinalScores.length ? Math.round(validFinalScores.reduce((a, b) => a + b, 0) / validFinalScores.length * 10) / 10 : 0);
  const generalAvg = termData?.generalAverage ?? (validTermAverages.length ? Math.round(validTermAverages.reduce((a, b) => a + b, 0) / validTermAverages.length * 10) / 10 : 0);
  const passRate = validTermAverages.length ? Math.round((students.filter(s => s.isPassed).length / validTermAverages.length) * 100) : 0;

  // Harf Notu Frekansı Dağılımı (Dekanlık Güncel Dinamik Harf Baremleri)
  const letterDist = activeScales.map(s => ({
    letter: s.grade,
    count: students.filter(st => st.letterGrade === s.grade).length
  }));
  const maxLetterCount = Math.max(1, ...letterDist.map(l => l.count));

  // Excel Dosyasını Otomatik İndirme Fonksiyonu (Blob)
  const handleDownloadExcel = async () => {
    setDownloading(true);
    const courseCode = course?.code || termData?.courseCode || 'DERS';
    const fileName = `Dönem_Sonu_Harf_Notlari_${courseCode}.xlsx`;

    try {
      const response = await apiClient.get(`/api/courses/${courseId}/export-term-excel`, {
        responseType: 'blob'
      });

      const blob = new Blob([response.data], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      });
      const downloadUrl = window.URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = downloadUrl;
      link.setAttribute('download', fileName);
      document.body.appendChild(link);
      link.click();
      link.parentNode?.removeChild(link);
      window.URL.revokeObjectURL(downloadUrl);
    } catch (err) {
      setTermError(getApiErrorMessage(err, 'Dönem notları indirilemedi.'));
    } finally {
      setDownloading(false);
    }
  };

  const handleSendToDean = async () => {
    const alreadySent = !!termData?.termReportSentToDeanAt;
    const ok = await sdsConfirm({
      title: alreadySent ? 'Dönem raporu yeniden gönderilsin mi?' : 'Dönem raporu Bölüm Başkanlığına gönderilsin mi?',
      message: 'Gönderdikten sonra Bölüm Başkanlığı (ve Dekanlık) bu dersin dönem notlarını, ortalamalarını ve harf notu dağılımını görebilir. Rapor her zaman güncel notları gösterir.',
      confirmText: alreadySent ? 'Yeniden Gönder' : 'Dekana Gönder'
    });
    if (!ok) return;
    setSendingToDean(true);
    try {
      const res = await apiClient.post<{ message: string; termReportSentToDeanAt: string; termReportSentByUserName: string }>(
        `/api/courses/${courseId}/send-term-report`
      );
      setTermData(prev => prev ? {
        ...prev,
        termReportSentToDeanAt: res.data.termReportSentToDeanAt,
        termReportSentByUserName: res.data.termReportSentByUserName
      } : prev);
      toast.success(res.data.message || 'Dönem raporu Bölüm Başkanlığına gönderildi.');
    } catch (err) {
      toast.error(getApiErrorMessage(err, 'Dönem raporu gönderilemedi.'));
    } finally {
      setSendingToDean(false);
    }
  };

  const isDeanView = termData?.isDeanView === true;

  if (loading) {
    return (
      <div className="min-h-screen bg-brand-bg dark:bg-[#070a12] text-gray-900 dark:text-gray-100 flex items-center justify-center font-bold">
        <Loader2 className="w-6 h-6 animate-spin mr-2 text-brand-yellow" />
        Dönem Analizi Yükleniyor...
      </div>
    );
  }

  // Rapor hiç yüklenemediyse (ör. Dekanlığa henüz gönderilmemiş ders) boş rapor iskeleti gösterilmez.
  if (loadError && !termData) {
    let storedRole = '';
    try { storedRole = JSON.parse(localStorage.getItem('sds_user') || '{}').role || ''; } catch { storedRole = ''; }
    const backToAdmin = storedRole === 'Admin';
    return (
      <div className="min-h-screen bg-brand-bg dark:bg-[#070a12] text-gray-900 dark:text-gray-100 flex flex-col font-sans transition-colors duration-200">
        <Header />
        <main className="flex-1 max-w-3xl w-full mx-auto px-4 sm:px-6 py-16">
          <div className="p-6 rounded-2xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-[#0d1220] text-center">
            <AlertCircle className="w-10 h-10 mx-auto text-amber-500 mb-3" />
            <h1 className="text-lg font-bold mb-2">Dönem raporu görüntülenemiyor</h1>
            <p className="text-sm text-gray-600 dark:text-gray-300 mb-6">{loadError}</p>
            <Link
              to={backToAdmin ? '/admin' : `/course/${courseId}`}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-brand-yellow text-gray-900 font-bold text-sm"
            >
              <ArrowLeft className="w-4 h-4" />
              {backToAdmin ? 'Dönem & Raporlar\'a Dön' : 'Derse Geri Dön'}
            </Link>
          </div>
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-brand-bg dark:bg-[#070a12] text-gray-900 dark:text-gray-100 flex flex-col font-sans print:bg-white transition-colors duration-200">
      <Header />

      <main data-tour-context="term_analysis" className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-8">

        {(loadError || termError) && (
          <div className="mb-4 p-3 rounded-xl border border-red-300 bg-red-50 text-red-800 text-sm font-semibold print:hidden">
            {loadError || termError}
          </div>
        )}
        
        {/* Üst Navigasyon & Aksiyonlar */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between pb-6 border-b border-gray-200 dark:border-gray-800 mb-6 gap-4 print:hidden">
          <Link
            to={isDeanView ? '/admin' : `/course/${courseId}`}
            className="inline-flex items-center space-x-1.5 text-xs font-bold text-gray-500 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white transition-colors no-underline"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>{isDeanView ? 'Dönem & Raporlar\'a Dön' : 'Derse Geri Dön'}</span>
          </Link>

          <div id="term-tour-export-actions" className="flex flex-wrap items-center gap-2.5">
            {termData?.canSendToDean && (
              <button
                onClick={handleSendToDean}
                disabled={sendingToDean}
                title={termData.termReportSentToDeanAt ? 'Rapor Bölüm Başkanlığına gönderildi; güncellemek için yeniden gönderin' : 'Dönem raporunu Bölüm Başkanlığının görmesi için gönderin'}
                className="px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold shadow-sm flex items-center space-x-1.5 cursor-pointer transition-colors disabled:opacity-75"
              >
                {sendingToDean ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                <span>{termData.termReportSentToDeanAt ? 'Bölüm Başkanlığına Yeniden Gönder' : 'Bölüm Başkanlığına Gönder'}</span>
              </button>
            )}
            <button
              onClick={() => window.print()}
              className="px-4 py-2.5 rounded-xl bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-700 hover:bg-gray-50 dark:hover:bg-gray-700 text-xs font-bold text-gray-700 dark:text-gray-200 shadow-sm flex items-center space-x-1.5 cursor-pointer transition-colors"
            >
              <Printer className="w-4 h-4" />
              <span>Yazdır</span>
            </button>

            <button
              onClick={handleDownloadExcel}
              disabled={downloading}
              className="px-4 py-2.5 rounded-xl bg-brand-yellow hover:bg-brand-yellowHover text-brand-dark text-xs font-extrabold shadow-md flex items-center space-x-1.5 cursor-pointer transition-all active:scale-95 disabled:opacity-75"
            >
              {downloading ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Download className="w-4 h-4" />
              )}
              <span>{downloading ? 'İndiriliyor...' : 'Dönem Notlarını İndir (.xlsx)'}</span>
            </button>
          </div>
        </div>

        {/* Bölüm Başkanlığına gönderim durumu (öğretim elemanı görünümü) */}
        {!isDeanView && termData && (
          <div id="term-tour-send-status" className={`mb-6 p-3.5 rounded-2xl border text-xs font-semibold print:hidden ${termData.termReportSentToDeanAt
            ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-900 text-emerald-900 dark:text-emerald-200'
            : 'bg-gray-50 dark:bg-gray-900 border-gray-200 dark:border-gray-800 text-gray-600 dark:text-gray-300'}`}>
            {termData.termReportSentToDeanAt
              ? `Bu dönem raporu ${new Date(termData.termReportSentToDeanAt).toLocaleString('tr-TR')} tarihinde ${termData.termReportSentByUserName || 'öğretim elemanı'} tarafından Bölüm Başkanlığına gönderildi. Bölüm Başkanlığı ve Dekanlık raporu güncel notlarla görür.`
              : 'Bu dönem raporu henüz Bölüm Başkanlığına gönderilmedi. Bölüm Başkanlığı ve Dekanlık, siz "Bölüm Başkanlığına Gönder" diyene kadar bu dersin dönem notlarını ve ortalamalarını göremez.'}
          </div>
        )}

        {/* Salt Okunur Denetim Modu Bilgilendirme Bandı */}
        {(course?.isOwner === false || termData?.isOwner === false) && (
          <div className="mb-6 p-4 rounded-2xl bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800 text-blue-900 dark:text-blue-200 text-xs sm:text-sm font-semibold flex items-center space-x-3 shadow-sm print:hidden">
            <span className="text-lg">ℹ️</span>
            <div>
              <span>Bu dersi denetleme yetkisiyle görüntülüyorsunuz. Sınav analiz raporları ve istatistikler görüntülenebilir, ancak not ve veri değişikliği yapılamaz.</span>
              <span className="block mt-0.5 text-xs text-blue-700 dark:text-blue-300 font-normal">
                Dersin Sorumlu Öğretim Üyesi: <strong>{course?.instructorName || termData?.instructorName || 'Öğretim Üyesi'}</strong>
              </span>
            </div>
          </div>
        )}

        {/* Başlık Alanı */}
        <div className="mb-8">
          <div className="flex flex-wrap items-center gap-2 mb-1">
            <span className="text-xs font-bold tracking-wider px-2 py-0.5 rounded bg-amber-100 dark:bg-amber-950 text-amber-900 dark:text-amber-300 border border-amber-300 dark:border-amber-800">
              {course?.code || termData?.courseCode}
            </span>
            {(course?.isOwner === false || termData?.isOwner === false) && (
              <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-bold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-300 dark:border-slate-700">
                Denetim / İnceleme (Salt Okunur)
              </span>
            )}
          </div>
          <h1 className="text-2xl font-bold text-gray-900 dark:text-gray-100 mt-1 mb-1">
            {course?.name || termData?.courseName} — Dönem Sonu Harf Notu ve Başarı Raporu
          </h1>
          <p className="text-xs text-gray-600 dark:text-gray-400">
            Ağırlıklandırma Kuralı: Vize Sınavı %{midtermWeight} + Final Sınavı %{finalWeight} (Selçuk Üniversitesi Notlandırma Yönetmeliği)
          </p>
        </div>

        {/* Özet Metrik Kartları */}
        <div id="term-tour-metrics" className="grid grid-cols-2 sm:grid-cols-4 gap-4 mb-8">
          <div className="bg-white dark:bg-gray-900 p-5 rounded-2xl shadow-sm border border-gray-200 dark:border-gray-800">
            <div className="text-xs font-semibold text-gray-600 dark:text-gray-400">Vize Ortalaması (%{midtermWeight})</div>
            <div className="text-2xl font-bold text-amber-600 dark:text-amber-400 mt-1">{vizeAvg}</div>
          </div>

          <div className="bg-white dark:bg-gray-900 p-5 rounded-2xl shadow-sm border border-gray-200 dark:border-gray-800">
            <div className="text-xs font-semibold text-gray-600 dark:text-gray-400">Final Ortalaması (%{finalWeight})</div>
            <div className="text-2xl font-bold text-blue-600 dark:text-blue-400 mt-1">{finalAvg}</div>
          </div>

          <div className="bg-white dark:bg-gray-900 p-5 rounded-2xl shadow-sm border border-gray-200 dark:border-gray-800">
            <div className="text-xs font-semibold text-gray-600 dark:text-gray-400">Dönem Genel Ortalaması</div>
            <div className="text-2xl font-bold text-gray-900 dark:text-gray-100 mt-1">{generalAvg}</div>
          </div>

          <div className="bg-white dark:bg-gray-900 p-5 rounded-2xl shadow-sm border border-gray-200 dark:border-gray-800">
            <div className="text-xs font-semibold text-gray-600 dark:text-gray-400">Dönem Geçme Oranı</div>
            <div className="text-2xl font-bold text-emerald-600 dark:text-emerald-400 mt-1">%{passRate}</div>
          </div>
        </div>

        {/* Not bileşenleri ve ağırlıklar (Teslim Gereksinimleri 7) */}
        {termData?.evaluationPlan && termData.evaluationPlan.length > 0 && (
          <div id="term-tour-eval-plan" className="mb-6 bg-white dark:bg-gray-900 rounded-3xl border border-gray-200 dark:border-gray-800 p-5 shadow-sm">
            <h3 className="text-sm font-bold m-0 mb-1">Not Bileşenleri ve Ağırlıkları</h3>
            <p className="text-xs text-gray-500 dark:text-gray-400 mt-0 mb-4">Bileşenler gruplar hâlinde hesaplanır: önce grup içi ağırlıklarla grup notu bulunur, ardından grubun dönem notundaki payı uygulanır.</p>
            <div className="grid md:grid-cols-2 gap-4">
              {termData.evaluationPlan.map(g => (
                <div key={g.group} className="rounded-2xl ring-1 ring-gray-200 dark:ring-gray-800 p-4">
                  <div className="flex items-center justify-between gap-2 mb-2">
                    <strong className="text-sm">{g.group}</strong>
                    <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-brand-yellow/20 text-brand-dark dark:text-brand-yellow">Dönem notuna katkı: %{g.termWeight}</span>
                  </div>
                  {!g.isDefined ? (
                    <p className="text-xs text-gray-500 m-0">Bu grup için henüz sınav tanımlanmadı.</p>
                  ) : (
                    <table className="w-full text-xs">
                      <thead className="text-gray-500"><tr><th className="text-left py-1">Bileşen</th><th className="text-right py-1">Grup içi</th><th className="text-right py-1">Dönem notuna etkisi</th></tr></thead>
                      <tbody>
                        {g.components.map(c => (
                          <tr key={c.name} className="border-t border-gray-100 dark:border-gray-800">
                            <td className="py-1">{c.name}</td>
                            <td className="text-right py-1">%{c.groupWeight}</td>
                            <td className="text-right py-1">%{c.effectiveTermWeight.toLocaleString('tr-TR', { maximumFractionDigits: 2 })}</td>
                          </tr>
                        ))}
                        <tr className={`border-t font-bold ${g.componentWeightTotal === 100 ? 'text-emerald-700 dark:text-emerald-300' : 'text-red-600'}`}>
                          <td className="py-1">Toplam</td>
                          <td className="text-right py-1">%{g.componentWeightTotal}{g.componentWeightTotal === 100 ? ' ✓' : ' (100 olmalı)'}</td>
                          <td className="text-right py-1">%{g.termWeight}</td>
                        </tr>
                      </tbody>
                    </table>
                  )}
                </div>
              ))}
            </div>
            {termData.bonusPolicy && <p className="text-xs text-gray-600 dark:text-gray-300 mt-3 mb-0"><strong>Bonus puan:</strong> {termData.bonusPolicy}</p>}
          </div>
        )}

        {/* Harf Notu Dağılımı Grafiği (Bar Chart) */}
        <div id="term-tour-chart" className="bg-white dark:bg-gray-900 p-6 rounded-3xl shadow-sm border border-gray-200 dark:border-gray-800 mb-8">
          <h3 className="text-base font-bold text-gray-900 dark:text-gray-100 mb-1 flex items-center space-x-2">
            <BarChart3 className="w-5 h-5 text-brand-yellow" />
            <span>Sınıf Harf Notu Frekans Dağılımı</span>
          </h3>
          <p className="text-xs text-gray-600 dark:text-gray-400 mb-6">Öğrencilerin resmi Selçuk harf baremlerine göre sayısal dağılım grafiği.</p>

          <div className="flex items-end justify-between h-44 pt-6 px-4 border-b border-gray-200 dark:border-gray-800 gap-3">
            {letterDist.map((item, i) => {
              const heightPct = Math.round((item.count / maxLetterCount) * 100);
              const isF = item.letter.startsWith('F');
              return (
                <div key={i} className="flex-1 flex flex-col items-center h-full justify-end group">
                  <span className={`text-xs font-semibold mb-1 tabular-nums ${item.count === 0 ? 'text-gray-400 dark:text-gray-600' : 'text-gray-700 dark:text-gray-300'}`}>{item.count}</span>
                  <div
                    title={`${item.letter}: ${item.count} öğrenci`}
                    style={{ height: item.count === 0 ? '2px' : `${Math.max(4, heightPct)}%` }}
                    className={`w-full max-w-[48px] rounded-t-md transition-colors ${
                      item.count === 0
                        ? 'bg-gray-200 dark:bg-gray-700'
                        : isF ? 'bg-red-500/85 group-hover:bg-red-500' : 'bg-brand-yellow/90 group-hover:bg-brand-yellow'
                    }`}
                  ></div>
                  <span className="text-xs font-extrabold text-gray-800 dark:text-gray-200 mt-2">{item.letter}</span>
                </div>
              );
            })}
          </div>
        </div>

        {/* Öğrenci Dönem Notları Tablosu */}
        <div id="term-tour-table" className="bg-white dark:bg-gray-900 rounded-3xl shadow-sm border border-gray-200 dark:border-gray-800 overflow-hidden mb-8">
          <div className="p-5 border-b border-gray-100 dark:border-gray-800 flex items-center justify-between">
            <h3 className="text-base font-bold text-gray-900 dark:text-gray-100 m-0">Öğrenci Not Çizelgesi</h3>
            <span className="text-xs text-gray-600 dark:text-gray-400 font-semibold">{students.length} Kayıtlı Öğrenci</span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-gray-50 dark:bg-gray-800/80 text-gray-600 dark:text-gray-300 font-bold border-b border-gray-200 dark:border-gray-700">
                <tr>
                  <th className="px-4 py-3">Sıra</th>
                  <th className="px-4 py-3">Öğrenci No</th>
                  <th className="px-4 py-3">Adı Soyadı</th>
                  <th className="px-4 py-3 text-center">Vize (%{midtermWeight})</th>
                  <th className="px-4 py-3 text-center">Final</th>
                  <th className="px-4 py-3 text-center">Bütünleme</th>
                  <th className="px-4 py-3 text-center">Baz Alınan (%{finalWeight})</th>
                  <th className="px-4 py-3 text-center font-bold">Ağırlıklı Ortalama</th>
                  <th className="px-4 py-3 text-center font-bold">Harf Notu</th>
                  <th className="px-4 py-3 text-center">Durum</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
                {students.map((s, idx) => {
                  const hasResit = s.resitScore !== undefined && s.resitScore !== null && s.resitScore >= 0;
                  // Etkin final sunucuda dondurulmuş bütünleme kuralıyla hesaplanır (varsayılan: bütünleme finalin yerine geçer).
                  const effectiveFinal = s.effectiveFinalScore ?? (hasResit ? Number(s.resitScore) : s.finalScore);
                  return (
                  <tr key={s.studentNo} className="hover:bg-gray-50/70 dark:hover:bg-gray-800/50 transition-colors">
                    <td className="px-4 py-3 text-gray-400 dark:text-gray-500 font-bold">{idx + 1}</td>
                    <td className="px-4 py-3 font-bold text-gray-900 dark:text-gray-100">{s.studentNo}</td>
                    <td className="px-4 py-3 text-gray-800 dark:text-gray-200 font-medium">{s.fullName}</td>
                    <td className="px-4 py-3 text-center font-semibold text-gray-700 dark:text-gray-300">
                      {s.midtermScore === -1 ? (
                        <span className="text-red-500 font-bold">-1</span>
                      ) : (
                        s.midtermScore
                      )}
                    </td>
                    <td className="px-4 py-3 text-center font-semibold text-gray-700 dark:text-gray-300">
                      {s.finalScore === -1 ? (
                        <span className="text-red-500 font-bold">-1</span>
                      ) : (
                        s.finalScore
                      )}
                    </td>
                    <td className="px-4 py-3 text-center font-semibold text-gray-700 dark:text-gray-300">
                      {hasResit ? (
                        <span className="text-purple-700 dark:text-purple-400 font-bold">{s.resitScore}</span>
                      ) : (
                        <span className="text-gray-400">-</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-center font-bold text-blue-700 dark:text-blue-400">
                      {effectiveFinal < 0 ? (
                        <span className="text-red-500 font-bold">-1</span>
                      ) : (
                        effectiveFinal
                      )}
                    </td>
                    <td className="px-4 py-3 text-center font-bold text-gray-900 dark:text-gray-100 text-sm">
                      {s.termAverage === -1 ? (
                        <span className="text-gray-400 text-xs">-</span>
                      ) : (
                        s.termAverage
                      )}
                    </td>
                    <td className="px-4 py-3 text-center font-extrabold">
                      <span className={`px-2.5 py-0.5 rounded border font-bold ${
                        s.letterGrade === 'FF' || s.letterGrade === 'FD' || s.letterGrade === 'G' || s.letterGrade === 'GR'
                          ? 'bg-red-50 dark:bg-red-950/60 text-red-800 dark:text-red-300 border-red-200 dark:border-red-800'
                          : 'bg-amber-50 dark:bg-amber-950/60 text-amber-900 dark:text-amber-300 border-amber-200 dark:border-amber-800'
                      }`}>
                        {s.letterGrade === 'GR' ? 'G' : s.letterGrade}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-center">
                      {s.midtermScore === -1 && effectiveFinal < 0 ? (
                        <span className="inline-flex items-center text-gray-600 dark:text-gray-400 font-bold px-2.5 py-0.5 rounded-full bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-700">
                          Devamsız
                        </span>
                      ) : s.isPassed ? (
                        <span className="inline-flex items-center text-emerald-700 dark:text-emerald-400 font-bold px-2.5 py-0.5 rounded-full bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800">
                          <CheckCircle className="w-3 h-3 mr-1" />
                          Geçti
                        </span>
                      ) : (
                        <span className="inline-flex items-center text-red-700 dark:text-red-400 font-bold px-2.5 py-0.5 rounded-full bg-red-50 dark:bg-red-950/60 border border-red-200 dark:border-red-800">
                          <AlertCircle className="w-3 h-3 mr-1" />
                          Kaldı
                        </span>
                      )}
                    </td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

      </main>
    </div>
  );
};
