// Case T-10 - the signing manual, judged as a shape a reader can follow and as a file that leaks nothing.
//
// PRD MH7 asks for one manual: AGC 建应用 → 申请发布证书 → 申请发布 Profile → 本地填入 `signingConfigs` →
// 出包 → 上传, with 私钥/证书/口令不进 git. T-10's row turns that into four things this case checks, and
// they are the four because each of them is a way the manual can look finished and still be useless:
//
//   1. **the clean-checkout prerequisite (`C-04`)**. `build-app.mjs` deliberately does NOT take the
//      upstream source or install its `node_modules` - that bookkeeping stayed in `build-hap.mjs`
//      (ADR 0015 §"还有一条真实限制", HLD §7.7). A manual that starts at "run build-app.mjs" is a
//      manual that fails on the first machine it is read on, at the bundle step, with an error the
//      reader cannot connect to anything they were told. So the row asks for the sentence that
//      sends the reader to `build-hap.mjs` first, the WHY, and the "do not copy that logic over"
//      that keeps the next person from pasting it into `build-app.mjs` and creating a second copy
//      of a rule this repository only wants one of;
//   2. **seven steps, each with 在哪做 / 要准备什么 / 做完怎么确认**. The three labels are the row's
//      own words. They are asserted per step, inside that step's own section, because "the manual
//      mentions 要准备什么 somewhere" is satisfied by one step having it and six not;
//   3. **no secret**. Three scans, all of them mechanical: no PEM `PRIVATE KEY` block, no long
//      base64/hex run (which is what a certificate, a signature or a keystore blob becomes when it
//      is pasted in), and every `storePassword` / `keyPassword` value written as the empty string.
//      The empty string is the row's literal reading ("没有非空 `storePassword`/`keyPassword` 值")
//      and it is also the honest one for this repository: those two values are written by DevEco as
//      an encrypted string, so the manual shows the shape and hands the value to DevEco instead of
//      teaching anybody to hand-copy it. A fifth scan compares against `build-profile.json5` itself:
//      the encrypted strings this repository really carries must not appear in the manual, because
//      "an encrypted string is not a secret" is a claim nobody here can check;
//   4. **the three facts a reader will otherwise get wrong**: debug signing and release signing are
//      different things; `.app` does not sideload (`code:9568320`); and the HAP that was tried on
//      the device is NOT the HAP inside the uploaded `.app` - T-01 answered X2 with two files, one
//      build, different bytes, and the row makes that a sentence of the manual.
//
// What this case deliberately does NOT check: whether AGC accepts the package. HLD X2 forbids any
// document from claiming that before the evidence exists, and the evidence (T-01 §4) says the
// answer belongs to AGC's 合法性检测. So the manual is checked for NOT making that claim, which is
// the one negative assertion in this file (`这个包可以上传`).
//
// Nothing here runs a build: qa/gaps.md G6 keeps builds out of the shared suite, and T-10 holds no
// build token. The manual is text; the case reads text.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..', '..');

/** The one file this case is about - the row's `docs/store/signing.md`. */
const manualPath = join(repoRoot, 'docs', 'store', 'signing.md');

/** The tracked file whose real values the manual must not quote. */
const buildProfilePath = join(repoRoot, 'build-profile.json5');

/**
 * The manual as text, with the three properties a reader of this repository is promised: it is
 * there, it is UTF-8 without a BOM, and it uses LF. The last two are asserted on the bytes rather
 * than on the string, because `readFileSync(…, 'utf8')` decodes a BOM into a character that the
 * string comparisons below would then be written around instead of reported.
 */
function manualText() {
    assert.equal(existsSync(manualPath), true,
        'docs/store/signing.md does not exist. T-10\'s row makes it the one product of this task: '
        + 'PRD MH7 asks for a manual that walks from AGC 建应用 to an uploaded .app, and today the '
        + 'only signing material in this repository is the debug block in build-profile.json5');
    const bytes = readFileSync(manualPath);
    assert.equal(bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf, false,
        'docs/store/signing.md starts with a UTF-8 BOM. This repository writes text files as UTF-8 '
        + 'without one, and a BOM shows up as a stray character in every tool that reads the file');
    const text = bytes.toString('utf8');
    assert.equal(text.includes('\r'), false,
        'docs/store/signing.md contains a CR. The repository keeps text files LF, and a CRLF file '
        + 'makes every line differ from its neighbours for no reader');
    return text;
}

/**
 * The manual with the two pieces of Markdown noise removed: inline emphasis and code ticks.
 *
 * The assertions below are about what the manual SAYS, not about how it is decorated, so a sentence
 * that becomes bold, or whose command is set in `` ` `` later, still matches. Whitespace is collapsed
 * to one space at the same time, which is what makes a sentence survive being re-wrapped: the two
 * counts the crew's rules warn about (flattened and line-by-line) only disagree when a sentence is
 * split across lines, and every sentence here is long enough to be.
 */
function flattened(text) {
    return text
        .replace(/[`*]/g, '')
        .replace(/\s+/g, ' ')
        .trim();
}

/** One lower-case key with its value, as `build-profile.json5` carries it today. */
function profileValue(key) {
    if (!existsSync(buildProfilePath)) {
        return null;
    }
    const text = readFileSync(buildProfilePath, 'utf8');
    const match = new RegExp('"' + key + '"\\s*:\\s*"([^"]*)"').exec(text);
    return match === null ? null : match[1];
}

// ---------------------------------------------------------------------------
// the seven steps
// ---------------------------------------------------------------------------

const STEP_MARKS = ['一', '二', '三', '四', '五', '六', '七'];

/** The heading that opens a step: `### 第 3 步 — …`, and nothing else, counts. */
const STEP_HEADING = new RegExp('^#{2,4}\\s*第\\s*([' + STEP_MARKS.join('') + '])\\s*步', 'm');

/**
 * Each step, the section that belongs to it, and what that section has to say.
 *
 * The keywords are not decoration: each one is the artifact or the place the step is about, so a
 * section holding the right three labels but the wrong subject - step 5 telling where to upload,
 * say, because two steps were swapped - does not pass. That swap is the failure a reader pays for
 * in the AGC console, an hour in, when the profile they were told to make does not exist.
 */
const STEPS = [
    {
        mark: '一',
        subject: '建应用',
        needs: ['AGC', '建应用', 'com.leo50896.triliumnotes'],
        why: 'step 1 must say where the app is created and which bundle name it is created with; '
            + 'AGC cannot rename one afterwards, so the name in this step is the one thing worth '
            + 'reading twice',
    },
    {
        mark: '二',
        subject: '发布证书 .cer',
        needs: ['发布证书', '.cer', '证书管理', '.csr'],
        why: 'step 2 must produce a RELEASE certificate, and must say that AGC signs it from a CSR '
            + 'the reader generates locally - a `.cer` with no story about where it came from is a '
            + 'file the reader cannot make',
    },
    {
        mark: '三',
        subject: '发布 Profile .p7b',
        needs: ['发布 Profile', '.p7b', 'Profile 管理'],
        why: 'step 3 must produce the RELEASE profile, tied to the bundle name and to the '
            + 'certificate of step 2; a debug profile downloads just as easily and is useless here',
    },
    {
        mark: '四',
        subject: '密钥库 .p12',
        needs: ['.p12', '密钥库', 'keytool', 'SHA256withECDSA', 'P-256'],
        why: 'step 4 must say the keystore is made LOCALLY and that its key has to be an EC key, '
            + 'because build-profile.json5 pins signAlg SHA256withECDSA - a keystore whose key '
            + 'cannot sign the configured algorithm fails at the signing step with nothing useful',
    },
    {
        mark: '五',
        subject: 'signingConfigs',
        needs: ['signingConfigs', 'certpath', 'keyAlias', 'keyPassword', 'profile', 'signAlg', 'storeFile', 'storePassword'],
        why: 'step 5 must show the real shape of this repository\'s signing config - all seven '
            + 'material fields, spelled as build-profile.json5 spells them - rather than a generic '
            + 'list of three paths',
    },
    {
        mark: '六',
        subject: '出包',
        needs: ['node compatibility/build/build-app.mjs', 'inspect-package.mjs', 'build\\outputs\\default'],
        why: 'step 6 must give the verbatim command, the path of the artifact, and the check that judges '
            + 'the artifact rather than the build',
    },
    {
        mark: '七',
        subject: '上传 .app',
        needs: ['.app', '上传', '合法性检测'],
        why: 'step 7 must end at AGC with the .app, and must say that the answer to "is this '
            + 'package accepted" comes from 合法性检测 - the one thing this repository\'s evidence '
            + 'cannot answer (HLD X2)',
    },
];

/** The body of each step: from its heading to the next step heading or the next top-level one. */
function stepSections(text) {
    const lines = text.split('\n');
    const heads = [];
    for (const [index, line] of lines.entries()) {
        const match = STEP_HEADING.exec(line);
        if (match !== null) {
            heads.push({ mark: match[1], from: index });
        }
    }
    return heads.map((head, position) => {
        const limit = position + 1 < heads.length ? heads[position + 1].from : lines.length;
        let end = limit;
        for (let index = head.from + 1; index < limit; index++) {
            if (/^#{1,2}\s/.test(lines[index])) {
                end = index;
                break;
            }
        }
        return { mark: head.mark, at: head.from + 1, body: lines.slice(head.from, end).join('\n') };
    });
}

// ---------------------------------------------------------------------------
// 1. the file itself
// ---------------------------------------------------------------------------

test('T-10 DoD: the manual is there, UTF-8 without a BOM, and LF throughout', () => {
    const text = manualText();

    assert.ok(text.length > 1500,
        'docs/store/signing.md is ' + text.length + ' bytes. A manual of seven steps, each with where '
        + 'to do it, what to prepare and how to confirm, does not fit in that; a stub that would be '
        + 'satisfied by "create the certificate in AGC" is what this length is guarding against');

    // A heading, not a bare wall of text: the seven-step section below is found by its headings.
    assert.match(text, /^#\s+\S/m,
        'docs/store/signing.md has no `#` heading, so it does not open with what it is for');
});

// ---------------------------------------------------------------------------
// 2. the clean-checkout prerequisite (C-04)
// ---------------------------------------------------------------------------

test('T-10 DoD: the clean checkout goes through build-hap.mjs first, and says why', () => {
    const text = flattened(manualText());

    // --- the sentence: no node_modules → run build-hap.mjs, and it does the three things ----------
    assert.ok(text.includes('node_modules'),
        'the manual never mentions node_modules. The prerequisite it has to state is exactly '
        + '"this checkout has no node_modules yet", and a reader who does not meet that fact here '
        + 'meets it as a failure at the bundle step');
    assert.ok(text.includes('先跑一次 node compatibility/build/build-hap.mjs'),
        'the manual does not tell the reader to run build-hap.mjs first. The row\'s first DoD item '
        + 'is that sentence: on a clean checkout `node compatibility/build/build-hap.mjs` is the '
        + 'step that makes `build-app.mjs` possible');
    assert.ok(text.includes('取上游源码'),
        'that prerequisite does not say build-hap.mjs TAKES the upstream source. This checkout has '
        + 'no Trilium-0.107.0/ either (it is git-ignored), so "it fetches the source" is half of why '
        + 'the step exists');
    assert.ok(text.includes('pnpm install'),
        'that prerequisite does not name `pnpm install`. Installing the upstream dependencies is '
        + 'the second thing the step does (CRD 0013) and the only slow one; a reader who does not '
        + 'expect it reads the four-minute first build as a hang');
    assert.ok(text.includes('出 HAP'),
        'that prerequisite does not say the step also produces a HAP, so what it is for is left to '
        + 'the reader: on this repository the first build is how the toolchain gets proved before '
        + 'anybody asks it for a release package');
    assert.ok(text.includes('build-app.mjs 才能工作'),
        'the prerequisite does not say that build-app.mjs only works AFTER it. Without that clause '
        + 'the sentence is a suggestion, and following "build-app.mjs, then if it complains, '
        + 'build-hap.mjs" fails the way the row was written to prevent');

    // --- the why -----------------------------------------------------------------------------------
    assert.ok(text.includes('为什么'),
        'the manual states the prerequisite but never says why. The row asks for the why in so many '
        + 'words: a rule a reader understands survives the next refactor, and a rule they only obey '
        + 'does not');
    assert.ok(text.includes('不含取源'),
        'the why does not say that build-app.mjs does NOT take the source (ADR 0015 keeps that '
        + 'bookkeeping in build-hap.mjs). That is the reason the prerequisite exists at all; '
        + '"build-app.mjs is not enough on a clean checkout" without the reason reads as a bug');
    assert.match(text, /不要[^。]{0,40}抄/,
        'the manual does not tell the reader NOT to copy the take-the-source / install-dependencies '
        + 'logic into build-app.mjs. HLD §7.7 and ADR 0015 both forbid it, and the way that rule '
        + 'dies is a reader pasting it in because it looked like the missing piece');

    // The one command the prerequisite is about, spelled the way the repository spells it.
    assert.ok(text.includes('node compatibility/build/build-hap.mjs') && text.includes('node compatibility/build/build-app.mjs'),
        'the manual does not spell both commands as `node compatibility/build/…`: the prerequisite '
        + 'is about two files this repository has, and a shortened form sends the reader looking');
});

// ---------------------------------------------------------------------------
// 3. seven steps
// ---------------------------------------------------------------------------

test('T-10 DoD: seven steps, in the row\'s order, each with 在哪做 / 要准备什么 / 做完怎么确认', () => {
    const sections = stepSections(manualText());

    assert.equal(sections.length, STEPS.length,
        'the manual has ' + sections.length + ' step heading(s), not 7. Found: '
        + (sections.length === 0 ? 'none' : sections.map((step) => '第' + step.mark + '步').join('、')));

    assert.equal(sections.map((step) => step.mark).join(''), STEP_MARKS.join(''),
        'the steps are not 一 to 七 in order (got ' + sections.map((step) => step.mark).join('') + '). '
        + 'Each step needs the artifact the step before it produced, so the order is part of the '
        + 'instruction: a reader who meets the profile step before the certificate step has nothing '
        + 'to give AGC');

    for (const [index, section] of sections.entries()) {
        const expected = STEPS[index];
        const label = 'step 第' + section.mark + '步 (' + expected.subject + ')';
        assert.equal(section.mark, expected.mark, label + ' is not where the row puts it');
        const body = flattened(section.body);

        for (const phrase of ['在哪做', '要准备什么', '做完怎么确认']) {
            assert.ok(section.body.includes(phrase),
                label + ' has no 「' + phrase + '」. The row asks for all three in every step: '
                + 'where it is done, what has to be ready, and how the reader knows it worked. '
                + 'Missing one of them is how a manual becomes a list of nouns');
        }

        // The three labels have to carry something, not sit there as empty bullets.
        for (const phrase of ['在哪做', '要准备什么', '做完怎么确认']) {
            const line = section.body.split('\n')
                .find((candidate) => candidate.includes(phrase)) ?? '';
            const after = flattened(line.slice(line.indexOf(phrase) + phrase.length))
                .replace(/^[：:\-—*\s]+/, '');
            assert.ok(after.length >= 8,
                label + ' says 「' + phrase + '」 and then nothing (' + JSON.stringify(after) + '). '
                + 'The three labels are the row\'s structure, and an empty one is worse than a '
                + 'missing one: it looks answered');
        }

        for (const keyword of expected.needs) {
            assert.ok(body.includes(keyword),
                label + ' never mentions `' + keyword + '`. ' + expected.why);
        }
    }
});

// ---------------------------------------------------------------------------
// 4. no secret
// ---------------------------------------------------------------------------

test('T-10 DoD: the manual carries no private key, no long blob, and no password value', () => {
    const text = manualText();

    // --- a) no PEM private key -------------------------------------------------------------------
    assert.equal(/-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(text), false,
        'docs/store/signing.md contains a PEM private key block. The keystore holds the private '
        + 'key; the manual may only name its path, because this repository has a remote');

    // --- b) no long base64/hex run --------------------------------------------------------------
    const blob = /[A-Za-z0-9+/]{40,}={0,2}/.exec(text);
    assert.equal(blob, null,
        'docs/store/signing.md contains a 40+ character base64/hex run'
        + (blob === null ? '' : ': ' + JSON.stringify(blob[0].slice(0, 60) + '…'))
        + '. That is the shape a certificate, a signature or a keystore blob takes when it is '
        + 'pasted into a document, and none of the three belongs in a file with a remote');

    // --- c) every password field is written empty ------------------------------------------------
    const passwordKeys = [...text.matchAll(/"(storePassword|keyPassword)"\s*:\s*("([^"]*)"|([^,\s}]+))/g)];
    assert.ok(passwordKeys.length >= 2,
        'the manual never shows a `storePassword` / `keyPassword` field with a value. Step 5 has to '
        + 'show the real shape of `signingConfigs`, and those two fields are part of it - an example '
        + 'that quietly omits them teaches nobody what DevEco is about to write');
    for (const match of passwordKeys) {
        const value = match[3] ?? match[4] ?? '';
        assert.equal(value, '',
            'the manual gives `' + match[1] + '` the non-empty value ' + JSON.stringify(value)
            + '. The row forbids a non-empty value for either key, and the reason is on this '
            + 'repository: DevEco writes those two as an encrypted string, so the manual shows the '
            + 'field and leaves the value to DevEco rather than teaching a hand-copy');
    }

    // --- d) not the values this repository really carries ---------------------------------------
    const storePassword = profileValue('storePassword');
    const keyPassword = profileValue('keyPassword');
    for (const [name, value] of [['storePassword', storePassword], ['keyPassword', keyPassword]]) {
        if (value === null || value === '') {
            continue;
        }
        assert.equal(text.includes(value), false,
            'docs/store/signing.md quotes the `' + name + '` value of build-profile.json5. Whether '
            + 'that encrypted string is a secret is not something this repository can check, so the '
            + 'manual does not carry it: the field is shown, the value is left empty');
    }
});

// ---------------------------------------------------------------------------
// 5. the three facts
// ---------------------------------------------------------------------------

test('T-10 DoD: the packaging command is verbatim, and the manual does not promise an accepted package', () => {
    const text = manualText();
    const flat = flattened(text);

    // The command, alone on its line, so it can be copied out of the page.
    assert.match(text, /^node compatibility\/build\/build-app\.mjs$/m,
        'docs/store/signing.md has no line that is exactly `node compatibility/build/build-app.mjs`. '
        + 'The row pins that command as the way the package is produced, and a command folded into a '
        + 'sentence is one the reader retypes');

    // The check that judges the artifact rather than the build.
    assert.ok(flat.includes('node compatibility/build/inspect-package.mjs'),
        'the manual does not send the reader to inspect-package.mjs. "The build exited 0" and "the '
        + 'package is acceptable" are two different questions (PRD MH2), and this repository has a '
        + 'command for the second one that costs a second instead of a build');

    // HLD X2: no document may claim the package can be uploaded before the evidence exists, and
    // the evidence never makes that claim either - it hands the answer to AGC.
    assert.equal(text.includes('这个包可以上传'), false,
        'docs/store/signing.md says 「这个包可以上传」. HLD X2 forbids any document from making that '
        + 'claim: T-01\'s evidence (§4) ends by saying the answer belongs to AGC\'s 合法性检测, and a '
        + 'manual that promises it turns a check the user has to run into a sentence they trusted');
    assert.ok(flat.includes('合法性检测'),
        'the manual never names 合法性检测 - the AGC step that actually answers "is this package '
        + 'accepted". It is where the reader has to look, and it is the only place X2 permits');
});

test('T-10 DoD: debug and release signing are told apart, and the two files are not one file', () => {
    const text = manualText();
    const flat = flattened(text);

    // --- a) `.app` does not sideload --------------------------------------------------------------
    assert.ok(text.includes('code:9568320'),
        'the manual does not carry the real error code the sideload of a .app produces. The row '
        + 'names `code:9568320`, and it is the one line that stops a reader from spending an hour on '
        + '"why will my package not install"');
    assert.ok(flat.includes('no signature file'),
        'the manual names the error code but not the message it comes with (`error: no signature '
        + 'file`). A reader who greps the code in their console needs the line, and the message is '
        + 'what the console shows');

    // --- b) debug vs release ---------------------------------------------------------------------
    assert.ok(flat.includes('调试签名') && flat.includes('发布签名'),
        'the manual never puts debug signing and release signing side by side. Everything the user '
        + 'has today is debug signing; nothing about the current setup says which of the two the '
        + 'store needs (PRD MH7)');
    assert.ok(flat.includes('appProvisionType'),
        'the manual does not name `appProvisionType`. That is the field that says which kind of '
        + 'signature a package carries, and it is how T-01\'s evidence (§5) read `debug` off the '
        + 'device - the fact this whole manual changes');

    // --- c) the two files are different bytes ----------------------------------------------------
    assert.ok(flat.includes('不是同一个文件'),
        'the manual does not say that the HAP verified on the device and the .app uploaded to AGC '
        + 'are not the same file. T-10\'s row names that sentence, and it is the difference between '
        + '"I tried it on my phone" and "the package was verified"');
    assert.ok(flat.includes('111,842,982') && flat.includes('111,796,576'),
        'the manual does not carry the two measured sizes that make "not the same file" concrete '
        + '(the signed HAP on disk and the HAP inside the .app, one build, T-01 evidence §4). '
        + 'Without numbers the sentence is a claim; with them it is a reading somebody can repeat');
});
