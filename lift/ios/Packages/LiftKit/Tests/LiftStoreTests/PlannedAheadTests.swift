import Foundation
import LiftCore
import LiftStore
import LiftTesting
import Testing

/// Sessions planned weeks ahead: a planned session is training to come, so the load does not go down as after a break
/// (`SlotPlanner.daysOff`). Three squat sets of 5 at 100 kg were logged on `Fixtures.monday`, the store's today: the
/// next session plans 102.5 kg, a session after a break 90 kg.
@Suite struct PlannedAheadTests {
    private static func day(_ offset: Int) -> LocalDay { Fixtures.monday.adding(days: offset) }

    private func storeWithLoggedSquats() async throws -> TestStore {
        let store = try TestStore.make()
        _ = try await store.exercises.installLibrary()
        _ = try await store.loggedSquats(reps: [5, 5, 5], weight: .kg(100))
        return store
    }

    private func template(_ exercise: Exercise, _ store: TestStore) async throws -> UUID {
        let template = try await store.templates.createTemplate(name: exercise.name)
        var slot = try await store.templates.addExercise(exercise, to: template.id)
        slot.sets = 3
        slot.repRange = 5...5
        _ = try await store.templates.updateExercise(slot)
        return template.id
    }

    /// The load of the session's first working set, in kg.
    private func load(_ id: UUID, _ store: TestStore) async throws -> Double? {
        var stream = store.sessions.observeSession(id: id).makeAsyncIterator()
        let detail = try #require(await stream.next() ?? nil)
        return detail.items.first?.sets.first { $0.kind == .working }?.target.weight?.value
    }

    @Test func weeklySessionsPlannedAheadKeepTheLoad() async throws {
        let store = try await storeWithLoggedSquats()
        let squat = try await template(Fixtures.squat, store)
        var loads: [Double?] = []
        for week in 1...4 {
            let session = try await store.plans.createSession(from: squat, on: Self.day(7 * week), unit: .kg)
            loads.append(try await load(session.id, store))
        }
        #expect(loads == [102.5, 102.5, 102.5, 102.5])
    }

    @Test func aBreakBeforeTheFirstPlannedSessionLowersEverySessionAfterIt() async throws {
        let store = try await storeWithLoggedSquats()
        let squat = try await template(Fixtures.squat, store)
        let first = try await store.plans.createSession(from: squat, on: Self.day(21), unit: .kg)
        let second = try await store.plans.createSession(from: squat, on: Self.day(28), unit: .kg)
        #expect(try await load(first.id, store) == 90)
        #expect(try await load(second.id, store) == 90)
    }

    @Test func aMissedSessionIsStillABreak() async throws {
        let store = try await storeWithLoggedSquats()
        let squat = try await template(Fixtures.squat, store)
        _ = try await store.plans.createSession(from: squat, on: Self.day(7), unit: .kg)
        store.now.advance(seconds: 10 * 86_400)  // nothing was logged on day 7
        let session = try await store.plans.createSession(from: squat, on: Self.day(14), unit: .kg)
        #expect(try await load(session.id, store) == 90)
    }

    @Test func aSessionWithoutTheExerciseOrARemovedOneIsStillABreak() async throws {
        let store = try await storeWithLoggedSquats()
        let squat = try await template(Fixtures.squat, store)
        let bench = try await template(Fixtures.dumbbellBench, store)
        _ = try await store.plans.createSession(from: bench, on: Self.day(6), unit: .kg)
        let removed = try await store.plans.createSession(from: squat, on: Self.day(7), unit: .kg)
        _ = try await store.sessions.reschedule(removed.id, .remove)
        let session = try await store.plans.createSession(from: squat, on: Self.day(14), unit: .kg)
        #expect(try await load(session.id, store) == 90)
    }

    @Test func planningASessionAgainCountsTheOnesBeforeIt() async throws {
        let store = try await storeWithLoggedSquats()
        let squat = try await template(Fixtures.squat, store)
        let later = try await store.plans.createSession(from: squat, on: Self.day(14), unit: .kg)
        #expect(try await load(later.id, store) == 90)
        _ = try await store.plans.createSession(from: squat, on: Self.day(7), unit: .kg)
        _ = try await store.plans.changeTemplate(of: later.id, to: squat)
        #expect(try await load(later.id, store) == 102.5)
    }
}
