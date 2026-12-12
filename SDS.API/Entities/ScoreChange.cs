namespace SDS.API.Entities;

public class ScoreChange
{
    public int Id { get; set; }
    public int? ExamId { get; set; }
    public string CourseCode { get; set; } = string.Empty;
    public string ExamTitle { get; set; } = string.Empty;
    public string StudentNumber { get; set; } = string.Empty;
    public string StudentFullName { get; set; } = string.Empty;
    public int? QuestionNumber { get; set; }
    public decimal OldScore { get; set; }
    public decimal NewScore { get; set; }
    public string? OldLetterGrade { get; set; }
    public string? NewLetterGrade { get; set; }
    public string Reason { get; set; } = string.Empty; // Zorunlu Değişiklik Gerekçesi
    public int ChangedByUserId { get; set; }
    public string ChangedByUserName { get; set; } = string.Empty;
    public string ChangedByRole { get; set; } = string.Empty;
    public DateTime ChangedAt { get; set; } = DateTime.UtcNow;
}
