// Task: T-07 - the line-ending policy lands in the repository.
// Traceability: T-07 DoD 1 (`.gitattributes` exists and pins `eol=lf` for `*.sha256`, asserted by
//   parsing it line by line), DoD 2 (no guarded text file in the working tree contains a bare CR),
//   DoD 3 (`git check-ignore -v compatibility/overlay/standalone/05-tokens.css` has output);
//   PRD v4 R6 ("a rebuild does not change with the machine or the git config");
//   ADR 0006 option A (`.gitattributes` declares LF; the build normalises separately, in T-03).
//
// What this file pins, and why each half is needed:
//
//   1. `.gitattributes` states the policy. On its own that is a promise about *future checkouts*;
//      it does not rewrite a single byte that is already on disk.
//   2. So a byte scan of the working tree is the half that can actually be seen to fail today. It
//      walks `compatibility/**`, `qa/**`, `README*.md` and `entry/src/**` (`*.ets|*.ts|*.json|*.json5`),
//      skips files git itself would call binary (a NUL byte), and reports every remaining file that
//      carries a bare CR - a CRLF line ending or a lone CR both count, because both reach `dist/`
//      unchanged and both change the manifest hash (ADR 0006: 143 + 124 = 267 bytes).
//   3. The scan is proven to bite before it is trusted: case 4 runs the same detector over a
//      throwaway tree holding one LF file, one CRLF file and one binary file, and requires exactly
//      the CRLF one to be named. A scan that has never been seen to fail only proves that it walked.
//
// Why this stays a suite case instead of a DoD command (ADR 0006, "this decision's own risks" 1):
// once `.gitattributes` is in force git considers a CRLF worktree file identical to its LF blob, so
// `git status` is silent about it - and `git ls-files --eol`'s `w/crlf` counter does not count a
// file whose endings are *mixed* (`w/mixed`) or one git classes as binary at all (`w/-text`). Measured
// in this worktree on 2026-11-24: `w/crlf` = 0 while two files read `w/mixed` and one read `w/-text`.
// The byte scan below is the only thing that sees all three.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');

const GITATTRIBUTES = join(repoRoot, '.gitattributes');
const TOKENS_CSS = 'compatibility/overlay/standalone/05-tokens.css';

/** The exact sentence the DoD asks the red run to print, so a reader knows how to fix a clone. */
const RENORMALIZE_HINT = '已有克隆需要 `git add --renormalize .`';

/**
 * The build outputs that must never be committable, and the rule that keeps each one out.
 *
 * Both are written by a tool this job runs, and both make a working tree differ from a fresh clone for
 * a reason that is not in the source: one turns `git status` dirty on the machine that built, the
 * other leaves nothing behind for the next `git add` to sweep up. Two different tools generate them
 * (the overlay build and hvigor), which is why they are two rules and not one pattern.
 *
 * `probe` is a path *inside* the output: `git check-ignore` answers about a path, so a directory rule
 * is proven by a path under it - which is also the shape the build actually creates.
 */
const GENERATED_PATHS = [
    {
        root: TOKENS_CSS,
        probe: TOKENS_CSS,
        pattern: TOKENS_CSS,
        why: "T-03's build writes it from compatibility/spec/tokens.json on every build."
    },
    {
        root: 'entry/.test',
        probe: 'entry/.test/default/cache',
        pattern: 'entry/.test/',
        why: "T-09's device-test build writes hvigor output there, so every device test build leaves " +
            'an untracked directory behind.'
    }
];

/**
 * The three rules the policy needs, exactly as `docs/tasks/tasks.md` T-07 writes them.
 *
 * `text` must be *set*, never `-text`: `-text` would tell git the file is binary, and then the
 * manifest would stop showing up in a diff at all (ADR 0006, revision note v2.2).
 */
const REQUIRED_RULES = [
    { pattern: '*', needs: ['text=auto', 'eol=lf'], source: '* text=auto eol=lf' },
    { pattern: '*.sha256', needs: ['text', 'eol=lf'], source: '*.sha256 text eol=lf' },
    { pattern: '*.ps1', needs: ['text', 'eol=lf'], source: '*.ps1 text eol=lf' }
];

function run(command, args) {
    const result = spawnSync(command, args, { cwd: repoRoot, encoding: 'utf8' });
    assert.equal(result.error, undefined,
        command + ' could not be started (' + String(result.error) + '); this case needs it on PATH');
    return result;
}

/**
 * One `.gitattributes` line turned into `pattern -> set of attribute tokens`.
 *
 * Parsed line by line on purpose (DoD 1 says so): the file is read as text, not grepped, so a rule
 * that is present but attached to the wrong pattern cannot pass. A `\r` at the end of a line is
 * stripped by the split, so the policy file being CRLF itself cannot hide a rule.
 */
function parseGitattributes(text) {
    const rules = new Map();
    for (const rawLine of text.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (line === '' || line.startsWith('#')) continue;
        const [pattern, ...attributes] = line.split(/\s+/);
        if (!rules.has(pattern)) rules.set(pattern, new Set());
        for (const attribute of attributes) rules.get(pattern).add(attribute);
    }
    return rules;
}

function walk(dir, out) {
    let entries;
    try {
        entries = readdirSync(dir, { withFileTypes: true });
    } catch {
        // A group the job has not created yet contributes nothing; the floors below catch a walker
        // that collapsed to "nothing at all".
        return out;
    }
    for (const entry of entries) {
        if (entry.name === 'node_modules' || entry.name === '.git') continue;
        const full = join(dir, entry.name);
        if (entry.isDirectory()) walk(full, out);
        else if (entry.isFile()) out.push(full);
    }
    return out;
}

/** The four guarded groups of DoD 2, as absolute paths. */
function guardedFiles(root) {
    const files = [];
    walk(join(root, 'compatibility'), files);
    walk(join(root, 'qa'), files);

    if (existsSync(root)) {
        for (const entry of readdirSync(root, { withFileTypes: true })) {
            if (entry.isFile() && /^README.*\.md$/.test(entry.name)) files.push(join(root, entry.name));
        }
    }

    const srcExtensions = ['.ets', '.ts', '.json', '.json5'];
    for (const file of walk(join(root, 'entry', 'src'), [])) {
        if (srcExtensions.some((extension) => file.endsWith(extension))) files.push(file);
    }
    return files;
}

/**
 * The detector, as a plain function of a file list so case 4 can run it over a throwaway tree.
 *
 * A file with a NUL byte in it is skipped and counted: `git` calls those binary and neither the build
 * nor the manifest normalises them, so a CR inside one is not a defect.
 */
function scanForBareCr(files) {
    const offenders = [];
    let scanned = 0;
    let binary = 0;
    for (const file of files) {
        const bytes = readFileSync(file);
        if (bytes.includes(0)) {
            binary++;
            continue;
        }
        scanned++;
        if (bytes.includes(0x0d)) offenders.push(file);
    }
    return { offenders, scanned, binary };
}

function describe(offenders, root) {
    const shown = offenders.slice(0, 10).map((file) => '  ' + relative(root, file).replace(/\\/g, '/'));
    const more = offenders.length > shown.length ? ['  ... and ' + (offenders.length - shown.length) + ' more'] : [];
    return [offenders.length + ' guarded text file(s) in the working tree contain a bare CR (a CRLF ' +
        'line ending or a lone CR). Both reach dist/ unchanged, so both change dist-manifest.sha256:',
        ...shown, ...more, RENORMALIZE_HINT].join('\n');
}

test('.gitattributes: the policy is stated, rule by rule', () => {
    assert.ok(existsSync(GITATTRIBUTES),
        '.gitattributes does not exist. Without it, a fresh clone on a machine whose ' +
        'core.autocrlf is true checks the overlay CSS and JS out as CRLF, and the manifest hash ' +
        'changes for a reason that is not in the source (ADR 0006 option A).');

    const text = readFileSync(GITATTRIBUTES, 'utf8');
    const rules = parseGitattributes(text);

    for (const rule of REQUIRED_RULES) {
        const attributes = rules.get(rule.pattern);
        assert.ok(attributes,
            '.gitattributes has no rule for the pattern ' + JSON.stringify(rule.pattern) +
            '; T-07 asks for the line ' + JSON.stringify(rule.source) + '.\nRules found: ' +
            [...rules.keys()].join(', '));
        for (const needed of rule.needs) {
            assert.ok(attributes.has(needed),
                'the rule for ' + JSON.stringify(rule.pattern) + ' must carry ' + JSON.stringify(needed) +
                '; T-07 asks for the line ' + JSON.stringify(rule.source) + '.\nIt carries: ' +
                [...attributes].join(' '));
        }
        for (const attribute of attributes) {
            assert.notEqual(attribute, '-text',
                'the rule for ' + JSON.stringify(rule.pattern) + ' says -text, which tells git the file ' +
                'is binary: the manifest would then stop appearing in diffs at all (ADR 0006 v2.2)');
        }
    }
});

test('.gitattributes: git itself resolves the two pinned files to LF', () => {
    const result = run('git', ['check-attr', 'eol', 'text', '--',
        'compatibility/dist-manifest.sha256', 'qa/run-all.ps1']);
    assert.equal(result.status, 0, 'git check-attr failed: ' + result.stderr);

    const attributes = new Map();
    for (const line of result.stdout.split(/\r?\n/)) {
        if (line.trim() === '') continue;
        const index = line.indexOf(': ');
        const second = line.indexOf(': ', index + 2);
        assert.ok(second > 0, 'unexpected check-attr line: ' + line);
        attributes.set(line.slice(0, index) + ' ' + line.slice(index + 2, second),
            line.slice(second + 2).trim());
    }

    for (const file of ['compatibility/dist-manifest.sha256', 'qa/run-all.ps1']) {
        assert.equal(attributes.get(file + ' eol'), 'lf',
            'git must resolve ' + file + ' to eol=lf; it said ' +
            JSON.stringify(attributes.get(file + ' eol')) + '. Text attributes are resolved, not ' +
            'assumed: what git does to a file on checkout is what this rule decides.');
        assert.equal(attributes.get(file + ' text'), 'set',
            'git must treat ' + file + ' as text (it said ' +
            JSON.stringify(attributes.get(file + ' text')) + '), otherwise it is a binary blob to git ' +
            'and its line endings are never normalised');
    }
});

test('the working tree: no guarded text file carries a bare CR', () => {
    const files = guardedFiles(repoRoot);
    const { offenders, scanned } = scanForBareCr(files);

    // A scan that walked nothing is green for the wrong reason. The tree holds a few hundred such
    // files today; 100 is a floor no healthy walker can fall to.
    assert.ok(scanned >= 100,
        'only ' + scanned + ' guarded file(s) were read; the walker or the guarded groups are wrong, ' +
        'and a green run from it would prove nothing');

    assert.deepEqual(offenders, [], describe(offenders, repoRoot));
});

test('the scan can fail: a CRLF file in a throwaway tree is named, a binary one is not', () => {
    const root = mkdtempSync(join(tmpdir(), 't07-eol-'));
    try {
        mkdirSync(join(root, 'qa', 'deep'), { recursive: true });
        writeFileSync(join(root, 'qa', 'lf.css'), 'a\nb\n', 'utf8');
        writeFileSync(join(root, 'qa', 'deep', 'crlf.css'), 'a\r\nb\r\n', 'utf8');
        writeFileSync(join(root, 'qa', 'lone-cr.js'), 'a\rb\n', 'utf8');
        writeFileSync(join(root, 'qa', 'binary.bin'), Buffer.from([0x61, 0x00, 0x0d, 0x0a]));

        const files = walk(join(root, 'qa'), []);
        assert.equal(files.length, 4, 'the throwaway tree must hold four files: ' + files.join(', '));

        const { offenders, scanned, binary } = scanForBareCr(files);
        const named = offenders.map((file) => relative(root, file).replace(/\\/g, '/')).sort();

        assert.deepEqual(named, ['qa/deep/crlf.css', 'qa/lone-cr.js'],
            'the detector must name the CRLF file and the file with a lone CR, and must not name the ' +
            'LF file or the binary one (the CR inside binary bytes is not a line ending)');
        assert.equal(scanned, 3, 'three of the four files are text');
        assert.equal(binary, 1, 'exactly one file is binary');
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
});

test('.gitignore: the outputs of both generators stay out of git, and each rule is named', () => {
    for (const generated of GENERATED_PATHS) {
        const result = run('git', ['check-ignore', '-v', generated.probe]);
        assert.equal(result.status, 0,
            generated.probe + ' is not ignored, so ' + generated.why + ' git check-ignore said: ' +
            JSON.stringify(result.stdout) + JSON.stringify(result.stderr));

        assert.match(result.stdout, /^\.gitignore:\d+:/,
            'check-ignore must name the .gitignore line that does it, so a reader can find the rule: ' +
            result.stdout);
        assert.ok(result.stdout.includes(generated.pattern),
            'check-ignore must name the ignored path: ' + result.stdout);

        const tracked = run('git', ['ls-files', '--', generated.root]).stdout.trim();
        assert.equal(tracked, '', 'a generated file must never be tracked:\n' + tracked);
    }
});
