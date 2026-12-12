namespace SDS.API.Entities;

/// <summary>
/// Sınava ait yüklenen belge (soru kitapçığı: PDF, Word, metin veya görsel). Teslim Gereksinimleri 3.
/// </summary>
public class ExamDocument
{
    public int Id { get; set; }
    public int ExamId { get; set; }
    /// <summary>"QuestionBooklet" (soru kitapçığı).</summary>
    public string Kind { get; set; } = "QuestionBooklet";
    /// <summary>Kitapçık türü (A, B, C...). Tek kitapçıkta "A".</summary>
    public string BookletType { get; set; } = "A";
    public string FileName { get; set; } = string.Empty;
    public string ContentType { get; set; } = "application/octet-stream";
    public byte[] Data { get; set; } = Array.Empty<byte>();
    public long SizeBytes { get; set; }
    public int? UploadedByUserId { get; set; }
    public string UploadedByUserName { get; set; } = string.Empty;
    public DateTime UploadedAt { get; set; } = DateTime.UtcNow;

    public Exam Exam { get; set; } = null!;
}
