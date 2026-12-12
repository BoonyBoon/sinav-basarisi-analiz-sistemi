namespace SDS.API.Entities;

public class LearningOutcome
{
    public int Id { get; set; }
    public int CourseId { get; set; }
    public string Code { get; set; } = string.Empty; // Örn: "ÖÇ1", "ÖÇ2" veya "LO-1"
    public string Description { get; set; } = string.Empty; // "Öğrenci arama algoritmalarını analiz eder."
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;

    // Yönerge 6 / Kabul 3: Bologna çıktıları sürümlenir. Tanımı değişen ve sınavlarda kullanılmış bir çıktı
    // yerinde değiştirilmez; eski sürüm pasifleştirilir (SupersededAt) ve aynı kodla yeni sürüm eklenir.
    // Böylece eski sınavların soru–çıktı eşleştirmeleri eski tanımı göstermeye devam eder.
    public int Version { get; set; } = 1;
    public bool IsActive { get; set; } = true;
    public DateTime? SupersededAt { get; set; }

    // Navigation properties
    public Course Course { get; set; } = null!;
    public ICollection<OutcomeQuestionMapping> OutcomeQuestionMappings { get; set; } = new List<OutcomeQuestionMapping>();
}
