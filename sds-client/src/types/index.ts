export interface User {
  id: number;
  username: string;
  fullName: string;
  email: string;
  role: string;
  title?: string;
  department?: string;
}

export interface Course {
  id: number;
  code: string;
  name: string;
  department: string;
  academicYear: string;
  semester: string;
  examCount: number;
  instructorId?: number;
  instructorName?: string;
  assistantInstructorId?: number | null;
  assistantInstructorName?: string | null;
  isOwner?: boolean;
  isAssistant?: boolean;
  canManageAssistants?: boolean;
  /** Dersin bağlı olduğu dönemin durumu (dönem kaydı yoksa null). */
  termStatus?: 'Active' | 'Closed' | 'Archived' | null;
  /** Dönem kapalı/arşivli ise neden yeni sınav ve not değişikliği yapılamadığı. */
  termLockReason?: string | null;
}

export interface CourseDetail extends Course {
  instructorName: string;
  exams: ExamSummary[];
  learningOutcomes: LearningOutcome[];
}

export interface ExamSummary {
  id: number;
  title: string;
  examType: number; // 1: Vize, 2: Final, 3: Bütünleme, 4: Mazeret
  examFormat: number; // 1: CoktanSecmeli, 2: AcikUclu
  examDate: string;
  totalQuestions: number;
  maxScore: number;
  evaluatedStudentsCount: number;
  averageScore?: number;
}

export interface LearningOutcome {
  id: number | string;
  code: string;
  description: string;
}

export interface OpticalStudent {
  lineNumber: number;
  studentNo: string;
  studentFullName: string;
  bookletType: string;
  answers: string;
  examTypeChar?: string;
}

export interface RosterStudent {
  rowIndex: number;
  studentNo: string;
  fullName: string;
  department?: string;
}

export interface FuzzyCandidate {
  studentNo: string;
  fullName: string;
  editDistance: number;
  similarityPercentage: number;
}

export interface MatchingResult {
  matchedStudents: Array<{
    studentNo: string;
    fullName: string;
    opticalData: OpticalStudent;
    rosterData?: RosterStudent;
    /** Numara birebir tutmadı; benzerlik skoruyla önerildi — kullanıcı onayı gerekir */
    isSuspicious?: boolean;
    matchScore?: number;
    matchReason?: string;
  }>;
  unmatchedOptical: Array<{
    opticalStudent: OpticalStudent;
    reason: string;
    suggestedMatches: FuzzyCandidate[];
  }>;
  unmatchedRoster: RosterStudent[];
}

export interface WizardUploadResponse {
  opticalStudents: OpticalStudent[];
  rosterStudents: RosterStudent[];
  matchingResult: MatchingResult;
  detectedBookletTypes: string[];
  detectedAnswerKeys?: Record<string, string>;
  detectedQuestionCount: number;
  detectedExamType?: string;
}

export interface EvaluatedQuestion {
  questionNumber: number;
  givenAnswer: string;
  correctAnswer: string;
  isCorrect: boolean;
  isEmpty: boolean;
  isWrong: boolean;
  isCancelled?: boolean;
  earnedScore: number;
  maxScore?: number;
}

/** Sınav notuna katılan ek bileşen (örn. Proje %20). sourceExamId: notların alındığı sistemdeki quiz/proje sınavı. */
export interface GradeComponent {
  name: string;
  weight: number;
  sourceExamId?: number;
}

export interface EvaluationResult {
  studentNo: string;
  studentFullName: string;
  bookletType: string;
  correctCount: number;
  wrongCount: number;
  emptyCount: number;
  netScore: number;
  rawScore: number;
  finalScore: number;
  bonusScore?: number;
  /** Ek proje notu (0-100); yalnızca sınavda proje ağırlığı tanımlıysa */
  projectScore?: number;
  /** Ek bileşen notları (bileşen adı → 0-100); girilmeyen null/undefined. */
  componentScores?: Record<string, number | null | undefined>;
  letterGrade?: string;
  isAttended?: boolean;
  isEnabled?: boolean;
  questionResults?: EvaluatedQuestion[];
  warnings?: string[];
}

export interface ExamStatistics {
  totalEvaluatedStudents: number;
  absentStudentsCount?: number;
  classAverage: number;
  median: number;
  modes: number[];
  standardDeviation: number;
  minScore: number;
  maxScore: number;
  passRate?: number;
  letterGradeDistribution?: Record<string, number>;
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
  distractorAnalysis: Array<{
    questionNumber: number;
    correctOption: string;
    totalResponses: number;
    optionDistributions: Record<string, { selectionCount: number; percentage: number }>;
    booklets?: Array<{
      bookletType: string;
      correctOption: string;
      totalResponses: number;
      optionDistributions: Record<string, { selectionCount: number; percentage: number }>;
    }>;
  }>;
}
