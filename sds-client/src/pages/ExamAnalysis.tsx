import React, { useState, useEffect } from 'react';
import { useParams, Link } from 'react-router-dom';
import { Header } from '../components/Header';
import { ArrowLeft, Printer, Download, BarChart2, CheckCircle, FileText, UserCheck, Eye, Users, Search, EyeOff, Loader2 } from 'lucide-react';
import { apiClient, getApiErrorMessage, downloadAuthenticatedFile } from '../api/client';
import { toast } from '../components/SdsToast';
import { StudentReportModal } from '../components/StudentReportModal';
import { AiImprovementPanel } from '../components/AiImprovementPanel';
import { DistractorAnalysisPanel, discriminationWord } from '../components/DistractorAnalysisPanel';
import { OutcomeAnalysisPanel, type OutcomeAnalysisItem } from '../components/OutcomeAnalysisPanel';
import { getLetterGrade, getGradeCoefficient, syncGradingRegulationFromBackend } from '../utils/grade';
import { triggerContextualTour } from '../components/GuidedTour';
import type { EvaluationResult, ExamStatistics, GradeComponent } from '../types';
import { ReportStatusBar, GeneralEvaluationPanel, SamplePapersPanel, QuestionBookletPanel, ReportStatusBadge, type ReportWorkflowInfo } from '../components/ExamReportPanels';


interface ExamAnalysisData extends Omit<ReportWorkflowInfo, 'examId' | 'isOwner'> {
  examId: number;
  courseId?: number;
  title: string;
  examType?: string;
  examFormat?: string;
  academicYear?: string;
  semester?: string;
  department?: string;
  courseCode: string;
  courseName: string;
  examDate: string;
  reportDate?: string;
  totalQuestions: number;
  projectWeight?: number;
  components?: GradeComponent[];
  evaluatedStudentsCount: number;
  isOwner?: boolean;
  instructorId?: number;
  instructorName?: string;
  statistics: ExamStatistics & {
    passRate?: number;
    letterGradeDistribution?: Record<string, number>;
    outcomeAnalysis?: OutcomeAnalysisItem[];
    questionSuccessRates: Array<{
      questionNumber: number;
      totalStudents: number;
      correctAnswersCount: number;
      successPercentage: number;
      isCancelled: boolean;
      difficultyIndex?: number;
      discriminationIndex?: number;
      difficultyInterpretation?: string;
      discriminationInterpretation?: string;
      groupSize?: number;
      upperGroupCorrect?: number;
      lowerGroupCorrect?: number;
    }>;
  };
  students: EvaluationResult[];
}

export const ExamAnalysis: React.FC = () => {
  const { examId } = useParams<{ examId: string }>();
  const [data, setData] = useState<ExamAnalysisData | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selectedStudent, setSelectedStudent] = useState<EvaluationResult | null>(null);
  const [studentSearch, setStudentSearch] = useState<string>('');
  const [kvkkMaskEnabled, setKvkkMaskEnabled] = useState<boolean>(false);

  const [reloadKey, setReloadKey] = useState(0);
  const reload = () => setReloadKey(k => k + 1);

  useEffect(() => {
    const fetchAnalysis = async () => {
      // İlk yüklemede tam ekran yükleniyor göstergesi; durum değişikliğinden sonraki yenilemelerde sayfa yerinde kalır
      if (reloadKey === 0) setLoading(true);
      try {
        await syncGradingRegulationFromBackend();
        const res = await apiClient.get<ExamAnalysisData>(`/api/analysis/${examId}`);
        // Harf notu sunucudan gelir: sınav kesinleştiği andaki (dondurulmuş) yönetmelikle hesaplanmıştır.
        // Yönetmelik sonradan değişse de ekrandaki ve rapordaki harf notu aynı kalır (Kabul 7 ve 9).
        const sanitizedStudents = (res.data.students || []).map(s => ({
          ...s,
          letterGrade: (s.finalScore === -1 || s.isEnabled === false) ? 'G' : (s.letterGrade || getLetterGrade(s.finalScore))
        }));
        setData({
          ...res.data,
          students: sanitizedStudents
        });
      } catch (err) {
        // Yetkisiz erişimde veya hata durumunda sahte (demo) analiz verisi GÖSTERİLMEZ.
        setData(null);
        setLoadError(getApiErrorMessage(err, 'Analiz verisi yüklenemedi.'));
      } finally {
        setLoading(false);
      }
    };

    fetchAnalysis();
    if (reloadKey > 0) return;
    const timer = setTimeout(() => {
      triggerContextualTour('analysis');
    }, 550);
    return () => clearTimeout(timer);
  }, [examId, reloadKey]);

  if (loading) {
    return (
      <div role="status" className="min-h-screen bg-brand-bg dark:bg-[#070a12] text-gray-600 dark:text-gray-300 flex flex-col items-center justify-center gap-3 text-sm font-medium">
        <Loader2 className="w-7 h-7 animate-spin text-brand-yellow" />
        Sınav analizi hazırlanıyor…
      </div>
    );
  }

  if (!data) {
    return (
      <div className="min-h-screen bg-brand-bg dark:bg-[#070a12] text-brand-dark dark:text-gray-100 flex flex-col">
        <Header />
        <div className="p-8 text-center text-gray-500 dark:text-gray-300">{loadError || 'Analiz verisi bulunamadı.'}</div>
      </div>
    );
  }

  // Not aralıkları frekansı (0-20, 20-40, ... 80-100)
  // Sınava girmeyenler (-1 veya isEnabled === false) bu aralıklara dahil edilmez!
  const attendedStudents = data.students.filter(s => s.finalScore >= 0 && s.isEnabled !== false);
  const scoreBuckets = [
    { label: '0-20', count: attendedStudents.filter(s => s.finalScore < 20).length },
    { label: '20-40', count: attendedStudents.filter(s => s.finalScore >= 20 && s.finalScore < 40).length },
    { label: '40-60', count: attendedStudents.filter(s => s.finalScore >= 40 && s.finalScore < 60).length },
    { label: '60-80', count: attendedStudents.filter(s => s.finalScore >= 60 && s.finalScore < 80).length },
    { label: '80-100', count: attendedStudents.filter(s => s.finalScore >= 80).length },
  ];
  const maxBucketCount = Math.max(1, ...scoreBuckets.map(b => b.count));

  // Harf notu rozet rengi (Dinamik Dekanlık harf baremleriyle uyumlu)
  const getBadgeStyle = (grade: string) => {
    if (grade === 'G') {
      return 'bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-400 border-gray-300 dark:border-gray-700';
    }
    const coeff = getGradeCoefficient(grade);
    if (coeff >= 3.0) {
      return 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 border-emerald-300 dark:border-emerald-800';
    }
    if (coeff >= 2.0) {
      return 'bg-amber-100 dark:bg-amber-950/60 text-amber-900 dark:text-amber-300 border-amber-300 dark:border-amber-800';
    }
    if (coeff > 0 && grade !== 'FF' && grade !== 'FD') {
      return 'bg-orange-100 dark:bg-orange-950/60 text-orange-900 dark:text-orange-300 border-orange-300 dark:border-orange-800';
    }
    return 'bg-red-100 dark:bg-red-950/60 text-red-800 dark:text-red-300 border-red-300 dark:border-red-800';
  };

  return (
    <div className="min-h-screen bg-brand-bg dark:bg-[#070a12] text-brand-dark dark:text-gray-100 flex flex-col font-sans print:bg-white transition-colors duration-200">
      <Header />

      <main data-tour-context="analysis" className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-8">
        
        {/* Üst Navigasyon & Eylem Butonları */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between pb-6 border-b border-gray-200 dark:border-gray-800 mb-6 gap-4 print:hidden">
          <Link
            to="/"
            className="inline-flex items-center space-x-1.5 text-xs font-bold text-gray-500 dark:text-gray-300 hover:text-brand-dark dark:hover:text-white transition-colors no-underline"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Ana Panele Dön</span>
          </Link>

          <div id="analysis-tour-export-actions" className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setKvkkMaskEnabled(prev => !prev)}
              aria-pressed={kvkkMaskEnabled}
              className={`px-3.5 py-2.5 rounded-xl text-[13px] font-medium flex items-center gap-1.5 cursor-pointer transition-colors ${
                kvkkMaskEnabled
                  ? 'bg-emerald-600 hover:bg-emerald-700 text-white shadow-sm'
                  : 'bg-white dark:bg-gray-900 ring-1 ring-gray-300 dark:ring-gray-700 text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-gray-800'
              }`}
              title="Yönerge Bölüm 5.4 & 6: Toplu öğrenci raporlarında öğrenci kimliklerini maskele (KVKK)"
            >
              {kvkkMaskEnabled ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              <span>{kvkkMaskEnabled ? 'Kimlikler gizli (KVKK)' : 'Kimlikleri gizle (KVKK)'}</span>
            </button>

            <button
              onClick={() => window.print()}
              className="px-4 py-2.5 rounded-xl bg-white dark:bg-gray-900 ring-1 ring-gray-300 dark:ring-gray-700 hover:bg-gray-50 dark:hover:bg-gray-800 text-[13px] font-medium text-gray-700 dark:text-gray-200 shadow-sm flex items-center gap-1.5 cursor-pointer transition-colors"
            >
              <Printer className="w-4 h-4" />
              <span>PDF / Yazdır</span>
            </button>

            <button
              type="button"
              onClick={() => downloadAuthenticatedFile(`/api/analysis/${data.examId}/export-word?maskStudentIds=${kvkkMaskEnabled}`, `Sinav_${data.examId}_Analiz.doc`)
                .catch(err => toast.error(getApiErrorMessage(err, 'Word raporu indirilemedi.')))}
              className="px-4 py-2.5 rounded-xl bg-white dark:bg-gray-900 ring-1 ring-gray-300 dark:ring-gray-700 hover:bg-gray-50 dark:hover:bg-gray-800 text-gray-700 dark:text-gray-200 text-[13px] font-medium shadow-sm flex items-center gap-1.5 no-underline cursor-pointer transition-colors"
            >
              <FileText className="w-4 h-4" />
              <span>Word İndir (.doc)</span>
            </button>

            <button
              type="button"
              onClick={() => downloadAuthenticatedFile(`/api/analysis/${data.examId}/export-excel?maskStudentIds=${kvkkMaskEnabled}`, `Sinav_${data.examId}_Analiz.xlsx`)
                .catch(err => toast.error(getApiErrorMessage(err, 'Excel raporu indirilemedi.')))}
              className="px-4 py-2.5 rounded-xl bg-brand-yellow hover:bg-brand-yellowHover text-brand-dark text-[13px] font-semibold shadow-sm flex items-center gap-1.5 no-underline cursor-pointer transition-colors"
            >
              <Download className="w-4 h-4" />
              <span>Excel İndir (.xlsx)</span>
            </button>
          </div>
        </div>

        {/* Yönerge Bölüm 5.4 Kurumsal Rapor Künyesi (Yıl, Dönem, Bölüm, Ders, Öğretim Elemanı, Sınav Türü, Rapor Tarihi) */}
        <div className="mb-6 p-4 rounded-2xl bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 shadow-sm grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3 text-xs">
          <div>
            <span className="text-[11px] font-bold uppercase text-gray-400 block">Akademik Yıl</span>
            <span className="font-bold text-brand-dark dark:text-white">{data.academicYear || '2026-2027'}</span>
          </div>
          <div>
            <span className="text-[11px] font-bold uppercase text-gray-400 block">Dönem</span>
            <span className="font-bold text-brand-dark dark:text-white">{data.semester || 'Güz'}</span>
          </div>
          <div>
            <span className="text-[11px] font-bold uppercase text-gray-400 block">Bölüm</span>
            <span className="font-bold text-brand-dark dark:text-white">{data.department || 'Bilgisayar Mühendisliği'}</span>
          </div>
          <div>
            <span className="text-[11px] font-bold uppercase text-gray-400 block">Ders Kodu & Adı</span>
            <span className="font-bold text-brand-dark dark:text-white">{data.courseCode} - {data.courseName}</span>
          </div>
          <div>
            <span className="text-[11px] font-bold uppercase text-gray-400 block">Öğretim Elemanı</span>
            <span className="font-bold text-brand-dark dark:text-white">{data.instructorName || 'Öğretim Üyesi'}</span>
          </div>
          <div>
            <span className="text-[11px] font-bold uppercase text-gray-400 block">Sınav Türü</span>
            <span className="font-bold text-amber-700 dark:text-amber-300">{data.examType || data.title}</span>
          </div>
          <div>
            <span className="text-[11px] font-bold uppercase text-gray-400 block">Not Bileşimi</span>
            <span className="font-bold text-indigo-700 dark:text-indigo-300">
              {(data.components?.length ?? 0) > 0
                ? `Sınav %${100 - (data.projectWeight ?? 0)} + ${data.components!.map(c => `${c.name} %${c.weight}`).join(' + ')}`
                : 'Yalnızca sınav'}
            </span>
          </div>
          <div>
            <span className="text-[11px] font-bold uppercase text-gray-400 block">Rapor Tarihi</span>
            <span className="font-bold text-brand-dark dark:text-white">
              {data.reportDate ? new Date(data.reportDate).toLocaleDateString('tr-TR') : new Date().toLocaleDateString('tr-TR')}
            </span>
          </div>
        </div>

        {/* Salt Okunur Denetim Modu Bilgilendirme Bandı */}
        {data.isOwner === false && (
          <div className="mb-6 p-4 rounded-2xl bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800 text-blue-900 dark:text-blue-200 text-xs sm:text-sm font-semibold flex items-center space-x-3 shadow-sm print:hidden">
            <span className="text-lg">ℹ️</span>
            <div>
              <span>Bu dersi denetleme yetkisiyle görüntülüyorsunuz. Sınav analiz raporları ve istatistikler görüntülenebilir, ancak not ve veri değişikliği yapılamaz.</span>
              {data.instructorName && (
                <span className="block mt-0.5 text-xs text-blue-700 dark:text-blue-300 font-normal">
                  Dersin Sorumlu Öğretim Üyesi: <strong>{data.instructorName}</strong>
                </span>
              )}
            </div>
          </div>
        )}

        {/* Başlık Alanı */}
        <div className="mb-6">
          <div className="flex flex-wrap items-center gap-2 mb-1">
            <span className="text-xs font-bold tracking-wider px-2 py-0.5 rounded bg-amber-100 dark:bg-amber-950 text-amber-900 dark:text-amber-300 border border-amber-300 dark:border-amber-800">
              {data.courseCode}
            </span>
            {data.isOwner === false && (
              <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-bold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-300 dark:border-slate-700">
                Denetim / İnceleme (Salt Okunur)
              </span>
            )}
            <ReportStatusBadge status={data.reportStatus} />
            <span className="text-xs text-gray-500 dark:text-gray-300 font-medium">Selçuk Üniversitesi Sınav Değerlendirme Raporu</span>
          </div>
          <h1 className="text-2xl font-bold text-brand-dark dark:text-white m-0">{data.title}</h1>
        </div>

        {/* Rapor iş akışı: Taslak → Bölüm Başkanlığına gönderildi → Onaylandı / Revizyon istendi */}
        <ReportStatusBar info={{ ...data, isOwner: data.isOwner !== false }} onChanged={reload} />

        {/* 6 Metrik Kartı: Toplam Öğrenci, Ortalama Puan, Başarı Oranı (%), Medyan, Std. Sapma, Min/Maks */}
        <div id="analysis-tour-metrics" className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-4 mb-8">
          <div className="bg-white dark:bg-gray-900 p-4 rounded-2xl shadow-sm border border-gray-200 dark:border-gray-800">
            <div className="text-xs font-semibold text-gray-500 dark:text-gray-300">Giren / Toplam</div>
            <div className="text-2xl font-bold text-brand-dark dark:text-white mt-1">
              {data.statistics.totalEvaluatedStudents} <span className="text-xs text-gray-400 font-medium">/ {data.students.length}</span>
            </div>
            {data.students.filter(s => s.finalScore === -1 || s.isEnabled === false).length > 0 && (
              <div className="text-[11px] text-red-500 dark:text-red-400 font-bold mt-1">
                {data.students.filter(s => s.finalScore === -1 || s.isEnabled === false).length} Girmeyen (Devamsız)
              </div>
            )}
          </div>

          <div className="bg-white dark:bg-gray-900 p-4 rounded-2xl shadow-sm border border-gray-200 dark:border-gray-800">
            <div className="text-xs font-semibold text-gray-500 dark:text-gray-300">Sınıf Ortalaması</div>
            <div className="text-2xl font-bold text-amber-600 dark:text-amber-400 mt-1">{data.statistics.classAverage}</div>
          </div>

          <div className="bg-white dark:bg-gray-900 p-4 rounded-2xl shadow-sm border border-gray-200 dark:border-gray-800">
            <div className="text-xs font-semibold text-gray-500 dark:text-gray-300">Başarı Oranı (%)</div>
            <div className="text-2xl font-bold text-emerald-600 dark:text-emerald-400 mt-1">
              %{Math.round((attendedStudents.filter(s => s.finalScore >= 50).length / Math.max(1, attendedStudents.length)) * 100)}
            </div>
            <div className="text-[11px] text-gray-500 dark:text-gray-400 mt-1">
              Notu 50 ve üzeri: {attendedStudents.filter(s => s.finalScore >= 50).length} / {attendedStudents.length} öğrenci
            </div>
            {(data.projectWeight ?? 0) > 0 && (
              <div className="text-[11px] text-gray-500 dark:text-gray-400" title="Ek bileşenler (proje, ödev vb.) olmadan, yalnızca sınav kağıdından alınan puana göre">
                Yalnızca sınav puanıyla: %{Math.round((attendedStudents.filter(s => s.rawScore >= 50).length / Math.max(1, attendedStudents.length)) * 100)}
              </div>
            )}
          </div>

          <div className="bg-white dark:bg-gray-900 p-4 rounded-2xl shadow-sm border border-gray-200 dark:border-gray-800">
            <div className="text-xs font-semibold text-gray-500 dark:text-gray-300">Medyan (Ortanca)</div>
            <div className="text-2xl font-bold text-brand-dark dark:text-white mt-1">{data.statistics.median}</div>
          </div>

          <div className="bg-white dark:bg-gray-900 p-4 rounded-2xl shadow-sm border border-gray-200 dark:border-gray-800">
            <div className="text-xs font-semibold text-gray-500 dark:text-gray-300">Standart Sapma</div>
            <div className="text-2xl font-bold text-brand-dark dark:text-white mt-1">{data.statistics.standardDeviation}</div>
          </div>

          <div className="bg-white dark:bg-gray-900 p-4 rounded-2xl shadow-sm border border-gray-200 dark:border-gray-800">
            <div className="text-xs font-semibold text-gray-500 dark:text-gray-300">Min / Maks Puan</div>
            <div className="text-lg font-bold text-brand-dark dark:text-white mt-1">
              {data.statistics.minScore} / <span className="text-emerald-600 dark:text-emerald-400">{data.statistics.maxScore}</span>
            </div>
          </div>
        </div>

        {/* İki Kolonlu Panel: Solda Genel Bilgiler, Sağda Öğrenci Performans İncelemesi */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6 mb-8">
          
          {/* Solda Genel Bilgiler Kartı */}
          <div className="bg-white dark:bg-gray-900 p-6 rounded-3xl shadow-sm border border-gray-200 dark:border-gray-800 flex flex-col justify-between">
            <div>
              <h3 className="text-base font-bold text-brand-dark dark:text-white mb-4 flex items-center space-x-2">
                <FileText className="w-5 h-5 text-brand-yellow" />
                <span>Genel Sınav Bilgileri</span>
              </h3>
              <div className="space-y-2.5 text-xs text-gray-600 dark:text-gray-300">
                <div className="flex justify-between py-1.5 border-b border-gray-100 dark:border-gray-800">
                  <span className="font-semibold text-gray-500 dark:text-gray-300">Ders Kodu ve Adı:</span>
                  <span className="font-bold text-brand-dark dark:text-white">{data.courseCode} - {data.courseName}</span>
                </div>
                <div className="flex justify-between py-1.5 border-b border-gray-100 dark:border-gray-800">
                  <span className="font-semibold text-gray-500 dark:text-gray-300">Sınav Tarihi:</span>
                  <span className="font-bold text-brand-dark dark:text-white">{new Date(data.examDate).toLocaleDateString('tr-TR')}</span>
                </div>
                <div className="flex justify-between py-1.5 border-b border-gray-100 dark:border-gray-800">
                  <span className="font-semibold text-gray-500 dark:text-gray-300">Toplam Soru Sayısı:</span>
                  <span className="font-bold text-brand-dark dark:text-white">{data.totalQuestions} Soru</span>
                </div>
                <div className="flex justify-between py-1.5">
                  <span className="font-semibold text-gray-500 dark:text-gray-300">Puan Aralığı / Mod Değerleri:</span>
                  <span className="font-bold text-amber-700 dark:text-amber-400">{data.statistics.modes.join(', ') || 'Tek Mod Yok'}</span>
                </div>
              </div>
            </div>

            <div className="mt-4 pt-3 border-t border-gray-100 dark:border-gray-800 flex items-center space-x-2 text-xs text-gray-400">
              <CheckCircle className="w-4 h-4 text-emerald-500" />
              <span>Selçuk Üniversitesi SDS Algoritması ile Doğrulanmıştır.</span>
            </div>
          </div>

          {/* Sağda Öğrenci Performans İncelemesi (Dropdown ile Öğrenci Seçimi) */}
          <div className="bg-white dark:bg-gray-900 p-6 rounded-3xl shadow-sm border border-gray-200 dark:border-gray-800">
            <h3 className="text-base font-bold text-brand-dark dark:text-white mb-2 flex items-center space-x-2">
              <UserCheck className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
              <span>Öğrenci Performans İncelemesi</span>
            </h3>
            <p className="text-xs text-gray-500 dark:text-gray-300 mb-4">
              Öğrenci seçerek sınav kağıdı, doğru/yanlış cevapları ve not detayını görüntüleyin.
            </p>

            <select
              onChange={(e) => {
                const s = data.students.find(st => st.studentNo === e.target.value);
                setSelectedStudent(s || null);
              }}
              className="w-full px-3 py-2.5 rounded-xl border border-gray-300 dark:border-gray-700 text-[13px] font-medium text-brand-dark dark:text-gray-100 bg-gray-50 dark:bg-gray-800 mb-4 outline-none focus:border-brand-yellow focus:ring-4 focus:ring-brand-yellow/15 transition-shadow"
            >
              <option value="">İncelemek için öğrenci seçiniz...</option>
              {data.students.map(s => {
                const isAbsent = s.finalScore === -1 || s.isEnabled === false;
                const letter = isAbsent ? 'G' : (s.letterGrade || getLetterGrade(s.finalScore));
                const scoreDisplay = isAbsent ? '-1 (G)' : `Not: ${s.finalScore} - ${letter}`;
                return (
                  <option key={s.studentNo} value={s.studentNo}>
                    {s.studentNo} - {s.studentFullName} ({scoreDisplay})
                  </option>
                );
              })}
            </select>

            {selectedStudent ? (
              <div className="p-4 bg-amber-50/50 dark:bg-amber-950/30 rounded-2xl border border-amber-200 dark:border-amber-800/60 text-xs space-y-2">
                <div className="flex justify-between items-center font-bold text-brand-dark dark:text-white">
                  <span>{selectedStudent.studentFullName} ({selectedStudent.studentNo})</span>
                  {selectedStudent.finalScore === -1 || selectedStudent.isEnabled === false ? (
                    <span className="text-red-500 font-bold text-sm">
                      -1
                    </span>
                  ) : (
                    <span className="text-amber-800 dark:text-amber-300 font-bold text-sm">
                      {selectedStudent.finalScore} Puan ({selectedStudent.letterGrade || getLetterGrade(selectedStudent.finalScore)})
                    </span>
                  )}
                </div>
                {selectedStudent.finalScore === -1 || selectedStudent.isEnabled === false ? (
                  <div className="text-center py-2 text-xs font-semibold text-gray-500 dark:text-gray-400">
                    Öğrenci sınava katılmadı. Cevap formu veya optik kaydı bulunmamaktadır.
                  </div>
                ) : (
                  <div className="grid grid-cols-3 gap-2 text-center pt-2">
                    <div className="p-2 bg-white dark:bg-gray-800 rounded-lg border border-emerald-200 dark:border-emerald-800">
                      <span className="text-[11px] text-gray-400 dark:text-gray-400">Doğru</span>
                      <div className="font-bold text-emerald-700 dark:text-emerald-400">{selectedStudent.correctCount}</div>
                    </div>
                    <div className="p-2 bg-white dark:bg-gray-800 rounded-lg border border-red-200 dark:border-red-800">
                      <span className="text-[11px] text-gray-400 dark:text-gray-400">Yanlış</span>
                      <div className="font-bold text-red-600 dark:text-red-400">{selectedStudent.wrongCount}</div>
                    </div>
                    <div className="p-2 bg-white dark:bg-gray-800 rounded-lg border border-gray-200 dark:border-gray-700">
                      <span className="text-[11px] text-gray-400 dark:text-gray-400">Boş</span>
                      <div className="font-bold text-gray-600 dark:text-gray-300">{selectedStudent.emptyCount}</div>
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div className="text-center py-6 text-gray-400 dark:text-gray-400 text-xs border border-dashed border-gray-200 dark:border-gray-800 rounded-xl">
                Öğrenci kağıdını incelemek için yukarıdaki listeden seçim yapınız.
              </div>
            )}
          </div>
        </div>

        {/* Puan Dağılımı Grafiği (Frekans Bar Grafiği) */}
        <div id="analysis-tour-charts" className="bg-white dark:bg-gray-900 p-6 rounded-3xl shadow-sm border border-gray-200 dark:border-gray-800 mb-8">
          <h3 className="text-base font-bold text-brand-dark dark:text-white mb-1 flex items-center space-x-2">
            <BarChart2 className="w-5 h-5 text-brand-yellow" />
            <span>Puan Dağılımı Frekans Grafiği</span>
          </h3>
          <p className="text-xs text-gray-500 dark:text-gray-300 mb-6">Sınıfın puan aralıklarına göre öğrenci sayısı dağılımı.</p>

          <div className="flex items-end justify-between h-44 pt-6 px-4 border-b border-gray-200 dark:border-gray-800 gap-4">
            {scoreBuckets.map((b, i) => {
              const heightPct = Math.round((b.count / maxBucketCount) * 100);
              return (
                <div key={i} className="flex-1 flex flex-col items-center h-full justify-end group">
                  <span className={`text-xs font-semibold mb-1.5 tabular-nums ${b.count === 0 ? 'text-gray-400 dark:text-gray-600' : 'text-gray-700 dark:text-gray-200'}`}>{b.count} kişi</span>
                  <div
                    title={`${b.label}: ${b.count} öğrenci`}
                    style={{ height: b.count === 0 ? '2px' : `${Math.max(4, heightPct)}%` }}
                    className={`w-full max-w-[64px] rounded-t-md transition-colors ${b.count === 0 ? 'bg-gray-200 dark:bg-gray-700' : 'bg-brand-yellow/90 group-hover:bg-brand-yellow'}`}
                  ></div>
                  <span className="text-xs font-bold text-gray-600 dark:text-gray-300 mt-2">{b.label}</span>
                </div>
              );
            })}
          </div>
        </div>

        {/* Soru Bazlı Başarı, Madde Güçlük (p) ve Ayırt Edicilik (r) Analizi (Yönerge Bölüm 5.2) */}
        <div className="bg-white dark:bg-gray-900 p-6 rounded-3xl shadow-sm border border-gray-200 dark:border-gray-800 mb-8">
          <h3 className="text-base font-bold text-brand-dark dark:text-white mb-1">
            Soru bazlı başarı, madde güçlüğü (p) ve ayırt edicilik (r)
          </h3>
          <p className="text-xs text-gray-500 dark:text-gray-300 mb-3">
            Her sorunun doğru yanıtlanma oranı, ne kadar zor olduğu ve başarılı öğrenciyi başarısız öğrenciden ne kadar iyi ayırdığı (Yönerge: soru bazlı analiz).
          </p>

          {/* p ve r'nin anlamı: hocanın bilmesi gerekmeden okunabilsin */}
          <details className="mb-4 rounded-xl border border-indigo-200 dark:border-indigo-900 bg-indigo-50/60 dark:bg-indigo-950/30 text-xs text-indigo-950 dark:text-indigo-100">
            <summary className="px-3 py-2 font-bold cursor-pointer select-none">Güçlük (p) ve ayırt edicilik (r) ne demek?</summary>
            <div className="px-3 pb-3 space-y-2 leading-relaxed">
              <p className="m-0">
                <strong>Güçlük ile ayırt edicilik farklı şeylerdir:</strong> güçlük <em>kaç kişinin</em> doğru yaptığına, ayırt edicilik <em>doğruyu kimlerin</em> yaptığına bakar.
                İki soruyu da 15 kişiden 3'ü doğru yapmış olabilir (ikisi de zor). Birinde bu 3 kişi sınıfın en iyileriyse soru çok iyi ayırt edicidir; diğerinde rastgele öğrencilerse zayıftır.
              </p>
              <p className="m-0">
                <strong>Güçlük (p):</strong> Soruyu doğru yapan öğrencilerin oranı (0–1). p = 0,20 → öğrencilerin %20'si doğru yaptı, yani soru <em>zor</em>.
                0,80 ve üzeri çok kolay, 0,40–0,60 arası ideal güçlüktür.
              </p>
              <p className="m-0">
                <strong>Ayırt edicilik (r):</strong> Soru, sınavda başarılı olan öğrenciyi başarısız olandan ayırabiliyor mu? Sınav puanı en yüksek %27'lik grubun bu soruyu doğru yapma oranından,
                en düşük puanlı %27'lik grubun oranı çıkarılır. r = 0,75 → iyi öğrenciler soruyu belirgin şekilde daha çok doğru yapmış, soru <em>çok iyi ayırt edici</em>.
                0,40 ve üzeri çok iyi, 0,30–0,39 iyi, 0,20–0,29 orta, 0,20 altı zayıf; eksi değer soruda veya cevap anahtarında hata olabileceğini gösterir.
              </p>
              <p className="m-0 text-indigo-800/80 dark:text-indigo-200/80">Bu değerler notları etkilemez; yalnızca soruların kalitesini değerlendirmek içindir.</p>
            </div>
          </details>

          {data.statistics.totalEvaluatedStudents < 30 && (
            <div className="mb-4 px-3 py-2 rounded-xl border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/40 text-xs text-amber-900 dark:text-amber-200">
              Sınava {data.statistics.totalEvaluatedStudents} öğrenci katıldı. Yönerge güçlük ve ayırt ediciliğin "yeterli veri varsa" yorumlanmasını ister; 30'dan az öğrenciyle bu değerler (özellikle r) yalnızca yön göstericidir.
            </div>
          )}

          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 mb-4 text-xs text-gray-500 dark:text-gray-400">
            <span className="inline-flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full bg-emerald-500" />%70 ve üzeri</span>
            <span className="inline-flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full bg-amber-500" />%40–69</span>
            <span className="inline-flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full bg-red-500" />%40'ın altı</span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3">
            {data.statistics.questionSuccessRates.map((q) => {
              const isHigh = q.successPercentage >= 70;
              const isLow = q.successPercentage < 40;
              // p (madde güçlüğü) = doğru yanıtlayanların oranı; sunucu göndermezse başarı oranından hesaplanır.
              const pVal = typeof q.difficultyIndex === 'number' ? q.difficultyIndex : Number((q.successPercentage / 100).toFixed(2));
              // r (ayırt edicilik) yalnızca sunucudan gelir; yoksa uydurulmaz.
              const rVal = typeof q.discriminationIndex === 'number' ? q.discriminationIndex : null;
              const tone = isHigh
                ? { text: 'text-emerald-600 dark:text-emerald-400', bar: 'bg-emerald-500' }
                : isLow
                ? { text: 'text-red-600 dark:text-red-400', bar: 'bg-red-500' }
                : { text: 'text-amber-600 dark:text-amber-400', bar: 'bg-amber-500' };
              const difficultyText = pVal >= 0.8 ? 'Çok kolay' : pVal >= 0.6 ? 'Kolay' : pVal >= 0.4 ? 'Orta' : pVal >= 0.2 ? 'Zor' : 'Çok zor';
              const discriminationText = rVal === null ? 'Veri yok' : discriminationWord(rVal).replace(/^./, c => c.toLocaleUpperCase('tr-TR'));
              return (
                <div
                  key={q.questionNumber}
                  className="p-3.5 rounded-xl bg-gray-50 dark:bg-white/[0.03] ring-1 ring-gray-200 dark:ring-white/10"
                >
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-gray-700 dark:text-gray-200">Soru {q.questionNumber}</span>
                    <span className="text-gray-400 tabular-nums" title="Doğru yanıtlayan / toplam öğrenci">{q.correctAnswersCount}/{q.totalStudents}</span>
                  </div>
                  <div className={`mt-1.5 text-2xl font-bold tabular-nums ${tone.text}`}>%{Math.round(q.successPercentage)}</div>
                  <div className="mt-2 h-1.5 rounded-full bg-gray-200 dark:bg-gray-800 overflow-hidden">
                    <div className={`h-full rounded-full ${tone.bar}`} style={{ width: `${Math.max(0, Math.min(100, q.successPercentage))}%` }} />
                  </div>
                  <dl className="mt-3 space-y-1 text-xs m-0">
                    <div className="flex items-baseline justify-between gap-2" title={`Güçlük indeksi p = ${pVal.toFixed(2)}: öğrencilerin %${Math.round(pVal * 100)}'i doğru yaptı`}>
                      <dt className="text-gray-400">Güçlük</dt>
                      <dd className="m-0 text-right text-gray-600 dark:text-gray-300 leading-tight">{difficultyText}</dd>
                    </div>
                    <div className="text-[10px] text-gray-400 -mt-0.5">{q.totalStudents} öğrenciden {q.correctAnswersCount}'i doğru yaptı</div>
                    <div className="flex items-baseline justify-between gap-2" title={rVal === null ? 'Ayırt edicilik hesaplanamadı' : `Ayırt edicilik indeksi r = ${rVal.toFixed(2)}`}>
                      <dt className="text-gray-400">Ayırt edicilik</dt>
                      <dd className="m-0 text-right text-gray-600 dark:text-gray-300 leading-tight">{discriminationText}</dd>
                    </div>
                    {!!q.groupSize && (
                      <div className="text-[10px] text-gray-400 -mt-0.5">
                        En iyi {q.groupSize} öğrenciden {q.upperGroupCorrect ?? 0}, en zayıf {q.groupSize} öğrenciden {q.lowerGroupCorrect ?? 0} doğru
                      </div>
                    )}
                  </dl>
                </div>
              );
            })}
          </div>
        </div>

        {/* Şık Bazlı Seçenek Dağılımı (Çeldirici Analizi) — tüm sorular, kitapçık bazında */}
        {data.statistics.distractorAnalysis && data.statistics.distractorAnalysis.length > 0 && (
          <DistractorAnalysisPanel
            distractors={data.statistics.distractorAnalysis}
            questionRates={data.statistics.questionSuccessRates || []}
          />
        )}

        {/* Yönerge Bölüm 4: Yapay zekâ destekli iyileştirme önerileri (öğretim elemanı onayıyla) */}
        <AiImprovementPanel
          courseCode={data.courseCode}
          courseName={data.courseName}
          examTitle={data.title}
          classAverage={data.statistics.classAverage}
          questionRates={data.statistics.questionSuccessRates || []}
          distractors={data.statistics.distractorAnalysis || []}
          outcomes={(data.statistics.outcomeAnalysis || []).filter(o => o.measuredQuestionCount > 0)}
          canEdit={data.isOwner !== false}
        />

        {/* Öğrenme Çıktıları Başarı Değerlendirmesi (Yönerge Bölüm 5.3) */}
        <OutcomeAnalysisPanel outcomes={data.statistics.outcomeAnalysis || []} />

        {/* Sınavın tamamını kapsayan genel değerlendirme (yapay zeka taslağı + öğretim elemanı düzenlemesi) */}
        <div className="mt-8" />
        <GeneralEvaluationPanel info={{ ...data, isOwner: data.isOwner !== false }} onSaved={reload} />

        {/* Başarı gruplarından örnek kağıtlar */}
        <SamplePapersPanel info={{ ...data, isOwner: data.isOwner !== false }} maskIds={kvkkMaskEnabled} />

        {/* Soru kitapçıkları */}
        <QuestionBookletPanel info={{ ...data, isOwner: data.isOwner !== false }} />

        {/* Öğrenci Sonuç Listesi ve Bireysel Karne Görüntüleme */}
        <div id="analysis-tour-students" className="bg-white dark:bg-gray-900 p-6 rounded-3xl shadow-sm border border-gray-200 dark:border-gray-800 mt-8">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between pb-4 border-b border-gray-100 dark:border-gray-800 mb-6 gap-4">
            <div>
              <h3 className="text-base font-bold text-brand-dark dark:text-white mb-1 flex items-center space-x-2">
                <Users className="w-5 h-5 text-brand-yellow" />
                <span>Öğrenci Sonuçları ve Bireysel Karneler</span>
              </h3>
              <p className="text-xs text-gray-500 dark:text-gray-300 m-0">
                Öğrenci bazında notları inceleyin, soru çizelgesini ve resmi karnesini görüntüleyin.
              </p>
            </div>

            <div className="relative w-full sm:w-64">
              <Search className="w-4 h-4 text-gray-400 absolute left-3 top-2.5" />
              <input
                type="text"
                value={studentSearch}
                onChange={(e) => setStudentSearch(e.target.value)}
                placeholder="Öğrenci no veya isim ara..."
                className="w-full pl-9 pr-3 py-2 rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-brand-dark dark:text-gray-100 text-[13px] focus:border-brand-yellow outline-none focus:ring-4 focus:ring-brand-yellow/15 transition-shadow"
              />
            </div>
          </div>

          <div className="border border-gray-200 dark:border-gray-800 rounded-2xl overflow-x-auto">
            <table className="w-full min-w-max text-xs text-left">
              <thead className="bg-gray-50 dark:bg-gray-800/80 border-b border-gray-200 dark:border-gray-800 text-gray-600 dark:text-gray-300 font-bold">
                <tr>
                  <th className="px-2.5 py-2.5">Sıra</th>
                  <th className="px-2.5 py-2.5">Öğrenci No</th>
                  <th className="px-2.5 py-2.5">Adı Soyadı</th>
                  <th className="px-2.5 py-2.5 text-center">Kitapçık</th>
                  <th className="px-2.5 py-2.5 text-center">D / Y / B</th>
                  <th className="px-2.5 py-2.5 text-right">Net</th>
                  <th className="px-2.5 py-2.5 text-right">{(data.projectWeight ?? 0) > 0 ? `Sınav (%${100 - (data.projectWeight ?? 0)})` : 'Ham Not'}</th>
                  {(data.components || []).map(c => <th key={c.name} title={`${c.name} (%${c.weight})`} className="px-2.5 py-2.5 text-right leading-tight max-w-[90px]">{c.name.replace(/\s*\(.*\)$/, '')}<span className="block font-normal text-gray-400">%{c.weight}</span></th>)}
                  <th className="px-2.5 py-2.5 text-right font-bold">Nihai Not</th>
                  <th className="px-2.5 py-2.5 text-center">Harf</th>
                  <th className="px-2.5 py-2.5 text-center sticky right-0 bg-gray-50 dark:bg-gray-800">Karne</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
                {data.students
                  .filter(s => s.studentNo.includes(studentSearch) || s.studentFullName.toLowerCase().includes(studentSearch.toLowerCase()))
                  .map((student, idx) => {
                    const isAbsent = student.finalScore === -1 || student.isEnabled === false;
                    const grade = isAbsent ? 'G' : (student.letterGrade || getLetterGrade(student.finalScore));
                    const badgeClass = isAbsent
                      ? 'bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-400 border-gray-300 dark:border-gray-700'
                      : getBadgeStyle(grade);

                    const maskedNo = kvkkMaskEnabled && student.studentNo.length >= 4
                      ? `${student.studentNo.slice(0, 2)}*****${student.studentNo.slice(-2)}`
                      : student.studentNo;
                    const maskedName = kvkkMaskEnabled
                      ? student.studentFullName.split(' ').map(p => p.length > 1 ? `${p[0]}***` : '*').join(' ')
                      : student.studentFullName;

                    return (
                      <tr key={student.studentNo} className="hover:bg-gray-50/70 dark:hover:bg-gray-800/50 transition-colors">
                        <td className="px-2.5 py-2 text-gray-400 font-semibold">{idx + 1}</td>
                        <td className="px-2.5 py-2 font-bold text-brand-dark dark:text-gray-100">{maskedNo}</td>
                        <td className="px-2.5 py-2 text-gray-800 dark:text-gray-200 font-medium">{maskedName}</td>
                        <td className="px-2.5 py-2 text-center">
                          <span className="px-2 py-0.5 rounded bg-gray-100 dark:bg-gray-800 text-gray-700 dark:text-gray-300 font-bold text-[11px]">
                            {isAbsent ? '-' : student.bookletType}
                          </span>
                        </td>
                        <td className="px-2.5 py-2 text-center text-gray-500 dark:text-gray-300 font-medium">
                          {isAbsent ? (
                            <span className="text-gray-400 dark:text-gray-500 font-semibold text-xs">GİRMEDİ</span>
                          ) : (
                            <>
                              <span className="text-emerald-700 dark:text-emerald-400 font-bold">{student.correctCount}</span> / <span className="text-red-700 dark:text-red-400 font-bold">{student.wrongCount}</span> / <span>{student.emptyCount}</span>
                            </>
                          )}
                        </td>
                        <td className="px-2.5 py-2 text-right font-semibold text-gray-700 dark:text-gray-300">
                          {isAbsent ? '-' : student.netScore}
                        </td>
                        <td className="px-2.5 py-2 text-right font-semibold">
                          {isAbsent ? (
                            <span className="text-red-500 font-bold">-1</span>
                          ) : (
                            <span className="text-gray-700 dark:text-gray-300">{student.rawScore}</span>
                          )}
                        </td>
                        {(data.components || []).map(c => (
                          <td key={c.name} className="px-2.5 py-2 text-right font-semibold text-indigo-700 dark:text-indigo-300">
                            {isAbsent ? '-' : (student.componentScores?.[c.name] ?? '—')}
                          </td>
                        ))}
                        <td className="px-2.5 py-2 text-right font-bold text-sm">
                          {isAbsent ? (
                            <span className="text-red-500 font-bold">-1</span>
                          ) : (
                            <span className="text-brand-dark dark:text-white">{student.finalScore}</span>
                          )}
                        </td>
                        <td className="px-2.5 py-2 text-center">
                          <span className={`px-2.5 py-0.5 rounded border font-bold text-xs shadow-sm ${badgeClass}`}>
                            {grade}
                          </span>
                        </td>
                        <td className="px-2.5 py-2 text-center sticky right-0 bg-white dark:bg-gray-900">
                          <button
                            type="button"
                            onClick={() => setSelectedStudent(student)}
                            title="Öğrenci karnesini aç"
                            aria-label="Öğrenci karnesini aç"
                            className="px-2.5 py-1 rounded-lg bg-blue-50 dark:bg-blue-950/60 hover:bg-blue-100 dark:hover:bg-blue-900/60 text-blue-800 dark:text-blue-300 font-bold text-xs inline-flex items-center space-x-1 shadow-sm transition-all cursor-pointer border border-blue-200 dark:border-blue-800"
                          >
                            <Eye className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                            <span className="hidden 2xl:inline">Karne Aç</span>
                          </button>
                        </td>
                      </tr>
                    );
                  })}
              </tbody>
            </table>
          </div>
        </div>

      </main>

      {/* Bireysel Öğrenci Sınav Karnesi Modalı */}
      <StudentReportModal
        isOpen={!!selectedStudent}
        onClose={() => setSelectedStudent(null)}
        student={selectedStudent}
        allStudents={data.students}
        examTitle={data.title}
        courseName={`${data.courseCode} ${data.courseName}`}
        totalQuestions={data.totalQuestions}
        classAverage={data.statistics.classAverage}
        projectWeight={data.projectWeight ?? 0}
        components={data.components || []}
        outcomes={(data.statistics.outcomeAnalysis || []).map(o => ({
          code: o.code,
          description: o.description,
          questions: o.questionBreakdown && o.questionBreakdown.length > 0
            ? o.questionBreakdown.map(b => ({ questionNumber: b.questionNumber, weightPercentage: b.weightPercentage }))
            : (o.questionNumbers || []).map(n => ({ questionNumber: n, weightPercentage: 100 }))
        }))}
      />

    </div>
  );
};
