using System.Text.Json;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;
using SDS.API.Data;
using SDS.API.Services;

namespace SDS.API.Controllers;

[ApiController]
[EnableRateLimiting(SecurityHardening.AiPolicy)]
[Route("api/ai-analysis")]
[Route("api/[controller]")]
public class AiAnalysisController : ControllerBase
{
    private readonly AppDbContext _context;
    private readonly IGeminiService _geminiService;

    public AiAnalysisController(AppDbContext context, IGeminiService geminiService)
    {
        _context = context;
        _geminiService = geminiService;
    }

    /// <summary>
    /// Sınav Kağıdını (PDF, Word/DOCX, Görsel veya Metin) okuyarak dersin Bologna Öğrenme Çıktıları (ÖÇ) ile
    /// Google Gemini AI üzerinden otomatik soru-kazanım eşleştirmesi yapar.
    /// </summary>
    [HttpPost("analyze-exam-paper")]
    [HttpPost("map-outcomes")]
    [Consumes("multipart/form-data")]
    public async Task<ActionResult<ExamPaperAnalysisResponse>> AnalyzeExamPaper(
        IFormFile? examPaperFile,
        [FromForm] int? courseId,
        [FromForm] string? courseName,
        [FromForm] int? questionCount,
        [FromForm] string? examPaperText,
        [FromForm] string? outcomesJson,
        CancellationToken cancellationToken)
    {
        var outcomes = new List<OutcomeItemDto>();

        if (!string.IsNullOrWhiteSpace(outcomesJson))
        {
            try
            {
                var parsed = JsonSerializer.Deserialize<List<OutcomeItemDto>>(outcomesJson, new JsonSerializerOptions
                {
                    PropertyNameCaseInsensitive = true
                });
                if (parsed != null) outcomes.AddRange(parsed);
            }
            catch { }
        }

        string resolvedCourseName = courseName ?? "Üniversite Sınavı";

        if (courseId.HasValue && courseId.Value > 0)
        {
            var course = await _context.Courses
                .Include(c => c.LearningOutcomes.Where(l => l.IsActive))
                .AsNoTracking()
                .FirstOrDefaultAsync(c => c.Id == courseId.Value, cancellationToken);

            var currentUser = await CurrentUserResolver.ResolveAsync(HttpContext, _context);
            if (course != null && !CourseAccess.IsCourseStaff(course, currentUser))
            {
                return StatusCode(StatusCodes.Status403Forbidden, new { message = "Bu dersin sınav kağıdını analiz etme yetkiniz bulunmamaktadır." });
            }

            if (course != null)
            {
                resolvedCourseName = $"{course.Code} - {course.Name}";
                if (outcomes.Count == 0 && course.LearningOutcomes.Any())
                {
                    outcomes = course.LearningOutcomes
                        .OrderBy(lo => lo.Code)
                        .Select(lo => new OutcomeItemDto
                        {
                            Id = lo.Id.ToString(),
                            Text = $"{lo.Code}: {lo.Description}"
                        })
                        .ToList();
                }
            }
        }

        byte[]? fileBytes = null;
        string? fileName = null;
        string? contentType = null;

        if (examPaperFile != null && examPaperFile.Length > 0)
        {
            using var ms = new MemoryStream();
            await examPaperFile.CopyToAsync(ms, cancellationToken);
            fileBytes = ms.ToArray();
            fileName = examPaperFile.FileName;
            contentType = examPaperFile.ContentType;
        }

        var result = await _geminiService.AnalyzeExamPaperAndMapOutcomesAsync(new ExamPaperAnalysisRequest
        {
            CourseName = resolvedCourseName,
            QuestionCount = questionCount.HasValue && questionCount.Value > 0 ? questionCount.Value : 25,
            Outcomes = outcomes,
            ExamPaperText = examPaperText,
            FileBytes = fileBytes,
            FileName = fileName,
            ContentType = contentType
        }, cancellationToken);

        return Ok(result);
    }

    /// <summary>
    /// JSON gövdesi ile sınav soruları metnini ve Bologna kazanımlarını Gemini AI ile analiz eder.
    /// </summary>
    [HttpPost("analyze-json")]
    public async Task<ActionResult<ExamPaperAnalysisResponse>> AnalyzeExamPaperJson(
        [FromBody] ExamPaperAnalysisRequest request,
        CancellationToken cancellationToken)
    {
        var result = await _geminiService.AnalyzeExamPaperAndMapOutcomesAsync(request, cancellationToken);
        return Ok(result);
    }
}
