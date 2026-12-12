namespace SDS.API.Entities;

public class OpticalFormatSetting
{
    public int Id { get; set; }
    public string Name { get; set; } = string.Empty; // Örn: "Selçuk Standart 20-Soru Formu", "ÖSYM Tip Optik"
    public string? Description { get; set; }

    // Indis ve uzunluk tanımlamaları (0-tabanlı veya 1-tabanlı dizin desteği için)
    public int StudentNoStart { get; set; }
    public int StudentNoLength { get; set; }

    public int StudentNameStart { get; set; }
    public int StudentNameLength { get; set; }

    public int BookletTypeStart { get; set; }
    public int BookletTypeLength { get; set; }

    public int AnswersStart { get; set; }
    public int AnswersLength { get; set; } // Genelde soru sayısı kadar

    public int? TcNoStart { get; set; }
    public int? TcNoLength { get; set; }

    public int? ClassCodeStart { get; set; }
    public int? ClassCodeLength { get; set; }

    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;

    // Navigation properties
    public ICollection<Exam> Exams { get; set; } = new List<Exam>();
}
