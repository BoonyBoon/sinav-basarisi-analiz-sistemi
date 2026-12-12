import React, { useState, useEffect } from 'react';
import { useParams, useNavigate, useSearchParams, Link } from 'react-router-dom';
import { Header } from '../components/Header';
import { 
  ArrowLeft, ArrowRight, AlertTriangle, 
  FileSpreadsheet, FileText, Check, 
  CheckCircle2, Info, Search, Plus, 
  ChevronDown, ChevronUp,
  Sparkles, Edit3, Eye, X, Upload, ShieldCheck, Loader2
} from 'lucide-react';
import { apiClient, getApiErrorMessage } from '../api/client';
import { toast, sdsConfirm } from '../components/SdsToast';
import { StudentReportModal } from '../components/StudentReportModal';
import { getLetterGrade, syncGradingRegulationFromBackend } from '../utils/grade';
import { triggerContextualTour } from '../components/GuidedTour';
import type { WizardUploadResponse, EvaluationResult, ExamStatistics, LearningOutcome, GradeComponent } from '../types';
import { GradeComponentsModal } from '../components/GradeComponentsModal';

// Optik–liste eşleşmesinde bu benzerliğin altındaki satırlar "Şüpheli" olarak işaretlenir.
const HIGH_SIMILARITY_THRESHOLD = 90;

type QuestionOutcomeMapping = { questionNo: number; outcomeId: string; relationType?: string; weightPercentage?: number; rationale?: string };

/**
 * Bir sorunun puanını eşleştiği ÖÇ'ler arasında çift sayım olmadan (%100) EŞİT paylaştırır.
 * Örn. 1 ÖÇ → %100, 2 ÖÇ → %50 + %50, 3 ÖÇ → %33,34 + %33,33 + %33,33.
 * Yuvarlama artığı ilk ÖÇ'ye eklenir; toplam her zaman tam %100 olur.
 */
const rebalanceQuestionWeights = (all: QuestionOutcomeMapping[], questionNo: number): QuestionOutcomeMapping[] => {
  const forQ = all.filter(m => m.questionNo === questionNo);
  const count = forQ.length;
  if (count === 0) return all;
  const base = Math.floor((100 / count) * 100) / 100;
  const first = Math.round((100 - base * (count - 1)) * 100) / 100;
  return all.map(m => {
    if (m.questionNo !== questionNo) return m;
    return { ...m, relationType: 'Birincil', weightPercentage: forQ.indexOf(m) === 0 ? first : base };
  });
};

/** Tüm soruların ÖÇ ağırlıklarını eşit paylaşıma göre yeniden hesaplar (AI'dan gelen eşleştirmeler için). */
const rebalanceAllQuestions = (all: QuestionOutcomeMapping[]): QuestionOutcomeMapping[] =>
  [...new Set(all.map(m => m.questionNo))].reduce((acc, q) => rebalanceQuestionWeights(acc, q), all);

export const ExamWizard: React.FC = () => {
  const { courseId, examType } = useParams<{ courseId: string; examType: string }>();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();

  // Sınav formatı: Çoktan Seçmeli ('multiple-choice') | Açık Uçlu ('open-ended') | Karma ('hybrid')
  const examFormatParam = (searchParams.get('format') || 'multiple-choice').toLowerCase();
  const isOpenEndedOrHybrid =
    examFormatParam === 'open-ended' ||
    examFormatParam === 'openended' ||
    examFormatParam === 'hybrid' ||
    examFormatParam === '2' ||
    examFormatParam === '3';
  const examFormatNumeric =
    examFormatParam === 'open-ended' || examFormatParam === 'openended' || examFormatParam === '2'
      ? 2
      : examFormatParam === 'hybrid' || examFormatParam === '3'
      ? 3
      : 1;

  const [step, setStep] = useState<number>(1);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [finalizeError, setFinalizeError] = useState<string | null>(null);
  // Yönerge 3.3: Numarası birebir tutmayan (benzerlik skoruyla önerilen) eşleşmeler kullanıcı onayı olmadan birleştirilmez
  const [suspiciousConfirmed, setSuspiciousConfirmed] = useState<boolean>(false);
  const [courseTitle, setCourseTitle] = useState<string>('');

  // Ders sahibi kontrolü ve Dersin Bologna Öğrenme Çıktılarının (ÖÇ) + Güncel Harf Yönetmeliğinin Yüklenmesi
  useEffect(() => {
    syncGradingRegulationFromBackend().catch(() => {});
    if (!courseId) return;
    let cancelled = false; // StrictMode'da çift çalışan efekt aynı uyarıyı iki kez göstermesin
    const checkOwnershipAndLoadBologna = async () => {
      try {
        const res = await apiClient.get<any>(`/api/courses/${courseId}`);
        if (cancelled) return;
        if (res.data) {
          if (res.data.isOwner === false) {
            toast.error('Yalnızca dersin sorumlu öğretim üyesi sınav verilerinde değişiklik yapabilir.');
            navigate(`/course/${courseId}`, { replace: true });
            return;
          }
          // Yönerge 2 ve 6: kapatılan/arşivlenen dönemde sınav sihirbazı hiç açılmaz (5. adıma kadar beklenmez).
          if (res.data.termLockReason) {
            toast.error(res.data.termLockReason, 'Yeni sınav açılamaz');
            navigate(`/course/${courseId}`, { replace: true });
            return;
          }
          if (res.data.code || res.data.name) {
            setCourseTitle(`${res.data.code || ''} ${res.data.name || ''}`.trim());
          }
          if (Array.isArray(res.data.learningOutcomes)) {
            const active: LearningOutcome[] = res.data.learningOutcomes
              .filter((o: any) => o && o.isActive !== false)
              .map((o: any) => ({ id: o.id, code: o.code, description: o.description }));
            setCourseOutcomes(active);
            setOutcomes(prev => (prev.length > 0 ? prev : active));
          }
          if (res.data.code) {
            apiClient.get('/api/exam-wizard/score-changes', { params: { courseCode: res.data.code } })
              .then(r => { if (Array.isArray(r.data)) setScoreChangeLogs(r.data); })
              .catch(() => {});
          }
        }
      } catch {
        // Fallback / network error
      }
    };
    checkOwnershipAndLoadBologna();
    return () => { cancelled = true; };
  }, [courseId, navigate]);

  // Bağlamsal Tur: Sınav Sihirbazının her adımında (Adım 1..5) o adıma özel hızlı turu tetikle
  useEffect(() => {
    const stepTourMap: Record<number, any> = {
      1: 'wizard_step1',
      2: 'wizard_step2',
      3: 'wizard_step3',
      4: 'wizard_step4',
      5: 'wizard_step5'
    };
    const targetTour = stepTourMap[step];
    if (!targetTour) return;
    const timer = setTimeout(() => {
      triggerContextualTour(targetTour);
    }, 380);
    return () => clearTimeout(timer);
  }, [step]);

  // ADIM 1: Dosyalar & Bilgi Akordeonu
  const [opticalFile, setOpticalFile] = useState<File | null>(null);
  const [rosterFile, setRosterFile] = useState<File | null>(null);
  const [showRosterInfo, setShowRosterInfo] = useState<boolean>(false);
  const [uploadData, setUploadData] = useState<WizardUploadResponse | null>(null);

  // ADIM 2: Cevap Anahtarı & Soru Ayarları
  const [maxScore, setMaxScore] = useState<number>(100);
  const [booklets, setBooklets] = useState<string[]>(['A']);
  const [activeBooklet, setActiveBooklet] = useState<string>('A');
  const [dynamicPointDistribution, setDynamicPointDistribution] = useState<boolean>(true);
  const [allowMultipleAnswers, setAllowMultipleAnswers] = useState<boolean>(false);
  const [questionCount, setQuestionCount] = useState<number>(25);
  
  // Kitapçık cevapları: [ { questionNumber: 1, options: ['A'], point: 5 } ]
  interface QuestionKeyItem {
    questionNumber: number;
    options: string[]; // ['A'] veya birden fazla ['A', 'B']
    point: number;
  }

  const createDefaultKeys = (count: number, score: number, offset: number = 0): QuestionKeyItem[] => {
    const pt = Math.round((score / (count || 20)) * 100) / 100;
    const opts = ['A', 'B', 'C', 'D'];
    return Array.from({ length: count }, (_, i) => ({
      questionNumber: i + 1,
      options: [opts[(i + offset) % opts.length]],
      point: pt
    }));
  };

  const [bookletKeys, setBookletKeys] = useState<Record<string, QuestionKeyItem[]>>({
    A: createDefaultKeys(25, 100, 0)
  });
  // Dinamik Kitapçık Soru Eşleştirme Sistemi (Master: A Kitapçığı, Slave: B, C, D...)
  // bookletMappings['B'][1] = 5 -> B Kitapçığının 1. Sorusu = A Kitapçığının 5. Sorusu
  const createDefaultMapping = (count: number): Record<number, number> => {
    const map: Record<number, number> = {};
    for (let i = 1; i <= count; i++) {
      map[i] = i;
    }
    return map;
  };
  const [bookletMappings, setBookletMappings] = useState<Record<string, Record<number, number>>>({});
  // Şık sırası eşlemesi: optionMaps['B'][3] = 'CADBE' -> B kitapçığının 3. sorusunda A şıkkı = ana kitapçığın C şıkkı ...
  const [optionMaps, setOptionMaps] = useState<Record<string, Record<number, string>>>({});
  // Soru eşleştirmesi bilinmeyen kitapçıklar: kendi anahtarlarıyla puanlanır, analizde soru numarasına göre birleştirilir
  const [unknownMappingBooklets, setUnknownMappingBooklets] = useState<Record<string, boolean>>({});
  // Teslim Gereksinimleri 3 ve 9: cevap anahtarı ve kitapçık eşleştirmesi öğretim elemanınca onaylanmadan değerlendirme yapılmaz
  const [answerKeySource, setAnswerKeySource] = useState<'Manual' | 'AI' | 'Optical'>('Manual');
  const [answerKeyApproved, setAnswerKeyApproved] = useState<boolean>(false);
  const [bookletMappingsApproved, setBookletMappingsApproved] = useState<boolean>(false);
  const [bookletFiles, setBookletFiles] = useState<Record<string, File>>({});
  const [aiKeyLoading, setAiKeyLoading] = useState<boolean>(false);
  const [aiMapLoading, setAiMapLoading] = useState<boolean>(false);
  const [aiAssistNote, setAiAssistNote] = useState<string | null>(null);
  const [aiFlaggedQuestions, setAiFlaggedQuestions] = useState<Record<string, number[]>>({});
  const invalidateApprovals = () => {
    setAnswerKeyApproved(false);
    setBookletMappingsApproved(false);
  };
  const [templateStudents, setTemplateStudents] = useState<Record<string, string>>({});

  // ADIM 3: Veri Eşleştirme
  const [selectedUnmatchedOptical, setSelectedUnmatchedOptical] = useState<string | null>(null);
  const [selectedUnmatchedRoster, setSelectedUnmatchedRoster] = useState<string | null>(null);

  // ADIM 4: Not Düzenleme & Bonus
  const [evaluations, setEvaluations] = useState<EvaluationResult[]>([]);
  const [statistics, setStatistics] = useState<ExamStatistics | null>(null);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [showBonusModal, setShowBonusModal] = useState<boolean>(false);
  const [bonusAmount, setBonusAmount] = useState<number>(5);
  // Ek proje: sınav notunun %projectWeight'i projeden gelir (örn. proje %20, sınav %80)
  const [projectWeight, setProjectWeight] = useState<number>(0);
  const [showProjectModal, setShowProjectModal] = useState<boolean>(false);
  // Ek bileşenler (Proje %20, Quiz %10 ...); projectWeight bunların toplamıdır
  const [gradeComponents, setGradeComponents] = useState<GradeComponent[]>([]);

  // Bireysel Öğrenci Not / Bonus Düzenleme & Karne & Denetim İzi (Audit Log - ScoreChanges)
  const [studentForIndividualBonus, setStudentForIndividualBonus] = useState<EvaluationResult | null>(null);
  const [individualBonusAmount, setIndividualBonusAmount] = useState<number>(0);
  const [scoreChangeReason, setScoreChangeReason] = useState<string>('');
  const [scoreChangeError, setScoreChangeError] = useState<string | null>(null);
  const [scoreChangeLogs, setScoreChangeLogs] = useState<Array<{
    id: number;
    studentNumber: string;
    studentFullName: string;
    oldScore: number;
    newScore: number;
    oldLetterGrade?: string;
    newLetterGrade?: string;
    reason: string;
    changedByUserName: string;
    changedAt: string;
  }>>([]);
  const [selectedStudentForReport, setSelectedStudentForReport] = useState<EvaluationResult | null>(null);

  // ADIM 5: Öğrenme Çıktıları Matrisi & Sınav Kağıdı Yükleme + Gemini AI (Birincil / İkincil ÖÇ & Öğretim Elemanı Düzenleme)
  const [outcomes, setOutcomes] = useState<LearningOutcome[]>([]);
  // Dersin Bologna öğrenme çıktıları: yapay zeka kullanılmasa da eşleştirme bu liste üzerinden elle yapılabilir
  const [courseOutcomes, setCourseOutcomes] = useState<LearningOutcome[]>([]);
  const [mappings, setMappings] = useState<Array<{ questionNo: number; outcomeId: string; relationType?: string; weightPercentage?: number; rationale?: string }>>([]);
  const [examPaperFile, setExamPaperFile] = useState<File | null>(null);
  const [examPaperText, setExamPaperText] = useState<string>('');
  const [showExamTextInput, setShowExamTextInput] = useState<boolean>(false);
  const [questionAnalyses, setQuestionAnalyses] = useState<Array<{
    questionNumber: number;
    questionSummary: string;
    matchedOutcomeCodes: string[];
    rationale: string;
  }>>([]);
  const [, setIsAiTableApproved] = useState<boolean>(false);
  const [aiAnalysisError, setAiAnalysisError] = useState<string | null>(null);
  const [aiModelVersion, setAiModelVersion] = useState<string>('');
  const [isAiFallback, setIsAiFallback] = useState<boolean>(false);
  // Açık uçlu / Karma soru bazlı puanlama modalı state
  const [studentForQuestionScores, setStudentForQuestionScores] = useState<EvaluationResult | null>(null);
  const [questionScoreDrafts, setQuestionScoreDrafts] = useState<Record<number, number>>({});
  const [questionScoreReason, setQuestionScoreReason] = useState<string>('');
  // Outcome Mapping: outcomeId -> Set of QuestionNumbers
  const [, setOutcomeMappings] = useState<Record<string | number, number[]>>({});
  const [aiToastMessage, setAiToastMessage] = useState<string | null>(null);
  const [aiLoading, setAiLoading] = useState<boolean>(false);

  const getExamTypeName = (type?: string) => {
    switch (type) {
      case '1': return 'Vize Sınavı';
      case '2': return 'Final Sınavı';
      case '3': return 'Bütünleme Sınavı';
      // Backend ExamType ile birebir: 5 Quiz, 6 Proje, 7 Ödev, 8 Uygulama
      case '5': return 'Kısa Sınav (Quiz)';
      case '6': return 'Proje';
      case '7': return 'Ödev';
      case '8': return 'Uygulama';
      default: return 'Sınav Değerlendirmesi';
    }
  };

  // --- ADIM 1 FONKSİYONU ---
  const handleUploadFiles = async () => {
    if (!opticalFile) {
      setError('Lütfen en azından bir optik (.txt veya .docx) dosyası seçiniz.');
      return;
    }

    setLoading(true);
    setError(null);

    const formData = new FormData();
    formData.append('opticalFile', opticalFile);
    if (rosterFile) {
      formData.append('rosterFile', rosterFile);
    }

    try {
      const res = await apiClient.post<WizardUploadResponse>('/api/exam-wizard/upload-files', formData, {
        headers: { 'Content-Type': 'multipart/form-data' }
      });
      setUploadData(res.data);
      const qCount = res.data.detectedQuestionCount > 0 ? res.data.detectedQuestionCount : 25;
      setQuestionCount(qCount);

      const detectedKeysMap = res.data.detectedAnswerKeys || {};
      const rawBooklets = res.data.detectedBookletTypes && res.data.detectedBookletTypes.length > 0
        ? res.data.detectedBookletTypes
        : ['A'];
      // A Kitapçığı her zaman Master olarak başta yer almalıdır
      const initialBooklets = rawBooklets.includes('A')
        ? ['A', ...rawBooklets.filter(b => b !== 'A')]
        : ['A', ...rawBooklets];
      setBooklets(initialBooklets);
      setActiveBooklet('A');

      const pt = Math.round((maxScore / (qCount || 25)) * 100) / 100;
      const newBookletKeys: Record<string, QuestionKeyItem[]> = {};
      const newMappings: Record<string, Record<number, number>> = {};

      initialBooklets.forEach((b, idx) => {
        const autoKeyStr = detectedKeysMap[b] || detectedKeysMap[b.toUpperCase()] || detectedKeysMap[b.toLowerCase()];
        if (autoKeyStr && autoKeyStr.length > 0) {
          const chars = autoKeyStr.split('');
          newBookletKeys[b] = Array.from({ length: qCount }, (_, qIdx) => {
            const rawChar = (chars[qIdx] || 'A').trim().toUpperCase();
            return {
              questionNumber: qIdx + 1,
              options: [rawChar || 'A'],
              point: pt
            };
          });
        } else {
          newBookletKeys[b] = createDefaultKeys(qCount, maxScore, idx);
        }

        if (b !== 'A') {
          newMappings[b] = createDefaultMapping(qCount);
        }
      });

      setBookletKeys(newBookletKeys);
      setBookletMappings(newMappings);
      setOptionMaps({});
      setUnknownMappingBooklets({});
      setAnswerKeySource(Object.keys(detectedKeysMap).length > 0 ? 'Optical' : 'Manual');
      invalidateApprovals();
      setAiFlaggedQuestions({});
      setAiAssistNote(null);
      setSuspiciousConfirmed(false);
      setStep(2);
    } catch (err) {
      // Gerçek sınav verisi yerine örnek/sahte öğrenci verisi KULLANILMAZ.
      setUploadData(null);
      setError(getApiErrorMessage(err, 'Dosyalar okunamadı. Optik şablonu ve sınıf listesi biçimini kontrol ediniz.'));
    } finally {
      setLoading(false);
    }
  };

  const handleQuestionCountChange = (val: number) => {
    const count = Math.max(1, Math.min(200, val || 1));
    setQuestionCount(count);
    invalidateApprovals();

    const pt = dynamicPointDistribution
      ? Math.round((maxScore / count) * 100) / 100
      : Math.round((maxScore / (count || 20)) * 100) / 100;

    // 1. Tüm aktif kitapçıkların (A, B, C...) anahtar dizilerini (bookletKeys) yeni soru sayısına göre senkronize et
    setBookletKeys(prev => {
      const updated: Record<string, QuestionKeyItem[]> = {};
      const opts = ['A', 'B', 'C', 'D'];

      booklets.forEach((b, bIdx) => {
        const currentList = prev[b] || [];
        const newList: QuestionKeyItem[] = [];

        for (let q = 1; q <= count; q++) {
          const existingItem = currentList.find(item => item.questionNumber === q);
          if (existingItem) {
            newList.push({
              ...existingItem,
              questionNumber: q,
              point: pt
            });
          } else {
            newList.push({
              questionNumber: q,
              options: [opts[(q - 1 + bIdx) % opts.length]],
              point: pt
            });
          }
        }
        updated[b] = newList;
      });
      return updated;
    });

    // 2. Dinamik Kitapçık Eşleştirmeleri (bookletMappings) Filtreleme ve Güvenlik Mantığı:
    // Eğer soru sayısı azaltılırsa (örn: 30'dan 20'ye düşürülürse), önceden yapılmış eşleştirmelerde
    // bu sayının üzerinde kalan sorular (21-30) temizlenir/filtrelenir.
    // Eğer daha önce seçilmiş olan hedef A sorusu yeni soru sayısından büyükse, count değerine sınırlandırılır (clamp).
    // Eğer soru sayısı artarsa yeni sorular için varsayılan birebir eşleştirme eklenir.
    setBookletMappings(prev => {
      const updated: Record<string, Record<number, number>> = {};
      booklets.forEach(b => {
        if (b === 'A') return; // A kitapçığı Master'dır
        const currentMap = prev[b] || {};
        const newMap: Record<number, number> = {};

        for (let q = 1; q <= count; q++) {
          const existingTarget = currentMap[q];
          if (existingTarget !== undefined) {
            newMap[q] = existingTarget > count ? count : Math.max(1, existingTarget);
          } else {
            newMap[q] = q;
          }
        }
        // count üzerindeki eski eşleştirmeler (21-30) newMap'e KESİNLİKLE alınmaz, temizlenir!
        updated[b] = newMap;
      });
      return updated;
    });
  };

  const handleMaxScoreChange = (score: number) => {
    const val = Math.max(1, score || 1);
    setMaxScore(val);
    if (dynamicPointDistribution) {
      const pt = Math.round((val / (questionCount || 25)) * 100) / 100;
      setBookletKeys(prev => {
        const copy: Record<string, QuestionKeyItem[]> = {};
        Object.keys(prev).forEach(b => {
          copy[b] = (prev[b] || []).map(item => ({ ...item, point: pt }));
        });
        return copy;
      });
    }
  };

  const handleDynamicPointDistributionChange = (enabled: boolean) => {
    setDynamicPointDistribution(enabled);
    const pt = enabled
      ? Math.round((maxScore / (questionCount || 25)) * 100) / 100
      : 5;
    setBookletKeys(prev => {
      const copy: Record<string, QuestionKeyItem[]> = {};
      Object.keys(prev).forEach(b => {
        copy[b] = (prev[b] || []).map(item => ({ ...item, point: pt }));
      });
      return copy;
    });
  };

  const handleBookletQuestionMapChange = (booklet: string, slaveQuestionNum: number, masterQuestionNum: number) => {
    const safeCount = Math.max(1, questionCount || 25);
    const clampedMaster = Math.max(1, Math.min(safeCount, masterQuestionNum || 1));
    setBookletMappingsApproved(false);
    setBookletMappings(prev => ({
      ...prev,
      [booklet]: {
        ...(prev[booklet] || createDefaultMapping(safeCount)),
        [slaveQuestionNum]: clampedMaster
      }
    }));
  };

  // --- Kitapçık (A/B/C...) yardımcıları ---
  // A kitapçığı ana kitapçıktır. Diğer kitapçıkların her sorusu A'daki bir soruya (soru sırası) ve
  // isteğe bağlı olarak bir şık eşlemesine (şık sırası) bağlanır. Değerlendirmede her kitapçık kendi anahtarıyla puanlanır;
  // analizlerde sunucu cevapları ana kitapçığa çevirerek aynı soruyu tek soru olarak değerlendirir.
  const OPTION_LETTERS = 'ABCDEFGH';
  const clampQuestion = (q: number) => Math.max(1, Math.min(Math.max(1, questionCount || 25), q || 1));
  const hasOwnOpticalKey = (booklet: string): boolean => {
    if (booklet === 'A') return false;
    const detected = uploadData?.detectedAnswerKeys || {};
    return !!(detected[booklet] || detected[booklet.toUpperCase()]);
  };
  const isPermutationMap = (m: string): boolean =>
    /^[A-H]+$/.test(m) && new Set(m).size === m.length && [...m].every(c => OPTION_LETTERS.indexOf(c) < m.length);
  // Şık eşlemesi alanı iki biçimde girilebilir:
  //  - Tek harf (ör. "D"): "Bu kitapçıkta bu sorunun doğru şıkkı D" -> doğru şık ile A'daki doğru şık yer değiştirmiş kabul edilir
  //  - Tam eşleme (ör. "CADBE"): bu kitapçığın A, B, C, D, E şıklarının A kitapçığındaki karşılıkları
  const isValidOptionMap = (map?: string): boolean => {
    if (!map) return true;
    const m = map.toUpperCase();
    return (m.length === 1 && 'ABCDE'.includes(m)) || isPermutationMap(m);
  };
  const masterItemFor = (booklet: string, qNum: number) =>
    (bookletKeys['A'] || [])[clampQuestion(bookletMappings[booklet]?.[qNum] ?? qNum) - 1];
  // Girilen değeri sunucunun beklediği tam permütasyona çevirir (geçersiz veya gereksizse undefined)
  const expandOptionMap = (booklet: string, qNum: number): string | undefined => {
    const raw = (optionMaps[booklet]?.[qNum] || '').toUpperCase();
    if (!raw || !isValidOptionMap(raw)) return undefined;
    if (raw.length > 1) return raw;
    const master = masterItemFor(booklet, qNum);
    const masterLetter = master && master.options.length === 1 ? master.options[0].toUpperCase() : undefined;
    if (!masterLetter || !'ABCDE'.includes(masterLetter) || masterLetter === raw) return undefined;
    const letters = 'ABCDE'.split('');
    const li = letters.indexOf(raw), mi = letters.indexOf(masterLetter);
    letters[li] = masterLetter;
    letters[mi] = raw;
    return letters.join('');
  };
  // Ana kitapçıktaki doğru şık(lar)ı, kitapçığın kendi şık harflerine çevirir
  const masterToLocalOptions = (masterOptions: string[], optionMap?: string): string[] =>
    masterOptions.map(opt => {
      if (!optionMap || opt === '*' || !isPermutationMap(optionMap)) return opt;
      const idx = optionMap.toUpperCase().indexOf(opt.toUpperCase());
      return idx >= 0 ? OPTION_LETTERS[idx] : opt;
    });
  const deriveSlaveOptions = (booklet: string, qNum: number): string[] => {
    const masterItem = masterItemFor(booklet, qNum);
    return masterToLocalOptions(masterItem ? masterItem.options : ['A'], expandOptionMap(booklet, qNum));
  };
  const sameOptions = (a: string[], b: string[]) => [...a].sort().join('') === [...b].sort().join('');
  // Kitapçığın optikten gelen kendi anahtarı ile eşleştirmeden türetilen anahtar arasındaki farklar
  const bookletMismatches = (booklet: string): number[] => {
    if (!hasOwnOpticalKey(booklet) || unknownMappingBooklets[booklet]) return [];
    const safeCount = Math.max(1, questionCount || 25);
    const own = bookletKeys[booklet] || [];
    return Array.from({ length: safeCount }, (_, i) => i + 1)
      .filter(q => own[q - 1] && !sameOptions(own[q - 1].options, deriveSlaveOptions(booklet, q)));
  };
  // Eşleştirme hataları: A'nın her sorusu tam bir kez karşılanmalı ve şık eşlemeleri geçerli olmalı
  const bookletMappingErrors = (booklet: string): string[] => {
    if (booklet === 'A' || unknownMappingBooklets[booklet]) return [];
    const safeCount = Math.max(1, questionCount || 25);
    const errors: string[] = [];
    const seen = new Map<number, number[]>();
    for (let q = 1; q <= safeCount; q++) {
      const target = clampQuestion(bookletMappings[booklet]?.[q] ?? q);
      seen.set(target, [...(seen.get(target) || []), q]);
      const om = optionMaps[booklet]?.[q];
      if (om && !isValidOptionMap(om)) errors.push(`${booklet}${q}: şık sırası "${om}" geçersiz (tek harf, ör. D, veya beş harf, ör. CADBE).`);
    }
    seen.forEach((qs, target) => {
      if (qs.length > 1) errors.push(`A-S${target} birden fazla soruya eşlenmiş (${qs.map(q => `${booklet}-S${q}`).join(', ')}).`);
    });
    return errors;
  };
  const slaveBooklets = booklets.filter(b => b !== 'A');
  const allMappingIssues = slaveBooklets.flatMap(b => [
    ...bookletMappingErrors(b),
    ...(bookletMismatches(b).length > 0 ? [`${b} kitapçığı: ${bookletMismatches(b).map(q => `${b}${q}`).join(', ')} sorularının eşleştirmesi optikteki ${b} anahtarıyla uyuşmuyor.`] : [])
  ]);
  const buildBookletMappingsPayload = () => {
    const safeCount = Math.max(1, questionCount || 25);
    return slaveBooklets.filter(b => !unknownMappingBooklets[b]).map(b => ({
      bookletType: b,
      questions: Array.from({ length: safeCount }, (_, i) => ({
        question: i + 1,
        masterQuestion: clampQuestion(bookletMappings[b]?.[i + 1] ?? i + 1),
        optionMap: expandOptionMap(b, i + 1) ?? null
      }))
    }));
  };

  // Kitapçığın puanlamada kullanılacak cevap anahtarı: A için ana anahtar; optikte kendi anahtar satırı olan kitapçık için
  // o satır (eşleştirmeyle tutarlı olması onayda denetlenir); diğerleri için eşleştirmeden türetilen anahtar.
  const resolveBookletAnswers = (booklet: string): string => {
    const safeCount = Math.max(1, questionCount || 25);
    if (booklet === 'A' || hasOwnOpticalKey(booklet)) {
      const keys = bookletKeys[booklet] || createDefaultKeys(safeCount, maxScore);
      return keys.slice(0, safeCount).map(k => k.options.join('') || 'A').join('');
    }
    return Array.from({ length: safeCount }, (_, idx) => deriveSlaveOptions(booklet, idx + 1).join('') || 'A').join('');
  };

  const handleProceedToStep3 = () => {
    if (!answerKeyApproved) {
      setError('Değerlendirmeye geçmeden önce cevap anahtarını kontrol edip "Cevap anahtarını kontrol ettim, onaylıyorum" kutusunu işaretleyiniz.');
      return;
    }
    if (slaveBooklets.length > 0 && (!bookletMappingsApproved || allMappingIssues.length > 0)) {
      setError(allMappingIssues.length > 0
        ? `Kitapçık eşleştirmesinde düzeltilmesi gereken sorunlar var: ${allMappingIssues.slice(0, 3).join(' ')}`
        : 'Birden fazla kitapçık var: kitapçık soru/şık eşleştirmesini kontrol edip onaylayınız.');
      return;
    }
    setError(null);
    const safeCount = Math.max(1, questionCount || 25);
    const masterKeys = bookletKeys['A'] || createDefaultKeys(safeCount, maxScore);
    const updatedKeys: Record<string, QuestionKeyItem[]> = { ...bookletKeys };
    slaveBooklets.forEach(b => {
      if (hasOwnOpticalKey(b) && updatedKeys[b] && updatedKeys[b].length >= safeCount) return;
      updatedKeys[b] = Array.from({ length: safeCount }, (_, idx) => {
        const qNum = idx + 1;
        const masterItem = masterKeys[clampQuestion(bookletMappings[b]?.[qNum] ?? qNum) - 1];
        return {
          questionNumber: qNum,
          options: deriveSlaveOptions(b, qNum),
          point: masterItem ? masterItem.point : (Math.round((maxScore / safeCount) * 100) / 100)
        };
      });
    });
    setBookletKeys(updatedKeys);
    setStep(3);
  };

  // --- Yapay zeka destekli cevap anahtarı ve kitapçık eşleştirme (AI yoksa elle yapılır) ---
  const handleAiExtractAnswerKey = async (booklet: string) => {
    const file = bookletFiles[booklet];
    if (!file) {
      toast.error(`Önce ${booklet} kitapçığının soru dosyasını (PDF/Word) seçiniz.`);
      return;
    }
    setAiKeyLoading(true);
    setAiAssistNote(null);
    try {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('courseId', String(Number(courseId) || 0));
      fd.append('questionCount', String(Math.max(1, questionCount || 25)));
      fd.append('bookletType', booklet);
      fd.append('optionCount', '5');
      const res = await apiClient.post<{
        aiModel: string; message: string; unreadableQuestions: number[];
        answers: Array<{ question: number; answer: string | null }>;
      }>('/api/exam-wizard/ai/extract-answer-key', fd, { headers: { 'Content-Type': 'multipart/form-data' } });
      const safeCount = Math.max(1, questionCount || 25);
      const pt = dynamicPointDistribution ? Math.round((maxScore / safeCount) * 100) / 100 : 5;
      setBookletKeys(prev => {
        const current = prev[booklet] || createDefaultKeys(safeCount, maxScore);
        const next = Array.from({ length: safeCount }, (_, i) => {
          const found = res.data.answers.find(a => a.question === i + 1);
          const letters = (found?.answer || '').toUpperCase().replace(/[^A-H*]/g, '').split('').filter(Boolean);
          const existing = current[i] || { questionNumber: i + 1, options: ['A'], point: pt };
          return letters.length > 0 ? { ...existing, questionNumber: i + 1, options: allowMultipleAnswers ? letters : [letters[0]] } : existing;
        });
        return { ...prev, [booklet]: next };
      });
      setAiFlaggedQuestions(prev => ({ ...prev, [booklet]: res.data.unreadableQuestions || [] }));
      setAnswerKeySource('AI');
      invalidateApprovals();
      setAiAssistNote(`${res.data.message} (Model: ${res.data.aiModel})`);
      toast.success('Yapay zeka önerisi cevap anahtarına aktarıldı. Lütfen her soruyu kontrol ediniz.');
    } catch (err) {
      toast.error(getApiErrorMessage(err, 'Yapay zeka cevap anahtarını çıkaramadı. Anahtarı elle girebilirsiniz.'));
    } finally {
      setAiKeyLoading(false);
    }
  };

  const handleAiSuggestMapping = async (booklet: string) => {
    const masterFile = bookletFiles['A'];
    const bookletFile = bookletFiles[booklet];
    if (!masterFile || !bookletFile) {
      toast.error(`Eşleştirme önerisi için A ve ${booklet} kitapçıklarının soru dosyalarını seçiniz.`);
      return;
    }
    setAiMapLoading(true);
    setAiAssistNote(null);
    try {
      const fd = new FormData();
      fd.append('masterFile', masterFile);
      fd.append('bookletFile', bookletFile);
      fd.append('courseId', String(Number(courseId) || 0));
      fd.append('questionCount', String(Math.max(1, questionCount || 25)));
      fd.append('bookletType', booklet);
      fd.append('optionCount', '5');
      const res = await apiClient.post<{
        aiModel: string; message: string; lowConfidenceQuestions: number[];
        mappings: Array<{ question: number; masterQuestion: number; optionMap: string | null; confidence: number }>;
      }>('/api/exam-wizard/ai/suggest-booklet-mapping', fd, { headers: { 'Content-Type': 'multipart/form-data' } });
      setBookletMappings(prev => {
        const map = { ...(prev[booklet] || createDefaultMapping(Math.max(1, questionCount || 25))) };
        res.data.mappings.forEach(m => { map[m.question] = clampQuestion(m.masterQuestion); });
        return { ...prev, [booklet]: map };
      });
      setOptionMaps(prev => {
        const map = { ...(prev[booklet] || {}) };
        res.data.mappings.forEach(m => {
          if (m.optionMap) map[m.question] = m.optionMap.toUpperCase(); else delete map[m.question];
        });
        return { ...prev, [booklet]: map };
      });
      setAiFlaggedQuestions(prev => ({ ...prev, [booklet]: res.data.lowConfidenceQuestions || [] }));
      setBookletMappingsApproved(false);
      setAiAssistNote(`${res.data.message} (Model: ${res.data.aiModel})`);
      toast.success(`${booklet} kitapçığı için eşleştirme önerisi aktarıldı. Lütfen kontrol edip onaylayınız.`);
    } catch (err) {
      toast.error(getApiErrorMessage(err, 'Yapay zeka eşleştirme öneremedi. Eşleştirmeyi elle yapabilirsiniz.'));
    } finally {
      setAiMapLoading(false);
    }
  };

  // "Soru sırası A ile aynı, yalnızca şıklar karışık" durumunda optikteki anahtardan tek harflik şık eşlemesi doldurur
  const handleFillOptionMapsFromOptical = (booklet: string) => {
    const safeCount = Math.max(1, questionCount || 25);
    const own = bookletKeys[booklet] || [];
    setBookletMappingsApproved(false);
    setUnknownMappingBooklets(prev => ({ ...prev, [booklet]: false }));
    setBookletMappings(prev => ({ ...prev, [booklet]: createDefaultMapping(safeCount) }));
    setOptionMaps(prev => {
      const map: Record<number, string> = {};
      for (let q = 1; q <= safeCount; q++) {
        const local = own[q - 1]?.options;
        const master = (bookletKeys['A'] || [])[q - 1]?.options;
        if (local && master && local.length === 1 && master.length === 1 && local[0] !== master[0] && 'ABCDE'.includes(local[0])) {
          map[q] = local[0];
        }
      }
      return { ...prev, [booklet]: map };
    });
  };

  const handleOptionMapChange = (booklet: string, qNum: number, value: string) => {
    const clean = value.toUpperCase().replace(/[^A-H]/g, '').slice(0, 8);
    setBookletMappingsApproved(false);
    setOptionMaps(prev => {
      const map = { ...(prev[booklet] || {}) };
      if (clean) map[qNum] = clean; else delete map[qNum];
      return { ...prev, [booklet]: map };
    });
  };

  const handleOptionToggle = (qNum: number, opt: string) => {
    invalidateApprovals();
    const safeCount = Math.max(1, questionCount || 25);
    const currentKeys = bookletKeys[activeBooklet] || createDefaultKeys(safeCount, maxScore);
    const updatedKeys = currentKeys.map(k => {
      if (k.questionNumber !== qNum) return k;
      let newOpts: string[];
      if (allowMultipleAnswers) {
        if (k.options.includes(opt)) {
          newOpts = k.options.filter(o => o !== opt);
        } else {
          newOpts = [...k.options, opt];
        }
      } else {
        newOpts = [opt];
      }
      return { ...k, options: newOpts };
    });

    setBookletKeys(prev => ({
      ...prev,
      [activeBooklet]: updatedKeys
    }));
  };

  const handleApplyOpticalStudentAsKey = (studentNo: string) => {
    if (!uploadData || !studentNo) return;
    const student = uploadData.opticalStudents.find(s => s.studentNo === studentNo);
    if (!student || !student.answers) return;
    setAnswerKeySource('Optical');
    invalidateApprovals();

    const safeCount = Math.max(1, questionCount || 25);
    const chars = student.answers.split('');
    const newKeys: QuestionKeyItem[] = Array.from({ length: safeCount }, (_, idx) => ({
      questionNumber: idx + 1,
      options: [chars[idx] ? chars[idx].toUpperCase() : 'A'],
      point: dynamicPointDistribution ? Math.round((maxScore / safeCount) * 100) / 100 : 5
    }));

    setBookletKeys(prev => ({
      ...prev,
      [activeBooklet]: newKeys
    }));
  };

  // --- ADIM 3: EŞLEŞTİRME AKSİYONU ---
  const handleManualPairMatch = () => {
    if (!uploadData || !selectedUnmatchedOptical || !selectedUnmatchedRoster) return;
    
    const optItem = uploadData.matchingResult.unmatchedOptical.find(
      u => u.opticalStudent.studentNo === selectedUnmatchedOptical
    );
    const rosItem = uploadData.matchingResult.unmatchedRoster.find(
      r => r.studentNo === selectedUnmatchedRoster
    );

    if (optItem && rosItem) {
      uploadData.matchingResult.matchedStudents.push({
        studentNo: rosItem.studentNo,
        fullName: rosItem.fullName,
        opticalData: optItem.opticalStudent,
        rosterData: rosItem
      });

      uploadData.matchingResult.unmatchedOptical = uploadData.matchingResult.unmatchedOptical.filter(
        u => u.opticalStudent.studentNo !== selectedUnmatchedOptical
      );
      uploadData.matchingResult.unmatchedRoster = uploadData.matchingResult.unmatchedRoster.filter(
        r => r.studentNo !== selectedUnmatchedRoster
      );

      setSelectedUnmatchedOptical(null);
      setSelectedUnmatchedRoster(null);
      setUploadData({ ...uploadData });
    }
  };

  // Şüpheli eşleşmeyi ayır: optik kayıt ve liste öğrencisi tekrar "eşleşmeyen" listelerine döner (elle eşleştirilebilir)
  const handleRejectSuspiciousMatch = (rosterStudentNo: string) => {
    if (!uploadData) return;
    const pair = uploadData.matchingResult.matchedStudents.find(m => m.isSuspicious && m.studentNo === rosterStudentNo);
    if (!pair) return;
    uploadData.matchingResult.matchedStudents = uploadData.matchingResult.matchedStudents.filter(m => m !== pair);
    uploadData.matchingResult.unmatchedOptical = [
      ...uploadData.matchingResult.unmatchedOptical,
      { opticalStudent: pair.opticalData, reason: 'Şüpheli eşleşme kullanıcı tarafından ayrıldı.', suggestedMatches: [] }
    ];
    if (pair.rosterData) {
      uploadData.matchingResult.unmatchedRoster = [...uploadData.matchingResult.unmatchedRoster, pair.rosterData];
    }
    setUploadData({ ...uploadData });
  };

  // --- ADIM 4'E GEÇİŞ (PUANLAMA ÇALIŞTIRMA) ---
  const handleEvaluateAndProceed = async () => {
    const pendingSuspicious = uploadData?.matchingResult.matchedStudents.filter(m => m.isSuspicious) ?? [];
    if (pendingSuspicious.length > 0 && !suspiciousConfirmed) {
      setError(`${pendingSuspicious.length} şüpheli eşleşme onay bekliyor. Adım 3'te her birini kontrol edip onaylayınız veya ayırınız.`);
      return;
    }
    setLoading(true);
    setError(null);

    const answerKeysInput = booklets.map(b => ({
      bookletType: b,
      answers: resolveBookletAnswers(b)
    }));

    // Eşleşmeyen optik kayıtları (Ali Tekin gibi) dersin sınıf listesinde yoksa değerlendirmeye dahil edilmez
    const validOpticalStudents = (uploadData?.rosterStudents && uploadData.rosterStudents.length > 0)
      ? uploadData.matchingResult.matchedStudents.map((m, idx) => ({
          lineNumber: m.opticalData?.lineNumber || idx + 1,
          studentNo: m.studentNo,
          studentFullName: m.fullName,
          bookletType: m.opticalData?.bookletType || 'A',
          answers: m.opticalData?.answers || '',
          examTypeChar: m.opticalData?.examTypeChar
        }))
      : (uploadData?.opticalStudents || []);

    try {
      const res = await apiClient.post<{ evaluations: EvaluationResult[]; statistics: ExamStatistics }>('/api/exam-wizard/evaluate', {
        opticalStudents: validOpticalStudents,
        rosterStudents: uploadData?.rosterStudents || [],
        answerKeys: answerKeysInput,
        wrongAnswerPenalty: 0,
        totalQuestions: questionCount,
        bookletMappings: buildBookletMappingsPayload()
      });
      // Açık uçlu / karma sınavda optikte satırı olan öğrencinin kâğıdı okunmuştur: test kısmı boş olsa da
      // "girmedi" sayılmaz, 0 puanla açılır ve puanı soru bazlı girilir. Optikte hiç olmayan öğrenci "girmedi" kalır.
      const opticalStudentNos = new Set(validOpticalStudents.map(s => String(s.studentNo).trim()));
      const sanitizedEvals = res.data.evaluations.map(e => {
        const writtenPaperPresent = isOpenEndedOrHybrid
          && (e.finalScore === -1 || e.rawScore === -1)
          && opticalStudentNos.has(String(e.studentNo).trim());
        if (writtenPaperPresent) {
          return { ...e, rawScore: 0, finalScore: 0, isAttended: true, isEnabled: true, letterGrade: getLetterGrade(0) };
        }
        const final = e.finalScore !== undefined ? e.finalScore : e.rawScore;
        const isAttended = e.isAttended !== undefined ? e.isAttended : (final !== -1);
        const isEnabled = e.isEnabled !== undefined ? e.isEnabled : (final !== -1);
        return {
          ...e,
          isAttended,
          isEnabled,
          finalScore: final,
          letterGrade: final === -1 ? 'G' : getLetterGrade(final)
        };
      });
      setEvaluations(sanitizedEvals);
      setStatistics(recalculateStatistics(sanitizedEvals, res.data.statistics));
      setStep(4);
    } catch (err) {
      // Sahte puan üretilmez; hata kullanıcıya bildirilir.
      setError(getApiErrorMessage(err, 'Puanlama yapılamadı. Cevap anahtarını ve eşleştirmeleri kontrol ediniz.'));
    } finally {
      setLoading(false);
    }
  };

  // İstatistiklerin Düzeltilmiş Puan (FinalScore) dizisi baz alınarak baştan hesaplanması
  // İSTATİSTİK KORUMASI: Score == -1 veya isEnabled == false olan öğrenciler kesinlikle ortalamaya dahil edilmez
  const recalculateStatistics = (evals: EvaluationResult[], prevStats: ExamStatistics | null): ExamStatistics => {
    const activeEvals = evals.filter(e => e.isEnabled !== false && e.finalScore !== -1 && e.rawScore !== -1);
    const absentCount = evals.length - activeEvals.length;

    if (activeEvals.length === 0) {
      return {
        ...(prevStats || {
          questionSuccessRates: [],
          distractorAnalysis: []
        }),
        totalEvaluatedStudents: 0,
        absentStudentsCount: absentCount,
        classAverage: 0,
        median: 0,
        modes: [],
        standardDeviation: 0,
        minScore: 0,
        maxScore: 0
      };
    }

    const scores = activeEvals.map(e => Number(e.finalScore)).sort((a, b) => a - b);
    const count = scores.length;
    const sum = scores.reduce((a, b) => a + b, 0);
    const avg = Math.round((sum / count) * 10) / 10;
    const min = scores[0];
    const max = scores[scores.length - 1];

    // Medyan
    let med = 0;
    const mid = Math.floor(count / 2);
    if (count % 2 === 0) {
      med = Math.round(((scores[mid - 1] + scores[mid]) / 2) * 10) / 10;
    } else {
      med = scores[mid];
    }

    // Standart Sapma
    const variance = scores.reduce((acc, val) => acc + Math.pow(val - avg, 2), 0) / count;
    const stdDev = Math.round(Math.sqrt(variance) * 10) / 10;

    // Mod (En çok tekrar eden)
    const freq: Record<number, number> = {};
    scores.forEach(s => { freq[s] = (freq[s] || 0) + 1; });
    const maxFreq = Math.max(...Object.values(freq));
    const modes = Object.keys(freq)
      .filter(k => freq[Number(k)] === maxFreq && maxFreq > 1)
      .map(Number);

    return {
      ...(prevStats || {
        questionSuccessRates: [],
        distractorAnalysis: []
      }),
      totalEvaluatedStudents: count,
      absentStudentsCount: absentCount,
      classAverage: avg,
      median: med,
      modes: modes.length > 0 ? modes : [med],
      standardDeviation: stdDev,
      minScore: min,
      maxScore: max
    };
  };

  // Düzeltilmiş puan = sınav × (100 − proje%) + proje × proje% + bonus (0–100 arası)
  const computeFinalScore = (raw: number, bonus: number, project: number | undefined, weight: number = projectWeight) => {
    const base = weight > 0 ? raw * (100 - weight) / 100 + (project ?? 0) * weight / 100 : raw;
    return Math.min(100, Math.max(0, Math.round((base + bonus) * 100) / 100));
  };

  // --- ADIM 4: EK BİLEŞENLER (PROJE, QUIZ, ÖDEV...) ---
  // Bileşen notlarının ağırlıklı ortalaması projectScore olarak tutulur: nihai = sınav × (100 − W)% + ortalama × W% (+ bonus)
  const combineComponents = (comps: GradeComponent[], scores: Record<string, number | null | undefined> | undefined) => {
    const total = comps.reduce((a, c) => a + c.weight, 0);
    if (total <= 0) return undefined;
    const sum = comps.reduce((a, c) => a + (scores?.[c.name] ?? 0) * c.weight, 0);
    return Math.round((sum / total) * 100) / 100;
  };

  const handleApplyComponents = (comps: GradeComponent[], scores: Record<string, Record<string, number | undefined>>) => {
    const weight = comps.reduce((a, c) => a + c.weight, 0);
    const updated = evaluations.map(e => {
      if (e.isEnabled === false || e.finalScore === -1) {
        return { ...e, projectScore: undefined, componentScores: undefined }; // Sınava girmeyen öğrenci G (-1) olarak kalır
      }
      const componentScores = weight > 0 ? scores[e.studentNo] : undefined;
      const projectScore = weight > 0 ? combineComponents(comps, componentScores) : undefined;
      const newFinal = computeFinalScore(e.rawScore, e.bonusScore ?? 0, projectScore, weight);
      return { ...e, projectScore, componentScores, finalScore: newFinal, letterGrade: getLetterGrade(newFinal) };
    });
    setGradeComponents(comps);
    setProjectWeight(weight);
    setEvaluations(updated);
    setStatistics(recalculateStatistics(updated, statistics));
    setShowProjectModal(false);
  };

  // "Yalnızca sınav" seçimi: bileşen varsa onayla kaldırılır.
  const handleChooseExamOnly = async () => {
    if (projectWeight === 0) return;
    const ok = await sdsConfirm({
      title: 'Ek bileşenler kaldırılsın mı?',
      message: 'Not yalnızca sınav puanından oluşacak; girilen bileşen notları silinir.',
      confirmText: 'Yalnızca Sınav'
    });
    if (ok) handleApplyComponents([], {});
  };

  // --- ADIM 4: BONUS EKLEME (TOPLU & BİREYSEL) ---
  const MAX_BONUS_POINTS = 10; // Sunucudaki GradeComponents.MaxBonusPoints ile aynı
  const handleApplyBonus = () => {
    if (Math.abs(bonusAmount) > MAX_BONUS_POINTS) {
      toast.error(`Bonus puan en fazla ±${MAX_BONUS_POINTS} olabilir.`);
      return;
    }
    const updated = evaluations.map(e => {
      if (e.isEnabled === false || e.finalScore === -1) {
        return e; // Sınava girmeyen öğrencilere bonus eklenmez
      }
      const newFinal = computeFinalScore(e.rawScore, bonusAmount, e.projectScore);
      return {
        ...e,
        finalScore: newFinal,
        bonusScore: bonusAmount,
        letterGrade: getLetterGrade(newFinal)
      };
    });
    setEvaluations(updated);
    setStatistics(recalculateStatistics(updated, statistics));
    setShowBonusModal(false);
  };

  const handleOpenIndividualBonus = (student: EvaluationResult) => {
    if (student.finalScore === -1 || student.isEnabled === false || student.rawScore === -1) {
      return;
    }
    setStudentForIndividualBonus(student);
    const currentBonus = student.bonusScore !== undefined
      ? student.bonusScore
      : (projectWeight > 0 ? 0 : Math.max(0, student.finalScore - student.rawScore));
    setIndividualBonusAmount(currentBonus);
    setScoreChangeReason('');
    setScoreChangeError(null);
  };

  const handleSaveIndividualBonus = async () => {
    if (!studentForIndividualBonus) return;

    if (!scoreChangeReason.trim() || scoreChangeReason.trim().length < 3) {
      setScoreChangeError("Yönerge Kuralı: Not değişikliği için 'Değişiklik Gerekçesi' girilmesi zorunludur.");
      return;
    }

    if (studentForIndividualBonus.finalScore !== -1 && Math.abs(individualBonusAmount) > MAX_BONUS_POINTS) {
      setScoreChangeError(`Bonus / ek puan en fazla ±${MAX_BONUS_POINTS} olabilir.`);
      return;
    }
    const baseScore = studentForIndividualBonus.rawScore < 0 ? 0 : studentForIndividualBonus.rawScore;
    const oldFinal = studentForIndividualBonus.finalScore;
    const newFinal = computeFinalScore(baseScore, individualBonusAmount, studentForIndividualBonus.projectScore);
    const newLetter = getLetterGrade(newFinal);
    const codePart = (courseTitle || '').split(' ')[0] || 'DERS';

    try {
      const res = await apiClient.post('/api/exam-wizard/score-change', {
        courseCode: codePart,
        examTitle: `${courseTitle} - ${getExamTypeName(examType)}`,
        studentNumber: studentForIndividualBonus.studentNo,
        studentFullName: studentForIndividualBonus.studentFullName,
        oldScore: oldFinal,
        newScore: newFinal,
        reason: scoreChangeReason.trim()
      });
      if (res.data?.auditLog) {
        setScoreChangeLogs(prev => [res.data.auditLog, ...prev]);
      }
    } catch (err) {
      // Denetim kaydı yazılamadıysa not değişikliği uygulanmaz (eski/yeni değer + gerekçe saklanmalıdır)
      setScoreChangeError(getApiErrorMessage(err, 'Not değişikliği denetim kaydına yazılamadı; değişiklik uygulanmadı.'));
      return;
    }

    const updated = evaluations.map(e => {
      if (e.studentNo === studentForIndividualBonus.studentNo) {
        return {
          ...e,
          isEnabled: true,
          isAttended: true,
          rawScore: baseScore,
          finalScore: newFinal,
          bonusScore: individualBonusAmount,
          letterGrade: newLetter
        };
      }
      return e;
    });
    setEvaluations(updated);
    setStatistics(recalculateStatistics(updated, statistics));
    setStudentForIndividualBonus(null);
    setScoreChangeReason('');
    setScoreChangeError(null);
  };

  const handleOpenQuestionScoresModal = (student: EvaluationResult) => {
    if (student.finalScore === -1 || student.isEnabled === false) return;
    setStudentForQuestionScores(student);
    const drafts: Record<number, number> = {};
    const qCount = questionCount || 25;
    const defaultMaxPt = Math.round((maxScore / qCount) * 100) / 100;
    for (let q = 1; q <= qCount; q++) {
      const existing = student.questionResults?.find(qr => qr.questionNumber === q);
      drafts[q] = existing ? Number(existing.earnedScore) : (q <= student.correctCount ? defaultMaxPt : 0);
    }
    setQuestionScoreDrafts(drafts);
    setQuestionScoreReason('Açık uçlu / Karma soru bazlı puan girişi');
  };

  const handleSaveQuestionScoresModal = async () => {
    if (!studentForQuestionScores) return;
    const reasonText = questionScoreReason.trim() || 'Açık uçlu / Karma soru bazlı puan girişi';
    const totalNewScore = Math.min(100, Math.max(0, Math.round(Object.values(questionScoreDrafts).reduce((a, b) => a + Number(b || 0), 0) * 100) / 100));
    const oldFinal = studentForQuestionScores.finalScore;
    // Bonus ve (varsa) proje katkısı korunur
    const newFinalScore = computeFinalScore(totalNewScore, studentForQuestionScores.bonusScore ?? 0, studentForQuestionScores.projectScore);
    const newLetter = getLetterGrade(newFinalScore);
    const codePart = (courseTitle || '').split(' ')[0] || 'DERS';

    try {
      const res = await apiClient.post('/api/exam-wizard/score-change', {
        courseCode: codePart,
        examTitle: `${courseTitle} - ${getExamTypeName(examType)}`,
        studentNumber: studentForQuestionScores.studentNo,
        studentFullName: studentForQuestionScores.studentFullName,
        oldScore: oldFinal,
        newScore: newFinalScore,
        reason: reasonText
      });
      if (res.data?.auditLog) {
        setScoreChangeLogs(prev => [res.data.auditLog, ...prev]);
      }
    } catch (err) {
      // Denetim kaydı yazılamadıysa soru puanları uygulanmaz
      toast.error(getApiErrorMessage(err, 'Soru puanları denetim kaydına yazılamadı; değişiklik uygulanmadı.'));
      return;
    }

    const qCount = questionCount || 25;
    const defaultMaxPt = Math.round((maxScore / qCount) * 100) / 100;
    const updated = evaluations.map(e => {
      if (e.studentNo !== studentForQuestionScores.studentNo) return e;
      const updatedQResults = Array.from({ length: qCount }, (_, idx) => {
        const qNum = idx + 1;
        const prevQr = e.questionResults?.find(qr => qr.questionNumber === qNum);
        const earned = Number(questionScoreDrafts[qNum] ?? 0);
        return {
          questionNumber: qNum,
          givenAnswer: prevQr?.givenAnswer || `${earned}p`,
          correctAnswer: prevQr?.correctAnswer || `${defaultMaxPt}p`,
          isCorrect: earned > 0,
          isEmpty: earned === 0,
          isWrong: earned === 0,
          isCancelled: prevQr?.isCancelled || false,
          earnedScore: earned,
          maxScore: prevQr?.maxScore || defaultMaxPt
        };
      });
      return {
        ...e,
        rawScore: totalNewScore,
        finalScore: newFinalScore,
        letterGrade: newLetter,
        questionResults: updatedQResults
      };
    });

    setEvaluations(updated);
    setStatistics(recalculateStatistics(updated, statistics));
    setStudentForQuestionScores(null);
  };

  // Öğretim Elemanı Nihai Kararı (Yönerge Bölüm 4): Soru-ÖÇ Eşleştirmesini Düzenleme.
  // Bir soru istenen sayıda ÖÇ ile eşleştirilebilir; kutucuğa tıklamak eşleştirmeyi ekler veya kaldırır.
  const handleToggleMappingCell = (questionNo: number, outcomeId: string) => {
    setMappings(prev => {
      const exists = prev.some(m => m.questionNo === questionNo && m.outcomeId === outcomeId);
      const next: typeof prev = exists
        ? prev.filter(m => !(m.questionNo === questionNo && m.outcomeId === outcomeId))
        : [
            ...prev,
            {
              questionNo,
              outcomeId,
              relationType: 'Birincil',
              rationale: `Öğretim elemanı tarafından Soru ${questionNo} için seçildi.`
            }
          ];
      setIsAiTableApproved(true);
      return rebalanceQuestionWeights(next, questionNo);
    });
  };

  // --- ADIM 5: SINAV KAĞIDI YÜKLEME VE GEMINI AI İLE OTOMATİK KAZANIM-SORU EŞLEME ---
  const handleAiAutoMapOutcomes = async () => {
    setAiLoading(true);
    setIsAiTableApproved(false);
    setAiAnalysisError(null);
    setAiToastMessage(null);
    setError(null);
    try {
      const formData = new FormData();
      if (examPaperFile) {
        formData.append('examPaperFile', examPaperFile);
      }
      if (courseId) {
        formData.append('courseId', courseId);
      }
      formData.append('courseName', courseTitle || getExamTypeName(examType));
      formData.append('questionCount', String(Math.max(1, questionCount || 25)));
      if (examPaperText.trim()) {
        formData.append('examPaperText', examPaperText.trim());
      }
      if (outcomes.length > 0) {
        formData.append('outcomesJson', JSON.stringify(outcomes.map(o => ({
          id: String(o.id),
          text: `${o.code}: ${o.description}`
        }))));
      }

      const res = await apiClient.post<{
        success: boolean;
        isFallback: boolean;
        message: string;
        aiModelVersion?: string;
        outcomes?: Array<{ id: string; description: string }>;
        mappings: Array<{ questionNo: number; outcomeId: string; relationType?: string; weightPercentage?: number; rationale?: string }>;
        questionAnalyses?: Array<{
          questionNumber: number;
          questionSummary: string;
          matchedOutcomeCodes: string[];
          rationale: string;
        }>;
      }>('/api/ai-analysis/analyze-exam-paper', formData, {
        headers: { 'Content-Type': 'multipart/form-data' }
      });

      if (!res.data || !res.data.success) {
        setAiAnalysisError(res.data?.message || 'Google Gemini AI analizi gerçekleştirilemedi veya geçerli yanıt alınamadı. Lütfen sınav metnini veya dosyasını kontrol ediniz.');
        setOutcomes(courseOutcomes);
        setMappings([]);
        setQuestionAnalyses([]);
        setIsAiTableApproved(false);
        return;
      }

      setAiModelVersion(res.data.aiModelVersion || '');
      setIsAiFallback(!!res.data.isFallback);

      // 1. AI'dan dönen GERÇEK Bologna kazanımlarını (outcomes) ekrandaki Öğrenme Çıktıları listesine yaz
      let activeOutcomes: LearningOutcome[] = [];
      if (res.data.outcomes && res.data.outcomes.length > 0) {
        activeOutcomes = res.data.outcomes.map((oc, idx) => {
          const num = idx + 1;
          const code = oc.id?.startsWith('ÖÇ') ? oc.id : (oc.id?.replace(/^OC/i, 'ÖÇ') || `ÖÇ${num}`);
          return {
            id: oc.id || `OC${num}`,
            code: code,
            description: oc.description
          };
        });
        setOutcomes(activeOutcomes);
      }

      // 2. Gemini AI soru-kazanım eşleştirmeleri (mappings); ağırlıklar eşit paylaştırılır
      const cleanMappings: Array<{ questionNo: number; outcomeId: string; relationType?: string; weightPercentage?: number; rationale?: string }> = [];
      const newOM: Record<string | number, number[]> = {};
      activeOutcomes.forEach(o => { newOM[o.id] = []; });

      if (res.data.mappings && res.data.mappings.length > 0) {
        res.data.mappings.forEach((m: any) => {
          if (m.questionNo !== undefined && m.outcomeId !== undefined) {
            const qNum = Number(m.questionNo);
            const oId = String(m.outcomeId);
            if (qNum >= 1 && qNum <= Math.max(1, questionCount || 25)) {
              cleanMappings.push({
                questionNo: qNum,
                outcomeId: oId,
                relationType: m.relationType || 'Birincil',
                weightPercentage: Number(m.weightPercentage ?? 100),
                rationale: m.rationale || ''
              });
              if (!newOM[oId]) newOM[oId] = [];
              if (!newOM[oId].includes(qNum)) newOM[oId].push(qNum);
            }
          }
        });
      }

      setMappings(rebalanceAllQuestions(cleanMappings as QuestionOutcomeMapping[]));
      setOutcomeMappings(newOM);

      if (res.data?.questionAnalyses && res.data.questionAnalyses.length > 0) {
        setQuestionAnalyses(res.data.questionAnalyses);
      }
      setAiAnalysisError(null);
      setIsAiTableApproved(true);
      setAiToastMessage(res.data?.message || 'Google Gemini AI sınav kağıdını inceledi, Bologna öğrenme çıktılarını çıkardı ve soru-ÖÇ eşleştirmelerini oluşturdu.');
    } catch (err: any) {
      const errMsg = err.response?.data?.message || err.message || 'Google Gemini AI analizi gerçekleştirilemedi veya geçerli yanıt alınamadı. Lütfen sınav metnini veya dosyasını kontrol ediniz.';
      setAiAnalysisError(errMsg);
      setOutcomes(courseOutcomes);
      setMappings([]);
      setQuestionAnalyses([]);
      setIsAiTableApproved(false);
      setAiToastMessage(null);
    } finally {
      setAiLoading(false);
    }
  };


  const handleSaveAndGoToAnalysis = async () => {
    if (projectWeight > 0) {
      const missing = evaluations.filter(e => e.isEnabled !== false && e.finalScore !== -1 &&
        gradeComponents.some(c => e.componentScores?.[c.name] === undefined || e.componentScores?.[c.name] === null));
      if (missing.length > 0) {
        const ok = await sdsConfirm({
          title: 'Bazı bileşen notları girilmedi',
          message: `${missing.length} öğrencinin en az bir bileşen notu boş: ${missing.slice(0, 5).map(m => m.studentFullName).join(', ')}${missing.length > 5 ? '…' : ''}. Girilmeyen notlar 0 kabul edilecek. Yine de kesinleştirilsin mi?`,
          confirmText: 'Kesinleştir'
        });
        if (!ok) return;
      }
    }
    setLoading(true);
    setFinalizeError(null);
    const answerKeysFinal = booklets.map(b => ({
      bookletType: b,
      answers: resolveBookletAnswers(b)
    }));

    const basePtPerQ = Math.round((maxScore / (questionCount || 25)) * 100) / 100;
    const mappingPayload = mappings.map(m => {
      const ocIdx = outcomes.findIndex(o => o.id === m.outcomeId);
      const numericOutcomeId = ocIdx >= 0 ? ocIdx + 1 : (parseInt(String(m.outcomeId).replace(/\D/g, '')) || 1);
      const weightPct = Number(m.weightPercentage ?? 100);
      return {
        questionNumber: m.questionNo,
        learningOutcomeId: numericOutcomeId,
        // Sunucu eşleştirmeyi yalnızca dersin aktif Bologna çıktılarına (Id veya kod ile) bağlar
        learningOutcomeKey: String(m.outcomeId),
        learningOutcomeCode: ocIdx >= 0 ? outcomes[ocIdx].code : undefined,
        // maxPoint = sorunun TAM puanı; ÖÇ'ye düşen pay sunucuda maxPoint × weightPercentage ile hesaplanır (bir kez).
        maxPoint: basePtPerQ,
        weightPercentage: weightPct
      };
    });

    try {
      const res = await apiClient.post<{ examId: number }>('/api/exam-wizard/finalize', {
        courseId: Number(courseId) || 1,
        title: `${getExamTypeName(examType)}`,
        examType: Number(examType) || 1,
        examFormat: examFormatNumeric,
        totalQuestions: questionCount,
        maxScore: maxScore,
        wrongAnswerPenalty: 0,
        projectWeight,
        components: gradeComponents,
        answerKeys: answerKeysFinal,
        evaluations,
        outcomeMappings: mappingPayload,
        suspiciousMatchesConfirmed: suspiciousConfirmed,
        suspiciousMatchCount: uploadData?.matchingResult.matchedStudents.filter(m => m.isSuspicious).length ?? 0,
        answerKeySource,
        answerKeyApproved,
        bookletMappings: buildBookletMappingsPayload(),
        bookletMappingsApproved: slaveBooklets.length === 0 || bookletMappingsApproved,
        aiModelVersion: mappings.length > 0 ? aiModelVersion : undefined
      });
      setFinalizeError(null);
      // Soru kitapçığı dosyaları sınavla birlikte saklanır (rapor sayfasından indirilebilir)
      const files = Object.entries(bookletFiles);
      if (files.length > 0) {
        const failed: string[] = [];
        for (const [bType, file] of files) {
          try {
            const fd = new FormData();
            fd.append('file', file);
            fd.append('bookletType', bType);
            await apiClient.post(`/api/exam-reports/${res.data.examId}/documents`, fd, { headers: { 'Content-Type': 'multipart/form-data' } });
          } catch {
            failed.push(bType);
          }
        }
        if (failed.length > 0) {
          toast.error(`Sınav kaydedildi ancak ${failed.join(', ')} kitapçık dosyası yüklenemedi. Analiz sayfasındaki "Soru Kitapçıkları" bölümünden tekrar yükleyebilirsiniz.`);
        }
      }
      navigate(`/analysis/${res.data.examId}`);
    } catch (err) {
      // Kaydedilemeyen sınav için sahte analiz sayfasına yönlendirilmez
      setFinalizeError(getApiErrorMessage(err, 'Sınav kaydedilemedi.'));
    } finally {
      setLoading(false);
    }
  };

  const filteredEvaluations = evaluations.filter(e => 
    e.studentNo.includes(searchQuery) || 
    e.studentFullName.toLowerCase().includes(searchQuery.toLowerCase())
  );

  return (
    <div className="min-h-screen bg-brand-bg dark:bg-[#070a12] text-brand-dark dark:text-gray-100 flex flex-col font-sans transition-colors duration-200">
      <Header />

      <main data-tour-context={`wizard_step${step}`} className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-8">
        
        {/* Üst Geri Dönüş ve Başlık */}
        <div className="mb-6 flex items-center justify-between">
          <Link
            to={`/course/${courseId}`}
            className="inline-flex items-center space-x-1.5 text-xs font-bold text-gray-500 dark:text-gray-300 hover:text-brand-dark dark:hover:text-white transition-colors no-underline"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Derse Geri Dön</span>
          </Link>

          <span id="wizard-tour-exam-type" className="text-xs font-bold bg-amber-100 dark:bg-amber-950 text-amber-900 dark:text-amber-300 px-3 py-1 rounded-full border border-amber-300 dark:border-amber-800">
            {getExamTypeName(examType)}
          </span>
        </div>

        {/* 1'den 5'e Selçuk Üniversitesi Sarı/Yeşil Stepper Göstergesi (Joyride Tur Hedefleri) */}
        <div id="sds-tour-step-1" className="bg-white dark:bg-gray-900 rounded-2xl p-4 shadow-sm border border-gray-200 dark:border-gray-800 mb-8">
          <div className="grid grid-cols-3 sm:grid-cols-6 gap-2 text-center">
            {[
              { id: 1, title: 'Dosya Yükleme', tourId: 'sds-tour-step-2' },
              { id: 2, title: 'Cevap Anahtarı', tourId: 'wizard-tour-step-key' },
              { id: 3, title: 'Veri Eşleştirme' },
              { id: 4, title: 'Not Düzenleme', tourId: 'wizard-tour-step-audit' },
              { id: 5, title: 'Öğrenme Çıktıları', tourId: 'sds-tour-step-3' },
              // Adım 6: Sınav kesinleşince Analiz & Raporlar sayfasında devam eder
              { id: 6, title: 'Analiz & Raporlar', tourId: 'wizard-tour-step-analysis' },
            ].map((s) => (
              <div key={s.id} id={s.tourId} className="relative flex flex-col items-center">
                {s.id < 6 && (
                  <div
                    aria-hidden
                    className={`hidden sm:block absolute top-[18px] left-[calc(50%+24px)] right-[calc(-50%+24px)] h-0.5 rounded-full ${
                      step > s.id ? 'bg-emerald-500/70' : 'bg-gray-200 dark:bg-gray-800'
                    }`}
                  />
                )}
                <div
                  aria-current={step === s.id ? 'step' : undefined}
                  className={`relative w-9 h-9 rounded-full flex items-center justify-center text-xs font-bold transition-all shadow-sm ${
                    step === s.id
                      ? 'bg-brand-yellow text-brand-dark ring-4 ring-amber-100 dark:ring-brand-yellow/20'
                      : step > s.id
                      ? 'bg-emerald-500 text-white'
                      : 'bg-gray-100 dark:bg-gray-800 text-gray-500 dark:text-gray-400'
                  }`}
                >
                  {step > s.id ? <Check className="w-4 h-4 stroke-[3]" /> : s.id}
                </div>
                <span className={`text-xs mt-1.5 hidden sm:block ${
                  step === s.id 
                    ? 'text-gray-900 dark:text-white font-semibold'
                    : step > s.id
                    ? 'text-emerald-700 dark:text-emerald-400 font-medium'
                    : 'text-gray-500 dark:text-gray-400'
                }`}>
                  {s.title}
                </span>
              </div>
            ))}
          </div>
        </div>

        {error && step !== 5 && (
          <div className="mb-6 p-4 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 text-red-700 dark:text-red-300 text-xs font-semibold flex items-center space-x-2">
            <AlertTriangle className="w-4 h-4 flex-shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {/* ======================================================== */}
        {/* ADIM 1: DOSYA YÜKLEME                                   */}
        {/* ======================================================== */}
        {step === 1 && (
          <div id="wizard-step1-container" className="bg-white dark:bg-gray-900 rounded-3xl p-6 sm:p-8 shadow-sm border border-gray-200 dark:border-gray-800">
            <h2 className="text-xl font-bold text-brand-dark dark:text-white mb-1">Adım 1: Sınav Dosyalarının Yüklenmesi</h2>
            <p className="text-xs text-gray-500 dark:text-gray-300 mb-6">
              Lütfen optik okuyucudan alınan .txt / .docx dosyasını ve OBS sınıf listesi Excel dosyasını seçiniz.
            </p>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6 mb-6">
              {/* Solda Optik Okuyucu Dosyası (.txt veya .docx) */}
              <div id="wizard-step1-optical-box" className="border-2 border-dashed border-amber-300 dark:border-amber-800/80 bg-amber-50/40 dark:bg-amber-950/20 rounded-2xl p-6 text-center hover:border-brand-yellow transition-all flex flex-col items-center justify-center">
                <FileText className="w-12 h-12 text-brand-yellow mb-3" />
                <h3 className="text-sm font-bold text-gray-800 dark:text-gray-200 m-0">Optik Okuyucu Dosyası (.txt / .docx)</h3>
                <p className="text-xs text-gray-500 dark:text-gray-300 mt-1 mb-4">Sabit genişlikli optik okuyucu çıktısı (.txt, .docx, .dat)</p>
                <input
                  type="file"
                  accept=".txt,.dat,.docx"
                  id="opt-file-upload"
                  className="hidden"
                  onChange={(e) => setOpticalFile(e.target.files?.[0] || null)}
                />
                <label
                  htmlFor="opt-file-upload"
                  className="px-4 py-2 rounded-xl bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-700 hover:border-brand-yellow text-xs font-bold text-gray-700 dark:text-gray-200 cursor-pointer shadow-sm"
                >
                  {opticalFile ? opticalFile.name : 'Dosya Seç (.txt / .docx)'}
                </label>
              </div>

              {/* Sağda Sınıf Listesi Excel */}
              <div id="wizard-step1-roster-box" className="border-2 border-dashed border-emerald-300 dark:border-emerald-800/80 bg-emerald-50/40 dark:bg-emerald-950/20 rounded-2xl p-6 text-center hover:border-emerald-500 transition-all flex flex-col items-center justify-center">
                <FileSpreadsheet className="w-12 h-12 text-emerald-600 mb-3" />
                <h3 className="text-sm font-bold text-gray-800 dark:text-gray-200 m-0">Sınıf Listesi (.xlsx)</h3>
                <p className="text-xs text-gray-500 dark:text-gray-300 mt-1 mb-4">OBS'den alınan kayıtlı öğrenci listesi</p>
                <input
                  type="file"
                  accept=".xlsx,.xls"
                  id="ros-file-upload"
                  className="hidden"
                  onChange={(e) => setRosterFile(e.target.files?.[0] || null)}
                />
                <label
                  htmlFor="ros-file-upload"
                  className="px-4 py-2 rounded-xl bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-700 hover:border-emerald-500 text-xs font-bold text-gray-700 dark:text-gray-200 cursor-pointer shadow-sm"
                >
                  {rosterFile ? rosterFile.name : 'Dosya Seç (.xlsx)'}
                </label>
              </div>
            </div>

            {/* Sınıf Listesi Formatı Nasıl Olmalı? Akordeon Bilgi Kutusu */}
            <div id="wizard-step1-format-info" className="mb-8 border border-gray-200 dark:border-gray-800 rounded-2xl overflow-hidden bg-gray-50/50 dark:bg-gray-800/40">
              <button
                type="button"
                onClick={() => setShowRosterInfo(!showRosterInfo)}
                className="w-full px-5 py-3.5 flex items-center justify-between text-left text-xs font-bold text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors"
              >
                <span className="flex items-center space-x-2">
                  <Info className="w-4 h-4 text-brand-yellow" />
                  <span>Sınıf Listesi Formatı Nasıl Olmalı?</span>
                </span>
                {showRosterInfo ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
              </button>
              {showRosterInfo && (
                <div className="p-5 pt-2 text-xs text-gray-600 dark:text-gray-300 border-t border-gray-200 dark:border-gray-800 leading-relaxed bg-white dark:bg-gray-900">
                  <p className="mb-2">
                    Excel tablonuzda en azından <strong>OGRENCINO</strong> ve <strong>ADSOYAD</strong> sütunları bulunmalıdır. Başlık satırında şu isimler otomatik tanınır:
                  </p>
                  <ul className="list-disc pl-5 space-y-1 text-gray-500 dark:text-gray-300">
                    <li>Öğrenci Numarası için: <code>OGRENCINO</code>, <code>Öğrenci No</code>, <code>Numara</code>, <code>No</code></li>
                    <li>Ad Soyad için: <code>ADSOYAD</code>, <code>Adı Soyadı</code>, <code>Ad Soyad</code></li>
                    <li>Not sütunu için: <code>SINAVNOTU</code> (Değerlendirme sonunda dışa aktarımda otomatik doldurulur)</li>
                  </ul>
                </div>
              )}
            </div>

            <div className="flex justify-end">
              <button
                id="wizard-step1-next-btn"
                onClick={handleUploadFiles}
                disabled={loading}
                className="px-6 py-3 rounded-xl bg-brand-yellow hover:bg-brand-yellowHover text-brand-dark font-bold text-xs shadow-md flex items-center space-x-2 cursor-pointer transition-all"
              >
                <span>{loading ? 'Dosyalar Okunuyor...' : 'Devam Et (Cevap Anahtarına Geç)'}</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        {/* ======================================================== */}
        {/* ADIM 2: CEVAP ANAHTARI                                  */}
        {/* ======================================================== */}
        {step === 2 && (
          <div className="bg-white dark:bg-gray-900 rounded-3xl p-6 sm:p-8 shadow-sm border border-gray-200 dark:border-gray-800">
            <h2 className="text-xl font-bold text-brand-dark dark:text-white mb-1">Adım 2: Cevap Anahtarı Tanımlama</h2>
            <p className="text-xs text-gray-500 dark:text-gray-300 mb-6">
              Sınav puanlama kurallarını belirleyin, optikten otomatik aktarın veya şıkları manuel işaretleyin.
            </p>

            {uploadData?.detectedAnswerKeys && Object.keys(uploadData.detectedAnswerKeys).length > 0 && (
              <div className="mb-6 p-3.5 bg-emerald-50 dark:bg-emerald-950/40 rounded-2xl border border-emerald-200 dark:border-emerald-800 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="flex items-center space-x-2 text-emerald-900 dark:text-emerald-200">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 flex-shrink-0" />
                  <span>
                    <strong>Otomatik Cevap Anahtarı Tespit Edildi (000000000):</strong> Optik dosyadaki cevap anahtarı satırları öğrenci listesinden ayrıldı ve{' '}
                    <strong>{Object.keys(uploadData.detectedAnswerKeys).join(', ')}</strong> kitapçıklarına otomatik olarak dolduruldu.
                  </span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {Object.entries(uploadData.detectedAnswerKeys).map(([bType, ansStr]) => (
                    <span
                      key={bType}
                      className="px-2.5 py-1 rounded-lg bg-white dark:bg-gray-800 border border-emerald-300 dark:border-emerald-700 font-mono font-bold text-xs text-emerald-800 dark:text-emerald-300"
                    >
                      {bType}: {ansStr}
                    </span>
                  ))}
                </div>
              </div>
            )}

            {uploadData?.detectedExamType && (
              <div className="mb-6 p-3 bg-amber-50 dark:bg-amber-950/40 rounded-2xl border border-amber-200 dark:border-amber-800 text-xs flex items-center justify-between">
                <div className="flex items-center space-x-2">
                  <Info className="w-4 h-4 text-brand-yellow flex-shrink-0" />
                  <span>
                    Optik formdan algılanan sınav türü: <strong>{uploadData.detectedExamType}</strong> (10. karakter).
                  </span>
                </div>
                {((examType === '1' && uploadData.detectedExamType === 'Final') || (examType === '2' && uploadData.detectedExamType === 'Vize')) && (
                  <span className="text-xs font-bold text-amber-700 dark:text-amber-300 bg-amber-100 dark:bg-amber-900/60 px-2 py-0.5 rounded-md">
                    Seçilen sınav türü ({getExamTypeName(examType)}) ile farklılık gösterebilir
                  </span>
                )}
              </div>
            )}

            {/* Puan ve Soru Ayarları */}
            <div id="wizard-step2-settings" className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 p-4 bg-gray-50 dark:bg-gray-800/50 rounded-2xl border border-gray-200 dark:border-gray-700 mb-6 text-xs">
              <div>
                <label className="block font-bold text-gray-700 dark:text-gray-300 mb-1">Maksimum Puan</label>
                <input
                  type="number"
                  min="1"
                  max="1000"
                  value={maxScore}
                  onChange={(e) => handleMaxScoreChange(Number(e.target.value))}
                  className="w-full px-3 py-2 rounded-xl border border-gray-300 dark:border-gray-700 font-medium bg-white dark:bg-gray-800 text-brand-dark dark:text-gray-100 outline-none focus:border-brand-yellow focus:ring-4 focus:ring-brand-yellow/15 transition-shadow"
                />
              </div>

              <div>
                <label className="block font-bold text-gray-700 dark:text-gray-300 mb-1">Soru Sayısı</label>
                <input
                  type="number"
                  min="1"
                  max="200"
                  value={questionCount || ''}
                  onChange={(e) => {
                    const raw = e.target.value;
                    if (raw === '') {
                      setQuestionCount(0);
                      return;
                    }
                    const num = parseInt(raw, 10);
                    if (!isNaN(num)) {
                      handleQuestionCountChange(num);
                    }
                  }}
                  onBlur={() => {
                    if (!questionCount || questionCount < 1) {
                      handleQuestionCountChange(25);
                    }
                  }}
                  className="w-full px-3 py-2 rounded-xl border border-gray-300 dark:border-gray-700 font-medium bg-white dark:bg-gray-800 text-brand-dark dark:text-gray-100 outline-none focus:border-brand-yellow focus:ring-4 focus:ring-brand-yellow/15 transition-shadow"
                  placeholder="25"
                />
              </div>

              <div className="flex items-center space-x-2 sm:pt-5">
                <label className="flex items-center space-x-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={dynamicPointDistribution}
                    onChange={(e) => handleDynamicPointDistributionChange(e.target.checked)}
                    className="w-4 h-4 text-brand-yellow rounded border-gray-300 dark:border-gray-700"
                  />
                  <span className="font-semibold text-gray-700 dark:text-gray-300">
                    Puanları Dinamik Dağıt ({maxScore} / {questionCount || 25})
                  </span>
                </label>
              </div>

              <div className="flex items-center space-x-2 sm:pt-5">
                <label className="flex items-center space-x-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={allowMultipleAnswers}
                    onChange={(e) => setAllowMultipleAnswers(e.target.checked)}
                    className="w-4 h-4 text-brand-yellow rounded border-gray-300 dark:border-gray-700"
                  />
                  <span className="font-semibold text-gray-700 dark:text-gray-300">Birden fazla şıkkı doğru kabul et</span>
                </label>
              </div>
            </div>

            {/* Soru kitapçığı dosyaları ve yapay zeka desteği (Teslim Gereksinimleri 3, 4, 9) */}
            <div id="wizard-step2-ai-panel" className="mb-6 p-4 rounded-2xl border border-indigo-200 dark:border-indigo-900 bg-indigo-50/60 dark:bg-indigo-950/20 text-xs">
              <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-3">
                <div className="max-w-xl">
                  <h3 className="text-sm font-bold text-indigo-950 dark:text-indigo-200 m-0 mb-1 flex items-center gap-1.5"><Upload className="w-4 h-4" /> Soru Kitapçığı Dosyaları</h3>
                  <p className="text-indigo-900/80 dark:text-indigo-200/80 m-0">
                    Cevap anahtarı üç yolla girilebilir: <strong>(1)</strong> soru kitapçığından yapay zeka ile çıkarma, <strong>(2)</strong> şıkları elle işaretleme,
                    <strong> (3)</strong> optik dosyadaki cevap anahtarı satırı veya bir optik satırı seçme. Hangi yol kullanılırsa kullanılsın anahtarı kontrol edip onaylamanız gerekir.
                    Yüklenen kitapçıklar sınavla birlikte saklanır. Yapay zeka kullanılamıyorsa tüm adımlar elle yapılabilir.
                  </p>
                  <p className="m-0 mt-2 font-semibold text-indigo-950 dark:text-indigo-200">
                    Anahtar kaynağı: {answerKeySource === 'AI' ? 'Yapay zeka (soru kitapçığından)' : answerKeySource === 'Optical' ? 'Optik cevap anahtarı satırı' : 'Elle giriş'}
                  </p>
                </div>
                <div className="flex flex-col gap-2 min-w-[280px]">
                  {booklets.map(b => (
                    <label key={b} className="flex items-center gap-2">
                      <span className="w-20 font-bold text-gray-700 dark:text-gray-200">{b} kitapçığı</span>
                      <input
                        type="file"
                        accept=".pdf,.doc,.docx,.odt,.txt,.rtf,.png,.jpg,.jpeg,.webp"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          setBookletFiles(prev => {
                            const next = { ...prev };
                            if (f) next[b] = f; else delete next[b];
                            return next;
                          });
                        }}
                        className="text-[11px] file:mr-2 file:px-2 file:py-1 file:rounded-md file:border-0 file:bg-white dark:file:bg-gray-800 file:text-gray-700 dark:file:text-gray-200 file:font-semibold"
                      />
                    </label>
                  ))}
                  <div className="flex flex-wrap gap-2 pt-1">
                    {(activeBooklet === 'A' || hasOwnOpticalKey(activeBooklet)) && (
                      <button type="button" disabled={aiKeyLoading || !bookletFiles[activeBooklet]} onClick={() => handleAiExtractAnswerKey(activeBooklet)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white font-semibold cursor-pointer">
                        {aiKeyLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
                        {activeBooklet} anahtarını kitapçıktan AI ile çıkar
                      </button>
                    )}
                    {activeBooklet !== 'A' && (
                      <button type="button" disabled={aiMapLoading || !bookletFiles['A'] || !bookletFiles[activeBooklet]} onClick={() => handleAiSuggestMapping(activeBooklet)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white font-semibold cursor-pointer">
                        {aiMapLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
                        A ↔ {activeBooklet} eşleştirmesini AI ile öner
                      </button>
                    )}
                  </div>
                </div>
              </div>
              {aiAssistNote && <p className="m-0 mt-3 p-2 rounded-lg bg-white/70 dark:bg-gray-900/60 text-indigo-950 dark:text-indigo-100">{aiAssistNote}</p>}
              {(aiFlaggedQuestions[activeBooklet] || []).length > 0 && (
                <p className="m-0 mt-2 font-semibold text-amber-800 dark:text-amber-300">
                  Yapay zekanın okuyamadığı / emin olmadığı sorular ({activeBooklet}): {(aiFlaggedQuestions[activeBooklet] || []).map(q => `S${q}`).join(', ')} — bu soruları özellikle kontrol ediniz.
                </p>
              )}
            </div>

            {/* Dinamik Kitapçık Sekmeleri & Cevap Anahtarı Seçimi Barı */}
            <div id="wizard-step2-booklets" className="flex flex-col sm:flex-row sm:items-center justify-between pb-4 border-b border-gray-100 dark:border-gray-800 mb-6 gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-bold text-gray-600 dark:text-gray-300">Kitapçıklar:</span>
                {booklets.map((b) => (
                  <div key={b} className="inline-flex items-center space-x-1">
                    <button
                      type="button"
                      onClick={() => setActiveBooklet(b)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                        activeBooklet === b
                          ? 'bg-brand-yellow text-brand-dark shadow-sm'
                          : 'bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-700'
                      }`}
                    >
                      {b === 'A' ? 'A Kitapçığı (Ana)' : `${b} Kitapçığı`}
                    </button>
                  </div>
                ))}

                <span className="text-[11px] text-gray-400 dark:text-gray-500">Kitapçıklar optik dosyadan okunur.</span>
              </div>

              {/* Optikten Cevap Anahtarı Seç (Yalnızca Master A Kitapçığı İçin) */}
              {activeBooklet === 'A' && uploadData && uploadData.opticalStudents.length > 0 && (
                <div className="flex items-center space-x-2">
                  <span className="text-xs font-bold text-gray-700 dark:text-gray-300 flex-shrink-0">
                    Cevap Anahtarı Seç:
                  </span>
                  <select
                    value={templateStudents['A'] || ''}
                    onChange={(e) => {
                      const selectedNo = e.target.value;
                      setTemplateStudents(prev => ({
                        ...prev,
                        A: selectedNo
                      }));
                      handleApplyOpticalStudentAsKey(selectedNo);
                    }}
                    className="px-3 py-1.5 rounded-lg border border-gray-300 dark:border-gray-700 text-[13px] font-medium bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-200 focus:border-brand-yellow outline-none focus:ring-4 focus:ring-brand-yellow/15 transition-shadow"
                  >
                    <option value="">Öğrenci kağıdı seçiniz...</option>
                    {uploadData.opticalStudents.map(s => (
                      <option key={s.studentNo} value={s.studentNo}>
                        {s.studentNo} - {s.studentFullName} ({s.bookletType || 'A'})
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            <div id="wizard-step2-grid">
            {activeBooklet === 'A' ? (
              /* MASTER (A KİTAPÇIĞI) VEYA OPTİKTEN OTOMATİK TESPİT EDİLEN KİTAPÇIK ANAHTARI: Standart A-B-C-D-E Şıkları İşaretleme Grid'i */
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-8">
                {Array.from({ length: questionCount || 25 }, (_, idx) => {
                  const qNum = idx + 1;
                  const k = (bookletKeys[activeBooklet] || [])[idx] || {
                    questionNumber: qNum,
                    options: ['A'],
                    point: Math.round((maxScore / (questionCount || 25)) * 100) / 100
                  };
                  const flagged = (aiFlaggedQuestions['A'] || []).includes(qNum);
                  return (
                    <div key={qNum} title={flagged ? 'Yapay zeka bu sorunun cevabını okuyamadı; elle kontrol ediniz.' : undefined}
                      className={`p-3 rounded-xl border flex items-center justify-between ${flagged ? 'bg-amber-50 dark:bg-amber-950/30 border-amber-400 dark:border-amber-700' : 'bg-gray-50 dark:bg-gray-800/50 border-gray-200 dark:border-gray-700'}`}>
                      <span className="text-xs font-bold text-gray-700 dark:text-gray-300 w-7">S{qNum}</span>
                      <div className="flex space-x-1">
                        {['A', 'B', 'C', 'D', 'E', '*'].map((opt) => {
                          const isSelected = k.options.includes(opt);
                          const isCancelBtn = opt === '*';
                          return (
                            <button
                              key={opt}
                              type="button"
                              onClick={() => handleOptionToggle(qNum, opt)}
                              title={isCancelBtn ? 'İptal Soru (Yönerge Bölüm 3.3.3: Tüm öğrencilere tam puan verilir)' : `${opt} Şıkkı`}
                              className={`w-7 h-7 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                                isSelected
                                  ? (isCancelBtn ? 'bg-red-600 text-white shadow-sm scale-105' : 'bg-brand-yellow text-brand-dark shadow-sm scale-105')
                                  : 'bg-white dark:bg-gray-800 text-gray-600 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-700 border border-gray-200 dark:border-gray-700'
                              }`}
                            >
                              {isCancelBtn ? 'İpt' : opt}
                            </button>
                          );
                        })}
                      </div>
                      <span className="text-[11px] font-bold text-gray-400 dark:text-gray-400 pl-1">{k.point}p</span>
                    </div>
                  );
                })}
              </div>
            ) : (
              /* SLAVE (B, C, D... KİTAPÇIKLARI): A Kitapçığı Soru Numarası Eşleştirme Grid'i */
              <div className="mb-8">
                {/* Kısa açıklama: ne yapılacağı ve neden */}
                <div className="mb-4 p-4 rounded-2xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/70 text-[13px] text-amber-950 dark:text-amber-100 flex items-start gap-2.5">
                  <Info className="w-4 h-4 mt-0.5 text-brand-yellow flex-shrink-0" />
                  <div className="space-y-1">
                    <p className="m-0"><strong>{activeBooklet} kitapçığındaki her sorunun, A kitapçığında kaçıncı soru olduğunu seçin.</strong></p>
                    <p className="m-0 text-amber-900/80 dark:text-amber-200/80">
                      {hasOwnOpticalKey(activeBooklet)
                        ? <>Notlar etkilenmez: {activeBooklet} kitapçığı optikteki kendi anahtarıyla puanlanır. Bu eşleştirme yalnızca aynı soruyu analizlerde birleştirmek içindir.</>
                        : <>{activeBooklet} kitapçığının doğru cevapları, seçtiğiniz A sorusunun cevabından alınır.</>}
                    </p>
                  </div>
                </div>

                {hasOwnOpticalKey(activeBooklet) && (
                  <div id="wizard-step2-no-booklet-file" className="mb-4 grid grid-cols-1 md:grid-cols-3 gap-2.5 text-xs">
                    <div className="p-3 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800/60 flex flex-col gap-2">
                      <p className="m-0 font-bold text-gray-800 dark:text-gray-100">Sorular aynı sırada, yalnızca şıklar karışık</p>
                      <button type="button" onClick={() => handleFillOptionMapsFromOptical(activeBooklet)}
                        className="self-start px-3 py-1.5 rounded-lg bg-brand-yellow text-brand-dark font-bold cursor-pointer hover:brightness-95">
                        Optikten otomatik doldur
                      </button>
                      <p className="m-0 text-gray-600 dark:text-gray-300">
                        Optikte yalnızca doğru şık bulunur; bu yüzden yalnızca doğru şık yazılır. Diğer şıkların yeri de değiştiyse
                        çeldirici analizinin doğru olması için o soruya beş harfin tamamını yazın (ör. <strong>CADBE</strong>).
                      </p>
                    </div>
                    <div className="p-3 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800/60">
                      <p className="m-0 font-bold text-gray-800 dark:text-gray-100">A ve {activeBooklet} soru kâğıtları elinizde</p>
                      <p className="m-0 mt-1 text-gray-600 dark:text-gray-300">Yukarıdan iki dosyayı yükleyip <strong>“A ↔ {activeBooklet} eşleştirmesini AI ile öner”</strong> düğmesine basın; sonucu aşağıda kontrol edin.</p>
                    </div>
                    <label className={`p-3 rounded-xl border flex items-start gap-2 cursor-pointer ${unknownMappingBooklets[activeBooklet] ? 'border-brand-yellow bg-amber-50 dark:bg-amber-950/30' : 'border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800/60'}`}>
                      <input type="checkbox" className="mt-0.5 w-4 h-4" checked={!!unknownMappingBooklets[activeBooklet]}
                        onChange={(e) => { setBookletMappingsApproved(false); setUnknownMappingBooklets(prev => ({ ...prev, [activeBooklet]: e.target.checked })); }} />
                      <span className="text-gray-700 dark:text-gray-200">
                        <strong className="block text-gray-800 dark:text-gray-100">Eşleştirmeyi bilmiyorum</strong>
                        Sorular numarasına göre birleştirilir; raporda bu durum belirtilir.
                      </span>
                    </label>
                  </div>
                )}

                {hasOwnOpticalKey(activeBooklet) && !unknownMappingBooklets[activeBooklet] && bookletMismatches(activeBooklet).length > 0 && (
                  <div className="mb-4 p-3.5 rounded-2xl bg-red-50 dark:bg-red-950/30 border border-red-300 dark:border-red-800 text-[13px] text-red-950 dark:text-red-100">
                    <p className="m-0 font-bold">
                      {bookletMismatches(activeBooklet).length} soruda eşleştirme optikteki {activeBooklet} anahtarıyla uyuşmuyor:{' '}
                      {bookletMismatches(activeBooklet).map(q => `${activeBooklet}${q}`).join(', ')}
                    </p>
                    <p className="m-0 mt-1">Kırmızı kartlarda seçilen A sorusunun cevabı, optikteki {activeBooklet} cevabıyla tutmuyor. Doğru A sorusunu seçin; şıklar da karışıksa “Şık sırası” alanını doldurun.</p>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
                  {Array.from({ length: questionCount || 25 }, (_, idx) => {
                    const qNum = idx + 1;
                    const mappedA = bookletMappings[activeBooklet]?.[qNum] ?? qNum;
                    const clampedMappedA = Math.max(1, Math.min(questionCount || 25, mappedA));
                    const masterItem = (bookletKeys['A'] || [])[clampedMappedA - 1];
                    const masterAns = masterItem ? masterItem.options.join(',') : 'A';
                    const localAns = deriveSlaveOptions(activeBooklet, qNum).join(',');
                    const optionMapValue = optionMaps[activeBooklet]?.[qNum] || '';
                    const optionMapInvalid = !!optionMapValue && !isValidOptionMap(optionMapValue);
                    const ownKeyItem = hasOwnOpticalKey(activeBooklet) ? (bookletKeys[activeBooklet] || [])[idx] : undefined;
                    const mismatch = !!ownKeyItem && !unknownMappingBooklets[activeBooklet] && !sameOptions(ownKeyItem.options, deriveSlaveOptions(activeBooklet, qNum));
                    const flagged = (aiFlaggedQuestions[activeBooklet] || []).includes(qNum);

                    return (
                      <div
                        key={qNum}
                        className={`p-3 rounded-xl border flex flex-wrap items-center justify-between gap-2 ${mismatch || optionMapInvalid
                          ? 'bg-red-50 dark:bg-red-950/30 border-red-400 dark:border-red-800'
                          : flagged ? 'bg-amber-50 dark:bg-amber-950/30 border-amber-400 dark:border-amber-700' : 'bg-gray-50 dark:bg-gray-800/50 border-gray-200 dark:border-gray-700'}`}
                      >
                        <div className="w-full flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5 text-xs font-bold text-gray-700 dark:text-gray-200">
                            <span className="px-2 py-1 rounded-md bg-amber-100 dark:bg-amber-950 text-amber-900 dark:text-amber-300">
                              {activeBooklet}{qNum}
                            </span>
                            <span className="text-gray-400" aria-hidden="true">→</span>
                            <span className="text-gray-500 dark:text-gray-400 font-semibold">A</span>
                            <select
                              value={clampedMappedA}
                              aria-label={`${activeBooklet} kitapçığı ${qNum}. sorunun A kitapçığındaki karşılığı`}
                              onChange={(e) => handleBookletQuestionMapChange(activeBooklet, qNum, Number(e.target.value))}
                              className="px-2 py-1 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-[13px] font-medium text-brand-dark dark:text-white focus:border-brand-yellow outline-none cursor-pointer focus:ring-4 focus:ring-brand-yellow/15 transition-shadow"
                            >
                              {Array.from({ length: questionCount || 25 }, (_, aIdx) => (
                                <option key={aIdx + 1} value={aIdx + 1}>
                                  {aIdx + 1}
                                </option>
                              ))}
                            </select>
                          </div>
                          <span
                            title={`A kitapçığı ${clampedMappedA}. sorunun doğru cevabı`}
                            className="text-[11px] text-gray-500 dark:text-gray-400"
                          >
                            A cevabı <strong className="text-emerald-700 dark:text-emerald-400">{masterAns}</strong>
                          </span>
                        </div>
                        <div className="w-full flex items-center justify-between gap-2 text-[11px] pt-2 border-t border-gray-200/70 dark:border-gray-700/70">
                          <label className="flex items-center gap-1 whitespace-nowrap text-gray-500 dark:text-gray-400" title={`Boş: şıklar A ile aynı sırada.\nTek harf (ör. D): yalnızca doğru şık değişmiş; diğer şıklar yerinde kabul edilir.\nBeş harf (ör. CADBE): ${activeBooklet} kitapçığındaki A, B, C, D, E şıklarının A kitapçığındaki karşılıkları; çeldirici analizi için en doğrusu.`}>
                            Şık sırası
                            <input
                              type="text"
                              value={optionMapValue}
                              placeholder="aynı"
                              aria-label={`${activeBooklet}${qNum} şık sırası`}
                              onChange={(e) => handleOptionMapChange(activeBooklet, qNum, e.target.value)}
                              className={`w-16 px-1.5 py-0.5 rounded-md border font-mono uppercase bg-white dark:bg-gray-800 ${optionMapInvalid ? 'border-red-500' : 'border-gray-300 dark:border-gray-700'}`}
                            />
                          </label>
                          {ownKeyItem && !unknownMappingBooklets[activeBooklet] ? (
                            mismatch ? (
                              <span className="font-semibold text-right text-red-600 dark:text-red-400" title={`Seçtiğiniz eşleştirmeye göre beklenen ${localAns}, optikteki ${activeBooklet} anahtarında ${ownKeyItem.options.join(',')}`}>
                                Beklenen {localAns} · optikte {ownKeyItem.options.join(',')} ✗
                              </span>
                            ) : (
                              <span className="font-semibold text-emerald-700 dark:text-emerald-400" title="Seçilen eşleştirme optikteki anahtarla uyumlu">
                                Cevap {localAns} ✓
                              </span>
                            )
                          ) : (
                            <span className="font-semibold text-gray-700 dark:text-gray-200" title="Bu kitapçıkta doğru kabul edilecek şık">
                              {activeBooklet} cevabı: <strong>{localAns}</strong>
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
            </div>

            {/* Öğretim elemanı onayı: onay olmadan değerlendirmeye geçilmez */}
            <div id="wizard-step2-approval" className="mb-6 p-4 rounded-2xl border-2 border-brand-yellow/60 bg-amber-50/60 dark:bg-amber-950/20 text-xs space-y-2.5">
              <h3 className="text-sm font-bold m-0 flex items-center gap-1.5 text-brand-dark dark:text-white"><ShieldCheck className="w-4 h-4 text-brand-yellow" /> Değerlendirme Öncesi Onay</h3>
              <label className="flex items-start gap-2 cursor-pointer">
                <input type="checkbox" checked={answerKeyApproved} onChange={(e) => setAnswerKeyApproved(e.target.checked)} className="mt-0.5 w-4 h-4" />
                <span className="text-gray-800 dark:text-gray-100">
                  <strong>Cevap anahtarını kontrol ettim, onaylıyorum.</strong> A kitapçığının {Math.max(1, questionCount || 25)} sorusunun doğru şıkları ve puanları yukarıdaki gibidir
                  {answerKeySource === 'AI' ? ' (yapay zeka önerisi tek tek kontrol edildi)' : ''}. Anahtarda yapılacak her değişiklik onayı kaldırır.
                </span>
              </label>
              {slaveBooklets.length > 0 && (
                <>
                  {allMappingIssues.length > 0 && (
                    <ul className="m-0 pl-5 text-red-700 dark:text-red-300 font-semibold">
                      {allMappingIssues.slice(0, 6).map(issue => <li key={issue}>{issue}</li>)}
                    </ul>
                  )}
                  <label className={`flex items-start gap-2 ${allMappingIssues.length > 0 ? 'opacity-60' : 'cursor-pointer'}`}>
                    <input type="checkbox" disabled={allMappingIssues.length > 0} checked={bookletMappingsApproved && allMappingIssues.length === 0}
                      onChange={(e) => setBookletMappingsApproved(e.target.checked)} className="mt-0.5 w-4 h-4" />
                    <span className="text-gray-800 dark:text-gray-100">
                      <strong>Kitapçık eşleştirmesini ({slaveBooklets.join(', ')}) kontrol ettim, onaylıyorum.</strong>{' '}
                      {slaveBooklets.some(b => !unknownMappingBooklets[b]) && <>Eşleştirilen kitapçıklarda ({slaveBooklets.filter(b => !unknownMappingBooklets[b]).join(', ')}) aynı soru analizde tek soru olarak değerlendirilecektir. </>}
                      {slaveBooklets.some(b => unknownMappingBooklets[b]) && <>Eşleştirmesi bilinmeyen kitapçıklar ({slaveBooklets.filter(b => unknownMappingBooklets[b]).join(', ')}) kendi anahtarlarıyla puanlanacak, soru analizinde numaraya göre birleştirilecektir.</>}
                    </span>
                  </label>
                </>
              )}
            </div>

            <div className="flex justify-between">
              <button
                onClick={() => setStep(1)}
                className="px-4 py-2.5 rounded-xl text-xs font-medium text-gray-600 dark:text-gray-300 bg-gray-100 dark:bg-gray-800 hover:bg-gray-200 dark:hover:bg-gray-700 transition-colors"
              >
                Geri
              </button>
              <button
                id="wizard-step2-next-btn"
                onClick={handleProceedToStep3}
                disabled={!answerKeyApproved || (slaveBooklets.length > 0 && (!bookletMappingsApproved || allMappingIssues.length > 0))}
                title={!answerKeyApproved ? 'Önce cevap anahtarını onaylayınız' : undefined}
                className="px-6 py-2.5 rounded-xl bg-brand-yellow hover:bg-brand-yellowHover disabled:opacity-50 disabled:cursor-not-allowed text-brand-dark font-bold text-xs shadow-md flex items-center space-x-2 transition-all cursor-pointer"
              >
                <span>Veri Eşleştirmeye Geç</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        {/* ======================================================== */}
        {/* ADIM 3: VERİ EŞLEŞTİRME                                  */}
        {/* ======================================================== */}
        {step === 3 && uploadData && (
          <div id="wizard-step3-container" className="bg-white dark:bg-gray-900 rounded-3xl p-6 sm:p-8 shadow-sm border border-gray-200 dark:border-gray-800">
            <h2 className="text-xl font-bold text-brand-dark dark:text-white mb-1">Adım 3: Optik ve Sınıf Listesi Eşleştirmesi</h2>
            <p className="text-xs text-gray-500 dark:text-gray-300 mb-6">
              Öğrenci numarası tutarsızlıklarını kontrol ediniz, eşleşmeyen kayıtları bağlayınız ve sınava girmeyen öğrencileri inceleyiniz.
            </p>

            {/* Yönerge 3.3: Numarası birebir tutmayan eşleşmeler kullanıcı onayı olmadan birleştirilmez.
                Solda optik kayıt, sağda sınıf listesindeki öğrenci; yalnızca az benzeyen satırlar "Şüpheli" olarak işaretlenir. */}
            {uploadData.matchingResult.matchedStudents.some(m => m.isSuspicious) && (() => {
              const pending = uploadData.matchingResult.matchedStudents.filter(m => m.isSuspicious);
              const lowSimilarityCount = pending.filter(m => (m.matchScore ?? 0) < HIGH_SIMILARITY_THRESHOLD).length;
              return (
              <div id="wizard-step3-suspicious-panel" className="mb-6 p-5 rounded-2xl border-2 border-orange-300 dark:border-orange-800 bg-orange-50/70 dark:bg-orange-950/30">
                <div className="flex items-start space-x-3 mb-3">
                  <AlertTriangle className="w-5 h-5 text-orange-600 dark:text-orange-400 flex-shrink-0 mt-0.5" />
                  <div>
                    <h3 className="text-sm font-bold text-orange-950 dark:text-orange-200 m-0">
                      Onay bekleyen {pending.length} eşleşme{lowSimilarityCount > 0 ? ` (${lowSimilarityCount} şüpheli)` : ''}
                    </h3>
                    <p className="text-xs text-orange-800 dark:text-orange-300 mt-1 m-0">
                      Bu optik kayıtların öğrenci numarası sınıf listesiyle birebir tutmuyor; ad ve numara benzerliğine göre eşleştirildi.
                      Az benzeyenler <strong>Şüpheli</strong> olarak işaretlendi. Doğru değilse <strong>Ayır</strong> ile ayırıp aşağıdan elle eşleştiriniz.
                    </p>
                  </div>
                </div>
                <div className="bg-white dark:bg-gray-900 rounded-xl border border-orange-200 dark:border-orange-800/80 max-h-72 overflow-y-auto">
                  <table className="w-full text-xs text-left">
                    <thead className="sticky top-0 bg-orange-50 dark:bg-gray-800 text-orange-900 dark:text-orange-200 font-bold border-b border-orange-200 dark:border-orange-800/80">
                      <tr>
                        <th className="px-3 py-2 w-[42%]">Optikten gelen öğrenci</th>
                        <th className="px-1 py-2 w-6" aria-hidden="true"></th>
                        <th className="px-3 py-2 w-[42%]">Sınıf listesindeki öğrenci</th>
                        <th className="px-3 py-2 text-right"><span className="sr-only">İşlem</span></th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-orange-100 dark:divide-orange-900/50">
                      {pending.map(m => {
                        const isLowSimilarity = (m.matchScore ?? 0) < HIGH_SIMILARITY_THRESHOLD;
                        return (
                          <tr key={`susp-${m.studentNo}-${m.opticalData?.lineNumber}`} className={isLowSimilarity ? 'bg-red-50/60 dark:bg-red-950/20' : ''}>
                            <td className="px-3 py-2">
                              <span className="font-mono font-bold mr-2">{m.opticalData?.studentNo}</span>
                              <span className="text-gray-600 dark:text-gray-300">{m.opticalData?.studentFullName}</span>
                            </td>
                            <td className="px-1 py-2 text-gray-400" aria-hidden="true">→</td>
                            <td className="px-3 py-2">
                              <span className="font-mono font-bold mr-2">{m.studentNo}</span>
                              <span className="font-bold">{m.fullName}</span>
                              {isLowSimilarity && (
                                <span className="ml-2 px-2 py-0.5 rounded-md bg-red-100 dark:bg-red-900/60 text-red-700 dark:text-red-200 font-bold">Şüpheli</span>
                              )}
                            </td>
                            <td className="px-3 py-2 text-right">
                              <button
                                type="button"
                                onClick={() => handleRejectSuspiciousMatch(m.studentNo)}
                                className="px-3 py-1 rounded-lg border border-red-300 text-red-700 dark:text-red-300 font-bold hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
                              >
                                Ayır
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                <label className="mt-3 flex items-center space-x-2 text-xs font-bold text-orange-950 dark:text-orange-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={suspiciousConfirmed}
                    onChange={(e) => setSuspiciousConfirmed(e.target.checked)}
                  />
                  <span>Listelenen eşleşmeleri tek tek kontrol ettim ve onaylıyorum.</span>
                </label>
              </div>
              );
            })()}

            {/* 3 Ayrı Senaryo: 1) Tam Katılım, 2) Optikler Eşleşti Ama Sınava Girmeyen Var, 3) Eşleşmeyen Optik Kaydı Var */}
            <div id="wizard-step3-status-panel">
              {uploadData.matchingResult.unmatchedOptical.length === 0 && uploadData.matchingResult.unmatchedRoster.length === 0 ? (
                /* SENARYO 1: TAM KATILIM (unmatchedOptik.length === 0 && unmatchedExcel.length === 0) */
                <div className="mb-8 p-6 bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 rounded-2xl flex items-center space-x-4">
                  <div className="w-12 h-12 rounded-xl bg-emerald-500 text-white flex items-center justify-center flex-shrink-0">
                    <CheckCircle2 className="w-8 h-8" />
                  </div>
                  <div>
                    <h3 className="text-sm font-bold text-emerald-900 dark:text-emerald-300 m-0">
                      Tebrikler! Tüm Öğrenciler Tam Eşleşti. Sınava herkes katılmış ve bilgilerini doğru girmiş.
                    </h3>
                    <p className="text-xs text-emerald-700 dark:text-emerald-400 mt-1 m-0">
                      Sınıf listesindeki tüm öğrencilerin optik formları eksiksiz eşleştirildi ({uploadData.matchingResult.matchedStudents.length} öğrenci).
                    </p>
                  </div>
                </div>
              ) : uploadData.matchingResult.unmatchedOptical.length === 0 && uploadData.matchingResult.unmatchedRoster.length > 0 ? (
                /* SENARYO 2: OPTİKLER EŞLEŞTİ AMA SINAVA GİRMEYEN VAR (unmatchedOptik.length === 0 && unmatchedExcel.length > 0) */
                <div className="mb-8 p-6 bg-amber-50/70 dark:bg-amber-950/30 border-2 border-amber-300 dark:border-amber-800 rounded-2xl space-y-4">
                  <div className="flex items-start space-x-3.5">
                    <div className="w-11 h-11 rounded-xl bg-amber-500 text-brand-dark flex items-center justify-center flex-shrink-0 shadow-sm">
                      <AlertTriangle className="w-6 h-6" />
                    </div>
                    <div>
                      <h3 className="text-sm font-bold text-amber-950 dark:text-amber-200 m-0">
                        Optik kayıtların tamamı sınıf listesiyle eşleşti; ancak sınıf listesinde olup sınava girmeyen {uploadData.matchingResult.unmatchedRoster.length} öğrenci tespit edildi.
                      </h3>
                      <p className="text-xs text-amber-800 dark:text-amber-300/90 mt-1 m-0">
                        Sınava katılan <strong>{uploadData.matchingResult.matchedStudents.length}</strong> öğrencinin optik kağıdı doğrulandı. Aşağıda listelenen öğrenciler optik çıktıda bulunmadığı için sınava girmemiş (devamsız) kabul edilecektir.
                      </p>
                    </div>
                  </div>

                  {/* Sınava Girmeyen Öğrencilerin Listesi */}
                  <div id="wizard-step3-absent-list" className="bg-white dark:bg-gray-900 rounded-xl border border-amber-200 dark:border-amber-800/80 p-4">
                    <div className="text-xs font-extrabold text-gray-700 dark:text-gray-200 mb-2.5 flex items-center justify-between">
                      <span>Sınıf Listesinde Olup Sınava Girmeyen Öğrenciler ({uploadData.matchingResult.unmatchedRoster.length})</span>
                      <span className="text-xs font-bold text-red-600 dark:text-red-400">Durum: Devamsız (-1 / G)</span>
                    </div>
                    <div className="divide-y divide-gray-100 dark:divide-gray-800 max-h-56 overflow-y-auto">
                      {uploadData.matchingResult.unmatchedRoster.map((absentStudent) => (
                        <div
                          key={absentStudent.studentNo}
                          className="py-2.5 px-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 hover:bg-amber-50/40 dark:hover:bg-gray-800/50 rounded-lg transition-colors"
                        >
                          <div className="flex items-center space-x-2 text-xs">
                            <span className="font-mono font-bold text-brand-dark dark:text-white">
                              {absentStudent.studentNo}
                            </span>
                            <span className="text-gray-400">-</span>
                            <span className="font-bold text-gray-800 dark:text-gray-200">
                              {absentStudent.fullName}
                            </span>
                          </div>
                          <span className="inline-flex items-center px-2.5 py-1 rounded-lg bg-red-50 dark:bg-red-950/60 border border-red-200 dark:border-red-800/80 text-red-700 dark:text-red-300 font-bold text-xs">
                            Adım 4'te notu -1 (G) olarak kilitlenecektir
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              ) : (
                /* SENARYO 3: EŞLEŞMEYEN OPTİK KAYDI VAR (unmatchedOptik.length > 0) */
                <div className="mb-8 border border-amber-200 dark:border-amber-800/80 rounded-2xl p-5 bg-amber-50/30 dark:bg-amber-950/20">
                  <div className="text-xs font-bold text-amber-900 dark:text-amber-300 mb-3 flex items-center space-x-2">
                    <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400" />
                    <span>Eşleşmeyen Kayıtları Eşleştir</span>
                  </div>

                  <div className="mb-4 p-3 rounded-xl bg-amber-100/70 dark:bg-amber-900/30 border border-amber-300 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200">
                    <span className="font-bold">Sınıf Listesinde Olmayan Kayıtlar Kuralı:</span>
                    <p className="mt-0.5 m-0 text-xs text-amber-800 dark:text-amber-300">
                      Sınıf listesinde bulunmayan veya bu adımda manuel olarak eşleştirilmeyen optik kayıtları dersin kayıtlı öğrencisi sayılmadığı için Adım 4'teki not değerlendirme listesine eklenmeyecektir. Eşleşmeyen sınıf listesi öğrencilerinin ise Adım 4'te notu -1 (G) olarak kilitlenecektir.
                    </p>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {/* Solda Optik Verisi */}
                    <div className="bg-white dark:bg-gray-800 p-3 rounded-xl border border-gray-200 dark:border-gray-700">
                      <h4 className="text-xs font-bold text-gray-700 dark:text-gray-300 mb-2">Optik Kayıtları (Eşleşmeyen)</h4>
                      <div className="space-y-2 max-h-40 overflow-y-auto">
                        {uploadData.matchingResult.unmatchedOptical.map(u => (
                          <label
                            key={u.opticalStudent.studentNo}
                            className={`flex items-center space-x-2 p-2 rounded-lg border text-xs cursor-pointer transition-colors ${
                              selectedUnmatchedOptical === u.opticalStudent.studentNo
                                ? 'border-brand-yellow bg-amber-50 dark:bg-amber-950/40 text-brand-dark dark:text-white'
                                : 'border-gray-200 dark:border-gray-700 hover:bg-gray-50 dark:hover:bg-gray-700/50 text-gray-700 dark:text-gray-300'
                            }`}
                          >
                            <input
                              type="radio"
                              name="unmatchedOpt"
                              checked={selectedUnmatchedOptical === u.opticalStudent.studentNo}
                              onChange={() => setSelectedUnmatchedOptical(u.opticalStudent.studentNo)}
                            />
                            <span className="font-bold">{u.opticalStudent.studentNo}</span>
                            <span className="text-gray-500 dark:text-gray-300">({u.opticalStudent.studentFullName})</span>
                          </label>
                        ))}
                      </div>
                    </div>

                    {/* Sağda Sınıf Listesi */}
                    <div className="bg-white dark:bg-gray-800 p-3 rounded-xl border border-gray-200 dark:border-gray-700">
                      <h4 className="text-xs font-bold text-gray-700 dark:text-gray-300 mb-2">Sınıf Listesi (Eşleşmeyen / Sınava Girmeyen)</h4>
                      <div className="space-y-2 max-h-40 overflow-y-auto">
                        {uploadData.matchingResult.unmatchedRoster.map(r => (
                          <label
                            key={r.studentNo}
                            className={`flex items-center justify-between p-2 rounded-lg border text-xs cursor-pointer transition-colors ${
                              selectedUnmatchedRoster === r.studentNo
                                ? 'border-brand-yellow bg-amber-50 dark:bg-amber-950/40 text-brand-dark dark:text-white'
                                : 'border-gray-200 dark:border-gray-700 hover:bg-gray-50 dark:hover:bg-gray-700/50 text-gray-700 dark:text-gray-300'
                            }`}
                          >
                            <div className="flex items-center space-x-2">
                              <input
                                type="radio"
                                name="unmatchedRos"
                                checked={selectedUnmatchedRoster === r.studentNo}
                                onChange={() => setSelectedUnmatchedRoster(r.studentNo)}
                              />
                              <span className="font-bold">{r.studentNo} - {r.fullName}</span>
                            </div>
                            <span className="text-[11px] font-bold text-red-600 dark:text-red-400">
                              Eşleşmezse: -1 (G)
                            </span>
                          </label>
                        ))}
                      </div>
                    </div>
                  </div>

                  <div className="mt-4 flex justify-end">
                    <button
                      type="button"
                      disabled={!selectedUnmatchedOptical || !selectedUnmatchedRoster}
                      onClick={handleManualPairMatch}
                      className="px-4 py-2 rounded-xl bg-brand-yellow hover:bg-brand-yellowHover text-brand-dark font-bold text-xs shadow-sm disabled:opacity-50 transition-all cursor-pointer"
                    >
                      Seçili Kayıtları Eşleştir
                    </button>
                  </div>
                </div>
              )}
            </div>

            <div className="flex justify-between">
              <button
                onClick={() => setStep(2)}
                className="px-4 py-2.5 rounded-xl text-xs font-medium text-gray-600 dark:text-gray-300 bg-gray-100 dark:bg-gray-800 hover:bg-gray-200 dark:hover:bg-gray-700 transition-colors"
              >
                Geri
              </button>
              <button
                id="wizard-step3-next-btn"
                onClick={handleEvaluateAndProceed}
                disabled={loading}
                className="px-6 py-2.5 rounded-xl bg-brand-yellow hover:bg-brand-yellowHover text-brand-dark font-bold text-xs shadow-md flex items-center space-x-2 cursor-pointer transition-all"
              >
                <span>{loading ? 'Puanlanıyor...' : 'Not Düzenlemeye Geç'}</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        {/* ======================================================== */}
        {/* ADIM 4: NOT DÜZENLEME & BONUS                           */}
        {/* ======================================================== */}
        {step === 4 && (
          <div className="bg-white dark:bg-gray-900 rounded-3xl p-6 sm:p-8 shadow-sm border border-gray-200 dark:border-gray-800">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between pb-4 border-b border-gray-100 dark:border-gray-800 mb-6 gap-4">
              <div>
                <h2 className="text-xl font-bold text-brand-dark dark:text-white mb-1">Adım 4: Öğrenci Notları ve Düzenleme</h2>
                <p className="text-xs text-gray-500 dark:text-gray-300">
                  Ham puanları inceleyin, ekleme/proje notu tanımlayın ve düzeltilmiş notları gözlemleyin.
                </p>
              </div>

              {/* Sağ Üst Bonus Ekle Butonu */}
              <div className="flex space-x-2">
                <button
                  id="wizard-step4-bonus-btn"
                  type="button"
                  onClick={() => setShowBonusModal(true)}
                  className="px-4 py-2 rounded-xl bg-amber-100 dark:bg-amber-950/60 hover:bg-amber-200 dark:hover:bg-amber-900/60 text-amber-900 dark:text-amber-300 font-bold text-xs flex items-center space-x-1.5 transition-colors border border-amber-300 dark:border-amber-800"
                >
                  <Plus className="w-4 h-4" />
                  <span>Bonus Ekle</span>
                </button>
              </div>
            </div>

            {/* Not bileşimi: bu sınavın notu yalnızca sınavdan mı, sınav + ek bileşenlerden mi oluşacak? (yalnızca vize/final/bütünleme) */}
            {['1', '2', '3'].includes(String(examType)) && (() => {
              const examName = getExamTypeName(examType);
              const attended = evaluations.filter(e => e.isEnabled !== false && e.finalScore !== -1);
              const complete = attended.filter(e => gradeComponents.every(c => e.componentScores?.[c.name] !== undefined && e.componentScores?.[c.name] !== null)).length;
              const formula = gradeComponents.map(c => `${c.name.toLocaleLowerCase('tr')} × %${c.weight}`).join(' + ');
              const examPart = 100 - projectWeight;
              return (
                <div id="wizard-step4-composition" className="mb-6 p-4 rounded-2xl border border-indigo-200 dark:border-indigo-900 bg-indigo-50/50 dark:bg-indigo-950/20">
                  <div className="text-sm font-bold text-brand-dark dark:text-white mb-3">{examName} notu nasıl oluşacak?</div>
                  <div role="radiogroup" aria-label={`${examName} not bileşimi`} className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <button type="button" role="radio" aria-checked={projectWeight === 0} onClick={handleChooseExamOnly}
                      className={`text-left p-3.5 rounded-xl border-2 transition-all cursor-pointer ${projectWeight === 0 ? 'border-brand-yellow bg-white dark:bg-gray-900 shadow-sm' : 'border-gray-200 dark:border-gray-700 bg-white/60 dark:bg-gray-900/40 hover:border-gray-300'}`}>
                      <div className="flex items-center gap-2 text-sm font-bold text-brand-dark dark:text-white">
                        <span className={`w-4 h-4 rounded-full border-2 flex items-center justify-center ${projectWeight === 0 ? 'border-brand-yellow' : 'border-gray-400'}`}>
                          {projectWeight === 0 && <span className="w-2 h-2 rounded-full bg-brand-yellow" />}
                        </span>
                        Yalnızca sınav
                      </div>
                      <p className="m-0 mt-1 text-xs text-gray-600 dark:text-gray-300">{examName} notu = sınav puanı (%100).</p>
                    </button>
                    <button id="wizard-step4-project-btn" type="button" role="radio" aria-checked={projectWeight > 0} onClick={() => setShowProjectModal(true)}
                      className={`text-left p-3.5 rounded-xl border-2 transition-all cursor-pointer ${projectWeight > 0 ? 'border-indigo-500 bg-white dark:bg-gray-900 shadow-sm' : 'border-gray-200 dark:border-gray-700 bg-white/60 dark:bg-gray-900/40 hover:border-gray-300'}`}>
                      <div className="flex items-center gap-2 text-sm font-bold text-brand-dark dark:text-white">
                        <span className={`w-4 h-4 rounded-full border-2 flex items-center justify-center ${projectWeight > 0 ? 'border-indigo-500' : 'border-gray-400'}`}>
                          {projectWeight > 0 && <span className="w-2 h-2 rounded-full bg-indigo-500" />}
                        </span>
                        Sınav + ek bileşenler
                        {projectWeight > 0 && <span className="ml-auto px-2 py-0.5 rounded-lg bg-indigo-100 dark:bg-indigo-950 text-indigo-800 dark:text-indigo-200 text-[11px]">Düzenle</span>}
                      </div>
                      <p className="m-0 mt-1 text-xs text-gray-600 dark:text-gray-300">
                        {projectWeight > 0
                          ? <>{examName} notu = sınav × <strong>%{examPart}</strong> + {formula}</>
                          : 'Proje, quiz, ödev, uygulama gibi bileşenleri ağırlıklarıyla ekleyin (örn. sınav %60 + proje %20 + quiz %20).'}
                      </p>
                    </button>
                  </div>
                  {projectWeight > 0 && (
                    <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-indigo-900 dark:text-indigo-200">
                      <span>Örnek: hepsinden 100 alan öğrenci → sınav {examPart}{gradeComponents.map(c => ` + ${c.name} ${c.weight}`).join('')} = 100 puan.</span>
                      <span className={complete < attended.length ? 'font-bold text-amber-700 dark:text-amber-300' : 'font-bold text-emerald-700 dark:text-emerald-300'}>
                        Tüm bileşen notları girilen: {complete} / {attended.length} öğrenci
                      </span>
                    </div>
                  )}
                </div>
              );
            })()}

            {/* Sınıf Listesinde Olmayan ve Elenen Öğrenciler Bildirim Bandı */}
            {uploadData && uploadData.matchingResult.unmatchedOptical.length > 0 && (
              <div className="mb-6 p-4 rounded-2xl bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200 flex items-start space-x-3">
                <AlertTriangle className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                <div>
                  <div className="font-bold">Ders Dışı / Sınıf Listesinde Yok:</div>
                  <p className="m-0 text-xs text-amber-800 dark:text-amber-300 mt-0.5">
                    {uploadData.matchingResult.unmatchedOptical.map(u => `${u.opticalStudent.studentNo} (${u.opticalStudent.studentFullName})`).join(', ')} optik kaydı sınıf listesinde bulunmadığı ve manuel eşleştirilmediği için değerlendirmeye dahil edilmemiştir.
                  </p>
                </div>
              </div>
            )}

            {/* Arama Kutusu */}
            <div className="mb-4 relative">
              <Search className="w-4 h-4 text-gray-400 absolute left-3.5 top-3" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Öğrenci ara numara veya isim..."
                className="w-full pl-10 pr-4 py-2.5 rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-brand-dark dark:text-gray-100 text-[13px] focus:border-brand-yellow outline-none focus:ring-4 focus:ring-brand-yellow/15 transition-shadow"
              />
            </div>

            {/* Tablo Sütunları: Öğrenci No, Ad Soyad, Kitapçık, Ham Puan, Eklemeler, Düzeltilmiş Puan, Harf Notu, İşlemler */}
            <div id="wizard-step4-grades-table" className="border border-gray-200 dark:border-gray-800 rounded-2xl overflow-x-auto mb-8">
              <table className="w-full min-w-max text-xs text-left">
                <thead className="bg-gray-50 dark:bg-gray-800/80 border-b border-gray-200 dark:border-gray-800 text-gray-600 dark:text-gray-300 font-bold">
                  <tr>
                    <th className="px-2.5 py-2.5">Öğrenci No</th>
                    <th className="px-2.5 py-2.5">Ad Soyad</th>
                    <th className="px-2.5 py-2.5 text-center">Kitapçık</th>
                    <th className="px-2.5 py-2.5 text-right">Ham Puan</th>
                    {gradeComponents.map(c => (
                      <th key={c.name} title={`${c.name} (%${c.weight})`} className="px-2.5 py-2.5 text-right leading-tight max-w-[90px]">{c.name.replace(/\s*\(.*\)$/, '')}<span className="block font-normal text-gray-400">%{c.weight}</span></th>
                    ))}
                    <th className="px-2.5 py-2.5 text-right">Bonus</th>
                    <th className="px-2.5 py-2.5 text-right font-bold">Nihai</th>
                    <th className="px-2.5 py-2.5 text-center">Harf</th>
                    <th className="px-2.5 py-2.5 text-center sticky right-0 bg-gray-50 dark:bg-gray-800">İşlemler</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
                  {filteredEvaluations.map((e) => {
                    const isAbsent = e.isEnabled === false || e.finalScore === -1 || e.rawScore === -1;
                    const bonusDiff = isAbsent ? 0 : (e.bonusScore ?? (projectWeight > 0 ? 0 : Math.max(0, e.finalScore - e.rawScore)));
                    const letter = isAbsent ? 'G' : (e.letterGrade || getLetterGrade(e.finalScore));

                    return (
                      <tr 
                        key={e.studentNo} 
                        className={`transition-colors ${
                          isAbsent 
                            ? 'bg-red-50/40 dark:bg-red-950/20 hover:bg-red-50/70 dark:hover:bg-red-950/30 opacity-85' 
                            : 'hover:bg-gray-50/70 dark:hover:bg-gray-800/50'
                        }`}
                      >
                        <td className="px-2.5 py-2 font-bold text-brand-dark dark:text-gray-100">{e.studentNo}</td>
                        <td className="px-2.5 py-2 text-gray-700 dark:text-gray-200 font-medium">
                          {e.studentFullName}
                          {isAbsent && (
                            <span className="ml-2 text-[11px] text-red-600 dark:text-red-400 font-bold">(Sınava Girmedi - Kilitli)</span>
                          )}
                        </td>
                        <td className="px-2.5 py-2 text-center">
                          <span className="px-2 py-0.5 rounded bg-gray-100 dark:bg-gray-800 text-gray-700 dark:text-gray-300 font-bold text-[11px]">{e.bookletType}</span>
                        </td>

                        {/* Ham Puan Sütunu */}
                        <td className="px-2.5 py-2 text-right font-semibold text-gray-700 dark:text-gray-300">
                          {isAbsent ? (
                            <span className="text-red-600 dark:text-red-400 font-bold">-1</span>
                          ) : (
                            e.rawScore
                          )}
                        </td>

                        {gradeComponents.map(c => {
                          const v = e.componentScores?.[c.name];
                          return (
                            <td key={c.name} className="px-2.5 py-2 text-right font-semibold text-indigo-700 dark:text-indigo-300">
                              {isAbsent ? <span className="text-gray-400 dark:text-gray-500 text-xs">-</span> : (v ?? <span className="text-amber-600 dark:text-amber-400 text-xs font-bold" title={`${c.name} notu girilmedi; hesapta 0 sayılıyor`}>girilmedi</span>)}
                            </td>
                          );
                        })}

                        {/* Eklemeler / Bonus Sütunu */}
                        <td className="px-2.5 py-2 text-right">
                          {isAbsent ? (
                            <span className="text-gray-400 dark:text-gray-500 text-xs">-</span>
                          ) : (
                            <div className="inline-flex items-center space-x-1">
                              <span className={`font-bold ${bonusDiff > 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-gray-400 dark:text-gray-500'}`}>
                                {bonusDiff > 0 ? `+${bonusDiff}` : '0'}
                              </span>
                              <button
                                type="button"
                                onClick={() => handleOpenIndividualBonus(e)}
                                title="Bu öğrenciye özel ek puan/itiraz düzenle"
                                className="p-1 text-gray-400 hover:text-amber-800 dark:hover:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-950/60 rounded-lg transition-colors cursor-pointer"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          )}
                        </td>

                        {/* Düzeltilmiş Puan Sütunu */}
                        <td className="px-2.5 py-2 text-right font-bold text-brand-dark dark:text-white text-sm">
                          {isAbsent ? (
                            <span className="text-red-600 dark:text-red-400 font-bold">-1</span>
                          ) : (
                            e.finalScore
                          )}
                        </td>

                        {/* Harf Notu Sütunu */}
                        <td className="px-2.5 py-2 text-center">
                          <span className={`px-2.5 py-0.5 rounded-lg font-bold text-xs border ${
                            isAbsent
                              ? 'bg-red-100 dark:bg-red-950 text-red-700 dark:text-red-300 border-red-300 dark:border-red-800'
                              : 'bg-amber-100 dark:bg-amber-950 text-amber-900 dark:text-amber-300 border-amber-300 dark:border-amber-800'
                          }`}>
                            {letter}
                          </span>
                        </td>

                        <td className="px-2.5 py-2 text-center sticky right-0 bg-white dark:bg-gray-900">
                          <div className="flex items-center justify-center space-x-1.5">
                            <button
                              type="button"
                              onClick={() => !isAbsent && handleOpenIndividualBonus(e)}
                              disabled={isAbsent}
                              title={isAbsent ? "Sınava girmeyen (-1) öğrenciler için puan düzenlenemez" : "Puan Düzenle"}
                              aria-label="Puan Düzenle"
                              className={`px-2.5 py-1 rounded-lg font-bold text-xs flex items-center space-x-1 transition-all border ${
                                isAbsent
                                  ? 'bg-gray-100/50 dark:bg-gray-800/40 text-gray-400 dark:text-gray-600 border-gray-200 dark:border-gray-800 cursor-not-allowed opacity-60'
                                  : 'bg-gray-100 dark:bg-gray-800 hover:bg-amber-100 dark:hover:bg-amber-950/60 text-gray-700 dark:text-gray-300 hover:text-amber-900 dark:hover:text-amber-300 border-gray-200 dark:border-gray-700 cursor-pointer'
                              }`}
                            >
                              <Edit3 className={`w-3 h-3 ${isAbsent ? 'text-gray-400 dark:text-gray-600' : 'text-amber-600 dark:text-amber-400'}`} />
                              <span className="hidden 2xl:inline">Puan Düzenle</span>
                            </button>
                            {isOpenEndedOrHybrid && (
                              <button
                                type="button"
                                onClick={() => !isAbsent && handleOpenQuestionScoresModal(e)}
                                disabled={isAbsent}
                                title="Yönerge Bölüm 3.3.3: Açık uçlu veya karma sınav için soru bazında puan gir"
                                className={`px-2.5 py-1 rounded-lg font-bold text-xs flex items-center space-x-1 transition-all border ${
                                  isAbsent
                                    ? 'bg-gray-100/50 dark:bg-gray-800/40 text-gray-400 dark:text-gray-600 border-gray-200 dark:border-gray-800 cursor-not-allowed opacity-60'
                                    : 'bg-indigo-50 dark:bg-indigo-950/60 hover:bg-indigo-100 text-indigo-800 dark:text-indigo-300 border-indigo-200 dark:border-indigo-800 cursor-pointer'
                                }`}
                              >
                                <span>Soru Puanı</span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => setSelectedStudentForReport(e)}
                              title="Öğrenci karnesi"
                              aria-label="Öğrenci karnesi"
                              className="px-2.5 py-1 rounded-lg bg-blue-50 dark:bg-blue-950/60 hover:bg-blue-100 dark:hover:bg-blue-900/60 text-blue-800 dark:text-blue-300 font-bold text-xs flex items-center space-x-1 transition-all cursor-pointer border border-blue-200 dark:border-blue-800"
                            >
                              <Eye className="w-3 h-3 text-blue-600 dark:text-blue-400" />
                              <span className="hidden 2xl:inline">Karne</span>
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Alt Kısımda Özet İstatistik Şeridi */}
            {statistics && (
              <div id="wizard-step4-stats-bar" className="p-4 bg-brand-bg dark:bg-gray-800/60 rounded-2xl border border-gray-200 dark:border-gray-700 grid grid-cols-2 sm:grid-cols-7 gap-3 text-center mb-8">
                <div>
                  <div className="text-xs text-gray-500 dark:text-gray-300 font-semibold">Giren Öğrenci</div>
                  <div className="text-base font-bold text-brand-dark dark:text-white">{statistics.totalEvaluatedStudents}</div>
                </div>
                <div>
                  <div className="text-xs text-gray-500 dark:text-gray-300 font-semibold">Girmeyen (Devamsız)</div>
                  <div className="text-base font-bold text-red-600 dark:text-red-400">
                    {evaluations.filter(e => e.isEnabled === false || e.finalScore === -1).length}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-gray-500 dark:text-gray-300 font-semibold">Ortalama Puan</div>
                  <div className="text-base font-bold text-amber-700 dark:text-amber-400">{statistics.classAverage}</div>
                </div>
                <div>
                  <div className="text-xs text-gray-500 dark:text-gray-300 font-semibold">Medyan</div>
                  <div className="text-base font-bold text-brand-dark dark:text-white">{statistics.median}</div>
                </div>
                <div>
                  <div className="text-xs text-gray-500 dark:text-gray-300 font-semibold">Std. Sapma</div>
                  <div className="text-base font-bold text-brand-dark dark:text-white">{statistics.standardDeviation}</div>
                </div>
                <div>
                  <div className="text-xs text-gray-500 dark:text-gray-300 font-semibold">En Yüksek</div>
                  <div className="text-base font-bold text-emerald-700 dark:text-emerald-400">{statistics.maxScore}</div>
                </div>
                <div>
                  <div className="text-xs text-gray-500 dark:text-gray-300 font-semibold">En Düşük</div>
                  <div className="text-base font-bold text-red-600 dark:text-red-400">{statistics.minScore}</div>
                </div>
              </div>
            )}

            {/* Yönerge Kuralı: Not Değişikliği Denetim İzi (Audit Log - ScoreChanges) Tablosu */}
            <div id="wizard-step4-audit-card" className="mb-8 border border-amber-200 dark:border-amber-800/80 rounded-2xl p-5 bg-amber-50/30 dark:bg-amber-950/20">
              <div className="flex items-center justify-between mb-3">
                <div>
                  <h3 className="text-sm font-bold text-brand-dark dark:text-white m-0">
                    Not Değişikliği Denetim İzi (Audit Log - ScoreChanges)
                  </h3>
                  <p className="text-xs text-gray-500 dark:text-gray-400 m-0 mt-0.5">
                    Yönerge gereği yapılan tüm manuel not değişiklikleri eski/yeni not, değiştiren öğretim elemanı, tarih ve zorunlu gerekçe ile kayıt altına alınır.
                  </p>
                </div>
                <span className="px-2.5 py-1 rounded-full bg-amber-100 dark:bg-amber-950 text-amber-900 dark:text-amber-300 text-xs font-bold border border-amber-300 dark:border-amber-800">
                  {scoreChangeLogs.length} Denetim Kaydı
                </span>
              </div>

              {scoreChangeLogs.length === 0 ? (
                <div className="text-xs text-gray-500 dark:text-gray-400 py-3 text-center bg-white dark:bg-gray-900 rounded-xl border border-gray-200 dark:border-gray-800">
                  Henüz manuel not değişikliği yapılmadı. Bir öğrencinin puanını düzenlediğinizde gerekçeli denetim kaydı burada listelenir.
                </div>
              ) : (
                <div className="border border-gray-200 dark:border-gray-800 rounded-xl overflow-hidden bg-white dark:bg-gray-900">
                  <table className="w-full text-xs text-left">
                    <thead className="bg-gray-50 dark:bg-gray-800 text-gray-600 dark:text-gray-300 font-bold border-b border-gray-200 dark:border-gray-800">
                      <tr>
                        <th className="px-3 py-2.5">Öğrenci</th>
                        <th className="px-3 py-2.5 text-center">Eski Not</th>
                        <th className="px-3 py-2.5 text-center">Yeni Not</th>
                        <th className="px-3 py-2.5">Değişiklik Gerekçesi</th>
                        <th className="px-3 py-2.5">Değiştiren & Tarih</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
                      {scoreChangeLogs.slice(0, 15).map((log) => (
                        <tr key={log.id} className="hover:bg-gray-50 dark:hover:bg-gray-800/40">
                          <td className="px-3 py-2 font-bold text-brand-dark dark:text-white">
                            {log.studentNumber} - {log.studentFullName}
                          </td>
                          <td className="px-3 py-2 text-center text-red-600 dark:text-red-400 font-bold">
                            {log.oldScore} {log.oldLetterGrade ? `(${log.oldLetterGrade})` : ''}
                          </td>
                          <td className="px-3 py-2 text-center text-emerald-600 dark:text-emerald-400 font-bold">
                            {log.newScore} {log.newLetterGrade ? `(${log.newLetterGrade})` : ''}
                          </td>
                          <td className="px-3 py-2 text-gray-700 dark:text-gray-200 font-medium">
                            {log.reason}
                          </td>
                          <td className="px-3 py-2 text-xs text-gray-500 dark:text-gray-400">
                            {log.changedByUserName} • {new Date(log.changedAt).toLocaleString('tr-TR')}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <div className="flex justify-between">
              <button
                onClick={() => setStep(3)}
                className="px-4 py-2.5 rounded-xl text-xs font-medium text-gray-600 dark:text-gray-300 bg-gray-100 dark:bg-gray-800 hover:bg-gray-200 dark:hover:bg-gray-700 transition-colors"
              >
                Geri
              </button>
              <button
                onClick={() => setStep(5)}
                className="px-6 py-2.5 rounded-xl bg-brand-yellow hover:bg-brand-yellowHover text-brand-dark font-bold text-xs shadow-md flex items-center space-x-2 transition-all cursor-pointer"
              >
                <span>Öğrenme Çıktılarına Geç</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        {/* ======================================================== */}
        {/* ADIM 5: ÖĞRENME ÇIKTILARI MATRİSİ & BİTİRİŞ             */}
        {/* ======================================================== */}
        {step === 5 && (
          <div className="bg-white dark:bg-gray-900 rounded-3xl p-6 sm:p-8 shadow-sm border border-gray-200 dark:border-gray-800">
            <h2 className="text-xl font-bold text-brand-dark dark:text-white mb-1">Adım 5: Sınav Kağıdı Yükleme ve Gemini AI ile Kazanım Eşleştirme</h2>
            <p className="text-xs text-gray-500 dark:text-gray-300 mb-6">
              Sınav kağıdınızı (PDF, Word/DOCX, Görsel veya Metin) yükleyin. Google Gemini AI soruları okuyarak dersin Bologna Öğrenme Çıktıları (ÖÇ) ile otomatik eşleştirecek ve matrisi dolduracaktır.
            </p>

            {/* KURAL 5: Sınav Kağıdı Yükleme & Gemini AI Analiz Paneli */}
            <div id="wizard-step5-upload-panel" className="mb-6 p-5 rounded-2xl bg-gradient-to-br from-purple-50/70 via-indigo-50/40 to-amber-50/50 dark:from-purple-950/30 dark:via-indigo-950/20 dark:to-amber-950/20 border-2 border-dashed border-purple-300 dark:border-purple-800/80">
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div className="flex items-start space-x-3.5">
                  <div className="p-3 rounded-2xl bg-purple-600 text-white shadow-md shrink-0">
                    <FileText className="w-6 h-6" />
                  </div>
                  <div>
                    <h3 className="text-sm font-bold text-brand-dark dark:text-white m-0">
                      Sınav Kağıdı Yükle (PDF, Word/DOCX, Görsel veya Metin)
                    </h3>
                    <p className="text-xs text-gray-600 dark:text-gray-300 mt-1 m-0">
                      Yüklenen sınav kağıdındaki her bir soru (Soru 1...Soru {questionCount}) backend'de okunarak dersin Bologna Öğrenme Çıktıları (ÖÇ-1, ÖÇ-2 vb.) ile Google Gemini API üzerinden otomatik eşleştirilir.
                    </p>
                    {examPaperFile && (
                      <div className="mt-2 inline-flex items-center space-x-2 px-3 py-1 rounded-lg bg-emerald-100 dark:bg-emerald-950 text-emerald-900 dark:text-emerald-300 text-xs font-bold border border-emerald-300 dark:border-emerald-800">
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                        <span>Seçilen Sınav Kağıdı: {examPaperFile.name}</span>
                        <button
                          type="button"
                          onClick={() => setExamPaperFile(null)}
                          className="text-emerald-700 hover:text-red-600 ml-1 cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                  <input
                    type="file"
                    id="exam-paper-upload"
                    accept=".pdf,.docx,.doc,.png,.jpg,.jpeg,.webp,.txt"
                    className="hidden"
                    onChange={(e) => setExamPaperFile(e.target.files?.[0] || null)}
                  />
                  <label
                    htmlFor="exam-paper-upload"
                    className="px-4 py-2.5 rounded-xl bg-white dark:bg-gray-800 border border-purple-300 dark:border-purple-700 hover:border-purple-500 text-xs font-bold text-purple-900 dark:text-purple-200 cursor-pointer shadow-sm transition-all"
                  >
                    {examPaperFile ? 'Dosyayı Değiştir' : 'Sınav Kağıdı Seç (PDF/DOCX/Görsel)'}
                  </label>

                  <button
                    type="button"
                    onClick={() => setShowExamTextInput(!showExamTextInput)}
                    className="px-3.5 py-2.5 rounded-xl bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-700 text-xs font-bold text-gray-700 dark:text-gray-200 cursor-pointer"
                  >
                    {showExamTextInput ? 'Metin Alanını Gizle' : 'Metin Olarak Yapıştır'}
                  </button>

                  <button
                    id="wizard-step5-ai-btn"
                    type="button"
                    disabled={aiLoading}
                    onClick={handleAiAutoMapOutcomes}
                    className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-purple-600 via-indigo-600 to-amber-500 hover:from-purple-700 hover:to-amber-600 text-white font-bold text-xs flex items-center space-x-1.5 shadow-md hover:shadow-lg transition-all cursor-pointer disabled:opacity-60"
                  >
                    <Sparkles className={`w-4 h-4 text-amber-300 ${aiLoading ? 'animate-spin' : ''}`} />
                    <span>{aiLoading ? 'Yapay Zeka sınav kağıdını okuyor ve kazanımları çıkarıyor...' : 'Gemini AI ile Otomatik Eşleştir'}</span>
                  </button>
                </div>
              </div>

              {aiLoading && (
                <div className="mt-4 p-4 rounded-2xl bg-purple-100/90 dark:bg-purple-950/60 border border-purple-300 dark:border-purple-700 flex items-center space-x-3 text-purple-900 dark:text-purple-200 text-xs font-bold animate-pulse">
                  <Sparkles className="w-5 h-5 text-purple-600 animate-spin flex-shrink-0" />
                  <span>Yapay Zeka sınav kağıdını okuyor ve kazanımları çıkarıyor...</span>
                </div>
              )}

              {showExamTextInput && (
                <div className="mt-4 pt-4 border-t border-purple-200/60 dark:border-purple-800/60">
                  <label className="block text-xs font-bold text-gray-700 dark:text-gray-300 mb-1.5">
                    Sınav Soruları Metni (İsteğe Bağlı - Dosya Yüklemeden veya Ek Olarak Yapıştırabilirsiniz):
                  </label>
                  <textarea
                    rows={4}
                    value={examPaperText}
                    onChange={(e) => setExamPaperText(e.target.value)}
                    placeholder="Örn:&#10;Soru 1: İkili arama ağacının (BST) en kötü durum zaman karmaşıklığı nedir?&#10;Soru 2: Dijkstra algoritması hangi problemi çözer?..."
                    className="w-full p-3 rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-[13px] text-brand-dark dark:text-gray-100 outline-none focus:border-brand-yellow focus:ring-4 focus:ring-brand-yellow/15 transition-shadow"
                  />
                </div>
              )}
            </div>

            {/* Gemini AI Soru Bazlı Bologna Kazanım Analiz Raporu (Hata ve Sonuçlar Doğrudan Bu Kutunun İçinde Gösterilir) */}
            <div id="wizard-step5-ai-report" className="mb-4 p-4 rounded-2xl bg-gray-50 dark:bg-gray-800/50 border border-gray-200 dark:border-gray-800">
              <div className="flex items-center justify-between mb-3">
                <span className="text-xs font-bold text-brand-dark dark:text-white flex items-center space-x-1.5">
                  <Sparkles className="w-4 h-4 text-purple-600" />
                  <span>Gemini AI Soru Bazlı Bologna Kazanım Analiz Raporu</span>
                </span>
              </div>

              {aiAnalysisError ? (
                <div className="p-4 rounded-xl bg-white dark:bg-gray-900 border border-amber-300 dark:border-amber-800/80 flex items-start space-x-3 text-xs">
                  <AlertTriangle className="w-5 h-5 text-amber-600 dark:text-amber-400 flex-shrink-0 mt-0.5" />
                  <div>
                    <div className="font-bold text-brand-dark dark:text-white mb-0.5">
                      Yapay Zeka Analiz Bildirimi
                    </div>
                    <p className="text-gray-600 dark:text-gray-300 m-0 leading-relaxed">
                      {aiAnalysisError}
                    </p>
                  </div>
                </div>
              ) : questionAnalyses.length > 0 ? (
                <>
                  {aiToastMessage && (
                    <div className="mb-3 p-3 rounded-xl bg-purple-50 dark:bg-purple-950/40 border border-purple-200 dark:border-purple-800 text-purple-900 dark:text-purple-200 text-xs font-bold flex items-center space-x-2">
                      <Sparkles className="w-4 h-4 text-purple-600 dark:text-purple-400 flex-shrink-0" />
                      <span>{aiToastMessage}</span>
                    </div>
                  )}
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 max-h-48 overflow-y-auto pr-1">
                    {questionAnalyses.map(qa => (
                      <div key={qa.questionNumber} className="p-2.5 rounded-xl bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700 text-xs">
                        <div className="flex items-center justify-between mb-1">
                          <span className="font-bold text-brand-dark dark:text-white">Soru {qa.questionNumber}</span>
                          <span className="px-2 py-0.5 rounded bg-amber-100 dark:bg-amber-950 text-amber-900 dark:text-amber-300 font-bold text-[11px]">
                            {(qa.matchedOutcomeCodes || []).join(', ')}
                          </span>
                        </div>
                        <p className="text-gray-500 dark:text-gray-400 m-0 line-clamp-2">{qa.questionSummary || qa.rationale}</p>
                      </div>
                    ))}
                  </div>
                </>
              ) : (
                <div className="p-4 rounded-xl bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 text-xs text-gray-500 dark:text-gray-400 text-center">
                  Sınav kağıdınızı yükleyip <strong>"Gemini AI ile Otomatik Eşleştir"</strong> butonuna tıkladığınızda soru bazlı kazanım analiz raporu bu alanda görüntülenecektir.
                </div>
              )}
            </div>

            {/* Bilgilendirme Rozeti: Yapay Zeka Modeli, KVKK Anonimleştirme & Öğretim Elemanı Nihai Kararı (Yönerge Bölüm 4) */}
            <div className="mb-4 p-3.5 rounded-2xl bg-blue-50 dark:bg-blue-950/50 border border-blue-200 dark:border-blue-800 text-blue-900 dark:text-blue-200 text-xs font-bold flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 shadow-sm">
              <div className="flex items-center space-x-2.5">
                <Info className="w-4 h-4 text-blue-600 dark:text-blue-400 flex-shrink-0" />
                <span>
                  <strong>Yönerge Bölüm 4 (Öğretim Elemanı Nihai Kararı):</strong> Yapay zeka eşleştirmeleri öneri niteliğindedir. Bir soruyu istediğiniz kadar ÖÇ ile eşleştirebilirsiniz; kutucuğa tıklayarak eşleştirmeyi ekleyip kaldırabilirsiniz. Sorunun puanı eşleştiği ÖÇ'ler arasında eşit paylaştırılır (toplam %100, çift sayım yapılmaz).
                </span>
              </div>
              <div className="flex items-center space-x-2 shrink-0">
                {isAiFallback && (
                  <span
                    className="px-2.5 py-1 rounded-lg bg-amber-100 dark:bg-amber-950 text-amber-900 dark:text-amber-200 text-[11px] font-bold border border-amber-300 dark:border-amber-800"
                    title="Gemini yanıt vermediği için eşleştirmeler kural tabanlı üretildi; dikkatle kontrol ediniz."
                  >
                    Kural tabanlı öneri
                  </span>
                )}
                <span className="px-2.5 py-1 rounded-lg bg-emerald-100 dark:bg-emerald-950 text-emerald-900 dark:text-emerald-200 text-[11px] font-bold border border-emerald-300 dark:border-emerald-800">
                  KVKK Kimliksizleştirildi
                </span>
              </div>
            </div>

            {/* Matris Tablosu: Solda Çıktı, Sağda 1'den 25'e Soru Kutucukları (Öğretim Elemanı Düzenleyebilir: Ekle / Kaldır) */}
            <div id="wizard-step5-matrix-table" className="border border-gray-200 dark:border-gray-800 rounded-2xl overflow-x-auto mb-8">
              <table className="w-full text-xs">
                <thead className="bg-gray-50 dark:bg-gray-800/80 border-b border-gray-200 dark:border-gray-800 text-gray-700 dark:text-gray-300">
                  <tr>
                    <th className="px-4 py-3 text-left w-64 min-w-[200px]">Öğrenme Çıktısı (Kazanım)</th>
                    {Array.from({ length: Math.max(1, questionCount || 25) }, (_, i) => (
                      <th key={i + 1} className="px-2 py-3 text-center min-w-[36px]">
                        S{i + 1}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
                  {outcomes.length === 0 ? (
                    <tr>
                      <td colSpan={26} className="px-4 py-8 text-center text-gray-500 dark:text-gray-400">
                        <Sparkles className="w-8 h-8 text-purple-400 mx-auto mb-2 animate-bounce" />
                        <p className="font-bold text-xs mb-1 text-gray-800 dark:text-gray-200">Bu dersin öğrenme çıktısı bulunamadı</p>
                        <p className="text-xs text-gray-400 max-w-lg mx-auto m-0">
                          Dersin öğrenme çıktıları Bologna'dan aktarıldığında burada listelenir ve sorularla elle eşleştirilebilir. İsterseniz sınav kağıdını yükleyip <strong>"Gemini AI ile Otomatik Eşleştir"</strong> ile öneri alabilirsiniz.
                        </p>
                      </td>
                    </tr>
                  ) : (
                    outcomes.map((outcome) => {
                      return (
                        <tr key={outcome.id} className="hover:bg-gray-50 dark:hover:bg-gray-800/50">
                          <td className="px-4 py-3 font-semibold text-gray-800 dark:text-gray-200">
                            <span className="font-bold text-amber-900 dark:text-amber-300 bg-amber-100 dark:bg-amber-950 px-2 py-0.5 rounded mr-2">
                              {outcome.code || outcome.id}
                            </span>
                            {outcome.description}
                          </td>
                          {Array.from({ length: Math.max(1, questionCount || 25) }, (_, i) => {
                            const soruNo = i + 1;
                            const matchedItem = mappings.find(m => m.questionNo === soruNo && m.outcomeId === outcome.id);
                            const isChecked = !!matchedItem;
                            const weightPct = matchedItem?.weightPercentage ?? 100;
                            return (
                              <td key={soruNo} className="px-1 py-2.5 text-center">
                                <button
                                  type="button"
                                  onClick={() => handleToggleMappingCell(soruNo, String(outcome.id))}
                                  aria-pressed={isChecked}
                                  title={`Soru ${soruNo} - ${outcome.code || outcome.id}: ${
                                    isChecked ? `Eşleştirildi (puan payı %${weightPct}) — Kaldırmak için tıklayın` : 'Eşleştirmek için tıklayın'
                                  }`}
                                  className={`w-7 h-7 rounded-lg text-[11px] font-bold flex items-center justify-center mx-auto cursor-pointer transition-all border ${
                                    isChecked
                                      ? 'bg-brand-yellow border-amber-500 text-brand-dark shadow-sm'
                                      : 'bg-gray-100 dark:bg-gray-800 border-gray-300 dark:border-gray-700 text-gray-400 hover:border-brand-yellow'
                                  }`}
                                >
                                  {isChecked ? <Check className="w-3.5 h-3.5" /> : ''}
                                </button>
                              </td>
                            );
                          })}
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            {/* Matris Altı Açıklama Notu (Legend) */}
            <div id="wizard-step5-legend" className="mb-8 p-4 sm:p-5 rounded-2xl bg-gray-50 dark:bg-gray-900/90 border border-amber-300/70 dark:border-amber-700/60 shadow-sm text-xs">
              <div className="flex items-start gap-2.5">
                <span className="inline-flex items-center justify-center w-7 h-7 rounded-lg bg-brand-yellow border border-amber-500 text-brand-dark shrink-0 shadow-sm">
                  <Check className="w-3.5 h-3.5" />
                </span>
                <p className="m-0 text-gray-700 dark:text-gray-200 leading-relaxed">
                  <strong className="text-brand-dark dark:text-amber-300">Eşleştirilmiş ÖÇ:</strong> Bir soru istenen sayıda kazanımla eşleştirilebilir. Sorunun puanı seçilen ÖÇ'ler arasında <strong>eşit</strong> paylaştırılır; toplam her zaman %100&apos;dür (çifte sayım yapılmaz). Örn. 1 ÖÇ → %100, 2 ÖÇ → %50 + %50, 3 ÖÇ → %33,3 + %33,3 + %33,3. Kutucuğun üzerine gelince sorunun o ÖÇ&apos;ye düşen payı görünür.
                </p>
              </div>
            </div>

            {finalizeError && (
              <div className="mt-6 p-4 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 text-red-700 dark:text-red-300 text-xs font-semibold flex items-center space-x-2">
                <AlertTriangle className="w-4 h-4 flex-shrink-0" />
                <span>{finalizeError}</span>
              </div>
            )}

            {/* Alt Eylem Butonları (Adım 3 Kuralı: Yalnızca Eşleştirme Başarılıysa Tek Ana Buton 'Eşleştirme Tablosunu Onayla' Çıkar) */}
            <div className="flex items-center justify-between">
              <button
                onClick={() => setStep(4)}
                className="px-4 py-2.5 rounded-xl text-xs font-medium text-gray-600 dark:text-gray-300 bg-gray-100 dark:bg-gray-800 hover:bg-gray-200 dark:hover:bg-gray-700 transition-colors cursor-pointer"
              >
                Geri
              </button>

              {outcomes.length > 0 && mappings.length === 0 && (
                <span className="text-xs text-gray-500 dark:text-gray-400">Kaydetmek için tablodan en az bir soru–öğrenme çıktısı eşleştirmesi seçiniz (elle veya yapay zeka önerisiyle).</span>
              )}
              {outcomes.length > 0 && mappings.length > 0 && !aiLoading && (
                <button
                  id="wizard-step5-approve-btn"
                  onClick={handleSaveAndGoToAnalysis}
                  disabled={loading}
                  className="px-8 py-3 rounded-xl bg-brand-yellow hover:bg-brand-yellowHover text-brand-dark font-bold text-sm shadow-lg flex items-center space-x-2 cursor-pointer transition-all disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <Check className="w-5 h-5 text-brand-dark stroke-[3]" />
                  <span>{loading ? 'Kaydediliyor...' : 'Eşleştirme Tablosunu Onayla'}</span>
                </button>
              )}
            </div>
          </div>
        )}

      </main>

      {/* Sınav + ek bileşenler (proje, quiz, ödev, uygulama) */}
      <GradeComponentsModal
        open={showProjectModal}
        onClose={() => setShowProjectModal(false)}
        examName={getExamTypeName(examType)}
        courseId={Number(courseId) || 0}
        students={evaluations.map(e => ({
          studentNo: e.studentNo,
          studentFullName: e.studentFullName,
          rawScore: e.rawScore,
          absent: e.isEnabled === false || e.finalScore === -1,
          componentScores: e.componentScores
        }))}
        initialComponents={gradeComponents}
        onApply={handleApplyComponents}
      />

      {/* Bonus Ekleme Modalı (Tüm Sınıfa) */}
      {showBonusModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
          <div className="bg-white dark:bg-gray-900 rounded-3xl max-w-sm w-full p-6 shadow-2xl border border-gray-200 dark:border-gray-800 animate-in fade-in">
            <div className="flex items-center justify-between pb-3 border-b border-gray-100 dark:border-gray-800 mb-3">
              <h3 className="text-base font-bold text-brand-dark dark:text-white m-0">Tüm Sınıfa Bonus Not Ekle</h3>
              <button
                type="button"
                onClick={() => setShowBonusModal(false)}
                className="text-gray-400 hover:text-gray-600 dark:hover:text-gray-300"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-gray-500 dark:text-gray-300 mb-3">Her öğrencinin ham puanına eklenecek bonus puan miktarını giriniz.</p>
            
            <div className="p-2.5 mb-4 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 rounded-xl text-xs text-amber-800 dark:text-amber-300 font-medium leading-relaxed">
              Sınava girmeyen (-1) öğrenciler bonus puan uygulamasından muaftır. Bonus, sınav ve bileşen notlarından ayrı bir ek puandır; öğrenci başına en fazla {MAX_BONUS_POINTS} puan verilebilir ve sınav notu 100'ü aşamaz.
            </div>

            <div className="mb-4">
              <label className="block text-xs font-bold text-gray-700 dark:text-gray-300 mb-1">Bonus Puan (+)</label>
              <input
                type="number"
                value={bonusAmount}
                min={-MAX_BONUS_POINTS}
                max={MAX_BONUS_POINTS}
                onChange={(e) => setBonusAmount(Number(e.target.value))}
                className="w-full px-3 py-2 rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-brand-dark dark:text-gray-100 text-sm font-medium outline-none focus:border-brand-yellow focus:ring-4 focus:ring-brand-yellow/15 transition-shadow"
              />
            </div>

            <div className="flex justify-end space-x-2">
              <button
                type="button"
                onClick={() => setShowBonusModal(false)}
                className="px-4 py-2 rounded-xl text-xs font-medium text-gray-600 dark:text-gray-300 bg-gray-100 dark:bg-gray-800 hover:bg-gray-200 dark:hover:bg-gray-700 transition-colors"
              >
                Vazgeç
              </button>
              <button
                type="button"
                onClick={handleApplyBonus}
                className="px-4 py-2 rounded-xl text-xs font-bold bg-brand-yellow hover:bg-brand-yellowHover text-brand-dark transition-colors"
              >
                Uygula
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Bireysel Öğrenci Not / Bonus Düzenleme Modalı */}
      {studentForIndividualBonus && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
          <div className="bg-white dark:bg-gray-900 rounded-3xl max-w-sm w-full p-6 shadow-2xl border border-gray-200 dark:border-gray-800 animate-in fade-in">
            <div className="flex items-center justify-between pb-3 border-b border-gray-100 dark:border-gray-800 mb-3">
              <div>
                <h3 className="text-sm font-bold text-brand-dark dark:text-white m-0">Öğrenciye Özel Puan Düzenleme</h3>
                <p className="text-xs text-gray-500 dark:text-gray-300 m-0 mt-0.5">{studentForIndividualBonus.studentFullName} ({studentForIndividualBonus.studentNo})</p>
              </div>
              <button
                type="button"
                onClick={() => setStudentForIndividualBonus(null)}
                className="text-gray-400 hover:text-gray-600 dark:hover:text-gray-300 p-1"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 mb-4">
              <div className="flex justify-between items-center text-xs p-2.5 bg-gray-50 dark:bg-gray-800/60 rounded-xl">
                <span className="text-gray-600 dark:text-gray-300 font-semibold">Ham Sınav Puanı:</span>
                <span className={`font-bold ${studentForIndividualBonus.finalScore === -1 ? 'text-red-600 dark:text-red-400 font-bold' : 'text-gray-900 dark:text-white'}`}>
                  {studentForIndividualBonus.finalScore === -1 ? 'GİRMEDİ (-1)' : studentForIndividualBonus.rawScore}
                </span>
              </div>

              {studentForIndividualBonus.finalScore === -1 && (
                <div className="p-2.5 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 rounded-xl text-xs text-red-600 dark:text-red-300">
                  Öğrenci sınava girmedi olarak işaretli. Puan belirleyip kaydettiğinizde öğrenci sınava girdi olarak aktifleştirilecek ve istatistiklere dahil edilecektir.
                </div>
              )}

              <div>
                <label className="block text-xs font-bold text-gray-700 dark:text-gray-300 mb-1">
                  {studentForIndividualBonus.finalScore === -1 ? 'Atanacak Sınav Notu (0 - 100)' : 'Ek Puan / İtiraz Düzeltmesi (±)'}
                </label>
                <input
                  type="number"
                  value={individualBonusAmount}
                  onChange={(e) => setIndividualBonusAmount(Number(e.target.value))}
                  className="w-full px-3 py-2 rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-brand-dark dark:text-gray-100 text-sm font-medium outline-none focus:border-brand-yellow focus:ring-4 focus:ring-brand-yellow/15 transition-shadow"
                  placeholder={studentForIndividualBonus.finalScore === -1 ? 'Örn: 65' : 'Örn: 5 veya -2'}
                />
                <span className="text-[11px] text-gray-400 dark:text-gray-400 mt-1 block">
                  {studentForIndividualBonus.finalScore === -1 
                    ? 'Girilen not doğrudan öğrencinin yeni sınav puanı olarak kaydedilir.'
                    : 'Negatif girilirse not kırılır, pozitif girilirse ek puan verilir.'}
                </span>
              </div>

              <div className="flex justify-between items-center text-xs p-2.5 bg-amber-50 dark:bg-amber-950/40 rounded-xl border border-amber-200 dark:border-amber-800">
                <span className="font-bold text-amber-900 dark:text-amber-300">Hesaplanan Yeni Not:</span>
                <span className="font-bold text-brand-dark dark:text-white text-base">
                  {Math.min(100, Math.max(0, (studentForIndividualBonus.rawScore < 0 ? 0 : studentForIndividualBonus.rawScore) + individualBonusAmount))}
                </span>
              </div>

              {/* Yönerge Kuralı: Zorunlu Değişiklik Gerekçesi (Audit Log - ScoreChanges) */}
              <div>
                <label className="block text-xs font-bold text-gray-700 dark:text-gray-300 mb-1">
                  Değişiklik Gerekçesi <span className="text-red-500">* (Zorunlu Denetim Kaydı)</span>
                </label>
                <textarea
                  rows={2}
                  required
                  value={scoreChangeReason}
                  onChange={(e) => {
                    setScoreChangeReason(e.target.value);
                    if (scoreChangeError) setScoreChangeError(null);
                  }}
                  placeholder="Örn: Açık uçlu 4. sorunun maddi toplama hatası düzeltildi / İtiraz dilekçesi incelendi..."
                  className="w-full px-3 py-2 rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-brand-dark dark:text-gray-100 text-[13px] outline-none focus:border-brand-yellow focus:ring-4 focus:ring-brand-yellow/15 transition-shadow"
                />
                {scoreChangeError && (
                  <p className="text-xs font-bold text-red-600 dark:text-red-400 mt-1 m-0">
                    {scoreChangeError}
                  </p>
                )}
              </div>
            </div>

            <div className="flex justify-end space-x-2">
              <button
                type="button"
                onClick={() => setStudentForIndividualBonus(null)}
                className="px-4 py-2 rounded-xl text-xs font-medium text-gray-600 dark:text-gray-300 bg-gray-100 dark:bg-gray-800 hover:bg-gray-200 dark:hover:bg-gray-700 transition-colors"
              >
                İptal
              </button>
              <button
                type="button"
                onClick={handleSaveIndividualBonus}
                className="px-4 py-2 rounded-xl text-xs font-bold bg-brand-yellow hover:bg-brand-yellowHover text-brand-dark transition-colors"
              >
                Kaydet & Güncelle
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Açık Uçlu / Karma Sınav Soru Bazlı Puan Girişi Modalı (Yönerge Bölüm 3.3.3) */}
      {studentForQuestionScores && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
          <div className="bg-white dark:bg-gray-900 rounded-3xl max-w-2xl w-full max-h-[85vh] flex flex-col p-6 shadow-2xl border border-gray-200 dark:border-gray-800">
            <div className="flex items-center justify-between pb-3 border-b border-gray-100 dark:border-gray-800 mb-3">
              <div>
                <h3 className="text-base font-bold text-brand-dark dark:text-white m-0">
                  Açık Uçlu / Karma Sınav — Soru Bazlı Puan Girişi
                </h3>
                <p className="text-xs text-gray-500 dark:text-gray-300 mt-0.5 m-0">
                  {studentForQuestionScores.studentFullName} ({studentForQuestionScores.studentNo}) için her sorudan alınan puanı giriniz.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setStudentForQuestionScores(null)}
                className="text-gray-400 hover:text-gray-600 p-1 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto grid grid-cols-2 sm:grid-cols-5 gap-2.5 p-1 my-2">
              {Array.from({ length: questionCount || 25 }, (_, idx) => {
                const qNum = idx + 1;
                return (
                  <div key={qNum} className="p-2.5 rounded-xl bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 text-xs">
                    <label className="block font-bold text-gray-600 dark:text-gray-300 mb-1">Soru {qNum}</label>
                    <input
                      type="number"
                      min={0}
                      max={100}
                      step="0.5"
                      value={questionScoreDrafts[qNum] ?? 0}
                      onChange={(e) => setQuestionScoreDrafts(prev => ({ ...prev, [qNum]: Number(e.target.value) }))}
                      className="w-full px-2 py-1.5 rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 font-bold text-brand-dark dark:text-white text-center"
                    />
                  </div>
                );
              })}
            </div>

            <div className="pt-3 border-t border-gray-100 dark:border-gray-800 space-y-3">
              <div className="flex items-center justify-between text-xs p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800">
                <span className="font-bold text-amber-900 dark:text-amber-300">Soru Puanları Toplamı (Yeni Sınav Notu):</span>
                <span className="text-base font-bold text-brand-dark dark:text-white">
                  {Math.min(100, Math.max(0, Math.round(Object.values(questionScoreDrafts).reduce((a, b) => a + Number(b || 0), 0) * 100) / 100))} Puan
                </span>
              </div>

              <div>
                <label className="block text-xs font-bold text-gray-700 dark:text-gray-300 mb-1">
                  Puanlama / Değişiklik Gerekçesi (Denetim Kaydı)
                </label>
                <input
                  type="text"
                  value={questionScoreReason}
                  onChange={(e) => setQuestionScoreReason(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-xs"
                />
              </div>

              <div className="flex justify-end space-x-2">
                <button
                  type="button"
                  onClick={() => setStudentForQuestionScores(null)}
                  className="px-4 py-2 rounded-xl text-xs font-bold bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-300 cursor-pointer"
                >
                  Vazgeç
                </button>
                <button
                  type="button"
                  onClick={handleSaveQuestionScoresModal}
                  className="px-5 py-2 rounded-xl text-xs font-bold bg-brand-yellow hover:bg-brand-yellowHover text-brand-dark shadow-md cursor-pointer"
                >
                  Soru Puanlarını Kaydet
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Bireysel Öğrenci Sınav Karnesi Modalı */}
      <StudentReportModal
        isOpen={!!selectedStudentForReport}
        onClose={() => setSelectedStudentForReport(null)}
        student={selectedStudentForReport}
        allStudents={evaluations}
        examTitle={getExamTypeName(examType)}
        totalQuestions={questionCount}
        classAverage={statistics?.classAverage}
        projectWeight={projectWeight}
        components={gradeComponents}
        outcomes={outcomes.map(o => ({
          code: o.code,
          description: o.description,
          questions: mappings
            .filter(m => String(m.outcomeId) === String(o.id))
            .map(m => ({ questionNumber: m.questionNo, weightPercentage: m.weightPercentage ?? 100 }))
        }))}
      />

    </div>
  );
};
