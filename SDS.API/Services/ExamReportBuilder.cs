using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using SDS.API.Controllers;
using SDS.API.Data;
using SDS.API.DTOs;
using SDS.API.Entities;

namespace SDS.API.Services;

/// <summary>Başarı grubu (yüksek / orta / düşük) temsilcisi öğrenci kağıdı (Teslim Gereksinimleri 6).</summary>
public class SamplePaperDto
{
    public string Group { get; set; } = "high"; // high, mid, low
    public string GroupLabel { get; set; } = string.Empty;
    public int Rank { get; set; }
    public string StudentNo { get; set; } = string.Empty;
    public string StudentFullName { get; set; } = string.Empty;
    public string BookletType { get; set; } = "A";
    public decimal RawScore { get; set; }
    public decimal FinalScore { get; set; }
    public string? LetterGrade { get; set; }
    public int CorrectCount { get; set; }
    public int WrongCount { get; set; }
    public int EmptyCount { get; set; }
    public List<EvaluatedQuestionDto> Answers { get; set; } = new();
}

public class SampleCountsDto
{
    public int High { get; set; } = 3;
    public int Mid { get; set; } = 3;
    public int Low { get; set; } = 3;
}

public class SampleGroupsDto
{
    public SampleCountsDto Counts { get; set; } = new();
    /// <summary>Her gruptaki toplam öğrenci (seçilebilecek en fazla sayı).</summary>
    public int HighGroupSize { get; set; }
    public int MidGroupSize { get; set; }
    public int LowGroupSize { get; set; }
    public decimal HighThreshold { get; set; }
    public decimal LowThreshold { get; set; }
    public List<SamplePaperDto> Papers { get; set; } = new();
}

/// <summary>
/// Sınav analiz raporunun tek kaynaktan kurulması: ekran, Excel/Word çıktısı, Bölüm Başkanlığı görünümü ve
/// yapay zeka genel değerlendirmesi aynı verilerle hesaplanır.
/// </summary>
public static class ExamReportBuilder
{
    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web);

    public static Task<Exam?> LoadExamAsync(AppDbContext db, int examId) =>
        db.Exams
            .Include(e => e.Course).ThenInclude(c => c.Instructor)
            .Include(e => e.Course).ThenInclude(c => c.AssistantInstructor)
            .Include(e => e.Course).ThenInclude(c => c.LearningOutcomes)
            .Include(e => e.OutcomeQuestionMappings).ThenInclude(m => m.LearningOutcome)
            .Include(e => e.AnswerKeys)
            .Include(e => e.StudentExamResults).ThenInclude(r => r.StudentAnswers)
            .AsNoTracking()
            .AsSplitQuery()
            .FirstOrDefaultAsync(e => e.Id == examId);

    public static List<StudentEvaluationDto> BuildEvaluations(Exam exam, bool maskStudentIds = false)
    {
        var examScales = RegulationSnapshot.ScalesFor(exam);
        return exam.StudentExamResults.Select((r, idx) => new StudentEvaluationDto
        {
            StudentNo = maskStudentIds ? $"OGR-{idx + 1:D3}" : r.StudentNumber,
            StudentFullName = maskStudentIds ? $"Öğrenci {idx + 1}" : r.StudentFullName,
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
                IsEmpty = a.GivenAnswer == "BOŞ" || string.IsNullOrWhiteSpace(a.GivenAnswer),
                IsWrong = !(a.IsCorrect ?? false) && a.GivenAnswer != "BOŞ" && !string.IsNullOrWhiteSpace(a.GivenAnswer),
                EarnedScore = a.EarnedScore,
                // Soru başına tam puan (puanlar eşit dağıtılır)
                MaxScore = exam.TotalQuestions > 0 ? Math.Round(exam.MaxScore / exam.TotalQuestions, 2) : 0m
            }).ToList()
        }).ToList();
    }

    public static ExamStatisticsReportDto BuildStatistics(Exam exam, List<StudentEvaluationDto> evaluations, IExamEvaluationService evaluationService)
    {
        var statistics = evaluationService.CalculateExamStatistics(evaluations,
            BookletCanonicalizer.KeysForCanonicalStatistics(exam.AnswerKeys, exam.BookletMappingsJson), exam.TotalQuestions);
        statistics.OutcomeAnalysis = AnalysisController.BuildOutcomeAnalysisForExam(exam, statistics, evaluations);
        return statistics;
    }

    public static SampleCountsDto ReadSampleCounts(Exam exam)
    {
        if (!string.IsNullOrWhiteSpace(exam.SampleCountsJson))
        {
            try
            {
                var c = JsonSerializer.Deserialize<SampleCountsDto>(exam.SampleCountsJson, JsonOptions);
                if (c != null) return c;
            }
            catch (JsonException) { }
        }
        return new SampleCountsDto();
    }

    public static string WriteSampleCounts(SampleCountsDto counts) => JsonSerializer.Serialize(counts, JsonOptions);

    /// <summary>
    /// Sınava katılan öğrenciler nihai puana göre üç eşit başarı grubuna ayrılır (üst / orta / alt üçte bir).
    /// Yüksek gruptan en yüksek puanlılar, düşük gruptan en düşük puanlılar, orta gruptan medyana en yakın öğrenciler seçilir.
    /// Seçilecek sayıyı öğretim elemanı belirler (grup büyüklüğüyle sınırlıdır).
    /// </summary>
    public static SampleGroupsDto SelectSamples(List<StudentEvaluationDto> evaluations, SampleCountsDto requested)
    {
        var attended = evaluations
            .Where(e => e.IsEnabled && e.IsAttended && e.FinalScore >= 0)
            .OrderByDescending(e => e.FinalScore)
            .ThenBy(e => e.StudentNo, StringComparer.Ordinal)
            .ToList();

        int n = attended.Count;
        int highSize = (int)Math.Ceiling(n / 3.0);
        int lowSize = (int)Math.Ceiling((n - highSize) / 2.0);
        int midSize = n - highSize - lowSize;
        // Küçük sınıflarda (n<3) orta grup boş kalabilir; alt grubu orta gruptan önce doldurmamak için dengele
        if (midSize < 0) midSize = 0;

        var high = attended.Take(highSize).ToList();
        var mid = attended.Skip(highSize).Take(midSize).ToList();
        var low = attended.Skip(highSize + midSize).ToList();

        var counts = new SampleCountsDto
        {
            High = Math.Clamp(requested.High, 0, high.Count),
            Mid = Math.Clamp(requested.Mid, 0, mid.Count),
            Low = Math.Clamp(requested.Low, 0, low.Count)
        };

        var result = new SampleGroupsDto
        {
            Counts = counts,
            HighGroupSize = high.Count,
            MidGroupSize = mid.Count,
            LowGroupSize = low.Count,
            HighThreshold = high.Count > 0 ? high.Min(e => e.FinalScore) : 0,
            LowThreshold = low.Count > 0 ? low.Max(e => e.FinalScore) : 0
        };

        decimal midMedian = mid.Count > 0 ? mid[mid.Count / 2].FinalScore : 0;
        var midPicked = mid
            .OrderBy(e => Math.Abs(e.FinalScore - midMedian))
            .ThenByDescending(e => e.FinalScore)
            .Take(counts.Mid)
            .OrderByDescending(e => e.FinalScore)
            .ToList();
        var lowPicked = low.OrderBy(e => e.FinalScore).Take(counts.Low).OrderByDescending(e => e.FinalScore).ToList();

        void Add(string group, string label, IEnumerable<StudentEvaluationDto> picked)
        {
            foreach (var e in picked)
            {
                result.Papers.Add(new SamplePaperDto
                {
                    Group = group,
                    GroupLabel = label,
                    Rank = attended.IndexOf(e) + 1,
                    StudentNo = e.StudentNo,
                    StudentFullName = e.StudentFullName,
                    BookletType = e.BookletType,
                    RawScore = e.RawScore,
                    FinalScore = e.FinalScore,
                    LetterGrade = e.LetterGrade,
                    CorrectCount = e.CorrectCount,
                    WrongCount = e.WrongCount,
                    EmptyCount = e.EmptyCount,
                    Answers = e.QuestionResults
                });
            }
        }

        Add("high", "Yüksek başarı", high.Take(counts.High));
        Add("mid", "Orta başarı", midPicked);
        Add("low", "Düşük başarı", lowPicked);
        return result;
    }
}
