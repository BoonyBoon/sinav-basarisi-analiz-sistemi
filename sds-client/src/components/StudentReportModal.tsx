import React, { useRef } from 'react';
import {
  X, Printer, Award, CheckCircle2, XCircle,
  MinusCircle, BarChart3, TrendingUp, TrendingDown,
  User, BookOpen
} from 'lucide-react';
import { getLetterGrade, getGradeDescription, getGradeCoefficient } from '../utils/grade';
import type { EvaluationResult, EvaluatedQuestion, GradeComponent } from '../types';

/** Karnede gösterilecek bir ÖÇ: ölçtüğü sorular ve her sorunun puanından bu ÖÇ'ye düşen pay (%). */
export interface StudentReportOutcome {
  code: string;
  description: string;
  questions: Array<{ questionNumber: number; weightPercentage: number }>;
}

interface StudentReportModalProps {
  isOpen: boolean;
  onClose: () => void;
  student: EvaluationResult | null;
  allStudents?: EvaluationResult[];
  examTitle?: string;
  courseName?: string;
  totalQuestions?: number;
  classAverage?: number;
  /** Sınavın gerçek ÖÇ eşleştirmesi; boşsa karnede ÖÇ bölümü bilgi notu gösterir. */
  outcomes?: StudentReportOutcome[];
  /** Sınav notunun projeden gelen yüzdesi (0 = yalnızca sınav). */
  projectWeight?: number;
  /** Ek bileşenler (Proje %20, Quiz %10...). */
  components?: GradeComponent[];
}

export const StudentReportModal: React.FC<StudentReportModalProps> = ({
  isOpen,
  onClose,
  student,
  allStudents = [],
  examTitle = 'Sınav Değerlendirmesi',
  courseName = 'BIL301 Sistem Analizi ve Tasarımı',
  totalQuestions = 20,
  classAverage,
  outcomes = [],
  projectWeight = 0,
  components = []
}) => {
  const printRef = useRef<HTMLDivElement>(null);

  if (!isOpen || !student) return null;

  // Sınava girmedi kontrolü
  const isAbsent = student.finalScore === -1 || student.isEnabled === false;

  // Sınıf sıralaması hesaplama (Sadece giren öğrenciler arasında)
  const sortedStudents = [...allStudents].filter(s => s.finalScore >= 0 && s.isEnabled !== false).sort((a, b) => b.finalScore - a.finalScore);
  const studentRank = isAbsent ? null : (sortedStudents.findIndex(s => s.studentNo === student.studentNo) + 1 || 1);
  const totalStudentsCount = sortedStudents.length || 1;
  const rankPercentile = studentRank ? Math.max(1, Math.round((studentRank / totalStudentsCount) * 100)) : null;

  // Ortalama hesaplama (girmeyenler hariç)
  const attendedStudents = allStudents.filter(s => s.finalScore >= 0 && s.isEnabled !== false);
  const computedAverage = classAverage ?? (
    attendedStudents.length > 0
      ? Math.round((attendedStudents.reduce((acc, s) => acc + s.finalScore, 0) / attendedStudents.length) * 10) / 10
      : 70
  );
  const scoreDiff = isAbsent ? 0 : Math.round((student.finalScore - computedAverage) * 10) / 10;

  // Soru sonuçları yalnızca gerçek veriden gelir (uydurma cevap üretilmez)
  const questionResults: EvaluatedQuestion[] = student.questionResults ?? [];

  // ÖÇ başarısı = ÖÇ'nün sorularından kazanılan puan payı / alınabilecek puan payı (sınav analizindeki yöntemle aynı)
  const defaultMax = totalQuestions > 0 ? 100 / totalQuestions : 0;
  const outcomeStats = outcomes
    .filter(lo => lo.questions.length > 0)
    .map(lo => {
      let earned = 0;
      let possible = 0;
      let correctCount = 0;
      const qNums: number[] = [];
      lo.questions.forEach(({ questionNumber, weightPercentage }) => {
        const q = questionResults.find(r => r.questionNumber === questionNumber);
        if (!q || q.isCancelled) return;
        const w = (weightPercentage || 100) / 100;
        const max = q.maxScore || defaultMax; // API eski kayıtlarda 0 gönderebiliyor
        earned += (q.earnedScore || 0) * w;
        possible += max * w;
        if (q.isCorrect) correctCount++;
        qNums.push(questionNumber);
      });
      const percentage = possible > 0 ? Math.round((earned / possible) * 100) : 0;
      return { ...lo, questionCount: qNums.length, correctCount, percentage, qNums: qNums.sort((a, b) => a - b) };
    });

  const handlePrint = () => {
    window.print();
  };

  // Bonus = nihai not − (sınav [+ proje] katkısı)
  const examPart = projectWeight > 0 ? student.rawScore * (100 - projectWeight) / 100 + (student.projectScore ?? 0) * projectWeight / 100 : student.rawScore;
  const bonusPoints = isAbsent ? 0 : Math.max(0, Math.round((student.finalScore - examPart) * 100) / 100);
  const accurateGrade = isAbsent ? 'G' : getLetterGrade(student.finalScore);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 overflow-y-auto">
      {/* Yazdırma ve Ekran Kutusu */}
      <div
        ref={printRef}
        className="bg-white dark:bg-gray-900 rounded-3xl max-w-4xl w-full max-h-[92vh] overflow-y-auto shadow-2xl border border-gray-200 dark:border-gray-800 text-brand-dark dark:text-gray-100 flex flex-col font-sans print:max-h-none print:shadow-none print:border-none print:rounded-none print:p-0 print:bg-white print:text-black"
      >

        {/* Üst Modal Başlık ve Yazdır Barı */}
        <div className="sticky top-0 z-10 bg-white/95 dark:bg-gray-900/95 backdrop-blur-md px-6 py-4 border-b border-gray-200 dark:border-gray-800 flex items-center justify-between print:hidden">
          <div className="flex items-center space-x-2">
            <Award className="w-5 h-5 text-brand-yellow" />
            <h3 className="text-base font-bold text-brand-dark dark:text-gray-100 m-0">Bireysel Öğrenci Sınav Karnesi</h3>
          </div>

          <div className="flex items-center space-x-2">
            <button
              type="button"
              onClick={handlePrint}
              className="px-4 py-2 rounded-xl bg-brand-yellow hover:bg-brand-yellowHover text-brand-dark font-bold text-xs flex items-center space-x-1.5 shadow-sm transition-all cursor-pointer"
            >
              <Printer className="w-4 h-4" />
              <span>Yazdır / PDF</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-xl text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Karne İçeriği */}
        <div className="p-6 sm:p-8 space-y-6">

          {/* Selçuk Üniversitesi Kurumsal Başlık (Baskı formatı) */}
          <div className="border-b-2 border-brand-yellow pb-4 text-center">
            <div className="text-xs font-bold tracking-widest text-amber-700 dark:text-amber-400 uppercase">
              T.C. SELÇUK ÜNİVERSİTESİ
            </div>
            <h1 className="text-xl sm:text-2xl font-bold text-brand-dark dark:text-gray-100 tracking-tight mt-1 mb-1">
              BİREYSEL SINAV SONUÇ BELGESİ VE BAŞARI KARNESİ
            </h1>
            <p className="text-xs text-gray-500 dark:text-gray-300 m-0">
              {courseName} • {examTitle}
            </p>
          </div>

          {/* Öğrenci Bilgileri ve Puan Özet Kartı */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">

            {/* Öğrenci Kimlik Kartı */}
            <div className="bg-gradient-to-br from-amber-50 to-orange-50 dark:from-gray-800 dark:to-gray-800/80 p-5 rounded-2xl border border-amber-200/80 dark:border-gray-700 flex flex-col justify-between">
              <div>
                <div className="flex items-center space-x-2 text-xs font-bold text-amber-900 dark:text-amber-400 mb-2">
                  <User className="w-4 h-4 text-brand-yellow" />
                  <span>ÖĞRENCİ BİLGİLERİ</span>
                </div>
                <div className="text-lg font-bold text-brand-dark dark:text-gray-100">{student.studentFullName}</div>
                <div className="text-xs font-bold text-gray-600 dark:text-gray-300 mt-0.5">No: <span className="font-mono text-brand-dark dark:text-gray-200">{student.studentNo}</span></div>
                <div className="text-xs font-semibold text-gray-500 dark:text-gray-300 mt-1">
                  Kitapçık Türü: <span className="px-2 py-0.5 bg-white dark:bg-gray-700 border border-amber-300 dark:border-gray-600 rounded font-bold text-brand-dark dark:text-gray-100">{isAbsent ? '-' : student.bookletType}</span>
                </div>
              </div>

              <div className="mt-4 pt-3 border-t border-amber-200/60 dark:border-gray-700 flex items-center justify-between text-xs">
                <span className="text-gray-600 dark:text-gray-300 font-semibold">Sınıf Sıralaması:</span>
                <span className="font-bold text-brand-dark dark:text-gray-100 bg-white dark:bg-gray-700 px-2.5 py-1 rounded-lg border border-amber-300 dark:border-gray-600">
                  {isAbsent ? 'Sıralama Dışı (Devamsız)' : `#${studentRank} / ${totalStudentsCount} (İlk %${rankPercentile})`}
                </span>
              </div>
            </div>

            {/* Not ve Puan Durumu */}
            <div className="bg-gradient-to-br from-blue-50 to-indigo-50 dark:from-gray-800 dark:to-gray-800/80 p-5 rounded-2xl border border-blue-200/80 dark:border-gray-700 flex flex-col justify-between">
              <div>
                <div className="flex items-center space-x-2 text-xs font-bold text-blue-900 dark:text-blue-400 mb-2">
                  <Award className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                  <span>DEĞERLENDİRME SONUCU</span>
                </div>
                <div className="flex items-baseline space-x-3">
                  {isAbsent ? (
                    <span className="text-3xl font-bold text-red-500">-1</span>
                  ) : (
                    <>
                      <span className="text-3xl font-bold text-brand-dark dark:text-gray-100">{student.finalScore}</span>
                      <span className="text-xs font-bold text-gray-500 dark:text-gray-300">/ 100 Puan</span>
                    </>
                  )}
                  <span
                    title={`${getGradeDescription(accurateGrade)} (Katsayı: ${getGradeCoefficient(accurateGrade).toFixed(2)})`}
                    className={`px-2.5 py-1 rounded-lg font-bold text-xs shadow-sm ${isAbsent ? 'bg-red-100 dark:bg-red-950 text-red-700 dark:text-red-300 border border-red-300 dark:border-red-800' : 'bg-blue-600 text-white'}`}
                  >
                    {accurateGrade}
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-2 mt-3 text-xs">
                  <div className="bg-white/80 dark:bg-gray-700/80 p-2 rounded-xl border border-blue-100 dark:border-gray-600">
                    <span className="text-[11px] text-gray-500 dark:text-gray-300 block">{projectWeight > 0 ? `Sınav (%${100 - projectWeight})` : 'Ham Sınav Puanı'}</span>
                    <span className="font-bold text-gray-800 dark:text-gray-200">{isAbsent ? <span className="text-red-500 font-bold">-1</span> : student.rawScore}</span>
                  </div>
                  {(components.length > 0 ? components : projectWeight > 0 ? [{ name: 'Proje', weight: projectWeight }] : []).map(c => (
                    <div key={c.name} className="bg-white/80 dark:bg-gray-700/80 p-2 rounded-xl border border-blue-100 dark:border-gray-600">
                      <span className="text-[11px] text-gray-500 dark:text-gray-300 block truncate">{c.name} (%{c.weight})</span>
                      <span className="font-bold text-indigo-700 dark:text-indigo-300">{isAbsent ? '-' : (student.componentScores?.[c.name] ?? (components.length > 0 ? '—' : student.projectScore ?? 0))}</span>
                    </div>
                  ))}
                  <div className="bg-white/80 dark:bg-gray-700/80 p-2 rounded-xl border border-blue-100 dark:border-gray-600">
                    <span className="text-[11px] text-gray-500 dark:text-gray-300 block">Ek / Bonus Puan</span>
                    <span className="font-bold text-emerald-600 dark:text-emerald-400">+{bonusPoints}</span>
                  </div>
                </div>
              </div>

              <div className="mt-4 pt-3 border-t border-blue-200/60 dark:border-gray-700 flex items-center justify-between text-xs font-semibold text-gray-600 dark:text-gray-300">
                <span>Doğru: <b className="text-emerald-700 dark:text-emerald-400">{isAbsent ? '-' : student.correctCount}</b></span>
                <span>Yanlış: <b className="text-red-700 dark:text-red-400">{isAbsent ? '-' : student.wrongCount}</b></span>
                <span>Boş: <b className="text-gray-500 dark:text-gray-300">{isAbsent ? '-' : student.emptyCount}</b></span>
                <span>Net: <b className="text-brand-dark dark:text-gray-100">{isAbsent ? '-' : student.netScore}</b></span>
              </div>
            </div>

            {/* Sınıf Karşılaştırması Barı */}
            <div className="bg-gradient-to-br from-emerald-50 to-teal-50 dark:from-gray-800 dark:to-gray-800/80 p-5 rounded-2xl border border-emerald-200/80 dark:border-gray-700 flex flex-col justify-between">
              <div>
                <div className="flex items-center space-x-2 text-xs font-bold text-emerald-900 dark:text-emerald-400 mb-2">
                  <BarChart3 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                  <span>SINIF KARŞILAŞTIRMASI</span>
                </div>

                <div className="space-y-3 mt-3">
                  <div>
                    <div className="flex justify-between text-xs font-semibold text-gray-600 dark:text-gray-300 mb-1">
                      <span>Öğrenci Notu</span>
                      <span className="font-bold text-brand-dark dark:text-gray-100">{student.finalScore}</span>
                    </div>
                    <div className="w-full bg-gray-200 dark:bg-gray-700 h-2.5 rounded-full overflow-hidden">
                      <div
                        style={{ width: `${Math.min(100, student.finalScore)}%` }}
                        className="bg-brand-yellow h-full rounded-full"
                      />
                    </div>
                  </div>

                  <div>
                    <div className="flex justify-between text-xs font-semibold text-gray-600 dark:text-gray-300 mb-1">
                      <span>Sınıf Ortalaması</span>
                      <span className="font-bold text-gray-700 dark:text-gray-200">{computedAverage}</span>
                    </div>
                    <div className="w-full bg-gray-200 dark:bg-gray-700 h-2.5 rounded-full overflow-hidden">
                      <div
                        style={{ width: `${Math.min(100, computedAverage)}%` }}
                        className="bg-emerald-600 dark:bg-emerald-500 h-full rounded-full"
                      />
                    </div>
                  </div>
                </div>
              </div>

              <div className="mt-4 pt-3 border-t border-emerald-200/60 dark:border-gray-700 flex items-center justify-between text-xs font-bold">
                <span className="text-gray-600 dark:text-gray-300">Fark:</span>
                <span className={`inline-flex items-center space-x-1 px-2 py-0.5 rounded-md ${scoreDiff >= 0
                    ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300'
                    : 'bg-red-100 dark:bg-red-950/60 text-red-800 dark:text-red-300'
                  }`}>
                  {scoreDiff >= 0 ? <TrendingUp className="w-3.5 h-3.5" /> : <TrendingDown className="w-3.5 h-3.5" />}
                  <span>{scoreDiff >= 0 ? `+${scoreDiff}` : scoreDiff} Puan</span>
                </span>
              </div>
            </div>
          </div>

          {/* Öğrenme Çıktıları (Kazanım) Başarısı */}
          <div className="bg-white dark:bg-gray-800 rounded-2xl p-5 border border-gray-200 dark:border-gray-700 shadow-sm">
            <h4 className="text-xs font-bold text-brand-dark dark:text-gray-200 uppercase tracking-wider mb-3 flex items-center space-x-2">
              <BookOpen className="w-4 h-4 text-brand-yellow" />
              <span>Ders Öğrenme Çıktıları (Kazanım) Bireysel Başarı Tablosu</span>
            </h4>

 {outcomeStats.length === 0 ? (
              <p className="m-0 text-xs text-gray-500 dark:text-gray-300">Bu sınavın soruları henüz öğrenme çıktılarıyla eşleştirilmediği için ÖÇ başarısı hesaplanamıyor.</p>
            ) : (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              {outcomeStats.map(lo => (
                <div key={lo.code} className="p-3.5 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50/70 dark:bg-gray-900/50">
                  <div className="flex items-center justify-between mb-1.5">
                    <span className="px-2 py-0.5 rounded bg-amber-100 dark:bg-amber-950 text-amber-900 dark:text-amber-300 font-extrabold text-xs">
                      {lo.code}
                    </span>
                    <span className="text-xs font-bold text-brand-dark dark:text-gray-200">%{lo.percentage}</span>
                  </div>
                  <p className="text-xs text-gray-600 dark:text-gray-300 line-clamp-2 mb-2 font-medium">
                    {lo.description}
                  </p>
                  <div className="w-full bg-gray-200 dark:bg-gray-700 h-2 rounded-full overflow-hidden">
                    <div
                      style={{ width: `${lo.percentage}%` }}
                      className={`h-full rounded-full ${lo.percentage >= 70 ? 'bg-emerald-500' : lo.percentage >= 50 ? 'bg-amber-500' : 'bg-red-500'
                        }`}
                    />
                  </div>
                  <div className="flex items-center justify-between gap-2 text-[11px] text-gray-500 dark:text-gray-300 mt-1 font-semibold">
                    <span className="truncate" title={lo.qNums.map(n => `S${n}`).join(', ')}>Sorular: {lo.qNums.map(n => `S${n}`).join(', ')}</span>
                    <span className="shrink-0">{lo.correctCount} / {lo.questionCount} doğru</span>
                  </div>
                </div>
              ))}
            </div>
            )}
          </div>

          {/* Soru Cevap Çizelgesi */}
          {(() => {
            const correctN = questionResults.filter(q => q.isCorrect).length;
            const emptyN = questionResults.filter(q => q.isEmpty && !q.isCorrect).length;
            const cancelledN = questionResults.filter(q => q.isCancelled).length;
            const wrongN = questionResults.length - correctN - emptyN - cancelledN;
            const earnedSum = Math.round(questionResults.reduce((a, q) => a + (q.earnedScore || 0), 0) * 100) / 100;
            const pct = (n: number) => `${questionResults.length > 0 ? (n / questionResults.length) * 100 : 0}%`;
            return (
          <div className="bg-white dark:bg-gray-800 rounded-2xl border border-gray-200 dark:border-gray-700 shadow-sm overflow-hidden print:break-inside-avoid">
            <div className="p-4 bg-gray-50 dark:bg-gray-900/70 border-b border-gray-200 dark:border-gray-700">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h4 className="text-xs font-bold text-brand-dark dark:text-gray-200 uppercase tracking-wider m-0">
                    Soru Cevap Çizelgesi (1 - {totalQuestions})
                  </h4>
                  <p className="text-xs text-gray-500 dark:text-gray-300 m-0 mt-0.5">
                    Büyük harf öğrencinin işaretlediği şık; yanlışlarda altta doğru cevap gösterilir.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-bold">
                  <span className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300"><CheckCircle2 className="w-3.5 h-3.5" /> {correctN} Doğru</span>
                  <span className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-red-100 dark:bg-red-950/60 text-red-800 dark:text-red-300"><XCircle className="w-3.5 h-3.5" /> {wrongN} Yanlış</span>
                  <span className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-gray-200 dark:bg-gray-700 text-gray-700 dark:text-gray-200"><MinusCircle className="w-3.5 h-3.5" /> {emptyN} Boş</span>
                  {cancelledN > 0 && <span className="px-2 py-1 rounded-lg bg-sky-100 dark:bg-sky-950/60 text-sky-800 dark:text-sky-300">{cancelledN} İptal</span>}
                  <span className="px-2 py-1 rounded-lg bg-brand-yellow/20 text-amber-900 dark:text-amber-300">Toplam {earnedSum} puan</span>
                </div>
              </div>
              {/* Doğru / yanlış / boş oranı şeridi */}
              <div className="mt-3 flex h-2 rounded-full overflow-hidden bg-gray-200 dark:bg-gray-700" aria-hidden="true">
                <div className="bg-emerald-500" style={{ width: pct(correctN) }} />
                <div className="bg-red-500" style={{ width: pct(wrongN) }} />
                <div className="bg-gray-400 dark:bg-gray-500" style={{ width: pct(emptyN) }} />
              </div>
            </div>

            <div className="p-4">
              {questionResults.length === 0 && <p className="m-0 text-xs text-gray-500 dark:text-gray-300">Bu öğrenci için soru bazlı cevap kaydı bulunmuyor.</p>}
              <div className="grid grid-cols-5 sm:grid-cols-8 md:grid-cols-10 gap-2">
                {questionResults.map((q) => {
                  const state = q.isCancelled ? 'cancelled' : q.isCorrect ? 'correct' : (q.isEmpty || !q.givenAnswer) ? 'empty' : 'wrong';
                  const styles = {
                    correct: { box: 'border-emerald-300 dark:border-emerald-700 bg-emerald-50 dark:bg-emerald-950/40', head: 'bg-emerald-500 text-white', ans: 'text-emerald-700 dark:text-emerald-300', icon: <CheckCircle2 className="w-3 h-3" /> },
                    wrong: { box: 'border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/40', head: 'bg-red-500 text-white', ans: 'text-red-700 dark:text-red-300', icon: <XCircle className="w-3 h-3" /> },
                    empty: { box: 'border-dashed border-gray-300 dark:border-gray-600 bg-gray-50 dark:bg-gray-900/40', head: 'bg-gray-400 dark:bg-gray-600 text-white', ans: 'text-gray-400', icon: <MinusCircle className="w-3 h-3" /> },
                    cancelled: { box: 'border-sky-300 dark:border-sky-800 bg-sky-50 dark:bg-sky-950/40', head: 'bg-sky-500 text-white', ans: 'text-sky-700 dark:text-sky-300', icon: null }
                  }[state];
                  const label = state === 'correct' ? 'doğru' : state === 'wrong' ? 'yanlış' : state === 'empty' ? 'boş' : 'iptal';
                  return (
                    <div
                      key={q.questionNumber}
                      title={`Soru ${q.questionNumber}: ${label}. İşaretlenen: ${q.givenAnswer || '—'}, doğru cevap: ${q.correctAnswer}, puan: ${q.earnedScore}`}
                      className={`rounded-xl border overflow-hidden text-center ${styles.box}`}
                    >
                      <div className={`flex items-center justify-center gap-1 py-0.5 text-[10px] font-extrabold ${styles.head}`}>
                        {styles.icon}<span>S{q.questionNumber}</span>
                      </div>
                      <div className={`text-lg font-black leading-tight pt-1 ${styles.ans}`}>{q.givenAnswer || '–'}</div>
                      <div className="h-4 text-[10px] font-bold text-gray-500 dark:text-gray-400">
                        {state === 'wrong' || state === 'empty' ? <>Doğru: <span className="text-emerald-700 dark:text-emerald-400">{q.correctAnswer}</span></> : state === 'cancelled' ? 'İptal' : ''}
                      </div>
                      <div className={`pb-1 text-[11px] font-extrabold ${q.earnedScore > 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-gray-400'}`}>
                        {q.earnedScore > 0 ? `+${q.earnedScore}` : '0'}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
            );
          })()}

          {/* Alt Onay ve İmza Alanı (Baskı formatı) */}
          <div className="pt-6 border-t border-gray-200 dark:border-gray-700 flex flex-col sm:flex-row items-center justify-between text-xs text-gray-500 dark:text-gray-300 gap-4">
            <div>
              Bu belge Selçuk Üniversitesi Sınav Değerlendirme Sistemi (SDS) tarafından üretilmiştir.
            </div>
            <div className="text-center sm:text-right">
              <div className="font-bold text-brand-dark dark:text-gray-200">Ders Sorumlusu Öğretim Üyesi</div>
              <div className="text-xs text-gray-400 dark:text-gray-400 mt-0.5">İmza / Tarih: {new Date().toLocaleDateString('tr-TR')}</div>
            </div>
          </div>

        </div>

        {/* Modal Alt Kapatma Butonu */}
        <div className="p-4 bg-gray-50 dark:bg-gray-900/70 border-t border-gray-200 dark:border-gray-700 flex justify-end print:hidden">
          <button
            type="button"
            onClick={onClose}
            className="px-5 py-2.5 rounded-xl bg-gray-200 dark:bg-gray-700 hover:bg-gray-300 dark:hover:bg-gray-600 text-brand-dark dark:text-gray-200 font-bold text-xs transition-colors"
          >
            Kapat
          </button>
        </div>

      </div>
    </div>
  );
};
