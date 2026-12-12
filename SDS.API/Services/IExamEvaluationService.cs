using SDS.API.DTOs;
using SDS.API.Entities;

namespace SDS.API.Services;

public interface IExamEvaluationService
{
    /// <summary>
    /// Optik verileri ile sınıf listesi öğrencilerini öğrenci numarasına göre eşleştirir.
    /// Eşleşmeyenler için Levenshtein algoritmasıyla fuzzy benzerlik adayları önerir.
    /// </summary>
    StudentMatchingResultDto MatchOpticalWithRoster(
        IEnumerable<ParsedOpticalStudentDto> opticalStudents,
        IEnumerable<ExcelStudentDto> rosterStudents);

    /// <summary>
    /// Öğrenci cevaplarını cevap anahtarına ve değerlendirme kurallarına göre puanlar.
    /// İptal edilen soruları ve çoklu doğru şıkları destekler.
    /// </summary>
    List<StudentEvaluationDto> EvaluateExam(
        IEnumerable<ParsedOpticalStudentDto> opticalStudents,
        IEnumerable<AnswerKey> answerKeys,
        GradingRule? gradingRule = null,
        IEnumerable<int>? cancelledQuestions = null,
        IEnumerable<ExcelStudentDto>? rosterStudents = null);

    /// <summary>
    /// Sınav sonuçları üzerinden sınıf ortalaması, medyan, mod, standart sapma,
    /// soru başarı oranları ve şık/çeldirici analizlerini hesaplar.
    /// </summary>
    ExamStatisticsReportDto CalculateExamStatistics(
        List<StudentEvaluationDto> evaluations,
        IEnumerable<AnswerKey>? answerKeys = null,
        int totalQuestions = 0);
}
