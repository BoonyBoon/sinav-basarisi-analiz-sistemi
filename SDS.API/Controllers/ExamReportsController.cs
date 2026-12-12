using System.Text;
using System.Text.Json;
using ClosedXML.Excel;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;
using SDS.API.Data;
using SDS.API.Entities;
using SDS.API.Services;

namespace SDS.API.Controllers;

/// <summary>
/// Sınav analiz raporu iş akışı (Teslim Gereksinimleri 3, 6, 10, 11):
/// - Genel değerlendirme metni (yapay zeka taslağı veya öğretim elemanının kendi metni; son söz öğretim elemanında),
/// - Yüksek / orta / düşük başarı gruplarından seçilen örnek kağıtlar,
/// - Soru kitapçığı belgeleri,
/// - Taslak → Bölüm Başkanlığına gönderildi → (Revizyon istendi | Onaylandı) durumları.
/// </summary>
[ApiController]
[Route("api/exam-reports")]
public class ExamReportsController : ControllerBase
{
    private const long MaxDocumentBytes = 20 * 1024 * 1024;
    private static readonly string[] AllowedDocumentExtensions = { ".pdf", ".doc", ".docx", ".odt", ".txt", ".rtf", ".png", ".jpg", ".jpeg", ".webp" };

    private readonly AppDbContext _context;
    private readonly IExamEvaluationService _evaluationService;
    private readonly IGeminiService _gemini;
    private readonly ILogger<ExamReportsController> _logger;

    public ExamReportsController(AppDbContext context, IExamEvaluationService evaluationService, IGeminiService gemini, ILogger<ExamReportsController> logger)
    {
        _context = context;
        _evaluationService = evaluationService;
        _gemini = gemini;
        _logger = logger;
    }

    // ---------------------------------------------------------------------------------------------
    // Bölüm Başkanlığı / Dekanlık: gönderilmiş raporlar
    // ---------------------------------------------------------------------------------------------

    /// <summary>
    /// Bölüm Başkanı: kendi bölümünde gönderilmiş, revizyonu istenmiş veya onaylanmış raporlar (taslaklar listelenmez).
    /// Dekanlık: fakültedeki gönderilmiş ve onaylanmış raporlar (salt okunur).
    /// Öğretim elemanı: kendi derslerindeki tüm raporlar ve durumları.
    /// </summary>
    [HttpGet]
    public async Task<IActionResult> List([FromQuery] string? status)
    {
        var user = await CurrentUserAsync();
        if (user == null) return Unauthorized();

        var query = _context.Exams.AsNoTracking()
            .Include(e => e.Course).ThenInclude(c => c.Instructor)
            .Include(e => e.Course).ThenInclude(c => c.AssistantInstructor)
            .AsQueryable();

        if (user.Role == UserRole.AdminInstructor)
        {
            var dept = user.Department ?? string.Empty;
            // Kendi bölümündeki gönderilmiş raporlar + kendi verdiği derslerin raporları
            query = query.Where(e =>
                (e.Course.Department == dept && e.ReportStatus != ExamReportStatus.Draft) ||
                (e.Course.IsInstructorAssigned && e.Course.InstructorId == user.Id) ||
                e.Course.AssistantInstructorId == user.Id);
        }
        else if (user.Role == UserRole.Admin)
        {
            query = query.Where(e => e.ReportStatus == ExamReportStatus.Submitted || e.ReportStatus == ExamReportStatus.Approved);
        }
        else
        {
            query = query.Where(e => (e.Course.IsInstructorAssigned && e.Course.InstructorId == user.Id) || e.Course.AssistantInstructorId == user.Id);
        }

        if (!string.IsNullOrWhiteSpace(status))
        {
            query = query.Where(e => e.ReportStatus == status);
        }

        var exams = await query.OrderByDescending(e => e.ReportSubmittedAt ?? e.CreatedAt).Take(500).ToListAsync();
        var rows = exams.Select(e => new
        {
            examId = e.Id,
            courseId = e.CourseId,
            courseCode = e.Course.Code,
            courseName = e.Course.Name,
            department = e.Course.Department,
            academicYear = e.Course.AcademicYear,
            semester = e.Course.Semester,
            examTitle = e.Title,
            examType = e.ExamType.ToString(),
            instructorName = e.Course.Instructor != null ? $"{e.Course.Instructor.Title} {e.Course.Instructor.FullName}".Trim() : null,
            assistantName = e.Course.AssistantInstructor != null ? $"{e.Course.AssistantInstructor.Title} {e.Course.AssistantInstructor.FullName}".Trim() : null,
            reportStatus = e.ReportStatus,
            reportStatusLabel = ExamReportStatus.Label(e.ReportStatus),
            e.ReportSubmittedAt,
            e.ReportSubmittedByUserName,
            e.ReportReviewedAt,
            e.ReportReviewedByUserName,
            e.ReportReviewNote,
            hasGeneralEvaluation = !string.IsNullOrWhiteSpace(e.GeneralEvaluationText),
            isOwnCourse = CourseAccess.IsCourseStaff(e.Course, user),
            canReview = CourseAccess.IsDepartmentHeadOf(e.Course, user) && e.ReportStatus == ExamReportStatus.Submitted,
            canOpen = CourseAccess.CanViewExamReport(e, e.Course, user)
        }).ToList();

        return Ok(rows);
    }

    // ---------------------------------------------------------------------------------------------
    // Durum geçişleri
    // ---------------------------------------------------------------------------------------------

    /// <summary>"Bölüm Başkanlığına Gönder": yalnızca dersin öğretim elemanları; genel değerlendirme yazılmış olmalıdır.</summary>
    [HttpPost("{examId}/submit")]
    public async Task<IActionResult> Submit(int examId)
    {
        var (exam, user, error) = await LoadForStaffAsync(examId, requireEditable: true);
        if (error != null) return error;

        if (string.IsNullOrWhiteSpace(exam!.GeneralEvaluationText))
        {
            return BadRequest(new { message = "Rapor gönderilmeden önce 'Sınavın Genel Değerlendirmesi' bölümü doldurulup kaydedilmelidir." });
        }
        if (!exam.StudentExamResults.Any(r => r.IsEnabled && r.IsAttended && r.FinalScore >= 0))
        {
            return BadRequest(new { message = "Değerlendirilmiş öğrencisi olmayan sınavın raporu gönderilemez." });
        }

        string previous = exam.ReportStatus;
        string sender = DisplayName(user!);
        exam.ReportStatus = ExamReportStatus.Submitted;
        exam.ReportSubmittedAt = DateTime.UtcNow;
        exam.ReportSubmittedByUserName = sender;

        var heads = await _context.Users
            .Where(u => u.IsActive && u.Role == UserRole.AdminInstructor && u.Department == exam.Course.Department && u.Id != user!.Id)
            .Select(u => u.Id)
            .ToListAsync();
        foreach (var headId in heads)
        {
            await _context.Notifications.AddAsync(new Notification
            {
                UserId = headId,
                Title = previous == ExamReportStatus.RevisionRequested ? "Revize Edilen Sınav Raporu" : "Yeni Sınav Analiz Raporu",
                Message = $"{sender}, {exam.Course.Code} - {exam.Title} analiz raporunu Bölüm Başkanlığına gönderdi.",
                Type = "Info",
                RelatedUrl = $"/analysis/{exam.Id}",
                CreatedAt = DateTime.UtcNow
            });
        }

        await _context.AddAuditAsync(user, "ExamReportSubmitted", "Exam", exam.Id.ToString(),
            oldValue: ExamReportStatus.Label(previous), newValue: ExamReportStatus.Label(exam.ReportStatus),
            courseCode: exam.Course.Code, department: exam.Course.Department, ipAddress: Ip());
        await _context.SaveChangesAsync();

        return Ok(new { message = "Rapor Bölüm Başkanlığına gönderildi.", reportStatus = exam.ReportStatus });
    }

    /// <summary>Gönderilen rapor Bölüm Başkanlığınca incelenmeden geri çekilebilir (taslağa döner).</summary>
    [HttpPost("{examId}/withdraw")]
    public async Task<IActionResult> Withdraw(int examId)
    {
        var (exam, user, error) = await LoadForStaffAsync(examId, requireEditable: false);
        if (error != null) return error;
        if (exam!.ReportStatus != ExamReportStatus.Submitted)
        {
            return BadRequest(new { message = "Yalnızca gönderilmiş ve henüz incelenmemiş rapor geri çekilebilir." });
        }

        exam.ReportStatus = ExamReportStatus.Draft;
        await _context.AddAuditAsync(user, "ExamReportWithdrawn", "Exam", exam.Id.ToString(),
            oldValue: ExamReportStatus.Label(ExamReportStatus.Submitted), newValue: ExamReportStatus.Label(ExamReportStatus.Draft),
            courseCode: exam.Course.Code, department: exam.Course.Department, ipAddress: Ip());
        await _context.SaveChangesAsync();
        return Ok(new { message = "Rapor geri çekildi; yeniden taslak durumundadır.", reportStatus = exam.ReportStatus });
    }

    [HttpPost("{examId}/approve")]
    public Task<IActionResult> Approve(int examId, [FromBody] ReviewDecisionDto? body) =>
        ReviewAsync(examId, ExamReportStatus.Approved, body?.Note);

    [HttpPost("{examId}/request-revision")]
    public Task<IActionResult> RequestRevision(int examId, [FromBody] ReviewDecisionDto? body) =>
        ReviewAsync(examId, ExamReportStatus.RevisionRequested, body?.Note);

    private async Task<IActionResult> ReviewAsync(int examId, string decision, string? note)
    {
        var user = await CurrentUserAsync();
        var exam = await _context.Exams.Include(e => e.Course).FirstOrDefaultAsync(e => e.Id == examId);
        if (exam == null) return NotFound(new { message = "Sınav bulunamadı." });

        if (!CourseAccess.IsDepartmentHeadOf(exam.Course, user))
        {
            return StatusCode(StatusCodes.Status403Forbidden, new { message = "Raporu yalnızca dersin bağlı olduğu bölümün Bölüm Başkanı inceleyebilir." });
        }
        if (exam.ReportStatus != ExamReportStatus.Submitted)
        {
            return BadRequest(new { message = "Yalnızca Bölüm Başkanlığına gönderilmiş rapor incelenebilir." });
        }
        if (decision == ExamReportStatus.RevisionRequested && string.IsNullOrWhiteSpace(note))
        {
            return BadRequest(new { message = "Revizyon isterken öğretim elemanına iletilecek açıklama zorunludur." });
        }

        exam.ReportStatus = decision;
        exam.ReportReviewedAt = DateTime.UtcNow;
        exam.ReportReviewedByUserName = DisplayName(user!);
        exam.ReportReviewNote = string.IsNullOrWhiteSpace(note) ? null : note.Trim()[..Math.Min(note.Trim().Length, 2000)];

        var staffIds = new[] { exam.Course.IsInstructorAssigned ? exam.Course.InstructorId : null, exam.Course.AssistantInstructorId }
            .Where(id => id.HasValue && id.Value != user!.Id)
            .Select(id => id!.Value)
            .Distinct();
        foreach (var staffId in staffIds)
        {
            await _context.Notifications.AddAsync(new Notification
            {
                UserId = staffId,
                Title = decision == ExamReportStatus.Approved ? "Sınav Raporu Onaylandı" : "Sınav Raporu İçin Revizyon İstendi",
                Message = $"{exam.Course.Code} - {exam.Title}: {ExamReportStatus.Label(decision)}." + (exam.ReportReviewNote != null ? $" Not: {exam.ReportReviewNote}" : ""),
                Type = decision == ExamReportStatus.Approved ? "Success" : "Warning",
                RelatedUrl = $"/analysis/{exam.Id}",
                CreatedAt = DateTime.UtcNow
            });
        }

        await _context.AddAuditAsync(user, decision == ExamReportStatus.Approved ? "ExamReportApproved" : "ExamReportRevisionRequested",
            "Exam", exam.Id.ToString(),
            oldValue: ExamReportStatus.Label(ExamReportStatus.Submitted), newValue: ExamReportStatus.Label(decision),
            reason: exam.ReportReviewNote, courseCode: exam.Course.Code, department: exam.Course.Department, ipAddress: Ip());
        await _context.SaveChangesAsync();

        return Ok(new { message = decision == ExamReportStatus.Approved ? "Rapor onaylandı." : "Öğretim elemanından revizyon istendi.", reportStatus = exam.ReportStatus });
    }

    // ---------------------------------------------------------------------------------------------
    // Genel değerlendirme (Teslim Gereksinimleri 10)
    // ---------------------------------------------------------------------------------------------

    /// <summary>
    /// Yapay zekadan genel değerlendirme TASLAĞI ister; kaydetmez. Öğretim elemanı taslağı düzenleyip kendisi kaydeder.
    /// Servis yapılandırılmamış veya yanıt vermiyorsa 503 döner; öğretim elemanı metni elle yazmaya devam eder.
    /// </summary>
    [EnableRateLimiting(SecurityHardening.AiPolicy)]
    [HttpPost("{examId}/general-evaluation/generate")]
    public async Task<IActionResult> GenerateGeneralEvaluation(int examId, CancellationToken ct)
    {
        var (examTracked, _, error) = await LoadForStaffAsync(examId, requireEditable: true);
        if (error != null) return error;

        if (!_gemini.IsConfigured)
        {
            return StatusCode(StatusCodes.Status503ServiceUnavailable, new { message = "Yapay zeka servisi yapılandırılmamış. Genel değerlendirmeyi kendiniz yazabilirsiniz." });
        }

        var exam = await ExamReportBuilder.LoadExamAsync(_context, examTracked!.Id);
        var evaluations = ExamReportBuilder.BuildEvaluations(exam!, maskStudentIds: true);
        var stats = ExamReportBuilder.BuildStatistics(exam!, evaluations, _evaluationService);
        string prompt = BuildGeneralEvaluationPrompt(exam!, stats);

        var result = await _gemini.GenerateAsync(prompt, expectJson: false, cancellationToken: ct);
        if (result == null)
        {
            return StatusCode(StatusCodes.Status503ServiceUnavailable, new { message = "Yapay zeka servisine şu anda ulaşılamıyor. Genel değerlendirmeyi kendiniz yazabilir veya daha sonra tekrar deneyebilirsiniz." });
        }

        return Ok(new { text = result.Value.Text.Trim(), aiModel = result.Value.Model });
    }

    [HttpPut("{examId}/general-evaluation")]
    public async Task<IActionResult> SaveGeneralEvaluation(int examId, [FromBody] SaveGeneralEvaluationDto body)
    {
        var (exam, user, error) = await LoadForStaffAsync(examId, requireEditable: true);
        if (error != null) return error;

        var text = (body?.Text ?? string.Empty).Replace("\r\n", "\n").Trim();
        if (text.Length > 20000)
        {
            return BadRequest(new { message = "Genel değerlendirme en fazla 20.000 karakter olabilir." });
        }

        string source;
        string? aiModel = null;
        if (!string.IsNullOrWhiteSpace(body?.AiDraftText))
        {
            aiModel = body!.AiModel;
            source = string.Equals(text, body.AiDraftText.Replace("\r\n", "\n").Trim(), StringComparison.Ordinal) ? "AI" : "AI+Edited";
        }
        else if (exam!.GeneralEvaluationSource is "AI" or "AI+Edited" && !string.IsNullOrEmpty(exam.GeneralEvaluationText))
        {
            // Daha önce AI taslağından kaydedilmiş metin sonradan düzenlendi
            aiModel = exam.GeneralEvaluationAiModel;
            source = text == exam.GeneralEvaluationText ? exam.GeneralEvaluationSource : "AI+Edited";
        }
        else
        {
            source = "Manual";
        }

        string? old = exam!.GeneralEvaluationText;
        exam.GeneralEvaluationText = string.IsNullOrEmpty(text) ? null : text;
        exam.GeneralEvaluationSource = string.IsNullOrEmpty(text) ? null : source;
        exam.GeneralEvaluationAiModel = string.IsNullOrEmpty(text) ? null : aiModel;
        exam.GeneralEvaluationUpdatedAt = DateTime.UtcNow;
        exam.GeneralEvaluationUpdatedByUserName = DisplayName(user!);

        await _context.AddAuditAsync(user, "GeneralEvaluationSaved", "Exam", exam.Id.ToString(),
            oldValue: Shorten(old), newValue: $"[{source}] {Shorten(text)}",
            courseCode: exam.Course.Code, department: exam.Course.Department, ipAddress: Ip());
        await _context.SaveChangesAsync();

        return Ok(new
        {
            message = "Genel değerlendirme kaydedildi.",
            exam.GeneralEvaluationText,
            exam.GeneralEvaluationSource,
            exam.GeneralEvaluationAiModel,
            exam.GeneralEvaluationUpdatedAt,
            exam.GeneralEvaluationUpdatedByUserName
        });
    }

    // ---------------------------------------------------------------------------------------------
    // Örnek kağıtlar (Teslim Gereksinimleri 6)
    // ---------------------------------------------------------------------------------------------

    [HttpGet("{examId}/samples")]
    public async Task<IActionResult> GetSamples(int examId, [FromQuery] int? high, [FromQuery] int? mid, [FromQuery] int? low)
    {
        var user = await CurrentUserAsync();
        var exam = await ExamReportBuilder.LoadExamAsync(_context, examId);
        if (exam == null) return NotFound(new { message = "Sınav bulunamadı." });
        if (!CourseAccess.CanViewExamReport(exam, exam.Course, user))
            return StatusCode(StatusCodes.Status403Forbidden, new { message = "Bu sınav raporuna erişim yetkiniz yok." });

        var saved = ExamReportBuilder.ReadSampleCounts(exam);
        var requested = new SampleCountsDto { High = high ?? saved.High, Mid = mid ?? saved.Mid, Low = low ?? saved.Low };
        var evaluations = ExamReportBuilder.BuildEvaluations(exam);
        return Ok(ExamReportBuilder.SelectSamples(evaluations, requested));
    }

    /// <summary>Rapora eklenecek örnek sayılarını kaydeder (Word raporu ve Bölüm Başkanlığı görünümü bu sayıları kullanır).</summary>
    [HttpPut("{examId}/sample-counts")]
    public async Task<IActionResult> SaveSampleCounts(int examId, [FromBody] SampleCountsDto body)
    {
        var (exam, user, error) = await LoadForStaffAsync(examId, requireEditable: true);
        if (error != null) return error;
        if (body.High < 0 || body.Mid < 0 || body.Low < 0 || body.High > 200 || body.Mid > 200 || body.Low > 200)
        {
            return BadRequest(new { message = "Her gruptan 0 ile 200 arasında öğrenci seçilebilir." });
        }
        string? old = exam!.SampleCountsJson;
        exam.SampleCountsJson = ExamReportBuilder.WriteSampleCounts(body);
        await _context.AddAuditAsync(user, "ReportSampleCountsChanged", "Exam", exam.Id.ToString(),
            oldValue: old, newValue: exam.SampleCountsJson, courseCode: exam.Course.Code, department: exam.Course.Department, ipAddress: Ip());
        await _context.SaveChangesAsync();
        return Ok(new { message = "Örnek kağıt sayıları rapora kaydedildi.", counts = body });
    }

    [HttpGet("{examId}/samples/export")]
    public async Task<IActionResult> ExportSamples(int examId, [FromQuery] int? high, [FromQuery] int? mid, [FromQuery] int? low)
    {
        var user = await CurrentUserAsync();
        var exam = await ExamReportBuilder.LoadExamAsync(_context, examId);
        if (exam == null) return NotFound(new { message = "Sınav bulunamadı." });
        if (!CourseAccess.CanViewExamReport(exam, exam.Course, user))
            return StatusCode(StatusCodes.Status403Forbidden, new { message = "Bu sınav raporuna erişim yetkiniz yok." });

        var saved = ExamReportBuilder.ReadSampleCounts(exam);
        var samples = ExamReportBuilder.SelectSamples(ExamReportBuilder.BuildEvaluations(exam),
            new SampleCountsDto { High = high ?? saved.High, Mid = mid ?? saved.Mid, Low = low ?? saved.Low });

        using var wb = new XLWorkbook();
        var summary = wb.Worksheets.Add("Özet");
        summary.Cell(1, 1).Value = $"{exam.Course.Code} - {exam.Course.Name}";
        summary.Cell(2, 1).Value = exam.Title;
        summary.Cell(4, 1).Value = "Grup"; summary.Cell(4, 2).Value = "Sıra"; summary.Cell(4, 3).Value = "Öğrenci No";
        summary.Cell(4, 4).Value = "Ad Soyad"; summary.Cell(4, 5).Value = "Kitapçık"; summary.Cell(4, 6).Value = "Ham Puan";
        summary.Cell(4, 7).Value = "Nihai Puan"; summary.Cell(4, 8).Value = "Harf"; summary.Cell(4, 9).Value = "Doğru";
        summary.Cell(4, 10).Value = "Yanlış"; summary.Cell(4, 11).Value = "Boş";
        summary.Row(4).Style.Font.Bold = true;
        int row = 5;
        foreach (var p in samples.Papers)
        {
            summary.Cell(row, 1).Value = p.GroupLabel; summary.Cell(row, 2).Value = p.Rank; summary.Cell(row, 3).Value = p.StudentNo;
            summary.Cell(row, 4).Value = p.StudentFullName; summary.Cell(row, 5).Value = p.BookletType; summary.Cell(row, 6).Value = p.RawScore;
            summary.Cell(row, 7).Value = p.FinalScore; summary.Cell(row, 8).Value = p.LetterGrade; summary.Cell(row, 9).Value = p.CorrectCount;
            summary.Cell(row, 10).Value = p.WrongCount; summary.Cell(row, 11).Value = p.EmptyCount;
            row++;
        }
        summary.Columns().AdjustToContents();

        var detail = wb.Worksheets.Add("Cevaplar");
        detail.Cell(1, 1).Value = "Grup"; detail.Cell(1, 2).Value = "Öğrenci No"; detail.Cell(1, 3).Value = "Ad Soyad";
        detail.Cell(1, 4).Value = "Soru"; detail.Cell(1, 5).Value = "Verilen Cevap"; detail.Cell(1, 6).Value = "Doğru Cevap";
        detail.Cell(1, 7).Value = "Durum"; detail.Cell(1, 8).Value = "Puan";
        detail.Row(1).Style.Font.Bold = true;
        row = 2;
        foreach (var p in samples.Papers)
        {
            foreach (var a in p.Answers)
            {
                detail.Cell(row, 1).Value = p.GroupLabel; detail.Cell(row, 2).Value = p.StudentNo; detail.Cell(row, 3).Value = p.StudentFullName;
                detail.Cell(row, 4).Value = a.QuestionNumber; detail.Cell(row, 5).Value = a.GivenAnswer; detail.Cell(row, 6).Value = a.CorrectAnswer;
                detail.Cell(row, 7).Value = a.IsCorrect ? "Doğru" : a.IsEmpty ? "Boş" : "Yanlış";
                detail.Cell(row, 8).Value = a.EarnedScore;
                if (a.IsCorrect) detail.Cell(row, 7).Style.Font.FontColor = XLColor.DarkGreen;
                else if (!a.IsEmpty) detail.Cell(row, 7).Style.Font.FontColor = XLColor.DarkRed;
                row++;
            }
        }
        detail.Columns().AdjustToContents();

        using var ms = new MemoryStream();
        wb.SaveAs(ms);
        string fileName = $"{exam.Course.Code}_{exam.Title.Replace(' ', '_')}_Ornek_Kagitlar.xlsx";
        return File(ms.ToArray(), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", fileName);
    }

    // ---------------------------------------------------------------------------------------------
    // Soru kitapçığı belgeleri (Teslim Gereksinimleri 3)
    // ---------------------------------------------------------------------------------------------

    [HttpPost("{examId}/documents")]
    [Consumes("multipart/form-data")]
    [RequestSizeLimit(MaxDocumentBytes + 1024 * 1024)]
    public async Task<IActionResult> UploadDocument(int examId, IFormFile? file, [FromForm] string? bookletType)
    {
        var (exam, user, error) = await LoadForStaffAsync(examId, requireEditable: false);
        if (error != null) return error;
        var lockReason = await TermGuard.GetLockReasonAsync(_context, exam!.Course);
        if (lockReason != null) return BadRequest(new { message = lockReason });

        var validation = ValidateDocument(file);
        if (validation != null) return BadRequest(new { message = validation });

        using var ms = new MemoryStream();
        await file!.CopyToAsync(ms);
        string booklet = NormalizeBooklet(bookletType);

        // Aynı kitapçığın önceki dosyası yenisiyle değiştirilir
        var existing = await _context.ExamDocuments.Where(d => d.ExamId == exam.Id && d.Kind == "QuestionBooklet" && d.BookletType == booklet).ToListAsync();
        _context.ExamDocuments.RemoveRange(existing);

        var doc = new ExamDocument
        {
            ExamId = exam.Id,
            Kind = "QuestionBooklet",
            BookletType = booklet,
            FileName = Path.GetFileName(file.FileName),
            ContentType = string.IsNullOrWhiteSpace(file.ContentType) ? "application/octet-stream" : file.ContentType,
            Data = ms.ToArray(),
            SizeBytes = ms.Length,
            UploadedByUserId = user!.Id,
            UploadedByUserName = DisplayName(user),
            UploadedAt = DateTime.UtcNow
        };
        await _context.ExamDocuments.AddAsync(doc);
        await _context.AddAuditAsync(user, "QuestionBookletUploaded", "Exam", exam.Id.ToString(),
            oldValue: existing.Count > 0 ? existing[0].FileName : null, newValue: $"Kitapçık {booklet}: {doc.FileName} ({doc.SizeBytes / 1024} KB)",
            courseCode: exam.Course.Code, department: exam.Course.Department, ipAddress: Ip());
        await _context.SaveChangesAsync();

        return Ok(new { message = "Soru kitapçığı sınava eklendi.", document = ToDocDto(doc) });
    }

    [HttpGet("{examId}/documents")]
    public async Task<IActionResult> ListDocuments(int examId)
    {
        var user = await CurrentUserAsync();
        var exam = await _context.Exams.Include(e => e.Course).AsNoTracking().FirstOrDefaultAsync(e => e.Id == examId);
        if (exam == null) return NotFound(new { message = "Sınav bulunamadı." });
        if (!CourseAccess.CanViewExamReport(exam, exam.Course, user))
            return StatusCode(StatusCodes.Status403Forbidden, new { message = "Bu sınava erişim yetkiniz yok." });

        var docs = await _context.ExamDocuments.AsNoTracking()
            .Where(d => d.ExamId == examId)
            .OrderBy(d => d.BookletType)
            .Select(d => new { d.Id, d.Kind, d.BookletType, d.FileName, d.ContentType, d.SizeBytes, d.UploadedByUserName, d.UploadedAt })
            .ToListAsync();
        return Ok(docs);
    }

    [HttpGet("documents/{documentId}")]
    public async Task<IActionResult> DownloadDocument(int documentId)
    {
        var user = await CurrentUserAsync();
        var doc = await _context.ExamDocuments.AsNoTracking().Include(d => d.Exam).ThenInclude(e => e.Course)
            .FirstOrDefaultAsync(d => d.Id == documentId);
        if (doc == null) return NotFound(new { message = "Belge bulunamadı." });
        if (!CourseAccess.CanViewExamReport(doc.Exam, doc.Exam.Course, user))
            return StatusCode(StatusCodes.Status403Forbidden, new { message = "Bu belgeye erişim yetkiniz yok." });
        return File(doc.Data, doc.ContentType, doc.FileName);
    }

    [HttpDelete("documents/{documentId}")]
    public async Task<IActionResult> DeleteDocument(int documentId)
    {
        var doc = await _context.ExamDocuments.Include(d => d.Exam).ThenInclude(e => e.Course).FirstOrDefaultAsync(d => d.Id == documentId);
        if (doc == null) return NotFound(new { message = "Belge bulunamadı." });
        var (exam, user, error) = await LoadForStaffAsync(doc.ExamId, requireEditable: true);
        if (error != null) return error;

        _context.ExamDocuments.Remove(doc);
        await _context.AddAuditAsync(user, "QuestionBookletDeleted", "Exam", exam!.Id.ToString(),
            oldValue: $"Kitapçık {doc.BookletType}: {doc.FileName}", courseCode: exam.Course.Code, department: exam.Course.Department, ipAddress: Ip());
        await _context.SaveChangesAsync();
        return Ok(new { message = "Belge silindi." });
    }

    // ---------------------------------------------------------------------------------------------
    // Yardımcılar
    // ---------------------------------------------------------------------------------------------

    internal static string? ValidateDocument(IFormFile? file)
    {
        if (file == null || file.Length == 0) return "Lütfen bir dosya seçiniz.";
        if (file.Length > MaxDocumentBytes) return "Dosya en fazla 20 MB olabilir.";
        var ext = Path.GetExtension(file.FileName).ToLowerInvariant();
        if (!AllowedDocumentExtensions.Contains(ext))
            return $"Desteklenmeyen dosya biçimi ({ext}). Desteklenenler: PDF, Word (.doc/.docx), ODT, RTF, TXT, PNG, JPG, WEBP.";
        return null;
    }

    internal static string NormalizeBooklet(string? b)
    {
        var v = (b ?? "A").Trim().ToUpperInvariant();
        return v.Length == 1 && char.IsLetter(v[0]) ? v : "A";
    }

    private static object ToDocDto(ExamDocument d) => new { d.Id, d.Kind, d.BookletType, d.FileName, d.ContentType, d.SizeBytes, d.UploadedByUserName, d.UploadedAt };

    private async Task<(Exam? Exam, User? User, IActionResult? Error)> LoadForStaffAsync(int examId, bool requireEditable)
    {
        var user = await CurrentUserAsync();
        var exam = await _context.Exams
            .Include(e => e.Course)
            .Include(e => e.StudentExamResults)
            .FirstOrDefaultAsync(e => e.Id == examId);
        if (exam == null) return (null, user, NotFound(new { message = "Sınav bulunamadı." }));
        if (!CourseAccess.IsCourseStaff(exam.Course, user))
        {
            return (null, user, StatusCode(StatusCodes.Status403Forbidden, new
            {
                message = "Bu işlemi yalnızca dersin sorumlu veya yardımcı öğretim elemanı yapabilir."
            }));
        }
        if (requireEditable && !ExamReportStatus.IsEditableByStaff(exam.ReportStatus))
        {
            return (null, user, BadRequest(new
            {
                message = exam.ReportStatus == ExamReportStatus.Approved
                    ? "Rapor Bölüm Başkanlığınca onaylandı; değişiklik yapılamaz."
                    : "Rapor Bölüm Başkanlığına gönderildi. Değişiklik için önce raporu geri çekiniz."
            }));
        }
        return (exam, user, null);
    }

    private static string BuildGeneralEvaluationPrompt(Exam exam, DTOs.ExamStatisticsReportDto stats)
    {
        var sb = new StringBuilder();
        sb.AppendLine("Sen bir üniversitede ölçme ve değerlendirme uzmanısın. Aşağıdaki sınav istatistiklerine dayanarak öğretim elemanı için");
        sb.AppendLine("Türkçe, resmi ve öz bir 'Sınavın Genel Değerlendirmesi' taslağı yaz. Taslak öğretim elemanınca düzenlenecektir; karar vermezsin, destek olursun.");
        sb.AppendLine("Metin şu başlıkları sırayla, her biri kısa paragraf veya madde halinde içermeli:");
        sb.AppendLine("1. Genel başarı durumu  2. Öğrencilerin zorlandığı konular/sorular  3. Başarılı olunan öğrenme çıktıları");
        sb.AppendLine("4. Eksik kalan kazanımlar  5. Öğretim sürecine yönelik iyileştirme önerileri");
        sb.AppendLine("Yalnızca verilen verilere dayan; veri olmayan konuda varsayım yapma, 'veri yetersiz' de. Öğrenci adı kullanma. Markdown başlık işareti (#) kullanma.");
        sb.AppendLine();
        sb.AppendLine($"Ders: {exam.Course.Code} - {exam.Course.Name}; Sınav: {exam.Title} ({exam.ExamType}); Soru sayısı: {exam.TotalQuestions}");
        sb.AppendLine($"Katılan: {stats.TotalEvaluatedStudents}, girmeyen: {stats.AbsentStudentsCount}, ortalama: {stats.ClassAverage:F1}, medyan: {stats.Median:F1}, std. sapma: {stats.StandardDeviation:F1}, en düşük/yüksek: {stats.MinScore:F0}/{stats.MaxScore:F0}, geçme oranı: %{stats.PassRate:F1}");
        if (stats.LetterGradeDistribution.Count > 0)
            sb.AppendLine("Harf notu dağılımı: " + string.Join(", ", stats.LetterGradeDistribution.Select(kv => $"{kv.Key}={kv.Value}")));
        sb.AppendLine("Soru bazlı başarı (soru: başarı %, güçlük p, ayırt edicilik r):");
        foreach (var q in stats.QuestionSuccessRates.OrderBy(q => q.QuestionNumber))
        {
            sb.AppendLine($"S{q.QuestionNumber}: %{q.SuccessPercentage:F0}, p={q.DifficultyIndex:F2}, r={q.DiscriminationIndex:F2}{(q.IsCancelled ? " (iptal)" : "")}");
        }
        sb.AppendLine("Öğrenme çıktıları:");
        foreach (var oc in stats.OutcomeAnalysis)
        {
            sb.AppendLine($"{oc.Code}: {oc.Description} — {(oc.Status == "Ölçüldü" ? $"başarı %{oc.SuccessPercentage:F0} (sorular: {string.Join(",", oc.QuestionNumbers.Select(n => "S" + n))})" : oc.Status)}");
        }
        return sb.ToString();
    }

    private static string? Shorten(string? s) => s == null ? null : (s.Length > 500 ? s[..500] + "…" : s);
    private static string DisplayName(User u) => $"{u.Title} {u.FullName}".Trim();
    private string? Ip() => HttpContext.Connection.RemoteIpAddress?.ToString();
    private Task<User?> CurrentUserAsync() => CurrentUserResolver.ResolveAsync(HttpContext, _context);
}

public class ReviewDecisionDto
{
    public string? Note { get; set; }
}

public class SaveGeneralEvaluationDto
{
    public string? Text { get; set; }
    /// <summary>Metin bir yapay zeka taslağından türetildiyse o taslağın kendisi (kaynak etiketini belirlemek için).</summary>
    public string? AiDraftText { get; set; }
    public string? AiModel { get; set; }
}
