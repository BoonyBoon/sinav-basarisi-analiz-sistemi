namespace SDS.API.Entities;

public class Course
{
    public int Id { get; set; }
    public string Code { get; set; } = string.Empty; // Örn: BLM201, EEM305
    public string Name { get; set; } = string.Empty;
    public string Department { get; set; } = string.Empty;
    public string AcademicYear { get; set; } = string.Empty; // Örn: "2026-2027"
    public string Semester { get; set; } = string.Empty; // Güz, Bahar, Yaz
    public int? InstructorId { get; set; }
    public int? AssistantInstructorId { get; set; }
    /// <summary>
    /// Bologna katalogundan yeni aktarılan ve henüz bir öğretim elemanına açıkça atanmamış dersler false olarak işaretlenir.
    /// Bölüm Başkanı veya Dekanlık 'Hocaya Ata' işlemi yaptığında true olur ve ilgili hocanın Ana Sayfa (Dashboard) listesinde görünür.
    /// </summary>
    public bool IsInstructorAssigned { get; set; } = false;
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;

    /// <summary>
    /// Dönem raporunun Dekanlığa gönderildiği an. Gönderilmeden Dekanlık dersin dönem sonuçlarını (ortalamalar, sınavlar, dönem raporu) göremez.
    /// </summary>
    public DateTime? TermReportSentToDeanAt { get; set; }
    public string? TermReportSentByUserName { get; set; }

    // Navigation properties
    public User? Instructor { get; set; }
    public User? AssistantInstructor { get; set; }
    public ICollection<Exam> Exams { get; set; } = new List<Exam>();
    public ICollection<LearningOutcome> LearningOutcomes { get; set; } = new List<LearningOutcome>();
}
