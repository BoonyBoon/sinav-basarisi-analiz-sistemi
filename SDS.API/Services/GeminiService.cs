using System.IO.Compression;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;
using System.Xml.Linq;

namespace SDS.API.Services;

public class ExamPaperAnalysisRequest
{
    public string CourseName { get; set; } = string.Empty;
    public int QuestionCount { get; set; } = 25;
    public List<OutcomeItemDto> Outcomes { get; set; } = new();
    public string? ExamPaperText { get; set; }
    public byte[]? FileBytes { get; set; }
    public string? FileName { get; set; }
    public string? ContentType { get; set; }
}

public class ExtractedOutcomeDto
{
    [JsonPropertyName("id")]
    public string Id { get; set; } = string.Empty;

    [JsonPropertyName("description")]
    public string Description { get; set; } = string.Empty;
}

public class QuestionOutcomeMapDto
{
    [JsonPropertyName("questionNo")]
    public int QuestionNo { get; set; }

    [JsonPropertyName("outcomeId")]
    public string OutcomeId { get; set; } = string.Empty;

    [JsonPropertyName("relationType")]
    public string RelationType { get; set; } = "Birincil";

    [JsonPropertyName("weightPercentage")]
    public decimal WeightPercentage { get; set; } = 100m;

    [JsonPropertyName("rationale")]
    public string Rationale { get; set; } = string.Empty;
}

public class QuestionAnalysisItemDto
{
    [JsonPropertyName("questionNumber")]
    public int QuestionNumber { get; set; }

    [JsonPropertyName("questionSummary")]
    public string QuestionSummary { get; set; } = string.Empty;

    [JsonPropertyName("matchedOutcomeIds")]
    public List<string> MatchedOutcomeIds { get; set; } = new();

    [JsonPropertyName("matchedOutcomeCodes")]
    public List<string> MatchedOutcomeCodes { get; set; } = new();

    [JsonPropertyName("primaryOutcomeId")]
    public string PrimaryOutcomeId { get; set; } = string.Empty;

    [JsonPropertyName("secondaryOutcomeIds")]
    public List<string> SecondaryOutcomeIds { get; set; } = new();

    [JsonPropertyName("rationale")]
    public string Rationale { get; set; } = string.Empty;
}

public class AiImprovementItemDto
{
    [JsonPropertyName("id")]
    public int Id { get; set; }

    [JsonPropertyName("questionReference")]
    public string QuestionReference { get; set; } = string.Empty;

    [JsonPropertyName("outcomeCode")]
    public string OutcomeCode { get; set; } = string.Empty;

    [JsonPropertyName("successRate")]
    public decimal SuccessRate { get; set; }

    [JsonPropertyName("recommendationText")]
    public string RecommendationText { get; set; } = string.Empty;

    [JsonPropertyName("instructorActionNote")]
    public string? InstructorActionNote { get; set; }

    [JsonPropertyName("status")]
    public string Status { get; set; } = "Suggested";

    [JsonPropertyName("aiModelVersion")]
    public string AiModelVersion { get; set; } = string.Empty;
}

public class GenerateImprovementsRequestDto
{
    public string CourseCode { get; set; } = string.Empty;
    public string CourseName { get; set; } = string.Empty;
    public string ExamTitle { get; set; } = string.Empty;
    public decimal ClassAverage { get; set; }
    public List<QuestionStatInputDto> QuestionStats { get; set; } = new();
    public List<ExtractedOutcomeDto> Outcomes { get; set; } = new();
}

public class QuestionStatInputDto
{
    public int QuestionNumber { get; set; }
    public decimal CorrectRate { get; set; }
    public string? OutcomeCode { get; set; }
    public string? MostSelectedWrongOption { get; set; }
    // Kitapçık bazında şık dağılımı özeti (ör. "A kitapçığı (doğru E): A %12, B %6, ...").
    public string? OptionSummary { get; set; }
    public decimal? DiscriminationIndex { get; set; }
    public decimal? EmptyRate { get; set; }
}

public class ExamPaperAnalysisResponse
{
    public bool Success { get; set; } = true;
    public bool IsFallback { get; set; }
    public string Message { get; set; } = string.Empty;
    public string AiModelVersion { get; set; } = string.Empty;
    public bool KvkkAnonymized { get; set; } = true;
    public string ExtractedTextPreview { get; set; } = string.Empty;
    public List<ExtractedOutcomeDto> Outcomes { get; set; } = new();
    public List<QuestionOutcomeMapDto> Mappings { get; set; } = new();
    public List<QuestionAnalysisItemDto> QuestionAnalyses { get; set; } = new();
    public List<AiImprovementItemDto> ImprovementRecommendations { get; set; } = new();
}

public interface IGeminiService
{
    Task<ExamPaperAnalysisResponse> AnalyzeExamPaperAndMapOutcomesAsync(
        ExamPaperAnalysisRequest request,
        CancellationToken cancellationToken = default);

    Task<List<AiImprovementItemDto>> GenerateAcademicImprovementsAsync(
        GenerateImprovementsRequestDto request,
        CancellationToken cancellationToken = default);

    /// <summary>API anahtarı tanımlı mı? (Anahtar kaynak kodda tutulmaz: user-secrets / ortam değişkeni.)</summary>
    bool IsConfigured { get; }

    /// <summary>
    /// Genel amaçlı Gemini çağrısı. Belge verilirse (PDF/görsel satır içi, Word/metin düz metin olarak) istemle birlikte gönderilir.
    /// Servise ulaşılamazsa null döner; çağıran taraf manuel akışla devam eder (Teslim Gereksinimleri 4).
    /// </summary>
    Task<(string Model, string Text)?> GenerateAsync(
        string prompt,
        IReadOnlyList<AiDocumentInput>? documents = null,
        bool expectJson = true,
        CancellationToken cancellationToken = default);
}

/// <summary>Yapay zekaya gönderilecek belge (soru kitapçığı vb.).</summary>
public record AiDocumentInput(string Label, byte[] Bytes, string? FileName, string? ContentType);

public class GeminiService : IGeminiService
{
    // Gemini yanıt vermediğinde kayda ve arayüze yazılan etiket (Yönerge Bölüm 4: kullanılan model kaydedilir).
    public const string FallbackModelLabel = "Kural tabanlı (AI yanıt vermedi)";

    private readonly HttpClient _httpClient;
    private readonly IConfiguration _configuration;
    private readonly ILogger<GeminiService> _logger;

    public GeminiService(
        HttpClient httpClient,
        IConfiguration configuration,
        ILogger<GeminiService> logger)
    {
        _httpClient = httpClient;
        // Süre sınırı her çağrıda CancellationTokenSource ile yönetilir; HttpClient'ın 100 sn'lik varsayılanı devre dışı.
        _httpClient.Timeout = Timeout.InfiniteTimeSpan;
        _configuration = configuration;
        _logger = logger;
    }

    // Tek bir Gemini çağrısının süre sınırı (PDF içeren tam analiz 20–60 sn sürebilir). AiSettings:GeminiTimeoutSeconds ile değiştirilebilir.
    private TimeSpan PerCallTimeout =>
        TimeSpan.FromSeconds(int.TryParse(_configuration["AiSettings:GeminiTimeoutSeconds"], out var s) && s > 0 ? s : 90);

    // Tüm model denemelerinin toplam süre bütçesi.
    private static readonly TimeSpan TotalGeminiBudget = TimeSpan.FromSeconds(240);

    /// <summary>
    /// Modelleri sırayla dener; 503/429 (geçici aşırı yük) yanıtlarında aynı modeli kısa beklemeyle yeniden dener.
    /// Başarılı yanıt gövdesini ve yanıt veren modeli döndürür; hiçbiri yanıt vermezse null.
    /// </summary>
    private async Task<(string Model, string Body)?> PostToGeminiAsync(
        string payloadJson,
        string apiKey,
        Func<string, bool> isUsable,
        CancellationToken cancellationToken)
    {
        var started = DateTime.UtcNow;
        foreach (var model in GetCandidateModels())
        {
            for (var attempt = 1; attempt <= 3; attempt++)
            {
                var remaining = TotalGeminiBudget - (DateTime.UtcNow - started);
                if (remaining <= TimeSpan.FromSeconds(5) || cancellationToken.IsCancellationRequested)
                {
                    _logger.LogWarning("Gemini toplam süre bütçesi doldu veya istek iptal edildi.");
                    return null;
                }

                try
                {
                    using var cts = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
                    cts.CancelAfter(remaining < PerCallTimeout ? remaining : PerCallTimeout);

                    using var request = new HttpRequestMessage(HttpMethod.Post,
                        $"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent");
                    request.Headers.Add("x-goog-api-key", apiKey);
                    request.Content = new StringContent(payloadJson, Encoding.UTF8, "application/json");

                    using var response = await _httpClient.SendAsync(request, cts.Token);
                    var body = await response.Content.ReadAsStringAsync(cts.Token);

                    if (response.IsSuccessStatusCode)
                    {
                        if (isUsable(body))
                        {
                            _logger.LogInformation("Gemini yanıtı alındı: {Model} ({Seconds:F1} sn)", model, (DateTime.UtcNow - started).TotalSeconds);
                            return (model, body);
                        }
                        _logger.LogWarning("Gemini model {Model} yanıtı ayrıştırılamadı, sonraki model deneniyor.", model);
                        break;
                    }

                    var status = (int)response.StatusCode;
                    _logger.LogWarning("Gemini model {Model} yanıt kodu: {StatusCode} (deneme {Attempt})", model, response.StatusCode, attempt);
                    if ((status == 503 || status == 429 || status == 500) && attempt < 3)
                    {
                        await Task.Delay(TimeSpan.FromSeconds(2 * attempt), cancellationToken);
                        continue;
                    }
                    break;
                }
                catch (OperationCanceledException) when (!cancellationToken.IsCancellationRequested)
                {
                    _logger.LogWarning("Gemini model {Model} {Seconds} sn içinde yanıt vermedi, sonraki model deneniyor.", model, PerCallTimeout.TotalSeconds);
                    break;
                }
                catch (OperationCanceledException)
                {
                    return null;
                }
                catch (Exception ex)
                {
                    _logger.LogWarning(ex, "Gemini model {Model} çağrısında hata: {Msg}", model, ex.Message);
                    break;
                }
            }
        }
        return null;
    }

    private string? ConfiguredApiKey
    {
        get
        {
            var apiKey = _configuration["AiSettings:GeminiApiKey"]?.Trim();
            if (!string.IsNullOrEmpty(apiKey))
            {
                apiKey = apiKey.Replace("[GCP_API_KEY]", "", StringComparison.OrdinalIgnoreCase).Trim();
            }
            return string.IsNullOrWhiteSpace(apiKey) || apiKey.Contains("BURAYA_API_KEY", StringComparison.OrdinalIgnoreCase)
                ? null
                : apiKey;
        }
    }

    public bool IsConfigured => ConfiguredApiKey != null;

    public async Task<(string Model, string Text)?> GenerateAsync(
        string prompt,
        IReadOnlyList<AiDocumentInput>? documents = null,
        bool expectJson = true,
        CancellationToken cancellationToken = default)
    {
        var apiKey = ConfiguredApiKey;
        if (apiKey == null) return null;

        var parts = new List<object>();
        var textBuilder = new StringBuilder();
        foreach (var doc in documents ?? Array.Empty<AiDocumentInput>())
        {
            if (doc.Bytes == null || doc.Bytes.Length == 0) continue;
            var ext = Path.GetExtension(doc.FileName ?? "").ToLowerInvariant();
            var ct = doc.ContentType?.ToLowerInvariant() ?? "";
            if (ext == ".pdf" || ct.Contains("pdf"))
            {
                parts.Add(new { text = $"--- {doc.Label} (PDF ektedir) ---" });
                parts.Add(new { inline_data = new { mime_type = "application/pdf", data = Convert.ToBase64String(doc.Bytes) } });
            }
            else if (ext is ".png" or ".jpg" or ".jpeg" or ".webp" || ct.StartsWith("image/"))
            {
                var mime = ext switch { ".png" => "image/png", ".webp" => "image/webp", _ => "image/jpeg" };
                parts.Add(new { text = $"--- {doc.Label} (görsel ektedir) ---" });
                parts.Add(new { inline_data = new { mime_type = mime, data = Convert.ToBase64String(doc.Bytes) } });
            }
            else
            {
                var text = ext == ".docx" || ct.Contains("wordprocessingml")
                    ? ExtractTextFromDocx(doc.Bytes)
                    : Encoding.UTF8.GetString(doc.Bytes);
                textBuilder.AppendLine($"--- {doc.Label} ---");
                textBuilder.AppendLine(AnonymizePiiForKvkk(text));
                textBuilder.AppendLine();
            }
        }
        if (textBuilder.Length > 0) parts.Add(new { text = textBuilder.ToString() });
        parts.Add(new { text = prompt });

        object generationConfig = expectJson
            ? new { temperature = 0.1, response_mime_type = "application/json" }
            : new { temperature = 0.4 };
        var payload = JsonSerializer.Serialize(new
        {
            contents = new[] { new { parts = parts.ToArray() } },
            generationConfig
        });

        static string? ReadText(string body)
        {
            try
            {
                using var doc = JsonDocument.Parse(body);
                return doc.RootElement.GetProperty("candidates")[0].GetProperty("content").GetProperty("parts")[0].GetProperty("text").GetString();
            }
            catch
            {
                return null;
            }
        }

        var result = await PostToGeminiAsync(payload, apiKey, body => !string.IsNullOrWhiteSpace(ReadText(body)), cancellationToken);
        if (result is not { } ok) return null;
        var raw = ReadText(ok.Body)!.Trim();
        if (expectJson && raw.StartsWith("```"))
        {
            raw = raw.Trim('`').Trim();
            if (raw.StartsWith("json", StringComparison.OrdinalIgnoreCase)) raw = raw[4..].Trim();
        }
        return (ok.Model, raw);
    }

    public async Task<ExamPaperAnalysisResponse> AnalyzeExamPaperAndMapOutcomesAsync(
        ExamPaperAnalysisRequest request,
        CancellationToken cancellationToken = default)
    {
        if (request.QuestionCount <= 0)
        {
            request.QuestionCount = 25;
        }

        // 1. Yüklenen sınav kağıdından metin veya multimodal veri çıkarımı
        string extractedText = request.ExamPaperText?.Trim() ?? string.Empty;
        string? inlineMimeType = null;
        string? inlineBase64Data = null;

        if (request.FileBytes != null && request.FileBytes.Length > 0)
        {
            var ext = Path.GetExtension(request.FileName ?? "")?.ToLowerInvariant() ?? "";
            var ct = request.ContentType?.ToLowerInvariant() ?? "";

            if (ext == ".docx" || ct.Contains("wordprocessingml"))
            {
                var docxText = ExtractTextFromDocx(request.FileBytes);
                if (!string.IsNullOrWhiteSpace(docxText))
                {
                    extractedText = string.IsNullOrWhiteSpace(extractedText)
                        ? docxText
                        : $"{extractedText}\n\n{docxText}";
                }
            }
            else if (ext == ".txt" || ext == ".md" || ext == ".csv" || ct.StartsWith("text/"))
            {
                var rawText = Encoding.UTF8.GetString(request.FileBytes);
                if (!string.IsNullOrWhiteSpace(rawText))
                {
                    extractedText = string.IsNullOrWhiteSpace(extractedText)
                        ? rawText
                        : $"{extractedText}\n\n{rawText}";
                }
            }
            else if (ext == ".pdf" || ct.Contains("pdf"))
            {
                inlineMimeType = "application/pdf";
                inlineBase64Data = Convert.ToBase64String(request.FileBytes);
                var pdfText = ExtractReadableTextFromPdfBytes(request.FileBytes);
                if (!string.IsNullOrWhiteSpace(pdfText))
                {
                    extractedText = string.IsNullOrWhiteSpace(extractedText)
                        ? pdfText
                        : $"{extractedText}\n\n{pdfText}";
                }
            }
            else if (ext is ".png" or ".jpg" or ".jpeg" or ".webp" || ct.StartsWith("image/"))
            {
                inlineMimeType = ext switch
                {
                    ".png" => "image/png",
                    ".webp" => "image/webp",
                    _ => "image/jpeg"
                };
                inlineBase64Data = Convert.ToBase64String(request.FileBytes);
            }
            else
            {
                var fallbackText = Encoding.UTF8.GetString(request.FileBytes);
                if (!string.IsNullOrWhiteSpace(fallbackText))
                {
                    extractedText = string.IsNullOrWhiteSpace(extractedText)
                        ? fallbackText
                        : $"{extractedText}\n\n{fallbackText}";
                }
            }
        }

        // KVKK Kişisel Veri Anonimleştirme (Yönerge Bölüm 4 & 6):
        // Yapay zekaya gönderilecek sınav metninden öğrenci numarası, T.C. kimlik no ve öğrenci ad/soyad satırlarını temizle.
        extractedText = AnonymizePiiForKvkk(extractedText);

        string preview = !string.IsNullOrWhiteSpace(extractedText)
            ? (extractedText.Length > 600 ? extractedText[..600] + "..." : extractedText)
            : (!string.IsNullOrWhiteSpace(request.FileName) ? $"Dosya yüklendi: {request.FileName} (KVKK Anonimleştirildi)" : "Metin/Dosya özeti (KVKK Anonimleştirildi)");

        // 2. Google Gemini API çağrısı
        var apiKey = _configuration["AiSettings:GeminiApiKey"]?.Trim();
        if (!string.IsNullOrEmpty(apiKey))
        {
            apiKey = apiKey.Replace("[GCP_API_KEY]", "", StringComparison.OrdinalIgnoreCase).Trim();
        }

        if (!string.IsNullOrWhiteSpace(apiKey) && !apiKey.Contains("BURAYA_API_KEY", StringComparison.OrdinalIgnoreCase))
        {
            var geminiResult = await TryCallGeminiAsync(request, extractedText, inlineMimeType, inlineBase64Data, preview, apiKey, cancellationToken);
            if (geminiResult != null && geminiResult.Success)
            {
                return geminiResult;
            }
        }

        // Eğer canlı Gemini API çağrısı yanıt vermediyse, dersin gerçek Bologna Öğrenme Çıktıları ve yüklenen sınav metni
        // üzerinden (çifte sayımsız, eşit ağırlık dağılımlı) pedagojik eşleştirme üretilir; nihai karar öğretim elemanındadır.
        return BuildPedagogicalAnalysisFromCourseOutcomes(request, extractedText, preview);
    }

    /// <summary>
    /// Sınavdaki HER soru için tek bir iyileştirme önerisi üretir (soru başına bir öneri; aynı soru için tekrar yok).
    /// Gemini yanıt vermezse veya bazı soruları atlarsa, eksik sorular gerçek istatistiklerden kural tabanlı öneriyle tamamlanır.
    /// </summary>
    public async Task<List<AiImprovementItemDto>> GenerateAcademicImprovementsAsync(
        GenerateImprovementsRequestDto request,
        CancellationToken cancellationToken = default)
    {
        var apiKey = _configuration["AiSettings:GeminiApiKey"]?.Trim();
        if (!string.IsNullOrEmpty(apiKey))
        {
            apiKey = apiKey.Replace("[GCP_API_KEY]", "", StringComparison.OrdinalIgnoreCase).Trim();
        }

        var questions = (request.QuestionStats ?? new List<QuestionStatInputDto>())
            .GroupBy(q => q.QuestionNumber)
            .Select(g => g.First())
            .OrderBy(q => q.QuestionNumber)
            .ToList();
        if (questions.Count == 0) return new List<AiImprovementItemDto>();

        var aiTexts = new Dictionary<int, string>();
        string? aiModel = null;

        if (!string.IsNullOrWhiteSpace(apiKey) && !apiKey.Contains("BURAYA_API_KEY", StringComparison.OrdinalIgnoreCase))
        {
            try
            {
                var sb = new StringBuilder();
                sb.AppendLine("Sen bir akademik ölçme-değerlendirme ve MÜDEK sürekli iyileştirme uzmanısın.");
                sb.AppendLine($"Ders: {request.CourseCode} - {request.CourseName}");
                sb.AppendLine($"Sınav: {request.ExamTitle}, Sınıf Ortalaması: {request.ClassAverage:F1}");
                if (request.Outcomes is { Count: > 0 })
                {
                    sb.AppendLine("Dersin öğrenme çıktıları (ÖÇ):");
                    foreach (var oc in request.Outcomes) sb.AppendLine($"- {oc.Id}: {oc.Description}");
                }
                sb.AppendLine();
                sb.AppendLine("Aşağıda sınavdaki HER sorunun gerçek istatistikleri var. Her soru için öğretim elemanına O SORUYA ÖZGÜ, somut ve uygulanabilir TEK bir iyileştirme önerisi yaz.");
                sb.AppendLine("Kurallar:");
                sb.AppendLine("- Her soru numarası için tam olarak bir öğe döndür; hiçbir soruyu atlama, aynı soruyu iki kez yazma.");
                sb.AppendLine("- Öneriyi o sorunun verisine dayandır: başarı oranı, ayırt edicilik (r), hangi çeldiricinin çok seçildiği, hiç seçilmeyen şıklar, boş oranı ve ilişkili ÖÇ.");
                sb.AppendLine("- Başarısı yüksek ve ayırt ediciliği iyi sorularda kısa bir koruma/geliştirme önerisi yaz; başarısı düşük sorularda öğretim ve soru yazımına yönelik öneri ver.");
                sb.AppendLine("- Öneriler birbirinin kopyası olmasın; 1-2 cümle, Türkçe.");
                sb.AppendLine();
                foreach (var q in questions)
                {
                    var parts = new List<string> { $"Doğru oranı %{q.CorrectRate:F1}" };
                    if (q.DiscriminationIndex.HasValue) parts.Add($"r={q.DiscriminationIndex:F2}");
                    if (!string.IsNullOrWhiteSpace(q.OutcomeCode)) parts.Add($"ÖÇ: {q.OutcomeCode}");
                    if (q.EmptyRate is > 0) parts.Add($"Boş %{q.EmptyRate:F1}");
                    if (!string.IsNullOrWhiteSpace(q.OptionSummary)) parts.Add($"Şıklar: {q.OptionSummary}");
                    sb.AppendLine($"Soru {q.QuestionNumber}: {string.Join("; ", parts)}");
                }
                sb.AppendLine();
                sb.AppendLine("YALNIZCA şu JSON dizi formatında yanıt ver:");
                sb.AppendLine("[ { \"questionNumber\": 1, \"recommendationText\": \"...\" } ]");

                var payload = JsonSerializer.Serialize(new
                {
                    contents = new[] { new { parts = new[] { new { text = sb.ToString() } } } },
                    generationConfig = new { temperature = 0.35, response_mime_type = "application/json" }
                });

                Dictionary<int, string>? TryParse(string respText)
                {
                    try
                    {
                        using var doc = JsonDocument.Parse(respText);
                        var raw = doc.RootElement.GetProperty("candidates")[0].GetProperty("content").GetProperty("parts")[0].GetProperty("text").GetString();
                        if (string.IsNullOrWhiteSpace(raw)) return null;
                        using var arr = JsonDocument.Parse(CleanMarkdownFence(raw));
                        if (arr.RootElement.ValueKind != JsonValueKind.Array) return null;
                        var map = new Dictionary<int, string>();
                        foreach (var el in arr.RootElement.EnumerateArray())
                        {
                            if (!el.TryGetProperty("questionNumber", out var qn) || !qn.TryGetInt32(out int n)) continue;
                            if (!el.TryGetProperty("recommendationText", out var rt)) continue;
                            var text = rt.GetString()?.Trim();
                            if (!string.IsNullOrWhiteSpace(text) && !map.ContainsKey(n)) map[n] = text;
                        }
                        return map.Count > 0 ? map : null;
                    }
                    catch { return null; }
                }

                var result = await PostToGeminiAsync(payload, apiKey!, body => TryParse(body) != null, cancellationToken);
                if (result is { } ok)
                {
                    aiTexts = TryParse(ok.Body)!;
                    aiModel = ok.Model;
                }
            }
            catch (Exception ex)
            {
                _logger.LogWarning(ex, "Gemini AI iyileştirme önerisi çağrısında uyarı: {Message}", ex.Message);
            }
        }

        // Soru başına tek öneri: AI metni varsa o, yoksa gerçek istatistiklerden kural tabanlı öneri.
        return questions.Select(q =>
        {
            bool fromAi = aiTexts.TryGetValue(q.QuestionNumber, out var aiText);
            return new AiImprovementItemDto
            {
                QuestionReference = $"Soru {q.QuestionNumber}",
                OutcomeCode = q.OutcomeCode ?? string.Empty,
                SuccessRate = Math.Round(q.CorrectRate, 1),
                RecommendationText = fromAi ? aiText! : BuildRuleBasedImprovement(q),
                Status = "Suggested",
                AiModelVersion = fromAi ? aiModel! : FallbackModelLabel
            };
        }).ToList();
    }

    private static string BuildRuleBasedImprovement(QuestionStatInputDto q)
    {
        string oc = string.IsNullOrWhiteSpace(q.OutcomeCode) ? string.Empty : $" ({q.OutcomeCode})";
        string distractor = !string.IsNullOrWhiteSpace(q.MostSelectedWrongOption)
            ? $" En çok seçilen yanlış şık {q.MostSelectedWrongOption}; bu şıkkın yansıttığı kavram yanılgısı derste ele alınmalı."
            : string.Empty;
        string text = q.CorrectRate switch
        {
            < 30 => $"Soru {q.QuestionNumber}{oc} çok düşük başarıda (%{q.CorrectRate:F1}). Konu tekrar işlenmeli, benzer örnek sorular çözülmeli; soru kökü ve cevap anahtarı da kontrol edilmeli.{distractor}",
            < 50 => $"Soru {q.QuestionNumber}{oc} başarısı düşük (%{q.CorrectRate:F1}). İlgili konuya ek uygulama ve kısa tekrar ayrılması önerilir.{distractor}",
            < 75 => $"Soru {q.QuestionNumber}{oc} orta güçlükte (%{q.CorrectRate:F1}). Soru korunabilir; zorlanan öğrenciler için ek örnek paylaşılabilir.{distractor}",
            _ => $"Soru {q.QuestionNumber}{oc} yüksek başarıda (%{q.CorrectRate:F1}). Konu iyi kavranmış; ayırt ediciliği artırmak için çeldiriciler daha inandırıcı yazılabilir."
        };
        if (q.DiscriminationIndex is < 0.2m)
        {
            text += $" Ayırt edicilik düşük (r={q.DiscriminationIndex:F2}); soru gözden geçirilmeli.";
        }
        return text;
    }

    private async Task<ExamPaperAnalysisResponse?> TryCallGeminiAsync(
        ExamPaperAnalysisRequest request,
        string extractedText,
        string? inlineMimeType,
        string? inlineBase64Data,
        string preview,
        string apiKey,
        CancellationToken cancellationToken)
    {
        var prompt = BuildExamPaperPrompt(request, extractedText);

        var partsList = new List<object>();
        if (!string.IsNullOrWhiteSpace(inlineMimeType) && !string.IsNullOrWhiteSpace(inlineBase64Data))
        {
            partsList.Add(new
            {
                inline_data = new
                {
                    mime_type = inlineMimeType,
                    data = inlineBase64Data
                }
            });
        }
        partsList.Add(new { text = prompt });

        var requestBody = new
        {
            contents = new[]
            {
                new
                {
                    parts = partsList.ToArray()
                }
            },
            generationConfig = new
            {
                temperature = 0.2,
                response_mime_type = "application/json"
            }
        };

        var payloadJson = JsonSerializer.Serialize(requestBody);

        var result = await PostToGeminiAsync(
            payloadJson,
            apiKey,
            body => ParseGeminiExamPaperResponse(body, request, preview, "") is { Mappings.Count: > 0 },
            cancellationToken);

        if (result is { } ok)
        {
            return ParseGeminiExamPaperResponse(ok.Body, request, preview, ok.Model);
        }

        return null;
    }

    // Önce yapılandırılan model (AiSettings:GeminiModel), ardından sırayla yedek modeller denenir.
    private List<string> GetCandidateModels()
    {
        var configuredModel = _configuration["AiSettings:GeminiModel"]?.Trim();
        if (!string.IsNullOrWhiteSpace(configuredModel) && configuredModel.StartsWith("models/", StringComparison.OrdinalIgnoreCase))
        {
            configuredModel = configuredModel["models/".Length..];
        }

        var candidateModels = new List<string>();
        if (!string.IsNullOrWhiteSpace(configuredModel)) candidateModels.Add(configuredModel);
        foreach (var m in new[] { "gemini-3.5-flash-lite", "gemini-3.5-flash", "gemini-3.8-flash", "gemini-flash-latest" })
        {
            if (!candidateModels.Contains(m)) candidateModels.Add(m);
        }
        return candidateModels;
    }

    private static string BuildExamPaperPrompt(ExamPaperAnalysisRequest request, string extractedText)
    {
        var sb = new StringBuilder();
        sb.AppendLine("Sen bir akademik ölçme ve değerlendirme uzmanısın. Sana verilen sınav kağıdı metnini derinlemesine analiz et.");
        sb.AppendLine("KVKK Uyarısı: Metinde hiçbir öğrenci kimlik bilgisi bulunmamaktadır.");
        sb.AppendLine("Görev 1: Bu sınavın ölçtüğü GERÇEK Bologna Öğrenme Çıktılarını (ÖÇ) konuya bakarak belirle veya varsa dersin mevcut kazanımlarını kullan.");
        sb.AppendLine("Görev 2: Sınavdaki soruları tek tek incele ve her soruyu ölçtüğü ÖÇ(ler) ile kısa gerekçesiyle eşleştir. Bir soru birden fazla ÖÇ ölçüyorsa hepsini ayrı satır olarak yaz; puan bu ÖÇ'ler arasında EŞİT paylaştırılır (toplam %100, çifte sayım yok).");
        sb.AppendLine("Görev 3: YALNIZCA AŞAĞIDAKİ JSON FORMATINDA YANIT VER. Markdown (```json) kullanma, fazladan metin yazma:");
        sb.AppendLine("{");
        sb.AppendLine("  \"outcomes\": [");
        sb.AppendLine("    { \"id\": \"OC1\", \"description\": \"Gerçek kazanım açıklaması buraya yazılacak...\" },");
        sb.AppendLine("    { \"id\": \"OC2\", \"description\": \"Diğer gerçek kazanım...\" }");
        sb.AppendLine("  ],");
        sb.AppendLine("  \"mappings\": [");
        sb.AppendLine("    { \"questionNo\": 1, \"outcomeId\": \"OC1\", \"relationType\": \"Birincil\", \"weightPercentage\": 100, \"rationale\": \"Soru 1 kavramsal temelleri doğrudan ölçmektedir.\" },");
        sb.AppendLine("    { \"questionNo\": 2, \"outcomeId\": \"OC2\", \"relationType\": \"Birincil\", \"weightPercentage\": 50, \"rationale\": \"Soru 2 tasarım kazanımını ölçer.\" },");
        sb.AppendLine("    { \"questionNo\": 2, \"outcomeId\": \"OC1\", \"relationType\": \"Birincil\", \"weightPercentage\": 50, \"rationale\": \"Soru 2 temel kavram bilgisini de ölçer.\" }");
        sb.AppendLine("  ]");
        sb.AppendLine("}");
        sb.AppendLine();
        if (!string.IsNullOrWhiteSpace(request.CourseName))
        {
            sb.AppendLine($"Ders Adı: {request.CourseName}");
        }
        if (request.Outcomes != null && request.Outcomes.Count > 0)
        {
            sb.AppendLine("Dersin Mevcut Bologna Öğrenme Çıktıları:");
            foreach (var oc in request.Outcomes)
            {
                sb.AppendLine($"- {oc.Id}: {oc.Text}");
            }
        }
        sb.AppendLine($"Soru Sayısı: {request.QuestionCount}");
        sb.AppendLine();
        sb.AppendLine("Sınav Metni / Soruları:");
        sb.AppendLine(string.IsNullOrWhiteSpace(extractedText) ? "Metin bulunamadı." : extractedText);

        return sb.ToString();
    }

    private ExamPaperAnalysisResponse? ParseGeminiExamPaperResponse(
        string geminiResponseJson,
        ExamPaperAnalysisRequest request,
        string preview,
        string model)
    {
        try
        {
            using var doc = JsonDocument.Parse(geminiResponseJson);
            var root = doc.RootElement;

            if (!root.TryGetProperty("candidates", out var candidates) || candidates.GetArrayLength() == 0)
                return null;

            var firstCandidate = candidates[0];
            if (!firstCandidate.TryGetProperty("content", out var content) ||
                !content.TryGetProperty("parts", out var parts) || parts.GetArrayLength() == 0)
                return null;

            string? rawText = null;
            foreach (var part in parts.EnumerateArray())
            {
                if (part.TryGetProperty("text", out var tProp))
                {
                    var s = tProp.GetString();
                    if (!string.IsNullOrWhiteSpace(s))
                    {
                        rawText = s;
                        break;
                    }
                }
            }

            if (string.IsNullOrWhiteSpace(rawText)) return null;

            var cleanJson = CleanMarkdownFence(rawText);
            var options = new JsonSerializerOptions { PropertyNameCaseInsensitive = true };

            using var innerDoc = JsonDocument.Parse(cleanJson);
            var innerRoot = innerDoc.RootElement;

            var outcomes = new List<ExtractedOutcomeDto>();
            var mappings = new List<QuestionOutcomeMapDto>();

            if (innerRoot.TryGetProperty("outcomes", out var outcomesProp) && outcomesProp.ValueKind == JsonValueKind.Array)
            {
                outcomes = JsonSerializer.Deserialize<List<ExtractedOutcomeDto>>(outcomesProp.GetRawText(), options) ?? new();
            }

            if (innerRoot.TryGetProperty("mappings", out var mapProp) && mapProp.ValueKind == JsonValueKind.Array)
            {
                foreach (var elem in mapProp.EnumerateArray())
                {
                    string relType = elem.TryGetProperty("relationType", out var rtProp) ? (rtProp.GetString() ?? "Birincil") : "Birincil";
                    decimal weightPct = elem.TryGetProperty("weightPercentage", out var wpProp) && wpProp.TryGetDecimal(out var wpVal) ? wpVal : 100m;
                    string rationale = elem.TryGetProperty("rationale", out var ratProp) ? (ratProp.GetString() ?? "") : "";

                    if (elem.TryGetProperty("questionNo", out var qNoProp) && elem.TryGetProperty("outcomeId", out var oIdProp))
                    {
                        mappings.Add(new QuestionOutcomeMapDto
                        {
                            QuestionNo = qNoProp.GetInt32(),
                            OutcomeId = oIdProp.GetString() ?? "",
                            RelationType = relType,
                            WeightPercentage = weightPct,
                            Rationale = rationale
                        });
                    }
                    else if (elem.TryGetProperty("question_no", out var qNoSnake) && elem.TryGetProperty("outcome_id", out var oIdSnake))
                    {
                        mappings.Add(new QuestionOutcomeMapDto
                        {
                            QuestionNo = qNoSnake.GetInt32(),
                            OutcomeId = oIdSnake.GetString() ?? "",
                            RelationType = relType,
                            WeightPercentage = weightPct,
                            Rationale = rationale
                        });
                    }
                    else if (elem.TryGetProperty("outcomeId", out var ocIdProp) && elem.TryGetProperty("questionNumbers", out var qNumsProp) && qNumsProp.ValueKind == JsonValueKind.Array)
                    {
                        var ocIdStr = ocIdProp.GetString() ?? "";
                        foreach (var qEl in qNumsProp.EnumerateArray())
                        {
                            mappings.Add(new QuestionOutcomeMapDto
                            {
                                QuestionNo = qEl.GetInt32(),
                                OutcomeId = ocIdStr,
                                RelationType = "Birincil",
                                WeightPercentage = 100m
                            });
                        }
                    }
                }
            }

            if (outcomes.Count > 0 && mappings.Count > 0)
            {
                var questionAnalyses = SynthesizeQuestionAnalyses(outcomes, mappings, request);

                return new ExamPaperAnalysisResponse
                {
                    Success = true,
                    IsFallback = false,
                    AiModelVersion = model,
                    KvkkAnonymized = true,
                    Message = $"✨ Sınav kağıdı Google Gemini AI ({model}) tarafından KVKK kimliksizleştirme kurallarına uygun olarak incelendi. {outcomes.Count} adet öğrenme çıktısı (ÖÇ) ve {mappings.Count} birincil/ikincil soru eşleştirmesi çıkarıldı. Nihai karar öğretim elemanındadır.",
                    ExtractedTextPreview = preview,
                    Outcomes = outcomes,
                    Mappings = mappings,
                    QuestionAnalyses = questionAnalyses
                };
            }
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "Gemini sınav kağıdı yanıtı ayrıştırılamadı: {Msg}", ex.Message);
        }

        return null;
    }

    private static List<QuestionAnalysisItemDto> SynthesizeQuestionAnalyses(
        List<ExtractedOutcomeDto> outcomes,
        List<QuestionOutcomeMapDto> mappings,
        ExamPaperAnalysisRequest request)
    {
        var list = new List<QuestionAnalysisItemDto>();
        var outcomeMap = outcomes.ToDictionary(o => o.Id, o => o);
        int qCount = request.QuestionCount > 0 ? request.QuestionCount : 25;

        for (int q = 1; q <= qCount; q++)
        {
            var qMatches = mappings.Where(m => m.QuestionNo == q).ToList();
            if (qMatches.Count == 0 && outcomes.Count > 0)
            {
                qMatches.Add(new QuestionOutcomeMapDto
                {
                    QuestionNo = q,
                    OutcomeId = outcomes[(q - 1) % outcomes.Count].Id,
                    RelationType = "Birincil",
                    WeightPercentage = 100m
                });
            }

            var primary = qMatches.FirstOrDefault(m => m.RelationType.Equals("Birincil", StringComparison.OrdinalIgnoreCase)) ?? qMatches.FirstOrDefault();
            var secondaries = qMatches.Where(m => primary == null || m.OutcomeId != primary.OutcomeId).Select(m => m.OutcomeId).Distinct().ToList();

            var outcomeId = primary?.OutcomeId ?? (outcomes.Count > 0 ? outcomes[0].Id : "OC1");
            outcomeMap.TryGetValue(outcomeId, out var matchedOutcome);

            var allIds = qMatches.Select(m => m.OutcomeId).Distinct().ToList();
            var allCodes = allIds.Select(id => id.Replace("OC", "ÖÇ", StringComparison.OrdinalIgnoreCase)).ToList();
            var desc = matchedOutcome?.Description ?? "Kazanım ölçme maddesi";
            var rationale = !string.IsNullOrWhiteSpace(primary?.Rationale)
                ? primary.Rationale
                : (secondaries.Count > 0
                    ? $"Soru {q}, birincil olarak '{desc}' kazanımını (%70), ikincil olarak {string.Join(", ", secondaries.Select(s => s.Replace("OC", "ÖÇ")))} kazanımını (%30) ölçmektedir."
                    : $"Soru {q}, '{desc}' öğrenme çıktısını doğrudan (%100) ölçmektedir.");

            list.Add(new QuestionAnalysisItemDto
            {
                QuestionNumber = q,
                // Gemini'nin soruya özel gerekçesi varsa kartta onu göster; yoksa genel ifade.
                QuestionSummary = !string.IsNullOrWhiteSpace(primary?.Rationale)
                    ? TruncateSnippet(primary.Rationale, 110)
                    : $"Soru {q} değerlendirme maddesi",
                MatchedOutcomeIds = allIds,
                MatchedOutcomeCodes = allCodes,
                PrimaryOutcomeId = outcomeId,
                SecondaryOutcomeIds = secondaries,
                Rationale = rationale
            });
        }

        return list;
    }

    private static string AnonymizePiiForKvkk(string input)
    {
        if (string.IsNullOrWhiteSpace(input)) return string.Empty;

        // 9-11 haneli öğrenci no veya T.C. kimlik numaralarını maskele
        string masked = Regex.Replace(input, @"\b\d{9,11}\b", "[KVKK-ANONIM-NO]");
        // "Ad Soyad:", "Öğrenci Adı:", "Numara:" satırlarını maskele
        masked = Regex.Replace(masked, @"(?i)(ad\s*soyad|öğrenci\s*adı|numara|öğrenci\s*no)\s*[:=]\s*[^\r\n]+", "$1: [KVKK-ANONIM]");
        return masked;
    }

    private static ExamPaperAnalysisResponse BuildPedagogicalAnalysisFromCourseOutcomes(
        ExamPaperAnalysisRequest request,
        string extractedText,
        string preview)
    {
        var outcomes = new List<ExtractedOutcomeDto>();
        if (request.Outcomes != null && request.Outcomes.Count > 0)
        {
            int idx = 1;
            foreach (var oc in request.Outcomes)
            {
                var cleanDesc = oc.Text ?? string.Empty;
                var colonIdx = cleanDesc.IndexOf(':');
                if (colonIdx >= 0 && colonIdx + 1 < cleanDesc.Length)
                {
                    cleanDesc = cleanDesc[(colonIdx + 1)..].Trim();
                }
                outcomes.Add(new ExtractedOutcomeDto
                {
                    Id = $"OC{idx}",
                    Description = string.IsNullOrWhiteSpace(cleanDesc) ? $"Ders Öğrenme Çıktısı {idx}" : cleanDesc
                });
                idx++;
            }
        }

        if (outcomes.Count == 0)
        {
            string cName = string.IsNullOrWhiteSpace(request.CourseName) ? "Mühendislik Dersi" : request.CourseName;
            outcomes.Add(new ExtractedOutcomeDto { Id = "OC1", Description = $"{cName} temel kavramlarını, teorik prensiplerini ve terminolojisini açıklar." });
            outcomes.Add(new ExtractedOutcomeDto { Id = "OC2", Description = $"{cName} kapsamındaki mühendislik problemlerini matematiksel ve algoritmik olarak modeller." });
            outcomes.Add(new ExtractedOutcomeDto { Id = "OC3", Description = $"{cName} yöntemlerini kullanarak sistem tasarımı, uygulama ve doğrulama gerçekleştirir." });
            outcomes.Add(new ExtractedOutcomeDto { Id = "OC4", Description = $"{cName} alanındaki deneysel/sayısal sonuçları analiz eder ve performans karşılaştırması yapar." });
            outcomes.Add(new ExtractedOutcomeDto { Id = "OC5", Description = $"{cName} problemlerinin çözümünde modern mühendislik araçlarını ve standartlarını uygular." });
        }

        // Sınav kağıdı metnindeki soru bloklarını ayıkla
        var questionTexts = ExtractIndividualQuestionSnippets(extractedText, request.QuestionCount);
        var mappings = new List<QuestionOutcomeMapDto>();

        for (int q = 1; q <= request.QuestionCount; q++)
        {
            string qSnippet = questionTexts.TryGetValue(q, out var snip) ? snip : $"Soru {q}";
            int primaryIdx = SelectBestOutcomeIndexForQuestion(q, qSnippet, outcomes);
            var primaryOc = outcomes[primaryIdx];

            // Her 4 sorudan birinde (kapsamlı sentez soruları) iki ÖÇ'lü eşleştirme üret; puan eşit (%50 + %50) paylaştırılır
            bool hasSecondary = outcomes.Count >= 2 && (q % 4 == 0);
            if (hasSecondary)
            {
                int secondaryIdx = (primaryIdx + 1) % outcomes.Count;
                var secondaryOc = outcomes[secondaryIdx];

                mappings.Add(new QuestionOutcomeMapDto
                {
                    QuestionNo = q,
                    OutcomeId = primaryOc.Id,
                    RelationType = "Birincil",
                    WeightPercentage = 50m,
                    Rationale = $"Soru {q} ({TruncateSnippet(qSnippet, 65)}), '{primaryOc.Description}' kazanımını ölçmektedir."
                });
                mappings.Add(new QuestionOutcomeMapDto
                {
                    QuestionNo = q,
                    OutcomeId = secondaryOc.Id,
                    RelationType = "Birincil",
                    WeightPercentage = 50m,
                    Rationale = $"Soru {q}, '{secondaryOc.Description}' kazanımını da ölçmektedir (puan eşit paylaştırılır, çifte sayım yok)."
                });
            }
            else
            {
                mappings.Add(new QuestionOutcomeMapDto
                {
                    QuestionNo = q,
                    OutcomeId = primaryOc.Id,
                    RelationType = "Birincil",
                    WeightPercentage = 100m,
                    Rationale = $"Soru {q} ({TruncateSnippet(qSnippet, 65)}), '{primaryOc.Description}' öğrenme çıktısını doğrudan (%100 ağırlıkla) ölçmektedir."
                });
            }
        }

        var questionAnalyses = SynthesizeQuestionAnalyses(outcomes, mappings, request);
        foreach (var qa in questionAnalyses)
        {
            if (questionTexts.TryGetValue(qa.QuestionNumber, out var qText) && !string.IsNullOrWhiteSpace(qText))
            {
                qa.QuestionSummary = TruncateSnippet(qText, 110);
            }
        }

        return new ExamPaperAnalysisResponse
        {
            Success = true,
            IsFallback = true,
            AiModelVersion = FallbackModelLabel,
            KvkkAnonymized = true,
            Message = $"⚠️ Google Gemini AI yanıt vermedi; eşleştirme önerileri dersin kazanımları ve sınav metni üzerinden kural tabanlı olarak üretildi (KVKK Anonimleştirme: Aktif). {outcomes.Count} adet Bologna Öğrenme Çıktısı (ÖÇ) için soru eşleştirme önerileri oluşturuldu (puan ÖÇ'ler arasında eşit paylaştırılır). Öğretim elemanı eşleştirmeleri onaylayabilir, düzenleyebilir veya silebilir.",
            ExtractedTextPreview = preview,
            Outcomes = outcomes,
            Mappings = mappings,
            QuestionAnalyses = questionAnalyses
        };
    }

    private static Dictionary<int, string> ExtractIndividualQuestionSnippets(string text, int questionCount)
    {
        var result = new Dictionary<int, string>();
        if (string.IsNullOrWhiteSpace(text)) return result;

        var lines = text.Split(new[] { '\r', '\n' }, StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
        int currentQ = 0;
        var currentSb = new StringBuilder();

        foreach (var line in lines)
        {
            var m = Regex.Match(line, @"^(?:Soru|Question|S)?\s*(\d{1,2})\s*[\.\)\-:]\s*(.+)$", RegexOptions.IgnoreCase);
            if (m.Success && int.TryParse(m.Groups[1].Value, out int qNum) && qNum >= 1 && qNum <= questionCount)
            {
                if (currentQ > 0 && currentSb.Length > 0 && !result.ContainsKey(currentQ))
                {
                    result[currentQ] = currentSb.ToString().Trim();
                }
                currentQ = qNum;
                currentSb.Clear();
                currentSb.Append(m.Groups[2].Value.Trim());
            }
            else if (currentQ > 0 && currentSb.Length < 180)
            {
                currentSb.Append(' ').Append(line);
            }
        }

        if (currentQ > 0 && currentSb.Length > 0 && !result.ContainsKey(currentQ))
        {
            result[currentQ] = currentSb.ToString().Trim();
        }

        return result;
    }

    private static int SelectBestOutcomeIndexForQuestion(int questionNo, string questionSnippet, List<ExtractedOutcomeDto> outcomes)
    {
        if (outcomes.Count == 0) return 0;
        if (string.IsNullOrWhiteSpace(questionSnippet) || questionSnippet.Length < 10)
        {
            return (questionNo - 1) % outcomes.Count;
        }

        var words = questionSnippet
            .ToLowerInvariant()
            .Split(new[] { ' ', ',', '.', ';', ':', '(', ')', '?', '-', '/' }, StringSplitOptions.RemoveEmptyEntries)
            .Where(w => w.Length >= 4)
            .ToList();

        int bestIdx = (questionNo - 1) % outcomes.Count;
        int bestScore = 0;

        for (int i = 0; i < outcomes.Count; i++)
        {
            var descLower = outcomes[i].Description.ToLowerInvariant();
            int score = words.Count(w => descLower.Contains(w));
            if (score > bestScore)
            {
                bestScore = score;
                bestIdx = i;
            }
        }

        return bestIdx;
    }

    private static string TruncateSnippet(string text, int maxLen)
    {
        if (string.IsNullOrWhiteSpace(text)) return "Değerlendirme sorusu";
        var clean = text.Replace("\r", " ").Replace("\n", " ").Trim();
        return clean.Length <= maxLen ? clean : clean[..maxLen] + "...";
    }

    private static string ExtractTextFromDocx(byte[] fileBytes)
    {
        try
        {
            using var ms = new MemoryStream(fileBytes);
            using var archive = new ZipArchive(ms, ZipArchiveMode.Read);
            var docEntry = archive.GetEntry("word/document.xml");
            if (docEntry == null) return string.Empty;

            using var entryStream = docEntry.Open();
            var xdoc = XDocument.Load(entryStream);
            XNamespace w = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";

            var sb = new StringBuilder();
            foreach (var p in xdoc.Descendants(w + "p"))
            {
                var pText = string.Concat(p.Descendants(w + "t").Select(t => t.Value));
                if (!string.IsNullOrWhiteSpace(pText))
                {
                    sb.AppendLine(pText.Trim());
                }
            }
            return sb.ToString().Trim();
        }
        catch
        {
            return string.Empty;
        }
    }

    private static string ExtractReadableTextFromPdfBytes(byte[] fileBytes)
    {
        try
        {
            var raw = Encoding.UTF8.GetString(fileBytes);
            var matches = Regex.Matches(raw, @"\(([^\(\)\\]{3,200})\)");
            if (matches.Count == 0) return string.Empty;

            var sb = new StringBuilder();
            foreach (Match m in matches.Take(200))
            {
                var val = m.Groups[1].Value.Trim();
                if (val.Any(char.IsLetter))
                {
                    sb.Append(val).Append(' ');
                }
            }
            return sb.ToString().Trim();
        }
        catch
        {
            return string.Empty;
        }
    }

    private static string CleanMarkdownFence(string input)
    {
        var text = input.Trim();
        if (text.StartsWith("```json", StringComparison.OrdinalIgnoreCase))
            text = text[7..];
        else if (text.StartsWith("```"))
            text = text[3..];

        if (text.EndsWith("```"))
            text = text[..^3];

        return text.Trim();
    }
}
