# 내 상황과 의도: 기기 중립 저장 안내와 검색 기록

FOUNDRY-IOS · I-20261209-76672b · REQ-0725 / REQ-0726 / REQ-0727

2026-12-21. 인수 조건 3은 소유자 결정에 따라 이 저장소 문서로 검증한다.
납품 diff에 포함되는 검색 기록이며 PR 게시 도구를 사용하지 않는다.

## 고정 iPhone 검색

저장소 루트에서 아래 명령을 변경 전(c81ebc539a8c의 제품 소스)과 변경 후에 실행했다.
앱 구현과 공통 패키지 소스를 검색하며 테스트·문서·빌드 설정은 앱 문구로 세지 않는다.

```sh
rg -n -F 'iPhone' apps/studio-native/ios/App apps/studio-native/ios/Sources
```

변경 전 전체 출력: 5곳.

```text
apps/studio-native/ios/App/SharedConversationView.swift:273:        .confirmationDialog("이 iPhone의 사본만 삭제할까요?", isPresented: $clearCache, titleVisibility: .visible) {
apps/studio-native/ios/App/SharedConversationView.swift:947:                    Text("지금은 이 iPhone에 저장해요. ‘대화에 공유할 글 만들기’를 누른 뒤 직접 보내면 컴퓨터와 같은 대화에 남고 다음 질문의 맥락이 돼요.").font(.footnote).foregroundStyle(.secondary)
apps/studio-native/ios/Sources/StudioCore/ConversationSync.swift:260:        let (data, _) = try await request("/v1/auth/device/start", method: "POST", body: ["label": "HP Studio iPhone"])
apps/studio-native/ios/Sources/StudioCore/ConversationSync.swift:266:        let (data, _) = try await request("/v1/auth/native/start", method: "POST", body: ["state": proof.state, "code_challenge": proof.challenge, "code_challenge_method": "S256", "redirect_uri": NativeAccountProof.redirectURI, "label": "HP Studio iPhone"])
apps/studio-native/ios/Sources/StudioCore/AIProviderConsent.swift:4:/// third-party AI provider the Service sends iPhone conversation content to, measured from the
```

각 결과의 분류와 처리 (경로와 줄은 변경 전 기준):

| 경로:줄 | 원문 | 분류 | 처리 | 변경 후 문구 또는 유지 내용 | 판단 이유 |
| --- | --- | --- | --- | --- | --- |
| apps/studio-native/ios/App/SharedConversationView.swift:273 | 이 iPhone의 사본만 삭제할까요? | 앱 문구 | 변경 | 이 기기의 사본만 삭제할까요? | 로그인한 대화 설정의 공통 사본 삭제 확인창이다. iPad·Mac도 같은 경로를 사용하므로 기기 중립 표현으로 변경한다. |
| apps/studio-native/ios/App/SharedConversationView.swift:947 | 지금은 이 iPhone에 저장해요. ‘대화에 공유할 글 만들기’를 누른 뒤 직접 보내면 컴퓨터와 같은 대화에 남고 다음 질문의 맥락이 돼요. | 앱 문구 | 변경 | 지금은 이 기기에 저장해요. ‘대화에 공유할 글 만들기’를 누른 뒤 직접 보내면 컴퓨터와 같은 대화에 남고 다음 질문의 맥락이 돼요. | 내 상황과 의도는 모든 기기에서 사용하는 공통 화면이다. 로컬 저장과 직접 보내기의 뜻을 보존하며 기기 이름만 중립 표현으로 변경한다. |
| apps/studio-native/ios/Sources/StudioCore/AIProviderConsent.swift:4 | iPhone conversation content | 비문구 | 유지 | iPhone conversation content | AI 제공자 동의 범위를 설명하는 개발 주석이며 실행 중 화면에 표시되지 않는다. 앱 안내 문구가 아니므로 유지한다. |
| apps/studio-native/ios/Sources/StudioCore/ConversationSync.swift:260 | HP Studio iPhone | 비문구 | 유지 | HP Studio iPhone | /v1/auth/device/start 요청 body의 label 메타데이터다. 앱의 Text·버튼·확인창에 표시하는 문구가 아니므로 이번 화면 문구 변경에서는 유지한다. |
| apps/studio-native/ios/Sources/StudioCore/ConversationSync.swift:266 | HP Studio iPhone | 비문구 | 유지 | HP Studio iPhone | /v1/auth/native/start 요청 body의 label 메타데이터다. 앱의 Text·버튼·확인창에 표시하는 문구가 아니므로 이번 화면 문구 변경에서는 유지한다. |

유지하는 **앱 문구**는 없으며 iPhone 전용 화면으로 분류한 항목도 없다.
인증 요청 label은 공통 클라이언트가 보내는 메타데이터라는 분류이지,
iPhone 전용 실행 경로라는 주장이 아니다. 외부 인증 서비스에서의 표시는 이 앱 소스 검색의 대상이 아니다.

변경 후 전체 출력: 3곳 (비문구만 남음).

```text
apps/studio-native/ios/Sources/StudioCore/AIProviderConsent.swift:4:/// third-party AI provider the Service sends iPhone conversation content to, measured from the
apps/studio-native/ios/Sources/StudioCore/ConversationSync.swift:260:        let (data, _) = try await request("/v1/auth/device/start", method: "POST", body: ["label": "HP Studio iPhone"])
apps/studio-native/ios/Sources/StudioCore/ConversationSync.swift:266:        let (data, _) = try await request("/v1/auth/native/start", method: "POST", body: ["state": proof.state, "code_challenge": proof.challenge, "code_challenge_method": "S256", "redirect_uri": NativeAccountProof.redirectURI, "label": "HP Studio iPhone"])
```

## 실제 경로와 동작

로그인한 대화 → 상단 `conversationSettings` → ‘내 상황과 의도’ →
`leaveSettings(for: .context)` → 설정 닫힘 → `finishSettingsDismissal()` →
`contextSheet`로 연결된다. 이 공통 화면은 기기 분기 없이 다음 안내 전체를 표시한다.

> 지금은 이 기기에 저장해요. ‘대화에 공유할 글 만들기’를 누른 뒤 직접 보내면 컴퓨터와 같은 대화에 남고 다음 질문의 맥락이 돼요.

네 필드는 `editContext()`로 로컬 초안을 저장한다. 공유 버튼은 `shareContextDraft()`를
호출하며 빈 네 필드라면 화면을 유지하고 ‘공유하고 싶은 내용 한 가지만 적어도 괜찮아요.’를 표시한다.
기존 오류 행은 Form의 마지막 `status` 행에 그대로 둔다.
성공한 백그라운드 동기화가 이 오류를 지우던 문제는 화면 모델에 빈 공유 오류를 따로 보관해 수정한다.
필드를 편집하면 오류를 지우고, 대화 선택·계정 로드·해제에서도 초기화한다.
빈 공유 후 편집 없이 닫고 일반 질문을 보내거나 재시도할 때 과거 안내가 전송 실패를 가리지 않도록,
일시적인 오류 상태는 StudioCore의 `ConversationContextFeedback`으로 관리한다.
화면의 `conversationModel()`이 같은 상태 객체를 실제 `SharedConversationModel`에 전달한다.
입력 바인딩 → `editDraft()`, 보내기 → `send()`, 재시도 → `retryFromUser()`에서
이 상태를 해제하므로 뒤이은 성공 조회는 `cache.requestFailure`의 실제 원인을 표시한다.
실패한 질문의 ‘다시 보내기’는 기존대로 입력 복원 → 명시적 보내기를 거친다.
저장 파일 형식과 오류 행의 위치는 바꾸지 않는다.
‘닫기’는 화면만 닫으며 goal의 ‘분수 덧셈을 이해하고 싶어요’는 재진입 시 유지된다.

사본 삭제도 같은 설정의 `leaveSettings(for: .clearCache)`를 통해 공통 확인창을 연다.
확인창 제목만 중립 표현으로 바꾸며 실제 삭제 동작은 유지한다.

## 복원 범위와 검증

현재 main `c81ebc539a8c`에 보존 소스 `6f94404c704d`의 상황 안내 관련 변경만 복원했다.
현재 main의 인라인 질문 카드·저장·삭제 기능과 기존 테스트를 유지한다.
인증 구현과 요청 메타데이터는 변경하지 않는다.

- TC-0726은 기존 이름 `StudioShellTests.testContextStorageGuidanceUsesDeviceNeutralCopy`에
  단일 주석으로 연결했다. 한국어 iPhone 시뮬레이터에서 실제 로그인·설정 경로로 진입해
  네 빈 필드, 전체 안내의 화면 내 표시, iPhone 정적 텍스트 부재, 빈 공유의 정확한 오류,
  성공한 주기 조회 후 오류 유지, goal 편집·재진입 보존·오류 해제, 빈 대화 입력과
  공통 사본 삭제 확인창을 검증한다.
- 오류 행은 지연 생성되므로 `reveal(error, in: form)`을 먼저 호출한다.
  프레임에 따라 위·아래로 스크롤하고 접근 가능한 요소 전체가 컨테이너 안에 있으면 멈춘다.
  존재·접근 가능 여부와 프레임 포함의 두 단언을 유지한다.
  실패 시 `debugDescription`을 첨부하고 계층 전체를 fast-test 출력에도 남긴다.
- DEBUG 접근성 값은 실제 성공한 주기 조회를 관찰한다. 테스트가 조회나 오류를 주입하지 않는다.
- StudioCore 테스트는 화면이 사용하는 `SharedConversationModel`과 같은 피드백 객체로
  읽기 중 오류 유지, 입력·저장된 초안 전송·재시도의 오류 해제, 실패 후 실제 원인 유지,
  성공 재시도 후 과거 오류 부재를 검증한다.
- 기존 `testAIAdmissionDenialRemainsVisibleAfterHistoryRefreshAndRelaunch`의 단언을 모두
  유지하고 빈 공유 후 질문 작성·재시도 시 과거 상황 오류가 실제 실패를 가리지 않는지
  실제 UI 경로로 확인하는 단계를 복원했다. 인증 구현은 수정하지 않는다.
- TC-0727은 `ContextStorageGuidanceReport`가 문서만 읽어 정확한 명령, 전후 전체 결과
  5곳·3곳과 각 원문·분류·처리·근거를 확인한다. git 이력 없이 새 소스 압축본에서도 실행한다.
- 현재 main의 제품 여정 90개에 1개를 더해 **91개**다. 준비 함수는 제외한다.
  gate와 KNOWN_GATE는 **20개**, nightly는 중복 없이 나머지 **71개**다.
  기존 테스트와 시간 제한을 유지하며 TC-0728은 studio-contract 게이트로 증명한다.
- 새 여정의 등록 시간 **79.111초**는 보존 소스에 기록된 Foundry
  `R-20261221-a08c5e`, head `5a2f61a3`의 완주 실측이다. 이번 실행의 실측으로 주장하지 않는다.
  기존 재시도 여정의 105.3초는 유지하며 실패한 부분 실행 시간으로 낮추지 않는다.
- 테스트 전용 커밋에서 로컬 등록 계약 61개를 실행해 새 여정 미등록 실패 4개와
  보고서 미생성 오류 1개를 확인했다.

로컬 검증 명령 (임시 파일은 허용된 작업 디렉터리 안에 둔다):

`env PYTHONDONTWRITEBYTECODE=1 TMPDIR="$PWD/apps/studio-native/ios/.foundry-local-tmp" python3 -m unittest discover -s apps/studio-native/tests -p test_ios_ui_sets.py`

위 등록 계약은 **61개 통과** (1.908초). 기존 시간 제한·여정 등록·TC-0727 검증을 포함한다.
`git diff --check`도 통과했다.

보고서 단독 검증:

`python3 -m unittest discover -s apps/studio-native/tests -p 'test_ios_ui_sets.py' -k ContextStorageGuidanceReport`

위 보고서 단독 검증은 **1개 통과**. staged tree의 `apps/studio-native`를
`git archive`로 새로 압축·해제한 뒤, git 이력이 없는 사본의 같은 테스트도 **1개 통과**했다.

현재 head의 StudioCore·시뮬레이터 UI·fast test·studio-contract·ios-simulator-build 실행은
**NOT RUN**. 이 샌드박스에 Swift가 없으며 fast test와 게이트는 커밋 후 Foundry가 실행한다.
Mac 호환 실행 수동 확인도 **NOT RUN**이다. 공통 코드와 iPhone 시뮬레이터 검증을
Mac에서 직접 실행한 증거로 주장하지 않는다.
