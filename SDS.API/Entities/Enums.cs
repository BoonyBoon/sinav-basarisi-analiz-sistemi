namespace SDS.API.Entities;

public enum UserRole
{
    Admin = 1,
    Instructor = 2,
    AdminInstructor = 3,
    AssistantInstructor = 4
}

public enum ExamType
{
    Midterm = 1,     // Vize
    Final = 2,       // Final
    Resit = 3,       // Bütünleme
    MakeUp = 4,      // Mazeret
    Quiz = 5,        // Kısa Sınav
    Project = 6,     // Proje
    Homework = 7,    // Ödev
    Practice = 8     // Uygulama
}

public enum ExamFormat
{
    MultipleChoice = 1, // Çoktan Seçmeli
    OpenEnded = 2,      // Açık Uçlu
    Hybrid = 3          // Karma
}
