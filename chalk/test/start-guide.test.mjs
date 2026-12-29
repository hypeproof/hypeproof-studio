// /start 안내는 지금의 /authoring 화면과 맞아야 한다: 연결 안내, 강조한 버튼 이름, 단계 순서, 3절 설치 안내.
// 서빙된 HTML만 읽는다 (Worker 가 실제로 내주는 /start, /authoring, /console, /manage).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import '@hypeproof/service-testkit/test/harness/loader.mjs';
const { default: chalk } = await import('../src/index.ts');
const env = { HPS_SIGNING_SECRET: 'test-secret-0123456789abcdef', ENVIRONMENT: 'dev', HPS_SERVICE_ORIGIN: 'https://service.test' };
const page = async (path) => { const r = await chalk.fetch(new Request('https://chalk.test' + path), env, {}); assert.equal(r.status, 200, path); return r.text(); };

const start = await page('/start');
const pages = { '/authoring': await page('/authoring'), '/console': await page('/console'), '/manage': await page('/manage'), '/board': await page('/board'), '/budgets': await page('/budgets'), '/sharing': await page('/sharing') };

const sections = (html) => [...html.matchAll(/<section>([\s\S]*?)<\/section>/g)].map((m) => m[1]);
const sectionOf = (html, heading) => {
  const found = sections(html).filter((s) => s.includes('<h2>' + heading));
  assert.equal(found.length, 1, heading + ' 절이 하나 있다');
  return found[0];
};
const buttons = (html) => [...html.matchAll(/<button\b[^>]*>([^<]*)<\/button>/g)].map((m) => m[1].trim());
const strongs = (html) => [...html.matchAll(/<strong>([^<]*)<\/strong>/g)].map((m) => m[1].trim());
const linkedPages = (html) => [...new Set([...html.matchAll(/href="(\/(?:authoring|console|manage|board|budgets|sharing))[#"?]/g)].map((m) => m[1]))];

// 안내가 강조한 버튼 이름마다, 그 절이 링크한 화면에 같은 텍스트의 <button>이 없으면 그 이름을 돌려준다.
const missingButtons = (guide, served) => {
  const missing = [];
  for (const section of sections(guide)) {
    const names = strongs(section);
    const links = linkedPages(section);
    for (const name of names) {
      if (!links.some((p) => buttons(served[p]).includes(name))) missing.push(name);
    }
  }
  return missing;
};

// TC-0043
test('test_tc_0043_start_guides_lab_login_and_never_asks_for_an_instructor_code', () => {
  assert.ok((start.match(/Lab 로그인으로 연결/g) || []).length >= 1, 'Lab 로그인으로 연결 안내');
  assert.doesNotMatch(start, /강사 코드/);
  for (const heading of ['1.', '2.']) {
    const text = sections(start).find((s) => s.includes('<h2>' + heading)).replace(/<[^>]+>/g, '');
    assert.doesNotMatch(text, /코드를? *(받|입력)|코드[^.。]*(받으세요|입력합니다)/, heading + '절은 코드를 받거나 입력하라고 하지 않는다');
  }
});

// TC-0044
test('test_tc_0044_every_emphasised_button_name_is_a_button_on_the_linked_page', () => {
  const section = sectionOf(start, '2.');
  assert.deepEqual(linkedPages(section), ['/authoring', '/manage']);
  const names = strongs(section);
  for (const must of ['수업 설정 불러오기', '새 강의 만들기', '초안 저장', '저장한 초안을 리허설 후보로 고정', '통과한 후보를 수업 버전으로 확정'])
    assert.ok(names.includes(must), must + ' 가 강조돼 있다');
  for (const name of names) assert.ok(buttons(pages['/authoring']).includes(name), name + ' 는 /authoring 의 버튼이다');
  assert.deepEqual(missingButtons(start, pages), []);
});

// TC-0045
test('test_tc_0045_comparison_fails_when_authoring_new_course_button_is_renamed', () => {
  assert.ok(strongs(start).includes('새 강의 만들기'));
  assert.ok(buttons(pages['/authoring']).includes('새 강의 만들기'));
  const renamed = pages['/authoring'].replace(/(<button\b[^>]*>)새 강의 만들기(<\/button>)/, '$1새 강의 시작$2');
  assert.notEqual(renamed, pages['/authoring']);
  assert.ok(buttons(renamed).includes('새 강의 시작'));
  assert.deepEqual(missingButtons(start, { ...pages, '/authoring': renamed }), ['새 강의 만들기']);
});

// TC-0046
test('test_tc_0046_start_steps_follow_the_authoring_legend_order', () => {
  const items = [...sectionOf(start, '2.').match(/<ol>([\s\S]*?)<\/ol>/)[1].matchAll(/<li>([\s\S]*?)<\/li>/g)].map((m) => m[1].replace(/<[^>]+>/g, ''));
  const steps = [/Lab 로그인으로 연결/, /새 강의 만들기/, /초안 저장/, /리허설 후보로 고정/, /리허설 코드 발급/, /수업 버전으로 확정/, /학생에게 보내기/];
  assert.equal(items.length, steps.length, '단계는 일곱 개');
  steps.forEach((re, i) => assert.match(items[i], re, (i + 1) + '번째 단계'));

  const authoring = pages['/authoring'];
  const at = (needle) => { const i = authoring.indexOf(needle); assert.ok(i >= 0, needle); return i; };
  const legend = (n) => at('<legend>' + n + ' · ');
  const [l01, l02, l04, l05, l06] = ['01', '02', '04', '05', '06'].map(legend);
  assert.ok(l01 < l02 && l02 < l04 && l04 < l05 && l05 < l06);
  const newCourse = at('>새 강의 만들기</button>');
  assert.ok(l01 < newCourse && newCourse < l02, '새 강의 만들기는 01 다음, 02 앞');
  assert.ok(l02 < at('>초안 저장</button>') && at('>초안 저장</button>') < l04, '초안 저장은 02');
  const freeze = at('>저장한 초안을 리허설 후보로 고정</button>');
  const issue = at('>이 후보로 리허설 코드 발급</button>');
  assert.ok(l04 < freeze && freeze < issue && issue < l05, '후보 고정이 리허설보다 먼저, 둘 다 04');
  const confirm = at('>통과한 후보를 수업 버전으로 확정</button>');
  assert.ok(l05 < confirm && confirm < l06, '확정은 05');
  assert.ok(l06 < at('<legend>07 · '), '학생에게 보내기는 06');
});

const DAY = '수업 당일 진행';

// TC-0379
test('test_tc_0379_start_has_one_class_day_section_linking_the_four_screens', () => {
  const section = sectionOf(start, DAY);
  assert.equal((start.match(/<h2>수업 당일 진행<\/h2>/g) || []).length, 1);
  for (const p of ['/manage', '/board', '/budgets', '/sharing'])
    assert.ok(linkedPages(section).includes(p), p + ' 링크');
});

// TC-0380
test('test_tc_0380_class_day_steps_are_an_ordered_list_before_during_after', () => {
  const section = sectionOf(start, DAY);
  const ol = section.match(/<ol>([\s\S]*?)<\/ol>/);
  assert.ok(ol, '번호 목록');
  const items = [...ol[1].matchAll(/<li>([\s\S]*?)<\/li>/g)].map((m) => m[1].replace(/<[^>]+>/g, ''));
  const at = (label) => items.findIndex((t) => t.startsWith(label));
  const [before, during, after] = [at('수업 전'), at('수업 중'), at('수업 후')];
  assert.ok(before >= 0 && before < during && during < after, '수업 전, 수업 중, 수업 후 순서');
});

// TC-0381
test('test_tc_0381_class_day_emphasised_buttons_exist_on_the_linked_screens', () => {
  const section = sectionOf(start, DAY);
  const names = strongs(section);
  assert.ok(names.length >= 1, '강조한 버튼 이름');
  const links = linkedPages(section);
  for (const name of names)
    assert.ok(links.some((p) => buttons(pages[p]).includes(name)), name + ' 는 링크된 화면의 버튼이다');
  assert.deepEqual(missingButtons(start, pages), []);
  const broken = { ...pages, '/board': pages['/board'].replace('보드 열기 →', '보드 열기') };
  assert.notDeepEqual(missingButtons(start, broken), [], '이름이 다르면 실패한다');
});

// TC-0049
test('test_tc_0049_install_section_keeps_its_wording_and_latest_installer_link', () => {
  const section = sectionOf(start, '3.');
  assert.ok(section.includes('<h2>3. 홈페이지 수업을 직접 해보기</h2>'));
  assert.ok(section.includes('<p><a href="https://github.com/hypeproof/hypeproof-studio-releases/releases/latest">Studio 설치 파일</a>을 받으세요. Mac은 Apple Silicon, Windows는 x64 사용자 설치 파일을 선택합니다.</p>'));
  assert.ok(section.includes('<p>강사 콘솔에서 배정된 연습 세션을 열고 발급된 학습자 코드를 Studio 시작 화면에 입력합니다. 수업명·코치를 확인한 뒤 별도 연습 폴더에서 시작하세요. 코드 발급만으로 세션이 열리지는 않습니다.</p>'));
});
