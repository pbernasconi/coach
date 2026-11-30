import KoboComponents
import KoboPatterns
import SwiftUI

/// Owns the ViewModel; renders Content; starts reads (SCR-2, SCR-4). Shows the ViewModel's toasts through Kobo's
/// `ToastCenter`, whose Undo action goes back through `send`. Plan a week opens the planner full screen (the coach's
/// default week, the nearest unplanned; it has a week picker), made by `makePlanner`; `opensPlanner` opens it at launch
/// (`-open planner` in the demo, for screenshots); `plannerRequest` opens it from a link or the weekend nudge.
struct WeekScreen: View {
    @State private var viewModel: WeekViewModel
    @State private var toasts = ToastCenter()
    /// The week a link asked the planner to open on; nil for the coach's default.
    @State private var plannerWeek: String?
    @State private var shownPlannerRequest = 0
    let makePlanner: (String?) -> WeekPlannerViewModel
    let plannerRequest: PlannerOpenRequest?
    let opensPlanner: Bool

    init(
        viewModel: @autoclosure @escaping () -> WeekViewModel,
        makePlanner: @escaping (String?) -> WeekPlannerViewModel,
        plannerRequest: PlannerOpenRequest? = nil,
        opensPlanner: Bool = false
    ) {
        _viewModel = State(wrappedValue: viewModel())
        self.makePlanner = makePlanner
        self.plannerRequest = plannerRequest
        self.opensPlanner = opensPlanner
    }

    var body: some View {
        WeekContent(state: viewModel.state, send: { viewModel.send($0) })
            .task {
                if opensPlanner { viewModel.send(.planWeekTapped) }
                await viewModel.run()
            }
            .appRefreshable { await viewModel.send(.refreshPulled)?.value }
            .onChange(of: viewModel.state.toast) { _, toast in show(toast) }
            .onChange(of: plannerRequest, initial: true) { _, request in openPlanner(request) }
            .toastHost(toasts)
            .koboModalPage(
                isPresented: .action(viewModel.state.destination == .planner) { isOn in
                    if !isOn {
                        plannerWeek = nil
                        viewModel.send(.plannerClosed(accepted: nil))
                    }
                }
            ) {
                WeekPlannerScreen(viewModel: makePlanner(plannerWeek)) { note in
                    plannerWeek = nil
                    viewModel.send(.plannerClosed(accepted: note))
                }
            }
    }

    /// A link's planner, once per request. One already open stays as it is.
    private func openPlanner(_ request: PlannerOpenRequest?) {
        guard let request, request.serial != shownPlannerRequest else { return }
        shownPlannerRequest = request.serial
        guard viewModel.state.destination != .planner else { return }
        plannerWeek = request.week
        viewModel.send(.planWeekTapped)
    }

    private func show(_ toast: WeekToast?) {
        guard let toast else { return }
        let viewModel = viewModel
        let undo = toast.undo.map { change in
            Toast.Action("Undo") {
                switch change {
                case .reschedule(let undo): viewModel.send(.undoTapped(undo))
                case .template(let undo): viewModel.send(.templateUndoTapped(undo))
                case .planMove(let id, let day): viewModel.send(.planMoveUndoTapped(id, to: day))
                }
            }
        }
        toasts.show(Toast(verbatim: toast.message, action: undo))
    }
}
