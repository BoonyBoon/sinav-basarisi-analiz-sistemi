using System.Text.Json;
using SDS.API.DTOs;
using SDS.API.Entities;

namespace SDS.API.Services;

/// <summary>Bir kitapçıktaki sorunun ana kitapçıktaki (A) karşılığı ve şık eşlemesi.</summary>
public class BookletQuestionMapDto
{
    /// <summary>Sorunun bu kitapçıktaki numarası.</summary>
    public int Question { get; set; }
    /// <summary>Aynı sorunun ana kitapçıktaki (A) numarası.</summary>
    public int MasterQuestion { get; set; }
    /// <summary>
    /// Şık eşlemesi: i. karakter, bu kitapçıktaki i. şıkkın (A, B, C...) ana kitapçıktaki karşılığıdır.
    /// Örn. "CADBE": bu kitapçığın A şıkkı = ana kitapçığın C şıkkı. Boş veya null ise şıklar aynı sıradadır.
    /// </summary>
    public string? OptionMap { get; set; }
}

public class BookletMappingDto
{
    public string BookletType { get; set; } = "B";
    public List<BookletQuestionMapDto> Questions { get; set; } = new();
}

/// <summary>
/// Teslim Gereksinimleri 9: Farklı kitapçıklardaki aynı soru analizde tek soru olarak değerlendirilir.
/// Öğrenci cevapları puanlandıktan sonra (her kitapçık kendi anahtarıyla) soru numarası ve şık harfi ana kitapçığa (A)
/// çevrilerek saklanır. Böylece soru bazlı başarı, çeldirici ve öğrenme çıktısı analizleri kitapçık sırasından etkilenmez.
/// </summary>
public class BookletCanonicalizer
{
    public const string MasterBooklet = "A";
    private const string Letters = "ABCDEFGH";
    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web);

    private readonly Dictionary<string, Dictionary<int, (int Master, string? OptionMap)>> _maps;

    private BookletCanonicalizer(Dictionary<string, Dictionary<int, (int, string?)>> maps) => _maps = maps;

    public bool HasMappings => _maps.Count > 0;

    /// <summary>
    /// Eşleştirmeleri doğrular: her kitapçıkta ana kitapçığın her sorusu tam bir kez karşılanmalı, şık eşlemeleri de birer permütasyon olmalıdır.
    /// </summary>
    public static (BookletCanonicalizer? Canonicalizer, List<string> Errors) Build(IEnumerable<BookletMappingDto>? mappings, int totalQuestions)
    {
        var errors = new List<string>();
        var maps = new Dictionary<string, Dictionary<int, (int, string?)>>(StringComparer.OrdinalIgnoreCase);

        foreach (var m in mappings ?? Enumerable.Empty<BookletMappingDto>())
        {
            string booklet = (m.BookletType ?? string.Empty).Trim().ToUpperInvariant();
            if (string.IsNullOrEmpty(booklet) || booklet == MasterBooklet) continue;

            var perQuestion = new Dictionary<int, (int, string?)>();
            foreach (var q in m.Questions ?? new List<BookletQuestionMapDto>())
            {
                if (q.Question < 1 || q.Question > totalQuestions || q.MasterQuestion < 1 || q.MasterQuestion > totalQuestions)
                {
                    errors.Add($"{booklet} kitapçığı S{q.Question} → A S{q.MasterQuestion}: soru numarası 1-{totalQuestions} aralığında olmalıdır.");
                    continue;
                }
                string? optionMap = string.IsNullOrWhiteSpace(q.OptionMap) ? null : q.OptionMap.Trim().ToUpperInvariant();
                if (optionMap != null)
                {
                    bool validChars = optionMap.All(c => Letters.Contains(c));
                    bool permutation = optionMap.Distinct().Count() == optionMap.Length &&
                                       optionMap.All(c => Letters.IndexOf(c) < optionMap.Length);
                    if (!validChars || !permutation)
                    {
                        errors.Add($"{booklet} kitapçığı S{q.Question}: şık eşlemesi '{optionMap}' geçersiz (her şık bir kez kullanılmalı, örn. CADBE).");
                        continue;
                    }
                    if (optionMap == Letters[..optionMap.Length]) optionMap = null; // değişmeyen sıra
                }
                perQuestion[q.Question] = (q.MasterQuestion, optionMap);
            }

            // Eksik sorular aynı numarayla eşleşir (değiştirilmemiş)
            for (int i = 1; i <= totalQuestions; i++)
            {
                if (!perQuestion.ContainsKey(i)) perQuestion[i] = (i, null);
            }

            var duplicates = perQuestion.Values.GroupBy(v => v.Item1).Where(g => g.Count() > 1).Select(g => g.Key).ToList();
            if (duplicates.Count > 0)
            {
                errors.Add($"{booklet} kitapçığında ana kitapçığın şu soruları birden fazla soruya eşlenmiş: {string.Join(", ", duplicates.Select(d => "S" + d))}. Her soru tam bir kez eşlenmelidir.");
            }

            maps[booklet] = perQuestion;
        }

        return (errors.Count == 0 ? new BookletCanonicalizer(maps) : null, errors);
    }

    /// <summary>Kitapçıktaki soru numarasının ana kitapçıktaki karşılığı.</summary>
    public int MasterQuestion(string? booklet, int question) =>
        TryGet(booklet, question, out var entry) ? entry.Master : question;

    /// <summary>Kitapçıktaki şık harf(ler)ini ana kitapçığa çevirir ("BOŞ", boş ve açık uçlu cevaplar olduğu gibi kalır).</summary>
    public string MasterAnswer(string? booklet, int question, string? answer)
    {
        if (string.IsNullOrEmpty(answer) || answer == "BOŞ") return answer ?? string.Empty;
        if (!TryGet(booklet, question, out var entry) || entry.OptionMap == null) return answer;
        // Yalnızca tek tek harflerden oluşan çoktan seçmeli cevaplar çevrilir ("A", "AC", "A,C")
        if (answer.Any(c => char.IsLetter(c) && Letters.IndexOf(char.ToUpperInvariant(c)) < 0)) return answer;
        var chars = answer.Select(c =>
        {
            int idx = Letters.IndexOf(char.ToUpperInvariant(c));
            return idx >= 0 && idx < entry.OptionMap.Length ? entry.OptionMap[idx] : c;
        });
        return new string(chars.ToArray());
    }

    /// <summary>Öğrencinin soru sonuçlarını ana kitapçığa göre yeniden numaralandırır ve sıralar.</summary>
    public List<EvaluatedQuestionDto> Canonicalize(string? booklet, IEnumerable<EvaluatedQuestionDto> results) =>
        results.Select(r => new EvaluatedQuestionDto
        {
            QuestionNumber = MasterQuestion(booklet, r.QuestionNumber),
            GivenAnswer = MasterAnswer(booklet, r.QuestionNumber, r.GivenAnswer),
            CorrectAnswer = MasterAnswer(booklet, r.QuestionNumber, r.CorrectAnswer),
            IsCorrect = r.IsCorrect,
            IsEmpty = r.IsEmpty,
            IsWrong = r.IsWrong,
            IsCancelled = r.IsCancelled,
            EarnedScore = r.EarnedScore,
            MaxScore = r.MaxScore
        }).OrderBy(r => r.QuestionNumber).ToList();

    /// <summary>Eşleştirmesi tanımlı (ana kitapçığa çevrilen) kitapçıklar.</summary>
    public IReadOnlyCollection<string> MappedBooklets => _maps.Keys.ToList();

    /// <summary>Saklanan eşleştirme JSON'undaki kitapçık türleri (eşleştirmesi bilinmeyen kitapçıklar listede yer almaz).</summary>
    public static IReadOnlyCollection<string> MappedBookletsFromJson(string? json)
    {
        if (string.IsNullOrWhiteSpace(json)) return Array.Empty<string>();
        try
        {
            var list = JsonSerializer.Deserialize<List<BookletMappingDto>>(json, JsonOptions) ?? new();
            return list.Select(m => (m.BookletType ?? string.Empty).Trim().ToUpperInvariant())
                .Where(b => b.Length > 0 && b != MasterBooklet).Distinct().ToList();
        }
        catch (JsonException)
        {
            return Array.Empty<string>();
        }
    }

    /// <summary>
    /// Kanonik cevaplarla istatistik hesaplanırken eşleştirilmiş kitapçıkların doğru şıkkı artık ana kitapçığın şıkkıdır.
    /// Eşleştirmesi bilinmeyen kitapçıklar kendi anahtarlarıyla değerlendirilir.
    /// </summary>
    public static List<AnswerKey> KeysForCanonicalStatistics(IEnumerable<AnswerKey> keys, IReadOnlyCollection<string> mappedBooklets)
    {
        var list = keys.ToList();
        if (mappedBooklets.Count == 0) return list;
        var master = list.FirstOrDefault(k => k.BookletType.Trim().Equals(MasterBooklet, StringComparison.OrdinalIgnoreCase)) ?? list.FirstOrDefault();
        if (master == null) return list;
        return list.Select(k => mappedBooklets.Contains(k.BookletType.Trim().ToUpperInvariant())
            ? new AnswerKey { BookletType = k.BookletType, Answers = master.Answers }
            : k).ToList();
    }

    public static List<AnswerKey> KeysForCanonicalStatistics(IEnumerable<AnswerKey> keys, string? bookletMappingsJson) =>
        KeysForCanonicalStatistics(keys, MappedBookletsFromJson(bookletMappingsJson));

    public string ToJson(IEnumerable<BookletMappingDto>? mappings) =>
        JsonSerializer.Serialize(mappings ?? Enumerable.Empty<BookletMappingDto>(), JsonOptions);

    private bool TryGet(string? booklet, int question, out (int Master, string? OptionMap) entry)
    {
        entry = default;
        string b = (booklet ?? string.Empty).Trim().ToUpperInvariant();
        return _maps.TryGetValue(b, out var perQuestion) && perQuestion.TryGetValue(question, out entry);
    }
}
