namespace SDS.API.DTOs;

public class ParsedOpticalStudentDto
{
    public int LineNumber { get; set; }
    public string StudentNo { get; set; } = string.Empty;
    public string StudentFullName { get; set; } = string.Empty;
    public string BookletType { get; set; } = "A";
    public string Answers { get; set; } = string.Empty;
    public string? TcNo { get; set; }
    public string? ClassCode { get; set; }
    public string? ExamTypeChar { get; set; }
    public string RawLine { get; set; } = string.Empty;
    public bool IsAnswerKey { get; set; }
}

public class ExcelStudentDto
{
    public int RowIndex { get; set; }
    public string StudentNo { get; set; } = string.Empty;
    public string FullName { get; set; } = string.Empty;
    public string? Department { get; set; }
    public string? Email { get; set; }
}

public class ExcelBonusGradeDto
{
    public int RowIndex { get; set; }
    public string StudentNo { get; set; } = string.Empty;
    public string? FullName { get; set; }
    public decimal BonusScore { get; set; }
    public string? Notes { get; set; }
}

public class FuzzyMatchCandidateDto
{
    public string StudentNo { get; set; } = string.Empty;
    public string FullName { get; set; } = string.Empty;
    public int EditDistance { get; set; }
    public double SimilarityPercentage { get; set; }
}

public class UnmatchedOpticalItemDto
{
    public ParsedOpticalStudentDto OpticalStudent { get; set; } = null!;
    public string Reason { get; set; } = "Sınıf listesinde bulunamadı";
    public List<FuzzyMatchCandidateDto> SuggestedMatches { get; set; } = new();
}

public class StudentMatchingResultDto
{
    public List<MatchedStudentPairDto> MatchedStudents { get; set; } = new();
    public List<UnmatchedOpticalItemDto> UnmatchedOptical { get; set; } = new();
    public List<ExcelStudentDto> UnmatchedRoster { get; set; } = new();
}

public class MatchedStudentPairDto
{
    public string StudentNo { get; set; } = string.Empty;
    public string FullName { get; set; } = string.Empty;
    public ParsedOpticalStudentDto OpticalData { get; set; } = null!;
    public ExcelStudentDto? RosterData { get; set; }

    /// <summary>Numara birebir tutmadı, benzerlik skoruyla önerildi: kullanıcı onayı olmadan birleştirilmez (Yönerge 3.3).</summary>
    public bool IsSuspicious { get; set; }
    public double MatchScore { get; set; } = 100.0;
    public string? MatchReason { get; set; }
}

public class EvaluatedQuestionDto
{
    public int QuestionNumber { get; set; }
    public string GivenAnswer { get; set; } = string.Empty;
    public string CorrectAnswer { get; set; } = string.Empty;
    public bool IsCorrect { get; set; }
    public bool IsEmpty { get; set; }
    public bool IsWrong { get; set; }
    public bool IsCancelled { get; set; }
    public decimal EarnedScore { get; set; }
    public decimal MaxScore { get; set; }
}

public class StudentEvaluationDto
{
    public string StudentNo { get; set; } = string.Empty;
    public string StudentFullName { get; set; } = string.Empty;
    public string BookletType { get; set; } = "A";
    public int CorrectCount { get; set; }
    public int WrongCount { get; set; }
    public int EmptyCount { get; set; }
    public decimal NetScore { get; set; }
    public decimal RawScore { get; set; }
    public decimal FinalScore { get; set; }
    public string? LetterGrade { get; set; }
    public bool IsAttended { get; set; } = true;
    public bool IsEnabled { get; set; } = true;
    /// <summary>Ek proje notu (0-100), yalnızca sınavda proje ağırlığı tanımlıysa.</summary>
    public decimal? ProjectScore { get; set; }
    /// <summary>Bileşen adı → not (0-100). Girilmeyen bileşen null'dır ve hesapta 0 sayılır.</summary>
    public Dictionary<string, decimal?>? ComponentScores { get; set; }
    public List<EvaluatedQuestionDto> QuestionResults { get; set; } = new();
    /// <summary>Kullanıcının kontrol etmesi gereken durumlar (bilinmeyen kitapçık, çift işaretleme vb.).</summary>
    public List<string> Warnings { get; set; } = new();
}

public class QuestionSuccessRateDto
{
    public int QuestionNumber { get; set; }
    public int TotalStudents { get; set; }
    public int CorrectAnswersCount { get; set; }
    public double SuccessPercentage { get; set; }
    public bool IsCancelled { get; set; }
    /// <summary>
    /// Madde Güçlük İndeksi (p = Doğru Cevap Sayısı / Toplam Katılan Öğrenci Sayısı, 0.00..1.00)
    /// </summary>
    public double DifficultyIndex { get; set; }
    /// <summary>
    /// Ayırt Edicilik İndeksi (r = Üst %27 Doğru Oranı - Alt %27 Doğru Oranı, -1.00..1.00)
    /// </summary>
    public double DiscriminationIndex { get; set; }
    public string DifficultyInterpretation { get; set; } = "Orta";
    public string DiscriminationInterpretation { get; set; } = "İyi Ayırt Edici";
    /// <summary>Üst ve alt grupların her birindeki öğrenci sayısı (sınav puanına göre en iyi / en zayıf %27).</summary>
    public int GroupSize { get; set; }
    /// <summary>Üst gruptan soruyu doğru yapan öğrenci sayısı.</summary>
    public int UpperGroupCorrect { get; set; }
    /// <summary>Alt gruptan soruyu doğru yapan öğrenci sayısı.</summary>
    public int LowerGroupCorrect { get; set; }
}

public class OutcomeAnalysisItemDto
{
    public int OutcomeId { get; set; }
    public string Code { get; set; } = string.Empty;
    public string Description { get; set; } = string.Empty;
    public int MeasuredQuestionCount { get; set; }
    public decimal TotalMaxScore { get; set; }
    public double SuccessPercentage { get; set; }
    public int EvaluatedStudentCount { get; set; }
    /// <summary>
    /// "Ölçüldü" veya "Ölçülmedi / Yetersiz veri"
    /// </summary>
    public string Status { get; set; } = "Ölçüldü";
    public List<int> QuestionNumbers { get; set; } = new();
    public string CalculationFormula { get; set; } = string.Empty;
    /// <summary>ÖÇ başarısını oluşturan her sorunun dökümü (ekranda okunabilir tablo için).</summary>
    public List<OutcomeQuestionContributionDto> QuestionBreakdown { get; set; } = new();
}

public class OutcomeQuestionContributionDto
{
    public int QuestionNumber { get; set; }
    /// <summary>Sorunun sınıf başarısı (%).</summary>
    public double SuccessPercentage { get; set; }
    /// <summary>Sorunun tam puanı.</summary>
    public decimal QuestionMaxPoint { get; set; }
    /// <summary>Sorunun puanından bu ÖÇ'ye düşen pay (%).</summary>
    public decimal WeightPercentage { get; set; }
    /// <summary>Bu ÖÇ'ye düşen puan (tam puan × pay).</summary>
    public decimal SharePoint { get; set; }
}

public class OptionDistributionDto
{
    public int SelectionCount { get; set; }
    public double Percentage { get; set; }
}

public class QuestionDistractorAnalysisDto
{
    public int QuestionNumber { get; set; }
    public string CorrectOption { get; set; } = string.Empty;
    public int TotalResponses { get; set; }
    // A, B, C, D, E, Empty, Cancelled
    public Dictionary<string, OptionDistributionDto> OptionDistributions { get; set; } = new();
    // Kitapçık bazında şık dağılımı: kitapçıklarda doğru şık farklı olduğundan çeldirici analizi kitapçık başına yapılır.
    public List<BookletDistractorDto> Booklets { get; set; } = new();
}

public class BookletDistractorDto
{
    public string BookletType { get; set; } = "A";
    public string CorrectOption { get; set; } = string.Empty;
    public int TotalResponses { get; set; }
    public Dictionary<string, OptionDistributionDto> OptionDistributions { get; set; } = new();
}

public class ExamStatisticsReportDto
{
    public int TotalEvaluatedStudents { get; set; }
    public int AbsentStudentsCount { get; set; }
    public decimal ClassAverage { get; set; }
    public decimal Median { get; set; }
    public List<decimal> Modes { get; set; } = new();
    public decimal StandardDeviation { get; set; }
    public decimal MinScore { get; set; }
    public decimal MaxScore { get; set; }
    public double PassRate { get; set; }
    public Dictionary<string, int> LetterGradeDistribution { get; set; } = new();

    public List<QuestionSuccessRateDto> QuestionSuccessRates { get; set; } = new();
    public List<QuestionDistractorAnalysisDto> DistractorAnalysis { get; set; } = new();
    public List<OutcomeAnalysisItemDto> OutcomeAnalysis { get; set; } = new();
}
