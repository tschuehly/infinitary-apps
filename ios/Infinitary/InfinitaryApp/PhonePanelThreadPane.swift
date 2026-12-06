import InfinitaryKit
import SwiftUI

struct PhonePanelThreadPane: View {
    let thread: PhonePanelThread
    let session: ReadOnlySession
    let reveal: (PhoneJSON) async -> CardWebHost.NoteReveal

    private var words: Binding<String> {
        Binding(get: { thread.anchor.flatMap { session.cardDrafts.words[$0] } ?? "" }, set: { value in
            if let anchor = thread.anchor { session.cardDrafts.type(anchor, words: value) }
        })
    }

    var body: some View {
        VStack(alignment: .leading, spacing: PhoneTheme.space2) {
            if thread.proposal != nil {
                if let task = thread.taskTitle, let card = thread.anchorTitle, thread.refusal == nil {
                    Text(PhoneMessages.panelThreadConfirm(card: card, task: task))
                    HStack {
                        Button(PhoneMessages.panelThreadConnect()) { Task { await thread.confirm() } }
                            .buttonStyle(PhoneChoiceStyle(.primary))
                        Button(PhoneMessages.integrationsConfirmNotNow()) { Task { await thread.cancel() } }
                            .buttonStyle(PhoneChoiceStyle(.secondary))
                    }
                } else { Text(PhoneMessages.panelThreadUnavailable()) }
            } else if let anchor = thread.anchor, thread.binding != nil {
                HStack {
                    Text(PhoneMessages.cardThreadLabel()).font(PhoneFont.micro).foregroundStyle(PhoneTheme.muted)
                    Spacer()
                    Button(PhoneMessages.panelThreadDisconnect()) { Task { await thread.disconnect() } }
                        .disabled(thread.pending || thread.receipt == "unknown")
                }
                ScrollView {
                    PhoneCardThread(messages: session.threads[anchor]?["messages"].list ?? thread.messages, working: false, onNote: reveal)
                        .frame(maxWidth: .infinity, alignment: .leading)
                }.frame(maxHeight: .infinity)
                if thread.otherDraft {
                    Text(PhoneMessages.panelThreadOtherDraft()).font(PhoneFont.caption).foregroundStyle(PhoneTheme.warning)
                }
                if thread.revealUnavailable {
                    Text(PhoneCardWords.unavailableNote).font(PhoneFont.caption).foregroundStyle(PhoneTheme.warning)
                }
                if let blocked = thread.switchBlocked {
                    Text(PhoneMessages.panelThreadSwitchBlocked(first: blocked.first, second: blocked.second))
                        .font(PhoneFont.caption).foregroundStyle(PhoneTheme.warning)
                }
                if let receipt = thread.receipt {
                    let answered = thread.messageID.map { id in
                        (session.threads[anchor]?["messages"].list ?? thread.messages).contains {
                            $0["who"].text == "crewmate" && $0["contributor"] == .null && $0["answersMessage"].numeric == id
                        }
                    } ?? false
                    Text(answered ? PhoneMessages.panelThreadAnswered() : receiptWords(receipt)).font(PhoneFont.caption).foregroundStyle(PhoneTheme.secondary)
                    if receipt == "unknown" || receipt == "refused" {
                        Button(PhoneMessages.panelThreadRecover()) { Task { await thread.recover() } }
                            .disabled(thread.pending)
                    }
                }
                if let row = thread.selectedRow {
                    Text(row["label"].text ?? "").font(PhoneFont.caption).foregroundStyle(PhoneTheme.text)
                    DisclosureGroup(PhoneMessages.panelThreadContext()) {
                        Text(row["snapshot"].text ?? "").textSelection(.enabled)
                    }
                    TextField(PhoneMessages.cardThreadLabel(), text: words, axis: .vertical)
                        .accessibilityIdentifier("panel-thread-reply")
                        .disabled(thread.pending || thread.receipt == "unknown" || thread.receipt == "refused")
                        .textFieldStyle(.roundedBorder)
                    if words.wrappedValue.utf16.count > PhoneLimits.reply {
                        Text(PhoneMessages.phoneCardsReplyTooLong(count: PhoneLimits.reply)).font(PhoneFont.caption).foregroundStyle(PhoneTheme.warning)
                    }
                    Button(PhoneMessages.cardNoteSend(count: 1)) { Task { await thread.send() } }
                        .accessibilityIdentifier("panel-thread-send")
                        .keyboardShortcut(.return, modifiers: .command)
                        .buttonStyle(PhoneChoiceStyle(.primary))
                        .disabled(thread.pending || words.wrappedValue.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                                  || words.wrappedValue.utf16.count > PhoneLimits.reply || thread.receipt == "unknown" || thread.receipt == "refused")
                }
            } else {
                Text(PhoneMessages.panelThreadUnavailable())
            }
        }
        .padding(PhoneTheme.space3)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .accessibilityIdentifier("panel-thread")
    }

    private func receiptWords(_ value: String) -> String {
        switch value {
        case "queued": PhoneMessages.panelThreadQueued()
        case "delivered": PhoneMessages.panelThreadDelivered()
        case "refused": PhoneMessages.panelThreadRefused()
        default: PhoneMessages.panelThreadUnknown()
        }
    }
}
