using System.IdentityModel.Tokens.Jwt;
using System.Security.Claims;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using SDS.API.Data;
using SDS.API.DTOs;
using SDS.API.Entities;
using SDS.API.Services;

namespace SDS.API.Controllers;

[ApiController]
[Route("api/[controller]")]
public class ExamsController : ControllerBase
{
    private readonly AppDbContext _context;
    private readonly IExamEvaluationService _evaluationService;
    private readonly IExcelService _excelService;

    public ExamsController(
        AppDbContext context,
        IExamEvaluationService evaluationService,
        IExcelService excelService)
    {
        _context = context;
        _evaluationService = evaluationService;
        _excelService = excelService;
    }

    /// <summary>
    /// Sınav detay ve analiz raporunu okuma (Dekan, Bölüm Başkanı ve Dersin Hocası yetkilidir).
    /// </summary>
    [HttpGet("{id}")]
    [HttpGet("{id}/analysis")]
    public async Task<IActionResult> GetExamAnalysis(int id)
    {
        var currentUser = await GetAuthenticatedUserAsync();

        var exam = await _context.Exams
            .Include(e => e.Course)
                .ThenInclude(c => c.Instructor)
            .Include(e => e.AnswerKeys)
            .Include(e => e.StudentExamResults)
                .ThenInclude(r => r.StudentAnswers)
            .AsNoTracking()
            .FirstOrDefaultAsync(e => e.Id == id);

        if (exam == null)
        {
            return NotFound(new { message = "Sınav bulunamadı." });
        }

        // Erişim Denetimi (Kural 3 - Ders ve Sınav Görünürlüğü İzolasyonu):
        // Bölüm Başkanı (AdminInstructor) dahil olmak üzere hiçbir öğretim üyesi başka bir hocanın sınavlarını veya öğrenci notlarını göremez.
        if (!CourseAccess.IsCourseStaff(exam.Course, currentUser))
        {
            return StatusCode(StatusCodes.Status403Forbidden, new { message = "Bu sınav analizine erişim yetkiniz bulunmamaktadır. Yalnızca dersin sorumlu öğretim üyesi sınav sonuçlarını görüntüleyebilir." });
        }

        var isOwner = CourseAccess.IsCourseStaff(exam.Course, currentUser);

        // Kesinleşmiş sınavın dondurulmuş harf aralıkları (yönetmelik sonradan değişse de notlar değişmez)
        var examScales = RegulationSnapshot.ScalesFor(exam);

        var evaluations = exam.StudentExamResults.Select(r => new StudentEvaluationDto
        {
            StudentNo = r.StudentNumber,
            StudentFullName = r.StudentFullName,
            BookletType = r.BookletType,
            CorrectCount = r.CorrectCount,
            WrongCount = r.WrongCount,
            EmptyCount = r.EmptyCount,
            NetScore = r.NetScore,
            RawScore = r.RawScore,
            FinalScore = r.FinalScore,
            IsAttended = r.IsAttended && r.FinalScore != -1m,
            IsEnabled = r.IsEnabled && r.FinalScore != -1m,
            LetterGrade = r.FinalScore == -1m || !r.IsEnabled ? "G" : ExamEvaluationService.CalculateLetterGrade(r.FinalScore, examScales),
            QuestionResults = r.StudentAnswers.OrderBy(a => a.QuestionNumber).Select(a => new EvaluatedQuestionDto
            {
                QuestionNumber = a.QuestionNumber,
                GivenAnswer = a.GivenAnswer,
                CorrectAnswer = a.CorrectAnswer ?? "",
                IsCorrect = a.IsCorrect ?? false,
                IsEmpty = a.GivenAnswer == "BOŞ",
                EarnedScore = a.EarnedScore
            }).ToList()
        }).ToList();

        var statistics = _evaluationService.CalculateExamStatistics(
            evaluations,
            BookletCanonicalizer.KeysForCanonicalStatistics(exam.AnswerKeys, exam.BookletMappingsJson),
            exam.TotalQuestions);

        return Ok(new
        {
            ExamId = exam.Id,
            CourseId = exam.CourseId,
            Title = exam.Title,
            CourseCode = exam.Course.Code,
            CourseName = exam.Course.Name,
            InstructorId = exam.Course.InstructorId,
            InstructorName = exam.Course.Instructor != null ? $"{exam.Course.Instructor.Title} {exam.Course.Instructor.FullName}".Trim() : "Öğretim Üyesi",
            IsOwner = isOwner,
            ExamDate = exam.ExamDate,
            TotalQuestions = exam.TotalQuestions,
            EvaluatedStudentsCount = evaluations.Count(e => e.IsEnabled && e.IsAttended && e.FinalScore >= 0),
            AbsentStudentsCount = evaluations.Count(e => !e.IsEnabled || !e.IsAttended || e.FinalScore < 0),
            Statistics = statistics,
            Students = evaluations.OrderByDescending(e => e.FinalScore).ToList()
        });
    }

    /// <summary>
    /// Sınav silme: yalnızca dersin sorumlu öğretim elemanı; kapatılmış/arşivlenmiş dönemde silinemez. Denetim kaydına yazılır.
    /// </summary>
    [HttpDelete("{id}")]
    public async Task<IActionResult> DeleteExam(int id)
    {
        var currentUser = await GetAuthenticatedUserAsync();

        var exam = await _context.Exams
            .Include(e => e.Course)
            .Include(e => e.StudentExamResults)
                .ThenInclude(r => r.StudentAnswers)
            .Include(e => e.AnswerKeys)
            .Include(e => e.OutcomeQuestionMappings)
            .FirstOrDefaultAsync(e => e.Id == id);

        if (exam == null)
        {
            return NotFound(new { message = "Sınav bulunamadı." });
        }

        if (!CourseAccess.IsResponsibleInstructor(exam.Course, currentUser))
        {
            return StatusCode(StatusCodes.Status403Forbidden, new
            {
                message = "Sınav silme yetkisi yalnızca dersin sorumlu öğretim elemanına aittir."
            });
        }

        var lockReason = await TermGuard.GetLockReasonAsync(_context, exam.Course);
        if (lockReason != null)
        {
            return BadRequest(new { message = lockReason });
        }
        if (!ExamReportStatus.IsEditableByStaff(exam.ReportStatus))
        {
            return BadRequest(new { message = exam.ReportStatus == ExamReportStatus.Approved
                ? "Sınav raporu Bölüm Başkanlığınca onaylandığı için notlar değiştirilemez."
                : "Sınav raporu Bölüm Başkanlığına gönderildi. Not değişikliği için önce raporu geri çekiniz." });
        }

        foreach (var res in exam.StudentExamResults)
        {
            _context.StudentAnswers.RemoveRange(res.StudentAnswers);
        }
        _context.StudentExamResults.RemoveRange(exam.StudentExamResults);
        _context.AnswerKeys.RemoveRange(exam.AnswerKeys);
        _context.OutcomeQuestionMappings.RemoveRange(exam.OutcomeQuestionMappings);
        _context.Exams.Remove(exam);

        await _context.AddAuditAsync(currentUser, "ExamDeleted", "Exam", exam.Id.ToString(),
            oldValue: $"{exam.Title} ({exam.ExamType}), {exam.StudentExamResults.Count} öğrenci sonucu",
            courseCode: exam.Course.Code, department: exam.Course.Department,
            ipAddress: HttpContext.Connection.RemoteIpAddress?.ToString());
        await _context.SaveChangesAsync();

        return Ok(new { message = "Sınav ve tüm değerlendirme sonuçları silindi; işlem denetim kaydına yazıldı." });
    }

    /// <summary>
    /// Toplu bonus puan: sorumlu veya yardımcı öğretim elemanı. Gerekçe zorunludur; her öğrenci için eski/yeni değer,
    /// kullanıcı, tarih ve gerekçe ScoreChanges tablosuna yazılır (Yönerge 3.4).
    /// </summary>
    [HttpPost("{id}/bonus")]
    [HttpPut("{id}/scores")]
    public async Task<IActionResult> AdjustExamScores(int id, [FromBody] AdjustExamScoresDto request)
    {
        var currentUser = await GetAuthenticatedUserAsync();

        var exam = await _context.Exams
            .Include(e => e.Course)
            .Include(e => e.StudentExamResults)
            .FirstOrDefaultAsync(e => e.Id == id);

        if (exam == null)
        {
            return NotFound(new { message = "Sınav bulunamadı." });
        }

        if (!CourseAccess.IsCourseStaff(exam.Course, currentUser))
        {
            return StatusCode(StatusCodes.Status403Forbidden, new
            {
                message = "Yalnızca dersin sorumlu veya yardımcı öğretim elemanı not değişikliği yapabilir."
            });
        }

        if (string.IsNullOrWhiteSpace(request?.Reason) || request.Reason.Trim().Length < 3)
        {
            return BadRequest(new { message = "Not değişikliği için 'Değişiklik Gerekçesi' girilmesi zorunludur." });
        }

        var lockReason = await TermGuard.GetLockReasonAsync(_context, exam.Course);
        if (lockReason != null)
        {
            return BadRequest(new { message = lockReason });
        }
        if (!ExamReportStatus.IsEditableByStaff(exam.ReportStatus))
        {
            return BadRequest(new { message = exam.ReportStatus == ExamReportStatus.Approved
                ? "Sınav raporu Bölüm Başkanlığınca onaylandığı için notlar değiştirilemez."
                : "Sınav raporu Bölüm Başkanlığına gönderildi. Not değişikliği için önce raporu geri çekiniz." });
        }

        var examScales = RegulationSnapshot.ScalesFor(exam);
        int changed = 0;
        if (request.BonusMap != null && request.BonusMap.Values.Any(b => Math.Abs(b) > GradeComponents.MaxBonusPoints))
        {
            return BadRequest(new { message = $"Bonus puan en fazla ±{GradeComponents.MaxBonusPoints:0.##} olabilir." });
        }
        if (request.BonusMap != null && request.BonusMap.Count > 0)
        {
            foreach (var result in exam.StudentExamResults)
            {
                // Sınava girmeyen öğrenciler (-1) bonustan muaftır
                if (!result.IsEnabled || !result.IsAttended || result.RawScore < 0 || result.FinalScore < 0)
                {
                    continue;
                }

                if (request.BonusMap.TryGetValue(result.StudentNumber.Trim(), out decimal bonus))
                {
                    decimal oldScore = result.FinalScore;
                    string? oldLetter = result.LetterGrade;
                    // Bonus temel notun (sınav + varsa proje/bileşenler) üzerine eklenir; bileşen ağırlıkları korunur
                    decimal baseScore = GradeComponents.WeightedBaseScore(result.RawScore, result.ProjectScore, exam.ProjectWeight);
                    result.FinalScore = Math.Min(100m, Math.Max(0m, Math.Round(baseScore + bonus, 2)));
                    result.LetterGrade = ExamEvaluationService.CalculateLetterGrade(result.FinalScore, examScales);
                    if (oldScore != result.FinalScore)
                    {
                        changed++;
                        await AddScoreChangeAsync(exam, result, null, oldScore, result.FinalScore, oldLetter, result.LetterGrade, $"Bonus ({bonus:+0.##;-0.##}): {request.Reason.Trim()}", currentUser!);
                    }
                }
            }

            await _context.SaveChangesAsync();
        }

        return Ok(new { message = $"{changed} öğrencinin puanı güncellendi ve denetim kaydına yazıldı.", changedCount = changed });
    }

    /// <summary>
    /// Tekil öğrenci not düzenleme. Gerekçe zorunlu; eski/yeni değer denetim kaydına yazılır.
    /// Sınava girmeyen öğrencilerin notu -1 (G) olarak korunur.
    /// </summary>
    [HttpPut("{id}/results/{resultId}")]
    [HttpPut("{id}/students/{studentNo}/score")]
    public async Task<IActionResult> UpdateSingleStudentScore(int id, int? resultId, string? studentNo, [FromBody] UpdateSingleStudentScoreDto request)
    {
        var currentUser = await GetAuthenticatedUserAsync();

        var exam = await _context.Exams
            .Include(e => e.Course)
            .Include(e => e.StudentExamResults)
            .FirstOrDefaultAsync(e => e.Id == id);

        if (exam == null)
        {
            return NotFound(new { message = "Sınav bulunamadı." });
        }

        if (!CourseAccess.IsCourseStaff(exam.Course, currentUser))
        {
            return StatusCode(StatusCodes.Status403Forbidden, new
            {
                message = "Yalnızca dersin sorumlu veya yardımcı öğretim elemanı not değişikliği yapabilir."
            });
        }

        if (string.IsNullOrWhiteSpace(request?.Reason) || request.Reason.Trim().Length < 3)
        {
            return BadRequest(new { message = "Not değişikliği için 'Değişiklik Gerekçesi' girilmesi zorunludur." });
        }

        var lockReason = await TermGuard.GetLockReasonAsync(_context, exam.Course);
        if (lockReason != null)
        {
            return BadRequest(new { message = lockReason });
        }
        if (!ExamReportStatus.IsEditableByStaff(exam.ReportStatus))
        {
            return BadRequest(new { message = exam.ReportStatus == ExamReportStatus.Approved
                ? "Sınav raporu Bölüm Başkanlığınca onaylandığı için notlar değiştirilemez."
                : "Sınav raporu Bölüm Başkanlığına gönderildi. Not değişikliği için önce raporu geri çekiniz." });
        }

        var result = exam.StudentExamResults.FirstOrDefault(r =>
            (resultId.HasValue && r.Id == resultId.Value) ||
            (!string.IsNullOrWhiteSpace(studentNo) && r.StudentNumber.Trim().Equals(studentNo.Trim(), StringComparison.OrdinalIgnoreCase)));

        if (result == null)
        {
            return NotFound(new { message = "Öğrenci sınav sonucu bulunamadı." });
        }

        if (!result.IsEnabled || !result.IsAttended || result.RawScore < 0 || result.FinalScore < 0)
        {
            return BadRequest(new { message = "Sınava girmeyen (-1) öğrencilere not girişi yapılamaz. Nihai not -1 olarak korunur." });
        }

        var examScales = RegulationSnapshot.ScalesFor(exam);
        decimal oldScore = result.FinalScore;
        string? oldLetter = result.LetterGrade;
        result.FinalScore = Math.Min(100m, Math.Max(0m, request.FinalScore));
        result.LetterGrade = ExamEvaluationService.CalculateLetterGrade(result.FinalScore, examScales);

        if (oldScore != result.FinalScore)
        {
            await AddScoreChangeAsync(exam, result, null, oldScore, result.FinalScore, oldLetter, result.LetterGrade, request.Reason.Trim(), currentUser!);
        }
        await _context.SaveChangesAsync();

        return Ok(new { message = "Öğrenci puanı güncellendi ve denetim kaydına yazıldı.", finalScore = result.FinalScore, letterGrade = result.LetterGrade });
    }

    private async Task AddScoreChangeAsync(Exam exam, StudentExamResult result, int? questionNumber, decimal oldScore, decimal newScore,
        string? oldLetter, string? newLetter, string reason, User actor)
    {
        await _context.ScoreChanges.AddAsync(new ScoreChange
        {
            ExamId = exam.Id,
            CourseCode = exam.Course.Code,
            ExamTitle = exam.Title,
            StudentNumber = result.StudentNumber,
            StudentFullName = result.StudentFullName,
            QuestionNumber = questionNumber,
            OldScore = oldScore,
            NewScore = newScore,
            OldLetterGrade = oldLetter,
            NewLetterGrade = newLetter,
            Reason = reason.Length > 1000 ? reason[..1000] : reason,
            ChangedByUserId = actor.Id,
            ChangedByUserName = $"{actor.Title} {actor.FullName}".Trim(),
            ChangedByRole = actor.Role.ToString(),
            ChangedAt = DateTime.UtcNow
        });
    }

    /// <summary>
    /// Optik form ayarı veya format değişikliği (Salt Okunur Denetim Koruması).
    /// </summary>
    [HttpPut("{id}/optical")]
    public async Task<IActionResult> UpdateOpticalSettings(int id, [FromBody] UpdateExamOpticalDto request)
    {
        var currentUser = await GetAuthenticatedUserAsync();

        var exam = await _context.Exams
            .Include(e => e.Course)
            .FirstOrDefaultAsync(e => e.Id == id);

        if (exam == null)
        {
            return NotFound(new { message = "Sınav bulunamadı." });
        }

        // Salt Okunur Denetim Kuralı
        if (!CourseAccess.IsCourseStaff(exam.Course, currentUser))
        {
            return StatusCode(StatusCodes.Status403Forbidden, new 
            { 
                message = "Yalnızca dersin sorumlu öğretim üyesi sınav verilerinde değişiklik yapabilir. İnceleme modu salt okunurdur." 
            });
        }

        var lockReason = await TermGuard.GetLockReasonAsync(_context, exam.Course);
        if (lockReason != null)
        {
            return BadRequest(new { message = lockReason });
        }
        if (!ExamReportStatus.IsEditableByStaff(exam.ReportStatus))
        {
            return BadRequest(new { message = exam.ReportStatus == ExamReportStatus.Approved
                ? "Sınav raporu Bölüm Başkanlığınca onaylandığı için notlar değiştirilemez."
                : "Sınav raporu Bölüm Başkanlığına gönderildi. Not değişikliği için önce raporu geri çekiniz." });
        }

        if (request.OpticalFormatSettingId.HasValue)
        {
            exam.OpticalFormatSettingId = request.OpticalFormatSettingId.Value;
            await _context.SaveChangesAsync();
        }

        return Ok(new { message = "Sınav optik ayarları güncellendi." });
    }

    // Tek kaynak: imzası doğrulanmış JWT + veritabanındaki aktif kullanıcı + güncel rol eşleşmesi
    private Task<User?> GetAuthenticatedUserAsync() => CurrentUserResolver.ResolveAsync(HttpContext, _context);
}

public class AdjustExamScoresDto
{
    public Dictionary<string, decimal>? BonusMap { get; set; }
    public string? Reason { get; set; }
}

public class UpdateExamOpticalDto
{
    public int? OpticalFormatSettingId { get; set; }
}

public class UpdateSingleStudentScoreDto
{
    public decimal FinalScore { get; set; }
    public string? Reason { get; set; }
}
