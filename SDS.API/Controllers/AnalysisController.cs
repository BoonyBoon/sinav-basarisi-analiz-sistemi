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
public class AnalysisController : ControllerBase
{
    private readonly AppDbContext _context;
    private readonly IExcelService _excelService;
    private readonly IExamEvaluationService _evaluationService;

    public AnalysisController(
        AppDbContext context,
        IExcelService excelService,
        IExamEvaluationService evaluationService)
    {
        _context = context;
        _excelService = excelService;
        _evaluationService = evaluationService;
    }

    [HttpGet("{examId}")]
    public async Task<ActionResult<object>> GetExamAnalysis(int examId)
    {
        var currentUser = await GetAuthenticatedUserAsync();

        var exam = await _context.Exams
            .Include(e => e.Course)
                .ThenInclude(c => c.Instructor)
            .Include(e => e.Course)
                .ThenInclude(c => c.LearningOutcomes)
            .Include(e => e.OutcomeQuestionMappings)
                .ThenInclude(m => m.LearningOutcome)
            .Include(e => e.AnswerKeys)
            .Include(e => e.StudentExamResults)
                .ThenInclude(r => r.StudentAnswers)
            .AsNoTracking()
            .FirstOrDefaultAsync(e => e.Id == examId);

        if (exam == null)
        {
            return NotFound(new { message = "Sınav bulunamadı." });
        }

        // Erişim Denetimi: dersin sorumlu/yardımcı öğretim elemanı her zaman; ilgili Bölüm Başkanı (ve Dekanlık) yalnızca
        // rapor "Bölüm Başkanlığına Gönder" ile gönderildikten sonra salt okunur (Teslim Gereksinimleri 11). Taslak rapor görünmez.
        if (!CourseAccess.CanViewExamReport(exam, exam.Course, currentUser))
        {
            return StatusCode(StatusCodes.Status403Forbidden, new { message = "Bu sınav analizine erişim yetkiniz bulunmamaktadır. Rapor, öğretim elemanı Bölüm Başkanlığına gönderdikten sonra görüntülenebilir." });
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
            ProjectScore = r.ProjectScore,
            ComponentScores = GradeComponents.ParseScores(r.ComponentScoresJson, r.ProjectScore),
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

        statistics.OutcomeAnalysis = BuildOutcomeAnalysisForExam(exam, statistics, evaluations);

        return Ok(new
        {
            ExamId = exam.Id,
            CourseId = exam.CourseId,
            Title = exam.Title,
            ExamType = exam.ExamType.ToString(),
            ExamFormat = exam.ExamFormat.ToString(),
            AcademicYear = exam.Course.AcademicYear,
            Semester = exam.Course.Semester,
            Department = exam.Course.Department,
            CourseCode = exam.Course.Code,
            CourseName = exam.Course.Name,
            InstructorId = exam.Course.InstructorId,
            InstructorName = exam.Course.Instructor != null ? $"{exam.Course.Instructor.Title} {exam.Course.Instructor.FullName}".Trim() : "Öğretim Üyesi",
            ReportDate = DateTime.UtcNow,
            IsOwner = isOwner,
            ExamDate = exam.ExamDate,
            TotalQuestions = exam.TotalQuestions,
            // Not bileşimi: sınav %(100 − ProjectWeight) + proje %ProjectWeight (0 = yalnızca sınav)
            ProjectWeight = exam.ProjectWeight,
            Components = GradeComponents.Parse(exam.ComponentsJson, exam.ProjectWeight),
            EvaluatedStudentsCount = evaluations.Count(e => e.IsEnabled && e.IsAttended && e.FinalScore >= 0),
            AbsentStudentsCount = evaluations.Count(e => !e.IsEnabled || !e.IsAttended || e.FinalScore < 0),
            TotalStudentsCount = evaluations.Count,
            Statistics = statistics,
            Students = evaluations.OrderByDescending(e => e.FinalScore).ToList(),
            // Rapor iş akışı ve genel değerlendirme (Teslim Gereksinimleri 3, 9, 10, 11)
            ReportStatus = exam.ReportStatus,
            ReportStatusLabel = ExamReportStatus.Label(exam.ReportStatus),
            exam.ReportSubmittedAt,
            exam.ReportSubmittedByUserName,
            exam.ReportReviewedAt,
            exam.ReportReviewedByUserName,
            exam.ReportReviewNote,
            CanEditReport = isOwner && ExamReportStatus.IsEditableByStaff(exam.ReportStatus),
            CanReview = CourseAccess.IsDepartmentHeadOf(exam.Course, currentUser) && exam.ReportStatus == ExamReportStatus.Submitted,
            exam.GeneralEvaluationText,
            exam.GeneralEvaluationSource,
            exam.GeneralEvaluationAiModel,
            exam.GeneralEvaluationUpdatedAt,
            exam.GeneralEvaluationUpdatedByUserName,
            SampleCounts = ExamReportBuilder.ReadSampleCounts(exam),
            exam.AnswerKeySource,
            exam.AnswerKeyApprovedAt,
            exam.AnswerKeyApprovedByUserName,
            exam.BookletMappingsApprovedAt,
            // Eşleştirmesi bilinmeyen kitapçıklar: kendi anahtarlarıyla puanlanır, soru analizinde soru numarasına göre birleştirilir
            UnmappedBooklets = exam.AnswerKeys.Select(k => k.BookletType.Trim().ToUpperInvariant())
                .Where(b => b != BookletCanonicalizer.MasterBooklet)
                .Except(BookletCanonicalizer.MappedBookletsFromJson(exam.BookletMappingsJson))
                .Distinct().OrderBy(b => b).ToList(),
            AnswerKeys = exam.AnswerKeys.OrderBy(k => k.BookletType).Select(k => new { k.BookletType, k.Answers }).ToList()
        });
    }

    [HttpGet("{examId}/export-excel")]
    public async Task<IActionResult> ExportExcel(int examId, [FromQuery] bool maskStudentIds = false)
    {
        var currentUser = await GetAuthenticatedUserAsync();

        var exam = await _context.Exams
            .Include(e => e.Course)
                .ThenInclude(c => c.Instructor)
            .Include(e => e.Course)
                .ThenInclude(c => c.LearningOutcomes)
            .Include(e => e.OutcomeQuestionMappings)
                .ThenInclude(m => m.LearningOutcome)
            .Include(e => e.AnswerKeys)
            .Include(e => e.StudentExamResults)
                .ThenInclude(r => r.StudentAnswers)
            .AsNoTracking()
            .FirstOrDefaultAsync(e => e.Id == examId);

        if (exam == null)
        {
            return NotFound(new { message = "Sınav bulunamadı." });
        }

        if (!CourseAccess.CanViewExamReport(exam, exam.Course, currentUser))
        {
            return StatusCode(StatusCodes.Status403Forbidden, new { message = "Bu sınav analiz raporuna erişim yetkiniz bulunmamaktadır." });
        }

        // Kesinleşmiş sınavın dondurulmuş harf aralıkları (yönetmelik sonradan değişse de notlar değişmez)
        var examScales = RegulationSnapshot.ScalesFor(exam);

        var evaluations = exam.StudentExamResults.Select((r, idx) => new StudentEvaluationDto
        {
            StudentNo = maskStudentIds ? MaskStudentNo(r.StudentNumber, idx + 1) : r.StudentNumber,
            StudentFullName = maskStudentIds ? MaskStudentName(r.StudentFullName, idx + 1) : r.StudentFullName,
            BookletType = r.BookletType,
            CorrectCount = r.CorrectCount,
            WrongCount = r.WrongCount,
            EmptyCount = r.EmptyCount,
            NetScore = r.NetScore,
            RawScore = r.RawScore,
            FinalScore = r.FinalScore,
            ProjectScore = r.ProjectScore,
            ComponentScores = GradeComponents.ParseScores(r.ComponentScoresJson, r.ProjectScore),
            IsAttended = r.IsAttended && r.FinalScore != -1m,
            IsEnabled = r.IsEnabled && r.FinalScore != -1m,
            LetterGrade = r.FinalScore == -1m || !r.IsEnabled ? "G" : ExamEvaluationService.CalculateLetterGrade(r.FinalScore, examScales),
            QuestionResults = r.StudentAnswers.OrderBy(a => a.QuestionNumber).Select(a => new EvaluatedQuestionDto
            {
                QuestionNumber = a.QuestionNumber,
                GivenAnswer = a.GivenAnswer,
                CorrectAnswer = a.CorrectAnswer ?? "",
                IsCorrect = a.IsCorrect ?? false,
                EarnedScore = a.EarnedScore
            }).ToList()
        }).ToList();

        var statistics = _evaluationService.CalculateExamStatistics(
            evaluations,
            BookletCanonicalizer.KeysForCanonicalStatistics(exam.AnswerKeys, exam.BookletMappingsJson),
            exam.TotalQuestions);

        statistics.OutcomeAnalysis = BuildOutcomeAnalysisForExam(exam, statistics, evaluations);

        var excelBytes = await _excelService.GenerateExamAnalysisReportExcelAsync(exam, statistics, evaluations);

        string suffix = maskStudentIds ? "_KVKK_Maskeli" : "";
        string fileName = $"{exam.Course.Code}_{exam.Title.Replace(' ', '_')}_Analiz_Raporu{suffix}.xlsx";
        return File(excelBytes, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", fileName);
    }

    [HttpGet("{examId}/export-word")]
    public async Task<IActionResult> ExportWord(int examId, [FromQuery] bool maskStudentIds = false)
    {
        var currentUser = await GetAuthenticatedUserAsync();

        var exam = await _context.Exams
            .Include(e => e.Course)
                .ThenInclude(c => c.Instructor)
            .Include(e => e.Course)
                .ThenInclude(c => c.LearningOutcomes)
            .Include(e => e.OutcomeQuestionMappings)
                .ThenInclude(m => m.LearningOutcome)
            .Include(e => e.AnswerKeys)
            .Include(e => e.StudentExamResults)
                .ThenInclude(r => r.StudentAnswers)
            .AsNoTracking()
            .FirstOrDefaultAsync(e => e.Id == examId);

        if (exam == null)
        {
            return NotFound(new { message = "Sınav bulunamadı." });
        }

        if (!CourseAccess.CanViewExamReport(exam, exam.Course, currentUser))
        {
            return StatusCode(StatusCodes.Status403Forbidden, new { message = "Bu sınav analiz raporuna erişim yetkiniz bulunmamaktadır." });
        }

        var examScales = RegulationSnapshot.ScalesFor(exam);
        var evaluations = exam.StudentExamResults.Select((r, idx) => new StudentEvaluationDto
        {
            StudentNo = maskStudentIds ? MaskStudentNo(r.StudentNumber, idx + 1) : r.StudentNumber,
            StudentFullName = maskStudentIds ? MaskStudentName(r.StudentFullName, idx + 1) : r.StudentFullName,
            BookletType = r.BookletType,
            CorrectCount = r.CorrectCount,
            WrongCount = r.WrongCount,
            EmptyCount = r.EmptyCount,
            NetScore = r.NetScore,
            RawScore = r.RawScore,
            FinalScore = r.FinalScore,
            ProjectScore = r.ProjectScore,
            ComponentScores = GradeComponents.ParseScores(r.ComponentScoresJson, r.ProjectScore),
            IsAttended = r.IsAttended && r.FinalScore != -1m,
            IsEnabled = r.IsEnabled && r.FinalScore != -1m,
            LetterGrade = r.FinalScore == -1m || !r.IsEnabled ? "G" : ExamEvaluationService.CalculateLetterGrade(r.FinalScore, examScales),
            QuestionResults = r.StudentAnswers.OrderBy(a => a.QuestionNumber).Select(a => new EvaluatedQuestionDto
            {
                QuestionNumber = a.QuestionNumber,
                GivenAnswer = a.GivenAnswer,
                CorrectAnswer = a.CorrectAnswer ?? "",
                IsCorrect = a.IsCorrect ?? false,
                EarnedScore = a.EarnedScore
            }).ToList()
        }).ToList();

        var statistics = _evaluationService.CalculateExamStatistics(
            evaluations,
            BookletCanonicalizer.KeysForCanonicalStatistics(exam.AnswerKeys, exam.BookletMappingsJson),
            exam.TotalQuestions);

        statistics.OutcomeAnalysis = BuildOutcomeAnalysisForExam(exam, statistics, evaluations);

        string instructorName = exam.Course.Instructor != null
            ? $"{exam.Course.Instructor.Title} {exam.Course.Instructor.FullName}".Trim()
            : "Öğretim Üyesi";

        var html = new System.Text.StringBuilder();
        html.AppendLine("<html xmlns:o='urn:schemas-microsoft-com:office:office' xmlns:w='urn:schemas-microsoft-com:office:word' xmlns='http://www.w3.org/TR/REC-html40'>");
        html.AppendLine("<head><meta charset='utf-8'><title>Selçuk Üniversitesi Sınav Analiz Raporu</title>");
        html.AppendLine("<style>body{font-family:Calibri,Arial,sans-serif;font-size:11pt;color:#1f2937} table{border-collapse:collapse;width:100%;margin-bottom:16px} th,td{border:1px solid #cbd5e1;padding:6px 8px;text-align:left} th{background:#1e293b;color:#fff} h1,h2,h3{color:#0f172a}</style></head><body>");
        html.AppendLine($"<h1>SELÇUK ÜNİVERSİTESİ — SINAV BAŞARISI ANALİZ VE DEĞERLENDİRME RAPORU</h1>");
        html.AppendLine("<table>");
        html.AppendLine($"<tr><th>Akademik Yıl / Dönem</th><td>{exam.Course.AcademicYear} - {exam.Course.Semester}</td><th>Bölüm</th><td>{exam.Course.Department}</td></tr>");
        html.AppendLine($"<tr><th>Ders Kodu ve Adı</th><td>{exam.Course.Code} - {exam.Course.Name}</td><th>Öğretim Elemanı</th><td>{instructorName}</td></tr>");
        html.AppendLine($"<tr><th>Sınav Türü / Başlığı</th><td>{exam.Title} ({exam.ExamType})</td><th>Rapor Tarihi</th><td>{DateTime.Now:dd.MM.yyyy HH:mm}</td></tr>");
        html.AppendLine("</table>");

        html.AppendLine("<h2>1. Sınıf Geneli İstatistiksel Özet</h2>");
        html.AppendLine("<table><tr><th>Katılan Öğrenci</th><th>Girmeyen (-1 / G)</th><th>Sınıf Ortalaması</th><th>Medyan</th><th>Standart Sapma</th><th>Min / Max</th><th>Başarı Oranı</th></tr>");
        html.AppendLine($"<tr><td>{statistics.TotalEvaluatedStudents}</td><td>{statistics.AbsentStudentsCount}</td><td>{statistics.ClassAverage:F2}</td><td>{statistics.Median:F2}</td><td>{statistics.StandardDeviation:F2}</td><td>{statistics.MinScore:F0} / {statistics.MaxScore:F0}</td><td>%{statistics.PassRate:F1}</td></tr></table>");

        html.AppendLine("<h2>2. Öğrenme Çıktısı (ÖÇ) Başarı Analizi</h2>");
        html.AppendLine("<table><tr><th>ÖÇ Kodu</th><th>Öğrenme Çıktısı Açıklaması</th><th>Ölçen Soru Sayısı</th><th>Toplam Puan</th><th>Başarı Oranı</th><th>Durum</th></tr>");
        foreach (var oc in statistics.OutcomeAnalysis)
        {
            html.AppendLine($"<tr><td><b>{oc.Code}</b></td><td>{oc.Description}</td><td>{oc.MeasuredQuestionCount} ({string.Join(", ", oc.QuestionNumbers.Select(q => "S" + q))})</td><td>{oc.TotalMaxScore:F1}</td><td>{(oc.Status == "Ölçüldü" ? "%" + oc.SuccessPercentage.ToString("F1") : "-")}</td><td>{oc.Status}</td></tr>");
        }
        html.AppendLine("</table>");

        html.AppendLine("<h2>3. Soru Bazlı Madde Güçlük (p) ve Ayırt Edicilik (r) Analizi</h2>");
        html.AppendLine("<table><tr><th>Soru</th><th>Doğru Sayısı</th><th>Başarı (%)</th><th>Güçlük (p)</th><th>Güçlük Yorumu</th><th>Ayırt Edicilik (r)</th><th>Ayırt Edicilik Yorumu</th></tr>");
        foreach (var q in statistics.QuestionSuccessRates)
        {
            html.AppendLine($"<tr><td>Soru {q.QuestionNumber}</td><td>{q.CorrectAnswersCount}/{q.TotalStudents}</td><td>%{q.SuccessPercentage:F1}</td><td>{q.DifficultyIndex:F2}</td><td>{q.DifficultyInterpretation}</td><td>{q.DiscriminationIndex:F2}</td><td>{q.DiscriminationInterpretation}</td></tr>");
        }
        html.AppendLine("</table>");

        // 4. Genel değerlendirme (Teslim Gereksinimleri 10)
        html.AppendLine("<h2>4. Sınavın Genel Değerlendirmesi</h2>");
        if (string.IsNullOrWhiteSpace(exam.GeneralEvaluationText))
        {
            html.AppendLine("<p><i>Öğretim elemanı henüz genel değerlendirme yazmadı.</i></p>");
        }
        else
        {
            string sourceLabel = exam.GeneralEvaluationSource switch
            {
                "AI" => $"Yapay zeka taslağı ({exam.GeneralEvaluationAiModel}), öğretim elemanınca onaylandı",
                "AI+Edited" => $"Yapay zeka taslağı ({exam.GeneralEvaluationAiModel}) öğretim elemanınca düzenlendi",
                _ => "Öğretim elemanı tarafından yazıldı"
            };
            foreach (var para in exam.GeneralEvaluationText.Split('\n'))
            {
                html.AppendLine($"<p>{System.Net.WebUtility.HtmlEncode(para)}</p>");
            }
            html.AppendLine($"<p style='color:#64748b;font-size:9pt'>Kaynak: {sourceLabel}; son güncelleme: {exam.GeneralEvaluationUpdatedByUserName} {exam.GeneralEvaluationUpdatedAt?.ToLocalTime():dd.MM.yyyy HH:mm}</p>");
        }

        // 5. Başarı gruplarından örnek kağıtlar (Teslim Gereksinimleri 6)
        var samples = ExamReportBuilder.SelectSamples(evaluations, ExamReportBuilder.ReadSampleCounts(exam));
        html.AppendLine("<h2>5. Yüksek, Orta ve Düşük Başarı Düzeyinden Örnek Kağıtlar</h2>");
        html.AppendLine($"<p>Gruplar: yüksek ≥ {samples.HighThreshold:F1} ({samples.HighGroupSize} öğrenci), orta ({samples.MidGroupSize} öğrenci), düşük ≤ {samples.LowThreshold:F1} ({samples.LowGroupSize} öğrenci). Seçilen: {samples.Counts.High} / {samples.Counts.Mid} / {samples.Counts.Low}.</p>");
        foreach (var paper in samples.Papers)
        {
            html.AppendLine($"<h3>{paper.GroupLabel}: {paper.StudentNo} {System.Net.WebUtility.HtmlEncode(paper.StudentFullName)} — Puan {paper.FinalScore:F1} ({paper.LetterGrade}), Kitapçık {paper.BookletType}, D/Y/B: {paper.CorrectCount}/{paper.WrongCount}/{paper.EmptyCount}</h3>");
            html.AppendLine("<table><tr><th>Soru</th><th>Verilen Cevap</th><th>Doğru Cevap</th><th>Durum</th><th>Puan</th></tr>");
            foreach (var a in paper.Answers)
            {
                string state = a.IsCorrect ? "Doğru" : a.IsEmpty ? "Boş" : "Yanlış";
                html.AppendLine($"<tr><td>S{a.QuestionNumber}</td><td>{System.Net.WebUtility.HtmlEncode(a.GivenAnswer)}</td><td>{System.Net.WebUtility.HtmlEncode(a.CorrectAnswer)}</td><td>{state}</td><td>{a.EarnedScore:F2}</td></tr>");
            }
            html.AppendLine("</table>");
        }

        html.AppendLine($"<p><b>Rapor durumu:</b> {ExamReportStatus.Label(exam.ReportStatus)}{(exam.ReportSubmittedAt.HasValue ? $" ({exam.ReportSubmittedByUserName}, {exam.ReportSubmittedAt.Value.ToLocalTime():dd.MM.yyyy HH:mm})" : "")}</p>");

        html.AppendLine($"<h2>6. Öğrenci Sonuç Listesi {(maskStudentIds ? "(KVKK Maskeli)" : "")}</h2>");
        html.AppendLine("<table><tr><th>Sıra</th><th>Öğrenci No</th><th>Ad Soyad</th><th>Kitapçık</th><th>Doğru</th><th>Yanlış</th><th>Boş</th><th>Nihai Puan</th><th>Harf Notu</th></tr>");
        int sIdx = 1;
        foreach (var st in evaluations.OrderByDescending(e => e.FinalScore))
        {
            string scoreStr = (!st.IsAttended || !st.IsEnabled || st.FinalScore < 0) ? "GİRMEDİ (-1)" : st.FinalScore.ToString("F1");
            html.AppendLine($"<tr><td>{sIdx++}</td><td>{st.StudentNo}</td><td>{st.StudentFullName}</td><td>{st.BookletType}</td><td>{st.CorrectCount}</td><td>{st.WrongCount}</td><td>{st.EmptyCount}</td><td>{scoreStr}</td><td>{st.LetterGrade}</td></tr>");
        }
        html.AppendLine("</table></body></html>");

        var wordBytes = System.Text.Encoding.UTF8.GetPreamble().Concat(System.Text.Encoding.UTF8.GetBytes(html.ToString())).ToArray();
        string suffix = maskStudentIds ? "_KVKK_Maskeli" : "";
        string fileName = $"{exam.Course.Code}_{exam.Title.Replace(' ', '_')}_Analiz_Raporu{suffix}.doc";
        return File(wordBytes, "application/msword", fileName);
    }

    /// <summary>
    /// Öğrenme çıktısı analizi (Yönerge 4–5, Kabul 6 ve 8):
    /// - Yalnızca gerçek soru–çıktı eşleştirmeleri kullanılır; eşleştirme yoksa çıktı "Ölçülmedi / Yetersiz veri" olur
    ///   (önceki sürümdeki uydurma ÖÇ üretimi ve soruları çıktılara rastgele dağıtma kaldırıldı).
    /// - Bir soru birden fazla çıktıya bağlıysa her çıktıya düşen pay MaxPoint × Ağırlık% ile hesaplanır (1°/2° dağılımı),
    ///   böylece genel başarıda çift sayım yapılmaz.
    /// - Soru başarısı, katılan öğrencilerin o sorudan aldığı puanın soru puanına oranıdır (açık uçlu kısmi puanlar dahil).
    /// - Eski sınavlar, eşleştirildikleri çıktı sürümünü (eski tanım) gösterir.
    /// </summary>
    internal static List<OutcomeAnalysisItemDto> BuildOutcomeAnalysisForExam(
        Exam exam,
        ExamStatisticsReportDto statistics,
        List<StudentEvaluationDto> evaluations)
    {
        var list = new List<OutcomeAnalysisItemDto>();
        var mappings = exam.OutcomeQuestionMappings?.ToList() ?? new List<OutcomeQuestionMapping>();
        var mappedOutcomes = mappings
            .Where(m => m.LearningOutcome != null)
            .Select(m => m.LearningOutcome)
            .GroupBy(l => l.Id)
            .Select(g => g.First())
            .ToList();
        var mappedCodes = new HashSet<string>(mappedOutcomes.Select(l => l.Code), StringComparer.OrdinalIgnoreCase);
        var outcomes = mappedOutcomes
            .Concat((exam.Course?.LearningOutcomes ?? new List<LearningOutcome>())
                .Where(l => l.IsActive && !mappedCodes.Contains(l.Code)))
            .OrderBy(l => l.Code)
            .ToList();

        int evaluatedCount = statistics.TotalEvaluatedStudents;
        var attended = evaluations.Where(e => e.IsEnabled && e.IsAttended && e.FinalScore >= 0).ToList();
        var questionRates = statistics.QuestionSuccessRates.ToDictionary(q => q.QuestionNumber);

        double QuestionSuccessRatio(int questionNumber, decimal questionMaxPoint)
        {
            if (questionMaxPoint > 0 && attended.Count > 0)
            {
                var earned = attended
                    .Select(e => e.QuestionResults.FirstOrDefault(q => q.QuestionNumber == questionNumber)?.EarnedScore ?? 0m)
                    .ToList();
                return Math.Min(1.0, (double)(earned.Average() / questionMaxPoint));
            }
            return questionRates.TryGetValue(questionNumber, out var rate) ? rate.SuccessPercentage / 100.0 : 0.0;
        }

        foreach (var lo in outcomes)
        {
            var loMappings = mappings.Where(m => m.LearningOutcomeId == lo.Id).ToList();
            var usable = loMappings
                .Where(m => !(questionRates.TryGetValue(m.QuestionNumber, out var qr) && qr.IsCancelled))
                .Where(m => m.MaxPoint * m.WeightPercentage / 100m > 0)
                .ToList();
            var qNums = usable.Select(m => m.QuestionNumber).Distinct().OrderBy(q => q).ToList();
            string versionNote = lo.IsActive ? string.Empty : $" (Bologna sürüm {lo.Version} – sonradan güncellendi)";

            if (qNums.Count == 0 || evaluatedCount == 0)
            {
                list.Add(new OutcomeAnalysisItemDto
                {
                    OutcomeId = lo.Id,
                    Code = lo.Code,
                    Description = lo.Description + versionNote,
                    MeasuredQuestionCount = 0,
                    TotalMaxScore = 0m,
                    SuccessPercentage = 0.0,
                    EvaluatedStudentCount = evaluatedCount,
                    Status = "Ölçülmedi / Yetersiz veri",
                    QuestionNumbers = new List<int>(),
                    CalculationFormula = evaluatedCount == 0
                        ? "Sınava katılan öğrenci bulunmadığı için hesaplanamadı."
                        : "Bu sınavda ilgili öğrenme çıktısıyla eşleştirilmiş (iptal edilmemiş) soru bulunmamaktadır."
                });
                continue;
            }

            decimal totalWeighted = 0m;
            double weightedSuccess = 0.0;
            var parts = new List<string>();
            var breakdown = new List<OutcomeQuestionContributionDto>();
            foreach (var m in usable.OrderBy(m => m.QuestionNumber))
            {
                decimal share = Math.Round(m.MaxPoint * m.WeightPercentage / 100m, 2);
                double ratio = QuestionSuccessRatio(m.QuestionNumber, m.MaxPoint);
                totalWeighted += share;
                weightedSuccess += ratio * (double)share;
                parts.Add($"S{m.QuestionNumber}: %{ratio * 100:F1} × {share:F2}p (%{m.WeightPercentage:F0})");
                breakdown.Add(new OutcomeQuestionContributionDto
                {
                    QuestionNumber = m.QuestionNumber,
                    SuccessPercentage = Math.Round(ratio * 100, 1),
                    QuestionMaxPoint = m.MaxPoint,
                    WeightPercentage = m.WeightPercentage,
                    SharePoint = share
                });
            }

            double pct = totalWeighted > 0 ? Math.Round(weightedSuccess / (double)totalWeighted * 100.0, 1) : 0.0;

            list.Add(new OutcomeAnalysisItemDto
            {
                OutcomeId = lo.Id,
                Code = lo.Code,
                Description = lo.Description + versionNote,
                MeasuredQuestionCount = qNums.Count,
                TotalMaxScore = Math.Round(totalWeighted, 2),
                SuccessPercentage = pct,
                EvaluatedStudentCount = evaluatedCount,
                Status = "Ölçüldü",
                QuestionNumbers = qNums,
                CalculationFormula = $"Ağırlıklı başarı = Σ(soru başarısı × çıktıya düşen puan) / {totalWeighted:F2}p  →  {string.Join("; ", parts)}",
                QuestionBreakdown = breakdown
            });
        }

        return list;
    }

    private static string MaskStudentNo(string studentNo, int index)
    {
        if (string.IsNullOrWhiteSpace(studentNo) || studentNo.Length < 4)
            return $"***{index:D2}";
        return $"{studentNo[..2]}*****{studentNo[^2..]}";
    }

    private static string MaskStudentName(string fullName, int index)
    {
        if (string.IsNullOrWhiteSpace(fullName))
            return $"Öğrenci #{index}";
        var parts = fullName.Split(' ', StringSplitOptions.RemoveEmptyEntries);
        return string.Join(" ", parts.Select(p => p.Length > 1 ? $"{p[0]}***" : "*"));
    }

    // Tek kaynak: imzası doğrulanmış JWT + veritabanındaki aktif kullanıcı + güncel rol eşleşmesi
    private Task<User?> GetAuthenticatedUserAsync() => CurrentUserResolver.ResolveAsync(HttpContext, _context);
}
