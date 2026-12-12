namespace SDS.API.Entities;

public class OutcomeQuestionMapping
{
    public int Id { get; set; }
    public int ExamId { get; set; }
    public int LearningOutcomeId { get; set; }
    public int QuestionNumber { get; set; } // Soru numarası (örn: 1..20)
    public decimal MaxPoint { get; set; } = 5.0m;
    public decimal WeightPercentage { get; set; } = 100.0m; // Kazanım ağırlık yüzdesi

    // Navigation properties
    public Exam Exam { get; set; } = null!;
    public LearningOutcome LearningOutcome { get; set; } = null!;
}
