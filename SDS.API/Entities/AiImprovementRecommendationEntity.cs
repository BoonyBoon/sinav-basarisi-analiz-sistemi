namespace SDS.API.Entities;

public class AiImprovementRecommendationEntity
{
    public int Id { get; set; }
    public string CourseCode { get; set; } = string.Empty;
    public string ExamTitle { get; set; } = string.Empty;
    public string QuestionReference { get; set; } = string.Empty; // Örn: "Soru 4"
    public string OutcomeCode { get; set; } = string.Empty; // Örn: "ÖÇ2"
    public decimal SuccessRate { get; set; }
    public string RecommendationText { get; set; } = string.Empty;
    public string? InstructorActionNote { get; set; }
    public string Status { get; set; } = "Suggested"; // Suggested, Approved, Modified
    public string AiModelVersion { get; set; } = "gemini-2.5-flash";
    public string? UpdatedByUserName { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public DateTime? UpdatedAt { get; set; }
}
