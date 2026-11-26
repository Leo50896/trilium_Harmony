// T-08 DoD 1,2 — every capability the market copy claims is backed by a permission or a code path in
// this repository, and the unlock feature deleted on 2026-11-25 is claimed nowhere in the listing.
//
// Traceability: task T-08, DoD items 1 and 2 (docs/tasks/tasks.md v20, "## T-08 — 应用市场文案").
// Item 1 asks for the five AGC fields plus the 隐私标签答案 paragraph; item 2 requires the six native
// capabilities to be described (本地 / 离线 / 相机 / 文件 / 剪贴板 / 备份) and forbids any
// biometric / fingerprint / face lock claim, because that lock was deleted on 2026-11-25.
//
// One line, what this proves: each of the six capability paragraphs in `## 完整介绍` points at
// something that really exists in the tree — a declared permission, a host entry point, the wiring
// that connects it, and the page-side consumer — the privacy-label paragraph gives the published
// policy's own reasons (and the permission it names is the manifest's only permission), and nothing
// anywhere in the listing brings the deleted unlock screen back.
//
// Where this differs from case-01, which covers the same two DoD items: case-01 counts the five
// fields, measures the one-line pitch against 80 code points, and compares both application names and
// the version with `string.json` / `app.json5`. That asks "is the form complete and well shaped".
// This asks a different question — "is there anything in the repository that makes that sentence
// true?" — because the listing is what a reviewer measures the bundle against, and a sentence no code
// backs is exactly the false functional claim review rule 3.5 exists to catch. case-01 checks that the
// six WORDS are present; this checks what each word POINTS AT.
//
// The direction of every assertion: the document is the subject. A capability paragraph that stops
// naming its mechanism (where the notes live, that the camera is the system's, that the clipboard is
// write-only, where the backup file lands) reddens here, and so does a mechanism that disappeared from
// the code while the copy still promises it. Absence assertions read code with its full-line comments
// removed — this repository documents removed methods by name in prose (`KitRouter.ets` says
// `readClipboard` is gone), and a case that could not tell that comment from a call would punish the
// honest comment instead of the resurrected feature.
//
// What this case deliberately cannot prove, and does not pretend to:
//   - that the backed features WORK on a device. `qa/gaps.md` G20 records that backup
//     export/download/restore has never completed once in this repository, and G3 that camera, file
//     and clipboard behaviour on real hardware is unverified. A claim can point at a real surface
//     that is still broken; only a device session can judge that.
//   - that AGC's form accepts this copy (character limits, keyword separators, category options).
//     That is `qa/gaps.md` G42, and the repository holds no AGC specification to test against.
//   - that "offline" is observable. The strongest repository-visible backing is that the app's own
//     page arrives from bytes packed inside the package over loopback, and that the only network
//     destination the page ever names is the server its owner typed in — so opening the app is not a
//     network fetch. That is the surface, not a measurement of it.
//
// Two environment variables exist only so this case can be shown to fail without ever writing in the
// repository: `QA_LISTING_FILE` points the document assertions at a throwaway copy of the listing, and
// `QA_REPO_ROOT` points the evidence assertions at a throwaway tree holding the named files. Run with
// neither and it reads this repository. Nothing here writes anything.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const defaultRepoRoot = resolve(here, '..', '..', '..');
const repoRoot = process.env.QA_REPO_ROOT ? resolve(process.env.QA_REPO_ROOT) : defaultRepoRoot;

/** One path inside the tree under test. */
function repoPath(...parts) {
    return join(repoRoot, ...parts);
}

const listingPath = process.env.QA_LISTING_FILE
    ? resolve(process.env.QA_LISTING_FILE)
    : repoPath('docs', 'store', 'listing.md');
const policyPath = repoPath('docs', 'store', 'privacy-policy.html');
const modulePath = repoPath('entry', 'src', 'main', 'module.json5');

/** The app's own ArkTS source, and the page-side overlay that is packed into the bundle. */
const HOST = ['entry', 'src', 'main', 'ets', 'host'];
const OVERLAY = ['compatibility', 'overlay', 'standalone'];

// ---------------------------------------------------------------------------
// reading files
// ---------------------------------------------------------------------------

/** One file's text, with a message that names the file rather than reporting "ENOENT". */
function readText(path, what) {
    assert.equal(existsSync(path), true, what + ' does not exist: ' + path);
    return readFileSync(path, 'utf8').replace(/^\uFEFF/, '');
}

/**
 * JSON5 -> JSON for the subset these manifests use: `//` and block comments, trailing commas.
 *
 * Walked character by character, because a regular expression cannot tell a comment from a `//`
 * inside a string, and `module.json5` quotes error codes in its comments — a string-eating stripper
 * turns a parseable manifest into "unexpected token", or into a shorter document that still parses.
 */
function stripJson5(text, label) {
    let out = '';
    let inString = false;
    let index = 0;
    while (index < text.length) {
        const character = text[index];
        if (inString) {
            out += character;
            if (character === '\\') {
                out += text[index + 1] ?? '';
                index += 2;
                continue;
            }
            if (character === '"') inString = false;
            index += 1;
            continue;
        }
        if (character === '"') {
            inString = true;
            out += character;
            index += 1;
            continue;
        }
        if (character === '/' && text[index + 1] === '/') {
            const newline = text.indexOf('\n', index);
            index = newline < 0 ? text.length : newline;
            continue;
        }
        if (character === '/' && text[index + 1] === '*') {
            const end = text.indexOf('*/', index + 2);
            index = end < 0 ? text.length : end + 2;
            continue;
        }
        if (character === ',') {
            let next = index + 1;
            while (next < text.length && /\s/.test(text[next])) next += 1;
            if (text[next] === '}' || text[next] === ']') {
                index += 1;
                continue;
            }
        }
        out += character;
        index += 1;
    }
    assert.equal(inString, false, label + ' ends inside a string literal - it cannot be read');
    return out;
}

function readJson5(path, what) {
    try {
        return JSON.parse(stripJson5(readText(path, what), what));
    } catch (error) {
        assert.fail(what + ' could not be parsed after removing JSON5 comments and trailing commas: '
            + error.message);
    }
}

/** The permission names the manifest really declares, in declaration order. */
function declaredPermissions() {
    const manifest = readJson5(modulePath, 'entry/src/main/module.json5');
    const requested = manifest?.module?.requestPermissions;
    if (requested === undefined) return [];
    assert.equal(Array.isArray(requested), true,
        'entry/src/main/module.json5 has a `module.requestPermissions` that is not a list, so the '
        + 'listing\'s "只有一个权限" claim has nothing to be compared with');
    return requested.map((entry) => entry?.name);
}

/** Every source file under one directory, by extension. Used for the "no such capability" scan. */
function sourceFiles(root, extensions) {
    assert.equal(existsSync(root), true,
        'the directory this case scans for a resurrected unlock capability is missing: ' + root
        + '. Either the layout moved, or the app source this case checks against is gone');
    const found = [];
    const stack = [root];
    while (stack.length > 0) {
        const directory = stack.pop();
        for (const entry of readdirSync(directory, { withFileTypes: true })) {
            const full = join(directory, entry.name);
            if (entry.isDirectory()) {
                stack.push(full);
            } else if (extensions.test(entry.name)) {
                found.push(full);
            }
        }
    }
    return found;
}

// ---------------------------------------------------------------------------
// reading the listing
// ---------------------------------------------------------------------------

/** The listing, split into its `## ` sections. Anything before the first heading is the preamble. */
function listingSections() {
    const text = readText(listingPath, 'the store listing docs/store/listing.md');
    const sections = new Map();
    let current = null;
    for (const rawLine of text.split('\n')) {
        const heading = /^##\s+(.+?)\s*$/.exec(rawLine);
        if (heading !== null) {
            current = heading[1];
            if (!sections.has(current)) sections.set(current, []);
            continue;
        }
        if (/^#\s+/.test(rawLine)) continue;
        if (current !== null) sections.get(current).push(rawLine);
    }
    return { text, sections };
}

/** The non-empty, trimmed lines of one section - one entry per paragraph or bullet. */
function sectionItems(name) {
    const { sections } = listingSections();
    assert.equal(sections.has(name), true,
        'the listing has no `## ' + name + '` section. T-08 DoD 1 asks for the five AGC fields plus the '
        + '隐私标签答案 paragraph; sections found: ' + JSON.stringify([...sections.keys()]));
    return sections.get(name).map((line) => line.trim()).filter((line) => line !== '');
}

/** One document's paragraphs, so a claim can be pointed at instead of a whole section. */
function paragraphsOf(text) {
    return text.split(/\n+/).map((paragraph) => paragraph.trim()).filter((paragraph) => paragraph !== '');
}

/**
 * The paragraphs of `## 完整介绍` that carry one capability word.
 *
 * A paragraph, not a sentence: the claim is the paragraph an author writes, and the sentence that
 * names the mechanism is often the second one — "整个笔记库可以导出成一份 .tnbackup 备份文件。文件落在
 * 应用自己的私有目录里，…". Splitting on `。` would separate the promise from the property that makes it
 * checkable, and a case that then demanded 私有目录 from the first sentence would redden a correct
 * listing. A whole paragraph still localises the claim far better than the section does.
 */
function claimParagraphsFor(word) {
    return paragraphsOf(sectionItems('完整介绍').join('\n'))
        .filter((paragraph) => paragraph.includes(word));
}

/**
 * A source file with its FULL-LINE comments removed, so an assertion about code is not satisfied (or
 * broken) by prose.
 *
 * This repository documents its removals by naming the removed thing — `KitRouter.ets` says in a
 * comment that `readClipboard` is gone, and that sentence is the reason a reader can trust the file.
 * A case that grepped raw text for `readClipboard` would redden that honest comment, and the tempting
 * repair would be to delete the comment. So an absence assertion reads code only.
 *
 * What it strips: a line starting with `//`, and every line of a `/* … *\/` block (tracked, so a line
 * that merely starts with `*` as a continuation of code is kept). What it does NOT strip: a trailing
 * comment on a line of code. That is deliberate — the rule is small enough to verify by eye, and every
 * anchor in this file starts a code line, so a trailing-comment match cannot make a `must` pass by
 * accident. A trailing comment that named a removed API would still redden a `mustNot`; no such line
 * exists today, and every failure message quotes the file so a reader can see which it was.
 */
function codeOnly(sourceText) {
    const kept = [];
    let inBlockComment = false;
    for (const line of sourceText.split('\n')) {
        const trimmed = line.trim();
        if (inBlockComment) {
            if (trimmed.includes('*/')) inBlockComment = false;
            continue;
        }
        if (trimmed.startsWith('//')) continue;
        if (trimmed.startsWith('/*')) {
            inBlockComment = !trimmed.includes('*/');
            continue;
        }
        kept.push(line);
    }
    return kept.join('\n');
}

// ---------------------------------------------------------------------------
// the claim -> code table
// ---------------------------------------------------------------------------
//
// One row per capability T-08 DoD 2 requires. `claimMust` is the shape of the CLAIM: the paragraph
// carrying the word has to name the mechanism, not only the word — "相册都能用" is not a claim this
// repository can back, while "相机与相册都由系统提供" is, and is backed exactly by the system pickers
// below.
//
// `evidence` is the code that makes the claim true, and every entry is a file that must exist AND
// contain the named call/string. The second entry of each row is the wiring or the consumer: a
// capability that exists in a file nobody connects is a capability the user does not have.

const CAPABILITIES = [
    {
        word: '本地',
        title: '本地 (the notes live on this phone)',
        claimMust: [/本地存储|手机上/],
        claimMeans: 'the 本地 claim has to say WHERE the notes live (本地存储 / 手机上), not only that the '
            + 'app is "本地优先" — the second half is a slogan, the first is a checkable statement',
        evidence: [
            {
                path: [...HOST, 'AssetHttpServer.ets'],
                must: [/rawfile/, /address: '127\.0\.0\.1'/],
                why: 'the page and the note engine are served out of the package (`rawfile`) on the device\'s '
                    + 'own loopback origin; the file\'s header names OPFS and SQLite as what lives at that '
                    + 'origin, which is the local store the listing claims'
            },
            {
                path: ['entry', 'src', 'main', 'ets', 'pages', 'Index.ets'],
                must: [/domStorageAccess\(true\)/, /127\.0\.0\.1/],
                why: 'the WebView storage for that loopback origin is enabled, so the engine\'s database has '
                    + 'somewhere local to live'
            }
        ],
        permissionsAbsent: []
    },
    {
        word: '离线',
        title: '离线 (the app opens with no network)',
        claimMust: [/断网|飞行模式/],
        claimMeans: 'the 离线 claim has to name the condition it survives (断网 / 飞行模式)',
        evidence: [
            {
                path: [...HOST, 'AssetHttpServer.ets'],
                must: [/rawfile/],
                why: 'the UI is served from bytes packed inside the package, so opening the app is not a '
                    + 'network fetch'
            },
            {
                path: [...OVERLAY, '72-sync-destination.js'],
                must: [/effectiveSyncServerHost/],
                why: 'the only network destination the page ever names is the server its owner typed into the '
                    + 'sync settings (`effectiveSyncServerHost`); with no address there is nothing for it to '
                    + 'reach, which is what "断网也能用" rests on'
            }
        ],
        permissionsAbsent: []
    },
    {
        word: '相机',
        title: '相机 (camera and album, provided by the system)',
        claimMust: [/系统/],
        claimMeans: 'the 相机 claim says the system provides the camera and the album; that sentence is only '
            + 'true if the code uses the system pickers and holds no camera permission',
        evidence: [
            {
                path: [...HOST, 'kit', 'PickImage.ets'],
                must: [/cameraPicker\.pick\(/, /new photoAccessHelper\.PhotoViewPicker\(\)/],
                why: 'both halves of the claim are one system picker each: `cameraPicker.pick()` hands the '
                    + 'photograph back from the system camera app, `PhotoViewPicker` hands one picture over '
                    + 'from the album'
            },
            {
                path: [...HOST, 'KitRouter.ets'],
                must: [/pickImage\(call\)/],
                why: 'the host router actually dispatches `pickImage`; a picker nobody calls is not a '
                    + 'capability the user has'
            }
        ],
        permissionsAbsent: ['ohos.permission.CAMERA']
    },
    {
        word: '文件',
        title: '文件 (import a file with the system file selector)',
        claimMust: [/文件选择器/],
        claimMeans: 'the 文件 claim names the system file selector, so the code has to use that picker',
        evidence: [
            {
                path: [...HOST, 'FileSelector.ets'],
                must: [/picker\.DocumentViewPicker/, /\.select\(/],
                why: '`DocumentViewPicker.select()` is the system file selector the sentence names, and it '
                    + 'needs no storage permission — which is why the manifest below declares none'
            },
            {
                path: ['entry', 'src', 'main', 'ets', 'pages', 'Index.ets'],
                must: [/onShowFileSelector/, /FileSelector\.instance\(\)/],
                why: 'the page\'s `<input type="file">` is wired to that selector; without the wiring the '
                    + 'sentence describes a picker the page cannot reach'
            }
        ],
        permissionsAbsent: ['ohos.permission.FILE_ACCESS_MANAGER', 'ohos.permission.READ_IMAGEVIDEO']
    },
    {
        word: '剪贴板',
        title: '剪贴板 (write-only)',
        claimMust: [/只写/],
        claimMeans: 'the 剪贴板 claim says the clipboard is 只写 and that nothing is read back; the code has '
            + 'to be write-only for that to be true',
        evidence: [
            {
                path: [...HOST, 'kit', 'Clipboard.ets'],
                must: [/getSystemPasteboard\(/, /\.setData\(/],
                mustNot: [/\bgetData\(/],
                why: 'one write path and no read path: the file takes the system board and calls `setData`, '
                    + 'and a `getData` anywhere in it would be the read the copy says does not happen'
            },
            {
                path: [...HOST, 'KitRouter.ets'],
                must: [/writeClipboard\(call\)/],
                mustNot: [/readClipboard/],
                why: 'the router offers the write and nothing else; a read method here would be a capability '
                    + 'the copy denies'
            },
            {
                path: [...OVERLAY, '40-bridge-kit.js'],
                must: [/writeClipboard/],
                mustNot: [/readClipboard/],
                why: 'the page-side method table is the surface the app\'s own UI calls; it lists the write '
                    + 'and not the read'
            }
        ],
        permissionsAbsent: ['ohos.permission.READ_PASTEBOARD']
    },
    {
        word: '备份',
        title: '备份 (a .tnbackup export that lands in the app\'s own directory)',
        claimMust: [/\.tnbackup/, /私有目录/],
        claimMeans: 'the 备份 claim names the file format (.tnbackup) and where it lands (私有目录); the code '
            + 'has to produce that name and write to the app sandbox',
        evidence: [
            {
                path: [...HOST, 'DownloadDelegate.ets'],
                must: [/filesDir \+ '\/backup'/, /\.tnbackup/],
                mustNot: [/createAsset|photoAccessHelper|userFileManager/],
                why: 'the export is written under `filesDir/backup` — the app\'s own sandbox — under the '
                    + '`.tnbackup` name the copy quotes; a media-library call here would put the file in the '
                    + 'album, which the copy says it does not'
            },
            {
                path: ['entry', 'src', 'main', 'ets', 'pages', 'Index.ets'],
                must: [/DownloadDelegate\.instance\(\)/],
                why: 'the delegate is attached to the page\'s download path; without that, a download has no '
                    + 'destination at all'
            },
            {
                path: [...OVERLAY, '85-download-status.js'],
                must: [/KIND_DOWNLOAD = 'download'/, /register\(KIND_DOWNLOAD/],
                why: 'the page-side consumer of the download outcome is what tells the user where the file '
                    + 'went: it registers a handler for the `download` kind, which is the answer '
                    + '`DownloadDelegate.ets` delivers. Without it the export would finish silently, and the '
                    + 'visible half of the claim would be missing'
            }
        ],
        permissionsAbsent: []
    }
];

// ---------------------------------------------------------------------------
// 1-6. one test per capability: the claim, then the code that backs it
// ---------------------------------------------------------------------------

for (const capability of CAPABILITIES) {
    test('T-08 DoD 2: the ' + capability.word + ' claim is backed by ' + capability.title, () => {
        // The claim itself: a paragraph of 完整介绍 that carries the word. A word in the keyword field is
        // not a capability claim, which is why this reads that one section.
        const claimParagraphs = claimParagraphsFor(capability.word);
        assert.equal(claimParagraphs.length > 0, true,
            'the full description (`## 完整介绍`) never makes a claim containing "' + capability.word
            + '". T-08 DoD 2 requires all six capabilities described there; a word in `## 关键词` or in the '
            + 'privacy paragraph is not a description of the capability. The section reads:\n'
            + sectionItems('完整介绍').join('\n'));

        // The claim has to name the mechanism, not just the word.
        for (const pattern of capability.claimMust) {
            assert.equal(claimParagraphs.some((paragraph) => pattern.test(paragraph)), true,
                'the "' + capability.word + '" claim does not match ' + pattern + '. ' + capability.claimMeans
                + '. The paragraph(s) carrying the word:\n' + claimParagraphs.join('\n'));
        }

        // The code that makes it true. Every file must exist and contain what the claim calls for, and
        // "contain" means in a line of code, not in a comment describing it.
        const backing = [];
        for (const item of capability.evidence) {
            const path = repoPath(...item.path);
            const shown = item.path.join('/');
            const code = codeOnly(readText(path,
                'the evidence behind the "' + capability.word + '" claim (' + shown + ')'));

            for (const pattern of item.must) {
                assert.equal(pattern.test(code), true,
                    shown + ' does not contain ' + pattern + ' in code. ' + item.why + '. The listing\'s "'
                    + capability.word + '" claim therefore points at nothing in this file that a build '
                    + 'would carry — either the code moved and the copy was not updated, or the copy '
                    + 'describes a capability the app does not have');
            }
            for (const pattern of item.mustNot || []) {
                assert.equal(pattern.test(code), false,
                    shown + ' matches ' + pattern + ' in code, which is exactly what the listing\'s "'
                    + capability.word + '" claim says the app does NOT do. ' + item.why);
            }
            backing.push(shown);
        }

        // A permission the claim says the app does not need must not be declared. Read from the parsed
        // manifest, not from its text: `module.json5` documents the READ_PASTEBOARD removal in a comment
        // that quotes the permission name, and the declared list is the only thing the installer reads.
        for (const permission of capability.permissionsAbsent) {
            const permissions = declaredPermissions();
            assert.equal(permissions.includes(permission), false,
                'entry/src/main/module.json5 declares ' + permission + ' (declared: '
                + JSON.stringify(permissions) + '), but the listing\'s "' + capability.word + '" paragraph '
                + 'describes a capability that asks the user for no permission. A declared permission is '
                + 'the reviewer\'s first check and it contradicts the copy');
        }

        console.log('# T-08: "' + capability.word + '" → ' + backing.join(' + '));
    });
}

// ---------------------------------------------------------------------------
// 7. the privacy-label answer: the policy's own reasons, and the manifest's real permission set
// ---------------------------------------------------------------------------

/**
 * The reasons the listing gives for "不涉及个人信息收集", each one required in BOTH documents.
 *
 * The point is agreement, not a summary: the listing is pasted into AGC's form, the policy is the page
 * AGC points at, and a label that rests on a reason the policy does not make is a label a reviewer can
 * refute by opening the page.
 */
const PRIVACY_REASONS = [
    {
        id: 'no account system',
        listing: /没有账号体系|无账号/,
        policy: /没有账号/,
        means: 'the app has no accounts, which is the first half of "no personal information collected"'
    },
    {
        id: 'note content is not collected',
        listing: /不收集[^。；]*笔记内容/,
        policy: /不收集个人信息/,
        means: 'the notes themselves are what a reviewer would call personal information; both documents '
            + 'have to say they are not collected'
    },
    {
        id: 'no analytics',
        listing: /没有埋点/,
        policy: /埋点/,
        means: 'no tracking beacons'
    },
    {
        id: 'no crash reporting',
        listing: /没有崩溃上报/,
        policy: /没有崩溃上报/,
        means: 'nothing is reported back when the app fails'
    },
    {
        id: 'no telemetry',
        listing: /没有遥测/,
        policy: /遥测/,
        means: 'no usage telemetry'
    },
    {
        id: 'the developer holds no data',
        listing: /开发者手里没有任何数据/,
        policy: /开发者手里没有你的任何数据/,
        means: 'the conclusion all the other reasons support'
    },
    {
        id: 'no developer server',
        listing: /开发者没有服务器/,
        policy: /开发者不运营任何服务器/,
        means: 'there is no server on the developer side to receive anything'
    },
    {
        id: 'one permission, stated as one',
        listing: /只声明[^。]*一个权限|一个权限/,
        policy: /只声明一个权限/,
        means: 'the manifest declares exactly one permission, and both documents say so'
    },
    {
        id: 'the permission is INTERNET',
        listing: /INTERNET/,
        policy: /ohos\.permission\.INTERNET/,
        means: 'the one permission has to be named, because it is the first thing a reviewer accounts for'
    },
    {
        id: 'its first use is the loopback address',
        listing: /127\.0\.0\.1/,
        policy: /127\.0\.0\.1/,
        means: 'the app\'s own pages are reached on the device\'s loopback address, not on the internet'
    },
    {
        id: 'its second use is the user\'s own sync server',
        listing: /你自己填写的同步服务器/,
        policy: /你自己填写的同步服务器/,
        means: 'the only other destination is one the user typed in'
    }
];

test('T-08 DoD 1: the privacy-label reasons are the published policy\'s reasons, and the permission it '
    + 'names is the manifest\'s only permission', () => {
    const answer = sectionItems('隐私标签答案').join('\n');

    assert.ok(answer.includes('不涉及个人信息收集'),
        'the privacy-label answer does not say 不涉及个人信息收集, so it answers AGC\'s privacy-label '
        + 'question with nothing. It reads:\n' + answer);

    const policy = readText(policyPath, 'the published policy docs/store/privacy-policy.html');

    for (const reason of PRIVACY_REASONS) {
        assert.equal(reason.listing.test(answer), true,
            'the privacy-label answer gives no reason for ' + reason.id + ' (expected ' + reason.listing
            + '). ' + reason.means + '. AGC\'s label is answered by reasons, and a missing one is a claim '
            + 'the page cannot support. The answer reads:\n' + answer);
        assert.equal(reason.policy.test(policy), true,
            'docs/store/privacy-policy.html no longer says ' + reason.id + ' (expected ' + reason.policy
            + '), while the listing\'s privacy-label answer rests on it. The policy is T-06\'s file and the '
            + 'label follows it, not the other way round: the two now say different things about the same '
            + 'app');
    }

    // And no sentence in the answer may claim the app collects or uploads something after all.
    const contradictions = [/上传[^。；]{0,6}开发者/, /发送[^。；]{0,4}开发者/, /开发者[^。；]{0,4}收集/, /我们收集/];
    for (const pattern of contradictions) {
        assert.equal(pattern.test(answer), false,
            'the privacy-label answer matches ' + pattern + ', which contradicts the "不涉及个人信息收集" '
            + 'answer it is supposed to give. The answer reads:\n' + answer);
    }

    // The claim "只有一个权限" against the manifest itself, not against the policy's prose.
    const permissions = declaredPermissions();
    assert.deepEqual(permissions, ['ohos.permission.INTERNET'],
        'entry/src/main/module.json5 declares ' + JSON.stringify(permissions) + ' but the listing\'s '
        + 'privacy-label answer says the app declares one permission, network access. The listing is pasted '
        + 'into AGC\'s form and the manifest is what the package carries: a form that under-declares a '
        + 'permission is the discrepancy a reviewer rejects an app for');

    console.log('# T-08: 隐私标签 ' + PRIVACY_REASONS.length + ' 条理由与 privacy-policy.html 一致；清单权限 = '
        + JSON.stringify(permissions));
});

// ---------------------------------------------------------------------------
// 8. the deleted unlock screen stays deleted
// ---------------------------------------------------------------------------

/**
 * The words that would resurrect the biometric lock removed on 2026-11-25 (PRD §2 R1 correction,
 * CHANGELOG's first section). Advertising it is a functional claim about code that is not in the
 * bundle, and it is the one claim a reviewer can disprove by installing the app.
 */
const FORBIDDEN_CLAIMS = [
    { pattern: /生物识别/, what: '生物识别 (biometric recognition)' },
    { pattern: /指纹/, what: '指纹 (fingerprint lock)' },
    { pattern: /人脸/, what: '人脸 (face lock)' },
    { pattern: /面容/, what: '面容 (face unlock)' },
    { pattern: /虹膜/, what: '虹膜 (iris)' },
    { pattern: /声纹/, what: '声纹 (voiceprint)' },
    { pattern: /\bbiometric/i, what: 'biometric' },
    { pattern: /fingerprint/i, what: 'fingerprint' },
    { pattern: /face\s*(id|unlock)/i, what: 'Face ID / face unlock' }
];

/** The APIs such a capability would need if somebody reintroduced it. Names, not prose. */
const FORBIDDEN_APIS = /userAuth|UserAuthenticationKit|ACCESS_BIOMETRIC/;

test('T-08 DoD 2: no biometric, fingerprint or face lock is claimed in the listing, and the app has no '
    + 'such capability to claim', () => {
    const { text } = listingSections();

    for (const claim of FORBIDDEN_CLAIMS) {
        assert.equal(claim.pattern.test(text), false,
            'the listing claims ' + claim.what + '. That capability was deleted on 2026-11-25 (PRD §2 R1 '
            + 'correction, CHANGELOG\'s first section): the bundle has no such code, the manifest declares '
            + 'network access only, and a lock a reviewer cannot find is a false functional claim — the '
            + 'listing must not bring it back in any section, including the keywords');
    }

    // The other half: the manifest declares no biometric permission. Parsed, not grepped — the manifest's
    // comments quote permission names that were removed, and only the declared list is what ships.
    const permissions = declaredPermissions();
    assert.equal(permissions.some((permission) => String(permission).includes('BIOMETRIC')), false,
        'entry/src/main/module.json5 declares a biometric permission (declared: ' + JSON.stringify(permissions)
        + '). The listing is forbidden to advertise an unlock screen, and a permission for one would mean '
        + 'the feature is back in the app — the two halves of this case would then disagree and both would '
        + 'be wrong');

    // And the source: no user-authentication API anywhere in the host or in the packed overlay.
    const scanned = [
        ...sourceFiles(repoPath('entry', 'src', 'main', 'ets'), /\.(ets|ts)$/),
        ...sourceFiles(repoPath(...OVERLAY), /\.(js|ts)$/)
    ];
    assert.equal(scanned.length > 0, true,
        'the scan for a resurrected unlock capability found no source files at all, so it proves nothing');
    for (const file of scanned) {
        const code = codeOnly(readFileSync(file, 'utf8'));
        const match = FORBIDDEN_APIS.exec(code);
        assert.equal(match, null,
            'the source file ' + file + ' uses ' + JSON.stringify(match === null ? '' : match[0])
            + ', which is the API a biometric unlock needs. The listing must not advertise the lock that '
            + 'was deleted on 2026-11-25, and the app must not have it back: if this is a new feature, T-08 '
            + 'DoD 2 has to be changed first');
    }

    console.log('# T-08: ' + scanned.length + ' 个源文件中无 userAuth / ACCESS_BIOMETRIC；清单正文与关键词零命中');
});
