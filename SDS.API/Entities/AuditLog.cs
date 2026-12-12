namespace SDS.API.Entities;

/// <summary>
/// Yönerge 6: Kritik işlemler, not değişiklikleri ve yardımcı atamaları için genel denetim kaydı.
/// (Not değişiklikleri ayrıca ayrıntılı olarak ScoreChanges tablosunda da tutulur.)
/// </summary>
public class AuditLog
{
    public int Id { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public int? UserId { get; set; }
    public string UserName { get; set; } = string.Empty;
    public string UserRole { get; set; } = string.Empty;
    public string Action { get; set; } = string.Empty;      // Örn: DeanTransferred, AssistantAssigned, GradeChanged
    public string EntityType { get; set; } = string.Empty;  // Örn: User, Course, Exam, StudentExamResult
    public string? EntityId { get; set; }
    public string? CourseCode { get; set; }
    public string? Department { get; set; }
    public string? OldValue { get; set; }
    public string? NewValue { get; set; }
    public string? Reason { get; set; }
    public string? IpAddress { get; set; }
}
