namespace SDS.API.Entities;

public class ExamArchiveSnapshot
{
    public int Id { get; set; }
    public int? ExamId { get; set; }
    public string CourseCode { get; set; } = string.Empty;
    public string CourseName { get; set; } = string.Empty;
    public string Department { get; set; } = string.Empty;
    public string AcademicYear { get; set; } = "2026-2027";
    public string Semester { get; set; } = "Güz";
    public string ExamType { get; set; } = "Vize";
    public string VersionTag { get; set; } = "v1.0 - Kesinleşmiş Dönem Arşivi";
    public string FrozenOutcomesJson { get; set; } = "[]";
    public string FrozenGradingScalesJson { get; set; } = "[]";
    public string FrozenStatsJson { get; set; } = "{}";
    public bool IsLocked { get; set; } = true;
    public string ArchivedByUserName { get; set; } = string.Empty;
    public DateTime ArchivedAt { get; set; } = DateTime.UtcNow;
}
