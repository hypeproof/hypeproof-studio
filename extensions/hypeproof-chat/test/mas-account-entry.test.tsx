// REQ-STUDIO-MAS-DISTRIBUTION: store builds retain account access without pass activation.
import React from "react";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import { AccountEntry } from "../webview-ui/src/AccountEntry";
import type { AccountView } from "../src/accountSession";

const account: AccountView = {
  status: "signedIn",
  account: { id: "fixture", email: "learner@example.test", display_name: "Learner" },
  passes: [{ id: "pass-fixture", product_name: "Fixture pass", status: "paid",
    requests_used: 0, requests_limit: 50, requests_remaining: 50,
    starts_at: null, expires_at: null, amount: 0, duration_seconds: 86400,
    activation_deadline_at: null }],
};
const render = (allowActivation?: boolean, value = account) => renderToStaticMarkup(
  <AccountEntry account={value} checking={false} allowActivation={allowActivation} post={() => {}} />,
);
const direct = render();
assert.match(direct, /이 이용권으로 시작하기/, "direct keeps pass activation");
const mas = render(false);
assert.doesNotMatch(mas, /이 이용권으로 시작하기|무제한으로 시작하기|지금 사용할 수 없는 이용권/,
  "MAS exposes no pass activation action");
for (const text of ["learner@example.test", "Fixture pass", "로그아웃"])
  assert.ok(mas.includes(text), `MAS retains ${text}`);
assert.match(render(false, { status: "signedOut" }), /Google 로그인/, "MAS retains sign-in");
assert.match(render(false, { status: "waiting", userCode: "TEST-1234" }), /로그인 취소/,
  "MAS retains cancel while sign-in waits");
// REQ-STUDIO-MAS-AI-CONSENT, REQ-STUDIO-MAS-ACCOUNT-DELETION: the store build adds two entries, the direct build none.
const store = (aiConsent?: "agreed" | "needed", value: AccountView = account) => renderToStaticMarkup(
  <AccountEntry account={value} checking={false} allowActivation={false} aiConsent={aiConsent} post={() => {}} />,
);
assert.match(store("agreed"), /AI 제공자와 동의 보기 · 동의함/);
assert.match(store("agreed"), /계정 삭제/);
assert.match(store("needed", { status: "signedOut" }), /AI 제공자와 동의 보기</, "reachable before sign-in");
assert.doesNotMatch(store("needed", { status: "signedOut" }), /계정 삭제/, "no account, nothing to delete");
assert.doesNotMatch(direct, /AI 제공자와 동의 보기|계정 삭제/, "the direct build is unchanged");
console.log("PASS MAS account view: no activation; account identity, entitlement, sign-in and cancellation preserved; direct unchanged");
