namespace SDS.API.Entities;

/// <summary>
/// Dekanlığın açtığı/kapattığı/arşivlediği akademik dönem (Yönerge Bölüm 2, Aşama 1).
/// Önceki sürümde bellekte (static list) tutuluyordu ve sunucu yeniden başlayınca kayboluyordu.
/// Status: Active (veri girişi açık), Closed (yeni sınav/not değişikliği kapalı), Archived (dondurulmuş, salt okunur).
/// </summary>
public class AcademicTerm
{
    public int Id { get; set; }
    public string AcademicYear { get; set; } = string.Empty; // "2026-2027"
    public string Semester { get; set; } = string.Empty;     // "Güz", "Bahar", "Yaz"
    public string Status { get; set; } = "Active";
    public string EffectiveDate { get; set; } = string.Empty;
    public string VersionTag { get; set; } = string.Empty;
    public string Faculty { get; set; } = "Teknoloji Fakültesi";
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public DateTime? ClosedAt { get; set; }
    public DateTime? ArchivedAt { get; set; }
}
