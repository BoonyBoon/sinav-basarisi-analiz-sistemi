using System.IO.Compression;
using System.Text;
using System.Text.RegularExpressions;
using System.Xml.Linq;
using SDS.API.DTOs;
using SDS.API.Entities;

namespace SDS.API.Services;

public class OpticalParserService : IOpticalParserService
{
    static OpticalParserService()
    {
        // Windows-1254 ve ISO-8859-9 kod sayfalarını etkinleştir
        Encoding.RegisterProvider(CodePagesEncodingProvider.Instance);
    }

    public async Task<List<ParsedOpticalStudentDto>> ParseOpticalTextAsync(
        Stream stream,
        OpticalFormatSetting formatSetting,
        string? encodingName = null)
    {
        ArgumentNullException.ThrowIfNull(stream);
        ArgumentNullException.ThrowIfNull(formatSetting);

        // Stream'i belleğe kopyala (.docx ZIP imzasını veya BOM'u güvenle kontrol edebilmek için)
        using var ms = new MemoryStream();
        await stream.CopyToAsync(ms);
        byte[] buffer = ms.ToArray();

        List<string> lines;

        // .docx (OpenXML ZIP paketi: PK\x03\x04) kontrolü
        if (IsDocxArchive(buffer))
        {
            lines = ExtractLinesFromDocx(buffer);
        }
        else
        {
            using var textStream = new MemoryStream(buffer);
            Encoding targetEncoding = ResolveEncoding(textStream, encodingName);
            using var reader = new StreamReader(textStream, targetEncoding, detectEncodingFromByteOrderMarks: true, leaveOpen: true);
            lines = new List<string>();

            string? line;
            while ((line = await reader.ReadLineAsync()) != null)
            {
                if (!string.IsNullOrWhiteSpace(line))
                {
                    lines.Add(line);
                }
            }
        }

        return ParseOpticalLines(lines, formatSetting);
    }

    public List<ParsedOpticalStudentDto> ParseOpticalLines(
        IEnumerable<string> lines,
        OpticalFormatSetting formatSetting)
    {
        ArgumentNullException.ThrowIfNull(lines);
        ArgumentNullException.ThrowIfNull(formatSetting);

        var results = new List<ParsedOpticalStudentDto>();
        int lineNumber = 0;

        foreach (var rawLine in lines)
        {
            lineNumber++;
            if (string.IsNullOrWhiteSpace(rawLine))
                continue;

            // Satır başlık veya açıklama satırıysa atla
            if (rawLine.StartsWith('#') || rawLine.StartsWith("//"))
                continue;

            string studentNo;
            string? examTypeChar = null;
            string studentFullName;
            string bookletType;
            string answers;

            // 1. SABİT GENİŞLİKLİ (FIXED-WIDTH) SELÇUK ÜNİVERSİTESİ OPTİK ŞABLONU:
            // Öğrenci No     : 0..9   (9 karakter) -> line.Substring(0, 9) (Örn: "1234567 9" veya "000000000")
            // Sınav Kodu/Türü: 18..19 (1 karakter) -> line.Substring(18, 1).Trim() (Örn: "1")
            // Kitapçık Türü  : 20..21 (1 karakter) -> line.Substring(20, 1).Trim() (Örn: "A", "B")
            // Ad Soyad       : 21..42 (21 karakter)-> line.Substring(21, 21).Trim() (Örn: "AD SOYAD")
            // Cevaplar       : 42..   (25+ karakter)-> line.Substring(42).TrimEnd() (Sondaki boşluklar silinir, aradaki boş sorular korunur!)
            if (IsFixedWidthSelcukLine(rawLine, formatSetting))
            {
                int noStart = formatSetting.StudentNoStart >= 0 ? formatSetting.StudentNoStart : 0;
                int noLen = formatSetting.StudentNoLength > 0 ? formatSetting.StudentNoLength : 9;

                int bookletStart = formatSetting.BookletTypeStart > 0 ? formatSetting.BookletTypeStart : 20;
                int bookletLen = formatSetting.BookletTypeLength > 0 ? formatSetting.BookletTypeLength : 1;

                int nameStart = formatSetting.StudentNameStart > 0 ? formatSetting.StudentNameStart : 21;
                int nameLen = formatSetting.StudentNameLength > 0 ? formatSetting.StudentNameLength : 21;

                int ansStart = formatSetting.AnswersStart > 0 ? formatSetting.AnswersStart : 42;

                // Standart Selçuk Üniversitesi sabit genişlikli şablon kontrolü (eski DB kaydı 0..10 / 11..36 kalmışsa bile yeni şablonu uygula)
                if (noStart == 0 && noLen == 10 && nameStart == 11 && bookletStart == 37 && ansStart == 39)
                {
                    noStart = 0;
                    noLen = 9;
                    bookletStart = 20;
                    bookletLen = 1;
                    nameStart = 21;
                    nameLen = 21;
                    ansStart = 42;
                }

                // Öğrenci No (0..9): Aradaki boşlukları koruyarak al (örn: "2133110 2"), yalnızca sağ/sol dış boşlukları kırp
                string rawStudentNoSlice = rawLine.Length >= (noStart + noLen)
                    ? rawLine.Substring(noStart, noLen)
                    : ExtractField(rawLine, noStart, noLen);
                studentNo = rawStudentNoSlice.Trim();

                // Sınav Kodu/Türü (18..19 - 1 karakter): line.Substring(18, 1).Trim()
                if (rawLine.Length >= 19)
                {
                    string rawExamCode = rawLine.Substring(18, 1).Trim();
                    if (!string.IsNullOrEmpty(rawExamCode))
                    {
                        examTypeChar = rawExamCode.ToUpperInvariant();
                    }
                }

                // Kitapçık Türü (20..21 - 1 karakter): line.Substring(20, 1).Trim()
                bookletType = rawLine.Length >= (bookletStart + bookletLen)
                    ? rawLine.Substring(bookletStart, bookletLen).Trim().ToUpperInvariant()
                    : ExtractField(rawLine, bookletStart, bookletLen).Trim().ToUpperInvariant();

                // Ad Soyad (21..42 - 21 karakter): line.Substring(21, 21).Trim()
                studentFullName = rawLine.Length >= (nameStart + nameLen)
                    ? rawLine.Substring(nameStart, nameLen).Trim()
                    : ExtractField(rawLine, nameStart, nameLen).Trim();

                // Cevaplar (42 ve sonrası): line.Substring(42).TrimEnd()
                // Satır sonundaki gereksiz boşlukları TrimEnd() ile temizle, ancak öğrencinin boş bıraktığı soruların aradaki boşluklarını silme!
                answers = rawLine.Length > ansStart
                    ? rawLine.Substring(ansStart).TrimEnd().ToUpperInvariant()
                    : string.Empty;
            }
            else
            {
                // Eski esnek formatlar için fallback çözümleme
                string trimmedLine = rawLine.TrimEnd();
                studentNo = string.Empty;
                studentFullName = string.Empty;
                bookletType = "A";
                answers = string.Empty;
                int nameStartIndex = 0;

                var digitMatch = Regex.Match(trimmedLine, @"^\d+");
                if (digitMatch.Success && digitMatch.Length >= 6)
                {
                    string leadingDigits = digitMatch.Value;
                    studentNo = leadingDigits;
                    nameStartIndex = leadingDigits.Length;

                    if (trimmedLine.Length > leadingDigits.Length && "VFBvfb123".Contains(trimmedLine[leadingDigits.Length]))
                    {
                        examTypeChar = trimmedLine[leadingDigits.Length].ToString().ToUpperInvariant();
                        nameStartIndex = leadingDigits.Length + 1;
                    }

                    var spacedRightBlockMatch = Regex.Match(
                        trimmedLine,
                        @"(?<=\S)\s+([A-Za-z])\s+([A-Ea-e._*X]+)\s*$",
                        RegexOptions.IgnoreCase
                    );

                    var compactRightBlockMatch = Regex.Match(
                        trimmedLine,
                        @"(?<=\S)\s+([A-Za-z][A-Za-z._*X]+)\s*$"
                    );

                    if (spacedRightBlockMatch.Success && spacedRightBlockMatch.Groups[1].Index >= nameStartIndex)
                    {
                        int rightBlockStart = spacedRightBlockMatch.Groups[1].Index;
                        bookletType = spacedRightBlockMatch.Groups[1].Value.ToUpperInvariant();
                        answers = spacedRightBlockMatch.Groups[2].Value.TrimEnd().ToUpperInvariant();

                        int nameLength = rightBlockStart - nameStartIndex;
                        studentFullName = nameLength > 0 ? trimmedLine.Substring(nameStartIndex, nameLength).Trim() : string.Empty;
                    }
                    else if (compactRightBlockMatch.Success && compactRightBlockMatch.Groups[1].Index >= nameStartIndex)
                    {
                        int rightBlockStart = compactRightBlockMatch.Groups[1].Index;
                        string rightBlock = compactRightBlockMatch.Groups[1].Value.TrimEnd().ToUpperInvariant();

                        bookletType = rightBlock.Substring(0, 1);
                        answers = rightBlock.Length > 1 ? rightBlock.Substring(1) : string.Empty;

                        int nameLength = rightBlockStart - nameStartIndex;
                        studentFullName = nameLength > 0 ? trimmedLine.Substring(nameStartIndex, nameLength).Trim() : string.Empty;
                    }
                    else
                    {
                        studentFullName = trimmedLine.Length > nameStartIndex ? trimmedLine.Substring(nameStartIndex).Trim() : string.Empty;
                    }
                }
                else
                {
                    studentNo = ExtractField(rawLine, formatSetting.StudentNoStart, formatSetting.StudentNoLength).Trim();
                    studentFullName = ExtractField(rawLine, formatSetting.StudentNameStart, formatSetting.StudentNameLength).Trim();
                    bookletType = ExtractField(rawLine, formatSetting.BookletTypeStart, formatSetting.BookletTypeLength).Trim().ToUpperInvariant();
                    answers = rawLine.Length > formatSetting.AnswersStart
                        ? rawLine.Substring(formatSetting.AnswersStart).TrimEnd().ToUpperInvariant()
                        : string.Empty;
                }
            }

            if (string.IsNullOrWhiteSpace(bookletType))
            {
                bookletType = "A";
            }

            string? tcNo = null;
            if (formatSetting.TcNoStart.HasValue && formatSetting.TcNoLength.HasValue && formatSetting.TcNoLength.Value > 0)
            {
                tcNo = ExtractField(rawLine, formatSetting.TcNoStart.Value, formatSetting.TcNoLength.Value).Trim();
            }

            string? classCode = null;
            if (formatSetting.ClassCodeStart.HasValue && formatSetting.ClassCodeLength.HasValue && formatSetting.ClassCodeLength.Value > 0)
            {
                classCode = ExtractField(rawLine, formatSetting.ClassCodeStart.Value, formatSetting.ClassCodeLength.Value).Trim();
            }

            if (string.IsNullOrWhiteSpace(studentNo) && string.IsNullOrWhiteSpace(answers))
                continue;

            // OTOMATİK CEVAP ANAHTARI TESPİTİ:
            // Öğrenci numarası 000000000 olan ve Ad Soyad alanı boş olan satırlar
            // (Örn: "000000000           A                     EECBADCCEBADCAEDBCCDABAEC")
            string digitsOnlyNo = new string(studentNo.Where(char.IsDigit).ToArray());
            bool isAllZerosNo = !string.IsNullOrEmpty(digitsOnlyNo) && digitsOnlyNo.All(c => c == '0');
            bool isAnswerKeyRow = isAllZerosNo && string.IsNullOrWhiteSpace(studentFullName) && !string.IsNullOrWhiteSpace(answers);

            results.Add(new ParsedOpticalStudentDto
            {
                LineNumber = lineNumber,
                StudentNo = studentNo,
                StudentFullName = studentFullName,
                BookletType = bookletType,
                Answers = answers,
                TcNo = tcNo,
                ClassCode = classCode,
                ExamTypeChar = examTypeChar,
                RawLine = rawLine,
                IsAnswerKey = isAnswerKeyRow
            });
        }

        return results;
    }

    private static bool IsFixedWidthSelcukLine(string rawLine, OpticalFormatSetting formatSetting)
    {
        if (rawLine.Length < 42)
            return false;

        // Yeni Selçuk sabit genişlikli şablonunda 0..9 arası öğrenci no (rakam ve olası boşluk),
        // 9..18 arası boşluk, 20. karakter kitapçık türü (A, B, C, D...) yer alır.
        string first9 = rawLine.Substring(0, 9);
        int digitCount = first9.Count(char.IsDigit);
        if (digitCount >= 6 && rawLine.Substring(9, 9).All(char.IsWhiteSpace))
        {
            return true;
        }

        // Veya formatSetting doğrudan yeni şablona (Booklet=20, Name=21, Answers=42) ayarlanmışsa
        if (formatSetting.BookletTypeStart == 20 && formatSetting.StudentNameStart == 21 && formatSetting.AnswersStart == 42)
        {
            return true;
        }

        return false;
    }

    private static bool IsDocxArchive(byte[] buffer)
    {
        // ZIP / OpenXML local file header signature: 0x50 ('P'), 0x4B ('K'), 0x03, 0x04
        return buffer.Length > 4 &&
               buffer[0] == 0x50 &&
               buffer[1] == 0x4B &&
               buffer[2] == 0x03 &&
               buffer[3] == 0x04;
    }

    private static List<string> ExtractLinesFromDocx(byte[] buffer)
    {
        var lines = new List<string>();
        try
        {
            using var ms = new MemoryStream(buffer);
            using var archive = new ZipArchive(ms, ZipArchiveMode.Read);
            var docEntry = archive.GetEntry("word/document.xml");
            if (docEntry == null)
                return lines;

            using var entryStream = docEntry.Open();
            var xdoc = XDocument.Load(entryStream);
            XNamespace w = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";

            foreach (var p in xdoc.Descendants(w + "p"))
            {
                var sb = new StringBuilder();
                foreach (var node in p.Descendants())
                {
                    if (node.Name == w + "t")
                    {
                        sb.Append(node.Value);
                    }
                    else if (node.Name == w + "tab")
                    {
                        sb.Append('\t');
                    }
                    else if (node.Name == w + "br" || node.Name == w + "cr")
                    {
                        if (sb.Length > 0)
                        {
                            lines.Add(sb.ToString());
                            sb.Clear();
                        }
                    }
                }

                string paragraphText = sb.ToString();
                if (!string.IsNullOrWhiteSpace(paragraphText))
                {
                    lines.Add(paragraphText);
                }
            }
        }
        catch
        {
            // Geçersiz docx ise boş liste döner
        }

        return lines;
    }

    private static string ExtractField(string line, int start, int length)
    {
        if (string.IsNullOrEmpty(line) || length <= 0)
            return string.Empty;

        if (start < 0) start = 0;

        if (start >= line.Length)
            return string.Empty;

        int availableLength = Math.Min(length, line.Length - start);
        return line.Substring(start, availableLength);
    }

    private static Encoding ResolveEncoding(Stream stream, string? encodingName)
    {
        if (!string.IsNullOrWhiteSpace(encodingName))
        {
            try
            {
                return Encoding.GetEncoding(encodingName);
            }
            catch
            {
            }
        }

        if (stream.CanSeek)
        {
            long originalPosition = stream.Position;
            byte[] bom = new byte[4];
            int readBytes = stream.Read(bom, 0, 4);
            stream.Seek(originalPosition, SeekOrigin.Begin);

            if (readBytes >= 3 && bom[0] == 0xEF && bom[1] == 0xBB && bom[2] == 0xBF)
            {
                return Encoding.UTF8;
            }
        }

        // UTF-8 geçerlilik kontrolü (Türkçe karakterli modern UTF-8 txt dosyalarının bozulmaması için)
        if (stream.CanSeek)
        {
            long originalPosition = stream.Position;
            byte[] sample = new byte[Math.Min(4096, stream.Length)];
            int read = stream.Read(sample, 0, sample.Length);
            stream.Seek(originalPosition, SeekOrigin.Begin);

            try
            {
                var utf8Strict = new UTF8Encoding(encoderShouldEmitUTF8Identifier: false, throwOnInvalidBytes: true);
                utf8Strict.GetString(sample, 0, read);
                return Encoding.UTF8;
            }
            catch
            {
                // Geçerli UTF-8 değilse Windows-1254'e düş
            }
        }

        try
        {
            return Encoding.GetEncoding("windows-1254");
        }
        catch
        {
            try
            {
                return Encoding.GetEncoding("iso-8859-9");
            }
            catch
            {
                return Encoding.UTF8;
            }
        }
    }
}
