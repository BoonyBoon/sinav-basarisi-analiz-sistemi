namespace SDS.API.Entities;

public class Exam
{
    public int Id { get; set; }
    public string Title { get; set; } = string.Empty; // Örn: "2026-2027 Güz Algoritmalar Vize Sınavı"
    public int CourseId { get; set; }
    public ExamType ExamType { get; set; } = ExamType.Midterm;
    public ExamFormat ExamFormat { get; set; } = ExamFormat.MultipleChoice;
    public DateTime ExamDate { get; set; } = DateTime.UtcNow;
    public int TotalQuestions { get; set; } = 20;
    public decimal MaxScore { get; set; } = 100.0m;

    public int? OpticalFormatSettingId { get; set; }
    public int? GradingRuleId { get; set; }
    public int CreatedById { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;

    /// <summary>
    /// Sınav kesinleştiği andaki not kuralları (harf aralıkları, ağırlıklar, bütünleme politikası) JSON olarak dondurulur.
    /// Dekanlık sonradan yönetmeliği değiştirse de bu sınavın harf notları kendiliğinden değişmez (Yönerge 2, Kabul 7).
    /// </summary>
    public string? RegulationSnapshotJson { get; set; }

    /// <summary>
    /// Sınav notuna katılan ek proje ağırlığı (%). 0 ise proje yoktur. Örn. 20 → nihai puan = sınav × %80 + proje × %20 (+ bonus).
    /// </summary>
    public int ProjectWeight { get; set; } = 0;

    /// <summary>
    /// Ek bileşenlerin listesi (JSON: [{name, weight, sourceExamId}]). Ağırlıkların toplamı ProjectWeight'tir.
    /// Örn. Proje %20 + Quiz %20 → nihai puan = sınav × %60 + proje × %20 + quiz × %20.
    /// </summary>
    public string? ComponentsJson { get; set; }

    // --- Cevap anahtarı onayı (Teslim Gereksinimleri 3) ---
    /// <summary>Anahtarın kaynağı: "Manual", "AI" (soru kitapçığından ayrıştırıldı) veya "Optical" (optikteki anahtar satırı).</summary>
    public string? AnswerKeySource { get; set; }
    public DateTime? AnswerKeyApprovedAt { get; set; }
    public string? AnswerKeyApprovedByUserName { get; set; }

    /// <summary>
    /// Kitapçıklar arası soru/şık eşleştirmesi (JSON). Öğrenci cevapları ana kitapçığa (A) göre kanonik soru numarası ve şıkla saklanır;
    /// böylece farklı kitapçıklardaki aynı soru analizde tek soru olarak değerlendirilir (Teslim Gereksinimleri 9).
    /// </summary>
    public string? BookletMappingsJson { get; set; }
    public DateTime? BookletMappingsApprovedAt { get; set; }

    // --- Sınavın genel değerlendirmesi (Teslim Gereksinimleri 10) ---
    public string? GeneralEvaluationText { get; set; }
    /// <summary>"AI", "AI+Edited" veya "Manual".</summary>
    public string? GeneralEvaluationSource { get; set; }
    public string? GeneralEvaluationAiModel { get; set; }
    public DateTime? GeneralEvaluationUpdatedAt { get; set; }
    public string? GeneralEvaluationUpdatedByUserName { get; set; }

    /// <summary>Rapora eklenecek başarı grubu başına öğrenci sayısı (JSON: {"high":3,"mid":3,"low":3}).</summary>
    public string? SampleCountsJson { get; set; }

    // --- Raporun Bölüm Başkanlığına gönderilmesi (Teslim Gereksinimleri 11) ---
    /// <summary>Draft, Submitted, RevisionRequested, Approved.</summary>
    public string ReportStatus { get; set; } = ExamReportStatus.Draft;
    public DateTime? ReportSubmittedAt { get; set; }
    public string? ReportSubmittedByUserName { get; set; }
    public DateTime? ReportReviewedAt { get; set; }
    public string? ReportReviewedByUserName { get; set; }
    public string? ReportReviewNote { get; set; }

    // Navigation properties
    public Course Course { get; set; } = null!;
    public OpticalFormatSetting? OpticalFormatSetting { get; set; }
    public GradingRule? GradingRule { get; set; }
    public User CreatedBy { get; set; } = null!;

    public ICollection<AnswerKey> AnswerKeys { get; set; } = new List<AnswerKey>();
    public ICollection<StudentExamResult> StudentExamResults { get; set; } = new List<StudentExamResult>();
    public ICollection<OutcomeQuestionMapping> OutcomeQuestionMappings { get; set; } = new List<OutcomeQuestionMapping>();
}
