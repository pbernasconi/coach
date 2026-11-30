import KoboComponents
import KoboTokens
import SwiftUI

/// Step 5: the week day by day as the Week tab will show it once accepted, against last week, the sessions to keep if
/// the week goes sideways, and where it syncs. The bar's Accept and sync takes it (SCR-2).
struct PlannerReviewStep: View {
    @Environment(\.koboTheme) private var theme
    let week: PlannerWeek
    let send: (WeekPlannerAction) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: Space.section) {
            SectionHeader(verbatim: String(localized: "Your week, ready to go"), subtitle: week.totalsText)
            VStack(alignment: .leading, spacing: Space.md) {
                ForEach(week.days) { day in PlannerReviewDay(day: day, send: send) }
            }
            if !week.versus.isEmpty {
                KeyValueList(
                    verbatim: week.versusTitle,
                    items: week.versus.map { row in
                        KeyValueItem(
                            verbatim: row.label,
                            value: "\(row.beforeText)  →  \(row.afterText)",
                            id: row.label
                        )
                    }
                )
            }
            if !week.keepers.isEmpty { keep(week.keepers) }
            if let headline = week.review?.headline { coach(headline) }
            Label {
                Text("Goes to \(week.syncsTo.formatted(.list(type: .and))). Moves on your calendar win.")
            } icon: {
                Image(systemName: "arrow.triangle.2.circlepath")
            }
            .font(theme.font(.footnote))
            .foregroundStyle(theme.palette.textSecondary)
        }
    }

    private func coach(_ headline: String) -> some View {
        VStack(alignment: .leading, spacing: Space.xs) {
            Text("Coach")
                .font(theme.font(.caption).weight(.semibold))
                .textCase(.uppercase)
                .foregroundStyle(theme.palette.accentText)
            Text(verbatim: headline)
                .font(theme.font(.callout))
                .foregroundStyle(theme.palette.textPrimary)
                .fixedSize(horizontal: false, vertical: true)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(Space.lg)
        .background(theme.palette.accentWash, in: .rect(cornerRadius: Radius.lg, style: .continuous))
    }

    private func keep(_ keepers: [PlannerWeek.Keeper]) -> some View {
        VStack(alignment: .leading, spacing: Space.sm) {
            SectionHeader("If the week goes sideways", subtitle: "Keep these and the week still moves you forward.")
            FlowLayout {
                ForEach(keepers) { keeper in
                    Label {
                        Text(verbatim: "\(keeper.title) · \(keeper.dayText)")
                    } icon: {
                        keeper.sportKind.icon
                    }
                    .font(theme.font(.footnote).weight(.semibold))
                    .foregroundStyle(theme.palette.textPrimary)
                    .padding(.horizontal, Space.md)
                    .padding(.vertical, Space.xs)
                    .background(keeper.sportKind.color.opacity(0.16), in: .capsule)
                }
            }
        }
    }
}

/// One day of the Review as a day of the Week tab: the date and its total, then one card with a row per session, or the
/// compact rest row on a day without any.
struct PlannerReviewDay: View {
    @Environment(\.koboTheme) private var theme
    let day: PlannerWeek.Day
    let send: (WeekPlannerAction) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: Space.xs) {
            HStack(alignment: .firstTextBaseline, spacing: Space.sm) {
                Text(verbatim: day.labelText)
                    .frame(maxWidth: .infinity, alignment: .leading)
                if let total = day.totalText { Text(verbatim: total).monospacedDigit() }
            }
            .font(theme.font(.footnote).weight(.semibold))
            .foregroundStyle(theme.palette.textSecondary)
            .padding(.horizontal, Space.xxs)
            .accessibilityElement(children: .combine)
            .accessibilityAddTraits(.isHeader)
            if day.sessions.isEmpty {
                WeekRestRow(title: String(localized: "Rest day"))
            } else {
                WeekDayGroup(statuses: day.sessions.map { _ in .planned }) {
                    ForEach(Array(day.sessions.enumerated()), id: \.element.id) { offset, session in
                        PlannerReviewRow(session: session) { send(.sessionTapped(session.index)) }
                            .overlay(alignment: .top) {
                                if offset > 0 { WeekRowDivider() }
                            }
                    }
                }
            }
        }
    }
}

/// One drafted session as the Week tab's plan row (`WeekPlanRow`): the title with its start time and Hard or Changed
/// tag, then the sport icon with its length and TSS. A tap opens the session to move, shorten or remove it.
struct PlannerReviewRow: View {
    @Environment(\.koboTheme) private var theme
    let session: PlannerWeek.Session
    let action: () -> Void

    var body: some View {
        WeekCard(status: .planned, sport: session.sportKind.color, action: action) {
            HStack(alignment: .firstTextBaseline, spacing: Space.sm) {
                Text(verbatim: session.title)
                    .font(theme.font(.callout).weight(.semibold))
                    .foregroundStyle(theme.palette.textPrimary)
                    .frame(maxWidth: .infinity, alignment: .leading)
                if session.changed { KoboTag("Changed", tone: .info) }
                if session.hard { KoboTag("Hard", tone: .warning) }
                Text(verbatim: session.timeText)
                    .font(theme.font(.footnote).monospacedDigit())
                    .foregroundStyle(theme.palette.textSecondary)
            }
            HStack(spacing: Space.sm) {
                session.sportKind.icon
                    .font(theme.font(.title2))
                    .frame(width: Size.iconLg + Space.sm, alignment: .leading)
                stat(session.lengthText)
                stat(session.tssText)
            }
        }
        .accessibilityElement(children: .combine)
        .accessibilityLabel(Text(verbatim: session.title))
        .accessibilityValue(Text(verbatim: spoken))
        .accessibilityHint(Text("Move, change the length or remove it"))
    }

    private func stat(_ text: String?) -> some View {
        let (value, unit) = WeekStat.split(text, unit: nil)
        return WeekStat(text: value, unit: unit)
    }

    private var spoken: String {
        [session.timeText, session.lengthText, session.tssText, session.hard ? String(localized: "Hard") : nil]
            .compactMap(\.self).filter { !$0.isEmpty }.joined(separator: ", ")
    }
}
