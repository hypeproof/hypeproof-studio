import XCTest
@testable import StudioCore

final class StudioDateFormatterTests: XCTestCase {
    private func plain(_ text: String) -> String {
        text.replacingOccurrences(of: "\u{202f}", with: " ").replacingOccurrences(of: "\u{00a0}", with: " ")
    }

    // TC-0582
    func test_tc_0582_englishSystemLocaleStillShowsTheRecordDateInKorean() throws {
        let date = try XCTUnwrap(ISO8601DateFormatter().date(from: "2026-12-07T03:04:00Z"))
        let zone = try XCTUnwrap(TimeZone(identifier: "Asia/Seoul"))
        // Inject the system locale; never mutate the process locale or LANG.
        let result = StudioDateFormatter.string(from: date, style: .date,
            systemLocale: Locale(identifier: "en_US"), timeZone: zone)
        XCTAssertTrue(result.contains("2026년 12월 7일"), result)
        XCTAssertFalse(result.contains("December 7, 2026"), result)
        // Omitting the system-locale argument must follow the product language too.
        XCTAssertEqual(StudioDateFormatter.string(from: date, style: .date, timeZone: zone), "2026년 12월 7일")
    }

    // TC-0583
    func test_tc_0583_explicitTimeZoneMidnightShowsHourAndMinuteWithoutSeconds() throws {
        let instant = try XCTUnwrap(ISO8601DateFormatter().date(from: "2026-12-06T15:00:00Z"))
        let seoul = try XCTUnwrap(TimeZone(identifier: "Asia/Seoul"))
        let utc = try XCTUnwrap(TimeZone(identifier: "UTC"))
        let locale = Locale(identifier: "en_US")
        let midnight = plain(StudioDateFormatter.string(from: instant, style: .dateTime, systemLocale: locale, timeZone: seoul))
        let originalStyle = Date.FormatStyle(date: .numeric, time: .shortened,
            locale: Locale(identifier: "ko_KR"), timeZone: seoul)
        XCTAssertEqual(midnight, plain(instant.formatted(originalStyle)))
        XCTAssertTrue(midnight.hasSuffix("오전 12:00"), midnight)
        XCTAssertEqual(midnight.filter { $0 == ":" }.count, 1, "hour and minute only: \(midnight)")
        let other = plain(StudioDateFormatter.string(from: instant, style: .dateTime, systemLocale: locale, timeZone: utc))
        XCTAssertEqual(other, plain(instant.formatted(Date.FormatStyle(date: .numeric, time: .shortened,
            locale: Locale(identifier: "ko_KR"), timeZone: utc))))
        XCTAssertNotEqual(midnight, other)
        // The original Date.formatted() omitted seconds; the time part must match it, whatever the seconds are.
        let withSeconds = instant.addingTimeInterval(56)
        let original = plain(withSeconds.formatted(originalStyle))
        XCTAssertFalse(original.contains("12:00:56"), original)
        XCTAssertTrue(original.hasSuffix("오전 12:00"), original)
        XCTAssertEqual(plain(StudioDateFormatter.string(from: withSeconds, style: .dateTime, systemLocale: locale, timeZone: seoul)), midnight)
    }

    // TC-0584
    func test_tc_0584_sameInstantIsTheSameKoreanStringForEnglishAndKoreanSystemLocales() throws {
        let date = try XCTUnwrap(ISO8601DateFormatter().date(from: "2026-12-07T03:04:00Z"))
        let zone = try XCTUnwrap(TimeZone(identifier: "Asia/Seoul"))
        for style in [StudioDateFormatter.Style.date, .dateTime, .abbreviatedDateTime] {
            let english = StudioDateFormatter.string(from: date, style: style, systemLocale: Locale(identifier: "en_US"), timeZone: zone)
            let korean = StudioDateFormatter.string(from: date, style: style, systemLocale: Locale(identifier: "ko_KR"), timeZone: zone)
            XCTAssertEqual(english, korean)
            if style == .date { XCTAssertEqual(english, "2026년 12월 7일") }
            else { XCTAssertTrue(plain(english).hasSuffix("오후 12:04"), english) }
            XCTAssertFalse(english.contains("December"), english)
        }
    }

    // TC-0597
    func testRecordDateIsKoreanForKoreanAndEnglishSystemLocales() throws {
        let date = try XCTUnwrap(ISO8601DateFormatter().date(from: "2026-12-07T04:05:09Z"))
        let zone = try XCTUnwrap(TimeZone(identifier: "Asia/Seoul"))
        for identifier in ["ko_KR", "en_US"] {
            let result = StudioDateFormatter.string(from: date, style: .date,
                systemLocale: Locale(identifier: identifier), timeZone: zone)
            XCTAssertEqual(result, "2026년 12월 7일", identifier)
        }
    }

    // TC-0598
    func testRecordDateRespectsSeoulAndUTCMidnightBoundaries() throws {
        let inputs = ["2026-12-06T14:59:59Z", "2026-12-06T15:00:00Z"]
        for (identifier, expected) in [
            ("Asia/Seoul", ["2026년 12월 6일", "2026년 12월 7일"]),
            ("UTC", ["2026년 12월 6일", "2026년 12월 6일"])
        ] {
            let zone = try XCTUnwrap(TimeZone(identifier: identifier))
            let actual = try inputs.map { input in
                StudioDateFormatter.string(from: try XCTUnwrap(ISO8601DateFormatter().date(from: input)),
                    style: .date, systemLocale: Locale(identifier: "en_US"), timeZone: zone)
            }
            XCTAssertEqual(actual, expected, identifier)
        }
    }

    // TC-0599
    func testDateTimeStylesPreserveOriginalComponentsWithoutAddingSeconds() throws {
        let instant = try XCTUnwrap(ISO8601DateFormatter().date(from: "2026-12-07T04:05:09Z"))
        let zone = try XCTUnwrap(TimeZone(identifier: "Asia/Seoul"))
        let korean = Locale(identifier: "ko_KR")
        // These are the original Date.formatted() and formatted(date:time:) styles.
        // Check the default API's contract without changing the process locale or time zone.
        XCTAssertEqual(instant.formatted(), instant.formatted(date: .numeric, time: .shortened))
        for (style, originalDateStyle) in [
            (StudioDateFormatter.Style.dateTime, Date.FormatStyle.DateStyle.numeric),
            (.abbreviatedDateTime, .abbreviated)
        ] {
            let original = Date.FormatStyle(date: originalDateStyle, time: .shortened,
                locale: korean, calendar: Calendar(identifier: .gregorian), timeZone: zone)
            let result = StudioDateFormatter.string(from: instant, style: style,
                systemLocale: Locale(identifier: "en_US"), timeZone: zone)
            XCTAssertEqual(result, instant.formatted(original))
            XCTAssertEqual(result, StudioDateFormatter.string(from: instant, style: style,
                systemLocale: korean, timeZone: zone))
            XCTAssertTrue(plain(result).hasSuffix("오후 1:05"), result)
            XCTAssertEqual(result.filter { $0 == ":" }.count, 1, result)
            XCTAssertFalse(result.contains("December"), result)
            XCTAssertEqual(result, StudioDateFormatter.string(from: instant.addingTimeInterval(-9),
                style: style, systemLocale: Locale(identifier: "en_US"), timeZone: zone))
            var calendar = Calendar(identifier: .gregorian)
            calendar.timeZone = zone
            let parsed = try original.parseStrategy.parse(result)
            let components = calendar.dateComponents([.year, .month, .day, .hour, .minute, .second], from: parsed)
            XCTAssertEqual(components.year, 2026)
            XCTAssertEqual(components.month, 12)
            XCTAssertEqual(components.day, 7)
            XCTAssertEqual(components.hour, 13)
            XCTAssertEqual(components.minute, 5)
            XCTAssertEqual(components.second, 0)
        }
        XCTAssertEqual(StudioDateFormatter.string(from: instant, systemLocale: Locale(identifier: "en_US"), timeZone: zone),
            instant.formatted(Date.FormatStyle(date: .numeric, time: .shortened, locale: korean, timeZone: zone)))
    }

    // TC-0655
    func testKoreanSystemLocaleShowsLongRecordDate() throws {
        let date = try XCTUnwrap(ISO8601DateFormatter().date(from: "2026-12-07T03:04:56Z"))
        let zone = try XCTUnwrap(TimeZone(identifier: "Asia/Seoul"))
        XCTAssertEqual(StudioDateFormatter.string(from: date, style: .date,
            systemLocale: Locale(identifier: "ko_KR"), timeZone: zone), "2026년 12월 7일")
    }

    // TC-0656
    func testInjectedEnglishSystemLocaleShowsLongKoreanRecordDate() throws {
        let date = try XCTUnwrap(ISO8601DateFormatter().date(from: "2026-12-07T03:04:56Z"))
        let zone = try XCTUnwrap(TimeZone(identifier: "Asia/Seoul"))
        let result = StudioDateFormatter.string(from: date, style: .date,
            systemLocale: Locale(identifier: "en_US"), timeZone: zone)
        XCTAssertEqual(result, "2026년 12월 7일")
        XCTAssertFalse(result.contains("December"))
        XCTAssertEqual(StudioDateFormatter.string(from: date, style: .date, timeZone: zone), result)
    }

    // TC-0657
    func testAllDisplayStylesPreserveOriginalComponentsAndMilliseconds() throws {
        let instant = try XCTUnwrap(ISO8601DateFormatter().date(from: "2026-12-07T03:04:56Z"))
        // Stored request/history timestamps are milliseconds, unlike Date's seconds.
        let milliseconds = 1_796_612_696_000.0
        let storedDate = Date(timeIntervalSince1970: milliseconds / 1000)
        XCTAssertEqual(storedDate, instant)
        let zone = try XCTUnwrap(TimeZone(identifier: "Asia/Seoul"))
        let korean = Locale(identifier: "ko_KR")
        XCTAssertEqual(instant.formatted(), instant.formatted(date: .numeric, time: .shortened))
        for date in [instant, storedDate] {
            XCTAssertEqual(StudioDateFormatter.string(from: date, style: .date,
                systemLocale: Locale(identifier: "en_US"), timeZone: zone), "2026년 12월 7일")
            for (style, originalDateStyle) in [
                (StudioDateFormatter.Style.dateTime, Date.FormatStyle.DateStyle.numeric),
                (.abbreviatedDateTime, .abbreviated)
            ] {
                let original = Date.FormatStyle(date: originalDateStyle, time: .shortened,
                    locale: korean, calendar: Calendar(identifier: .gregorian), timeZone: zone)
                let result = StudioDateFormatter.string(from: date, style: style,
                    systemLocale: Locale(identifier: "en_US"), timeZone: zone)
                XCTAssertEqual(result, date.formatted(original))
                XCTAssertEqual(result, StudioDateFormatter.string(from: date, style: style,
                    systemLocale: korean, timeZone: zone))
                XCTAssertTrue(plain(result).hasSuffix("오후 12:04"), result)
                XCTAssertEqual(result.filter { $0 == ":" }.count, 1, result)
                XCTAssertFalse(result.contains("December"), result)
                XCTAssertEqual(result, StudioDateFormatter.string(from: date.addingTimeInterval(-56),
                    style: style, systemLocale: Locale(identifier: "en_US"), timeZone: zone))
                var calendar = Calendar(identifier: .gregorian)
                calendar.timeZone = zone
                let parsed = try original.parseStrategy.parse(result)
                let components = calendar.dateComponents([.year, .month, .day, .hour, .minute, .second], from: parsed)
                XCTAssertEqual(components.year, 2026)
                XCTAssertEqual(components.month, 12)
                XCTAssertEqual(components.day, 7)
                XCTAssertEqual(components.hour, 12)
                XCTAssertEqual(components.minute, 4)
                XCTAssertEqual(components.second, 0)
            }
            XCTAssertEqual(StudioDateFormatter.string(from: date,
                systemLocale: Locale(identifier: "en_US"), timeZone: zone),
                date.formatted(Date.FormatStyle(date: .numeric, time: .shortened, locale: korean, timeZone: zone)))
        }
    }

    // TC-0658
    func testAllDisplayStylesPreserveSeoulAndUTCMidnightBoundary() throws {
        let instant = try XCTUnwrap(ISO8601DateFormatter().date(from: "2026-12-06T15:00:00Z"))
        for (identifier, day, hour, suffix) in [("Asia/Seoul", 7, 0, "오전 12:00"), ("UTC", 6, 15, "오후 3:00")] {
            let zone = try XCTUnwrap(TimeZone(identifier: identifier))
            let locale = Locale(identifier: "en_US")
            XCTAssertEqual(StudioDateFormatter.string(from: instant, style: .date,
                systemLocale: locale, timeZone: zone), "2026년 12월 \(day)일")
            for (style, originalDateStyle) in [
                (StudioDateFormatter.Style.dateTime, Date.FormatStyle.DateStyle.numeric),
                (.abbreviatedDateTime, .abbreviated)
            ] {
                let original = Date.FormatStyle(date: originalDateStyle, time: .shortened,
                    locale: Locale(identifier: "ko_KR"), calendar: Calendar(identifier: .gregorian), timeZone: zone)
                let result = StudioDateFormatter.string(from: instant, style: style, systemLocale: locale, timeZone: zone)
                XCTAssertEqual(result, instant.formatted(original))
                XCTAssertTrue(plain(result).hasSuffix(suffix), result)
                XCTAssertEqual(result.filter { $0 == ":" }.count, 1, result)
                XCTAssertFalse(result.contains("December"), result)
                var calendar = Calendar(identifier: .gregorian)
                calendar.timeZone = zone
                let parsed = try original.parseStrategy.parse(result)
                let components = calendar.dateComponents([.year, .month, .day, .hour, .minute, .second], from: parsed)
                XCTAssertEqual(components.year, 2026)
                XCTAssertEqual(components.month, 12)
                XCTAssertEqual(components.day, day)
                XCTAssertEqual(components.hour, hour)
                XCTAssertEqual(components.minute, 0)
                XCTAssertEqual(components.second, 0)
            }
        }
    }
}
