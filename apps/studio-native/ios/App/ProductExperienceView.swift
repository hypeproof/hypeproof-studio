import SwiftUI

@MainActor final class ProductExperiencePresentation: ObservableObject {
    @Published var state = ProductExperienceController.View()
    var controller: ProductExperienceController?
}
@MainActor final class TendenciesPresentation: ObservableObject {
    @Published var state = TendenciesController.View()
    var controller: TendenciesController?
    /// True until the sheet's opening read has started. `.task` can run again while the sheet stays open (the
    /// NavigationStack is rebuilt by a parent change), so the opening read is claimed once per presentation and
    /// handed back when the sheet is dismissed.
    var openingReadPending = true
    func claimOpeningRead() -> Bool { guard openingReadPending else { return false }; openingReadPending = false; return true }
}
/// 설정 > Studio가 배운 나의 대화 방식. Codes and numbers only; nothing a person wrote is shown, stored or logged here.
struct TendenciesView: View {
    @ObservedObject var model: TendenciesPresentation
    @Environment(\.dismiss) private var dismiss
    @State private var confirmDelete = false
    var body: some View {
        NavigationStack {
            Form {
                if !model.state.error.isEmpty { Text(model.state.error).foregroundStyle(.red).accessibilityIdentifier("tendencyError") }
                if !model.state.status.isEmpty { Text(model.state.status).accessibilityIdentifier("tendencyStatus") }
                if !model.state.emptyMessage.isEmpty { Text(model.state.emptyMessage).accessibilityIdentifier("tendencyEmpty") }
                ForEach(model.state.items) { item in
                    Text("\(item.title): \(item.value)").accessibilityIdentifier("tendencyRow." + item.id)
                    let choices = TendencyProfile.choices(for: item.id)
                    if !choices.isEmpty {
                        Picker("\(item.title) 고치기", selection: Binding(get: { item.code }, set: { code in Task { await model.controller?.correct(item.id, to: code) } })) {
                            ForEach(choices, id: \.code) { Text($0.text).tag($0.code) }
                        }.pickerStyle(.segmented).disabled(model.state.busy).accessibilityIdentifier("tendencyEdit." + item.id)
                    }
                }
                if model.state.loaded {
                    Toggle("배우기 멈추기", isOn: Binding(get: { !model.state.learning }, set: { stop in Task { await model.controller?.setLearning(!stop) } }))
                        .disabled(model.state.busy).accessibilityIdentifier("tendencyStopLearning")
                    Button("모두 지우기", role: .destructive) { confirmDelete = true }
                        .frame(minHeight: 44).disabled(model.state.busy).accessibilityIdentifier("tendencyDeleteAll")
                }
                Button("다시 불러오기") { Task { await model.controller?.refresh() } }.disabled(model.state.busy)
#if DEBUG
                if TeamEntryFixture.enabled { TimelineView(.periodic(from: .now, by: 0.25)) { _ in Text("Team entry trace").font(.caption2).accessibilityIdentifier("teamEntryTrace").accessibilityValue(TeamEntryFixture.trace) } }
#endif
            }.navigationTitle("Studio가 배운 나의 대화 방식").navigationBarTitleDisplayMode(.inline)
                .toolbar { ToolbarItem(placement: .confirmationAction) { Button("닫기") { dismiss() } } }
                .confirmationDialog("배운 것을 모두 지울까요?", isPresented: $confirmDelete, titleVisibility: .visible) {
                    Button("모두 지우기", role: .destructive) { Task { await model.controller?.deleteAll() } }.accessibilityIdentifier("tendencyConfirmDelete")
                } message: { Text("Studio가 배운 답 길이, 말투, 질문 비율이 지워지고 되돌릴 수 없어요.") }
                .task { if model.claimOpeningRead() { await model.controller?.refresh() } }
        }
    }
}
struct ProductExperienceView: View {
    @ObservedObject var model: ProductExperiencePresentation
    @Environment(\.dismiss) private var dismiss
    var body: some View {
        NavigationStack {
            Form {
                Text(model.state.title).font(.headline)
                if !model.state.notice.isEmpty { Text(model.state.notice) }
                if !model.state.status.isEmpty { Text(model.state.status).accessibilityIdentifier("productExperienceStatus") }
                if model.state.available {
                    Text(model.state.granted ? "공유 켜짐" : "공유 꺼짐")
                    Button { Task { await model.controller?.choose(true) } } label: { Text("동의하고 공유하기").frame(minHeight: 44) }
                        .disabled(model.state.busy || model.state.granted).accessibilityIdentifier("productExperienceAllow")
                    Button { Task { await model.controller?.choose(false) } } label: { Text("공유하지 않기").frame(minHeight: 44) }
                        .disabled(model.state.busy).accessibilityIdentifier("productExperienceDecline")
                }
                Button("설정 다시 확인") { Task { await model.controller?.refresh() } }.disabled(model.state.busy)
#if DEBUG
                if TeamEntryFixture.enabled { TimelineView(.periodic(from: .now, by: 0.25)) { _ in Text("Team entry trace").font(.caption2).accessibilityIdentifier("teamEntryTrace").accessibilityValue(TeamEntryFixture.trace) } }
#endif
            }.navigationTitle("사용 경험 공유").navigationBarTitleDisplayMode(.inline)
                .toolbar { ToolbarItem(placement: .confirmationAction) { Button("닫기") { dismiss() } } }
                .task { await model.controller?.refresh() }
        }
    }
}
