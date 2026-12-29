// What a child reads and may press in every state of the help light (webview-ui/src/HelpLight.tsx).
import { renderToStaticMarkup } from "react-dom/server";
import type { HelpLightView } from "../src/helpLight";
import { HelpLight } from "../webview-ui/src/HelpLight";

const base: HelpLightView = { phase: "off", long: false, clearFailed: false, resting: false };
const draw = (over: Partial<HelpLightView> | null, folded = false) => renderToStaticMarkup(<HelpLight view={over && { ...base, ...over }} post={() => {}} folded={folded} />);
const words = (html: string) => html.replace(/<[^>]+>/g, "|").replace(/\|+/g, "|").replace(/^\||\|$/g, "");
let fail = 0;
const is = (name: string, got: string, want: string) => { const good = got === want; console.log(`  ${good ? "ok  " : "FAIL"} ${name}${good ? "" : `: ${got}`}`); if (!good) fail++; };

is("no light on this seat", draw(null), "");
is("dark", words(draw({})), "선생님 조용히 부르기");
is("sending", words(draw({ phase: "sending" })), "보내는 중이에요.");
is("sent names the card at once", words(draw({ phase: "sent" })), "선생님께 알렸어요. 노란 카드도 세워 주세요.|이제 괜찮아요");
is("seen", words(draw({ phase: "coming" })), "선생님이 봤어요. 곧 갈게요.|이제 괜찮아요");
is("nobody came", words(draw({ phase: "sent", long: true })), "아직 기다리고 있나요? 손을 들고 가까운 어른을 불러 주세요.|이제 괜찮아요");
is("offline", words(draw({ phase: "failed" })), "보내지 못했어요. 노란 카드를 세우고 손을 들어 주세요.|다시 보내기|이제 괜찮아요");
is("only the failed state carries the warning sign", String(["off", "sending", "sent", "coming", "failed"].filter((phase) => draw({ phase: phase as HelpLightView["phase"] }).includes("hps-help-light-warning"))), "failed");
is("could not be put out", words(draw({ phase: "sent", clearFailed: true })), "선생님께 알렸어요. 노란 카드도 세워 주세요. 끄지 못했어요. 다시 눌러 주세요.|이제 괜찮아요");
is("resting", String(/disabled/.test(draw({ resting: true }))), "true");
is("in the folded row only while dark", String([draw({}, true), draw({ phase: "sent" }, true), draw({})].map((h) => h.includes("data-folded"))), "true,false,false");
is("never the Primary, never a text field", String(["off", "sending", "sent", "coming", "failed"].some((phase) => /hp-cta-primary|<(input|textarea|select)/.test(draw({ phase: phase as HelpLightView["phase"] })))), "false");
if (fail) process.exit(1);
