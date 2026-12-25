// REQ-STUDIO-BOLD-KOREAN — bold text directly before a Korean particle is bold, not stars. An invented ten-year-old read
// `위쪽에 **"실내화 둔 데를 눌러!"**라는 큰 노란 글씨` with the stars on the screen.
// Run: node scripts/run-tsx-tests.mjs korean-bold
import React from 'react';
import assert from 'node:assert/strict';
import { renderToStaticMarkup } from 'react-dom/server';
import { MarkdownText } from '../webview-ui/src/MarkdownText';

void React;
const html = (text: string) => renderToStaticMarkup(<MarkdownText text={text} />).replace(/^<div[^>]*>|<\/div>$/g, '').replace(/&quot;/g, '"');
const same = (text: string, want: string) => assert.equal(html(text), want, text);

// What Markdown left as stars.
same('위쪽에 **"실내화 둔 데를 눌러!"**라는 글씨', '<p>위쪽에 <strong>"실내화 둔 데를 눌러!"</strong>라는 글씨</p>');
same('**확인(중요)**은 먼저, **100%**가 되면', '<p><strong>확인(중요)</strong>은 먼저, <strong>100%</strong>가 되면</p>');
same('**`이름`**을 써요', '<p><strong><code>이름</code></strong>을 써요</p>');
same('이건**"중요"**해요', '<p>이건<strong>"중요"</strong>해요</p>');
same('- **"가"**는\n- 나', '<ul>\n<li><strong>"가"</strong>는</li>\n<li>나</li>\n</ul>');
assert.match(html('**보기 [글](https://a.example)**는'), /^<p><strong>보기 <a href="https:\/\/a\.example">글<\/a><\/strong>는<\/p>$/);

same('별**은 하나 **"둘"**은', '<p>별**은 하나 <strong>"둘"</strong>은</p>'); // a stray pair of stars before it

same('이건**"중요"** 해요', '<p>이건<strong>"중요"</strong> 해요</p>'); // Hangul before the opening stars is enough

// What Markdown understands, or what is meant as stars, stays.
same('f(**kwargs)과 g(**opts)를 써요', '<p>f(**kwargs)과 g(**opts)를 써요</p>'); // no Hangul at either pair of stars
same('f(**kwargs)과 g(**옵션)을 써요', '<p>f(**kwargs)과 g(**옵션)을 써요</p>'); // bold text never ends in an open bracket
same('A**"b"**C', '<p>A**"b"**C</p>');
same('**저장**을 누르고 **"끝"** 이라고', '<p><strong>저장</strong>을 누르고 <strong>"끝"</strong> 이라고</p>');
same('\\*\\*"그대로"\\*\\*예요', '<p>**"그대로"**예요</p>');
same('2 ** 3 ** 4', '<p>2 ** 3 ** 4</p>');
same('`**"가"**는`', '<p><code>**"가"**는</code></p>');
same('***"가"***는 그대로', '<p>***"가"***는 그대로</p>');
same('***"가"**는 그대로', '<p>***"가"**는 그대로</p>');
same('쓰는 중 **"아직', '<p>쓰는 중 **"아직</p>'); // an answer that is still arriving
same('**"가\n\n나"**는', '<p>**"가</p>\n<p>나"**는</p>'); // never across two paragraphs
assert.doesNotMatch(html('**<img src=x onerror=alert(1)>"**라는'), /<img/i, 'bold text is not a way for HTML to come in');
console.log('korean-bold: PASS');
