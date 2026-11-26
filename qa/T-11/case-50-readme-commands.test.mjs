// T-11 / C-50 - t11-readme-commands. Case of M0-plan section 4 ("### T-11 — 规则文件与三份 README").
// Traceability: docs/tasks/tasks.md v11 T-11 DoD item 3 ("两份 README 命令逐字相同，设备测试写两条" plus
// the two commands and the three preconditions, CRD 0012) and item 4 ("compatibility/README.md 与主
// README 的命令一致，删掉「把 DevEco 的 Node 放到 PATH 最前」这类手工前置，并写上「HAP 本身不可重复、
// dist-manifest.sha256 可重复」"); case C-50 of M0-plan.
//
// What this case proves, in one line: the three READMEs carry the same eight command blocks, word for
// word; the build is one command and nothing manual sits in front of it; the device test is the two
// commands CRD 0012 settled on, with its three preconditions in words a person can follow; and
// compatibility/README.md says the one thing ADR 0006 is about - the HAP need not be reproducible,
// the manifest is.
//
// The half only a person can judge: whether the device steps, followed by hand on the emulator, really
// arrive where the text says (this case never touches a device: qa/gaps.md G6).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');

/** The three READMEs T-11 owns, in the order their command blocks are compared in. */
const READMES = ['README.md', 'README-zh.md', 'compatibility/README.md'];

// The commands the READMEs are allowed to carry, spelled out once: a README that drifts from these
// strings drifts from every document that quotes them (T-11 DoD 3, CRD 0012).
const BUILD = 'node compatibility/build/build-hap.mjs';
const VERIFY = 'node compatibility/build/verify-dist-manifest.mjs';
const INSTALL_APP = 'hdc install -r entry/build/default/outputs/default/entry-default-signed.hap';
const INSTALL_TEST = 'hdc install -r entry/build/default/outputs/ohosTest/entry-ohosTest-signed.hap';
const DEVICE_TEST_HAP = 'hvigorw --mode module -p module=entry@ohosTest -p product=default assembleHap --no-daemon';
const DEVICE_TEST_RUN =
    'hdc shell aa test -b com.leo50896.triliumnotes -m entry_test -s unittest /ets/testrunner/OpenHarmonyTestRunner ' +
    '-s timeout 15000 -s coverage false';
const MEASURE = 'node compatibility/measure/measure-device.mjs';
const SUITE = 'powershell -NoProfile -ExecutionPolicy Bypass -File qa/run-all.ps1';

/** The build-and-install block of the device test: one build of the entry_test HAP, two `-r` installs. */
const DEVICE_TEST_INSTALL_BLOCK = [DEVICE_TEST_HAP, INSTALL_APP, INSTALL_TEST];
/** The run block of the device test: one command. */
const DEVICE_TEST_RUN_BLOCK = [DEVICE_TEST_RUN];

const repoPath = (relative) => join(repoRoot, relative);
const repoText = (relative) => readFileSync(repoPath(relative), 'utf8');

/** Every fenced code block of a markdown file, as `{ fence, lines }`. */
function fencedBlocks(markdown) {
    const blocks = [];
    let current = null;
    for (const line of markdown.split('\n')) {
        if (current === null) {
            if (/^\s*```/.test(line)) current = { fence: line.trim(), lines: [] };
            continue;
        }
        if (/^\s*```\s*$/.test(line)) {
            blocks.push(current);
            current = null;
            continue;
        }
        current.lines.push(line);
    }
    if (current !== null) blocks.push(current);
    return blocks;
}

/** The commands a reader is meant to type: the block's lines, minus blanks and shell comments. */
function commandLines(block) {
    return block.lines.map((line) => line.trim()).filter((line) => line !== '' && !line.startsWith('#'));
}

/** A markdown file with its fenced code blanked out, so prose checks cannot read a command as prose. */
function proseOf(markdown) {
    const lines = markdown.split('\n');
    let inFence = false;
    return lines
        .map((line) => {
            if (/^\s*```/.test(line)) {
                inFence = !inFence;
                return '';
            }
            return inFence ? '' : line;
        })
        .join('\n');
}

/**
 * Every readable unit of a piece of markdown: a paragraph, a bullet, a numbered item, a heading, a
 * table row - each on its own, whitespace flattened. A bullet is the unit, not the block of bullets:
 * the device-test preconditions live one per bullet, and "the install rule is stated somewhere in
 * this block of four bullets" is not the same claim as "the install rule is stated".
 */
function unitsOf(markdown) {
    const units = [];
    let current = [];
    const flush = () => {
        const text = current.join(' ').replace(/\s+/g, ' ').trim();
        if (text !== '') units.push(text);
        current = [];
    };
    for (const line of markdown.split('\n')) {
        if (line.trim() === '') {
            flush();
            continue;
        }
        if (/^\s*(?:[-*]|\d+\.)\s+/.test(line) || /^#{1,6}\s/.test(line) || /^\s*\|/.test(line)) {
            flush();
            current.push(line.trim());
            continue;
        }
        current.push(line.trim());
    }
    flush();
    return units;
}

/** The `## ...` sections of a markdown file, as `{ heading, body }`. */
function sectionsOf(markdown) {
    const lines = markdown.split('\n');
    const sections = [];
    let current = null;
    for (const line of lines) {
        const heading = /^##\s+(.*)$/.exec(line);
        if (heading !== null) {
            if (current !== null) sections.push(current);
            current = { heading: heading[1].trim(), body: [] };
            continue;
        }
        if (current !== null) current.body.push(line);
    }
    if (current !== null) sections.push(current);
    return sections.map((section) => ({ heading: section.heading, body: section.body.join('\n') }));
}

const readmes = new Map(READMES.map((readme) => [readme, repoText(readme)]));
const blocksOf = new Map(
    READMES.map((readme) => [readme, fencedBlocks(readmes.get(readme)).map(commandLines).filter((commands) => commands.length > 0)])
);
const deviceSectionOf = (readme) => {
    const found = sectionsOf(readmes.get(readme)).find((section) => section.body.includes('hdc shell aa test'));
    assert.ok(found !== undefined, readme + ' has no `##` section holding the `hdc shell aa test` command');
    return found;
};

test('C-50: the three READMEs carry the same command blocks, word for word', () => {
    const reference = READMES[0];
    const referenceBlocks = blocksOf.get(reference);
    assert.ok(referenceBlocks.length > 0, reference + ' carries no fenced command block');

    const problems = [];
    for (const readme of READMES.slice(1)) {
        const blocks = blocksOf.get(readme);
        if (blocks.length !== referenceBlocks.length) {
            problems.push(
                readme + ': ' + blocks.length + ' command block(s), ' + reference + ' has ' + referenceBlocks.length +
                    '; the command section of the two files has drifted'
            );
        }
        const length = Math.min(blocks.length, referenceBlocks.length);
        for (let index = 0; index < length; index += 1) {
            try {
                assert.deepEqual(blocks[index], referenceBlocks[index]);
            } catch {
                problems.push(
                    'block ' + (index + 1) + ' differs from ' + reference + ':\n      ' + readme + ': ' +
                        JSON.stringify(blocks[index]) + '\n      ' + reference + ': ' + JSON.stringify(referenceBlocks[index])
                );
            }
        }
    }
    assert.deepEqual(
        problems,
        [],
        'the three READMEs do not carry the same commands (T-11 DoD 3, "命令逐字相同"):\n  ' + problems.join('\n  ')
    );
    console.log('C-50: ' + referenceBlocks.length + ' command block(s), identical in all three READMEs');
});

test('C-50: the build is one command, and no second build command sits beside it', () => {
    const problems = [];
    for (const [readme, blocks] of blocksOf) {
        const buildLines = blocks.flat().filter((command) => /build-hap\.mjs/.test(command));
        if (buildLines.length !== 1) {
            problems.push(readme + ': ' + buildLines.length + ' code-block line(s) invoke `build-hap.mjs`: ' + JSON.stringify(buildLines));
        } else if (buildLines[0] !== BUILD) {
            problems.push(readme + ': the build line is ' + JSON.stringify(buildLines[0]) + ', not ' + JSON.stringify(BUILD));
        }

        // One build command means the packing pipeline and the wrapper are not offered as alternatives.
        const packing = blocks.flat().filter((command) => /build-standalone\.mjs/.test(command));
        if (packing.length > 0) {
            problems.push(readme + ': the packing pipeline is given as a command of its own: ' + JSON.stringify(packing));
        }
        const wrappers = blocks.flat().filter((command) => /^hvigorw\b/.test(command));
        if (wrappers.length !== 1) {
            problems.push(readme + ': ' + wrappers.length + ' manual `hvigorw` line(s); the only one allowed is the entry_test HAP');
        } else if (wrappers[0] !== DEVICE_TEST_HAP) {
            problems.push(
                readme + ': the manual `hvigorw` line is ' + JSON.stringify(wrappers[0]) + ', not the entry_test build ' +
                    JSON.stringify(DEVICE_TEST_HAP)
            );
        }

        // The one measure command and the one suite command, each a block of its own.
        for (const [what, command] of [['measure', MEASURE], ['default suite', SUITE]]) {
            const found = blocks.some((block) => block.length === 1 && block[0] === command);
            if (!found) problems.push(readme + ': no one-line block carries the ' + what + ' command ' + JSON.stringify(command));
        }
    }
    assert.deepEqual(problems, [], 'the build is not the single command T-11 DoD 3 and 4 describe:\n  ' + problems.join('\n  '));
});

test('C-50: the device test is the two commands of CRD 0012, each in its own block', () => {
    const problems = [];
    for (const readme of READMES) {
        const section = deviceSectionOf(readme);
        const blocks = fencedBlocks(section.body).map(commandLines).filter((commands) => commands.length > 0);

        const installBlock = blocks.find((commands) => commands[0] === DEVICE_TEST_HAP);
        if (installBlock === undefined) {
            problems.push(readme + ': the device-test section has no block starting with the entry_test build');
        } else if (JSON.stringify(installBlock) !== JSON.stringify(DEVICE_TEST_INSTALL_BLOCK)) {
            problems.push(
                readme + ': the build-and-install block is ' + JSON.stringify(installBlock) + ', not ' +
                    JSON.stringify(DEVICE_TEST_INSTALL_BLOCK) + ' (two HAPs, both installed with `-r`)'
            );
        }

        const runBlock = blocks.find((commands) => commands.some((command) => command.startsWith('hdc shell aa test')));
        if (runBlock === undefined) {
            problems.push(readme + ': the device-test section has no `hdc shell aa test` block');
        } else if (JSON.stringify(runBlock) !== JSON.stringify(DEVICE_TEST_RUN_BLOCK)) {
            problems.push(
                readme + ': the run block is ' + JSON.stringify(runBlock) + ', not ' + JSON.stringify(DEVICE_TEST_RUN_BLOCK)
            );
        }

        // "Install with -r" is a rule about every install the README shows, not only the device-test ones.
        const installs = blocksOf.get(readme).flat().filter((command) => /^hdc install\b/.test(command));
        const withoutReplace = installs.filter((command) => !/\s-r\s/.test(command + ' '));
        if (withoutReplace.length > 0) {
            problems.push(readme + ': an install drops `-r` (an uninstall takes the wizard state with it): ' + JSON.stringify(withoutReplace));
        }
        for (const hap of ['entry-default-signed.hap', 'entry-ohosTest-signed.hap']) {
            if (!installs.some((command) => command.includes(hap))) {
                problems.push(readme + ': no `hdc install -r` line installs ' + hap);
            }
        }

        // `onDeviceTest` is named only to forbid it: a README that shows it as a command has taught the
        // exact command that wipes the wizard state (CRD 0012).
        const offered = blocksOf.get(readme).flat().filter((command) => /onDeviceTest/.test(command));
        if (offered.length > 0) {
            problems.push(readme + ': `onDeviceTest` is offered as a command: ' + JSON.stringify(offered));
        }
    }
    assert.deepEqual(problems, [], 'the device test is not the two commands of CRD 0012:\n  ' + problems.join('\n  '));
});

test('C-50: the three preconditions of the device test are written down', () => {
    const problems = [];
    for (const readme of READMES) {
        const units = unitsOf(deviceSectionOf(readme).body);

        // 1. The device has been through its first-run wizard and is left on the tree screen. `overlay`
        //    measures tree rows; a fresh install sits on the wizard, where the red is not a defect.
        const wizard = units.some(
            (unit) => /(first-run wizard|initial wizard|首启向导)/i.test(unit) && /(tree screen|树屏)/i.test(unit)
        );
        if (!wizard) {
            problems.push(readme + ': no unit says the app must have been through its first-run wizard and stand on the tree screen');
        }

        // 2. Install with `-r`; never uninstall. Both halves in one sentence, because `-r` alone says
        //    nothing about the uninstall that costs the wizard state.
        const keepsData = units.some(
            (unit) => /(?:^|[\s`])-r\b/.test(unit) && /uninstall/i.test(unit) && /(never|do not|don't|不要|绝不)/i.test(unit)
        );
        if (!keepsData) {
            problems.push(readme + ': no unit states both halves of the install rule (`-r` keeps the data, an uninstall does not)');
        }

        // 3. Do not call this green with `onDeviceTest`. The negation has to stand next to the command:
        //    a paragraph that merely says "overlay can never pass" is telling the incident, not the rule.
        const forbids = units.some(
            (unit) =>
                /(?:do not|don't|never|不要|绝不)[^.]{0,40}onDeviceTest/i.test(unit) ||
                /onDeviceTest[^.]{0,40}(?:不能|不得|不应该|is not)/i.test(unit)
        );
        if (!forbids) {
            problems.push(
                readme + ': nothing forbids judging this green with `onDeviceTest` (the one command that uninstalls first)'
            );
        }
    }
    assert.deepEqual(problems, [], 'a precondition of the device test is missing:\n  ' + problems.join('\n  '));
});

test('C-50: no README puts a manual step in front of the build', () => {
    // The manual prerequisites this repository already paid for (CONTRIBUTING.md's build rule forbids
    // them by name). Each predicate is about a command a reader would type, or a sentence that tells
    // them to make a tool findable by hand.
    const forbiddenCommands = [
        {
            why: 'installs the upstream dependencies by hand (the build does that itself, CRD 0013)',
            matches: (command) => /^pnpm\s+install\b/.test(command),
        },
        {
            why: 'exports DEVECO_SDK_HOME by hand (toolchain.mjs resolves it)',
            matches: (command) =>
                /\$env:DEVECO_SDK_HOME\s*=/.test(command) || /^(export|set|setx)\b[^=]*DEVECO_SDK_HOME/.test(command),
        },
        {
            why: 'puts a tool on PATH by hand (the build assembles PATH and JAVA_HOME for hvigor)',
            matches: (command) => /\$env:PATH\s*=/.test(command) || /^(export|set|setx)\b[^=]*\bPATH\b/.test(command),
        },
    ];
    const forbiddenProse = [
        { why: 'tells the reader to put a tool at the front of PATH', pattern: /(?:放|加|添)到\s*`?PATH`?\s*(?:最前|前面|前头?)/ },
        { why: 'tells the reader to prepend a directory to PATH', pattern: /prepend[^.\n]{0,60}\bPATH\b/i },
        {
            why: 'tells the reader to add a directory to the front of PATH',
            pattern: /add[^.\n]{0,60}\bPATH\b[^.\n]{0,30}(?:first|front|beginning)/i,
        },
        { why: 'tells the reader to write PATH themselves', pattern: /\bPATH\s*=\s*[^\n]*PATH\b/ },
    ];

    const offenders = [];
    for (const [readme, blocks] of blocksOf) {
        for (const command of blocks.flat()) {
            for (const rule of forbiddenCommands) {
                if (rule.matches(command)) offenders.push(readme + ': `' + command + '` - ' + rule.why);
            }
        }
        for (const unit of unitsOf(proseOf(readmes.get(readme)))) {
            for (const rule of forbiddenProse) {
                if (rule.pattern.test(unit)) offenders.push(readme + ': "' + unit.slice(0, 140) + '" - ' + rule.why);
            }
        }
    }
    assert.deepEqual(offenders, [], 'a README asks for a manual step before the build:\n  ' + offenders.join('\n  '));

    // The positive twin, so "nothing manual" cannot be satisfied by saying nothing at all: every
    // README names the resolver that makes the manual step unnecessary.
    const silent = READMES.filter((readme) => !/toolchain\.mjs/.test(readmes.get(readme)));
    assert.deepEqual(silent, [], 'these READMEs never say the toolchain is resolved for the reader (`toolchain.mjs`): ' + silent.join(', '));
});

test('C-50: compatibility/README.md carries the ADR 0006 sentence about what is reproducible', () => {
    const text = 'compatibility/README.md';
    const lines = proseOf(readmes.get(text))
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line !== '');

    // ADR 0006's landing place: the HAP itself need not be reproducible (signing, manifest embedding and
    // timestamps are not ours), the manifest is. A reader who compares two `.hap` files byte for byte and
    // sees a difference would otherwise read it as a broken build.
    const statement = lines.find(
        (line) =>
            /\bHAP\b/.test(line) &&
            /(不可重复|not reproducible|need not|does not promise|不承诺|不必)/i.test(line) &&
            /dist-manifest\.sha256/.test(line) &&
            /(可重复|reproducible)/i.test(line)
    );
    assert.ok(
        statement !== undefined,
        text + ' never states, in one sentence, that the HAP itself is not reproducible while ' +
            '`compatibility/dist-manifest.sha256` is (T-11 DoD 4 / ADR 0006). Lines that mention a HAP: ' +
            JSON.stringify(lines.filter((line) => /\bHAP\b/.test(line)).map((line) => line.slice(0, 100)))
    );
    console.log('C-50: ADR 0006 statement -> ' + statement.slice(0, 160));

    // And the command list it opens with is the same list the other two READMEs carry (already compared
    // block by block above); here only the one block the device test cannot work without.
    const device = deviceSectionOf(text);
    assert.ok(
        device.body.includes(DEVICE_TEST_HAP) && device.body.includes(DEVICE_TEST_RUN),
        text + ': the device-test section does not carry both commands'
    );
});
