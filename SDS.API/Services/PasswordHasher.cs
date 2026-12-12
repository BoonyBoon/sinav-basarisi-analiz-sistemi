using System.Security.Cryptography;
using System.Text;

namespace SDS.API.Services;

/// <summary>
/// Yönerge 6: Şifreler açık metin tutulmaz. PBKDF2-SHA256 (kullanıcı başına rastgele tuz, 100.000 tur) kullanılır.
/// Eski sabit tuzlu SHA-256 kayıtları doğrulanabilir; başarılı girişte yeni biçime yükseltilir.
/// </summary>
public static class PasswordHasher
{
    private const string Prefix = "PBKDF2$";
    private const int Iterations = 100_000;
    private const int SaltSize = 16;
    private const int KeySize = 32;
    private const string LegacySalt = "SDS_SELCUK_SALT_2026";

    public static string Hash(string password)
    {
        if (string.IsNullOrEmpty(password)) return string.Empty;
        var salt = RandomNumberGenerator.GetBytes(SaltSize);
        var key = Rfc2898DeriveBytes.Pbkdf2(Encoding.UTF8.GetBytes(password.Trim()), salt, Iterations, HashAlgorithmName.SHA256, KeySize);
        return $"{Prefix}{Iterations}${Convert.ToBase64String(salt)}${Convert.ToBase64String(key)}";
    }

    public static bool Verify(string password, string storedHash)
    {
        if (string.IsNullOrEmpty(password) || string.IsNullOrEmpty(storedHash)) return false;

        if (storedHash.StartsWith(Prefix, StringComparison.Ordinal))
        {
            var parts = storedHash.Split('$');
            if (parts.Length != 4 || !int.TryParse(parts[1], out var iterations)) return false;
            try
            {
                var salt = Convert.FromBase64String(parts[2]);
                var expected = Convert.FromBase64String(parts[3]);
                var actual = Rfc2898DeriveBytes.Pbkdf2(Encoding.UTF8.GetBytes(password.Trim()), salt, iterations, HashAlgorithmName.SHA256, expected.Length);
                return CryptographicOperations.FixedTimeEquals(actual, expected);
            }
            catch (FormatException)
            {
                return false;
            }
        }

        // Eski biçim (sabit tuzlu SHA-256) — yalnızca geriye dönük doğrulama için
        var legacy = SHA256.HashData(Encoding.UTF8.GetBytes(password.Trim() + LegacySalt));
        var storedBytes = TryFromBase64(storedHash);
        return storedBytes != null && CryptographicOperations.FixedTimeEquals(legacy, storedBytes);
    }

    public static bool NeedsRehash(string storedHash) =>
        string.IsNullOrEmpty(storedHash) || !storedHash.StartsWith(Prefix, StringComparison.Ordinal);

    // Teslim Gereksinimleri 2: herkesin tahmin edebileceği yaygın şifreler kabul edilmez.
    // Karşılaştırma büyük/küçük harf, Türkçe karakter ve sondaki rakam/simge farkı gözetilmeden yapılır
    // (ör. "Sifre123!", "Selcuk2026", "Qwerty12" reddedilir).
    private static readonly string[] CommonPasswordStems =
    {
        "password", "passw0rd", "parola", "sifre", "sifrem", "sifre", "qwerty", "qwertyuiop", "asdfgh", "asdf", "zxcvbn",
        "abc", "abcd", "abcdef", "abcdefg", "abcdefgh", "admin", "administrator", "root", "user", "kullanici", "test", "deneme",
        "welcome", "hosgeldin", "letmein", "iloveyou", "seniseviyorum", "monkey", "dragon", "master", "football", "futbol",
        "galatasaray", "fenerbahce", "besiktas", "trabzonspor", "turkiye", "turkey", "istanbul", "ankara", "konya",
        "selcuk", "selcukuni", "selcukuniversitesi", "universite", "university", "ogrenci", "student", "hoca", "ogretmen",
        "dekan", "dekanlik", "bolum", "bolumbaskani", "sds", "sinav", "exam", "teknoloji", "muhendislik", "bilgisayar",
        "sistem", "system", "default", "changeme", "degistir", "gecici", "temp", "temporary", "login", "giris", "secret", "gizli"
    };

    private static string Normalize(string value)
    {
        var map = new Dictionary<char, char> { ['ı'] = 'i', ['İ'] = 'i', ['ş'] = 's', ['Ş'] = 's', ['ğ'] = 'g', ['Ğ'] = 'g',
            ['ü'] = 'u', ['Ü'] = 'u', ['ö'] = 'o', ['Ö'] = 'o', ['ç'] = 'c', ['Ç'] = 'c', ['@'] = 'a', ['$'] = 's', ['0'] = 'o', ['1'] = 'i', ['3'] = 'e' };
        var sb = new StringBuilder(value.Length);
        foreach (var ch in value.Trim())
        {
            var c = map.TryGetValue(ch, out var m) ? m : char.ToLowerInvariant(ch);
            if (char.IsLetter(c)) sb.Append(c);
        }
        return sb.ToString();
    }

    private static bool IsSequentialOrRepeated(string password)
    {
        var p = password.Trim().ToLowerInvariant();
        if (p.Distinct().Count() <= 2) return true;
        const string sequences = "abcdefghijklmnopqrstuvwxyz0123456789 9876543210 qwertyuiop asdfghjkl zxcvbnm";
        var lettersAndDigits = new string(p.Where(char.IsLetterOrDigit).ToArray());
        return lettersAndDigits.Length >= 8 && sequences.Contains(lettersAndDigits);
    }

    /// <summary>
    /// En az 8 karakter, en az bir harf ve bir rakam; yaygın / tahmin edilebilir şifreler ve
    /// kullanıcının adını, kullanıcı adını veya e-postasını içeren şifreler reddedilir.
    /// </summary>
    public static string? ValidatePolicy(string? password, params string?[] personalInfo)
    {
        if (string.IsNullOrWhiteSpace(password) || password.Trim().Length < 8)
            return "Yeni şifre en az 8 karakter uzunluğunda olmalıdır.";
        if (!password.Any(char.IsLetter) || !password.Any(char.IsDigit))
            return "Yeni şifre en az bir harf ve bir rakam içermelidir.";
        if (IsSequentialOrRepeated(password))
            return "Ardışık veya tekrarlanan karakterlerden oluşan şifreler (ör. 12345678, aaaa1111) kullanılamaz.";

        // "Ab123456", "a1234567", "1q2w3e4r" gibi birkaç harf + ardışık rakamdan oluşan kalıplar
        var digits = new string(password.Where(char.IsDigit).ToArray());
        int letterCount = password.Count(char.IsLetter);
        bool digitsPredictable = digits.Length >= 4 && ("0123456789012345678909876543210".Contains(digits) || digits.Distinct().Count() == 1);
        string lowered = password.Trim().ToLowerInvariant();
        if ((letterCount <= 2 && digitsPredictable) || lowered is "1q2w3e4r" or "1q2w3e4r5t" or "zaq12wsx" or "q1w2e3r4" or "1qaz2wsx")
            return "Bu şifre çok yaygın ve kolay tahmin edilebilir. Lütfen kendinize özgü, tahmin edilmesi zor bir şifre seçiniz.";

        var letters = Normalize(password);
        if (letters.Length < 3 || CommonPasswordStems.Any(stem => letters == stem || (stem.Length >= 4 && letters.StartsWith(stem) && letters.Length - stem.Length <= 2)))
            return "Bu şifre çok yaygın ve kolay tahmin edilebilir. Lütfen kendinize özgü, tahmin edilmesi zor bir şifre seçiniz.";

        foreach (var info in personalInfo.Where(i => !string.IsNullOrWhiteSpace(i)))
        {
            var parts = info!.Split(new[] { ' ', '.', '@', '_', '-' }, StringSplitOptions.RemoveEmptyEntries)
                .Select(Normalize)
                .Where(part => part.Length >= 3 && part is not "edu" and not "com" and not "tr" and not "prof" and not "doc" and not "dr" and not "ars" and not "gor" and not "ogr");
            if (parts.Any(part => letters.Contains(part)))
                return "Şifre adınızı, kullanıcı adınızı veya e-posta adresinizi içeremez.";
        }
        return null;
    }

    /// <summary>Kriptografik olarak güvenli, tahmin edilemez geçici şifre.</summary>
    public static string GenerateTemporaryPassword(int length = 12)
    {
        const string upper = "ABCDEFGHJKLMNPQRSTUVWXYZ";
        const string lower = "abcdefghjkmnpqrstuvwxyz";
        const string digits = "23456789";
        const string symbols = "!*@#$";
        const string all = upper + lower + digits + symbols;

        var chars = new List<char>
        {
            upper[RandomNumberGenerator.GetInt32(upper.Length)],
            lower[RandomNumberGenerator.GetInt32(lower.Length)],
            digits[RandomNumberGenerator.GetInt32(digits.Length)],
            symbols[RandomNumberGenerator.GetInt32(symbols.Length)]
        };
        while (chars.Count < length)
        {
            chars.Add(all[RandomNumberGenerator.GetInt32(all.Length)]);
        }

        for (int i = chars.Count - 1; i > 0; i--)
        {
            int j = RandomNumberGenerator.GetInt32(i + 1);
            (chars[i], chars[j]) = (chars[j], chars[i]);
        }
        return new string(chars.ToArray());
    }

    private static byte[]? TryFromBase64(string value)
    {
        try { return Convert.FromBase64String(value); }
        catch (FormatException) { return null; }
    }
}
