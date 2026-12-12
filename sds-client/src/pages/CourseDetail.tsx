import React, { useState, useEffect } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import { Header } from '../components/Header';
import { ArrowLeft, FileText, CheckCircle, BarChart3, ChevronRight, X, Clock, Award, Users, Lock, Trash2, Info, Loader2 } from 'lucide-react';
import type { CourseDetail as CourseDetailType } from '../types';
import { apiClient, getApiErrorMessage, downloadAuthenticatedFile } from '../api/client';
import { triggerContextualTour } from '../components/GuidedTour';
import { toast, sdsConfirm } from '../components/SdsToast';

export const CourseDetail: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [course, setCourse] = useState<CourseDetailType | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Sınav formatı seçim modalı
  const [showFormatModal, setShowFormatModal] = useState(false);
  const [selectedExamType, setSelectedExamType] = useState<{ type: number; name: string } | null>(null);

  // Yardımcı Öğretim Elemanı (AssistantInstructor) Atama State
  const [availableAssistants, setAvailableAssistants] = useState<Array<{ id: number; fullName: string; email: string; role: string }>>([]);
  const [selectedAssistantId, setSelectedAssistantId] = useState<string>('');
  const [assistantSaving, setAssistantSaving] = useState(false);
  const [assistantMessage, setAssistantMessage] = useState<string | null>(null);

  let currentRole = 'Instructor';
  try {
    const stored = localStorage.getItem('sds_user');
    if (stored) {
      const parsed = JSON.parse(stored);
      if (parsed.role) currentRole = parsed.role;
    }
  } catch {}

  useEffect(() => {
    const fetchCourse = async () => {
      setLoading(true);
      try {
        const res = await apiClient.get<CourseDetailType>(`/api/courses/${id}`);
        setCourse(res.data);
        if ((res.data as any).assistantInstructorId) {
          setSelectedAssistantId(String((res.data as any).assistantInstructorId));
        }
      } catch (err) {
        // Yetkisiz erişimde veya hata durumunda sahte (demo) ders verisi GÖSTERİLMEZ.
        setCourse(null);
        setLoadError(getApiErrorMessage(err, 'Ders bilgileri yüklenemedi.'));
      } finally {
        setLoading(false);
      }
    };

    fetchCourse();
    apiClient.get('/api/courses/available-assistants').then(res => {
      if (Array.isArray(res.data)) setAvailableAssistants(res.data);
    }).catch(() => {});

    const timer = setTimeout(() => {
      triggerContextualTour('course');
    }, 450);
    return () => clearTimeout(timer);
  }, [id]);

  const handleAssignAssistant = async (clear = false) => {
    if (!course) return;
    setAssistantSaving(true);
    setAssistantMessage(null);
    try {
      const targetId = clear || !selectedAssistantId ? null : Number(selectedAssistantId);
      const res = await apiClient.put(`/api/courses/${course.id}/assistant`, {
        assistantInstructorId: targetId
      });
      setCourse(prev => prev ? ({
        ...prev,
        assistantInstructorId: res.data?.assistantInstructorId ?? null,
        assistantInstructorName: res.data?.assistantInstructorName ?? null
      } as any) : prev);
      if (clear) setSelectedAssistantId('');
      const msg = res.data?.message || 'Yardımcı öğretim elemanı yetkisi güncellendi ve denetim izine kaydedildi.';
      setAssistantMessage(msg);
      toast.success(msg);
    } catch (err: any) {
      const errMsg = err.response?.data?.message || err.message || 'Yardımcı öğretim elemanı atanırken bir hata oluştu.';
      toast.error(errMsg);
    } finally {
      setAssistantSaving(false);
    }
  };

  // Ön Koşul Kontrolü: Bütünleme ve Dönem Değerlendirme için hem Vize hem Final girilmiş olmalıdır
  // Sınav tipi kontrollerinde (e.type === 0 || e.type === 'Midterm' || e.type === 'Vize' ve e.type === 1 || e.type === 'Final')
  // hem string hem integer enum formatlarının her ikisini de destekle
  const isMidtermCompleted = course?.exams.some((e: any) => {
    const t = e.type !== undefined ? e.type : e.examType;
    const title = (e.title || '').toLowerCase();
    return (
      t === 0 || 
      t === '0' || 
      t === 1 || 
      t === '1' || 
      t === 'Midterm' || 
      t === 'Vize' || 
      title.includes('vize') || 
      title.includes('midterm')
    );
  }) ?? false;

  const isFinalCompleted = course?.exams.some((e: any) => {
    const t = e.type !== undefined ? e.type : e.examType;
    const title = (e.title || '').toLowerCase();
    const isExplicitMidterm = (
      t === 0 || 
      t === '0' || 
      t === 'Midterm' || 
      t === 'Vize' || 
      title.includes('vize') || 
      title.includes('midterm')
    );
    if (isExplicitMidterm && !title.includes('final')) {
      return false;
    }
    return (
      t === 1 || 
      t === '1' || 
      t === 2 || 
      t === '2' || 
      t === 'Final' || 
      title.includes('final')
    );
  }) ?? false;

  const hasMidterm = isMidtermCompleted;
  const hasFinal = isFinalCompleted;
  const isResitAndTermLocked = !isMidtermCompleted || !isFinalCompleted;

  // Yönerge 2 ve 6: Dekanlığın kapattığı veya arşivlediği dönemde yeni sınav açılamaz, not değiştirilemez.
  const termLocked = !!course?.termLockReason;
  const canEdit = course?.isOwner !== false && !termLocked;
  const readOnlyLabel = termLocked
    ? (course?.termStatus === 'Archived' ? 'Arşivlenmiş dönem (salt okunur)' : 'Kapalı dönem (salt okunur)')
    : 'Salt Okunur (İnceleme)';

  const handleCardClick = (type: number, name: string) => {
    if (termLocked && type !== 4) {
      toast.error(course?.termLockReason || 'Bu dönem kapalı; yeni sınav başlatılamaz.');
      return;
    }
    // Salt Okunur Denetim Koruması: Sorumlu öğretim üyesi olmayanlar yeni sınav oluşturamaz
    if (course?.isOwner === false && type !== 4) {
      toast.error('Yalnızca dersin sorumlu öğretim üyesi sınav verilerinde değişiklik yapabilir. İnceleme modu salt okunurdur.');
      return;
    }

    // Kilitli ise tıklamayı engelle
    if ((type === 3 || type === 4) && isResitAndTermLocked) {
      return;
    }

    // Eğer dönem sonu değerlendirme ise doğrudan dönem analiz raporuna git
    if (type === 4) {
      navigate(`/term-analysis/${id}`);
      return;
    }

    setSelectedExamType({ type, name });
    setShowFormatModal(true);
  };

  const handleDeleteExam = async (examId: number, examTitle: string) => {
    if (course?.isOwner === false) {
      toast.error('Yalnızca dersin sorumlu öğretim üyesi sınav silebilir. İnceleme modu salt okunurdur.');
      return;
    }
    const confirmed = await sdsConfirm(`"${examTitle}" sınavını silmek istediğinize emin misiniz?`, {
      title: 'Sınavı Sil',
      confirmLabel: 'Evet, Sınavı Sil',
      cancelLabel: 'Vazgeç',
      variant: 'danger'
    });
    if (!confirmed) {
      return;
    }
    try {
      await apiClient.delete(`/api/exams/${examId}`);
      setCourse(prev => prev ? {
        ...prev,
        exams: prev.exams.filter(e => e.id !== examId),
        examCount: Math.max(0, prev.examCount - 1)
      } : prev);
      toast.success('Sınav başarıyla silindi.');
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Sınav silinirken bir hata oluştu.');
    }
  };

  const handleProceedWizard = (format: 'multiple-choice' | 'open-ended' | 'hybrid') => {
    if (termLocked) {
      setShowFormatModal(false);
      toast.error(course?.termLockReason || 'Bu dönem kapalı; yeni sınav başlatılamaz.');
      return;
    }
    if (course?.isOwner === false) {
      toast.error('Yalnızca dersin sorumlu öğretim üyesi sınav oluşturabilir. İnceleme modu salt okunurdur.');
      return;
    }
    setShowFormatModal(false);
    if (selectedExamType) {
      navigate(`/exam-wizard/${id}/${selectedExamType.type}?format=${format}`);
    }
  };

  if (loading) {
    return (
      <div role="status" className="min-h-screen bg-brand-bg dark:bg-[#070a12] text-gray-600 dark:text-gray-300 flex flex-col items-center justify-center gap-3 text-sm font-medium">
        <Loader2 className="w-7 h-7 animate-spin text-brand-yellow" />
        Ders yükleniyor…
      </div>
    );
  }

  if (!course) {
    return (
      <div className="min-h-screen bg-brand-bg flex flex-col">
        <Header />
        <div className="p-8 text-center">{loadError || 'Ders bulunamadı.'}</div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-brand-bg dark:bg-[#070a12] text-brand-dark dark:text-gray-100 flex flex-col font-sans transition-colors">
      <Header />

      <main data-tour-context="course" className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-8">
        
        {/* Üst Navigasyon & Ders Başlığı */}
        <div className="mb-6">
          <Link
            to="/"
            className="inline-flex items-center gap-1.5 text-[13px] font-medium text-gray-500 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white transition-colors mb-4 no-underline"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Ders Listesine Dön</span>
          </Link>

          {/* Dönem kilidi: kapatılan/arşivlenen dönemde yeni sınav ve not değişikliği kapalıdır */}
          {termLocked && (
            <div role="status" className={`mb-5 p-4 rounded-2xl border flex items-start gap-3 text-[13px] ${
              course.termStatus === 'Archived'
                ? 'bg-indigo-50 dark:bg-indigo-950/40 border-indigo-200 dark:border-indigo-900 text-indigo-900 dark:text-indigo-200'
                : 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-900 text-amber-900 dark:text-amber-200'
            }`}>
              <Lock className="w-5 h-5 shrink-0 mt-0.5" aria-hidden="true" />
              <div>
                <p className="font-semibold m-0">{course.termLockReason}</p>
                <p className="m-0 mt-1 text-xs opacity-80">
                  Yeni sınav açılamaz, not girilemez ve değiştirilemez. Bu dönemin sınav analizlerini ve raporlarını aşağıdan görüntüleyip indirebilirsiniz.
                </p>
              </div>
            </div>
          )}

          {/* Salt Okunur Denetim Bilgilendirme Bandı */}
          {course.isOwner === false && (
            <div className="mb-5 p-4 rounded-2xl bg-slate-100 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-200 flex items-center space-x-3 text-xs font-semibold shadow-sm animate-fade-in">
              <Info className="w-5 h-5 shrink-0 text-slate-500" />
              <span>Bu dersi denetleme yetkisiyle görüntülüyorsunuz. Sınav analiz raporları ve istatistikler görüntülenebilir, ancak not ve veri değişikliği yapılamaz.</span>
            </div>
          )}

          <div id="course-tour-step-1" className="bg-white dark:bg-gray-900 rounded-2xl p-6 shadow-sm border border-gray-200 dark:border-gray-800 flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div>
              <div className="flex items-center space-x-3 mb-1 flex-wrap gap-2">
                <span className="font-mono text-xs font-semibold tracking-wide px-2 py-1 rounded-md bg-gray-100 dark:bg-gray-800 text-gray-700 dark:text-gray-200">
                  {course.code}
                </span>
                {course.isOwner === false && (
                  <span className="inline-flex items-center space-x-1.5 px-3 py-1 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700 text-xs font-bold shadow-sm">
                    <Lock className="w-3.5 h-3.5 text-slate-500" />
                    <span>Denetim / İnceleme (Salt Okunur)</span>
                  </span>
                )}
                <span className="text-xs font-semibold text-gray-500 dark:text-gray-300">
                  {course.semester} · {course.academicYear} · {course.department}
                </span>
                {course.termStatus === 'Archived' && (
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-indigo-100 dark:bg-indigo-950 text-indigo-800 dark:text-indigo-300 text-[11px] font-bold">
                    <Lock className="w-3 h-3" aria-hidden="true" /> Arşiv
                  </span>
                )}
                {course.termStatus === 'Closed' && (
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-amber-100 dark:bg-amber-950 text-amber-800 dark:text-amber-300 text-[11px] font-bold">
                    <Lock className="w-3 h-3" aria-hidden="true" /> Kapalı dönem
                  </span>
                )}
              </div>
              <h1 className="mt-2 text-[26px] font-bold text-gray-900 dark:text-white tracking-tight m-0">
                {course.name}
              </h1>
              <p className="text-[13px] text-gray-500 dark:text-gray-400 mt-1.5">
                Sorumlu öğretim elemanı: <span className="text-gray-700 dark:text-gray-300 font-semibold">{course.instructorName}</span>
                {(course as any).assistantInstructorName && (
                  <span className="ml-3 inline-flex items-center px-2.5 py-0.5 rounded-full bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 text-xs font-bold">
                    Yardımcı Öğretim Elemanı: {(course as any).assistantInstructorName}
                  </span>
                )}
              </p>
            </div>

            {/* Öğrenme Kazanımları İpuçları */}
            <div className="bg-gray-50 dark:bg-white/[0.03] p-4 rounded-xl ring-1 ring-gray-200 dark:ring-white/10 md:max-w-sm w-full">
              <div className="text-xs font-bold text-gray-700 dark:text-gray-300 flex items-center space-x-1 mb-1.5">
                <Award className="w-3.5 h-3.5 text-brand-yellow" />
                <span>Öğrenme çıktıları ({course.learningOutcomes.length})</span>
              </div>
              <p className="text-xs text-gray-500 dark:text-gray-300 line-clamp-2">
                {course.learningOutcomes.map(lo => `${lo.code}: ${lo.description}`).join(' | ')}
              </p>
            </div>
          </div>

          {/* Yönerge Kuralı: Yardımcı Öğretim Elemanı (AssistantInstructor) Atama ve Yetki Paneli */}
          <div id="course-tour-step-2" className="mt-4 bg-white dark:bg-gray-900 rounded-2xl p-4 shadow-sm border border-gray-200 dark:border-gray-800 flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="flex items-start space-x-3">
              <div className="p-2.5 rounded-xl bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800">
                <Users className="w-4 h-4" />
              </div>
              <div>
                <h3 className="text-sm font-semibold text-gray-900 dark:text-white m-0">
                  Yardımcı öğretim elemanı
                </h3>
                <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5 m-0">
                  {termLocked
                    ? 'Yardımcı yetkisi atandığı ders ve dönem için geçerlidir; kapatılan veya arşivlenen dönemde atama değiştirilemez.'
                    : currentRole === 'AssistantInstructor' || (course as any).isAssistant
                    ? 'Bu derste yardımcı öğretim elemanısınız: sınav okutma, puanlama ve raporlama yapabilirsiniz; başka yardımcı atayamazsınız.'
                    : 'Atadığınız yardımcı; sınav okutma, puanlama ve analizde sizinle aynı yetkiye sahip olur. Atamalar denetim kaydına yazılır.'}
                </p>
                {assistantMessage && (
                  <p className="text-xs font-bold text-emerald-600 dark:text-emerald-400 mt-1 m-0">
                    ✓ {assistantMessage}
                  </p>
                )}
              </div>
            </div>

            {currentRole !== 'AssistantInstructor' && (course as any).canManageAssistants === true && !termLocked && (
              <div id="course-tour-assistant-controls" className="flex items-center gap-2 flex-shrink-0">
                <select
                  value={selectedAssistantId}
                  onChange={(e) => setSelectedAssistantId(e.target.value)}
                  className="px-3 py-2 rounded-xl border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 text-[13px] font-medium text-brand-dark dark:text-gray-100 focus:outline-none focus:border-brand-yellow focus:ring-4 focus:ring-brand-yellow/15 transition-shadow"
                >
                  <option value="">Öğretim elemanı seçin</option>
                  {availableAssistants.map(a => (
                    <option key={a.id} value={a.id}>
                      {a.fullName} ({a.role === 'AssistantInstructor' ? 'Yardımcı Öğr. Elemanı' : 'Öğr. Elemanı'})
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={assistantSaving || !selectedAssistantId}
                  onClick={() => handleAssignAssistant(false)}
                  className="whitespace-nowrap px-4 py-2 rounded-xl bg-brand-yellow hover:bg-brand-yellowHover disabled:opacity-50 disabled:cursor-not-allowed text-brand-dark font-semibold text-[13px] shadow-sm cursor-pointer transition-colors"
                >
                  {assistantSaving ? 'Kaydediliyor...' : 'Yardımcı Ata'}
                </button>
                {(course as any).assistantInstructorId && (
                  <button
                    type="button"
                    disabled={assistantSaving}
                    onClick={() => handleAssignAssistant(true)}
                    className="whitespace-nowrap px-3 py-2 rounded-xl bg-red-50 dark:bg-red-500/10 hover:bg-red-100 dark:hover:bg-red-500/20 text-red-700 dark:text-red-300 ring-1 ring-red-200 dark:ring-red-500/30 font-medium text-[13px] cursor-pointer transition-colors"
                  >
                    Yetkiyi Kaldır
                  </button>
                )}
              </div>
            )}
          </div>
        </div>

        {/* 4 Ana Sınav Değerlendirme Kartı (Sunum Slayt 7) */}
        <div id="course-tour-step-3" className="mb-10">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between mb-4 gap-2">
            <h2 className="text-lg font-bold text-gray-900 dark:text-gray-100 m-0 flex items-center space-x-2">
              <span>Sınav ve Değerlendirme Süreçleri</span>
            </h2>

            {/* Ön Koşul Durum Göstergesi */}
            {isResitAndTermLocked && (
              <span className="inline-flex items-center space-x-1.5 px-3 py-1 rounded-full bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-300 text-xs font-bold">
                <Lock className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                <span>Bütünleme & Dönem Değerlendirme için Vize ve Final zorunludur</span>
              </span>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
            
            {/* 1. Vize Kartı */}
            <div
              onClick={() => handleCardClick(1, 'Vize Sınavı')}
              className={`bg-white dark:bg-gray-900 rounded-2xl p-6 shadow-sm border-2 transition-all flex flex-col justify-between ${
                !canEdit
                  ? 'border-gray-200 dark:border-gray-800 cursor-not-allowed opacity-90'
                  : 'hover:shadow-xl border-transparent hover:border-brand-yellow cursor-pointer group'
              }`}
            >
              <div>
                <div className="w-12 h-12 rounded-xl bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 flex items-center justify-center font-bold mb-4 group-hover:scale-110 transition-transform">
                  <FileText className="w-6 h-6" />
                </div>
                <h3 className="text-lg font-semibold text-gray-900 dark:text-gray-100 m-0">Vize</h3>
                <p className="text-xs text-gray-500 dark:text-gray-300 mt-1">Ara Sınav Değerlendirmesi</p>
                <div className="mt-4 text-xs font-semibold text-amber-700 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/50 px-2.5 py-1 rounded-lg inline-block">
                  Ağırlık: %40
                </div>
              </div>

              <div className="mt-6 pt-4 border-t border-gray-100 dark:border-gray-800 flex items-center justify-between text-xs font-bold text-brand-dark dark:text-gray-200 group-hover:text-amber-800 dark:group-hover:text-amber-400">
                {!canEdit ? (
                  <span className="text-gray-400 dark:text-gray-500 flex items-center space-x-1 font-semibold">
                    <Lock className="w-3.5 h-3.5" />
                    <span>{readOnlyLabel}</span>
                  </span>
                ) : (
                  <>
                    <span>{hasMidterm ? 'Tekrar Değerlendir' : 'Değerlendirmeyi Başlat'}</span>
                    <ChevronRight className="w-4 h-4" />
                  </>
                )}
              </div>
            </div>

            {/* 2. Final Kartı */}
            <div
              onClick={() => handleCardClick(2, 'Final Sınavı')}
              className={`bg-white dark:bg-gray-900 rounded-2xl p-6 shadow-sm border-2 transition-all flex flex-col justify-between ${
                !canEdit
                  ? 'border-gray-200 dark:border-gray-800 cursor-not-allowed opacity-90'
                  : 'hover:shadow-xl border-transparent hover:border-brand-yellow cursor-pointer group'
              }`}
            >
              <div>
                <div className="w-12 h-12 rounded-xl bg-blue-100 dark:bg-blue-950/60 text-blue-800 dark:text-blue-300 flex items-center justify-center font-bold mb-4 group-hover:scale-110 transition-transform">
                  <FileText className="w-6 h-6" />
                </div>
                <h3 className="text-lg font-semibold text-gray-900 dark:text-gray-100 m-0">Final</h3>
                <p className="text-xs text-gray-500 dark:text-gray-300 mt-1">Dönem Sonu Genel Sınavı</p>
                <div className="mt-4 text-xs font-semibold text-blue-700 dark:text-blue-400 bg-blue-50 dark:bg-blue-950/50 px-2.5 py-1 rounded-lg inline-block">
                  Ağırlık: %60
                </div>
              </div>

              <div className="mt-6 pt-4 border-t border-gray-100 dark:border-gray-800 flex items-center justify-between text-xs font-bold text-brand-dark dark:text-gray-200 group-hover:text-amber-800 dark:group-hover:text-amber-400">
                {!canEdit ? (
                  <span className="text-gray-400 dark:text-gray-500 flex items-center space-x-1 font-semibold">
                    <Lock className="w-3.5 h-3.5" />
                    <span>{readOnlyLabel}</span>
                  </span>
                ) : (
                  <>
                    <span>{hasFinal ? 'Tekrar Değerlendir' : 'Değerlendirmeyi Başlat'}</span>
                    <ChevronRight className="w-4 h-4" />
                  </>
                )}
              </div>
            </div>

            {/* 3. Bütünleme Kartı */}
            <div
              onClick={() => handleCardClick(3, 'Bütünleme Sınavı')}
              className={`rounded-2xl p-6 border-2 transition-all flex flex-col justify-between relative overflow-hidden ${
                isResitAndTermLocked
                  ? 'bg-gray-50/80 dark:bg-gray-900/40 border-dashed border-gray-300 dark:border-gray-800 opacity-60 cursor-not-allowed select-none'
                  : !canEdit
                  ? 'bg-white dark:bg-gray-900 border-gray-200 dark:border-gray-800 cursor-not-allowed opacity-90'
                  : 'bg-white dark:bg-gray-900 shadow-sm hover:shadow-xl border-transparent hover:border-brand-yellow cursor-pointer group'
              }`}
            >
              {isResitAndTermLocked && (
                <div className="absolute top-3 right-3 p-1.5 bg-gray-200 dark:bg-gray-800 text-gray-500 rounded-lg">
                  <Lock className="w-4 h-4" />
                </div>
              )}

              <div>
                <div className={`w-12 h-12 rounded-xl flex items-center justify-center font-bold mb-4 ${
                  isResitAndTermLocked ? 'bg-gray-200 dark:bg-gray-800 text-gray-400' : 'bg-purple-100 dark:bg-purple-950/60 text-purple-800 dark:text-purple-300 group-hover:scale-110 transition-transform'
                }`}>
                  <FileText className="w-6 h-6" />
                </div>
                <h3 className="text-lg font-semibold text-gray-900 dark:text-gray-100 m-0">Bütünleme</h3>
                <p className="text-xs text-gray-500 dark:text-gray-300 mt-1">Telafi ve İkame Sınavı</p>
                <div className={`mt-4 text-xs font-semibold px-2.5 py-1 rounded-lg inline-block ${
                  isResitAndTermLocked ? 'bg-gray-200 dark:bg-gray-800 text-gray-500' : 'text-purple-700 dark:text-purple-400 bg-purple-50 dark:bg-purple-950/50'
                }`}>
                  Final Yerine Geçer
                </div>
              </div>

              <div className="mt-6 pt-4 border-t border-gray-200 dark:border-gray-800">
                {isResitAndTermLocked ? (
                  <div className="text-xs text-amber-900 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 p-2 rounded-lg border border-amber-200 dark:border-amber-800 font-medium leading-tight">
                    Bu sınavı girebilmek için önce Vize ve Final sınavlarının tamamlanması gerekmektedir.
                  </div>
                ) : !canEdit ? (
                  <div className="flex items-center space-x-1 text-xs text-gray-400 dark:text-gray-500 font-semibold">
                    <Lock className="w-3.5 h-3.5" />
                    <span>{readOnlyLabel}</span>
                  </div>
                ) : (
                  <div className="flex items-center justify-between text-xs font-bold text-brand-dark dark:text-gray-200 group-hover:text-amber-800 dark:group-hover:text-amber-400">
                    <span>Değerlendirmeyi Başlat</span>
                    <ChevronRight className="w-4 h-4" />
                  </div>
                )}
              </div>
            </div>

            {/* 4. Dönem Değerlendirme Kartı */}
            <div
              onClick={() => handleCardClick(4, 'Dönem Sonu Değerlendirme')}
              className={`rounded-2xl p-6 border-2 transition-all flex flex-col justify-between relative overflow-hidden ${
                isResitAndTermLocked
                  ? 'bg-gray-50/80 dark:bg-gray-900/40 border-dashed border-gray-300 dark:border-gray-800 opacity-60 cursor-not-allowed select-none'
                  : 'bg-white dark:bg-gray-900 shadow-sm hover:shadow-xl border-transparent hover:border-emerald-500 cursor-pointer group'
              }`}
            >
              {isResitAndTermLocked && (
                <div className="absolute top-3 right-3 p-1.5 bg-gray-200 dark:bg-gray-800 text-gray-500 rounded-lg">
                  <Lock className="w-4 h-4" />
                </div>
              )}

              <div>
                <div className={`w-12 h-12 rounded-xl flex items-center justify-center font-bold mb-4 ${
                  isResitAndTermLocked ? 'bg-gray-200 dark:bg-gray-800 text-gray-400' : 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 group-hover:scale-110 transition-transform'
                }`}>
                  <BarChart3 className="w-6 h-6" />
                </div>
                <h3 className="text-lg font-semibold text-gray-900 dark:text-gray-100 m-0">Dönem Değerlendirme</h3>
                <p className="text-xs text-gray-500 dark:text-gray-300 mt-1">Bağıl Değerlendirme & Çan Eğrisi</p>
                <div className={`mt-4 text-xs font-semibold px-2.5 py-1 rounded-lg inline-block ${
                  isResitAndTermLocked ? 'bg-gray-200 dark:bg-gray-800 text-gray-500' : 'text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/50'
                }`}>
                  Harf Notu Hesaplama
                </div>
              </div>

              <div className="mt-6 pt-4 border-t border-gray-200 dark:border-gray-800">
                {isResitAndTermLocked ? (
                  <div className="text-xs text-amber-900 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 p-2 rounded-lg border border-amber-200 dark:border-amber-800 font-medium leading-tight">
                    Dönem raporu için önce Vize ve Final sınavlarının girilmesi gerekmektedir.
                  </div>
                ) : (
                  <div className="flex items-center justify-between text-xs font-bold text-emerald-800 dark:text-emerald-400">
                    <span>Sonuçları Gör</span>
                    <ChevronRight className="w-4 h-4" />
                  </div>
                )}
              </div>
            </div>

          </div>

          {/* Yönerge Bölüm 3.2: Proje, Ödev, Uygulama ve Kısa Sınav (Quiz) Ek Değerlendirme Bileşenleri */}
          {canEdit && (
            <div id="course-tour-extra-components" className="mt-4 p-4 rounded-2xl bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h4 className="text-xs font-bold text-brand-dark dark:text-white m-0">
                  Ek değerlendirme bileşenleri
                </h4>
                <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5 m-0">
                  Proje, ödev, uygulama veya quiz'i burada değerlendirin; sonra vize/final sihirbazının 4. adımında "Sınav + ek bileşenler"i seçip ağırlığını verin (örn. vize %60 + proje %20 + quiz %20). Notlar oradan tek tıkla bağlanır. Notları zaten elinizdeyse burada değerlendirmeden doğrudan 4. adımda da girebilirsiniz.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {/* Numaralar backend ExamType ile aynıdır: 6 Proje, 7 Ödev, 8 Uygulama, 5 Kısa Sınav */}
                {[
                  { type: 6, label: 'Proje' },
                  { type: 7, label: 'Ödev' },
                  { type: 8, label: 'Uygulama' },
                  { type: 5, label: 'Kısa Sınav (Quiz)' }
                ].map(c => (
                  <button
                    key={c.type}
                    type="button"
                    onClick={() => handleCardClick(c.type, c.label)}
                    className={`px-3.5 py-2 rounded-xl font-bold text-xs cursor-pointer transition-colors border ${
                      c.type === 5
                        ? 'bg-indigo-100 dark:bg-indigo-950 text-indigo-900 dark:text-indigo-300 border-indigo-300 dark:border-indigo-800 hover:bg-indigo-200'
                        : 'bg-amber-100 dark:bg-amber-950 text-amber-900 dark:text-amber-300 border-amber-300 dark:border-amber-800 hover:bg-amber-200'
                    }`}
                  >
                    + {c.label}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Yapılmış Olan Sınavlar Listesi */}
        {course.exams && course.exams.length > 0 && (
          <div id="course-tour-step-4" className="bg-white dark:bg-gray-900 rounded-2xl p-6 shadow-sm border border-gray-200 dark:border-gray-800">
            <h3 className="text-base font-bold text-gray-900 dark:text-gray-100 mb-4 flex items-center space-x-2">
              <CheckCircle className="w-5 h-5 text-emerald-500" />
              <span>Tamamlanan Değerlendirmeler</span>
            </h3>

            <div className="divide-y divide-gray-100 dark:divide-gray-800">
              {course.exams.map((exam) => (
                <div key={exam.id} className="py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <h4 className="text-sm font-bold text-brand-dark dark:text-gray-100 m-0">{exam.title}</h4>
                    <div className="flex items-center space-x-3 text-xs text-gray-500 dark:text-gray-300 mt-1">
                      <span className="flex items-center space-x-1">
                        <Clock className="w-3.5 h-3.5 text-gray-400" />
                        <span>{new Date(exam.examDate).toLocaleDateString('tr-TR')}</span>
                      </span>
                      <span>•</span>
                      <span className="flex items-center space-x-1">
                        <Users className="w-3.5 h-3.5 text-gray-400" />
                        <span>{exam.evaluatedStudentsCount} Öğrenci</span>
                      </span>
                      {exam.averageScore && (
                        <>
                          <span>•</span>
                          <span className="font-bold text-emerald-700 dark:text-emerald-400">Ortalama: {exam.averageScore}</span>
                        </>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center space-x-2">
                    <Link
                      to={`/analysis/${exam.id}`}
                      className="px-3.5 py-2 rounded-xl bg-gray-100 hover:bg-gray-200 dark:bg-gray-800 dark:hover:bg-gray-700 text-brand-dark dark:text-gray-100 text-xs font-bold transition-all flex items-center space-x-1.5 no-underline shadow-sm"
                    >
                      <BarChart3 className="w-4 h-4 text-brand-yellow" />
                      <span>Analiz Raporu</span>
                    </Link>

                    <button
                      type="button"
                      onClick={() => downloadAuthenticatedFile(`/api/analysis/${exam.id}/export-excel`, `Sinav_${exam.id}_Analiz.xlsx`)
                        .catch(err => toast.error(getApiErrorMessage(err, 'Excel raporu indirilemedi.')))}
                      className="px-3.5 py-2 rounded-xl bg-brand-yellow hover:bg-brand-yellowHover text-brand-dark text-xs font-bold transition-all shadow-sm flex items-center space-x-1.5 no-underline cursor-pointer"
                    >
                      <FileText className="w-4 h-4" />
                      <span>Excel İndir</span>
                    </button>

                    {canEdit && (
                      <button
                        type="button"
                        onClick={() => handleDeleteExam(exam.id, exam.title)}
                        title="Sınavı Sil"
                        className="p-2 rounded-xl border border-gray-200 dark:border-gray-700 hover:bg-red-50 dark:hover:bg-red-950/40 text-red-500 hover:text-red-600 transition-all cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </main>

      {/* Sınav Formatı Seçim Modalı (Yönerge Bölüm 3.2: Çoktan Seçmeli, Açık Uçlu, Karma ve Bileşen Seçimi) */}
      {showFormatModal && selectedExamType && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
          <div className="bg-white dark:bg-gray-900 rounded-3xl max-w-2xl w-full p-6 shadow-2xl border border-gray-200 dark:border-gray-800 animate-in fade-in">
            <div className="flex items-center justify-between pb-4 border-b border-gray-100 dark:border-gray-800 mb-4">
              <div>
                <h3 className="text-lg font-bold text-brand-dark dark:text-white m-0">{selectedExamType.name} Değerlendirmesi</h3>
                <p className="text-xs text-gray-500 dark:text-gray-300 mt-0.5">Yönerge Bölüm 3.2 uyarınca uygulamak istediğiniz sınav formatını seçiniz.</p>
              </div>
              <button
                onClick={() => setShowFormatModal(false)}
                className="text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 p-1 rounded-lg cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 my-6">
              
              {/* 1. Çoktan Seçmeli Kartı */}
              <div
                onClick={() => handleProceedWizard('multiple-choice')}
                className="p-5 rounded-2xl border-2 border-amber-200 dark:border-amber-800/80 bg-amber-50/50 dark:bg-amber-950/20 hover:bg-amber-100/50 dark:hover:bg-amber-950/40 hover:border-brand-yellow transition-all cursor-pointer flex flex-col justify-between group"
              >
                <div>
                  <div className="w-10 h-10 rounded-xl bg-brand-yellow text-brand-dark flex items-center justify-center font-bold mb-3 shadow-sm transition-transform">
                    <CheckCircle className="w-5 h-5" />
                  </div>
                  <h4 className="text-sm font-bold text-brand-dark dark:text-white m-0">Çoktan Seçmeli</h4>
                  <p className="text-xs text-gray-600 dark:text-gray-300 mt-1">
                    Optik form (.txt / .docx) ile otomatik puanlama, madde güçlük (p), ayırt edicilik (r) ve kazanım analizi.
                  </p>
                </div>
                <div className="mt-4 pt-3 border-t border-amber-200/60 dark:border-amber-800/60 text-xs font-bold text-amber-900 dark:text-amber-300 flex items-center justify-between">
                  <span>Optik Sihirbaz</span>
                  <ChevronRight className="w-4 h-4" />
                </div>
              </div>

              {/* 2. Açık Uçlu (Klasik) Kartı */}
              <div
                onClick={() => handleProceedWizard('open-ended')}
                className="p-5 rounded-2xl border-2 border-indigo-200 dark:border-indigo-800 bg-indigo-50/40 dark:bg-indigo-950/20 hover:bg-indigo-100/50 dark:hover:bg-indigo-950/40 hover:border-indigo-500 transition-all cursor-pointer flex flex-col justify-between group"
              >
                <div>
                  <div className="w-10 h-10 rounded-xl bg-indigo-600 text-white flex items-center justify-center font-bold mb-3 shadow-sm transition-transform">
                    <FileText className="w-5 h-5" />
                  </div>
                  <h4 className="text-sm font-bold text-brand-dark dark:text-white m-0">Açık Uçlu (Klasik)</h4>
                  <p className="text-xs text-gray-600 dark:text-gray-300 mt-1">
                    Öğrenci bazında soru soru klasik puan girişi, rubrik değerlendirme ve ÖÇ başarı analizi.
                  </p>
                </div>
                <div className="mt-4 pt-3 border-t border-indigo-200 dark:border-indigo-800 text-xs font-bold text-indigo-800 dark:text-indigo-300 flex items-center justify-between">
                  <span>Soru Bazlı Puanlama</span>
                  <ChevronRight className="w-4 h-4" />
                </div>
              </div>

              {/* 3. Karma (Çoktan Seçmeli + Açık Uçlu) Kartı */}
              <div
                onClick={() => handleProceedWizard('hybrid')}
                className="p-5 rounded-2xl border-2 border-emerald-200 dark:border-emerald-800 bg-emerald-50/40 dark:bg-emerald-950/20 hover:bg-emerald-100/50 dark:hover:bg-emerald-950/40 hover:border-emerald-500 transition-all cursor-pointer flex flex-col justify-between group"
              >
                <div>
                  <div className="w-10 h-10 rounded-xl bg-emerald-600 text-white flex items-center justify-center font-bold mb-3 shadow-sm transition-transform">
                    <Award className="w-5 h-5" />
                  </div>
                  <h4 className="text-sm font-bold text-brand-dark dark:text-white m-0">Karma (Hibrit) Sınav</h4>
                  <p className="text-xs text-gray-600 dark:text-gray-300 mt-1">
                    Çoktan seçmeli optik sorular ile açık uçlu klasik/proje sorularının tek sınavda birleşik değerlendirmesi.
                  </p>
                </div>
                <div className="mt-4 pt-3 border-t border-emerald-200 dark:border-emerald-800 text-xs font-bold text-emerald-800 dark:text-emerald-300 flex items-center justify-between">
                  <span>Karma Sihirbaz</span>
                  <ChevronRight className="w-4 h-4" />
                </div>
              </div>

            </div>

            <div className="flex justify-end">
              <button
                onClick={() => setShowFormatModal(false)}
                className="px-4 py-2 rounded-xl text-xs font-medium text-gray-600 dark:text-gray-300 bg-gray-100 dark:bg-gray-800 hover:bg-gray-200 dark:hover:bg-gray-700 transition-colors cursor-pointer"
              >
                Vazgeç
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
};
