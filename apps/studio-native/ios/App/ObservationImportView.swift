import SwiftUI
import UniformTypeIdentifiers
import Network

/// The app-wide upload queue for a real upload transport: it outlives every import sheet, so a pending
/// upload survives closing the sheet and is retried once when connectivity returns. No upload service
/// exists yet, so the shipped app creates none and the import screen offers no sending.
@MainActor final class ObservationUploadCenter {
    let queue: ObservationUploadQueue
    private let monitor = NWPathMonitor()
    init(transport: ObservationUploadTransport) {
        queue = ObservationUploadQueue(transport: transport)
        monitor.pathUpdateHandler = { [queue] path in Task { @MainActor in await queue.setOnline(path.status == .satisfied) } }
        monitor.start(queue: .global(qos: .utility))
    }
}

@MainActor final class ObservationImportPresentation: ObservableObject {
    @Published var state: ObservationImportState
    @Published private(set) var sent = false
    @Published private(set) var waitingCount: Int
    let projects: [(id: String, title: String)]
    let library: [ObservationMaterial]
    /// The layers of the last picked material; nil until something is picked.
    @Published private(set) var layers: ObservationLayers?
    private let queue: ObservationUploadQueue?
    var policy: ObservationSendPolicy { ObservationSendPolicy(hasTransport: queue != nil) }

    init(draft: String, projects: [(id: String, title: String)], library: [ObservationMaterial], queue: ObservationUploadQueue? = nil) {
        state = ObservationImportState(draft: draft)
        self.projects = projects; self.library = library
        self.queue = queue
        waitingCount = queue?.pending.count ?? 0
    }
    func pick(_ result: ObservationPickResult) {
        state.apply(result)
        if case .picked(let material) = result, state.attachments.contains(material) { layers = ObservationLayers.forPicked(material) }
    }
    func editExtractedText(_ text: String) { layers?.editExtractedText(text) }
    /// The fixture journey offers a synthetic library of three photos; the real screen starts with none chosen.
    /// No build has an upload service yet, so no queue is given.
    static func make(draft: String) -> ObservationImportPresentation {
#if DEBUG
        if NativeJourneyFixture.observationImport {
            return ObservationImportPresentation(
                draft: draft, projects: [("P1", "삼각형 탐구"), ("P2", "도형 관찰")],
                library: (1...3).map { ObservationMaterial(id: "M\($0)", name: "사진\($0).jpg", bytes: 1_000) })
        }
#endif
        return ObservationImportPresentation(draft: draft, projects: [("current", "지금 기록")], library: [])
    }
    func send() {
        // One upload per screen: a second tap gets nil, and the button is disabled once it was taken.
        guard let queue, let item = state.takeUpload(id: UUID().uuidString) else { return }
        sent = true
        Task {
            await queue.submit(item)
            waitingCount = queue.pending.count
        }
    }
}

struct ObservationImportView: View {
    @ObservedObject var model: ObservationImportPresentation
    let onClose: () -> Void
    @State private var importing = false

    var body: some View {
        NavigationStack {
            List {
                Section("프로젝트") {
                    ForEach(model.projects, id: \.id) { project in
                        Button { model.state.chooseProject(project.id) } label: {
                            HStack { Text(project.title); Spacer(); if model.state.projectID == project.id { Image(systemName: "checkmark") } }
                        }.frame(minHeight: 44).accessibilityIdentifier("observationProject-" + project.id)
                    }
                }
                Section("자료") {
                    Button("파일 고르기") { importing = true }.frame(minHeight: 44).accessibilityIdentifier("observationPickFile")
                    ForEach(model.library) { material in
                        Button { model.pick(.picked(material)) } label: {
                            HStack { Text(material.name); Spacer(); if model.state.attachments.contains(material) { Image(systemName: "checkmark") } }
                        }.frame(minHeight: 44).accessibilityIdentifier("observationMaterial-" + material.id)
                    }
                    if let message = model.state.message { Text(message).accessibilityIdentifier("observationMessage") }
                    if let notice = model.policy.notice {
                        Text(notice).accessibilityIdentifier("observationLocalNotice")
                    }
                }
                if let layers = model.layers, !model.state.attachments.isEmpty {
                    Section("미리보기") {
                        preview(.original, "original", layers)
                        preview(.extractedText, "extracted", layers)
                        preview(.aiInterpretation, "ai", layers)
                        TextField("추출 텍스트 고치기", text: Binding(get: { layers.extractedText }, set: { model.editExtractedText($0) }))
                            .frame(minHeight: 44).accessibilityIdentifier("observationExtractedEdit")
                    }
                }
                if model.policy.showsQueueLines {
                    if model.sent { Text("연결되면 보낼게요. 고른 자료는 그대로 남아 있어요.").accessibilityIdentifier("observationPending") }
                    if model.waitingCount > 0 {
                        Text("보낼 관찰 \(model.waitingCount)개가 연결을 기다리고 있어요.").accessibilityIdentifier("observationWaiting")
                    }
                }
            }
            .navigationTitle("관찰 가져오기")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) { Button("취소") { onClose() }.accessibilityIdentifier("observationCancel") }
                if model.policy.showsSend {
                    ToolbarItem(placement: .topBarTrailing) {
                        Button("보내기") { model.send() }.disabled(!model.state.canSend).accessibilityIdentifier("observationSend")
                    }
                }
            }
            .fileImporter(isPresented: $importing, allowedContentTypes: [.image, .pdf, .plainText]) { result in
                switch result {
                case .failure: model.pick(.cancelled)
                case .success(let url):
                    let size = (try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0
                    model.pick(.picked(ObservationMaterial(id: url.lastPathComponent, name: url.lastPathComponent, bytes: size)))
                }
            }
        }
    }

    private func preview(_ layer: ObservationLayer, _ key: String, _ layers: ObservationLayers) -> some View {
        VStack(alignment: .leading) {
            Text(layer.label).font(.caption)
            Text(layers.content(layer))
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(layers.accessibilityDescription(layer))
        .accessibilityIdentifier("observationPreview-" + key)
    }
}
