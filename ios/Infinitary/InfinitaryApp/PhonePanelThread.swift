import InfinitaryKit
import Observation
import SwiftUI

/// The phone's native view owns its mount; panel code can only offer a row after a gesture.
@MainActor @Observable final class PhonePanelThread {
    private let session: ReadOnlySession
    private let panel: String
    private let view: String
    private let card: String
    private(set) var mount: String?
    private var generation = 0
    private var refreshGeneration = 0
    private var listener: UUID?
    private var resyncListener: UUID?
    private(set) var proposal: PhoneJSON?
    private(set) var binding: String?
    private(set) var anchor: String?
    private(set) var lifecycle: String?
    private(set) var taskTitle: String?
    private(set) var anchorTitle: String?
    private(set) var messages: [PhoneJSON] = []
    private(set) var refusal: String?
    private(set) var revealUnavailable = false
    private(set) var otherDraft = false
    private(set) var selectedRow: PhoneJSON?
    private(set) var pending = false
    private(set) var switchBlocked: (first: String, second: String)?
    private(set) var receipt: String?
    private(set) var messageID: Double?
    private var request: String?

    init(session: ReadOnlySession, panel: String, view: String, card: String) {
        self.session = session; self.panel = panel; self.view = view; self.card = card
    }

    private func target(_ mount: String) -> [String: PhoneJSON] {
        ["panel": .string(panel), "view": .string(view), "mount": .string(mount)]
    }

    func open() async {
        guard mount == nil else { return }
        generation += 1
        let requested = generation
        do {
            let answer = try await session.panelThreadAsk(.open, .object([
                "panel": .string(panel), "view": .string(view), "card": .string(card)
            ]))
            guard let opened = answer["mount"].text else { refusal = answer["refusal"].text; return }
            guard generation == requested else {
                _ = try? await session.panelThreadAsk(.close, .string(opened))
                return
            }
            mount = opened
            listener = session.hearPanelThreads { [weak self] value in
                guard let self, value["panel"].text == self.panel, value["view"].text == self.view else { return }
                Task { await self.refresh() }
            }
            resyncListener = session.hearReads(push: { _, _ in }, resync: { [weak self] in
                guard let self else { return }
                Task {
                    let expected = self.generation + 1
                    await self.close()
                    if self.generation == expected { await self.open() }
                }
            })
            await refresh()
        } catch { refusal = error.localizedDescription }
    }

    func close() async {
        generation += 1
        if let listener { session.stopHearingPanelThreads(listener); self.listener = nil }
        if let resyncListener { session.stopHearingReads(resyncListener); self.resyncListener = nil }
        guard let old = mount else { return }
        mount = nil; proposal = nil
        _ = try? await session.panelThreadAsk(.close, .string(old))
    }

    func refresh() async {
        guard let mount else { return }
        refreshGeneration += 1
        let requested = refreshGeneration
        do {
            let targetRequest = PhoneJSON.object(target(mount))
            let proposed = try await session.panelThreadAsk(.proposal, targetRequest)
            let current = try await session.panelThreadAsk(.read, targetRequest)
            guard self.mount == mount, refreshGeneration == requested else { return }
            proposal = proposed["proposal"]["id"].text == nil ? nil : proposed["proposal"]
            refusal = proposed["refusal"].text ?? current["refusal"].text
            if let proposal {
                let id = proposal["task"].text ?? ""
                taskTitle = try? await session.readDetail(id).title
                anchorTitle = session.cards.first { $0.id == proposal["card"].text }?.title
            }
            let nextBinding = current["bindingId"].text
            if binding != nextBinding {
                request = nil; receipt = nil; messageID = nil; selectedRow = nil
            }
            binding = nextBinding
            anchor = current["thread"]["cardId"].text
            messages = current["thread"]["messages"].list
            if let anchor {
                lifecycle = session.cards.first { $0.id == anchor }?.lifecycleID
                let note = session.cardDrafts.notes[anchor]?.first { $0["kind"].text == "panel-row" }
                if let note, note["panelRowSource"]["panel"].text == panel,
                   note["panelRowSource"]["view"].text == view {
                    selectedRow = note["row"]
                    if let id = note["panelDelivery"]["requestId"].text,
                       note["panelDelivery"]["bindingId"].text == binding {
                        request = id
                    }
                } else if !pending { selectedRow = nil }
            }
            if let id = request, let binding {
                var fields = target(mount); fields["bindingId"] = .string(binding); fields["requestId"] = .string(id)
                let status = try await session.panelThreadAsk(.status, .object(fields))
                if let state = status["delivery"]["state"].text {
                    receipt = state
                    messageID = status["delivery"]["messageId"].numeric
                }
            }
        } catch { refusal = error.localizedDescription }
    }

    func confirm() async {
        guard let mount, let proposal, let id = proposal["id"].text else { return }
        var fields = target(mount); fields["proposalId"] = .string(id)
        do {
            let result = try await session.panelThreadAsk(.confirm, .object(fields))
            if !result["ok"].flag { refusal = result["reason"].text }
            await refresh()
        } catch { refusal = error.localizedDescription }
    }

    func cancel() async {
        guard let mount, let proposal, let id = proposal["id"].text else { return }
        var fields = target(mount); fields["proposalId"] = .string(id)
        do { _ = try await session.panelThreadAsk(.cancel, .object(fields)); await refresh() }
        catch { refusal = error.localizedDescription }
    }

    func disconnect() async {
        guard let mount, let binding else { return }
        var fields = target(mount); fields["bindingId"] = .string(binding)
        do { _ = try await session.panelThreadAsk(.revoke, .object(fields)); await refresh() }
        catch { refusal = error.localizedDescription }
    }

    func send() async {
        guard let mount, let binding, let anchor, lifecycle != nil, let row = selectedRow, !pending,
              let notes = session.cardDrafts.notes[anchor], notes.count == 1, let existing = notes.first,
              existing["panelRowSource"]["panel"].text == panel, existing["panelRowSource"]["view"].text == view,
              existing["row"] == row else { return }
        let words = session.cardDrafts.words[anchor] ?? ""
        guard !words.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty, words.utf16.count <= PhoneLimits.reply else { return }
        pending = true
        let id = UUID().uuidString
        request = id
        let marker: PhoneJSON = .object(["requestId": .string(id), "bindingId": .string(binding),
                                         "panel": .string(panel), "view": .string(view)])
        let note: PhoneJSON = .object(["start": .number(0), "key": .string("panel-row:\(row["id"].text ?? "")"),
                                      "kind": .string("panel-row"), "excerpt": row["label"], "comment": .string(""),
                                      "line": .number(1), "row": row, "panelRowSource": .object(["panel": .string(panel), "view": .string(view)]), "panelDelivery": marker])
        session.cardDrafts.note(anchor, notes: [note])
        guard await session.cardDrafts.waitForPanelDraft(anchor, words: words, notes: [note]) else {
            receipt = "unknown"; pending = false; return
        }
        var fields = target(mount)
        fields["bindingId"] = .string(binding); fields["requestId"] = .string(id)
        fields["row"] = row; fields["words"] = .string(words)
        do {
            let answer = try await session.panelThreadAsk(.send, .object(fields))
            if answer["ok"].flag {
                receipt = answer["delivery"]["state"].text
                messageID = answer["delivery"]["messageId"].numeric
                selectedRow = nil
                await refresh()
            } else {
                receipt = "refused"; refusal = answer["reason"].text
            }
        } catch { receipt = "unknown" }
        pending = false
    }

    func recover() async {
        guard let mount, let binding, let request, !pending else { return }
        pending = true
        var fields = target(mount); fields["bindingId"] = .string(binding); fields["requestId"] = .string(request)
        do {
            let answer = try await session.panelThreadAsk(.release, .object(fields))
            if answer["released"].flag { receipt = nil; self.request = nil }
            else {
                receipt = answer["delivery"]["state"].text ?? "unknown"
                messageID = answer["delivery"]["messageId"].numeric
            }
        } catch { receipt = "unknown" }
        pending = false
        await refresh()
    }

    func reportReveal(_ result: CardWebHost.NoteReveal) {
        revealUnavailable = result == .unavailable
    }

    func select(_ row: PhoneJSON) -> Bool {
        guard mount != nil, binding != nil, proposal == nil, receipt != "unknown", receipt != "refused",
              let id = row["id"].text, !id.isEmpty, id.utf16.count <= 240,
              let label = row["label"].text, !label.isEmpty, label.utf16.count <= 240,
              let snapshot = row["snapshot"].text, snapshot.utf16.count <= 2_000 else { return false }
        if let anchor, ((selectedRow == nil && !(session.cardDrafts.words[anchor] ?? "").isEmpty)
            || (session.cardDrafts.notes[anchor] ?? []).contains(where: {
                $0["kind"].text != "panel-row" || $0["panelRowSource"]["panel"].text != panel ||
                $0["panelRowSource"]["view"].text != view || $0["panelDelivery"]["requestId"].text != nil
            })) {
            otherDraft = true
            return false
        }
        if let selectedRow, selectedRow["id"].text != id,
           pending || (anchor.map { !(session.cardDrafts.words[$0] ?? "").isEmpty } ?? false) {
            switchBlocked = (selectedRow["label"].text ?? "", label)
            return false
        }
        if let selectedRow, selectedRow["id"].text == id,
           pending || (anchor.map { !(session.cardDrafts.words[$0] ?? "").isEmpty } ?? false) {
            otherDraft = false; switchBlocked = nil
            return true
        }
        otherDraft = false
        switchBlocked = nil
        let selected: PhoneJSON = .object(["id": .string(id), "label": .string(label), "snapshot": .string(snapshot)])
        selectedRow = selected
        if let anchor {
            session.cardDrafts.note(anchor, notes: [.object([
                "start": .number(0), "key": .string("panel-row:\(id)"), "kind": .string("panel-row"),
                "excerpt": .string(label), "comment": .string(""), "line": .number(1), "row": selected,
                "panelRowSource": .object(["panel": .string(panel), "view": .string(view)])
            ])])
        }
        return true
    }
}
