namespace SDS.API.Entities;

public class GradingRule
{
    public int Id { get; set; }
    public string Name { get; set; } = string.Empty; // Örn: "4 Yanlış 1 Doğruyu Götürür", "Standart Çoktan Seçmeli"
    public string? Description { get; set; }

    // Yanlış doğruyu götürme katsayısı: 0 = ceza yok, 0.25 = 4 yanlış 1 doğru, 0.3333 = 3 yanlış 1 doğru
    public decimal WrongAnswerPenalty { get; set; } = 0.0m;

    // Her soru için varsayılan puan (örn: 100 / Soru Sayısı)
    public decimal DefaultQuestionPoint { get; set; } = 5.0m;

    // Taban puan / Baraj notu (örn: bağıl değerlendirmeye katılma alt sınırı)
    public decimal PassingScore { get; set; } = 50.0m;

    // Bağıl değerlendirme / Çan eğrisi uygulanacak mı?
    public bool ApplyRelativeGrading { get; set; } = false;

    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;

    // Navigation properties
    public ICollection<Exam> Exams { get; set; } = new List<Exam>();
}
