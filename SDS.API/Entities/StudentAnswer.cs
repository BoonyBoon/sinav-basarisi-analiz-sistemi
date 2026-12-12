namespace SDS.API.Entities;

public class StudentAnswer
{
    public int Id { get; set; }
    public int StudentExamResultId { get; set; }
    public int QuestionNumber { get; set; }
    public string GivenAnswer { get; set; } = string.Empty; // Çoktan seçmelide 'A', 'B'..., açık uçluda öğrenci cevabı
    public string? CorrectAnswer { get; set; }
    public bool? IsCorrect { get; set; } // Çoktan seçmelide otomatik, açık uçluda değerlendiriciye göre
    public decimal EarnedScore { get; set; } = 0.0m;
    public string? EvaluatorNotes { get; set; } // Açık uçlu değerlendirme notu / rubrik geribildirimi

    // Navigation properties
    public StudentExamResult StudentExamResult { get; set; } = null!;
}
