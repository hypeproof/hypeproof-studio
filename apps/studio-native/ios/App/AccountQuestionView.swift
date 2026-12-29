import SwiftUI

@MainActor final class AccountQuestionPresentation: ObservableObject {
    @Published var state = AccountQuestionController.View()
    var controller: AccountQuestionController?
    var visible = false
    func refresh() { Task { await controller?.refresh() } }
    func answer(action: String? = nil, choice: String? = nil, skip: Bool = false) { Task { await controller?.submit(action: action, choice: choice, skip: skip) } }
}

@MainActor final class PersonMemoryPresentation: ObservableObject {
    @Published var state = PersonMemoryController.View()
    var controller: PersonMemoryController?
}

/// What Studio remembers (QE1-S05): the person's own words and Studio's reading of them, kept apart.
/// The content lives in this view state only; nothing here is saved to the device or logged.
struct PersonMemoryView: View {
    @ObservedObject var model: PersonMemoryPresentation
    @Environment(\.dismiss) private var dismiss
    @State private var confirmDeleteAll = false
    var body: some View {
        NavigationStack {
            List {
                if !model.state.message.isEmpty { Text(model.state.message).accessibilityIdentifier("personMemoryStatus") }
                if !model.state.error.isEmpty { Text(model.state.error).foregroundStyle(.red).accessibilityIdentifier("personMemoryError") }
                if model.state.loaded && model.state.items.isEmpty { Text("Studio가 기억하는 내용이 없어요.").accessibilityIdentifier("personMemoryEmpty") }
                if !model.state.enabled { Text("기억하기를 멈췄어요. 새 내용은 기억하지 않아요.").foregroundStyle(.secondary).accessibilityIdentifier("personMemoryStopped") }
                ForEach(model.state.items) { item in
                    VStack(alignment: .leading, spacing: 6) {
                        Text("내가 한 말").font(.caption).foregroundStyle(.secondary)
                        Text(item.ownWords).accessibilityIdentifier("personMemoryOwnWords-" + item.id)
                        Text("Studio의 해석").font(.caption).foregroundStyle(.secondary)
                        Text(item.interpretation).accessibilityIdentifier("personMemoryInterpretation-" + item.id)
                        Button("지우기", role: .destructive) { Task { await model.controller?.delete(item.id) } }
                            .frame(minHeight: 44).disabled(model.state.busy).accessibilityIdentifier("personMemoryDelete-" + item.id)
                    }
                }
                Section {
                    Button("전부 지우기", role: .destructive) { confirmDeleteAll = true }
                        .frame(minHeight: 44).disabled(model.state.busy || model.state.items.isEmpty).accessibilityIdentifier("personMemoryDeleteAll")
                    Button("기억하기 멈추기") { Task { await model.controller?.stopRemembering() } }
                        .frame(minHeight: 44).disabled(model.state.busy || !model.state.enabled).accessibilityIdentifier("personMemoryStop")
                }
            }
            .navigationTitle("Studio가 기억하는 나").navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("닫기") { dismiss() }.accessibilityIdentifier("personMemoryClose") } }
            .confirmationDialog("기억하는 내용을 모두 지울까요?", isPresented: $confirmDeleteAll, titleVisibility: .visible) {
                Button("모두 지우기", role: .destructive) { Task { await model.controller?.deleteAll() } }.accessibilityIdentifier("personMemoryConfirmDeleteAll")
            } message: { Text("지운 내용은 질문에 다시 쓰지 않아요.") }
            .task { await model.controller?.refresh() }
            .onDisappear { model.controller?.invalidate() }
        }
    }
}

struct AccountQuestionView: View {
    @ObservedObject var model: AccountQuestionPresentation
    @Environment(\.dismiss) private var dismiss
    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    if !model.state.message.isEmpty { Text(model.state.message).accessibilityIdentifier("accountQuestionStatus") }
                    if model.state.answerConfirmed {
                        Button { model.refresh() } label: { Text("다음 질문 보기") }
                            .buttonStyle(.studio(.primary)).disabled(model.state.busy).accessibilityIdentifier("accountQuestionNext")
                        Text("지금은 닫고 원래 대화로 돌아가도 좋아요.").foregroundStyle(StudioToken.secondaryText)
                    }
                    if model.state.canStart {
                        ForEach([("goal", "목표를 정리하고 싶어요"), ("method", "방법이 막혔어요"), ("decision", "결정을 앞두고 있어요")], id: \.0) { choice in
                            Button { Task { await model.controller?.begin(choice.0) } } label: { Text(choice.1) }
                                .buttonStyle(.studio(.choice)).disabled(model.state.busy || (model.state.pendingChoice != nil && model.state.pendingChoice != choice.0))
                        }
                    }
                    if let card = model.state.card {
                        if let title = card.title { Text(title).font(.headline) }
                        if let preface = card.preface { Text(preface).foregroundStyle(StudioToken.secondaryText) }
                        StudioQuestionText(text: card.prompt).accessibilityIdentifier("accountQuestionPrompt")
                        ForEach(Array(card.segments.enumerated()), id: \.offset) { _, segment in
                            VStack(alignment: .leading) {
                                if let label = segment.label { Text(label).font(.caption).foregroundStyle(StudioToken.secondaryText) }
                                Text(segment.text).textSelection(.enabled)
                            }
                        }
                        ForEach(card.choices) { choice in
                            Button {
                                if card.select == "tap" { model.answer(choice: choice.id) }
                                else { model.controller?.pick(choice.id) }
                            } label: {
                                HStack { Text(choice.label); if model.state.choice == choice.id { Image(systemName: "checkmark") } }
                            }.buttonStyle(.studio(.choice)).disabled(model.state.busy || !card.available())
                        }
                        if let input = card.text {
                            Text(input.label).font(.headline)
                            TextField(input.placeholder, text: Binding(get: { model.state.words }, set: { model.controller?.edit($0) }), axis: .vertical)
                                .lineLimit(3...8).textFieldStyle(.roundedBorder).disabled(model.state.busy).accessibilityIdentifier("accountQuestionAnswer")
                        }
                        ForEach(card.actions) { action in
                            Button { model.answer(action: action.id) } label: { Text(action.label) }
                                .buttonStyle(.studio(.secondary)).disabled(model.state.busy || !card.available() || (action.needs_answer && model.state.choice == nil && model.state.words.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty))
                        }
                        if let skip = card.skip { Button { model.answer(skip: true) } label: { Text(skip) }.buttonStyle(.studio(.quiet)).padding(.leading, -10).disabled(model.state.busy) }
                        if let note = card.note { Text(note).font(.caption).foregroundStyle(StudioToken.secondaryText) }
                    }
#if DEBUG
                    if TeamEntryFixture.enabled { TimelineView(.periodic(from: .now, by: 0.25)) { _ in Text("Team entry trace").font(.caption2).accessibilityIdentifier("teamEntryTrace").accessibilityValue(TeamEntryFixture.trace) } }
#endif
                }.padding().frame(maxWidth: .infinity, alignment: .leading).task(id: model.state.card.map { $0.key + ":" + String($0.attempt) }) {
                    if let key = model.state.card?.key { await model.controller?.presented(key) }
                }
            }.background(StudioToken.canvas).navigationTitle("도착한 질문").navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .topBarLeading) { Button("새로고침") { model.refresh() }.disabled(model.state.busy) }
                    ToolbarItem(placement: .confirmationAction) { Button("닫기") { dismiss() } }
                }.task { model.visible = true; await model.controller?.refresh() }.onDisappear { model.visible = false; model.controller?.dismiss() }
        }
    }
}

/// A Service card drawn inside the conversation. The prompt, choices, actions and skip copy are the server's text verbatim;
/// the app adds only the quotation marks around the person's own words. Answers go through AccountQuestion.answer.
struct AccountQuestionCardContent: View {
    let card: AccountQuestion
    let words: String
    let choice: String?
    let busy: Bool
    let edit: (String) -> Void
    let pick: (String) -> Void
    let answer: (String?, String?, Bool) -> Void
    @State private var inputWords = ""
    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            if let title = card.title { Text(title).font(.headline) }
            if let preface = card.preface { Text(preface).foregroundStyle(StudioToken.secondaryText) }
            StudioQuestionText(text: card.prompt).accessibilityIdentifier("accountQuestionPrompt")
            ForEach(Array(card.segments.enumerated()), id: \.offset) { index, segment in
                VStack(alignment: .leading) {
                    if let label = segment.label { Text(label).font(.subheadline).foregroundStyle(StudioToken.secondaryText) }
                    Text(segment.kind == "own_words" ? "“\(segment.text)”" : segment.text).textSelection(.enabled)
                        .accessibilityIdentifier(segment.kind == "own_words" ? "questionOwnWords-\(index)" : "questionSegment-\(index)")
                }
            }
            ForEach(card.choices) { option in
                Button {
                    if card.select == "tap" { answer(nil, option.id, false) } else { pick(option.id) }
                } label: {
                    HStack { Text(option.label); if choice == option.id { Image(systemName: "checkmark") } }
                }.buttonStyle(.studio(.choice)).disabled(busy || !card.available()).accessibilityIdentifier("questionChoice-" + option.id)
            }
            if let input = card.text {
                Text(input.label).font(.headline)
                TextField(input.placeholder, text: $inputWords, axis: .vertical)
                    .onChange(of: inputWords) { _, value in
                        let limited = String(value.prefix(input.max))
                        // Clip in a later transaction: when the clipped text equals the text before the keystroke, SwiftUI would not redraw the field.
                        if limited != value { DispatchQueue.main.async { inputWords = limited } }
                        else if limited != words { edit(limited) }
                    }
                    .onChange(of: words, initial: true) { _, value in if inputWords != value { inputWords = value } }
                    .lineLimit(1...8).textFieldStyle(.roundedBorder).disabled(busy).accessibilityIdentifier("accountQuestionAnswer")
            }
            ForEach(card.actions) { action in
                Button { answer(action.id, nil, false) } label: { Text(action.label) }
                    .buttonStyle(.studio(.secondary))
                    .disabled(busy || (try? card.answer(action: action.id, choice: choice, words: words)) == nil)
                    .accessibilityIdentifier("questionAction-" + action.id)
            }
            if let skip = card.skip {
                Button { answer(nil, nil, true) } label: { Text(skip) }
                    .buttonStyle(.studio(.quiet))
                    .disabled(busy || !card.available()).accessibilityIdentifier("questionSkip")
            }
            if let note = card.note { Text(note).font(.subheadline).foregroundStyle(StudioToken.secondaryText) }
        }
    }
}

/// The one open question card, in the conversation list below the last message.
struct ConversationQuestionCard: View {
    @ObservedObject var model: SharedConversationScreenModel
    var body: some View {
        if let card = model.visibleInlineQuestion {
            VStack(alignment: .leading, spacing: 12) {
                AccountQuestionCardContent(card: card, words: model.questionWords, choice: model.questionChoice, busy: model.questionSaving,
                    edit: model.editQuestion, pick: model.pickQuestion,
                    answer: { model.answerQuestion(action: $0, choice: $1, skip: $2) })
                if model.questionFailed && !model.questionSaving {
                    Text(QuestionAnswerSaver.saveError).font(.callout).foregroundStyle(StudioToken.destructive)
                        .accessibilityIdentifier("inlineQuestionError")
                    Button("다시 시도") { model.retryQuestion() }.buttonStyle(.studio(.secondary)).accessibilityIdentifier("inlineQuestionRetry")
                }
                if model.questionSaving { ProgressView().accessibilityIdentifier("inlineQuestionSaving") }
            }
            .accessibilityElement(children: .contain).accessibilityIdentifier("conversation-server-card")
        }
    }
}
