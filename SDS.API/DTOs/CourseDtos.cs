using SDS.API.Entities;

namespace SDS.API.DTOs;

public class CreateCourseDto
{
    public string Code { get; set; } = string.Empty;
    public string Name { get; set; } = string.Empty;
    public string Department { get; set; } = "Bilgisayar Mühendisliği";
    public string AcademicYear { get; set; } = "2026-2027";
    public string Semester { get; set; } = "Güz";
}

public class CourseSummaryDto
{
    public int Id { get; set; }
    public string Code { get; set; } = string.Empty;
    public string Name { get; set; } = string.Empty;
    public string Department { get; set; } = string.Empty;
    public string AcademicYear { get; set; } = string.Empty;
    public string Semester { get; set; } = string.Empty;
    public int ExamCount { get; set; }
    public int? InstructorId { get; set; }
    public string InstructorName { get; set; } = string.Empty;
    public int? AssistantInstructorId { get; set; }
    public string? AssistantInstructorName { get; set; }
    public bool IsOwner { get; set; } = true;
    public bool IsAssistant { get; set; } = false;
    public bool CanManageAssistants { get; set; } = true;
    /// <summary>Bağlı dönemin durumu: Active, Closed, Archived (dönem kaydı yoksa null).</summary>
    public string? TermStatus { get; set; }
    /// <summary>Dönem kapalı/arşivli ise yeni sınav ve not değişikliğinin neden kapalı olduğu.</summary>
    public string? TermLockReason { get; set; }
}

public class CourseDetailDto
{
    public int Id { get; set; }
    public string Code { get; set; } = string.Empty;
    public string Name { get; set; } = string.Empty;
    public string Department { get; set; } = string.Empty;
    public string AcademicYear { get; set; } = string.Empty;
    public string Semester { get; set; } = string.Empty;
    public int? InstructorId { get; set; }
    public string InstructorName { get; set; } = string.Empty;
    public int? AssistantInstructorId { get; set; }
    public string? AssistantInstructorName { get; set; }
    public bool IsOwner { get; set; } = true;
    public bool IsAssistant { get; set; } = false;
    public bool CanManageAssistants { get; set; } = true;
    /// <summary>Bağlı dönemin durumu: Active, Closed, Archived (dönem kaydı yoksa null).</summary>
    public string? TermStatus { get; set; }
    /// <summary>Dönem kapalı/arşivli ise yeni sınav ve not değişikliğinin neden kapalı olduğu.</summary>
    public string? TermLockReason { get; set; }
    public List<ExamDetailSummaryDto> Exams { get; set; } = new();
    public List<LearningOutcomeSummaryDto> LearningOutcomes { get; set; } = new();
}

public class AssignAssistantRequestDto
{
    public int? AssistantInstructorId { get; set; }
}

public class ExamDetailSummaryDto
{
    public int Id { get; set; }
    public string Title { get; set; } = string.Empty;
    public ExamType ExamType { get; set; }
    public ExamFormat ExamFormat { get; set; }
    public DateTime ExamDate { get; set; }
    public int TotalQuestions { get; set; }
    public decimal MaxScore { get; set; }
    public int EvaluatedStudentsCount { get; set; }
    public decimal? AverageScore { get; set; }
}

public class LearningOutcomeSummaryDto
{
    public int Id { get; set; }
    public string Code { get; set; } = string.Empty;
    public string Description { get; set; } = string.Empty;
}

public class StudentTermGradeDto
{
    public string StudentNo { get; set; } = string.Empty;
    public string FullName { get; set; } = string.Empty;
    public decimal MidtermScore { get; set; } = -1m;
    public decimal FinalScore { get; set; } = -1m;
    public decimal? ResitScore { get; set; }
    public decimal EffectiveFinalScore { get; set; } = -1m;
    public decimal TermAverage { get; set; }
    public string LetterGrade { get; set; } = "FF";
    public bool IsPassed { get; set; }
}

public class TermAnalysisDto
{
    public int CourseId { get; set; }
    public string CourseCode { get; set; } = string.Empty;
    public string CourseName { get; set; } = string.Empty;
    public string Department { get; set; } = string.Empty;
    public string InstructorName { get; set; } = string.Empty;
    public bool IsOwner { get; set; } = true;
    public int MidtermWeight { get; set; } = 40;
    public int FinalWeight { get; set; } = 60;
    public decimal VizeAverage { get; set; }
    public decimal FinalAverage { get; set; }
    public decimal GeneralAverage { get; set; }
    public int PassRate { get; set; }
    /// <summary>Dönem raporunun Dekanlığa gönderildiği an (gönderilmediyse null).</summary>
    public DateTime? TermReportSentToDeanAt { get; set; }
    public string? TermReportSentByUserName { get; set; }
    /// <summary>Raporu Dekanlığa gönderebilir mi? (yalnızca sorumlu öğretim elemanı)</summary>
    public bool CanSendToDean { get; set; }
    /// <summary>Rapor Dekanlık tarafından salt okunur görüntüleniyor.</summary>
    public bool IsDeanView { get; set; }
    public List<StudentTermGradeDto> Students { get; set; } = new();
    /// <summary>
    /// Değerlendirme planı (Teslim Gereksinimleri 7): her grubun (ara sınav / final-bütünleme) dönem notuna katkısı ve
    /// grubun içindeki bileşenler (sınav, proje, quiz, ödev...) ile grup içi ağırlıkları.
    /// </summary>
    public List<EvaluationGroupDto> EvaluationPlan { get; set; } = new();
    public string BonusPolicy { get; set; } = string.Empty;
}


public class EvaluationGroupDto
{
    public string Group { get; set; } = string.Empty;          // "Ara Sınav Grubu", "Final / Bütünleme Grubu"
    public int TermWeight { get; set; }                         // dönem notuna katkı (%)
    public string? ExamTitle { get; set; }
    public bool IsDefined { get; set; }
    public List<EvaluationComponentDto> Components { get; set; } = new();
    public int ComponentWeightTotal { get; set; }               // grup içi toplam (her zaman %100 olmalı)
}

public class EvaluationComponentDto
{
    public string Name { get; set; } = string.Empty;
    public int GroupWeight { get; set; }                        // grup içi ağırlık (%)
    public decimal EffectiveTermWeight { get; set; }            // dönem notuna etkin katkı (%) = grup × grup içi
}
