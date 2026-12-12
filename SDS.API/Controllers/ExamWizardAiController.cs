using System.Text.Json;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using SDS.API.Data;
using SDS.API.Entities;
using SDS.API.Services;

namespace SDS.API.Controllers;

/// <summary>
/// Sınav sihirbazının yapay zeka yardımcıları. Hepsi yalnızca ÖNERİ üretir; sonucu öğretim elemanı görür, düzeltir ve onaylar.
/// Yapay zeka servisi yapılandırılmamış veya yanıt vermiyorsa 503 döner ve manuel akış (elle anahtar girişi, elle eşleştirme)
/// aynen çalışmaya devam eder (Teslim Gereksinimleri 3, 4 ve 9).
/// </summary>
[ApiController]
[EnableRateLimiting(SecurityHardening.AiPolicy)]
[Route("api/exam-wizard/ai")]
public class ExamWizardAiController : ControllerBase
{
    private const string Letters = "ABCDEFGH";
    private readonly AppDbContext _context;
    private readonly IGeminiService _gemini;

    public ExamWizardAiController(AppDbContext context, IGeminiService gemini)
    {
        _context = context;
        _gemini = gemini;
    }

    /// <summary>
    /// Soru kitapçığında doğru cevaplar işaretliyse (cevap anahtarı tablosu, işaretli şık vb.) yapay zeka ile ayrıştırır.
    /// Okunamayan sorular ayrı listelenir; öğretim elemanı bunları elle tamamlar.
    /// </summary>
    [HttpPost("extract-answer-key")]
    [Consumes("multipart/form-data")]
    [RequestSizeLimit(25 * 1024 * 1024)]
    public async Task<IActionResult> ExtractAnswerKey(
        IFormFile? file,
        [FromForm] int courseId,
        [FromForm] int questionCount,
        [FromForm] string? bookletType,
        [FromForm] int optionCount = 5,
        CancellationToken ct = default)
    {
        var accessError = await CheckCourseStaffAsync(courseId);
        if (accessError != null) return accessError;

        var validation = ExamReportsController.ValidateDocument(file);
        if (validation != null) return BadRequest(new { message = validation });
        if (questionCount < 1 || questionCount > 200) return BadRequest(new { message = "Soru sayısı 1-200 aralığında olmalıdır." });
        optionCount = Math.Clamp(optionCount, 2, 8);
        string booklet = ExamReportsController.NormalizeBooklet(bookletType);

        if (!_gemini.IsConfigured)
        {
            return StatusCode(StatusCodes.Status503ServiceUnavailable, new { message = "Yapay zeka servisi yapılandırılmamış. Cevap anahtarını elle girebilir veya optikteki anahtar satırını kullanabilirsiniz." });
        }

        var bytes = await ReadAsync(file!, ct);
        string validLetters = Letters[..optionCount];
        string prompt =
            $"Ekteki belge bir sınavın {booklet} kitapçığıdır ve {questionCount} çoktan seçmeli soru içerir (şıklar: {string.Join(", ", validLetters.ToCharArray())}).\n" +
            "Belgede doğru cevaplar belirtilmişse (cevap anahtarı tablosu, işaretlenmiş/kalın/renkli şık, 'Cevap: B' gibi ifadeler) her sorunun doğru şıkkını çıkar.\n" +
            "Doğru cevabı belgede AÇIKÇA görmediğin soruyu kendin ÇÖZME ve TAHMİN ETME; o soruyu answer=null olarak bırak.\n" +
            "Yalnızca şu JSON biçiminde yanıt ver:\n" +
            "{ \"answers\": [ { \"question\": 1, \"answer\": \"B\", \"evidence\": \"kısa gerekçe\" } ], \"notes\": \"varsa genel not\" }";

        var result = await _gemini.GenerateAsync(prompt, new[] { new AiDocumentInput($"{booklet} kitapçığı", bytes, file!.FileName, file.ContentType) }, expectJson: true, ct);
        if (result == null)
        {
            return StatusCode(StatusCodes.Status503ServiceUnavailable, new { message = "Yapay zeka servisine şu anda ulaşılamıyor. Cevap anahtarını elle girebilirsiniz." });
        }

        var found = new Dictionary<int, (string Answer, string? Evidence)>();
        string? notes = null;
        try
        {
            using var doc = JsonDocument.Parse(result.Value.Text);
            if (doc.RootElement.TryGetProperty("notes", out var n) && n.ValueKind == JsonValueKind.String) notes = n.GetString();
            if (doc.RootElement.TryGetProperty("answers", out var arr) && arr.ValueKind == JsonValueKind.Array)
            {
                foreach (var item in arr.EnumerateArray())
                {
                    if (!item.TryGetProperty("question", out var qEl) || !qEl.TryGetInt32(out int q)) continue;
                    if (q < 1 || q > questionCount) continue;
                    var ans = item.TryGetProperty("answer", out var aEl) && aEl.ValueKind == JsonValueKind.String ? aEl.GetString() : null;
                    ans = new string((ans ?? string.Empty).ToUpperInvariant().Where(c => validLetters.Contains(c)).Distinct().ToArray());
                    if (string.IsNullOrEmpty(ans)) continue;
                    var ev = item.TryGetProperty("evidence", out var eEl) && eEl.ValueKind == JsonValueKind.String ? eEl.GetString() : null;
                    found[q] = (ans, ev);
                }
            }
        }
        catch (JsonException)
        {
            return StatusCode(StatusCodes.Status502BadGateway, new { message = "Yapay zeka yanıtı okunamadı. Cevap anahtarını elle giriniz veya tekrar deneyiniz." });
        }

        var unreadable = Enumerable.Range(1, questionCount).Where(q => !found.ContainsKey(q)).ToList();
        return Ok(new
        {
            bookletType = booklet,
            aiModel = result.Value.Model,
            notes,
            answers = Enumerable.Range(1, questionCount).Select(q => new
            {
                question = q,
                answer = found.TryGetValue(q, out var v) ? v.Answer : null,
                evidence = found.TryGetValue(q, out var v2) ? v2.Evidence : null
            }),
            unreadableQuestions = unreadable,
            message = unreadable.Count == 0
                ? "Cevap anahtarı soru kitapçığından ayrıştırıldı. Lütfen kontrol edip onaylayınız."
                : $"{questionCount - unreadable.Count} sorunun cevabı ayrıştırıldı; {unreadable.Count} soru belgede okunamadı ve elle girilmelidir."
        });
    }

    /// <summary>
    /// Ana kitapçık (A) ile başka bir kitapçığın (B, C...) belgelerini karşılaştırıp soru ve şık eşleştirmesi önerir.
    /// </summary>
    [HttpPost("suggest-booklet-mapping")]
    [Consumes("multipart/form-data")]
    [RequestSizeLimit(45 * 1024 * 1024)]
    public async Task<IActionResult> SuggestBookletMapping(
        IFormFile? masterFile,
        IFormFile? bookletFile,
        [FromForm] int courseId,
        [FromForm] int questionCount,
        [FromForm] string? bookletType,
        [FromForm] int optionCount = 5,
        CancellationToken ct = default)
    {
        var accessError = await CheckCourseStaffAsync(courseId);
        if (accessError != null) return accessError;

        var v1 = ExamReportsController.ValidateDocument(masterFile);
        var v2 = ExamReportsController.ValidateDocument(bookletFile);
        if (v1 != null || v2 != null) return BadRequest(new { message = "A kitapçığı ve eşleştirilecek kitapçık dosyalarının ikisi de gereklidir. " + (v1 ?? v2) });
        if (questionCount < 1 || questionCount > 200) return BadRequest(new { message = "Soru sayısı 1-200 aralığında olmalıdır." });
        optionCount = Math.Clamp(optionCount, 2, 8);
        string booklet = ExamReportsController.NormalizeBooklet(bookletType);
        if (booklet == "A") return BadRequest(new { message = "A kitapçığı ana kitapçıktır; eşleştirme A dışındaki kitapçıklar için yapılır." });

        if (!_gemini.IsConfigured)
        {
            return StatusCode(StatusCodes.Status503ServiceUnavailable, new { message = "Yapay zeka servisi yapılandırılmamış. Eşleştirmeyi elle yapabilirsiniz." });
        }

        string validLetters = Letters[..optionCount];
        string prompt =
            $"Ekte aynı sınavın iki kitapçığı var: ANA kitapçık (A) ve {booklet} kitapçığı. Her birinde {questionCount} soru ve {optionCount} şık ({validLetters}) bulunur.\n" +
            $"Kitapçıklar arasında soruların sırası ve soruların şıklarının sırası değişmiş olabilir. {booklet} kitapçığındaki her soru için:\n" +
            "- Aynı sorunun ANA kitapçıktaki numarasını (masterQuestion),\n" +
            $"- optionMap: {booklet} kitapçığındaki şıkların sırasıyla ANA kitapçıktaki karşılık harfleri (örn. \"CADBE\" = {booklet}'nin A şıkkı ANA'nın C şıkkıdır) bul.\n" +
            "Emin olmadığın soruda confidence değerini düşük ver. Her ANA soru tam bir kez kullanılmalıdır.\n" +
            "Yalnızca şu JSON biçiminde yanıt ver:\n" +
            "{ \"mappings\": [ { \"question\": 1, \"masterQuestion\": 5, \"optionMap\": \"CADBE\", \"confidence\": 0.9 } ] }";

        var docs = new[]
        {
            new AiDocumentInput("ANA kitapçık (A)", await ReadAsync(masterFile!, ct), masterFile!.FileName, masterFile.ContentType),
            new AiDocumentInput($"{booklet} kitapçığı", await ReadAsync(bookletFile!, ct), bookletFile!.FileName, bookletFile.ContentType)
        };
        var result = await _gemini.GenerateAsync(prompt, docs, expectJson: true, ct);
        if (result == null)
        {
            return StatusCode(StatusCodes.Status503ServiceUnavailable, new { message = "Yapay zeka servisine şu anda ulaşılamıyor. Eşleştirmeyi elle yapabilirsiniz." });
        }

        var suggestions = new List<object>();
        var lowConfidence = new List<int>();
        try
        {
            using var doc = JsonDocument.Parse(result.Value.Text);
            if (doc.RootElement.TryGetProperty("mappings", out var arr) && arr.ValueKind == JsonValueKind.Array)
            {
                var seen = new HashSet<int>();
                foreach (var item in arr.EnumerateArray())
                {
                    if (!item.TryGetProperty("question", out var qEl) || !qEl.TryGetInt32(out int q) || q < 1 || q > questionCount || !seen.Add(q)) continue;
                    if (!item.TryGetProperty("masterQuestion", out var mEl) || !mEl.TryGetInt32(out int mq) || mq < 1 || mq > questionCount) continue;
                    string? optionMap = item.TryGetProperty("optionMap", out var oEl) && oEl.ValueKind == JsonValueKind.String ? oEl.GetString()?.Trim().ToUpperInvariant() : null;
                    bool validMap = optionMap != null && optionMap.Length == optionCount && optionMap.All(c => validLetters.Contains(c)) && optionMap.Distinct().Count() == optionCount;
                    double conf = item.TryGetProperty("confidence", out var cEl) && cEl.TryGetDouble(out var c) ? c : 0.5;
                    if (conf < 0.7 || !validMap) lowConfidence.Add(q);
                    suggestions.Add(new { question = q, masterQuestion = mq, optionMap = validMap ? optionMap : null, confidence = Math.Round(conf, 2) });
                }
            }
        }
        catch (JsonException)
        {
            return StatusCode(StatusCodes.Status502BadGateway, new { message = "Yapay zeka yanıtı okunamadı. Eşleştirmeyi elle yapınız veya tekrar deneyiniz." });
        }

        return Ok(new
        {
            bookletType = booklet,
            aiModel = result.Value.Model,
            mappings = suggestions,
            lowConfidenceQuestions = lowConfidence,
            message = $"{suggestions.Count} soru için eşleştirme önerildi. Öneriyi kontrol edip onaylamanız gerekir" +
                      (lowConfidence.Count > 0 ? $"; {lowConfidence.Count} soruda yapay zeka emin değil." : ".")
        });
    }

    private async Task<IActionResult?> CheckCourseStaffAsync(int courseId)
    {
        var user = await CurrentUserResolver.ResolveAsync(HttpContext, _context);
        var course = await _context.Courses.FindAsync(courseId);
        if (course == null) return NotFound(new { message = "Ders bulunamadı." });
        if (!CourseAccess.IsCourseStaff(course, user))
        {
            return StatusCode(StatusCodes.Status403Forbidden, new { message = "Bu işlemi yalnızca dersin sorumlu veya yardımcı öğretim elemanı yapabilir." });
        }
        return null;
    }

    private static async Task<byte[]> ReadAsync(IFormFile file, CancellationToken ct)
    {
        using var ms = new MemoryStream();
        await file.CopyToAsync(ms, ct);
        return ms.ToArray();
    }
}
