using System.Text.Json;
using SDS.API.Entities;

namespace SDS.API.Services;

/// <summary>
/// Bir sınav kesinleştiğinde geçerli olan not kurallarının dondurulmuş kopyası (Exam.RegulationSnapshotJson).
/// Yönetmelik sonradan değişse de kesinleşmiş sınavların harf notları bu kopyaya göre hesaplanır.
/// </summary>
public class RegulationSnapshot
{
    public int MidtermWeight { get; set; } = 40;
    public int FinalWeight { get; set; } = 60;
    public string ResitPolicy { get; set; } = "Max";
    public List<GradeScaleItemModel> Scales { get; set; } = new();
    public DateTime FrozenAt { get; set; } = DateTime.UtcNow;

    private static readonly JsonSerializerOptions JsonOptions = new() { PropertyNameCaseInsensitive = true };

    /// <summary>Şu anki aktif (Dekanlık) yönetmeliğinden yeni bir kopya oluşturur.</summary>
    public static RegulationSnapshot FromCurrent() => new()
    {
        MidtermWeight = ExamEvaluationService.CurrentMidtermWeight,
        FinalWeight = ExamEvaluationService.CurrentFinalWeight,
        ResitPolicy = ExamEvaluationService.CurrentResitPolicy,
        Scales = ExamEvaluationService.GetCurrentScales(),
        FrozenAt = DateTime.UtcNow
    };

    public string ToJson() => JsonSerializer.Serialize(this);

    public static RegulationSnapshot? TryParse(string? json)
    {
        if (string.IsNullOrWhiteSpace(json)) return null;
        try
        {
            var snap = JsonSerializer.Deserialize<RegulationSnapshot>(json, JsonOptions);
            return snap != null && snap.Scales.Count > 0 ? snap : null;
        }
        catch (JsonException)
        {
            return null;
        }
    }

    /// <summary>Sınavın dondurulmuş harf aralıkları; yoksa (eski kayıt) aktif yönetmelik.</summary>
    public static List<GradeScaleItemModel> ScalesFor(Exam? exam) =>
        TryParse(exam?.RegulationSnapshotJson)?.Scales ?? ExamEvaluationService.GetCurrentScales();

    /// <summary>Sınavın dondurulmuş kuralları; yoksa aktif yönetmelik.</summary>
    public static RegulationSnapshot For(Exam? exam) =>
        TryParse(exam?.RegulationSnapshotJson) ?? FromCurrent();
}
