namespace SDS.API.Entities;

/// <summary>
/// Sınav analiz raporunun yaşam döngüsü (Teslim Gereksinimleri 11).
/// Rapor oluşturulduğunda Taslak'tır; Bölüm Başkanlığı yalnızca öğretim elemanı "Bölüm Başkanlığına Gönder" dedikten sonra görür.
/// </summary>
public static class ExamReportStatus
{
    public const string Draft = "Draft";
    public const string Submitted = "Submitted";
    public const string RevisionRequested = "RevisionRequested";
    public const string Approved = "Approved";

    /// <summary>Bölüm Başkanlığının raporu görebildiği durumlar.</summary>
    public static bool IsVisibleToHead(string? status) => status is Submitted or Approved;

    /// <summary>Öğretim elemanının raporu düzenleyebildiği durumlar.</summary>
    public static bool IsEditableByStaff(string? status) => status is null or Draft or RevisionRequested;

    public static string Label(string? status) => status switch
    {
        Submitted => "Bölüm Başkanlığına gönderildi",
        RevisionRequested => "Revizyon istendi",
        Approved => "Bölüm Başkanlığınca onaylandı",
        _ => "Taslak"
    };
}
