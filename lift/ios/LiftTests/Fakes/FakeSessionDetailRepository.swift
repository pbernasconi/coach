import Foundation
import LiftCore
import LiftStore
import LiftTesting
import Synchronization

/// A `SessionRepository` whose `observeSession` yields the given values, then finishes, so `await vm.run()`
/// returns. Records each requested id. Day ranges yield nothing. The Workout screen's writes (notes, remove, restore
/// and reorder exercises, finish, start, pause, resume, a new start time, rename, discard, the reset to planned and their undo) are recorded, then throw `writeError` when one is
/// given; the others are not used by the Workout screen and throw.
nonisolated final class FakeSessionDetailRepository: SessionRepository {
    enum Call: Equatable, Sendable {
        case saveNote(UUID, String?)
        case saveWarmUpNote(UUID, String?)
        case saveExerciseNote(UUID, String?)
        case removeExercise(UUID)
        case restoreExercise(UUID)
        case reorder(UUID, [UUID])
        case finish(UUID)
        case start(UUID)
        case changeTime(UUID, SessionTimeChange)
        case rename(UUID, String)
        case reschedule(UUID, RescheduleAction)
        case undo(RescheduleUndo)
        case resetToPlanned(UUID, LocalDay)
        case undoReset(SessionReset)
    }

    private let emissions: [SessionDetail?]
    private let writeError: AppError?
    private let requests = Mutex<[UUID]>([])
    private let recorded = Mutex<[Call]>([])

    init(emissions: [SessionDetail?], writeError: AppError? = nil) {
        self.emissions = emissions
        self.writeError = writeError
    }

    /// The Workout screen's writes, in order, including ones that threw.
    var calls: [Call] { recorded.withLock { $0 } }

    /// Every id passed to `observeSession`, in order.
    var requestedIDs: [UUID] { requests.withLock { $0 } }

    func observeSession(id: UUID) -> AsyncStream<SessionDetail?> {
        requests.withLock { $0.append(id) }
        let emissions = emissions
        return AsyncStream { continuation in
            for value in emissions {
                continuation.yield(value)
            }
            continuation.finish()
        }
    }

    func observeSessions(from _: LocalDay, through _: LocalDay) -> AsyncStream<[SessionDetail]> {
        AsyncStream { $0.finish() }
    }

    func createSession(on _: LocalDay, title _: String, unit _: WeightUnit, templateID _: UUID?) async throws
        -> SessionRecord
    {
        throw AppError(.unknown, detail: "not used")
    }

    func addExercise(_: ExerciseSlot, to _: UUID) async throws -> SessionExerciseRecord {
        throw AppError(.unknown, detail: "not used")
    }

    func saveNote(sessionID: UUID, note: String?) async throws -> SessionRecord {
        try record(.saveNote(sessionID, note))
        guard let session = emissions.compactMap(\.self).last(where: { $0.id == sessionID })?.session else {
            throw AppError(.notFound)
        }
        return session
    }

    func saveWarmUpNote(sessionID: UUID, note: String?) async throws -> SessionRecord {
        try record(.saveWarmUpNote(sessionID, note))
        guard let session = emissions.compactMap(\.self).last(where: { $0.id == sessionID })?.session else {
            throw AppError(.notFound)
        }
        return session
    }

    /// Sessions whose warm-up was asked for, kept apart from `calls`: the Workout screen asks for it as it loads.
    var warmUpsPlanned: [UUID] { plannedWarmUps.withLock { $0 } }
    private let plannedWarmUps = Mutex<[UUID]>([])

    func planWarmUp(sessionID: UUID, gym _: GymSetup) async throws {
        plannedWarmUps.withLock { $0.append(sessionID) }
    }

    func saveExerciseNote(id: UUID, note: String?) async throws -> SessionExerciseRecord {
        try record(.saveExerciseNote(id, note))
        let items = emissions.compactMap(\.self).flatMap(\.items)
        guard let exercise = items.last(where: { $0.id == id })?.exercise else { throw AppError(.notFound) }
        return exercise
    }

    func removeExercise(id: UUID) async throws { try record(.removeExercise(id)) }
    func restoreExercise(id: UUID) async throws { try record(.restoreExercise(id)) }
    func reorderExercises(in sessionID: UUID, ids: [UUID]) async throws { try record(.reorder(sessionID, ids)) }

    func finish(sessionID: UUID) async throws -> SessionRecord {
        try record(.finish(sessionID))
        guard var session = emissions.compactMap(\.self).last(where: { $0.id == sessionID })?.session else {
            throw AppError(.notFound)
        }
        session.finishedAt = ManualNow.start
        return session
    }

    func start(sessionID: UUID) async throws -> SessionRecord {
        try record(.start(sessionID))
        guard var session = emissions.compactMap(\.self).last(where: { $0.id == sessionID })?.session else {
            throw AppError(.notFound)
        }
        session.startedAt = session.startedAt ?? ManualNow.start
        return session
    }

    func changeTime(sessionID: UUID, _ change: SessionTimeChange) async throws -> SessionRecord {
        try record(.changeTime(sessionID, change))
        return try latest(sessionID)
    }

    func rename(sessionID: UUID, title: String) async throws -> SessionRecord {
        try record(.rename(sessionID, title))
        var session = try latest(sessionID)
        session.title = title
        return session
    }

    private func latest(_ sessionID: UUID) throws -> SessionRecord {
        guard let session = emissions.compactMap(\.self).last(where: { $0.id == sessionID })?.session else {
            throw AppError(.notFound)
        }
        return session
    }

    func reschedule(_ sessionID: UUID, _ action: RescheduleAction) async throws -> RescheduleUndo {
        try record(.reschedule(sessionID, action))
        return RescheduleUndo(sessionID: sessionID, previousDay: Fixtures.monday)
    }

    func undo(_ change: RescheduleUndo) async throws { try record(.undo(change)) }

    func switchOpenSessions(to _: WeightUnit, from _: LocalDay, gym _: GymSetup) async throws -> Int {
        throw AppError(.unknown, detail: "not used")
    }

    /// Answers with the latest emitted session and its logged or skipped sets, as they were.
    func resetToPlanned(sessionID: UUID, on day: LocalDay) async throws -> SessionReset {
        try record(.resetToPlanned(sessionID, day))
        guard let detail = emissions.compactMap(\.self).last(where: { $0.id == sessionID }) else {
            throw AppError(.notFound)
        }
        let sets = detail.items.flatMap(\.sets).filter { $0.status != .planned }
        return SessionReset(session: detail.session, sets: sets)
    }

    func undoReset(_ reset: SessionReset) async throws { try record(.undoReset(reset)) }

    private func record(_ call: Call) throws {
        recorded.withLock { $0.append(call) }
        if let writeError { throw writeError }
    }

    func createImportedSession(_: Session) async throws -> SessionRecord {
        throw AppError(.unknown, detail: "not used")
    }
}
