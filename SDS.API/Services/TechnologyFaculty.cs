namespace SDS.API.Services;

/// <summary>
/// Selçuk Üniversitesi Teknoloji Fakültesi'nin geçerli lisans bölümleri (tek kaynak).
/// Bölüm seçicileri, Bologna senkronizasyonu ve başlangıç verileri bu listeyi kullanır.
/// </summary>
public static class TechnologyFaculty
{
    public const string FacultyName = "Teknoloji Fakültesi";

    /// <summary>Arayüzdeki "Tüm Bölümler (Teknoloji Fakültesi)" seçeneğinin değeri.</summary>
    public const string AllDepartmentsKey = "Tüm Bölümler";

    public sealed record DepartmentInfo(string Code, string Name, string BolognaSlug);

    public static readonly IReadOnlyList<DepartmentInfo> Departments = new List<DepartmentInfo>
    {
        new("BLM", "Bilgisayar Mühendisliği", "teknoloji-bilgisayar_muhendisligi-bilgisayar_muhendisligi-lisans"),
        new("EEM", "Elektrik-Elektronik Mühendisliği", "teknoloji-elektrik_elektronik_muhendisligi-elektrik_elektronik_muhendisligi-lisans"),
        new("MAK", "Makine Mühendisliği", "teknoloji-makine_muhendisligi-makine_muhendisligi-lisans"),
        new("MEK", "Mekatronik Mühendisliği", "teknoloji-mekatronik_muhendisligi-mekatronik_muhendisligi-lisans"),
        new("MMM", "Metalurji ve Malzeme Mühendisliği", "teknoloji-metalurji_ve_malzeme_muhendisligi-metalurji_ve_malzeme_muhendisligi-lisans")
    };

    public static IEnumerable<string> DepartmentNames => Departments.Select(d => d.Name);

    /// <summary>"Tüm Bölümler" / "Tüm Bölümler (Teknoloji Fakültesi)" seçimi mi?</summary>
    public static bool IsAllDepartments(string? value) =>
        !string.IsNullOrWhiteSpace(value) &&
        value.Trim().StartsWith(AllDepartmentsKey, StringComparison.OrdinalIgnoreCase);

    /// <summary>Verilen adı (veya kodu) fakültenin resmi bölüm adına çevirir; geçerli bir bölüm değilse null döner.</summary>
    public static string? ResolveOfficialName(string? value)
    {
        if (string.IsNullOrWhiteSpace(value) || IsAllDepartments(value)) return null;
        var v = value.Trim();

        var exact = Departments.FirstOrDefault(d =>
            d.Name.Equals(v, StringComparison.OrdinalIgnoreCase) || d.Code.Equals(v, StringComparison.OrdinalIgnoreCase));
        if (exact != null) return exact.Name;

        // Yazım farklılıkları (örn. "Elektrik Elektronik Müh.", "Metalurji Malzeme")
        if (v.Contains("Elektrik", StringComparison.OrdinalIgnoreCase)) return "Elektrik-Elektronik Mühendisliği";
        if (v.Contains("Mekatronik", StringComparison.OrdinalIgnoreCase)) return "Mekatronik Mühendisliği";
        if (v.Contains("Metalurji", StringComparison.OrdinalIgnoreCase)) return "Metalurji ve Malzeme Mühendisliği";
        if (v.Contains("Makine", StringComparison.OrdinalIgnoreCase)) return "Makine Mühendisliği";
        if (v.Contains("Bilgisayar", StringComparison.OrdinalIgnoreCase)) return "Bilgisayar Mühendisliği";
        return null;
    }

    public static bool IsOfficial(string? value) => ResolveOfficialName(value) != null;

    public static string? SlugFor(string officialName) =>
        Departments.FirstOrDefault(d => d.Name.Equals(officialName, StringComparison.OrdinalIgnoreCase))?.BolognaSlug;
}

/// <summary>Bologna kaynağına ulaşılamadığında veya içerik okunamadığında fırlatılır (sahte/yedek veri üretilmez).</summary>
public class BolognaSourceUnavailableException : Exception
{
    public string Department { get; }

    public BolognaSourceUnavailableException(string department, string message) : base(message)
    {
        Department = department;
    }
}
