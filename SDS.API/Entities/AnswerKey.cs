namespace SDS.API.Entities;

public class AnswerKey
{
    public int Id { get; set; }
    public int ExamId { get; set; }
    public string BookletType { get; set; } = "A"; // A, B, C, D
    public string Answers { get; set; } = string.Empty; // Çoktan seçmeli için: "ABCDDCBA..." veya JSON
    public string? Description { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;

    // Navigation properties
    public Exam Exam { get; set; } = null!;
}
