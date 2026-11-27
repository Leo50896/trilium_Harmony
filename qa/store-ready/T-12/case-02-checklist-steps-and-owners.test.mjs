// T-12 DoD 1,2,3 — the twelve steps, who does each one, and the five blockers: the two that have moved
// (this build's source address, and the published policy), ticked and naming their addresses; and the
// three nobody here can clear.
//
// Traceability. The task row's DoD section, three items, quoted — the original words, and then the dated
// change line CRD 0005 appended to that row (the row itself says "DoD 1/3 按此读；原文保留", so both are
// quoted here and the assertions below follow the amended reading):
//
//   DoD 1 - "11 步齐，每步三栏「谁做（你/我）/ 在哪做 / 要准备什么」：① 名称可用性 → ② 建应用 →
//   ③ 证书与 Profile → ④ 出包 → ⑤ 上传 `.app` → ⑥ 合法性检测 → ⑦ 上架自检 → ⑧ 隐私声明与隐私标签 →
//   ⑨ APP 备案（平台「鸿蒙」+ 包名）→ ⑩ 电子版权证书（软件名 `Trilium 笔记`）→ ⑪ 提交审核".
//   DoD 2 - "隐私标签写「不涉及个人信息收集」+ 理由；写明 AGC 那边是「把 `docs/store/privacy-policy.html`
//   发布到一个公开地址」，若表单要文本就**从这份 HTML 复制**".
//   DoD 3 - "阻塞项四项：AGPL 地址已填（且不是上游地址）、名称可用性已查、发布证书已就位、
//   隐私政策已发布到公开地址".
//   变更 - "**2026-11-27 变更（CRD 0005）**：清单为**十二步**（原十一步 + ⑫ 付费设置），阻塞项为
//   **五条**（原四条 + 商户服务已开通、数字商品协议已签）。DoD 1/3 按此读；原文保留。"
//
// What this case judges, and what it leaves to the sibling `case-01`.
//
// `case-01` judges the four values (Chinese and English name, version, bundle name, AGPL address) have
// one definition each across all the material this job wrote. This case judges the *structure* of the
// one document an operator acts on: are the steps the twelve the row pins, in that order; does each
// step say who does it, where, and what to bring; do the five blockers name a concrete artefact; and -
// the half no other case asks - is every AGC-side click attributed to 你 and never to 我?
//
// The ownership question is why this file exists. 我 in this checklist means the repository side (the
// document says so itself, and the assertion below checks that it does). The repository side has no
// AGC account, no developer identity and no certificate. A step whose 谁做 says 我 while its 在哪做
// says "AGC → …" is a lie with a real cost: the reader skips it, because the document said somebody
// else does it, and the upload never happens. So for the eight steps that are a click inside somebody's
// AGC or filing account - create the app, upload the .app, the legality check, the store self-check,
// the APP filing, the e-copyright certificate, submit for review, and the paid-download settings added
// by CRD 0005 - 谁做 must be 你, and must not include 我.
//
// One deliberate limit, written down so a later reader does not "strengthen" this into a false red:
// step ⑧ is NOT in that eight. Filling in AGC's privacy statement is 你's click, but publishing
// `docs/store/privacy-policy.html` at a public address is the repository side's half of the same step,
// and the document owns it as "你 + 我" for exactly that reason. A rule of the shape "any step whose
// 在哪做 mentions AGC may not say 我" would red a correct document; the eight are the rule, and the
// reason they are those eight is that the whole step is one click inside an account.
//
// Three values are read from the files that define them rather than copied into an assertion: the bundle
// name from `AppScope/app.json5`, the software name from
// `AppScope/resources/zh_CN/element/string.json`, and the AGPL source address from
// `APP_META.agplSourceUrl` in `compatibility/overlay/standalone/60-about-meta.js`. A literal here would
// be a second copy of a value that another file owns - it goes stale the day the manifest changes, and
// it stays green while the checklist sends the operator to file an application under the previous
// package name, or to publish the previous address.
//
// The fourth value is the exception, and it is one for a reason written beside it: the published address
// of `docs/store/privacy-policy.html` belongs to no file in this repository. It is a fact about somebody
// else's web server, so there is nothing here to read it from, and the constant `PRIVACY_PUBLISHED_URL`
// is its one written-down home. Its comment carries the day the page answered 200, because that check is
// the whole of what makes blocking item 4 tickable. The sibling `case-01` writes the same address down
// for the same reason; when the page moves, both constants and the checklist item move in one commit.
//
// The five blocking items are judged in the state they are in today, and two of them have moved:
//
//   1. "AGPL 地址已填" - the user decided this build's public source address (2026-11-27, this build's own
//      repository), so the box is closed and the item has to name `APP_META.agplSourceUrl`.
//   2. "隐私政策已发布到公开地址" - the policy page is published, and at the address in
//      `PRIVACY_PUBLISHED_URL` below (verified 200 on 2026-11-27), so that box is closed and the item has
//      to name that address.
//
// The other three still cannot be cleared from inside this repository - whether `Trilium 笔记` is free is
// AGC's answer, the release certificate is issued by AGC to the account holder, and whether the merchant
// service is open and 《华为数字商品及联运服务协议》 is signed is AGC's record of that account holder's
// contract. A ticked box on any of the three tells the operator the material is ready when it is not.
//
// The red runs this case can be shown with, and was (see the QA report), all of them in a throwaway copy
// of `docs/store/submission-checklist.md` - plus the two manifest files and the `APP_META` module these
// assertions read, and nothing else:
//   1. swap the titles of steps ⑤ and ⑥: the order test goes red and names both headings.
//   2. change step ⑤'s `- **谁做**：你` to `- **谁做**：我`, leaving its
//      `- **在哪做**：AGC → 应用 → 上传（版本/包管理）。` line alone: the ownership test goes red and
//      names the step and the line.
//   3. untick the privacy item (`- [x]` → `- [ ]`) while `PRIVACY_PUBLISHED_URL` is published and the
//      page answers 200: the blocker test goes red and names that item, for the same reason run 5 gives.
//   4. tick the name-availability item (`- [ ]` → `- [x]`): the blocker test goes red and names it,
//      because nothing on this side can answer whether the name is taken.
//   5. untick the AGPL item while `APP_META.agplSourceUrl` still holds the address: the blocker test goes
//      red and names the item as unticked though it is decided.
//   6. leave a ticked item ticked but delete the address from it - the AGPL address, or the published
//      policy URL - and the blocker test goes red naming the value it expects.
//   7. delete step ⑫ and the merchant blocker from the copy: that is the 2026-11-27 state this file was
//      written against before CRD 0005. The step-count test goes red first, naming the eleven headings it
//      found against the twelve the row pins, and the blocker test goes red naming the four it found
//      against the five.
//   8. tick the merchant item: the blocker test goes red, for run 4's reason - the agreement is the
//      account holder's to sign.
//   9. change step ⑫'s `- **谁做**：你` to 我: the ownership test goes red and names step ⑫, because the
//      price page and the version's paid flag are AGC clicks and nothing on this side can make them.
// Point `T12_ROOT` at that copy - the same variable the sibling case uses, so one copy repoints this
// whole task folder - and run this file alone. The copy holds exactly the four files these assertions
// read; nothing else is copied, and nothing is written anywhere.
//
// No build, no device, no network (qa/gaps.md G1/G6): the published address is a string this case compares
// the document against, never a page it fetches. A page that is momentarily down must not red a suite
// about a document.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));

/**
 * The tree this case reads. `T12_ROOT` repoints it at a throwaway copy; unset - which is how the
 * shared runner runs it - the root is this checkout.
 */
const root = (process.env.T12_ROOT ?? '') !== ''
    ? resolve(process.env.T12_ROOT)
    : resolve(here, '..', '..', '..');

const CHECKLIST = 'docs/store/submission-checklist.md';
const APP_JSON = 'AppScope/app.json5';
const STRING_ZH = 'AppScope/resources/zh_CN/element/string.json';
const META = 'compatibility/overlay/standalone/60-about-meta.js';

/**
 * Where the privacy policy is published: GitHub Pages, serving the public source repository at the same
 * path the material is committed under.
 *
 * The one value in this file that is written down instead of read, and the header gives the reason: no
 * file in this repository owns an address that somebody else's web server answers. `APP_META.agplSourceUrl`
 * has a module that defines it, so it is imported; this one lives in a hosting configuration, so it is
 * written here once, with the evidence that makes it true - `2026-11-27`, HTTP 200, `text/html`, the same
 * bytes as the committed `docs/store/privacy-policy.html`. The sibling `case-01` writes the same value
 * down for the same reason; if the page moves, the two constants and blocker 4 in the checklist move in
 * one commit.
 *
 * Not fetched while the case runs, on purpose: the claim being judged is that the checklist names the
 * address the policy was published at, and a page that is momentarily unreachable would red the whole
 * suite for a reason that has nothing to do with the document. Whether the page answers today is a
 * question for a run somebody watches, and `qa/gaps.md` is where that limit belongs.
 */
const PRIVACY_PUBLISHED_URL =
    'https://leo50896.github.io/trilium_Harmony/store/privacy-policy.html';

/** The twelve numerals the row pins, in the order it pins them. */
const NUMERALS = ['①', '②', '③', '④', '⑤', '⑥', '⑦', '⑧', '⑨', '⑩', '⑪', '⑫'];

/**
 * The heading `stepsOf` recognises: `### ⑫ 付费设置（本应用是付费下载，无试用）`.
 *
 * Built from `NUMERALS` rather than written out a second time. The two used to be two hand-kept copies of
 * one list, and CRD 0005's twelfth numeral is exactly the edit that goes wrong when they are: a reader
 * that still knows eleven numerals cannot see the twelfth step at all, so the count test would then be
 * comparing ten steps to twelve and blaming the document. One list, one regex.
 */
const STEP_HEADING = new RegExp('^###\\s+([' + NUMERALS.join('') + '])\\s*(.*)$', 'u');

/**
 * The twelve steps, in the pinned order, each with the word its heading has to carry.
 *
 * The numeral and the heading are checked separately on purpose: a reordered section keeps its numeral
 * and a renumbered one keeps its heading, and either way a reader follows the wrong order.
 *
 * ⑫ is the paid-download settings step CRD 0005 added (2026-11-27): the app is sold as a paid download,
 * with no free tier, no trial, no in-app purchase and no subscription, so the price and the version's
 * paid flag are two more clicks after the review is submitted.
 */
const PINNED_STEPS = [
    { numeral: '①', what: '名称可用性', title: /名称/u },
    { numeral: '②', what: '建应用', title: /(建|创建|新建)应用/u },
    { numeral: '③', what: '证书与 Profile', title: /证书/u },
    { numeral: '④', what: '出包', title: /出包/u },
    { numeral: '⑤', what: '上传 .app', title: /上传/u },
    { numeral: '⑥', what: '合法性检测', title: /合法性检测/u },
    { numeral: '⑦', what: '上架自检', title: /上架自检/u },
    { numeral: '⑧', what: '隐私声明与隐私标签', title: /隐私声明/u },
    { numeral: '⑨', what: 'APP 备案', title: /备案/u },
    { numeral: '⑩', what: '电子版权证书', title: /电子版权/u },
    { numeral: '⑪', what: '提交审核', title: /提交审核/u },
    { numeral: '⑫', what: '付费设置', title: /付费/u }
];

/**
 * The steps that are a click inside an AGC or filing account - 你's account, and nobody else's on this
 * side of the delivery. Step ⑧ is deliberately absent: see the header.
 */
const AGC_CLICK_STEPS = [
    { numeral: '②', what: 'create the app' },
    { numeral: '⑤', what: 'upload the .app' },
    { numeral: '⑥', what: 'the legality check' },
    { numeral: '⑦', what: 'the store self-check' },
    { numeral: '⑨', what: 'the APP filing' },
    { numeral: '⑩', what: 'the e-copyright certificate' },
    { numeral: '⑪', what: 'submit for review' },
    { numeral: '⑫', what: 'the paid-download settings' }
];

/** The three columns every step carries, in the order a reader meets them. */
const COLUMNS = ['谁做', '在哪做', '要准备什么'];

/** A 谁做 cell may be one party, or two joined: 你 / 我 / 你 + 我. Nothing else is a party. */
const OWNER = /^[你我](?:\s*[+＋、和]\s*[你我])*$/u;

// ---------------------------------------------------------------------------
// Reading the tree
// ---------------------------------------------------------------------------

const repoPath = (relative) => join(root, ...relative.split('/'));

function repoText(relative) {
    try {
        return readFileSync(repoPath(relative), 'utf8');
    } catch (error) {
        return assert.fail(relative + ' cannot be read: ' + error.message);
    }
}

/** A quoted slice of a line, for a failure message that has to stay readable. */
function excerpt(text, length = 90) {
    const flat = text.replace(/\s+/gu, ' ').trim();
    return flat.length > length ? flat.slice(0, length) + '…' : flat;
}

/**
 * The `### ① …` sections of the checklist, in file order, each as
 * `{ numeral, title, line, body: [{ text, line }] }`.
 *
 * A `## ` heading closes the step: the checklist has sections before the steps and after them
 * (`现状`, `阻塞项`, `十二步`, `提交之后`, `这份清单与其它文件的关系`), and text from one of those must never
 * be read as part of the last step.
 */
function stepsOf(markdown) {
    const steps = [];
    let current = null;
    markdown.split('\n').forEach((line, index) => {
        const heading = STEP_HEADING.exec(line);
        if (heading !== null) {
            if (current !== null) steps.push(current);
            current = { numeral: heading[1], title: heading[2].trim(), line: index + 1, body: [] };
            return;
        }
        if (/^##\s/u.test(line)) {
            if (current !== null) steps.push(current);
            current = null;
            return;
        }
        if (current !== null) current.body.push({ text: line, line: index + 1 });
    });
    if (current !== null) steps.push(current);
    return steps;
}

/** The `- **谁做**：…` style bullets of a step that carry `label`, with the line each sits on. */
function cellsOf(step, label) {
    const pattern = new RegExp('^[-*]\\s+\\*\\*' + label + '\\*\\*\\s*[：:]\\s*(.*)$', 'u');
    const cells = [];
    for (const entry of step.body) {
        const match = pattern.exec(entry.text.trim());
        if (match !== null) cells.push({ value: match[1].trim(), line: entry.line });
    }
    return cells;
}

/** The `- [ ] …` items of the `## 阻塞项` section, with the box's state kept. */
function blockerItems(markdown) {
    const items = [];
    let inBlockers = false;
    markdown.split('\n').forEach((line, index) => {
        if (/^##\s+/u.test(line)) {
            inBlockers = /阻塞项/u.test(line);
            return;
        }
        if (!inBlockers) return;
        const item = /^\s*[-*]\s+\[( |x|X)\]\s+(.*)$/u.exec(line);
        if (item !== null) items.push({ box: item[1], text: item[2].trim(), line: index + 1 });
    });
    return items;
}

/**
 * `bundleName` as `AppScope/app.json5` declares it - the package name step ② must be created under.
 *
 * Read, never written down here: this case has no business holding a second copy of a value the
 * manifest owns (M3 plan R4).
 */
function bundleName() {
    const text = repoText(APP_JSON);
    const match = /"bundleName"\s*:\s*"([^"]+)"/u.exec(text);
    assert.ok(match !== null,
        APP_JSON + ' declares no "bundleName", so step ② has no package name to be checked against');
    assert.match(match[1], /^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z0-9_]+)+$/u,
        APP_JSON + ' declares "bundleName": ' + JSON.stringify(match[1]) + ', which is not a package '
        + 'name - either the manifest is broken or this case is reading the wrong key');
    return match[1];
}

/** `app_name` from the `zh_CN` string table - the software name step ⑩ has to carry. */
function zhAppName() {
    const text = repoText(STRING_ZH);
    let parsed;
    try {
        parsed = JSON.parse(text);
    } catch (error) {
        return assert.fail(STRING_ZH + ' is not readable JSON: ' + error.message);
    }
    const entries = Array.isArray(parsed.string) ? parsed.string : [];
    const entry = entries.find((item) => item !== null && item.name === 'app_name');
    assert.ok(entry !== undefined,
        STRING_ZH + ' has no `app_name` entry, so step ⑩ has no software name to be checked against');
    assert.equal(typeof entry.value, 'string', STRING_ZH + ' has an `app_name` entry with no string value');
    assert.notEqual(entry.value.trim(), '', STRING_ZH + ' declares an empty `app_name`');
    return entry.value;
}

/**
 * `APP_META.agplSourceUrl` as the module at the root declares it - the one address of this build's
 * corresponding source, and the value the ticked AGPL blocker has to name.
 *
 * Imported, never written down here: a literal in this file would be a second definition of the
 * address, and it would go stale - or, worse, stay green - the day the address changes. It is imported
 * from the root of this case rather than from this checkout, so a throwaway copy repointed by
 * `T12_ROOT` reads the copy's own module.
 */
async function agplSourceUrl() {
    const { APP_META } = await import(pathToFileURL(repoPath(META)).href);
    assert.ok(APP_META !== null && typeof APP_META === 'object',
        META + ' exports no `APP_META`, so the ticked AGPL blocker has no address to be checked against');
    assert.equal(typeof APP_META.agplSourceUrl, 'string',
        META + ' has no string `APP_META.agplSourceUrl`, so the ticked AGPL blocker has no address to be '
        + 'checked against');
    assert.notEqual(APP_META.agplSourceUrl.trim(), '',
        META + ' declares an empty `APP_META.agplSourceUrl`: an empty address is not an offer of source');
    return APP_META.agplSourceUrl;
}

// ---------------------------------------------------------------------------
// DoD 1 - the twelve steps, in order, each with its three columns
// ---------------------------------------------------------------------------

test('the twelve steps are the ones the row pins, in the pinned order', () => {
    const steps = stepsOf(repoText(CHECKLIST));

    assert.equal(steps.length, PINNED_STEPS.length,
        CHECKLIST + ' has ' + steps.length + ' numbered step(s) (`### ①`-style headings), the task row '
        + 'pins ' + PINNED_STEPS.length + '. Steps found: '
        + JSON.stringify(steps.map((step) => step.numeral + ' ' + step.title))
        + '. A missing step is a click the reader never makes, and an extra one is a promise nobody '
        + 'checked');

    steps.forEach((step, index) => {
        const expected = PINNED_STEPS[index];
        assert.equal(step.numeral, expected.numeral,
            CHECKLIST + ':' + step.line + ' carries ' + JSON.stringify(step.numeral + ' ' + step.title)
            + ' in position ' + (index + 1) + ', where the row pins ' + JSON.stringify(expected.numeral)
            + ' (' + expected.what + '). The order is part of the answer: the filing and the certificate '
            + 'gate the upload, and the upload gates both AGC checks, so a reader who walks these in the '
            + 'wrong order is sent to a page that will refuse the material');
        assert.match(step.title, expected.title,
            CHECKLIST + ':' + step.line + ' is ' + JSON.stringify(step.numeral + ' ' + step.title)
            + ', and its heading does not name ' + JSON.stringify(expected.what) + '. A heading that '
            + 'does not say what the step is cannot be followed, and its neighbour\'s number is then '
            + 'the only clue the reader has');
    });
});

test('every step carries 谁做 / 在哪做 / 要准备什么, once each, and no column is empty', () => {
    const steps = stepsOf(repoText(CHECKLIST));
    const problems = [];

    for (const step of steps) {
        for (const label of COLUMNS) {
            const cells = cellsOf(step, label);
            if (cells.length !== 1) {
                problems.push(step.numeral + ' (' + step.title + ') has ' + cells.length + ' "**' + label
                    + '**" line(s); every step carries the same three columns exactly once, so a reader '
                    + 'finds the same thing in the same place');
                continue;
            }
            const { value, line } = cells[0];
            if (value === '') {
                problems.push(':' + line + ' step ' + step.numeral + ' has an empty "**' + label + '**"');
                continue;
            }
            // 谁做 has its own vocabulary test below; the other two have to carry a sentence, because
            // "无" and "—" tell a reader who is about to do this nothing at all.
            if (label !== '谁做' && value.length < 4) {
                problems.push(':' + line + ' step ' + step.numeral + ' answers "**' + label + '**" with '
                    + JSON.stringify(value) + '. If the step genuinely needs nothing, say what it reads '
                    + 'instead (step ⑥ is the model: it names the .app the check runs on)');
            }
        }
    }

    assert.deepEqual(problems, [],
        CHECKLIST + ' does not give every step the three columns a reader needs:\n  '
        + problems.join('\n  '));
});

test('every AGC-side click is owned by 你, and none of them is written as 我', () => {
    const markdown = repoText(CHECKLIST);
    const steps = stepsOf(markdown);

    // "谁做：我" only means something if the document says who 我 is. Without this line a reader has to
    // guess whether 我 is the author, the developer, or the person who wrote the runbook.
    const defines = markdown.split('\n')
        .filter((line) => line.includes('我') && /指(的是|是)|意思是/u.test(line));
    assert.ok(defines.length >= 1,
        CHECKLIST + ' never says what 我 means, yet its steps answer 谁做 with 我. The checklist has two '
        + 'parties - 你 (the account holder) and 我 (the repository side, what this delivery already '
        + 'prepared) - and a reader cannot act on the second without knowing which it is:\n  '
        + JSON.stringify(steps.flatMap((step) => cellsOf(step, '谁做')
            .map((cell) => step.numeral + ' ' + cell.value))));

    for (const { numeral, what } of AGC_CLICK_STEPS) {
        const step = steps.find((candidate) => candidate.numeral === numeral);
        assert.ok(step !== undefined,
            CHECKLIST + ' has no step ' + numeral + ' (' + what + '), so its owner cannot be judged');

        const cells = cellsOf(step, '谁做');
        assert.equal(cells.length, 1,
            CHECKLIST + ':' + step.line + ' step ' + numeral + ' (' + step.title + ') has '
            + cells.length + ' "**谁做**" line(s); one step, one owner');

        const { value, line } = cells[0];
        assert.match(value, OWNER,
            CHECKLIST + ':' + line + ' step ' + numeral + ' answers 谁做 with ' + JSON.stringify(value)
            + '. The only parties are 你 (the account holder) and 我 (the repository side), alone or '
            + 'joined; anything else is a party the reader cannot find');

        assert.equal(value.includes('我'), false,
            CHECKLIST + ':' + line + ' step ' + numeral + ' (' + step.title + ') is an AGC click (' + what
            + ') and its 谁做 says ' + JSON.stringify(value) + '. 我 is the repository side: it has no AGC '
            + 'account, no developer identity and no certificate, so nothing it does can produce the '
            + 'click this step asks for. A step written that way is skipped by the reader - the document '
            + 'says somebody else does it - and the submission stops there');

        assert.ok(value.includes('你'),
            CHECKLIST + ':' + line + ' step ' + numeral + ' (' + step.title + ') does not name 你 as the '
            + 'one who clicks it (' + what + ')');
    }
});

// ---------------------------------------------------------------------------
// DoD 1 (continued) - the two steps that pin a value another file owns
// ---------------------------------------------------------------------------

test('step ⑨ files under the platform 鸿蒙 and the bundle name `app.json5` declares', () => {
    const steps = stepsOf(repoText(CHECKLIST));
    const step = steps.find((candidate) => candidate.numeral === '⑨');
    assert.ok(step !== undefined, CHECKLIST + ' has no step ⑨ (the APP filing)');

    const body = step.body.map((entry) => entry.text).join('\n');
    assert.match(body, /鸿蒙/u,
        CHECKLIST + ':' + step.line + ' step ⑨ never names the platform 鸿蒙. The filing portal asks which '
        + 'platform the application runs on, and "HarmonyOS", "Harmony" and 鸿蒙 are different choices in '
        + 'that list');

    const expected = bundleName();
    const stated = [...body.matchAll(/\bcom\.[A-Za-z0-9_.]+/gu)].map((match) => match[0]);
    const wrong = [...new Set(stated)].filter((name) => name !== expected);
    assert.deepEqual(wrong, [],
        CHECKLIST + ':' + step.line + ' step ⑨ names ' + JSON.stringify(wrong) + ' as the package name, '
        + 'and ' + APP_JSON + ' declares ' + JSON.stringify(expected) + '. A filing made under the wrong '
        + 'package name is a filing for another application');

    assert.ok(body.includes(expected),
        CHECKLIST + ':' + step.line + ' step ⑨ never gives the bundle name ' + JSON.stringify(expected)
        + ' (' + APP_JSON + '). The filing form wants the package name, and a step that does not carry '
        + 'it sends the reader to look it up in a manifest:\n  '
        + JSON.stringify(step.body.map((entry) => entry.text).filter((text) => text.includes('包名'))));
});

test('step ⑩ asks for the software name `zh_CN` declares, not a copy of it', () => {
    const steps = stepsOf(repoText(CHECKLIST));
    const step = steps.find((candidate) => candidate.numeral === '⑩');
    assert.ok(step !== undefined, CHECKLIST + ' has no step ⑩ (the e-copyright certificate)');

    const expected = zhAppName();
    const named = step.body.filter((entry) => entry.text.includes('软件名') && entry.text.includes(expected));
    assert.ok(named.length >= 1,
        CHECKLIST + ':' + step.line + ' step ⑩ never states that the certificate\'s software name is '
        + JSON.stringify(expected) + ' (' + STRING_ZH + '). A certificate proving a different name proves '
        + 'a different application:\n  '
        + JSON.stringify(step.body
            .map((entry) => excerpt(entry.text))
            .filter((text) => text.includes('软件名') || text.includes('名称'))));
});

// ---------------------------------------------------------------------------
// DoD 3 - the five blocking items
// ---------------------------------------------------------------------------

/**
 * The five items the row pins, each with the state of its box today, the words that make it act-able:
 * a label an operator can recognise, and the concrete artefact or state the item is about.
 *
 * "Present" was never the interesting claim. A blocker that says "the certificate" sends the reader to
 * look for one thing; a blocker that says `.cer`, `.p7b`, `.p12` sends them to three files that either
 * exist on the machine or do not. The fifth arrived with CRD 0005 (2026-11-27) as the fifth: the app is
 * a paid download, and a paid download needs a merchant account and a signed agreement before the price
 * page in step ⑫ will accept anything.
 *
 * `ticked` is `true` for the two items that have moved: the AGPL address, because the user decided where
 * this build's corresponding source lives; and the privacy policy, because the page is published. Each
 * one carries the address that makes it true (`address`), and `decidedBy` says why that box is closed -
 * so an unticked one fails with the reason it is wrong, not with a shrug. The other three stay open, and
 * `openBecause` is what the failure says instead: nothing on this side of the delivery can clear them, so
 * a tick on one is a promise nobody kept.
 *
 * `needs` is checked whichever way the box stands: it is what the item says about the thing it is about,
 * and an item that stops naming it becomes a blocker about blockers.
 */
const BLOCKERS = [
    {
        what: 'AGPL 地址已填',
        anchor: /AGPL/u,
        ticked: true,
        address: async () => agplSourceUrl(),
        addressFrom: '`APP_META.agplSourceUrl` (' + META + ')',
        decidedBy: 'the user fixed the public place of this build\'s corresponding source on 2026-11-27, '
            + 'and ' + META + ' carries it as `APP_META.agplSourceUrl`. A box left open sends the operator '
            + 'to settle what is already settled',
        openBecause: null,
        needs: ['APP_META.agplSourceUrl', '上游'],
        why: 'an offer of source is an address; without the field that holds it, and without saying the '
            + 'address is not upstream\'s unmodified repository, the blocker cannot be ticked correctly'
    },
    {
        what: '名称可用性已查',
        anchor: /名称可用性/u,
        ticked: false,
        address: null,
        addressFrom: null,
        decidedBy: null,
        openBecause: 'whether `Trilium 笔记` is already taken is AGC\'s answer, and no file in this '
            + 'repository can stand in for it',
        needs: [],
        why: 'the name is what may already be taken, and AGC is where it is checked'
    },
    {
        what: '发布证书已就位',
        anchor: /发布证书/u,
        ticked: false,
        address: null,
        addressFrom: null,
        decidedBy: null,
        openBecause: 'the release certificate is issued by AGC to the account holder: the `.cer`, `.p7b` '
            + 'and `.p12` it is made of are on that person\'s machine, and the debug material this build '
            + 'has today is not a substitute',
        needs: ['.cer', '.p7b', '.p12'],
        why: 'three files have to be on the machine before step ③ can be done; a blocker that names none '
            + 'of them is ticked by whoever feels ready'
    },
    {
        what: '隐私政策已发布到公开地址',
        // Not /隐私政策/: the name-availability item above mentions 隐私政策 in passing (renaming the
        // app would touch the policy text too), and a looser anchor would find two items for one blocker.
        anchor: /隐私政策已发布/u,
        ticked: true,
        address: async () => PRIVACY_PUBLISHED_URL,
        addressFrom: '`PRIVACY_PUBLISHED_URL` in this case file',
        decidedBy: 'the policy page is published, and ' + PRIVACY_PUBLISHED_URL + ' answered HTTP 200 '
            + '(text/html) on 2026-11-27. A box left open sends the operator to publish what is already '
            + 'published',
        openBecause: null,
        // The published address does not replace the other two facts: which document the page carries,
        // and that it has to be openable without a login.
        needs: ['docs/store/privacy-policy.html', '公开地址'],
        why: 'a ticked "published" blocker has to say which document is published and where; without the '
            + 'file name the address offers some page, and without the public part a tick says nothing '
            + 'about whether a reviewer can reach it'
    },
    {
        // The fifth, added by CRD 0005 (2026-11-27): the app is sold as a paid download, so the merchant
        // service has to be open and the digital-goods agreement signed before step ⑫ can be done at all.
        what: '商户服务已开通、《华为数字商品及联运服务协议》已签',
        // Not /协议/: the privacy item and the name-availability item both talk about documents, and a
        // looser anchor would either find them or find nothing. This one is the merchant account itself.
        anchor: /商户服务/u,
        ticked: false,
        address: null,
        addressFrom: null,
        decidedBy: null,
        openBecause: 'whether the merchant service is open and 《华为数字商品及联运服务协议》 is signed is '
            + 'AGC\'s record of the account holder\'s contract, and no file in this repository can stand in '
            + 'for it',
        // Three things, and each one is a different way for this item to become un-act-able: the agreement
        // is what is signed, the pricing document is where this build's paid model and its two prices are
        // defined, and the step numeral is what makes the item a precondition of a click rather than a
        // remark. Drop any of the three and the reader cannot tell what to go and do.
        needs: ['《华为数字商品及联运服务协议》', 'docs/store/pricing.md', '⑫'],
        why: 'a merchant blocker that names neither the agreement nor the paid model it gates is a box '
            + 'about being ready, and the operator has no way to make it true'
    }
];

test('the five blocking items are present, the two decided ones ticked and naming their addresses, the other three open', async () => {
    const markdown = repoText(CHECKLIST);
    const items = blockerItems(markdown);

    assert.equal(items.length, BLOCKERS.length,
        CHECKLIST + ' lists ' + items.length + ' blocking item(s) under its 阻塞项 heading, the task row '
        + 'pins ' + BLOCKERS.length + ':\n  '
        + JSON.stringify(items.map((item) => '[' + item.box + '] ' + excerpt(item.text, 70))));

    // Every box, judged in the state the five are in today. Two of them have moved: the user decided the
    // public place of this build's corresponding source, and the privacy policy is published at
    // `PRIVACY_PUBLISHED_URL`. Those two boxes are closed and each has to carry the address that makes it
    // true. The other three cannot be closed from inside this repository, and a tick on one of them is a
    // promise nobody kept.
    for (const item of items) {
        const pinned = BLOCKERS.filter((blocker) => blocker.anchor.test(item.text));
        assert.equal(pinned.length, 1,
            CHECKLIST + ':' + item.line + ' blocking item "' + excerpt(item.text, 60) + '" carries '
            + pinned.length + ' of the pinned labels; each of the five is one line the operator ticks or '
            + 'does not, so this case can say what its box should be. Items found:\n  '
            + JSON.stringify(items.map((candidate) => '[' + candidate.box + '] '
                + excerpt(candidate.text, 70))));

        const [blocker] = pinned;
        const ticked = item.box === 'x' || item.box === 'X';

        assert.equal(ticked, blocker.ticked,
            ticked
                ? CHECKLIST + ':' + item.line + ' blocking item "' + excerpt(item.text, 60) + '" ('
                    + blocker.what + ') is ticked, and nothing here can clear it: ' + blocker.openBecause
                    + '. A ticked box tells the operator the material is ready when it is not, and the '
                    + 'upload then fails for a reason the document promised would not happen'
                : CHECKLIST + ':' + item.line + ' blocking item "' + excerpt(item.text, 60) + '" ('
                    + blocker.what + ') is unticked, and it is decided: ' + blocker.decidedBy);

        if (blocker.ticked) {
            const address = await blocker.address();
            assert.ok(item.text.includes(address),
                CHECKLIST + ':' + item.line + ' the ticked "' + blocker.what + '" item does not name the '
                + 'address that makes it true: ' + JSON.stringify(address) + ' (' + blocker.addressFrom
                + '). A ticked blocker with no address is a box somebody ticked:\n  '
                + JSON.stringify(excerpt(item.text, 200)));
        }
    }

    for (const blocker of BLOCKERS) {
        const matches = items.filter((item) => blocker.anchor.test(item.text));
        assert.equal(matches.length, 1,
            CHECKLIST + ' has ' + matches.length + ' blocking item(s) naming ' + JSON.stringify(blocker.what)
            + '; the five are each one line the operator ticks or does not, and a missing one is a '
            + 'blocker nobody knows about. Items found:\n  '
            + JSON.stringify(items.map((item) => excerpt(item.text, 70))));

        const [item] = matches;
        const missing = blocker.needs.filter((need) => !item.text.includes(need));
        assert.deepEqual(missing, [],
            CHECKLIST + ':' + item.line + ' the ' + JSON.stringify(blocker.what) + ' item never names '
            + JSON.stringify(missing) + ' - ' + blocker.why + ':\n  ' + JSON.stringify(excerpt(item.text, 200)));

        if (blocker.anchor.source === 'AGPL') {
            assert.match(item.text, /不是|而不是|而非/u,
                CHECKLIST + ':' + item.line + ' the AGPL blocker never says the address must not be '
                + 'upstream\'s. An offer that points at the unmodified project offers the wrong source '
                + 'with the right words around it');
        }
        if (blocker.anchor.source === '名称可用性') {
            assert.ok(item.text.includes(zhAppName()),
                CHECKLIST + ':' + item.line + ' the name-availability blocker never names the name that has '
                + 'to be checked (' + JSON.stringify(zhAppName()) + ', ' + STRING_ZH + '), so it is a '
                + 'blocker about names in general');
        }
    }
});

// ---------------------------------------------------------------------------
// DoD 2 - the privacy label, and what AGC's privacy statement actually is
// ---------------------------------------------------------------------------

test('step ⑧ answers the privacy label 不涉及个人信息收集, with a reason, and publishes this HTML', () => {
    const steps = stepsOf(repoText(CHECKLIST));
    const step = steps.find((candidate) => candidate.numeral === '⑧');
    assert.ok(step !== undefined, CHECKLIST + ' has no step ⑧ (privacy statement and privacy label)');

    const body = step.body.map((entry) => entry.text).join('\n');
    const PRIVACY_HTML = 'docs/store/privacy-policy.html';

    assert.ok(body.includes('不涉及个人信息收集'),
        CHECKLIST + ':' + step.line + ' step ⑧ never states the privacy-label answer '
        + '"不涉及个人信息收集" in the words the store form uses. The label is a question with a fixed '
        + 'set of answers, and this is the one that is true here:\n  '
        + JSON.stringify(step.body.map((entry) => excerpt(entry.text)).filter((text) => text.length > 0)));

    const reasons = step.body
        .filter((entry) => entry.text.includes('理由'))
        .filter((entry) => /不收集|没有|不涉及|账号|埋点|遥测|上报/u.test(entry.text));
    assert.ok(reasons.length >= 1,
        CHECKLIST + ':' + step.line + ' step ⑧ gives "不涉及个人信息收集" as the answer and never gives the '
        + 'reason that makes it true. The answer is a claim about what the app does; the reason is the '
        + 'facts a reviewer checks it against (no account, nothing collected, no analytics, no telemetry '
        + 'or crash reporting):\n  '
        + JSON.stringify(step.body.map((entry) => excerpt(entry.text)).filter((text) => text.includes('理由'))));

    const publishes = step.body
        .filter((entry) => entry.text.includes(PRIVACY_HTML) && entry.text.includes('公开地址'));
    assert.ok(publishes.length >= 1,
        CHECKLIST + ':' + step.line + ' step ⑧ does not say that AGC\'s privacy statement is '
        + PRIVACY_HTML + ' published at a public address. Without that sentence the reader writes a '
        + 'second privacy text into the form, and two texts drift:\n  '
        + JSON.stringify(step.body.map((entry) => excerpt(entry.text))
            .filter((text) => text.includes(PRIVACY_HTML))));

    const copies = step.body
        .filter((entry) => entry.text.includes('复制'))
        .filter((entry) => entry.text.includes('HTML') || entry.text.includes(PRIVACY_HTML) || entry.text.includes('这份'));
    assert.ok(copies.length >= 1,
        CHECKLIST + ':' + step.line + ' step ⑧ does not say what to do if the AGC form wants the '
        + 'declaration as text: copy it from that page. The alternative is a second version of the same '
        + 'statement, written by hand into a form, with nothing keeping the two equal:\n  '
        + JSON.stringify(step.body.map((entry) => excerpt(entry.text)).filter((text) => text.includes('复制'))));
});
