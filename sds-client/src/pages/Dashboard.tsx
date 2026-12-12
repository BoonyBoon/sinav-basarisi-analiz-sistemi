import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { Header } from '../components/Header';
import { BookOpen, Calendar, ChevronRight, Layers, ScanLine, Sparkles, FileBarChart2, Users, Eye, Lock, Archive } from 'lucide-react';
import type { Course } from '../types';
import { apiClient } from '../api/client';
import { triggerContextualTour } from '../components/GuidedTour';

export const Dashboard: React.FC = () => {
  const navigate = useNavigate();
  const [academicYear, setAcademicYear] = useState('2026-2027');
  const [courses, setCourses] = useState<Course[]>([]);
  const [loading, setLoading] = useState(true);

  // Aktif oturum açmış kullanıcı bilgisi (Herkes yalnızca kendi yetkili olduğu dersleri görür)
  let currentUserId: number | null = null;
  try {
    const stored = localStorage.getItem('sds_user');
    if (stored) {
      const parsed = JSON.parse(stored);
      if (parsed.id) currentUserId = Number(parsed.id);
    }
  } catch {}

  const fetchCourses = async () => {
    setLoading(true);
    try {
      const res = await apiClient.get<Course[]>('/api/courses', {
        params: academicYear !== 'all' ? { academicYear } : undefined
      });
      // Yönerge Kuralı (Rol & Ders Erişim İzolasyonu):
      // Dekan, Bölüm Başkanı, Öğretim Elemanı veya Yardımcı Öğretim Elemanı fark etmeksizin
      // Ana Sayfa'da yalnızca kullanıcının sorumlu veya yardımcı öğretim elemanı olarak atandığı dersler listelenir.
      const ownCourses = (res.data || []).filter((c: any) =>
        currentUserId !== null && (
          Number(c.instructorId) === Number(currentUserId) ||
          Number(c.assistantInstructorId) === Number(currentUserId) ||
          c.isAssistant === true
        )
      );
      setCourses(ownCourses);
    } catch {
      // Hata veya bağlantı kesintisinde boş liste döner
      setCourses([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchCourses();
  }, [academicYear]);

  useEffect(() => {
    const timer = setTimeout(() => {
      triggerContextualTour('dashboard');
    }, 450);
    return () => clearTimeout(timer);
  }, []);

  const firstName = (() => {
    try {
      const u = JSON.parse(localStorage.getItem('sds_user') || '{}');
      const title = u.title ? `${u.title} ` : '';
      return u.fullName ? `${title}${u.fullName}` : '';
    } catch {
      return '';
    }
  })();

  const steps = [
    {
      id: 'sds-tour-step-2',
      icon: ScanLine,
      tone: 'bg-amber-100 text-amber-700 dark:bg-brand-yellow/10 dark:text-brand-yellow',
      title: 'Sınav oluştur ve eşleştir',
      text: 'Optik (.txt), öğrenci listesi (.xlsx) ve soru kâğıdını yükleyin; kitapçık ve şüpheli kayıtları doğrulayın.',
    },
    {
      id: 'sds-tour-step-3',
      icon: Sparkles,
      tone: 'bg-indigo-100 text-indigo-700 dark:bg-indigo-500/10 dark:text-indigo-300',
      title: 'Öğrenme çıktısı analizi',
      text: 'Yapay zekâ soruları Bologna öğrenme çıktılarıyla eşleştirmeyi önerir; onay sizdedir.',
    },
    {
      id: 'sds-tour-step-4',
      icon: FileBarChart2,
      tone: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300',
      title: 'Rapor, denetim izi ve arşiv',
      text: 'Gerekçeli not değişiklikleri, dondurulmuş dönem arşivi ve MÜDEK raporları.',
    },
  ];

  const currentCourses = courses.filter(c => c.termStatus !== 'Archived');
  const archivedCourses = courses.filter(c => c.termStatus === 'Archived');

  const renderCourseCard = (course: Course, courseIdx: number) => {
                const isAssistantCourse =
                  course.isAssistant === true ||
                  (currentUserId !== null &&
                    Number(course.assistantInstructorId) === Number(currentUserId) &&
                    Number(course.instructorId) !== Number(currentUserId));

                return (
                  <button
                    type="button"
                    key={course.id}
                    id={courseIdx === 0 ? 'dashboard-tour-first-course' : undefined}
                    onClick={() => navigate(`/course/${course.id}`)}
                    className="text-left bg-white dark:bg-gray-900 rounded-2xl p-6 ring-1 ring-gray-200 dark:ring-white/10 shadow-sm hover:shadow-lg hover:ring-brand-yellow/60 dark:hover:ring-brand-yellow/40 hover:-translate-y-0.5 transition-all cursor-pointer flex flex-col justify-between group relative overflow-hidden"
                  >
                    <div className={`absolute inset-y-0 left-0 w-1 ${isAssistantCourse ? 'bg-indigo-500' : 'bg-brand-yellow'}`} />

                    <div className="w-full">
                      <div className="flex items-center justify-between gap-2 mb-3">
                        <span className="font-mono text-xs font-semibold tracking-wide px-2 py-1 rounded-md bg-gray-100 dark:bg-gray-800 text-gray-700 dark:text-gray-200">
                          {course.code}
                        </span>
                        <span className="text-xs text-gray-500 dark:text-gray-400 text-right">
                          {course.semester} · {course.academicYear}
                        </span>
                      </div>

                      <h3 className="text-[17px] font-semibold leading-snug text-gray-900 dark:text-gray-100 group-hover:text-amber-700 dark:group-hover:text-brand-yellow transition-colors line-clamp-2 m-0">
                        {course.name}
                      </h3>
                      <p className="text-[13px] text-gray-500 dark:text-gray-400 mt-1 line-clamp-1 m-0">
                        {course.department}
                        {course.instructorName && (isAssistantCourse || course.isOwner === false) ? ` · Sorumlu: ${course.instructorName}` : ''}
                      </p>

                      {course.termStatus && course.termStatus !== 'Active' && (
                        <div className="mt-3">
                          <span className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-xs font-medium ring-1 ${
                            course.termStatus === 'Archived'
                              ? 'bg-indigo-50 dark:bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 ring-indigo-200 dark:ring-indigo-500/20'
                              : 'bg-amber-50 dark:bg-amber-500/10 text-amber-800 dark:text-amber-300 ring-amber-200 dark:ring-amber-500/20'
                          }`}>
                            <Lock className="w-3.5 h-3.5" aria-hidden="true" />
                            {course.termStatus === 'Archived' ? 'Arşivlenmiş dönem · salt okunur' : 'Kapalı dönem · not girişi kapalı'}
                          </span>
                        </div>
                      )}

                      {(isAssistantCourse || (course.isOwner === false && !isAssistantCourse)) && (
                        <div className="mt-3">
                          {isAssistantCourse ? (
                            <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-indigo-50 dark:bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 ring-1 ring-indigo-200 dark:ring-indigo-500/20 text-xs font-medium">
                              <Users className="w-3.5 h-3.5" /> Yardımcı öğretim elemanı
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 text-xs font-medium">
                              <Eye className="w-3.5 h-3.5" /> Salt okunur inceleme
                            </span>
                          )}
                        </div>
                      )}
                    </div>

                    <div className="w-full mt-6 pt-4 border-t border-gray-100 dark:border-gray-800 flex items-center justify-between text-[13px] text-gray-500 dark:text-gray-400">
                      <span className="inline-flex items-center gap-1.5">
                        <Layers className="w-4 h-4" />
                        {course.examCount} kayıtlı sınav
                      </span>
                      <span className="inline-flex items-center font-semibold text-amber-700 dark:text-brand-yellow">
                        Aç
                        <ChevronRight className="w-4 h-4 ml-0.5 transition-transform group-hover:translate-x-0.5" />
                      </span>
                    </div>
                  </button>
                );
  };

  return (
    <div className="min-h-screen bg-brand-bg dark:bg-[#070a12] text-brand-dark dark:text-gray-100 flex flex-col font-sans transition-colors">
      <Header />

      <main data-tour-context="dashboard" className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-10">

        {/* Karşılama ve dönem seçimi */}
        <div
          id="sds-tour-step-1"
          className="mb-8 flex flex-col sm:flex-row sm:items-end justify-between gap-4"
        >
          <div>
            {firstName && (
              <p className="text-sm font-medium text-amber-700 dark:text-brand-yellow m-0">Hoş geldiniz, {firstName}</p>
            )}
            <h1 className="mt-1 text-[28px] font-bold tracking-tight text-gray-900 dark:text-white m-0">
              Derslerim
            </h1>
            <p className="text-sm text-gray-500 dark:text-gray-400 mt-1.5 max-w-2xl m-0">
              Sorumlu veya yardımcı öğretim elemanı olarak atandığınız dersler ve değerlendirme süreçleri.
            </p>
          </div>

          <div id="dashboard-tour-term-select" className="flex-shrink-0">
            <label htmlFor="year-select" className="sr-only">Akademik yıl</label>
            <div className="relative flex items-center gap-2 h-10 pl-3 pr-2 rounded-xl bg-white dark:bg-gray-900 ring-1 ring-gray-200 dark:ring-white/10 shadow-sm text-sm focus-within:ring-2 focus-within:ring-brand-yellow">
              <Calendar className="w-4 h-4 text-gray-400 flex-shrink-0" />
              <select
                id="year-select"
                value={academicYear}
                onChange={(e) => setAcademicYear(e.target.value)}
                className="bg-transparent font-medium text-gray-900 dark:text-gray-100 focus:outline-none cursor-pointer text-sm pr-1"
              >
                <option value="2026-2027" className="dark:bg-gray-900">2026-2027 Akademik Yılı</option>
                <option value="2025-2026" className="dark:bg-gray-900">2025-2026 Akademik Yılı</option>
                <option value="all" className="dark:bg-gray-900">Tüm Yıllar</option>
              </select>
            </div>
          </div>
        </div>

        {/* Süreç özeti (tur hedefleri) */}
        <div id="dashboard-tour-summary-cards" className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-10">
          {steps.map(({ id, icon: Icon, tone, title, text }, idx) => (
            <div
              key={id}
              id={id}
              className="relative bg-white dark:bg-gray-900 rounded-2xl p-5 ring-1 ring-gray-200 dark:ring-white/10 shadow-sm flex items-start gap-4"
            >
              <div className={`w-10 h-10 rounded-xl flex items-center justify-center flex-shrink-0 ${tone}`}>
                <Icon className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-gray-400 dark:text-gray-500 m-0">Adım {idx + 1}</p>
                <h3 className="text-sm font-semibold text-gray-900 dark:text-white m-0 mt-0.5">{title}</h3>
                <p className="text-[13px] text-gray-500 dark:text-gray-400 mt-1 m-0 leading-relaxed">{text}</p>
              </div>
            </div>
          ))}
        </div>

        {/* Ders kartları */}
        <div id="dashboard-courses-grid">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-base font-semibold text-gray-900 dark:text-white m-0">
              Güncel dönem dersleri {!loading && currentCourses.length > 0 && <span className="ml-1 text-gray-400 font-normal">({currentCourses.length})</span>}
            </h2>
          </div>

          {loading ? (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5" aria-busy="true" aria-label="Dersler yükleniyor">
              {[0, 1, 2].map(k => (
                <div key={k} className="h-44 rounded-2xl bg-white dark:bg-gray-900 ring-1 ring-gray-200 dark:ring-white/10 p-6 animate-pulse">
                  <div className="h-5 w-20 rounded-md bg-gray-200 dark:bg-gray-800" />
                  <div className="mt-4 h-5 w-3/4 rounded-md bg-gray-200 dark:bg-gray-800" />
                  <div className="mt-2 h-4 w-1/2 rounded-md bg-gray-100 dark:bg-gray-800/70" />
                </div>
              ))}
            </div>
          ) : currentCourses.length === 0 ? (
            <div className="bg-white dark:bg-gray-900 rounded-2xl px-6 py-14 text-center ring-1 ring-gray-200 dark:ring-white/10">
              <div className="w-14 h-14 mx-auto mb-4 rounded-2xl bg-gray-100 dark:bg-gray-800 flex items-center justify-center">
                <BookOpen className="w-6 h-6 text-gray-400" />
              </div>
              <h3 className="text-base font-semibold text-gray-800 dark:text-gray-100 m-0">
                Bu dönemde size atanmış ders yok
              </h3>
              <p className="text-sm text-gray-500 dark:text-gray-400 mt-2 max-w-lg mx-auto leading-relaxed">
                Dersler Bologna Bilgi Paketi'nden aktarılır; sorumlu ve yardımcı öğretim elemanı atamalarını bölüm başkanlığı yapar.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
              {currentCourses.map((course, idx) => renderCourseCard(course, idx))}
            </div>
          )}

          {/* Arşivlenmiş dönemlerin dersleri (Yönerge 1 ve 7: geçmiş dönemlerin arşivlenmesi ve karşılaştırılması) */}
          {!loading && archivedCourses.length > 0 && (
            <section aria-labelledby="archived-courses-heading" className="mt-10">
              <div className="flex items-center gap-2 mb-1">
                <Archive className="w-4 h-4 text-indigo-500" aria-hidden="true" />
                <h2 id="archived-courses-heading" className="text-base font-semibold text-gray-900 dark:text-white m-0">
                  Arşivlenmiş dönemler <span className="ml-1 text-gray-400 font-normal">({archivedCourses.length})</span>
                </h2>
              </div>
              <p className="text-[13px] text-gray-500 dark:text-gray-400 m-0 mb-4">
                Dekanlığın arşivlediği dönemlerdeki dersleriniz. Sınav analizlerini ve raporları görüntüleyip indirebilirsiniz; yeni sınav ve not değişikliği yapılamaz.
              </p>
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
                {archivedCourses.map((course, idx) => renderCourseCard(course, currentCourses.length + idx))}
              </div>
            </section>
          )}
        </div>
      </main>
    </div>
  );
};
