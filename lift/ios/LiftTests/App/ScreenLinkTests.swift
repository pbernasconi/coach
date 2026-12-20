import Foundation
import Testing

@testable import Lift

/// Screen links (lift/PUSH.md, "Links"): a notice's tap and a `lift://` URL open the same screen on the same tab.
@MainActor
@Suite struct ScreenLinkTests {
    let sessionID = "ca4f651b-98c7-4765-83a9-07ab74435d69"

    func link(_ text: String) throws -> AppLink? {
        AppLink(url: try #require(URL(string: text)))
    }

    @Test func screenLinksParseAndRoundTrip() throws {
        let links: [(String, AppLink)] = [
            ("lift://session/CA4F651B-98C7-4765-83A9-07AB74435D69", .session(sessionID)),
            ("lift://activity/16234567890", .activity("16234567890")),
            ("lift://weigh-in/2026-10-22", .weighIn("2026-10-22")),
            ("lift://weigh-in/latest", .weighIn("latest")),
            ("lift://today", .today),
            ("lift://week", .week),
            ("lift://plan/42", .plan("42")),
            ("lift://coach", .coach),
            ("lift://planner", .planner(week: nil)),
            ("lift://planner?week=2026-12-07", .planner(week: "2026-12-07")),
        ]
        for (text, expected) in links {
            let parsed = try link(text)
            #expect(parsed == expected)
            #expect(parsed?.url.flatMap(AppLink.init(url:)) == expected)
        }
    }

    @Test(arguments: [
        "lift://session/not-an-id", "lift://session", "lift://activity/12a", "lift://activity/",
        "lift://weigh-in/2026-1-22", "lift://weigh-in/yesterday", "lift://today/extra", "lift://week/extra", "lift://plan/", "lift://plan/4a",
        "lift://planner/extra", "https://example.com/today",
    ])
    func malformedScreenLinksNameNothing(text: String) throws {
        #expect(try link(text) == nil)
    }

    @Test func eachScreenLinkOpensOnItsTab() {
        #expect(AppLink.session(sessionID).destination == ScreenDestination(tab: .lift, route: .liftSession(sessionID)))
        #expect(AppLink.activity("1").destination == ScreenDestination(tab: .week, route: .activity("1")))
        #expect(AppLink.weighIn("latest").destination == ScreenDestination(tab: .today, route: .weighIn("latest")))
        #expect(AppLink.today.destination == ScreenDestination(tab: .today, route: nil))
        #expect(AppLink.coach.destination == ScreenDestination(tab: .coach, route: nil))
        #expect(AppLink.week.destination == ScreenDestination(tab: .week, route: nil))
        #expect(AppLink.plan("42").destination == ScreenDestination(tab: .week, route: .plannedWorkout("42")))
        #expect(AppLink.syncCode("A").destination == nil)
        #expect(
            AppLink.planner(week: "2026-12-07").destination
                == ScreenDestination(tab: .week, route: nil, planner: PlannerLink(week: "2026-12-07")))
    }

    @Test func aBadPlannerWeekFallsBackToTheDefault() throws {
        #expect(try link("lift://planner?week=next") == .planner(week: nil))
    }

    @Test func openingThePlannerAsksTheWeekTabOncePerLink() {
        let tabs = TabSwitcher(selected: .today)
        tabs.open(ScreenDestination(tab: .week, route: nil, planner: PlannerLink(week: "2026-12-07")))
        #expect(tabs.selected == .week)
        let first = tabs.plannerRequest
        #expect(first?.week == "2026-12-07")
        tabs.open(ScreenDestination(tab: .week, route: nil, planner: PlannerLink(week: nil)))
        #expect(tabs.plannerRequest?.serial != first?.serial)
        let second = tabs.plannerRequest
        #expect(second?.week == nil)
        tabs.open(ScreenDestination(tab: .today, route: nil))
        #expect(tabs.plannerRequest == second)  // other links leave the last request as it was
    }

    @Test func theRouterOpensScreenLinks() throws {
        let screens = RecordingScreenLinks()
        let router = IncomingNoteRouter(
            inbox: InMemoryNoteInbox(),
            importFlow: RecordingImportTextPresenter(),
            templateLinks: RecordingTemplateLinkFlow(),
            screens: screens
        )
        #expect(router.open(try #require(URL(string: "lift://weigh-in/2026-10-22"))))
        #expect(screens.opened == [ScreenDestination(tab: .today, route: .weighIn("2026-10-22"))])
        let withoutScreens = IncomingNoteRouter(
            inbox: InMemoryNoteInbox(),
            importFlow: RecordingImportTextPresenter(),
            templateLinks: RecordingTemplateLinkFlow()
        )
        #expect(!withoutScreens.open(try #require(URL(string: "lift://today"))))
    }

    @Test func openingADestinationSelectsItsTabAndAsksForTheRoute() {
        let tabs = TabSwitcher(selected: .settings)
        tabs.open(ScreenDestination(tab: .lift, route: .liftSession(sessionID)))
        #expect(tabs.selected == .lift)
        let first = tabs.routeRequests[.lift]
        #expect(first?.route == .liftSession(sessionID))
        tabs.open(ScreenDestination(tab: .lift, route: .liftSession(sessionID)))
        #expect(tabs.routeRequests[.lift]?.serial != first?.serial)  // the same link twice opens it twice
        tabs.open(ScreenDestination(tab: .today, route: nil))
        #expect(tabs.selected == .today)
        #expect(tabs.routeRequests[.today]?.route == nil)
        #expect(tabs.rootRequests.isEmpty)
    }
}
