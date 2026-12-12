namespace SDS.API.Entities;

public class StudentExamResult
{
    public int Id { get; set; }
    public int ExamId { get; set; }
    public string StudentNumber { get; set; } = string.Empty;
    public string StudentFullName { get; set; } = string.Empty;
    public string BookletType { get; set; } = "A";

    public int CorrectCount { get; set; }
    public int WrongCount { get; set; }
    public int EmptyCount { get; set; }
    public decimal NetScore { get; set; }

    public decimal RawScore { get; set; } // Ham puan (0 - 100)
    public decimal FinalScore { get; set; } // Çan eğrisi / bonus sonrası puan
    public string? LetterGrade { get; set; }
    /// <summary>Ek proje notu (0-100); sınavın ProjectWeight'i 0 ise kullanılmaz.</summary>
    public decimal? ProjectScore { get; set; } // AA, BA, BB, CB, CC, DC, FF (Selçuk Üniversitesi Yönetmeliği)
    /// <summary>
    /// Ek bileşen notları (JSON: {"Proje": 85, "Quiz": 70}). Varsa ProjectScore bunların ağırlıklı ortalamasıdır.
    /// </summary>
    public string? ComponentScoresJson { get; set; }

    public bool IsAttended { get; set; } = true;
    public bool IsEnabled { get; set; } = true;

    public DateTime GradedAt { get; set; } = DateTime.UtcNow;

    // Navigation properties
    public Exam Exam { get; set; } = null!;
    public ICollection<StudentAnswer> StudentAnswers { get; set; } = new List<StudentAnswer>();
}
