import Foundation
import LiftCore
import LiftStore
import Observation

@Observable
final class WorkoutViewModel {
    private(set) var state = WorkoutState()

    let sessionID: UUID
    private let sessions: any SessionRepository
    let sets: any SetRepository
    private let router: any Navigating
    private let clock: any Clock<Duration>
    /// The rest's wall-clock end and its Live Activity.
    private let restActivity: RestActivitySession
    /// The catalog, for exercise thumbnails.
    private let catalog: any ExerciseCatalogProviding
    /// Each library exercise's sets last time, read once when the session first loads.
    private let previousSets: PreviousSetsLoader
    /// The gym's bars and plates, for plates per side, warm-ups and the weight step; read each time the session shows.
    let gym: any GymPreference
    /// The defaults for every workout (Workout settings): rest after each set, its length, alerts, the screen.
    private let preferences: any WorkoutPreferenceStore
    private let days: DayCalendar
    let now: @Sendable () -> Date  // today, and when a rest ran out
    /// The workout timeline: every moment of the workout with its time (`WorkoutViewModel+Timeline`).
    let events: any WorkoutEventRepository
    /// The latest session from the store; the source for the editor, Add set and rest times.
    @ObservationIgnored private(set) var detail: SessionDetail?
    /// Add, move and remove exercises, finish, discard and Save as template (`WorkoutViewModel+Session`).
    let edits: WorkoutSessionEdits
    @ObservationIgnored var isEditingSession = false
    /// Set by Discard: the page keeps showing the session while it closes, instead of "Workout not found".
    @ObservationIgnored var hasDiscarded = false
    /// Set by Start on a workout planned for a later day: the day it was planned for and today, where Start moved it.
    /// Discard then puts it back on the planned day as planned (the plan follows), instead of removing it.
    @ObservationIgnored var startMove: (planned: LocalDay, today: LocalDay)?
    /// Set by that Discard: what its Undo needs to bring the workout back to today as it was.
    @ObservationIgnored var discardReset: SessionReset?
    /// Sets with a log, unlog or skip on the way, so a double tap writes once.
    @ObservationIgnored private var inFlight: Set<UUID> = []
    @ObservationIgnored private var serial = 0
    /// The latest timeline write; each waits for the one before, so moments are stored in order.
    @ObservationIgnored var recording: Task<Void, Never>?
    /// The warm-up was asked for once while this screen is open (`planWarmUpIfNeeded`).
    @ObservationIgnored private var hasPlannedWarmUp = false

    /// Protocols only, no defaults, no work (SCR-3).
    init(
        sessionID: UUID,
        sessions: any SessionRepository,
        sets: any SetRepository,
        templates: any TemplateRepository,
        router: any Navigating,
        clock: any Clock<Duration>,
        restActivity: any RestActivityController,
        catalog: any ExerciseCatalogProviding,
        history: any ExerciseHistoryRepository,
        health: any WorkoutHealthRecording,
        gym: any GymPreference,
        preferences: any WorkoutPreferenceStore,
        events: any WorkoutEventRepository,
        now: @escaping @Sendable () -> Date,
        calendar: Calendar
    ) {
        self.sessionID = sessionID
        self.events = events
        self.sessions = sessions
        self.sets = sets
        self.router = router
        self.edits = WorkoutSessionEdits(
            sessionID: sessionID,
            sessions: sessions,
            templates: templates,
            router: router,
            health: health
        )
        self.clock = clock
        self.restActivity = RestActivitySession(controller: restActivity, now: now)
        self.catalog = catalog
        self.previousSets = PreviousSetsLoader(history: history)
        self.gym = gym
        self.preferences = preferences
        self.days = DayCalendar(calendar: calendar)
        self.now = now
    }

    /// Observes the session (started by the Screen's `.task`, SCR-4); the first time, also each exercise's last sets.
    func run() async {
        var hasReadPrevious = false
        for await detail in sessions.observeSession(id: sessionID) {
            self.detail = detail
            guard let detail else {
                if !hasDiscarded {
                    state.workout = .empty
                    state.editor = nil
                }
                continue
            }
            show(detail)
            await planWarmUpIfNeeded(detail)
            if !hasReadPrevious {
                hasReadPrevious = true
                state.previous = await previousSets.load(for: detail)
                show(detail)
            }
        }
    }

    private func show(_ detail: SessionDetail) {
        let today = days.day(of: now())
        state.preferences = preferences.preferences
        state.workout = .loaded(
            WorkoutOverview(detail: detail, days: days, previous: state.previous, gym: gym.setup, today: today)
        )
        state.adoptRest(restActivity.follow(workout: detail.id, restingAfter: state.rest?.setID), at: now())
    }

    /// Counts the rest down once a second on the injected clock; the Screen restarts it for each new rest. Each tick
    /// follows the Live Activity (the wall clock, and its +30s and Skip from the background). Zero ends the rest.
    func runRestTimer() async {
        while let rest = state.rest {
            do {
                try await clock.sleep(for: .seconds(1))
            } catch {
                return
            }
            guard let current = state.rest, current.run == rest.run else { return }
            state.rest = restActivity.tick(current)
            if state.rest == nil { finishRest(current) }
        }
    }

    @discardableResult
    func send(_ action: WorkoutAction) -> Task<Void, Never>? {
        recordMoment(for: action)
        return dispatch(action)
    }

    /// The write or screen change `action` asks for.
    private func dispatch(_ action: WorkoutAction) -> Task<Void, Never>? {
        switch action {
        case .setLogTapped(let id): toggleLog(id)
        case .setSkipTapped(let id): skip(id)
        case .setRemoveTapped(let id): remove(id)
        case .removeUndoTapped(let id): write { try await $0.restore(setID: id) }
        case .addSetTapped(let exerciseID): addSetFromOptions(exerciseID)
        default: sendLocal(action)
        }
    }

    /// The editor, the rest timer, "How to" and the options sheets; session writes go to `sendSession`.
    private func sendLocal(_ action: WorkoutAction) -> Task<Void, Never>? {
        switch action {
        case .setValuesTapped(let id): openEditor(id)
        case .editorWeightChanged, .editorRepsChanged, .editorApplyToLaterChanged, .editorNoteChanged,
            .editorDismissed:
            state.editor = state.editor?.applying(action)
        case .editorDoneTapped: return saveEditor()
        case .sessionNoteTapped, .exerciseNoteTapped: openNote(action)
        case .warmUpItemTapped(let index): return toggleWarmUp(index)
        case .warmUpHeaderTapped: state.isWarmUpOpen.toggle()
        case .warmUpHowToTapped(let catalogID): router.open(.catalogExercise(catalogID))
        case .noteTextChanged, .noteDismissed: state.noteEditor = state.noteEditor?.applying(action)
        case .noteDoneTapped:
            defer { state.noteEditor = nil }
            return state.noteEditor.flatMap(saveNote)
        case .restExtendTapped: extendRest()
        case .restSkipTapped: skipRest()
        case .restReadyDismissed: state.ready = nil
        case .howToTapped(let exerciseID, let note):
            router.open(note.map { .exerciseInWorkout(exerciseID, note: $0) } ?? .exercise(exerciseID))
        case .thumbnailNeeded(let catalogID): return loadThumbnail(catalogID)
        case .workoutOptionsTapped, .exerciseOptionsTapped, .optionsDismissed: state.options = options(for: action)
        case .reorderTapped, .settingsTapped, .reorderMoved, .reorderDismissed, .settingsTitleChanged, .settingsDismissed:
            state.applyMenu(action, preferences: preferences.preferences, now: now())
        case .reorderDoneTapped, .settingsDoneTapped:
            defer { state.applyMenu(action, preferences: preferences.preferences, now: now()) }  // closes the sheet
            return sendSession(action)
        case .settingsStartChanged(let date):
            state.settings?.startedAt = date
            return changeStart(to: date)
        case .settingsPreferencesChanged(let changed):
            preferences.preferences = changed
            state.preferences = changed
            state.settings?.preferences = changed
        case .pauseTapped:
            state.options = nil
            if let rest = state.rest { record(.restSkipped, setID: rest.setID, seconds: rest.elapsed) }
            state.rest = nil  // a pause ends the rest, here and on the Lock Screen, with no "rest over" bar
            state.ready = nil
            restActivity.end()
            return sendSession(action)
        case .resumeTapped:
            state.options = nil
            return sendSession(action)
        case .finishTapped where state.plannedSetsLeft > 0:
            state.options = nil
            state.isConfirmingFinish = true  // sets are left: ask first
        case .finishConfirmed:
            state.isConfirmingFinish = false
            return sendSession(action)
        case .finishCancelled: state.isConfirmingFinish = false
        case .exerciseSwapTapped:
            state.options = nil  // the sheet closes as the picker opens
            return sendSession(action)
        case .exerciseStartTapped(let setID): state.startedExerciseSetID = setID
        default: return sendSession(action)
        }
        return nil
    }

    /// One tap logs a planned set; a logged or skipped set goes back to planned.
    private func toggleLog(_ id: UUID) -> Task<Void, Never>? {
        guard let detail, case (_, let set)? = detail.find(setID: id), !inFlight.contains(id) else { return nil }
        let isPlanned = set.status == .planned
        // Today now, not when the screen last drew: it may have stayed open past midnight.
        if isPlanned, detail.session.day > today, case .loaded(let workout) = state.workout, workout.startedAt == nil,
            !workout.isFinished
        {
            // A workout planned for a later day: a stray tap must not mark it done. Start moves it to today first.
            showToast(.plannedLater(day: workout.dayTitle))
            return nil
        }
        inFlight.insert(id)
        let restSeconds = detail.restSeconds(afterLogging: id, preferences: preferences.preferences)
        let activity = isPlanned ? state.restActivity(afterLogging: id) : nil
        return Task {
            defer { inFlight.remove(id) }
            do {
                if isPlanned {
                    await resumeIfPaused()  // logging a set while paused picks the workout up again
                    _ = try await sets.log(setID: id)
                    record(.setLogged, setID: id)
                    startRest(seconds: restSeconds, activity: activity, setID: id)
                    await startIfNeeded()
                } else {
                    _ = try await sets.unlog(setID: id)
                    record(.setUndone, setID: id)
                }
            } catch {
                showToast(.failed)
            }
        }
    }

    private func skip(_ id: UUID) -> Task<Void, Never>? {
        guard detail?.find(setID: id) != nil, !inFlight.contains(id) else { return nil }
        inFlight.insert(id)
        return Task {
            defer { inFlight.remove(id) }
            do {
                _ = try await sets.skip(setID: id)
            } catch {
                showToast(.failed)
            }
        }
    }

    private func remove(_ id: UUID) -> Task<Void, Never>? {
        guard detail?.find(setID: id) != nil else { return nil }
        if state.editor?.id == id { state.editor = nil }
        return write { sets in
            try await sets.remove(setID: id)
            self.showToast(.removed(setID: id))
        }
    }

    private func openEditor(_ id: UUID) {
        guard case (let item, let set)? = detail?.find(setID: id) else { return }
        state.noteEditor = nil
        state.editor = SetEditor(set: set, in: item, previous: state.previous, days: days, gym: gym.setup)
    }

    /// Done: closes the editor and saves it (`saveSetEditor`); it never logs the set (product rule).
    private func saveEditor() -> Task<Void, Never>? {
        guard let editor = state.editor else { return nil }
        state.editor = nil
        return saveSetEditor(editor)
    }

    /// The session's or one exercise's note editor; any other sheet closes first.
    /// "Add set" in the exercise's "…": the sheet closes and the set is added.
    private func addSetFromOptions(_ exerciseID: UUID) -> Task<Void, Never>? {
        state.options = nil
        return addSet(to: exerciseID)
    }

    private func openNote(_ action: WorkoutAction) {
        guard let detail, let editor = NoteEditor(opening: action, in: detail) else { return }
        state.editor = nil
        state.options = nil
        state.noteEditor = editor
    }

    private func loadThumbnail(_ catalogID: String) -> Task<Void, Never>? {
        guard state.thumbnails[catalogID] == nil else { return nil }
        state.thumbnails[catalogID] = .loading
        let catalog = catalog
        return Task { state.thumbnails[catalogID] = await catalog.image(.still, catalogID: catalogID) }
    }

    /// Today on the screen's calendar.
    var today: LocalDay { days.day(of: now()) }

    /// A workout of today that never had a warm-up (one made before warm-ups were planned, or on the web) gets one the
    /// first time it shows: warm-up sets before the working sets and the checklist. Once a set is logged it is left
    /// alone; the store checks that too. A failure is left alone: the workout works without it.
    private func planWarmUpIfNeeded(_ detail: SessionDetail) async {
        guard !hasPlannedWarmUp, detail.session.day == today, detail.session.finishedAt == nil,
            detail.session.warmUpNote == nil,
            !detail.items.contains(where: { $0.sets.contains { $0.kind == .warmUp || $0.status != .planned } })
        else { return }
        hasPlannedWarmUp = true
        try? await sessions.planWarmUp(sessionID: detail.id, gym: gym.setup)
    }

    /// Ticks or unticks one warm-up item and saves the checklist in the session's warm-up note.
    private func toggleWarmUp(_ index: Int) -> Task<Void, Never>? {
        guard let detail, let checklist = WarmUpChecklist(note: detail.session.warmUpNote) else { return nil }
        let toggled = checklist.toggling(index)
        if toggled.isComplete { state.isWarmUpOpen = false }  // the card folds once every item is ticked
        let sessions = sessions
        return Task {
            do {
                _ = try await sessions.saveWarmUpNote(sessionID: detail.id, note: toggled.note)
            } catch {
                showToast(.failed)
            }
        }
    }

    func showToast(_ kind: WorkoutToast.Kind) {
        serial += 1
        state.toast = WorkoutToast(serial: serial, kind: kind)
    }
}

extension WorkoutViewModel {
    /// A new rest from full for the set just ticked, even while another is running; also on the Lock Screen.
    private func startRest(seconds: Int, activity: RestActivityStart?, setID: UUID) {
        state.beginRest(seconds: seconds, setID: setID)
        if state.rest != nil { record(.restStarted, setID: setID, seconds: seconds) }
        if state.rest == nil { restActivity.end() } else { restActivity.start(seconds: seconds, activity: activity) }
    }

    /// +30s, on top of any time added on the Lock Screen meanwhile.
    private func extendRest() {
        guard let rest = state.rest, let next = restActivity.extend(by: RestTimer.extensionSeconds) else { return }
        state.rest = rest.extended(by: next.totalSeconds - rest.total)
        record(.restExtended, setID: rest.setID, seconds: next.totalSeconds - rest.total)
    }

    /// Skip here: the rest ends everywhere and the dock goes straight to the next set (or "Next exercise"), with no
    /// "Rest over" strip, since the rest did not run out.
    private func skipRest() {
        state.rest = nil
        state.ready = nil
        restActivity.end()
    }

    /// Zero, or Skip on the Lock Screen. At zero the countdown ends everywhere and the bar turns to "Rest over", counted
    /// from the rest's end, as on the Lock Screen, not from the tick that noticed it (ticks stop in the background, so
    /// that tick can come much later). A Skip there ends it as a Skip here does: no "Rest over", the rest did not run out.
    private func finishRest(_ rest: RestTimer) {
        // The tick found the rest gone outside the app: Skip on the Lock Screen (its button records that).
        guard let endsAt = restActivity.rest?.endsAt else {
            state.ready = nil
            return
        }
        let now = now()
        if endsAt <= now { record(.restEnded, setID: rest.setID, seconds: rest.total, at: endsAt) }
        state.readyNext(after: rest.setID, at: min(endsAt, now))
        restActivity.end()
    }
}
