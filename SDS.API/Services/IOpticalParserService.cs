using SDS.API.DTOs;
using SDS.API.Entities;

namespace SDS.API.Services;

public interface IOpticalParserService
{
    /// <summary>
    /// Optik metin dosyasını verilen form ayarlarına göre ayrıştırır.
    /// Türkçe karakter desteği (UTF-8, Windows-1254, ISO-8859-9) sağlar.
    /// </summary>
    Task<List<ParsedOpticalStudentDto>> ParseOpticalTextAsync(
        Stream stream,
        OpticalFormatSetting formatSetting,
        string? encodingName = null);

    /// <summary>
    /// Ham metin satırları üzerinden optik ayrıştırma yapar.
    /// </summary>
    List<ParsedOpticalStudentDto> ParseOpticalLines(
        IEnumerable<string> lines,
        OpticalFormatSetting formatSetting);
}
