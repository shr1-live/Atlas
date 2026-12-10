namespace Atlas.Api.Domain;

/// <summary>Working days = Monday to Friday minus public holidays (the holiday table has no weekday rule).</summary>
public static class WorkingDays
{
    public const int MaxRangeDays = 366;

    public static int Count(DateOnly start, DateOnly end, IReadOnlySet<DateOnly> holidays)
    {
        if (end < start) throw new ArgumentException("end before start");
        var n = 0;
        for (var d = start; d <= end; d = d.AddDays(1))
            if (IsWeekday(d) && !holidays.Contains(d)) n++;
        return n;
    }

    public static bool IsWeekday(DateOnly d) => d.DayOfWeek is not (DayOfWeek.Saturday or DayOfWeek.Sunday);
}
