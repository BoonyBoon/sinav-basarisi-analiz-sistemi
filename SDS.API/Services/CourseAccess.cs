using SDS.API.Entities;

namespace SDS.API.Services;

/// <summary>
/// Ders bazlı erişim kuralları (Yönerge Bölüm 2 ve Kabul Kriteri 1-2).
/// - Sorumlu öğretim elemanı: dersin atanmış hocası.
/// - Yardımcı öğretim elemanı: atandığı derste sorumlu hocayla aynı sınav, puanlama, eşleştirme ve raporlama işlemlerini yapar,
///   ancak başka yardımcı atayamaz.
/// - Dekan ve Bölüm Başkanı derse yalnızca kendileri atanmışsa sınav verisine erişir (ana sayfa kuralıyla aynı).
/// </summary>
public static class CourseAccess
{
    public static bool IsResponsibleInstructor(Course course, User? user) =>
        user != null && course.IsInstructorAssigned && course.InstructorId == user.Id;

    public static bool IsAssistant(Course course, User? user) =>
        user != null && course.AssistantInstructorId == user.Id;

    /// <summary>Sınav oluşturma, puanlama, eşleştirme, analiz ve rapor indirme yetkisi.</summary>
    public static bool IsCourseStaff(Course course, User? user) =>
        IsResponsibleInstructor(course, user) || IsAssistant(course, user);

    /// <summary>
    /// Yardımcı atama/kaldırma yetkisi (Yönerge Bölüm 2): dersin sorumlu öğretim elemanı veya ilgili Bölüm Başkanı.
    /// Dekanlık ders bazlı atama yapmaz; bu işlemler Bölüm Başkanlığı üzerinden yürütülür.
    /// </summary>
    public static bool CanManageAssistants(Course course, User? user)
    {
        if (user == null || user.Role == UserRole.AssistantInstructor) return false;
        if (IsResponsibleInstructor(course, user)) return true;
        return user.Role == UserRole.AdminInstructor && IsSameDepartment(course.Department, user.Department);
    }

    /// <summary>
    /// Dönem raporunu (dönem notları, ortalamalar) görme yetkisi: dersin öğretim elemanları her zaman;
    /// ilgili Bölüm Başkanı ve Dekanlık yalnızca sorumlu öğretim elemanı raporu gönderdikten sonra.
    /// </summary>
    public static bool CanViewTermReport(Course course, User? user) =>
        IsCourseStaff(course, user) ||
        (course.TermReportSentToDeanAt != null && (IsDepartmentHeadOf(course, user) || user?.Role == UserRole.Admin));

    /// <summary>
    /// Sınav analiz raporunu salt okunur görme yetkisi (Teslim Gereksinimleri 11):
    /// dersin öğretim elemanları her zaman; ilgili bölümün Bölüm Başkanı ve Dekanlık yalnızca rapor
    /// "Bölüm Başkanlığına Gönder" işlemiyle gönderildikten (veya onaylandıktan) sonra. Taslak raporlar görünmez.
    /// </summary>
    public static bool CanViewExamReport(Exam exam, Course course, User? user)
    {
        if (user == null) return false;
        if (IsCourseStaff(course, user)) return true;
        if (!ExamReportStatus.IsVisibleToHead(exam.ReportStatus)) return false;
        return IsDepartmentHeadOf(course, user) || user.Role == UserRole.Admin;
    }

    /// <summary>Raporu inceleyip onaylama / revizyon isteme yetkisi: yalnızca dersin bölümünün Bölüm Başkanı.</summary>
    public static bool IsDepartmentHeadOf(Course course, User? user) =>
        user != null && user.Role == UserRole.AdminInstructor && IsSameDepartment(course.Department, user.Department);

    public static bool IsSameDepartment(string? a, string? b) =>
        !string.IsNullOrWhiteSpace(a) && !string.IsNullOrWhiteSpace(b) &&
        string.Equals(a.Trim(), b.Trim(), StringComparison.OrdinalIgnoreCase);
}
