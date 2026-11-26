// T-12 DoD 1,2,3 — the eleven steps, who does each one, and the four blockers: the one the user decided,
// ticked and naming its address, and the three nobody here can tick.
//
// Traceability. The task row's DoD section, three items, quoted:
//
//   DoD 1 - "11 步齐，每步三栏「谁做（你/我）/ 在哪做 / 要准备什么」：① 名称可用性 → ② 建应用 →
//   ③ 证书与 Profile → ④ 出包 → ⑤ 上传 `.app` → ⑥ 合法性检测 → ⑦ 上架自检 → ⑧ 隐私声明与隐私标签 →
//   ⑨ APP 备案（平台「鸿蒙」+ 包名）→ ⑩ 电子版权证书（软件名 `Trilium 笔记`）→ ⑪ 提交审核".
//   DoD 2 - "隐私标签写「不涉及个人信息收集」+ 理由；写明 AGC 那边是「把 `docs/store/privacy-policy.html`
//   发布到一个公开地址」，若表单要文本就**从这份 HTML 复制**".
//   DoD 3 - "阻塞项四项：AGPL 地址已填（且不是上游地址）、名称可用性已查、发布证书已就位、
//   隐私政策已发布到公开地址".
//
// What this case judges, and what it leaves to the sibling `case-01`.
//
// `case-01` judges the four values (Chinese and English name, version, bundle name, AGPL address) have
// one definition each across all the material this job wrote. This case judges the *structure* of the
// one document an operator acts on: are the steps the eleven the row pins, in that order; does each
// step say who does it, where, and what to bring; do the four blockers name a concrete artefact; and -
// the half no other case asks - is every AGC-side click attributed to 你 and never to 我?
//
// The ownership question is why this file exists. 我 in this checklist means the repository side (the
// document says so itself, and the assertion below checks that it does). The repository side has no
// AGC account, no developer identity and no certificate. A step whose 谁做 says 我 while its 在哪做
// says "AGC → …" is a lie with a real cost: the reader skips it, because the document said somebody
// else does it, and the upload never happens. So for the seven steps that are a click inside somebody's
// AGC or filing account - create the app, upload the .app, the legality check, the store self-check,
// the APP filing, the e-copyright certificate, submit for review - 谁做 must be 你, and must not
// include 我.
//
// One deliberate limit, written down so a later reader does not "strengthen" this into a false red:
// step ⑧ is NOT in that seven. Filling in AGC's privacy statement is 你's click, but publishing
// `docs/store/privacy-policy.html` at a public address is the repository side's half of the same step,
// and the document owns it as "你 + 我" for exactly that reason. A rule of the shape "any step whose
// 在哪做 mentions AGC may not say 我" would red a correct document; the seven are the rule, and the
// reason they are those seven is that the whole step is one click inside an account.
//
// Three values are read from the files that define them rather than copied into an assertion: the bundle
// name from `AppScope/app.json5`, the software name from
// `AppScope/resources/zh_CN/element/string.json`, and the AGPL source address from
// `APP_META.agplSourceUrl` in `compatibility/overlay/standalone/60-about-meta.js`. A literal here would
// be a second copy of a value that another file owns - it goes stale the day the manifest changes, and
// it stays green while the checklist sends the operator to file an application under the previous
// package name, or to publish the previous address.
//
// The four blocking items are judged in the state they are in today, and the task row's DoD 3 leaves
// room for exactly one of them to have moved: the user decided this build's public source address
// (2026-11-27, this build's own repository), so "AGPL 地址已填" is ticked and has to name that address.
// The other three - the name availability, the release certificate, the published privacy policy - still
// cannot be cleared from inside this repository: two need an account, one needs a certificate AGC issues,
// one needs a public address nobody has published yet. A ticked box on any of those tells the operator
// the material is ready when it is not.
//
// The red runs this case can be shown with, and was (see the QA report):
//   1. in a throwaway copy of `docs/store/submission-checklist.md` (plus the two manifest files and the
//      `APP_META` module these assertions read, and nothing else), swap the titles of steps ⑤ and ⑥:
//      the order test goes red and names both headings.
//   2. in the same copy, change step ⑤'s `- **谁做**：你` to `- **谁做**：我`, leaving its
//      `- **在哪做**：AGC → 应用 → 上传（版本/包管理）。` line alone: the ownership test goes red and
//      names the step and the line.
//   3. in the same copy, untick the AGPL item (`- [x]` → `- [ ]`) while `APP_META.agplSourceUrl` still
//      holds the address: the blocker test goes red and names the item as unticked though it is decided.
//   4. in the same copy, tick any of the other three (`- [ ]` → `- [x]`): the blocker test goes red and
//      names that item, because nothing on this side can clear it.
//   5. in the same copy, leave the AGPL item ticked but delete the address from it: the blocker test goes
//      red and names the value `APP_META.agplSourceUrl` actually holds.
// Point `T12_ROOT` at that copy - the same variable the sibling case uses, so one copy repoints this
// whole task folder - and run this file alone. The copy holds exactly the four files these assertions
// read; nothing else is copied, and nothing is written anywhere.
//
// No build, no device, no network (qa/gaps.md G1/G6). Nothing is written.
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

/** The eleven numerals the row pins, in the order it pins them. */
const NUMERALS = ['①', '②', '③', '④', '⑤', '⑥', '⑦', '⑧', '⑨', '⑩', '⑪'];

/**
 * The eleven steps, in the pinned order, each with the word its heading has to carry.
 *
 * The numeral and the heading are checked separately on purpose: a reordered section keeps its numeral
 * and a renumbered one keeps its heading, and either way a reader follows the wrong order.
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
    { numeral: '⑪', what: '提交审核', title: /提交审核/u }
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
    { numeral: '⑪', what: 'submit for review' }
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
 * (`现状`, `阻塞项`, `十一步`, `提交之后`, `这份清单与其它文件的关系`), and text from one of those must never
 * be read as part of the last step.
 */
function stepsOf(markdown) {
    const steps = [];
    let current = null;
    markdown.split('\n').forEach((line, index) => {
        const heading = /^###\s+([①②③④⑤⑥⑦⑧⑨⑩⑪])\s*(.*)$/u.exec(line);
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
// DoD 1 - the eleven steps, in order, each with its three columns
// ---------------------------------------------------------------------------

test('the eleven steps are the ones the row pins, in the pinned order', () => {
    const steps = stepsOf(repoText(CHECKLIST));

    assert.equal(steps.length, PINNED_STEPS.length,
        CHECKLIST + ' has ' + steps.length + ' numbered step(s) (`### ①`-style headings), the task row '
        + 'pins ' + PINNED_STEPS.length + '. Steps found: '
        + JSON.stringify(steps.map((step) => step.numeral + ' ' + step.title))
        + '. A missing step is a click the reader never makes, and a twelfth one is a promise nobody '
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
// DoD 3 - the four blocking items
// ---------------------------------------------------------------------------

/**
 * The four items the row pins, each with the state of its box today, the words that make it act-able:
 * a label an operator can recognise, and the concrete artefact or state the item is about.
 *
 * "Present" was never the interesting claim. A blocker that says "the certificate" sends the reader to
 * look for one thing; a blocker that says `.cer`, `.p7b`, `.p12` sends them to three files that either
 * exist on the machine or do not.
 *
 * `ticked` is `true` for the AGPL item alone: the address it asks for is decided, so the box is closed
 * and the item has to carry the value. The other three stay open - nothing on this side of the delivery
 * can clear them.
 */
const BLOCKERS = [
    {
        what: 'AGPL 地址已填',
        anchor: /AGPL/u,
        ticked: true,
        needs: ['APP_META.agplSourceUrl', '上游'],
        why: 'an offer of source is an address; without the field that holds it, and without saying the '
            + 'address is not upstream\'s unmodified repository, the blocker cannot be ticked correctly'
    },
    {
        what: '名称可用性已查',
        anchor: /名称可用性/u,
        ticked: false,
        needs: [],
        why: 'the name is what may already be taken, and AGC is where it is checked'
    },
    {
        what: '发布证书已就位',
        anchor: /发布证书/u,
        ticked: false,
        needs: ['.cer', '.p7b', '.p12'],
        why: 'three files have to be on the machine before step ③ can be done; a blocker that names none '
            + 'of them is ticked by whoever feels ready'
    },
    {
        what: '隐私政策已发布到公开地址',
        // Not /隐私政策/: the name-availability item above mentions 隐私政策 in passing (renaming the
        // app would touch the policy text too), and a looser anchor would find two items for one blocker.
        anchor: /隐私政策已发布/u,
        ticked: false,
        needs: ['docs/store/privacy-policy.html', '公开地址'],
        why: 'the text exists and the address does not; the blocker has to name which page has to be '
            + 'published where'
    }
];

test('the four blocking items are present, the decided one ticked and naming its address, the other three open', async () => {
    const markdown = repoText(CHECKLIST);
    const items = blockerItems(markdown);

    assert.equal(items.length, BLOCKERS.length,
        CHECKLIST + ' lists ' + items.length + ' blocking item(s) under its 阻塞项 heading, the task row '
        + 'pins ' + BLOCKERS.length + ':\n  '
        + JSON.stringify(items.map((item) => '[' + item.box + '] ' + excerpt(item.text, 70))));

    // The address the ticked item has to name, read from the module that owns it.
    const address = await agplSourceUrl();

    // Every box, judged in the state the four are in today. One of them has moved: the user decided the
    // public place of this build's corresponding source, so that box is closed and has to carry the
    // value. The other three cannot be closed from inside this repository, and a tick on one of them is
    // a promise nobody kept.
    for (const item of items) {
        const pinned = BLOCKERS.filter((blocker) => blocker.anchor.test(item.text));
        assert.equal(pinned.length, 1,
            CHECKLIST + ':' + item.line + ' blocking item "' + excerpt(item.text, 60) + '" carries '
            + pinned.length + ' of the pinned labels; each of the four is one line the operator ticks or '
            + 'does not, so this case can say what its box should be. Items found:\n  '
            + JSON.stringify(items.map((candidate) => '[' + candidate.box + '] '
                + excerpt(candidate.text, 70))));

        const [blocker] = pinned;
        const ticked = item.box === 'x' || item.box === 'X';

        assert.equal(ticked, blocker.ticked,
            ticked
                ? CHECKLIST + ':' + item.line + ' blocking item "' + excerpt(item.text, 60) + '" ('
                    + blocker.what + ') is ticked. Nothing here can clear it: two of the four need an '
                    + 'account, one needs a certificate AGC issues, one needs a public address nobody has '
                    + 'published yet. A ticked box tells the operator the material is ready when it is '
                    + 'not, and the upload then fails for a reason the document promised would not happen'
                : CHECKLIST + ':' + item.line + ' blocking item "' + excerpt(item.text, 60) + '" ('
                    + blocker.what + ') is unticked, and it is decided: the user fixed this build\'s public '
                    + 'source address, and ' + META + ' carries it as `APP_META.agplSourceUrl`. A box left '
                    + 'open sends the operator to settle what is already settled');

        if (blocker.ticked) {
            assert.ok(item.text.includes(address),
                CHECKLIST + ':' + item.line + ' the ticked "' + blocker.what + '" item does not name the '
                + 'address that makes it true: ' + JSON.stringify(address) + ' (`APP_META.agplSourceUrl`, '
                + META + '). A ticked blocker with no address is a box somebody ticked:\n  '
                + JSON.stringify(excerpt(item.text, 200)));
        }
    }

    for (const blocker of BLOCKERS) {
        const matches = items.filter((item) => blocker.anchor.test(item.text));
        assert.equal(matches.length, 1,
            CHECKLIST + ' has ' + matches.length + ' blocking item(s) naming ' + JSON.stringify(blocker.what)
            + '; the four are each one line the operator ticks or does not, and a missing one is a '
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
