import InfinitaryKit
import SwiftUI

struct PhonePanelDraftRecovery: View {
    let cardID: String
    let session: ReadOnlySession
    @State private var working = false
    @State private var status: String?

    private var request: String? {
        session.cardDrafts.notes[cardID]?.compactMap { $0["panelDelivery"]["requestId"].text }.first
    }

    var body: some View {
        if let request {
            VStack(alignment: .leading, spacing: PhoneTheme.space2) {
                Text(status ?? PhoneMessages.panelThreadUnknown()).font(PhoneFont.caption)
                Button(PhoneMessages.panelThreadRecover()) {
                    working = true
                    Task {
                        do {
                            let result = try await session.panelThreadAsk(.recoverDraft, .object([
                                "cardId": .string(cardID), "requestId": .string(request)
                            ]))
                            switch result["delivery"]["state"].text {
                            case "queued": status = PhoneMessages.panelThreadQueued()
                            case "delivered": status = PhoneMessages.panelThreadDelivered()
                            case "refused": status = PhoneMessages.panelThreadRefused()
                            default: status = result["released"].flag ? nil : PhoneMessages.panelThreadUnknown()
                            }
                        } catch { status = PhoneMessages.panelThreadUnknown() }
                        working = false
                    }
                }.buttonStyle(PhoneChoiceStyle(.secondary)).disabled(working)
            }
        }
    }
}
