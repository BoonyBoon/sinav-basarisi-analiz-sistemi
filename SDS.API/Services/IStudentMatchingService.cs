using SDS.API.DTOs;
using SDS.API.Entities;

namespace SDS.API.Services;

public interface IStudentMatchingService
{
    Task<List<ExcelStudentDto>> ReadStudentRosterFromExcelAsync(Stream stream);
    
    List<ParsedOpticalStudentDto> ParseOpticalLines(
        IEnumerable<string> lines,
        OpticalFormatSetting? formatSetting = null);

    StudentMatchingResultDto MatchStudents(
        IEnumerable<ParsedOpticalStudentDto>? opticalStudents,
        IEnumerable<ExcelStudentDto>? rosterStudents);
}
