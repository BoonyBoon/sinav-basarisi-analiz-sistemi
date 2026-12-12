using SDS.API.DTOs;
using SDS.API.Entities;

namespace SDS.API.Services;

public interface IExcelService
{
    /// <summary>
    /// Excel (.xlsx) formatındaki sınıf listesini okur ve öğrenci listesini döner.
    /// Başlık sütunlarını esnek biçimde (Öğrenci No, No, Ad Soyad, vb.) tanır.
    /// </summary>
    Task<List<ExcelStudentDto>> ReadStudentRosterFromExcelAsync(Stream stream);

    /// <summary>
    /// Ekstra bonus, ödev veya proje notlarını içeren Excel dosyasını okur.
    /// </summary>
    Task<List<ExcelBonusGradeDto>> ReadBonusGradesFromExcelAsync(Stream stream);

    /// <summary>
    /// Selçuk Üniversitesi formatında kapsamlı sınav sonuç ve istatistik raporu Excel dosyası oluşturur.
    /// </summary>
    Task<byte[]> GenerateExamAnalysisReportExcelAsync(
        Exam exam,
        ExamStatisticsReportDto statistics,
        List<StudentEvaluationDto> evaluations);

    /// <summary>
    /// Selçuk Üniversitesi OBS formatında dönem sonu başarı ve harf notları Excel dosyası (.xlsx) oluşturur.
    /// </summary>
    Task<byte[]> GenerateTermGradeReportExcelAsync(
        Course course,
        List<StudentTermGradeDto> students,
        int midtermWeight,
        int finalWeight);
}
