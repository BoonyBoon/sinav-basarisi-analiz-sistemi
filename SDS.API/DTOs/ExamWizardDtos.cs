using SDS.API.Entities;
using SDS.API.Services;

namespace SDS.API.DTOs;

public class AnswerKeyInputDto
{
    public string BookletType { get; set; } = "A";
    public string Answers { get; set; } = string.Empty;
    public string? Description { get; set; }
}

public class OutcomeMappingInputDto
{
    public int QuestionNumber { get; set; }
    public int LearningOutcomeId { get; set; }
    /// <summary>İstemcideki ham çıktı anahtarı (veritabanı Id'si veya AI'nın döndürdüğü kimlik).</summary>
    public string? LearningOutcomeKey { get; set; }
    /// <summary>Bologna çıktı kodu (örn. "ÖÇ2"). Eşleştirme yalnızca dersin aktif Bologna çıktılarına yapılır.</summary>
    public string? LearningOutcomeCode { get; set; }
    public decimal MaxPoint { get; set; } = 5.0m;
    public decimal WeightPercentage { get; set; } = 100.0m;
}

public class WizardUploadResponseDto
{
    public List<ParsedOpticalStudentDto> OpticalStudents { get; set; } = new();
    public List<ExcelStudentDto> RosterStudents { get; set; } = new();
    public StudentMatchingResultDto MatchingResult { get; set; } = new();
    public List<string> DetectedBookletTypes { get; set; } = new();
    public Dictionary<string, string> DetectedAnswerKeys { get; set; } = new();
    public int DetectedQuestionCount { get; set; }
    public string? DetectedExamType { get; set; }
}

public class WizardEvaluateRequestDto
{
    public List<ParsedOpticalStudentDto> OpticalStudents { get; set; } = new();
    public List<ExcelStudentDto>? RosterStudents { get; set; }
    public List<AnswerKeyInputDto> AnswerKeys { get; set; } = new();
    public List<ExcelBonusGradeDto>? BonusGrades { get; set; }
    public List<int>? CancelledQuestions { get; set; }
    public decimal WrongAnswerPenalty { get; set; } = 0.0m;
    public decimal? DefaultQuestionPoint { get; set; }
    public int TotalQuestions { get; set; } = 20;
    /// <summary>Kitapçıklar arası soru/şık eşleştirmesi; istatistikler ana kitapçığa (A) göre hesaplanır.</summary>
    public List<BookletMappingDto>? BookletMappings { get; set; }
}

public class WizardEvaluateResponseDto
{
    public List<StudentEvaluationDto> Evaluations { get; set; } = new();
    public ExamStatisticsReportDto Statistics { get; set; } = new();
}

public class WizardFinalizeRequestDto
{
    public int CourseId { get; set; }
    public string Title { get; set; } = string.Empty;
    public ExamType ExamType { get; set; } = ExamType.Midterm;
    public ExamFormat ExamFormat { get; set; } = ExamFormat.MultipleChoice;
    public DateTime ExamDate { get; set; } = DateTime.UtcNow;
    public int TotalQuestions { get; set; } = 20;
    public decimal MaxScore { get; set; } = 100.0m;
    public int? OpticalFormatSettingId { get; set; }
    public decimal WrongAnswerPenalty { get; set; } = 0.0m;
    public decimal DefaultQuestionPoint { get; set; } = 5.0m;
    /// <summary>Ek projenin sınav notundaki ağırlığı (%), 0 = proje yok.</summary>
    public int ProjectWeight { get; set; } = 0;
    /// <summary>Ek bileşenler (proje, quiz, ödev...). Boşsa ProjectWeight tek bir "Proje" bileşeni sayılır.</summary>
    public List<GradeComponentDto>? Components { get; set; }

    public List<AnswerKeyInputDto> AnswerKeys { get; set; } = new();
    public List<StudentEvaluationDto> Evaluations { get; set; } = new();
    public List<OutcomeMappingInputDto>? OutcomeMappings { get; set; }

    /// <summary>Öğretim elemanı şüpheli (numarası birebir tutmayan) optik–liste eşleşmelerini onayladı mı? (Yönerge 3.3)</summary>
    public bool SuspiciousMatchesConfirmed { get; set; }
    public int SuspiciousMatchCount { get; set; }
    /// <summary>Cevap anahtarının kaynağı: "Manual" veya "AI" (AI ise öğretim elemanı onayıyla kesinleşir).</summary>
    public string? AnswerKeySource { get; set; }
    public string? AiModelVersion { get; set; }

    /// <summary>Öğretim elemanı oluşan cevap anahtarını gördü ve onayladı mı? Onaysız değerlendirme kesinleşmez (Teslim Gereksinimleri 3).</summary>
    public bool AnswerKeyApproved { get; set; }

    /// <summary>Kitapçıklar arası soru/şık eşleştirmesi (A dışındaki her kitapçık için).</summary>
    public List<BookletMappingDto>? BookletMappings { get; set; }
    /// <summary>Birden fazla kitapçıkta öğretim elemanı eşleştirmeyi kontrol edip onayladı mı? (Teslim Gereksinimleri 9)</summary>
    public bool BookletMappingsApproved { get; set; }
}

public class WizardFinalizeResponseDto
{
    public int ExamId { get; set; }
    public string Message { get; set; } = string.Empty;
    public int SavedStudentsCount { get; set; }
}

public class RecordScoreChangeDto
{
    public int? ExamId { get; set; }
    public string CourseCode { get; set; } = string.Empty;
    public string ExamTitle { get; set; } = string.Empty;
    public string StudentNumber { get; set; } = string.Empty;
    public string StudentFullName { get; set; } = string.Empty;
    public int? QuestionNumber { get; set; }
    public decimal OldScore { get; set; }
    public decimal NewScore { get; set; }
    public string Reason { get; set; } = string.Empty;
}

public class UpdateAiImprovementDto
{
    public string? RecommendationText { get; set; }
    public string? InstructorActionNote { get; set; }
    public string? Status { get; set; }
}

public class CreateArchiveSnapshotDto
{
    public int? ExamId { get; set; }
    public string CourseCode { get; set; } = string.Empty;
    public string CourseName { get; set; } = string.Empty;
    public string Department { get; set; } = string.Empty;
    public string AcademicYear { get; set; } = "2026-2027";
    public string Semester { get; set; } = "Güz";
    public string ExamType { get; set; } = "Vize";
    public string? VersionTag { get; set; }
    public string? FrozenOutcomesJson { get; set; }
    public string? FrozenStatsJson { get; set; }
}

/// <summary>Sınav notuna katılan ek bileşen (örn. "Proje" %20). SourceExamId: notların alındığı sistemdeki bileşen sınavı.</summary>
public class GradeComponentDto
{
    public string Name { get; set; } = string.Empty;
    public int Weight { get; set; }
    public int? SourceExamId { get; set; }
}
