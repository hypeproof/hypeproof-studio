# Chalk 수업 작성 요구사항

상태: 구현 목표. 이 문서는 구현 완료나 배포 증거가 아니다.
범위: 치과의사 대상 정적 HTML/CSS/JavaScript 홈페이지 수업.
P0 = 첫 수업 필수, P1 = 정규 과정, P2 = 확장 단계.

## 기준과 현재 구현

[기존 Studio 계약](../studio-requirements.md)을 대체하지 않는다.
아래 ID는 이 문서에 한정된 식별자이며 [테스트 계획](../testing/chalk-authoring.md)에서 참조한다.
Chalk console/issuer/board, Service 인증, live-server, module envelope는 재사용 후보다.
작성 UI·학생 모드 리허설·수업 고정 버전은 이 문서만으로 구현됐다고 판정하지 않는다.

## Acceptance requirements

| ID | 요구사항 및 관측 가능한 인수 기준 | 우선순위 |
|---|---|---|
| BASE-01 | 강사·수강생 역할에 따라 화면과 권한을 구분한다. | P0 |
| BASE-02 | Chalk에서 수업 설계·구성·리허설·운영을 제공한다. | P0 |
| BASE-03 | 기본 홈페이지 실습은 명령어·설정 파일 편집 없이 수행한다. | P0 |
| BASE-04 | 안내·예제·도구·AI 지침·완료 기준을 하나의 수업 구성으로 저장한다. | P0 |
| BASE-05 | 수업 종료 후 자기 프로젝트를 열고 수정한다. AI와 호스팅 이용 조건은 별도 표시한다. | P0 |
| CH-01 | 대상·시간·목표·선수 조건을 저장하고 재편집한다. 강사에게 처음 한 번만 주로 가르치는 학년대와 과목을 묻고, 새 강의의 대상과 대상 단계(`audience_tier`)를 미리 채운다. 건너뛰면 아무것도 채우지 않고, 채운 값은 강의마다 고친다 ([첫 실행 기본 대상](#ch-01-first-run-audience)). | P0 |
| CH-02 | 예제·실습·검수 항목을 갖춘 홈페이지 수업을 생성한다. | P0 |
| CH-03 | 시작 예제를 학생별 독립 사본으로 제공하고 원본을 보존한다. | P0 |
| CH-04 | 단계별 안내·힌트·완료 기준과 순서를 편집하고 학생에게 표시한다. | P0 |
| CH-05 | 강사가 선택한 제작 기록으로 수업 초안을 생성하고 직접 확정한다. | P1 |
| CH-06 | 기본·확장 과제를 같은 수업에 구성한다. | P1 |
| CH-07 | 학생 데이터 없이 수업 자료와 구성을 다음 기수에 복제한다. | P1 |
| CH-08 | 강사가 수업 버전마다 AI가 묻는 방식(승인 프리셋)을 하나 고른다: 기본(학습자 앱 기본값) · 항상 묻기 · 바꾸기 전에 묻기 · 중요한 것만 묻기. 전부 허용은 없다. 고정한 버전의 방식은 읽기 전용으로 보인다 ([수업 버전별 AI가 묻는 방식](#ch-08-approval-preset)). | P0 |
| CH-09 | 강사가 `/authoring`의 한 화면 ‘수업 AI 설정’에서 AI 이름, 지시문, 모델·처리 수준, 기능·승인 방식을 정하고 미리보기로 학생이 받을 설정을 읽기만 한다. 값은 기존 저장 필드에 그대로 기록된다 ([수업 AI 설정 한 화면](#ch-09-ai-settings)). | P1 |
| CH-10 | 강사가 `/authoring`의 ‘수업 AI 설정’에서 한두 문장으로 설정을 부탁하면 AI가 바꿀 항목을 이전/새 값 표 카드로 제안하고, 강사가 ‘적용’을 누르기 전에는 아무것도 바뀌지 않는다 ([AI에게 설정 부탁하기](#ch-10-ai-assist)). | P1 |
| CH-11 | 강사가 `/authoring`의 ‘계획서 · 부분 고치기’에서 저장된 `chalk-plan/1` 계획서의 표시(`data-chalk-*`)가 있는 한 부분을 골라 고칠 점을 적으면, AI가 그 부분만 고쳐 다음 초안으로 저장하고 결과가 FB-01 비교로 열린다. 그 부분 밖의 글자는 한 바이트도 바뀌지 않는다 ([계획서 부분 고치기](#ch-11-plan-section)). | P1 |
| CH-12 | 강사가 `/authoring`의 단계 편집기에서 각 단계 학생 작업 화면(블록)의 종류·버전·설정 묶음을 “종류 · v1 · 기본” 꼬리표로 본다. 버전과 설정은 확정할 때 Service가 고정하고, 학생 화면에는 종류 ID나 버전이 나오지 않는다 ([블록 꼬리표](#ch-12-block-chip)). | P1 |
| CH-13 | 강사가 `/authoring`의 ‘수업 AI 설정’ → ‘학생 스킬 카드’에서 카드(이름·한 줄 설명·시작 프롬프트)를 최대 6개 쓰면, 수업 버전과 함께 고정되어 학생 Studio의 ‘이 수업의 스킬’에 보인다. 학생이 ‘써 보기’를 누르면 프롬프트가 입력창에 들어갈 뿐 보내지지 않고, 코치의 SKILL.md는 보이지 않는다 ([학생 스킬 카드](#ch-13-skill-cards)). | P2 |
| CH-14 | 강사가 `/authoring`의 단계 편집기에서 “상자 여백 탐색”의 시작 상태(카탈로그 설정 묶음)와 “단계 넘겨 보기”의 단계 목록(2–8개, 제목·한 문장)을 정한다. 두 종류는 Service가 기능 목록에 줄 때만 고를 수 있고, 학생 Studio 업데이트가 필요하다는 안내가 붙으며, Service 거절은 그 입력 칸에 보인다 ([블록 설정 편집](#ch-14-block-settings)). | P1 |
| WEB-01 | AI와 홈페이지를 생성·수정하고 기존 프로젝트를 이어간다. | P0 |
| WEB-02 | 문구·사진·진료시간을 변경하고 자료를 프로젝트에 보존한다. | P0 |
| WEB-03 | 실행 환경을 준비하고 포트 입력 없이 실제 미리보기를 연다. | P0 |
| WEB-04 | 모바일·데스크톱 화면 너비를 전환해 배치와 동작을 확인한다. | P0 |
| WEB-05 | 파일 추가·수정·삭제를 포함한 이전 상태로 복구한다. | P0 |
| WEB-06 | 검사 범위를 명시하고 링크·이미지·실행 오류를 찾아 위치를 보여준다. | P0 |
| WEB-07 | 검증된 배포 경로로 공개 URL을 만들고 재접속해 확인한다. | P0 |
| WEB-08 | 이전 배포를 선택해 공개 버전을 복구한다. | P1 |
| WEB-09 | 지원하는 웹앱 템플릿의 의존성 설치·빌드·실행·오류 표시를 제공한다. | P1 |
| ENV-01 | 가능한 작업 중심으로 기능 목록과 계정 필요 여부를 보여준다. | P0 |
| ENV-02 | 도구 설치와 실제 예제 실행을 함께 확인한다. | P0 |
| ENV-03 | 검증한 도구·예제·설정 버전을 수업에 고정한다. | P0 |
| ENV-04 | 학생별 인증을 분리하고 예제와 수업 복제에서 제외한다. | P0 |
| ENV-05 | 검증된 플러그인·MCP를 연결 시험 후 추가한다. | P1 |
| ENV-06 | 미등록 도구를 별도 환경에서 시험하고 수업 적용을 검토한다. | P2 |
| ENV-07 | 지원 OS·아키텍처·최소 앱 버전·네트워크·계정 조건을 명시한다. | P0 |
| RUN-01 | 강사 전용 권한 없이 학생 조건으로 리허설한다. | P0 |
| RUN-02 | 실행·자료·도구·인증별 준비 상태와 해결할 일을 표시한다. | P0 |
| RUN-03 | 수업 코드 또는 초대로 학생이 지정 수업과 자기 프로젝트에 진입한다. | P0 |
| RUN-04 | 학생 기기의 지원 여부·접속·AI 이용 가능 상태를 확인한다. | P0 |
| RUN-05 | 환경 오류 시 학생 작업을 보존하며 재시도·복구를 안내한다. | P0 |
| CLS-01 | 선택한 수업의 전체 학생 단계·제출·도움 상태를 보여준다. | P0 |
| CLS-02 | 학생이 공유 범위를 확인한 뒤 작업 맥락과 함께 도움을 요청한다. | P0 |
| CLS-03 | 학생 결과물의 대상 위치와 연결된 피드백을 제공한다. | P0 |
| CLS-04 | 학생 허용 후 강사가 수정하며 변경 이력·복구 지점을 보존한다. | P1 |
| CLS-05 | 학생이 선택해 공유한 결과물만 공동 리뷰에 표시한다. | P1 |
| EDU-01 | 실습마다 학생이 직접 판단할 목적·선택·검수 과제를 안내한다. | P0 |
| EDU-02 | 실습별 힌트·함께 수행·독립 수행 지침을 실제 AI 동작에 반영한다. | P1 |
| EDU-03 | 결과물과 변경 이유·검수 내용을 함께 제출한다. | P0 |
| EDU-04 | 시연과 다른 독립 과제와 도움 사용 범위를 기록한다. | P1 |
| EDU-05 | 직접 수행·도움받아 수행·전문가 위임으로 자립 범위를 정리한다. | P1 |
| REQ-01 | 수업·목적·필요 날짜·참고 링크를 포함해 지원을 요청한다. | P0 |
| REQ-02 | 요청 상태·담당자·다음 조치·예상 일정 또는 미정 사유를 표시한다. | P0 |
| REQ-03 | 기존 안내·선택 확장·기본 개발로 분류하고 이유를 전달한다. | P1 |
| REQ-04 | 강사가 실제 예제로 해결 여부를 확인한다. | P1 |
| ARC-01 | Chalk는 화면·전달, Service는 권한·상태 저장·토큰 서명을 소유한다. | P0 |
| ARC-02 | Studio에서 Chalk로 진입하며 인증을 URL에 넣지 않는다. 웹 진입과 내장 화면을 구분한다. | P0 |
| VER-01 | 수정 가능한 초안과 불변 확정 버전을 구분하며 진행 수업은 확정 버전을 참조한다. | P0 |
| VER-02 | 리허설 증거는 검사한 버전에 귀속되며 관련 변경 시 합격 상태를 무효화한다. | P0 |
| VER-03 | 수업 버전을 확정하기 전에 후보의 단계 안내 문구를 지금 확정된 버전과 줄 단위로 비교해 보여 준다. 추가·삭제 줄은 색과 함께 `+`/`−` 기호와 읽어 주는 “추가/삭제” 말로 구분하고, 3줄보다 긴 변경 없는 구간은 “변경 없음 N줄”로 접는다. 비교가 열리기 전에는 확정할 수 없다 ([상세](#ver-03-instruction-diff)). | P1 |
| AUTH-01 | 신규 프로젝트 공유는 별도 권한 계약으로 설계한다. 기존 메타데이터 조회 권한을 원문 접근으로 확대하지 않는다. | P0 |
| SAVE-01 | 중복 요청·응답 유실·동시 편집에서 중복 생성과 조용한 덮어쓰기를 방지한다. | P0 |

### 커리큘럼 구성과 Studio 동작의 연결 · 2026-09-21

[TJ 제안의 제품 의도](../PRODUCT-INTENT.md#one-instructor-classroom-intent)에 따라
BASE-04·CH-01/04/06/07·ENV-01/03·EDU-02·VER-01/02를 하나의 작성 흐름으로 해석한다.
강사는 검증된 단계·예제·실습·AI 역할/도움·도구·완료 기준을 구성 단위로 조합하고,
고객 대상에 맞는 변형을 만든다. 바뀐 확정 커리큘럼은 Studio의 해당 기능과 역할에
반영돼야 한다. 문구 교체나 자료 복제만으로 이 목표를 완료했다고 하지 않는다.

초안 편집 → 변경 영향 확인 → 학생 조건 리허설 → 확정 버전 → 대상 배포 → 실제
학생 실행의 버전·기능 확인으로 이어진다. 진행 중 수업을 초안 수정으로 바꾸지 않고,
허용된 기능 카탈로그 안에서 구성하며 학생 데이터·자격은 커리큘럼 복제에서 제외한다.
“블록코딩처럼”은 구성 가능성의 의도이며 시각적 드래그 편집기가 이미 있다는 뜻은 아니다.
U3의 수업 버전 전환은 이 흐름의 전달 부분이다. 작성·리허설 전체의 완료 증거로 대신하지 않는다.
검증은 기존 [Chalk 테스트](../testing/chalk-authoring.md)와
[통합 인수](../testing/classroom-admin.md#one-instructor-acceptance)를 연결한다.

<a id="g2-curriculum-runtime-20260922"></a>

### G2 커리큘럼 → 실제 실행 연결 · 2026-09-22

위 흐름(초안 → 영향 확인 → 학생 조건 리허설 → 확정 → 대상 배포 → 실제 실행)을 한 경로로 구현했다.
U3의 전달·전환·turn snapshot 계약은 그대로 쓰고, 빠져 있던 작성·리허설·확정과 App 소비자를 채웠다.

| 단계 | 계약 (관측 가능한 기준) | 요구 |
|---|---|---|
| 편집·재사용 | `/authoring` 단계마다 **도움 방식**(시연·힌트·함께 수정·직접 해보기 중 허용 집합과 처음 값)과 **학생 작업 화면**(대화 · 확인 기준 양식 · 결정과 이유 양식)을 편집한다. 확정된 버전 전체나 단계 하나를 가져와 새 초안으로 고친다(Service가 만든 binding은 떼고, 학생 기록·명단·코드·사용량은 가져오지 않음). 이 Studio가 그리지 못하는 `ui` 값은 이름을 붙여 보존하고 새로 고르게 하지 않는다 | BASE-04, CH-01/04/07, EDU-02 |
| 영향 확인 | Service가 두 버전(또는 버전과 저장한 초안)을 비교해 대상·목표·예제, 단계 추가/삭제/순서, 단계별 문구·도움 방식·작업 화면, 허용 기능·모델·AI 이름의 차이를 돌려준다. 강사 화면은 이를 문장으로 보여 준다. AI 이름 변경은 이름만 바뀐다고 적는다 | BASE-02, VER-01 |
| 리허설 후보 | 초안 고정은 **리허설 후보**(불변 버전·sha256)를 만들 뿐 확정이 아니다 | VER-01 |
| 학생 조건 리허설 | 강사가 리허설 학생 ID(열린 연습 세션 명단에 등록된 ID — 실제 초대와 같은 입장 규칙. 14세 미만 어린이가 들어오는 수업 틀에서는 강의를 쓴 강사 본인의 ID만 된다)로 후보에 묶인 **학생 코드**를 발급한다. 강사 자격은 쓰지 않는다. 상태는 리허설 전 / 리허설 중(준비 완료 아님) / 기록 만료 / 통과 / 통과하지 못함(이유) / 지원 안 됨 / 다시 필요(정책 변경)로 나뉜다. 코드 발급·후보 고정·ping은 통과가 아니다 | RUN-01/02, VER-02 |
| 판정 | Studio가 그 코드로 실행해 **그린 것**(단계별 도움 선택지·처음 값·작업 화면)과 App·SDK·OS 식별을 보고하면, Service가 후보 내용과 **자기가 그 코드로 받은 요청 기록**(강의 digest·단계·도움 방식 영수증·요청이 실어 간 도구 이름·종료 결과)을 맞춰 한 번만 판정한다. 모든 단계를 열어 봤는지, 완료된 요청이 있고 현재 단계가 실렸는지, 허용하지 않은 쓰기·셸·검색 도구가 없고 허용한 쓰기 도구는 있는지 본다. 요청 전 보고는 판정하지 않는다(미실행) | RUN-01/02, ENV-03, EDU-02 |
| 무효화 | 판정은 (버전, sha256)에 묶인다. 리허설 중 저장한 초안은 다른 후보가 되어 아무것도 물려받지 않는다. 통과 뒤 프로필의 허용 기능·모델 binding이 바뀌면 `다시 필요`로 보이고 확정할 수 없다 | VER-02 |
| 확정 | 그 후보의 **최신·통과·현재** 리허설로만 확정한다. 한 번 쓰고, 진행 중 수업은 바뀌지 않는다 | VER-01/02 |
| 대상 배포 | Service 설정 `HPS_LESSON_CONFIRMATION=require`이면 참여 코드 발급과 U3 수업 설정 전환이 확정 버전만 받는다(수업 기본 버전으로의 복귀는 막지 않음). 설정이 없으면 오늘 동작 그대로이며 강사 화면은 확정 여부를 계속 보여 준다. 운영 활성화는 별도 결정이다 | ENV-03, VER-01 |
| 실제 실행 | App이 두 런타임 모두 현재 단계(`x-hps-lesson-step`)와 그 단계가 허용한 도움 방식(`x-hps-help-mode`)을 턴 시작 때 한 번 정해 보낸다. 학생이 저장한 기준·결정은 그 단계의 다음 턴에 학생의 말로 표시되어 함께 간다. 진행 중 턴은 시작 때의 수업으로 끝나고 다음 턴이 새 버전으로 간다(U3) | EDU-01/02, RUN-03 |

**경계**: 도움 방식과 작업 화면은 교수 전략·작업 표면이며 도구 권한을 바꾸지 않는다(권한은 프로필과
`features` 좁히기만). agent-sdk 경로의 도구 좁히기는 여전히 정상 클라이언트에 대한 계약이다(REQ-M38) —
리허설의 도구 판정은 **요청이 실어 간 도구 이름**을 기록할 뿐 조작된 클라이언트에 대한 Service 경계가 아니다.
시각적 블록 편집기, 나머지 다섯 작업 화면(`canvas_editor`·`canvas_preview`·`evidence_note`·`coach_request`·
`metric_board`)의 학생 화면, 여러 대상 변형의 일괄 관리, 확정 요구의
운영 활성화는 남은 작업이다. 보고서가 여러 수업 기준을 나눠 쓰는 일은 G3다 — 이 단계는 턴마다 강의 digest가
기록되는 기존 U3 식별을 그대로 둔다. 실행 기록은 [테스트 G2 기록](../testing/chalk-authoring.md#g2-run-20260922).

<a id="g2-mission-20260922"></a>

#### G2 인수 보정 — 미션 작성 → 학생 과제 표시 → 실행 · 2026-09-22

G2 첫 구현은 `learning` 블록을 보존만 했고 학생 화면은 "미션이 정해지지 않았습니다."를 보였다. 원래 요구(바뀐
커리큘럼이 학생의 미션·도움·도구·실행을 바꾼다, SX-01·SX-56)의 핵심 공백이라 같은 경로 위에 채웠다. 스키마·검증기는
기존 `worker/src/lib/learning-design.ts`(`week`·`mission` 필수, 나머지 선택) 그대로다.

| 단계 | 계약 | 요구 |
|---|---|---|
| 편집 | `/authoring` "이번 주 미션 · 완료 조건"에서 **주차·미션 문장·완료 조건(문장 + 근거가 되는 기록 종류 8가지 중 하나)**을 켜고 편집한다. 기록 종류 이름은 학생 쪽 `KIND_LABELS`와 같은 말이다. 끄면 `learning`을 보내지 않는다(기존 수업은 그대로). 제목·목표로 미션을 대신 만들지 않는다. 주차·미션·빈 조건·기록 종류 누락은 저장 전에 강사 말로 막고, Service 검증기(점수 금지 포함)가 최종 판정한다 | SX-01, SX-55/56/59, BASE-04 |
| 보존 | `observe`·`never`·`evidence_types`·`source_kinds`·`reflection`은 이 화면에 칸이 없다. 연 그대로 `learning` 안에 되돌려 넣고, 이름과 개수를 "그대로 보존하는 학습 설계 항목"으로 보인다. 저장·재열기·버전 전체/단계 재사용·내보내기/가져오기가 모두 같은 규칙이다. 미션을 끄면 보존 항목도 빠진다는 확인을 먼저 받는다 | SX-56, #1036 |
| 차이 검토 | Service `lessonImpact`의 `learning`이 주차·미션·완료 조건 변화와 보존 항목 중 바뀐 키를 돌려준다. 작성 화면과 운영 보드 보내기 확인이 "학생 미션: 미션 없음 → 1주차 ‘…’", "완료 조건: … → …"로 보인다 | BASE-02, VER-01 |
| 후보·확정 | 리허설 상태에 "이 후보의 학생 미션", 확정 확인창과 버전 목록·운영 보드 설정 선택지에 미션이 붙는다 | VER-01 |
| 리허설 | App 보고(`hps-rehearsal-report/1`의 선택 필드 `mission`)는 학생 화면 **MissionHeader DOM에서 읽은** 주차 줄·미션 문장·완료 조건 글이다. Service는 후보의 `learning`이 그려야 할 글과 글자 그대로 비교한다. 미션이 있는 후보에서 다르면 `mission_mismatch`, 읽어 보내지 않으면(이전 App) `mission_not_reported`로 통과하지 못한다. 미션 없는 후보는 `none` — 미션 관련 준비 판정을 하지 않는다. 판정은 여전히 (버전, sha256)에 묶여 리허설 중 미션을 고친 초안은 새 후보다 | RUN-01/02, VER-02 |
| 실행 | 코치 문맥은 기존 `learningInstruction`이 턴의 lesson(바인딩)에서 만든다 — 선택 학생의 다음 턴부터 새 미션, 진행 중 턴은 시작 때 미션, 비선택·미연결 학생은 그대로. 완료 조건은 학생 화면에서 모두 ☐이며 근거 이벤트 없이 ✓를 그리지 않는다(SX-01 P0 원칙 유지) | EDU-01, RUN-03, SX-01 |

**편집 지원 범위**: 편집 = `week`·`mission`·`completion[]`(id는 자동). 보존만 = `observe`·`never`·`evidence_types`·
`source_kinds`·`reflection`, 단계의 `evidence`·`gate`. 이들의 편집 칸(설계 문서 SX-56이 계획한 Chalk 필드)은 남은 작업이다.

<a id="g2-step-ui-matrix"></a>

**`steps[].ui` 지원 표** (설계 [studio-learning-experience.md](../design/studio-learning-experience.md) `steps[].ui` 7종 기준):

| 값 | 학생 Studio | Chalk 선택 | 리허설 | 쓰는 곳 |
|---|---|---|---|---|
| (없음) → 대화 | 그림 | 기본 | 판정 | 모든 기존 수업 |
| `criterion_form` | 그림(기준 저장 → 다음 턴 문맥) | 선택 | 판정 | Mac A, 6주 예시 3·5·6주차 |
| `decision_form` | 그림(결정·이유 → 다음 턴 문맥) | 선택 | 판정 | Mac B, 6주 예시 1·2·4·5·6주차 |
| `canvas_editor`·`canvas_preview`·`evidence_note`·`coach_request`·`metric_board` | "이 Studio에서 아직 열 수 없음" 안내 | 이름 붙여 보존만 | `unsupported`(확정 불가) | 6주 SX-56 **예시 픽스처**(`worker/test/fixtures/session-design/week-1..6.json`)와 설계 문서뿐 |

2026-09-22 기준 실제 구성된 과정(코호트 프로필, `docs/curriculum/`)에는 다섯 값이 쓰이지 않으며, 이번 A/B 범위도
필요로 하지 않는다. 그래서 새 소비자를 만들지 않고 `unsupported` 리허설(확정 불가)과 로드맵 상태를 유지한다. 6주 과정을
실제 수업으로 올릴 때 이 다섯 화면이 선행 조건이다. 범용 시각 블록 편집기는 여전히 로드맵이다.

<a id="ver-03-instruction-diff"></a>

### VER-03 확정 전 안내 문구 줄 비교 · 2026-10-20

출처: CGP-AGENT-R-016(REQ-CGP-AGENT-28) 중 지시문 줄 비교, CGP-DS-R-029(REQ-CGP-DS-34). CGP-AGENT-D-014(DES-CGP-AGENT-28)는 같은 기준·후보의 항목별 변경을 안내 문구 비교 옆에 표시한다. 03의 저장 초안 비교(Service `lessonImpact`)와 대상이 다르므로 그 결과를 재사용하지 않는다.

| 항목 | 계약 |
|---|---|
| 위치 | `/authoring` 05 · 수업 버전 확정, 확정 버튼 바로 위 “안내 문구 바뀐 줄 — 지금 확정된 버전과 비교” |
| 비교 대상 | 기준 = `GET …/versions` 목록(최신순)에서 후보가 아닌 첫 확정 버전의 `GET …/versions/:v` `module.content`. 후보 = 이 후보의 리허설 상태 응답 `content`. 새 endpoint 없음 |
| 항목별 비교 | 768px 이상은 왼쪽 항목별 변경 / 오른쪽 안내 문구 비교, 작은 화면은 순서대로 세로 배치한다. 이름·소개, 모델·기능, 지시문, 자료, 승인 방식, 수업 기준과 기타 설정 중 바뀐 그룹만 표시한다. 승인 설정이 없는 버전에 설정을 만들어 넣지 않는다. 각 항목은 펼쳐 이전·새 값을 읽고 키보드로 긴 목록을 스크롤할 수 있다 |
| 동일 비교 기준 | 두 열 모두 같은 읽기에서 받은 기준 내용과 후보 내용을 사용한다. 객체 키 순서만 다른 것은 변경이 아니며 배열 순서는 보존한다. 안내 문구의 줄바꿈·한글 정규화는 줄 비교와 같다. 실패·재조회·확정 뒤 이전 그룹은 지운다 |
| 첫 확정 판정 | 목록이 잘리지 않았고(`truncated:false`) 확정 버전이 없을 때만 “첫 확정”이다. 목록이 잘렸는데 그 안에 확정 버전이 없으면 기준을 알 수 없으므로 비교 실패로 보고 확정을 막는다 |
| 안내 문구 | 단계마다 `[단계] 제목` 머리줄 + 그 단계 `instructions`(안내·실습) 줄. 머리줄에 번호를 넣지 않아 단계를 끼워 넣어도 뒤 단계 머리줄이 바뀐 줄로 나오지 않는다. 힌트·완료 기준·도움 방식은 옆의 항목별 변경 목록에서도 원래 값과 새 값을 확인한다 |
| 계산 | 화면에서 계산하는 순수 함수(`chalk/src/lib/instruction-diff.ts`). 공통 앞뒤를 떼고 가운데를 Myers 최단 편집으로 비교한다. CRLF·CR은 LF로, 끝의 줄바꿈 하나는 무시하고, 한글은 NFC로 맞춰 거짓 차이를 만들지 않는다. 같은 문구면 줄을 그리지 않고 “바뀐 줄이 없습니다”라고 적는다 |
| 큰 변경 | 바뀐 줄이 2000줄을 넘으면 줄 단위 비교를 하지 않고 “변경이 많아 줄 단위 비교를 생략했어요”라고 적는다. 전체를 지우고 새로 쓴 것처럼 그리지 않는다 |
| 표시 | 추가 줄: `+` 기호 + 밑줄 + 초록 바탕(14%). 삭제 줄: `−` 기호 + 취소선 + 빨강 바탕(14%). 화면 읽기 프로그램은 줄마다 “추가:”/“삭제:”/“변경 없음:”을 먼저 읽는다. 색만으로 구분하지 않는다. 공백만 다른 줄은 공백을 `·`/`→`/`⍽`로 보이고 “공백만 바뀜” 표시를 붙인다 |
| 접기 | 변경 없는 구간이 3줄보다 길면 변경 옆 한 줄씩만 남기고 “변경 없음 N줄 · 펼치기” 버튼으로 접는다. 키보드로 펼친다 |
| 확정 잠금 | 비교를 불러오는 중이거나, 실패하거나, 응답 형식이 예상과 다르면 확정 버튼이 꺼지고 꺼진 모양(점선 테두리, 바탕 없음)으로 보인다. 실패 문구와 “비교 다시 불러오기”를 보인다 |
| 기준 재확인 | 확정 버튼을 누르면 확정 직전에 최신 확정 버전을 다시 읽는다. 비교 뒤 다른 버전이 확정됐으면 확정하지 않고 “확정하지 않았습니다 — 비교한 뒤 다른 버전(…)이 확정됐습니다”를 보이며 새 기준으로 다시 비교한다. 확정 요청은 비교한 기준을 `compared_with`로 보낸다. **Service 쪽 검사(기대 기준과 다르면 거절)는 아직 없다** — 지금은 화면 검사만 있다 |
| 대비·크기 | 15px 본문, 글자 대비 9.4:1 이상, `+`/`−` 기호 5.8:1 이상(어두운 Chalk 테마. Chalk에는 밝은 테마가 없다) |

검증: [T-47](../testing/chalk-authoring.md#t-47-instruction-diff).

<a id="ch-01-first-run-audience"></a>

### CH-01 첫 실행 기본 대상 · 2026-10-26

출처: CGP-LEARN-R-014(REQ-CGP-LEARN-14), 화면 CGP-LEARN-D-014(DES-CGP-LEARN-14), 상위 기능 CGP-LEARN-029. 근거:
[Product Intent](../PRODUCT-INTENT.md) 6 *Adapt, do not script* — 이미 드러난 정보(강사가 한 번 답한 대상)에 맞추고 같은 질문을 되풀이하지 않는다.

| 항목 | 계약 |
|---|---|
| 위치 | `/authoring` 머리말 바로 아래 한 화면, 질문 두 개(학년대 · 과목). 모달이 아니다. 답했거나 ‘나중에’를 누른 브라우저에서는 다시 나오지 않고, ‘새 강의 만들기’ 옆 ‘기본 대상 바꾸기’로만 다시 연다 |
| 학년대 | 하나만 고른다: 유아 / 초 1–2 / 초 3–4 / 초 5–6 / 중 / 고 / 성인 |
| 과목 | 여러 개 고른다. 기본 목록(국어·수학·사회·과학·영어·정보·미술·음악·체육)에 강사가 과목을 직접 추가하고 ‘빼기’로 지운다. 추가한 과목은 NFKC로 맞추고 제어·양방향·폭 없는 문자를 지운 뒤 20자, 12개까지. 같은 이름(대소문자 무시)은 다시 추가하지 않는다. 글자는 텍스트로만 그린다 |
| 미리 채우기 | ‘새 강의 만들기’로 만든 강의에만: 대상 = `학년대 · 과목1, 과목2`, `audience_tier` = 초 1–2·3–4·5–6 → `lv1`, 중·고 → `lv2`, 성인 → `adult`, 유아 → 비움(Service 어휘에 맞는 단계가 없다). 연 초안·가져온 파일·버전 재사용·돌아보기 다음 초안은 자기 값을 그대로 둔다 |
| 강의마다 편집 | 커리큘럼에 ‘대상 단계’ 선택(정하지 않음/초등 lv1/중·고 lv2/성인 adult)을 둔다. 비우면 저장 본문에 `audience_tier` 키를 보내지 않는다. 이 화면이 모르는 저장된 값은 ‘지원 전 값 유지: …’로 보존한다 |
| 건너뛰기 | ‘나중에’(조용한 글자 버튼)는 건너뛴 것만 기록한다. 대상과 `audience_tier`는 비어 있고 기본값을 넣지 않는다. 다시 연 질문에서 ‘나중에’는 저장한 답을 바꾸지 않는다 |
| 저장 위치 | 이 브라우저의 `localStorage` `chalk.instructor-defaults/1`(학년대·과목만; 토큰·ID 없음). Service에 강사 기본값 저장소가 없고 Chalk는 KV에 쓰지 않는다(ARC-01). 저장소를 쓸 수 없으면 그 페이지에서만 기억하고 다음 방문에 다시 묻는다. 읽은 값 중 목록에 없는 학년대·과목은 버리고, 깨진 값이면 다시 묻는다 |
| 화면 | 선택지 44px 이상, 글자 14px, 상태는 기본 radio/checkbox 표시로도 보인다(색만으로 구분하지 않음). 375px·1280px에서 가로 스크롤 없음. 단계·‘다음’·모달 없이 질문 두 개와 ‘저장’·‘나중에’가 한 화면에 함께 보인다. ‘나중에’는 바탕도 보이는 테두리도 없는 글자 버튼이고 ‘저장’만 채운 버튼이다. 키보드로 고른 선택지에는 2px 이상 포커스 링이 보인다(CGP-LEARN-D-014) |

이 행이 주장하지 않는 것: 기기·브라우저를 넘는 기본값 공유(Service 계약 없음), Studio의 Chalk 도구(`chalk_*`)가 이 값을 읽는 것, 블록 고르기(CGP-LEARN-R-012)의 과목 분류.

검증: [T-48](../testing/chalk-authoring.md#t-48-first-run-audience).

### 완료 조건 도우미 — 무엇을 만들면 끝인가 (CGP-LEARN-R-015) · 2026-10-26

출처: CGP-LEARN-R-015(REQ-CGP-LEARN-15), DES-CGP-LEARN-15, 상위 CGP-LEARN-029. [Product Intent](../PRODUCT-INTENT.md#studio의-product-intent) PI#5·PI#7. "루브릭"은 점수표가 아니라 관찰할 수 있는 완료 조건 목록이다(OUT-05, SX-35).

| 항목 | 계약 |
|---|---|
| 문장 형태 | `/authoring` "이번 주 미션 · 완료 조건"의 각 행 이름은 “완료 조건 — 무엇을 만들면 끝인가요?”, 자리 표시 예시는 “예: 첫 화면 시안 1개를 만들면 끝”이다. 행마다 “‘만들면 끝’ 문장으로” 버튼이 만들 것(“첫 화면 시안 1개”)을 “첫 화면 시안 1개를 만들면 끝”으로 바꾼다(을/를은 받침으로 고른다). 이미 “…끝”으로 끝나면 그대로 두고, “…한다/…해요/…하면” 같은 문장은 이어 붙이지 않고 직접 고치라고 안내한다. 버튼을 누를 때만 바꾼다 |
| 점수·등급 거절 | 완료 조건 글에 점수·등급 말이 있으면 저장·버전 고정 전에 그 칸을 가리키며 “완료 조건에 ‘…’ 같은 점수·등급 말은 넣지 않습니다. 무엇을 만들면 끝인지 적으세요.”로 막는다. 대상: 숫자 뒤 `점`(10점·3 점), 점수·배점·만점·감점·가점·총점·득점·평점·채점, 등급, 우수, 미흡, SX-35 금지 라벨 6개(개선 필요, 낮음/높음, 상위 N%, 역량 부족, AI 활용 고수, 성장 점수). 맨 `점`은 막지 않는다 — 차이점·장점·관점·점검·점선은 관찰할 수 있는 말이다 |
| 우회 방지 | 검사 전에 NFKC로 맞추고(전각 숫자 포함) 제어·폭 없는·양방향 문자, U+2028/2029, BOM을 지운다. `등\u200B급`도 등급이다 |
| 서버 쪽 | Chalk 전달기(`chalk/src/routes/forward.ts`)가 `PUT /admin/cohorts/:id/authoring/:course` 본문의 `content.learning.completion[].text`를 같은 검사기로 본다. 걸리면 422 `{error:{type:"validation", field:"content.learning.completion[i].text"}}`로 답하고 Service에 보내지 않는다. 깨끗한 초안은 바이트 그대로 보낸다. JSON이 아닌 본문은 Service 검증기에 맡긴다 |
| 표시 | 완료 조건은 그대로 평범한 목록 행이다. 점수 열·수준 머리글이 없다(DES-CGP-LEARN-15). 학생 화면은 기존대로 모두 ☐이다 |
| 범위 밖 | Service 검증기는 `learning` 안의 점수 키만 거절하고 글은 보지 않는다. 이 변경 전에 저장된 초안을 API로 바로 고정하는 경로(`PUT …/versions/:v`)는 Chalk가 본문을 받지 않으므로 화면 검사만 있다. 단계별 “완료 기준”(`steps[].acceptance`)은 이 행의 범위가 아니다 |

검증: [T-49](../testing/chalk-authoring.md#t-49-completion-checklist). 표시(DES-CGP-LEARN-15)는 [T-50](../testing/chalk-authoring.md)이 실제 페이지의 계산된 배치로 잰다.

<a id="ch-08-approval-preset"></a>

### CH-08 수업 버전별 AI가 묻는 방식 (CGP-AGENT-R-001) · 2026-11-04

출처: CGP-AGENT-R-001(REQ-CGP-AGENT-01a), DEC-11(수업 버전마다 하나, 단계별 아님). Service 계약은 hypeproof-service #323(service-v2026.11.04-1), Studio 표시는 [REQ-E1a](../studio-requirements.md). 근거: [Product Intent](../PRODUCT-INTENT.md) PI#2·PI#5 — 학생이 보는 승인 방식은 강사가 고른 값 그대로다.

| 항목 | 계약 |
|---|---|
| 위치 | `/authoring` ‘수업 AI 설정’(CH-09)의 ‘기능·승인’ 구역, 기능 고르기 아래 `fieldset#approval-fields`(legend “AI가 묻는 방식 — 이 수업 버전에 하나”). 선택지는 기본 radio이고 이름 아래 설명 한 줄이 radio의 `aria-describedby`다. 행 높이 44px 이상, 이름 14px 이상, 375px에서 가로 스크롤 없음 |
| 선택지 | 맨 위 ‘기본(학습자 앱 기본값)’ = 저장 본문에 `approval_preset` 키를 보내지 않는다. 그 아래는 Service 카탈로그 순서(엄격한 것부터): 항상 묻기(`always_ask`) · 바꾸기 전에 묻기(`before_changes`) · 중요한 것만 묻기(`important_only`). 이름과 설명은 Service가 보낸 글자를 텍스트로만 그린다 |
| 카탈로그 | 이미 하는 기능 목록 읽기(`GET …/features/:profile`)의 `approval_presets`. ‘수업 기능 목록 불러오기’ 전과 코호트·프로필·수업 ID를 바꾼 뒤에는 닫혀 있다. 닫힌 id 세 개 밖의 항목(예: 전부 허용)은 Service가 보내도 보이지 않는다. `approval_presets`가 없는 Service면 닫힌 채 “이 Service는 아직 승인 방식을 받지 않습니다. 기본으로 둡니다.”를 보인다 |
| 도움말 | “고르지 않으면 학습자 앱의 기본값을 따릅니다. 미성년자 수업(초등·중·고)의 기본은 ‘중요한 것만 묻기’입니다. 후보로 고정하면 그 버전의 방식은 바뀌지 않고, 바꾸려면 새 버전을 만듭니다.” 기본값은 학습자 앱이 정한다(성인 좌석의 기본값은 Jay 2026-11-04 결정에 따라 Studio에서 따로 바뀌는 중이다). Chalk는 값을 대신 넣지 않는다 |
| 보존 | 연 초안·가져온 버전의 값(문자열 id)은 카탈로그를 읽기 전에도 ‘저장된 값: …’으로 보이고 다음 저장에 그대로 간다. 카탈로그에 없는 저장된 값은 ‘지금은 고를 수 없는 값(그대로 둠): …’으로 보이고 Chalk가 지우거나 바꾸지 않는다. Service는 그 값을 저장에서 400으로 거절하고, 화면은 “이 수업의 AI가 묻는 방식은 지금 고를 수 없는 값입니다. ‘AI가 묻는 방식’에서 다른 방식이나 기본을 고른 뒤 저장하세요.”를 보인다. 문자열이 아닌 값은 버린다 |
| 바뀌는 내용 | 비교 목록(`impact`)에 “AI가 묻는 방식: <이전> → <다음>” 한 줄. 없음은 ‘기본(학습자 앱 기본값)’ |
| 고정된 버전 | 리허설 상태 상자에 “이 후보의 AI가 묻는 방식: … — 고정된 버전이라 바뀌지 않습니다”, ‘버전 확인’·고정 뒤에 “이 버전의 AI가 묻는 방식: … (고정됨)”. 둘 다 글자이고 조작할 칸이 없다 |

이 행이 주장하지 않는 것: 학습자 앱이 실제로 묻는 방식(REQ-E1a, Studio), 성인 기본값(Studio의 다른 행), Service 쪽 검증(#323). 카탈로그를 읽기 전에는 Chalk 안의 같은 세 이름으로 보인다.

이름과 설명의 정본은 Service 카탈로그(`lesson-approval-preset.ts`) 하나다(CGP-AGENT-R-019). Chalk 선택지와 Studio 조종석 라벨은 Service가 보낸 글자를 그대로 그린다. 계약 파일은 `chalk/test/fixtures/approval-preset-catalog.json`이고, 같은 파일이 Service 시험 자료(`worker/test/fixtures/`)에 그대로 들어 있어 Service 시험(APR-07)이 카탈로그와 항목별로(id·순서·이름·설명) 비교한다. Studio의 `chalk/test/approval-preset-drift.test.mjs`는 Chalk의 카탈로그 전 이름, 도움말의 기본값 이름, Studio 시험 파일의 사본을 이 파일과 비교한다. CI는 이 파일과 Service 시험에 기댄다. 형제 `hypeproof-service` 체크아웃(또는 `HYPEPROOF_SERVICE_DIR`)이 있으면 Service 원문과도 직접 비교하지만 그것은 보조다.

검증: [T-51](../testing/chalk-authoring.md#t-51-approval-preset).

<a id="ch-09-ai-settings"></a>

### CH-09 수업 AI 설정 한 화면 (CGP-AGENT-R-015, CGP-AGENT-D-013, CGP-KNOW-R-037, CGP-KNOW-D-037) · 2026-11-10

출처: CGP-AGENT-R-015(REQ-CGP-AGENT-27), CGP-AGENT-D-013(DES-CGP-AGENT-27), CGP-KNOW-R-037(REQ-KNOW-70), CGP-KNOW-D-037(DES-KNOW-70). 새 저장소를 만들지 않는다. 화면은 `/authoring` 폼이 저장하던 필드를 한 곳에 모으고, DEC-30(2026-11-10, Jay 확정)으로 Service 수업 계약에 생긴 `assistant.role`, `assistant.tone`, `starters`를 더한다(Service 계약: hypeproof-service#348).

| 항목 | 계약 |
|---|---|
| 위치와 순서 | `fieldset#ai-settings`(legend “수업 AI 설정”) 안에 접을 수 있는 구역 일곱 개가 이 순서로 있다: 정체성 → 지시문 → 모델·처리 수준 → 기능·승인 → 시작 문장 → 학생 스킬 카드(CH-13) → 미리보기. 구역 이동 링크(`#ai-nav`)도 같은 순서이고 1024px 이상에서는 위에 붙어 따라온다. 구역 머리글과 이동 링크는 높이 44px 이상 |
| 정체성 | `assistant.display_name`(이 수업의 AI 이름, 40자, 한 줄). 비우면 코호트 기본 규칙. DEC-30: `assistant.role`(AI 역할, 한 줄 80자, 글자 수 표시, 비우면 키를 보내지 않음)과 `assistant.tone`(AI 말투, 라디오 44px 행). 말투 선택지·한국어 이름·`minor_safe`는 Service가 기능 읽기에 싣는 `assistant_tones`에서 그대로 가져오고(닫힌 4개), 고르지 않음 = ‘코호트 기본’은 키를 보내지 않는다. `minor_safe`가 거짓인 말투 행에는 미성년자 수업에서 적용되지 않는다는 안내가 붙고, 대상 단계가 초등·중·고(lv1·lv2)이면 선택한 말투 옆에 경고가 나온다(적용 여부 판단은 Service가 한다). 역할·말투는 `assistant` 블록 안에 있으므로 AI 이름 없이는 저장되지 않고 이름 칸으로 안내한다. 도구 권한·모델·AI 고지를 바꾸지 않는다 |
| 지시문 | 단계별 `steps[].instructions`(안내·실습), 힌트, 완료 기준과 단계 도움 정책. 수업 진행 순서 편집기가 이 구역으로 옮겨 왔다. 수업 전체용 지시문 칸은 Service에 없어 만들지 않는다 |
| 모델·처리 수준 | `model`(기본·허용 목록)과 `model.effort`. 기존 불러오기·고르기 동작 그대로 |
| 기능·승인 | `features.allowed`(줄이기만)와 `approval_preset`(CH-08). 기존 동작 그대로 |
| 시작 문장 | `starters`: 학생 Studio에서 고칠 수 있는 제안(자동으로 보내지지 않음). 한 줄 입력 4개(각 80자, 글자 수 표시), 빈 줄은 저장하지 않고 남은 문장은 순서를 유지한다. 모두 비면 키를 보내지 않는다(`starters: []`는 보내지 않음). 같은 문장(NFKC, 대소문자 무시)은 입력하는 동안 경고하고 저장 전에 막는다. CGP-KNOW-R-037: 학생이 시작 문장·자료로 수업 내용을 끌어낼 수 있다는 안내를 이 구역과 ‘시작 예제·자료’ 칸 옆에 둔다 |
| 학생 스킬 카드 | CH-13. `skill_cards`: 카드마다 이름·한 줄 설명·시작 프롬프트. 기능 읽기의 `skill_cards` 한도(개수·글자 수·줄 수)를 따른다. 세 칸을 모두 채운 카드만 저장하고, 카드가 없으면 키를 보내지 않는다 |
| 미리보기 | 읽기 전용 목록(`dl`, 조작 칸 0개): AI 이름, AI 역할, AI 말투, 지시문(단계 수·안내를 쓴 단계 수), 모델, 처리 수준, 쓸 수 있는 기능, AI가 묻는 방식, 시작 문장, 학생 스킬 카드. 저장하는 `content()`에서 만들므로 저장될 값과 같다. 고정된 버전을 ‘버전 확인’·고정으로 열면 “고정된 버전 … — 읽기 전용” 목록(역할·말투·시작 문장 포함)이 따로 생기고, 이후 초안을 고쳐도 바뀌지 않는다. 리허설 후보 읽기(04)에도 고정된 역할·말투와 시작 문장이 나오고, 확정 전 비교(03)는 Service의 `assistant_role`·`assistant_tone`·`starters` 변경을 한 줄씩 말한다. “학생으로 미리보기”는 아래 리허설(04)로 가는 링크다 |
| 저장 의미 | 초안 저장, 후보 고정, 리허설, 확정, 새 버전 규칙은 바뀌지 않는다. 고정한 버전은 편집 대상이 아니다 |
| 저장 전 이탈 | 편집한 채 닫으려 하면 브라우저 확인이 뜬다 |
| 구버전 Service | 기능 읽기에 `assistant_tones`가 없으면(DEC-30 이전 Service) 역할·말투·시작 문장 입력과 이동 링크를 숨기고 저장에도 싣지 않는다. 읽기 전에는 보이며, Service가 새 키를 400(`invalid session-design fields`)으로 거절하면 세 값을 비우라는 한국어 안내를 보인다. 역할·말투·시작 문장 값 오류의 400도 각각 한국어 안내로 바꾼다. 기존 ‘시작 예제·자료’(`starter`)는 학생이 처음 여는 자료이지 시작 문장이 아니다. 구역은 모든 너비에서 접을 수 있다(아코디언 자동 접힘은 하지 않는다) |

검증: [T-52](../testing/chalk-authoring.md#t-52-ai-settings).

<a id="ch-10-ai-assist"></a>

### CH-10 AI에게 설정 부탁하기 (CGP-AGENT-R-014, CGP-AGENT-D-012) · 2026-11-11

출처: CGP-AGENT-R-014(REQ-CGP-AGENT-26), CGP-AGENT-D-012(DES-CGP-AGENT-26). Jay 승인 2026-11-11. Service 쪽(`POST /admin/cohorts/:cohort/authoring/:course/proposal`, hypeproof-service#370)은 허용된 키의 `{key, before, after}` 제안만 돌려주고 초안을 쓰지 않으며, 플래그 `HPS_AUTHORING_ASSISTANT`가 꺼져 있으면 404다. Chalk는 그 요청을 전달만 한다(`@hypeproof/service-contracts` 0.1.2의 강사 엔드포인트 허용 목록).

| 항목 | 계약 |
|---|---|
| 위치 | ‘수업 AI 설정’(`fieldset#ai-settings`) 맨 위 `div#assist`. 한 줄이 아니라 글 상자 하나(`textarea#assist-text`, 300자 제한, 글자 수 표시)와 ‘제안 받기’ 버튼 하나. 같은 상자를 다시 쓰는 다른 입력 칸은 없다. 이 상자를 고쳐도 초안은 ‘수정됨’이 되지 않는다 |
| 보임 | 저장된 초안(revision 1 이상)을 연 뒤 Service에 빈 본문 `POST`를 한 번 보내 확인한다(꺼져 있으면 404, 켜져 있으면 요청 검증 400이며 모델 호출도 비용도 없다). 404이면 상자를 숨기고, 보내다 404가 와도 숨긴다 |
| 쓸 수 있을 때 | 저장된 초안이 열려 있고, 저장하지 않은 편집이 없고, 고정된 버전 요약(‘버전 확인’)을 보고 있지 않을 때만. 아니면 칸과 버튼을 막고 이유를 한 줄로 말한다 |
| 제안 카드 | 항목 / 이전 / 새 값 표. 항목 이름은 페이지가 이미 쓰는 이름(미리보기 줄 이름, 단계 편집기의 라벨 ‘단계 N · 안내·실습’)이고 값은 미리보기와 같은 말로 보인다. 값은 모두 글자(`textContent`)로만 넣는다. ‘적용’(기본 버튼)과 ‘버리기’. 카드를 보이는 것만으로는 폼도 Service도 바뀌지 않는다. 375px에서는 표가 항목마다 세로로 쌓인다 |
| 적용 | 제안된 키만 폼에 채우고 기존 ‘초안 저장’ 경로로 저장한다. `expected_revision`은 제안이 기준으로 삼은 revision이다. 성공하면 카드를 닫고 “적용하고 저장했어요 · revision N”. 저장이 409이면 폼을 원래대로 되돌리고 “설정이 바뀌어서 다시 제안을 받아 주세요.”. 다른 실패도 폼을 되돌리고 “적용하지 못했어요. 설정은 그대로예요.” |
| 버리기 | 카드를 닫는다. 아무것도 쓰지 않는다 |
| 한도·오류 | 429 “오늘 AI 제안 한도를 다 썼어요. 내일 다시 부탁해 주세요.”, 제안이 없으면 구체적으로 적어 달라는 안내, 그 밖의 오류는 “아무것도 바뀌지 않았어요”로 시작하는 차분한 문장. 문구는 에이전트가 정했다 |

검증: [T-53](../testing/chalk-authoring.md#t-53-ai-assist).

<a id="ch-11-plan-section"></a>

### CH-11 계획서 부분 고치기 (CGP-ART-R-004, CGP-ART-D-004) · 2026-11-13

출처: CGP-ART-R-004(REQ-ART-04), CGP-ART-D-004(DES-ART-04). Jay 승인 2026-11-13: 수업 AI 설정 부탁하기(CH-10)의 확장으로 새 Haiku 지시문 하나를 이 범위에만 허용했다. Service 쪽은 `POST /admin/chalk/cohorts/:cohort/courses/:course/plan/section-revision`(hypeproof-service#433)이다. 플래그 `HPS_AUTHORING_ASSISTANT`, 강사별 하루(KST) 비용 상한 US$0.20, 비용 장부를 CH-10과 같이 쓴다. 꺼져 있으면 404다. 기록에는 결과·토큰 수·비용만 남는다.

| 항목 | 계약 |
|---|---|
| 위치 | `/authoring` 편집 폼 아래 `fieldset#plan-view` ‘계획서 · 부분 고치기’. ‘지도안’·‘운영 계획안’ 중 하나를 골라 ‘계획서 불러오기’로 기존 `GET …/plan?file=`을 읽는다. 계획서가 없으면 Studio 강사 모드에서 먼저 만들라고 안내한다 |
| 보임 | 저장된 초안을 연 뒤 빈 본문 `POST …/plan/section-revision`을 한 번 보낸다. 꺼져 있으면 404, 켜져 있으면 요청 검증 400이 오고, 어느 쪽이든 모델 호출과 비용은 없다. 404이면 숨긴다. 보내다 404가 와도 숨긴다 |
| 그리기 | 계획서 HTML은 `DOMParser`로 읽고 정해진 태그만 다시 만든다. 속성은 `data-chalk-*`만 남는다. `style`·링크·그림·스크립트·이벤트 속성은 이 페이지에 들어오지 않는다. 바탕은 밝은 종이(흰 바탕, 진한 글자)다 |
| 고를 수 있는 부분 | `data-chalk-section`이 하나뿐인 절 전체. 그리고 그 절 안에서 `data-chalk-objective`·`-evidence`·`-move`·`-stuck`·`-risk`·`-material`·`-block`·`-consent`·`-step` 중 값이 그 절 안에서 하나뿐인 요소. Service와 같은 규칙이다. 칸 표식(`-field`·`-role`·`-requires`·`-forbids`)은 고를 수 없다. 고를 수 있는 부분은 모두 `tabindex=0`이다 |
| 테두리와 버튼 | 마우스를 올리면 가장 안쪽 부분에 1px 테두리가 생긴다(종이 대비 3:1 이상, 고대비 모드에서는 `Highlight`). 눌러 고르거나(마우스·터치) Tab으로 옮기면 그 부분이 선택되고, 테두리와 함께 부분 오른쪽 위(논리 방향의 끝)에 ‘이 부분 고치기’(44px)가 나타난다. 마우스만 올려서는 버튼이 나타나지 않는다(REQ-CHALK-ROW-ACTIONS, 아래 결정 참고) |
| 요청 칸 | ‘이 부분 고치기’나 선택한 부분에서 Enter를 누르면 그 부분 바로 아래에 요청 칸이 열린다. 제목은 ‘‘{부분 이름}’ 고치기’다. 글 상자 하나(500자, 글자 수 표시)와 ‘고쳐 달라고 하기’·‘취소’가 있다. Esc나 취소를 누르면 닫히고 초점이 그 부분으로 돌아간다. 글자를 조합하는 중의 Enter는 아무것도 하지 않는다. 글자 크기는 14px 이상이다 |
| 보내기 | `{at:{file, section, marker?:{name,value}}, request, expected_revision, request_id}`를 보낸다. 위치는 표식 키로만 보내고 줄 번호나 문자 위치는 보내지 않는다. 저장된 초안이 열려 있고, 저장하지 않은 편집이 없고, 고정된 버전 요약을 보고 있지 않을 때만 보낼 수 있다 |
| 결과 | Service가 고른 부분만 바꾸고 나머지 바이트는 그대로 둔 채 다음 초안 revision으로 저장한다(FB-02 검사, FB-05 기록: `chalk_feedback`·`chalk_feedback_anchors`·`chalk_feedback_revisions`). Chalk는 저장된 초안을 다시 읽고(바뀐 `plan_ref`를 덮어쓰지 않으려고) 계획서를 다시 그린 뒤 기존 비교 `GET …/diff?file=&from=&to=`의 바뀐 곳을 위치 / 이전 / 새 내용 표로 연다. 고친 부분에는 표시가 남고 초점은 비교 제목으로 간다 |
| 거절·오류 | 409 “계획서나 초안이 그사이 바뀌었어요…”, 429 “오늘 AI 부탁 한도를 다 썼어요…”, 422(브라우저와 서버가 다르게 읽을 수 있는 표기(태그 안의 폼 피드, `<textarea>`·`<svg>`·`<math>`·`<template>`, 본문의 `<style>`·`<title>` 포함), `url(data:image…)` 말고 자원을 불러오는 CSS(`image-set()`·`@import`·`@font-face` 등), 허용 목록 밖의 요소·속성(스타일 요소·속성 포함), 새 주석, 그 부분에 없던 링크·도구, 하지 않을 개입·위험·동의 항목이나 금지 도구를 빼거나 바꾸거나 옮김, 안전 수준 낮춤, 고른 표식이 하나가 아니게 됨, 모양·형식 위반) “AI가 고친 내용이 계획서 규칙에 맞지 않아 넣지 않았어요…”, 400 고를 수 없는 부분, 413 너무 긴 부분, 바뀐 것 없음, 그 밖의 오류. 모두 아무것도 바뀌지 않았다고 말한다. 문구는 에이전트가 정했다 |
| 학생 내용 | 모델에는 강사의 요청과 고른 부분의 HTML만 간다. 학생 기록·명단·참여 코드·사용량은 읽지도 보내지도 않는다 |

검증: [T-54](../testing/chalk-authoring.md#t-54-plan-section).

<a id="ch-12-block-chip"></a>

### CH-12 블록 꼬리표 (CGP-LEARN-R-004, CGP-LEARN-D-004) · 2026-11-14

출처: CGP-LEARN-R-004(REQ-CGP-LEARN-04), CGP-LEARN-D-004(DES-CGP-LEARN-04). Service 쪽(hypeproof-service#461)은 단계의 `ui`(종류) 옆에 `ui_version`·`ui_params`를 두고, 확정(VER-01)할 때 버전과 설정값을 고정한다. 카탈로그(`hps-step-ui-catalog/1`)는 종류 → 버전 → 설정 범위·설정 묶음(preset)이며 기존 일곱 종류가 v1, 설정 없음, ‘기본’ 묶음 하나로 시작한다. 범위를 벗어난 값은 저장과 확정에서 `field`(예: `steps.s-2.ui_params.prefix_length`)를 붙인 400으로 거절된다.

| 항목 | 계약 |
|---|---|
| 위치 | 단계마다 ‘학생 작업 화면’ 선택 아래 `small.ui-chip`. 블록이 없는 단계에는 없다 |
| 내용 | `종류 · v<버전> · <설정 묶음 이름>`. 고정된 단계(다시 연 버전에서 가져온 `ui_version`)는 그 값을, 아직 고정되지 않은 단계는 카탈로그의 최신 버전과 “(확정할 때 고정)”을 보인다. 설정값이 어떤 묶음과도 같지 않으면 “직접 설정”. 카탈로그를 읽기 전(기능 목록 읽기 전)에는 “종류 · 버전은 확정할 때 고정” |
| 카탈로그 | 기존 `GET …/features/:profile` 응답의 `step_ui_catalog`. 강사만 읽는다 |
| 종류를 바꾸면 | 그 단계의 이전 종류 `ui_version`·`ui_params`는 저장 내용에서 빠진다(새 종류는 확정할 때 고정). 원래 종류로 되돌리면 원래 값이 그대로 돌아온다 |
| 학생 화면 | 종류 ID·버전·설정값을 보이지 않는다(Studio 쪽은 별도 변경) |
| 모양 | 14px 이상, 토큰, 논리 속성, 읽기 전용 |

검증: [T-55](../testing/chalk-authoring.md#t-55-block-chip). 설정이 있는 두 종류(상자 여백 탐색, 단계 넘겨 보기)의 편집은 [CH-14](#ch-14-block-settings).

<a id="ch-13-skill-cards"></a>

### CH-13 학생 스킬 카드 (CGP-AGENT-R-020) · 2026-11-14

Source: CGP-AGENT-R-020 (REQ-CGP-AGENT-36). Jay approved the change to the lesson contract on 2026-11-14. The Service contract is `skill_cards` on `hps-session-design/1` (hypeproof-service#488, `worker/src/lib/lesson-skill-cards.ts`). A card is learner-facing text, like `starters`. It is never part of the coach's lesson JSON, and Studio never shows the coach's SKILL.md or `Profile.skills`.

| Item | Contract |
|---|---|
| 위치 | ‘수업 AI 설정’에서 시작 문장 다음 구역 `details#ai-skill-cards` “학생 스킬 카드”, 이동 링크 `#ai-nav-skill-cards` |
| 한도 | 기능 읽기의 `skill_cards`(`max_count` 6, `name_max` 30, `summary_max` 80, `prompt_max` 300, `prompt_max_lines` 6)로 카드 줄 수·`maxlength`·글자 수 표시를 정한다. 읽기 전에는 같은 기본값으로 보인다 |
| 카드 | 이름(한 줄), 한 줄 설명(한 줄), 시작 프롬프트(여러 줄, 최대 줄 수). 학생 Studio의 ‘이 수업의 스킬’에 보이고, 학생이 ‘써 보기’를 누르면 프롬프트가 입력창에 들어간다. 자동으로 보내지지 않는다 |
| 저장 | 세 칸을 모두 채운 카드만 순서대로 저장하고, 빈 카드는 버린다. 카드가 없으면 키를 보내지 않는다(`skill_cards: []`는 보내지 않음). 앞뒤 공백은 지운다 |
| 막는 것 | 한 칸만 빈 카드, 한도를 넘는 길이·줄 수, 줄 앞뒤 공백·보이지 않는 문자, 링크 스킴(`https:`, `javascript:` 등), 앞 카드와 같은 이름(NFKC, 대소문자 무시)은 저장을 막고 그 칸에 초점을 두며 “카드 N번의 …” 한국어 안내를 보인다. 같은 이름은 입력하는 동안에도 경고한다 |
| 보여 주기 | 미리보기, 리허설 읽기(“이 후보의 학생 스킬 카드: …”), 고정된 버전 요약(나중 편집을 따라가지 않음), 변경 영향(“학생 스킬 카드: 이전 → 새 이름 목록”) |
| 구버전 Service | 기능 읽기에 `skill_cards`가 없으면 구역과 이동 링크를 숨기고 저장에 싣지 않는다 |
| 크기 | 입력 칸·이동 링크·구역 머리글 44px, 1280px과 375px에서 가로 스크롤 없음 |

검증: `chalk/test/skill-cards.browser.mjs` (headless Chromium, 1280 and 375 px). `chalk/test/ai-settings.browser.mjs` now expects the seven-section order.

<a id="ch-14-block-settings"></a>

### CH-14 블록 설정 편집 (CGP-LEARN-R-005, CGP-LEARN-R-006) · 2026-11-15

출처: CGP-LEARN-R-005(`stage_stepper` v1의 `text_list`), CGP-LEARN-R-006(`box_spacing` v1, 첫 설정형 블록). Service 쪽은 hypeproof-service#509·#510이다. 카탈로그는 `box_spacing` v1에 설정 묶음 셋(기본 / 넉넉하게 / 촘촘하게), `stage_stepper` v1에 2–8개의 `{title ≤ 40, sentence ≤ 60}` 목록을 둔다. 저장과 확정은 단계 글마다 한 줄 안전 문자 규칙과 링크 규칙을 적용하고, 어긋나면 `field`(예: `steps.s-2.ui_params.stages[1].sentence`)와 `reason: invalid_step_ui`를 붙인 400으로 거절한다. 학생 화면은 Studio 쪽(#4166)이 그린다.

| 항목 | 계약 |
|---|---|
| 고를 수 있는 때 | ‘학생 작업 화면’ 선택에 “상자 여백 탐색”과 “단계 넘겨 보기”가 나오는 것은 기능 목록 읽기의 `step_ui_catalog`가 그 종류를 이 화면이 편집할 수 있는 모양으로 줄 때뿐이다. 읽기 전이거나 그 종류가 없는 Service에서는 고를 수 없다(저장이 거절되기 때문) |
| 이미 저장된 값 | 고를 수 없을 때 저장된 블록은 “저장된 값 유지: <이름> (…)”으로 남고 설정값은 그대로 저장된다. 읽기 전에는 “‘수업 기능 목록 불러오기’ 뒤에 고칠 수 있음”, 그 종류가 없는 Service에서는 “이 Service에서 아직 고칠 수 없음” |
| Studio 버전 안내 | 고를 수 있을 때 선택지 이름 끝에 “ — 학생 Studio 최신 버전 필요”가 붙고, 그 종류를 고르면 선택 아래에 “학생 Studio를 최신으로 업데이트해야 보여요. 좌석별 Studio 버전은 ‘수업 운영’ 화면의 버전 칸(‘업데이트 필요’ 표시)에서 확인할 수 있어요.”가 보인다. 버전 번호를 지어내지 않는다(CGP-SHELL-R-034의 좌석 버전 표시를 가리킨다) |
| 상자 여백 탐색 | “시작 상태” 선택 하나. 선택지는 카탈로그의 설정 묶음 이름뿐이고 숫자를 직접 적는 칸은 없다. 고른 묶음의 값 전체를 `ui_params`로 저장한다. 새로 고르면 “기본”에서 시작한다. 가져온 값이 어떤 묶음과도 같지 않으면 첫 선택지 “지금 값 유지 (직접 설정)”로 그 값을 그대로 둔다 |
| 단계 넘겨 보기 | “단계 목록”에 줄마다 제목(최대 40자)과 한 문장(최대 60자), 글자 수 표시, “이 단계 빼기”. 아래에 “단계 추가”와 “N / 8단계”. 추가는 카탈로그의 최대(8)에서, 빼기는 최소(2)에서 멈춘다. 새로 고르면 빈 줄 둘로 시작한다. 앞뒤 공백은 지우고 순서대로 `ui_params.stages`로 저장한다. 빈 칸·링크 같은 판정은 Service가 하고 이 화면은 같은 규칙을 따로 두지 않는다 |
| 글 다루기 | 단계 글은 입력 칸의 값으로만 다룬다. HTML로 해석하지 않는다(`<img onerror>` 제목도 글자 그대로) |
| 거절 표시 | 400 `invalid_step_ui`의 `field`가 가리키는 입력 칸에 `aria-invalid`와 “확인 필요: <이유>”를 붙이고 초점을 둔다. 상태 줄에는 “— ‘<단계 제목>’ 단계 · 단계 목록 N번의 한 문장: <이유>. 편집은 보존됐습니다.” 이유: 글자 수, 개수, 링크, 앞뒤 공백, 한 줄·보이지 않는 문자, 읽을 수 있는 글자, 비어 있음. 다음 입력에서 표시를 지운다. 화면에 없는 단계나 읽을 수 없는 경로는 아무 칸도 표시하지 않고 거절 문장만 보인다 |
| 종류를 바꾸면 | CH-12와 같이 이전 종류의 `ui_version`·`ui_params`는 빠지고 편집기의 값만 실린다. 다른 종류로 갔다가 돌아오면 그 종류에서 적던 값이 돌아온다 |
| 꼬리표 | 상자 여백 탐색은 고른 묶음 이름(“직접 설정” 포함), 단계 넘겨 보기는 “단계 N개” |
| 모양 | 선택·입력·버튼 44px, 글자 14px 이상, 토큰, 1280·768px에서 가로 스크롤 없음. 글자 수 표시는 입력 칸의 이름이 아니라 설명(`aria-describedby`)이라 입력하는 동안 이름이 바뀌지 않는다. 글자 수는 `maxlength`·Service와 같은 UTF-16 단위다(그림 문자 하나는 2). 강제 색상 모드에서 단계 추가·빼기 버튼은 시스템 색 테두리를 유지한다 |

검증: [T-56](../testing/chalk-authoring.md#t-56-block-settings).

## 첫 구현 경계

기본 예제 선택 → 초안 작성 → 준비 점검 → 학생 조건 리허설 → 수업 버전 확정 →
기존 참여 경로 연결을 먼저 구현한다. 자동 강의 생성·임의 MCP 설치·원격 수정은 후속이다.
전체 P0 출시와 첫 저장 API PR 완료는 다른 게이트다.

## Contract decision before implementation

[레이어 규칙](../plan/vessel-and-modules.md)과
[registry](../../products.yaml)를 따른다.
Service의 기존 hps-module/1 envelope 및 session-design kind를 우선 검토한다.
(첫 API 작성 당시 기록) 그때 session-design은 envelope 검증만 있고 소비자가 없었으므로 완성된 수업
schema로 취급하지 않았다. 지금은 `validateSessionDesign`·`readLesson`·chat gate·`/v1/profile`·Studio 단계 패널이
소비자다 — 현재 소비자와 빠진 소비자는 위 [G2](#g2-curriculum-runtime-20260922)에 적는다. 수업 콘텐츠와 정책 권한을 분리한다.

첫 구현 PR은 session-design content schema, 이전 클라이언트 호환, 잘못된 버전의
격리·오류 안내, 실행되는 계약 테스트, 제거·복구 방안을 함께 제시한다.
초안 동시 편집에는 저장소의 원자성 보장을 확인해야 한다. 기존 KV pin의 eventual
consistency를 낙관적 잠금이나 수업 인스턴스 고정 보장으로 간주하지 않는다.
새 저장소나 migration은 기존 모델 조사 후 결정한다.

Studio에서 Chalk에 접근하더라도 Chalk 웹 화면의 모바일 접근성을 유지한다.
수업 생성이 운영 세션 개설·토큰 발급·외부 공개를 자동으로 수행하지 않는다.

## Implementation progress

The Service draft/frozen-version API is implemented in [ADR 0004](../adr/0004-chalk-authoring-storage.md). Chalk `/authoring` now covers file import, draft/step editing, save/reopen and frozen-version viewing. Student delivery now signs a frozen course/version/content digest into a participant credential after checking owner, profile, roster and an open matching session. `/learn` and the Studio lesson panel display that snapshot; draft edits do not change an issued credential. Both LLM wire routes validate the same lesson digest and add its teaching content. A frozen lesson may now also NARROW two things the profile already granted: the model set (#795, [ADR 0006](../adr/0006-lesson-model-policy.md)) and the feature set (#748, [ADR 0007](../adr/0007-lesson-feature-binding.md)). Both are narrowing only, both are checked at save, at freeze and again on every read, and neither can grant anything the compiled profile withholds. `/authoring` offers each as a picker over a catalogue derived from that cohort's own profile. How far the feature narrowing is actually enforced differs by route and is stated in REQ-M38 rather than assumed here. Rehearsal evidence, settings pins and activation remain planned. Support requests open an unsubmitted GitHub draft; this does not implement an internal request queue. Freezing stores an unverified snapshot, not a deployable class.

## Simplified instructor entry (local implementation)

The instructor supplies a token and selects a server-returned profile display name.
The token payload is used only to discover candidate cohorts; the existing `/state`
authorization remains authoritative. Course IDs are generated for new drafts and
version IDs for freeze. Manual IDs, imports, AI policy and student delivery remain
under optional details. Draft edits, conflict handling and inactive frozen versions
keep the existing CH-01 / SAVE-01 / ARC-01 contract. Clearing the displayed setting
also clears its hidden cohort/profile binding and blocks create/save until a verified
setting or manual target is selected, while preserving the in-progress curriculum.
This does not implement AI
generation, new cohort provisioning, persistent login or independent course storage.

2026-09-22: the authoring page carries the shared instructor flow bar (prepare → run → wrap up) from the
[instructor UI pass](classroom-design.md#instructor-ui-pass-20260922). Layout and contracts of the page are unchanged.
The same day's [second pass](classroom-design.md#instructor-ui-pass2-20260922) only moved the bar's help link from wrap-up to "2 수업 진행"
(`/manage#ops-help-title`); the authoring page itself is unchanged.

생성기(대상·에셋 입력)와 강의 만들기(대상·에셋 출력)는 [chalk-mvp.md](./chalk-mvp.md) GEN·OUT 묶음이 맡는다.
