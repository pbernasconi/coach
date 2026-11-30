import Foundation

/// Where a screen link opens: its tab, and the route over the tab's root (nil: the root alone). `planner` opens the
/// planning screen over the Week tab: on that week, or the coach's default week when its week is nil.
nonisolated struct ScreenDestination: Equatable, Sendable {
    var tab: AppTab
    var route: AppRoute?
    var planner: PlannerLink? = nil
}

/// The planning screen a link asked for: `week` is a Monday's `YYYY-MM-DD`, nil for the coach's default week.
nonisolated struct PlannerLink: Equatable, Sendable {
    var week: String?
}

/// Opens a screen link's destination. `TabSwitcher` is the live one; tests record what was opened.
@MainActor
protocol ScreenLinkOpening: AnyObject {
    func open(_ destination: ScreenDestination)
}

extension AppLink {
    /// The tab and screen of a screen link (lift/PUSH.md, "Links"); nil for the links that open a flow instead.
    var destination: ScreenDestination? {
        switch self {
        case .session(let id): ScreenDestination(tab: .lift, route: .liftSession(id))
        case .activity(let id): ScreenDestination(tab: .week, route: .activity(id))
        case .weighIn(let day): ScreenDestination(tab: .today, route: .weighIn(day))
        case .today: ScreenDestination(tab: .today, route: nil)
        case .week: ScreenDestination(tab: .week, route: nil)
        case .plan(let id): ScreenDestination(tab: .week, route: .plannedWorkout(id))
        case .coach: ScreenDestination(tab: .coach, route: nil)
        case .planner(let week): ScreenDestination(tab: .week, route: nil, planner: PlannerLink(week: week))
        case .importNote, .templates, .syncCode: nil
        }
    }
}
