import Foundation

/// Student-facing dates follow Studio's Korean copy, independently of the device locale.
public enum StudioDateFormatter {
    public enum Style: Sendable {
        /// The long date only, as in the saved-record list.
        case date
        /// The original Date.formatted(): numeric date and time to the minute, without seconds.
        case dateTime
        /// The original formatted(date: .abbreviated, time: .shortened).
        case abbreviatedDateTime
    }

    /// `systemLocale` makes the language boundary explicit and injectable in tests.
    /// It deliberately cannot override the product language, which is always ko_KR.
    public static func string(
        from date: Date,
        style: Style = .dateTime,
        systemLocale _: Locale = .current,
        timeZone: TimeZone = .current
    ) -> String {
        let dateStyle: Date.FormatStyle.DateStyle
        switch style {
        case .date: dateStyle = .long
        case .dateTime: dateStyle = .numeric
        case .abbreviatedDateTime: dateStyle = .abbreviated
        }
        return date.formatted(Date.FormatStyle(
            date: dateStyle, time: style == .date ? .omitted : .shortened, locale: Locale(identifier: "ko_KR"),
            calendar: Calendar(identifier: .gregorian), timeZone: timeZone
        ))
    }
}
