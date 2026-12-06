import Foundation
import Testing
@testable import InfinitaryKit

@MainActor struct PhonePanelDraftTests {
    @Test func approvedPanelSendWaitsForItsExactMarkedDraft() async {
        let note: PhoneJSON = .object([
            "start": .number(0), "key": .string("panel-row:book-17"), "kind": .string("panel-row"),
            "excerpt": .string("The Left Hand of Darkness"), "comment": .string(""), "line": .number(1),
            "row": .object(["id": .string("book-17"), "label": .string("The Left Hand of Darkness"),
                            "snapshot": .string("Paperback")]),
            "panelRowSource": .object(["panel": .string("reading-list"), "view": .string("reader")]),
            "panelDelivery": .object(["requestId": .string("request-1"), "bindingId": .string("binding-1")])
        ])
        var changes: [PhoneJSON] = []
        let drafts = PhoneCardDrafts(send: { card, change in
            changes.append(change)
            return .object(["draft": .object([
                "cardId": .string(card), "lifecycle": .string("opening-1"), "revision": .number(1),
                "answers": .array([]), "words": change["words"], "notes": change["notes"]
            ])])
        }, canSend: { true })
        let card = PhoneCard(trusted: .object(["id": .string("reader-anchor"), "lifecycleId": .string("opening-1"),
                                               "title": .string("Reading questions"), "author": .string("crewmate"),
                                               "body": .string("<p>Questions</p>"), "actions": .array([])]))
        drafts.cards([card]); drafts.welcome([])
        drafts.type("reader-anchor", words: "Which edition is this?")
        drafts.note("reader-anchor", notes: [note])
        let saved = await drafts.waitForPanelDraft("reader-anchor", words: "Which edition is this?", notes: [note])
        #expect(saved)
        #expect(changes.count == 1)
        #expect(changes.first?["since"] == .number(0))
        #expect(changes.first?["words"] == .string("Which edition is this?"))
        #expect(changes.first?["notes"] == .array([note]))
    }
}
