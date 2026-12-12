using System.Text.Json;
using SDS.API.DTOs;

namespace SDS.API.Services;

/// <summary>Sınav notuna katılan ek bileşenlerin (proje, quiz, ödev...) JSON okuma yardımcıları.</summary>
public static class GradeComponents
{
    /// <summary>
    /// Teslim Gereksinimleri 7: bonus, temel not dağılımından ayrı bir ek puandır ve üst sınırı vardır.
    /// Bir öğrenciye bir sınavda verilebilecek toplam bonus en fazla bu kadardır; sınav notu yine 100'ü aşamaz.
    /// </summary>
    public const decimal MaxBonusPoints = 10m;

    /// <summary>Sınav ve (varsa) proje/bileşen puanının ağırlıklı toplamı (bonus hariç temel not).</summary>
    public static decimal WeightedBaseScore(decimal raw, decimal? project, int projectWeight)
    {
        if (projectWeight <= 0) return raw;
        return raw * (100 - projectWeight) / 100m + (project ?? 0m) * projectWeight / 100m;
    }

    private static readonly JsonSerializerOptions Options = new(JsonSerializerDefaults.Web);

    /// <summary>
    /// Sınavın bileşen listesi. Eski kayıtlarda yalnızca ProjectWeight varsa tek bir "Proje" bileşeni döner.
    /// </summary>
    public static List<GradeComponentDto> Parse(string? json, int projectWeight)
    {
        if (!string.IsNullOrWhiteSpace(json))
        {
            try
            {
                var list = JsonSerializer.Deserialize<List<GradeComponentDto>>(json, Options);
                if (list != null && list.Count > 0) return list;
            }
            catch (JsonException) { }
        }
        return projectWeight > 0
            ? new List<GradeComponentDto> { new() { Name = "Proje", Weight = projectWeight } }
            : new List<GradeComponentDto>();
    }

    /// <summary>Öğrencinin bileşen notları; eski kayıtlarda tek "Proje" notu ProjectScore'dan gelir.</summary>
    public static Dictionary<string, decimal?>? ParseScores(string? json, decimal? projectScore)
    {
        if (!string.IsNullOrWhiteSpace(json))
        {
            try
            {
                return JsonSerializer.Deserialize<Dictionary<string, decimal?>>(json, Options);
            }
            catch (JsonException) { }
        }
        return projectScore.HasValue ? new Dictionary<string, decimal?> { ["Proje"] = projectScore } : null;
    }
}
