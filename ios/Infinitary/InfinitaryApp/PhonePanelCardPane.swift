import InfinitaryKit
import SwiftUI

/// INF-3830 piece 3: one of a panel's cards on Home, as the desktop draws one in its stack (`PanelCardView`): the card's
/// title, whose panel it is and a Hide, over the panel's own card view. Only the shown card runs a page; a card beside it
/// in the row is its surface and title until it shows.
struct PhonePanelCardPane: View {
    let entryID: String
    let model: PhonePanelsModel
    let shown: Bool
    let visible: Bool
    let row: PhoneCardRow
    @Environment(\.colorScheme) private var scheme
    @Environment(PhoneMessageContext.self) private var messageContext
    /// The page's height as drawn, which a card that fills gives its page.
    @State private var pageHeight: CGFloat = 0
    /// The card's surface as drawn, which the plain edges beside it take while it is the shown card.
    @State private var cardHeight: CGFloat = 0
    @State private var cardWidth: CGFloat = 0
    @State private var conversation: PhonePanelThread?
    @State private var showsThread = false
    @State private var revealReady: CheckedContinuation<Void, Never>?

    private var entry: PhonePanelCardEntry? { model.cards.entry(entryID) }
    private var host: PanelWebHost? { model.cardHosts[entryID] }

    var body: some View {
        VStack(spacing: 0) {
            if let entry {
                VStack(alignment: .leading, spacing: 0) {
                    head(entry)
                    if let conversation {
                        HStack {
                            Spacer()
                            Button(showsThread && cardWidth < 720 ? entry.title : PhoneMessages.cardThreadLabel()) {
                                showsThread.toggle()
                            }.buttonStyle(PhoneChoiceStyle(.secondary))
                        }.padding(.horizontal, PhoneTheme.space3)
                        HStack(spacing: 0) {
                            page(entry)
                                .frame(maxWidth: showsThread && cardWidth < 720 ? 0 : .infinity)
                                .opacity(showsThread && cardWidth < 720 ? 0 : 1)
                                .accessibilityHidden(showsThread && cardWidth < 720)
                                .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width in
                                    if width > 0, let ready = revealReady { revealReady = nil; ready.resume() }
                                }
                            if showsThread {
                                PhonePanelThreadPane(thread: conversation, session: model.session, reveal: revealRow)
                                    .frame(maxWidth: cardWidth >= 720 ? min(360, cardWidth * 0.4) : .infinity)
                            }
                        }
                    } else { page(entry) }
                }
                .frame(maxWidth: .infinity, alignment: .topLeading)
                .phoneCardSurface()
                .accessibilityElement(children: .contain)
                .accessibilityIdentifier("panel-card-\(entry.panel)-\(entry.id)")
                .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { cardHeight = $0 }
                .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { cardWidth = $0 }
                // The card takes the stage's room before the space under it, which only fills what the card leaves.
                .layoutPriority(1)
            }
            Spacer(minLength: 0)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .onChange(of: shown, initial: true) { _, shown in
            if shown {
                _ = model.cardHost(entryID)
                if visible { startThread() }
            } else { stopThread() }
        }
        .onChange(of: visible, initial: true) { _, visible in
            if visible && shown { startThread() } else { stopThread() }
        }
        .onChange(of: model.session.homeHasPanelThreads) { _, available in
            if available && visible && shown { startThread() } else if !available { stopThread() }
        }
        .onChange(of: model.panel(of: entryID), initial: true) { _, panel in
            if visible && shown, let entry, panel?.source == "personal", (panel?.threadViews ?? []).contains(entry.view) {
                startThread()
            } else { stopThread() }
        }
        .onChange(of: shown ? cardHeight : nil, initial: true) { _, height in if let height { row.height = height } }
        .onChange(of: visible, initial: true) { _, visible in if visible { model.seen(entryID) } }
        // INF-1208's direction C: only the shown card speaks for its page's text box, as a computer's card does.
        .onChange(of: shown && host?.typing == true, initial: shown) { was, typing in
            if shown || was { messageContext.panelCardTyping = typing }
        }
        // Hide and the panel's own close drop the host in the same pass as the card, so the shown pane lets go as it
        // leaves rather than asking a host that may be gone.
        .onDisappear { if shown { messageContext.panelCardTyping = false }; stopThread() }
    }

    private func startThread() {
        guard model.session.homeHasPanelThreads, let entry, let panel = model.panel(of: entryID), let host = model.cardHost(entryID),
              panel.source == "personal", (panel.threadViews ?? []).contains(entry.view), conversation == nil else { return }
        let thread = PhonePanelThread(session: model.session, panel: entry.panel, view: entry.view, card: entry.id)
        conversation = thread
        host.rowAnnotationEnabled = true
        host.onAnnotate = { row in
            let selected = thread.select(row)
            if selected || thread.switchBlocked != nil || thread.otherDraft { showsThread = true }
            return selected
        }
        Task { await thread.open(); if thread.proposal != nil { showsThread = true } }
    }

    private func stopThread() {
        if let ready = revealReady { revealReady = nil; ready.resume() }
        host?.onAnnotate = nil
        host?.rowAnnotationEnabled = false
        if let conversation { Task { await conversation.close() } }
        conversation = nil
        showsThread = false
    }

    private func revealRow(_ note: PhoneJSON) async -> CardWebHost.NoteReveal {
        guard shown, visible, let entry, note["panelRowSource"]["panel"].text == entry.panel,
              note["panelRowSource"]["view"].text == entry.view, let row = note["row"]["id"].text else { return .unavailable }
        if cardWidth < 720 && showsThread {
            await withCheckedContinuation { continuation in
                revealReady = continuation
                showsThread = false
            }
        }
        guard shown, visible, let host else { return .unavailable }
        let result = await host.revealRow(row)
        conversation?.reportReveal(result)
        if result == .unavailable { showsThread = true }
        return result
    }

    private func head(_ entry: PhonePanelCardEntry) -> some View {
        HStack(alignment: .center, spacing: PhoneTheme.space2) {
            VStack(alignment: .leading, spacing: 2) {
                Text(entry.title).font(.custom("SpaceGrotesk-Light", size: 17, relativeTo: .headline).weight(.medium))
                    .lineLimit(2).accessibilityIdentifier("panel-card-title")
                if let owner = model.panel(of: entryID)?.owner {
                    Text(owner).font(PhoneFont.micro).foregroundStyle(PhoneTheme.muted).lineLimit(1)
                }
            }
            Spacer(minLength: PhoneTheme.space2)
            PhoneCardSizeButton()
            Button { model.hide(entryID) } label: {
                Label(PhoneCardWords.panelLeave, systemImage: "minus")
                    .labelStyle(.iconOnly).frame(minWidth: 44, minHeight: 44).contentShape(Rectangle())
            }
            .keyboardShortcut(shown ? KeyboardShortcut("m", modifiers: [.command, .shift]) : nil)
            .accessibilityHint(PhoneCardWords.panelLeaveRest)
            .accessibilityIdentifier("panel-card-hide")
        }
        .padding(.leading, PhoneTheme.space4).padding(.trailing, PhoneTheme.space2).padding(.top, PhoneTheme.space2)
    }

    /// The panel's own card view: at its page's height up to the room the stage has, scrolling past it, or the whole
    /// room for a card that fills. INF-4350: it can shrink to nothing, so Home's column fits the card into the room the
    /// keyboard leaves; a card that cannot shrink overflows the column centred, its title under the bar and the message
    /// box under the keyboard.
    @ViewBuilder private func page(_ entry: PhonePanelCardEntry) -> some View {
        Group {
            if let host {
                switch host.stand {
                case .couldNotOpen(let failure):
                    line(PhonePanelWords.couldNotOpen(failure))
                case .unresponsive:
                    VStack(alignment: .leading, spacing: PhoneTheme.space2) {
                        line(PhonePanelWords.unresponsive)
                        Button(PhonePanelWords.retry, action: host.retry).buttonStyle(PhoneChoiceStyle(.secondary))
                    }
                default:
                    let fills = entry.height == "fill"
                    ScrollView {
                        PanelWebView(host: host, theme: scheme == .dark ? "dark" : "light")
                            .id(host.generation)
                            .frame(height: fills ? pageHeight : host.contentHeight)
                            .opacity(host.stand != .drawn ? 0 : 1)
                    }
                    .scrollDisabled(fills || host.contentHeight <= pageHeight + 0.5)
                    .frame(minHeight: 0, maxHeight: fills ? .infinity : host.contentHeight)
                    .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { pageHeight = $0 }
                }
            } else {
                Color.clear.frame(height: 48)
            }
        }
        .padding(.horizontal, PhoneTheme.space4).padding(.bottom, PhoneTheme.space3)
    }

    private func line(_ words: String) -> some View {
        Text(words).font(PhoneFont.callout).foregroundStyle(PhoneTheme.secondary)
            .fixedSize(horizontal: false, vertical: true).frame(maxWidth: .infinity, alignment: .leading)
    }
}
