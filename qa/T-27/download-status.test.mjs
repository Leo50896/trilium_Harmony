// Unit case T-27 - "a download's outcome is visible on the page".
//
// The gap this file closes, in one sentence: the host reports a finished download to the page through
// the shared delivery point (`window.__triliumHostDeliver('download-<id>', payload)`, see
// `entry/src/main/ets/host/DownloadDelegate.ets`), and the page had no consumer for the `download`
// prefix - `30-bridge-http.js`'s `deliver()` looked the prefix up in the handler table, found nothing
// and wrote one `[HOSTDELIVER] unknown id …` line. So a backup that failed on the device still showed
// the settings page's own "The download has completed." - the truth lived only in hilog.
//
// What is asserted here, and why each one earns a case:
//
//  1. the seam accepts a third kind at all (`10-host-core.js`'s `register()` refuses unknown kinds, so
//     without this the consumer below cannot even exist);
//  2. the overlay registers that kind by being loaded, with no page in sight - the delivery point may
//     answer before any DOM node exists, and the registration therefore cannot wait for the DOM;
//  3. a real `download-` id routed through `30-bridge-http.js`'s `deliver()` reaches the banner. This
//     is the case the whole task exists for: without it the delivery is discarded and the page lies;
//  4. the success line names the file, and the size when the payload carries one;
//  5. a failure names the platform's error code and invents no `E_…` name - the host's payload has no
//     symbolic name in it (`DownloadDelegate.ets` sends `{status, path, bytes, code, name}`), and an
//     invented name would be worse than the honest number;
//  6. a payload nobody has seen before ("{}", a string, a number, bad JSON) shows nothing and throws
//     nothing - this code runs from an injected script, where a throw goes nowhere;
//  7. a failure is red and a success is not - the banner's whole value is that it is readable in the
//     half-second the user looks at it;
//  8. the banner mounts only on the phone layout and never overlays content (`.mobile` scope, no
//     fixed/absolute positioning), which is what the task's DoD asks;
//  9. the module registers `download` and nothing else: `http` and `kit` belong to `30-bridge-http.js`
//     and `40-bridge-kit.js`, and taking either over would break sync and the capability channel;
// 10. the module writes text, never HTML, and it never edits the upstream "The download has
//     completed." sentence - our own banner states the truth beside it, it does not rewrite it.
//
// The DOM is a small fake (elements are plain objects), the same shape `qa/T-11/sync-status.test.mjs`
// uses: it fakes the page, not the overlay - the overlay under test runs unmodified.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { register, registered } from '../../compatibility/overlay/standalone/10-host-core.js';
import { deliver } from '../../compatibility/overlay/standalone/30-bridge-http.js';
import * as overlay from '../../compatibility/overlay/standalone/85-download-status.js';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const OVERLAY_SOURCE = resolve(repoRoot, 'compatibility', 'overlay', 'standalone', '85-download-status.js');

/** The file name the host suggested in the T-26 device run. */
const BACKUP_NAME = 'Trilium data (2026-11-18 01-26-14).tnbackup';

/** The payload `DownloadDelegate.ets` actually sends, field for field. */
function hostPayload(overrides = {}) {
    return {
        status: 'done',
        path: '/data/storage/el2/base/haps/entry/files/backup/' + BACKUP_NAME,
        bytes: 1234567,
        code: 0,
        name: BACKUP_NAME,
        ...overrides
    };
}

/** A logger that says nothing, so a green run prints only its own assertions. */
const silentLog = { info() { }, error() { } };

// ---------------------------------------------------------------------------------------------------
// 1-2. The seam, and the registration that makes the delivery reachable at all.
// ---------------------------------------------------------------------------------------------------

test('seam 1: the handler table accepts a third kind - download - beside http and kit', () => {
    // `10-host-core.js` refuses a kind that is not in its list, at registration time, on purpose
    // ("An unknown kind or a non-function is refused here rather than at the first request, where the
    // stack no longer says who registered it"). The host builds ids as `download-<…>`, so the prefix
    // the table has to know cannot be anything else.
    assert.equal(overlay.KIND_DOWNLOAD, 'download',
        'the host hard-codes the id prefix in DownloadDelegate.ets; a different name would never match');

    const probe = () => { };
    assert.doesNotThrow(() => register(overlay.KIND_DOWNLOAD, probe),
        'the seam refuses the kind the host delivers under, so every download answer is discarded');
    assert.equal(registered(overlay.KIND_DOWNLOAD), probe, 'the table must hold what was just registered');

    // This case borrowed the slot; put the module's own handler back so no later case can depend on
    // the order it ran in.
    register(overlay.KIND_DOWNLOAD, overlay.deliverDownload);
});

test('seam 2: loading the overlay registers the download handler, with no page in sight', () => {
    // The overlay runs from `<head>`, and a delivery must not be lost because the DOM was not there
    // yet - so the registration happens when the module is evaluated, not inside `install()`.
    assert.equal(typeof registered(overlay.KIND_DOWNLOAD), 'function',
        'importing the overlay did not register the download kind');
});

test('route: a download- id handed to the shared delivery point reaches the page', () => {
    const page = makePage();
    const view = overlay.install({ window: makeWindow(page), document: page, log: silentLog });
    try {
        // The exact call shape the host makes (DownloadDelegate.ets:195-196).
        deliver('download-mwkzfzie-3jou', JSON.stringify(hostPayload()));

        const banner = page.getElementById(overlay.BANNER_ID);
        assert.notEqual(banner, null,
            'the delivery was discarded: nothing on the page says the backup finished');
        assert.equal(labelOf(banner), '备份已保存：' + BACKUP_NAME + '（1.2 MB）',
            'the success line must name the file and its size');
    } finally {
        view.destroy();
    }
});

// ---------------------------------------------------------------------------------------------------
// 3-4. The words.
// ---------------------------------------------------------------------------------------------------

test('words: a success names the file, and the size only when the payload carries one', () => {
    const withSize = overlay.describeDownloadResult(hostPayload());
    assert.equal(withSize.tone, 'ok');
    assert.equal(withSize.text, '备份已保存：' + BACKUP_NAME + '（1.2 MB）');

    const noSize = overlay.describeDownloadResult(hostPayload({ bytes: undefined }));
    assert.equal(noSize.text, '备份已保存：' + BACKUP_NAME,
        'no size in the payload means no dangling parentheses');

    const noName = overlay.describeDownloadResult(hostPayload({ name: '' }));
    assert.equal(noName.text, '备份已保存：' + BACKUP_NAME + '（1.2 MB）',
        'a missing name falls back to the file the path ends in; the size is still the payload\'s');

    // Sizes a backup really has: a small one, and one past a megabyte.
    assert.equal(overlay.formatBytes(999), '999 字节');
    assert.equal(overlay.formatBytes(1536), '1.5 KB');
    assert.equal(overlay.formatBytes(1234567), '1.2 MB');
});

test('words: a failure names the platform error code and invents no E_ name', () => {
    const failed = overlay.describeDownloadResult(hostPayload({ status: 'failed', code: 3 }));

    assert.equal(failed.tone, 'error');
    assert.equal(failed.text, '备份失败：错误码 3');
    assert.equal(failed.text.includes('E_'), false,
        'the host sends a number, not a symbolic name: a made-up one would be a lie the log cannot correct');

    // A failure that carries no usable code says so rather than printing "错误码 undefined".
    const noCode = overlay.describeDownloadResult(hostPayload({ status: 'failed', code: undefined }));
    assert.equal(noCode.text, '备份失败：未给出错误码');
});

// ---------------------------------------------------------------------------------------------------
// 5. Payloads nobody has seen yet.
// ---------------------------------------------------------------------------------------------------

test('robust: an unknown payload shows nothing and throws nothing', () => {
    const page = makePage();
    const view = overlay.install({ window: makeWindow(page), document: page, log: silentLog });
    try {
        const junk = [
            '',                       // the host answered with nothing
            'not json',               // a truncated or foreign answer
            '{}',                     // an object with no status
            '[]',                     // an array
            '"done"',                 // a bare string
            '{"status":"done"',       // half a document
            '{"status":"weird"}'      // a status this page has never heard of
        ];
        for (const text of junk) {
            assert.doesNotThrow(() => overlay.deliverDownload('download-x', text),
                'a throw here lands in the host\'s injected script and goes nowhere: ' + text);
            assert.equal(overlay.parseDownloadPayload(text), null,
                'this payload is not a download result and must not be shown as one: ' + text);
        }

        // Non-string answers are refused the same way the other channels refuse them.
        for (const value of [null, undefined, 42, {}, []]) {
            assert.doesNotThrow(() => overlay.deliverDownload('download-x', value));
        }

        // A payload that IS a download but carries a size nobody can read: shown, without a size.
        const badSize = overlay.parseDownloadPayload('{"status":"done","bytes":"lots"}');
        assert.notEqual(badSize, null, 'this is a real result; only its size is unusable');
        assert.equal(badSize.bytes, null, 'a size that is not a number is not a size');
        assert.equal(overlay.describeDownloadResult(badSize).text, '备份已保存',
            'with no name and no size the line still says what happened');

        assert.equal(page.getElementById(overlay.BANNER_ID), null,
            'nothing was understood, so nothing may be claimed on screen');
        assert.equal(overlay.describeDownloadResult(null), null);
        assert.equal(overlay.describeDownloadResult(undefined), null);
    } finally {
        view.destroy();
    }
});

// ---------------------------------------------------------------------------------------------------
// 6-7. How it looks, where it sits.
// ---------------------------------------------------------------------------------------------------

test('look: a failure is red and a success is not', () => {
    const page = makePage();
    const view = overlay.install({ window: makeWindow(page), document: page, log: silentLog });
    try {
        deliver('download-fail-1', JSON.stringify(hostPayload({ status: 'failed', code: 3 })));
        const banner = page.getElementById(overlay.BANNER_ID);
        assert.notEqual(banner, null, 'the failure produced no banner at all');
        assert.ok(isRed(banner.style.color),
            'a failure has to be readable at a glance; color was ' + JSON.stringify(banner.style.color));

        deliver('download-ok-1', JSON.stringify(hostPayload()));
        assert.equal(isRed(banner.style.color), false,
            'the red of a failure must not stay on a success');
    } finally {
        view.destroy();
    }
});

test('place: the backup page itself gets the line at its top - that is where the download happens', () => {
    // Measured on the device, 2026-11-18 02:18: the backup is not downloaded from the note view at all.
    // "Options -> Backup -> Download backup" makes the app restart into the setup flow, the download is
    // started from "Generate and download backup", and THAT page is where upstream says "The download
    // has completed." A banner anchored to the note view's bottom bar therefore appeared nowhere, and
    // the first device run logged exactly that: "[download-status] done has nowhere to go on this
    // layout". So the setup wrapper is the second place this line belongs, at the top of the page.
    for (const mobile of [true, false]) {
        const page = makePage({ mobile: mobile, setup: true });
        const log = makeLog();
        const view = overlay.install({ window: makeWindow(page), document: page, log: log });
        try {
            deliver('download-setup-1', JSON.stringify(hostPayload()));

            const banner = page.getElementById(overlay.BANNER_ID);
            assert.notEqual(banner, null,
                'the setup page (mobile=' + mobile + ') got no banner: the download is started from it, ' +
                'so this is the page the user is looking at when it finishes');
            const wrapper = page.querySelector('.setup-outer-wrapper');
            assert.equal(banner.parentNode, wrapper, 'the line belongs inside the setup page wrapper');
            assert.equal(wrapper.children[0], banner,
                'the top of the page is where the user looks after starting the download');
            assert.equal(labelOf(banner), '备份已保存：' + BACKUP_NAME + '（1.2 MB）');
            assert.ok(log.lines.some((line) => line.includes('setup page')),
                'the log must say which place the line went, so the next device run is readable: ' +
                JSON.stringify(log.lines));

            for (const property of ['position', 'top', 'bottom', 'left', 'right', 'height']) {
                assert.equal(banner.style[property], undefined,
                    'the line sets ' + property + ': it would cover the page or change its height policy');
            }
        } finally {
            view.destroy();
        }
    }
});

test('place: the banner mounts inside the phone layout only, and never overlays content', () => {    const phone = makePage({ mobile: true });
    const phoneView = overlay.install({ window: makeWindow(phone), document: phone, log: silentLog });
    try {
        deliver('download-ok-2', JSON.stringify(hostPayload()));
        const banner = phone.getElementById(overlay.BANNER_ID);
        assert.notEqual(banner, null, 'the phone layout is the one this banner is for');

        // The sync strip's own rule (T-11): it sits in the page's widget, next to the bottom bar, so
        // it takes part in the layout instead of covering what is under it.
        const root = phone.getElementById('root-widget');
        const bar = phone.getElementById('mobile-bottom-bar');
        assert.equal(banner.parentNode, root, 'the banner must live in the page widget');
        assert.equal(root.children[root.children.indexOf(banner) + 1], bar,
            'the banner must sit directly above the bottom bar, where the sync strip also lives');

        for (const property of ['position', 'top', 'bottom', 'left', 'right', 'height']) {
            assert.equal(banner.style[property], undefined,
                'the banner sets ' + property + ': it would cover page content or change its height policy');
        }
    } finally {
        phoneView.destroy();
    }

    const desktop = makePage({ mobile: false });
    const desktopView = overlay.install({ window: makeWindow(desktop), document: desktop, log: silentLog });
    try {
        deliver('download-ok-3', JSON.stringify(hostPayload()));
        assert.equal(desktop.getElementById(overlay.BANNER_ID), null,
            'a layout that is not the phone one must be left alone');
    } finally {
        desktopView.destroy();
    }
});

// ---------------------------------------------------------------------------------------------------
// 8. What this module must not touch.
// ---------------------------------------------------------------------------------------------------

test('scope: nothing is registered under http or kit, and nothing else is added to the table', () => {
    // Under Node neither `30-bridge-http.js` nor `40-bridge-kit.js` installs itself (both are behind a
    // `typeof window` guard), so the table holds exactly what this overlay put there. Registering
    // under `http` would silently replace the sync transport; under `kit`, the capability channel.
    assert.equal(registered('http'), undefined, 'this overlay took over the HTTP channel');
    assert.equal(registered('kit'), undefined, 'this overlay took over the capability channel');
    assert.equal(typeof registered(overlay.KIND_DOWNLOAD), 'function');
});

test('scope: the banner writes text, and never edits the upstream "download has completed" sentence', () => {
    const source = readFileSync(OVERLAY_SOURCE, 'utf8');
    assert.equal(/innerHTML|outerHTML|insertAdjacentHTML|document\.write/.test(source), false,
        'the file name is page-influenced text: it goes in as text, not as markup');
    assert.ok(source.includes('textContent'), 'the banner is written through textContent');

    const page = makePage();
    const upstream = page.getElementById('mobile-content');
    const sentence = 'The download has completed.';
    upstream.textContent = sentence;

    const view = overlay.install({ window: makeWindow(page), document: page, log: silentLog });
    try {
        deliver('download-ok-4', JSON.stringify(hostPayload()));
        deliver('download-fail-2', JSON.stringify(hostPayload({ status: 'failed', code: 3 })));

        assert.equal(upstream.textContent, sentence,
            'the upstream sentence is not ours to rewrite: our banner says the truth beside it');
        assert.equal(upstream.children.length, 0, 'no node was appended into the upstream content');
    } finally {
        view.destroy();
    }
});

// ---------------------------------------------------------------------------------------------------
// A page small enough to drive from a unit case. It is a fake of the page, not of the overlay.
// ---------------------------------------------------------------------------------------------------

/** One element: children, attributes, a class name, its text, its inline style. */
function makeElement(tag) {
    return {
        tagName: tag.toUpperCase(),
        className: '',
        textContent: '',
        style: {},
        children: [],
        parentNode: null,
        attributes: {},
        get firstChild() {
            return this.children.length > 0 ? this.children[0] : null;
        },
        appendChild(child) {
            child.parentNode = this;
            this.children.push(child);
            return child;
        },
        insertBefore(child, reference) {
            const index = this.children.indexOf(reference);
            assert.notEqual(index, -1, 'insertBefore: the reference node is not a child of this element');
            child.parentNode = this;
            this.children.splice(index, 0, child);
            return child;
        },
        setAttribute(name, value) {
            this.attributes[name] = String(value);
            if (name === 'id') {
                this.id = String(value);
            }
        },
        getAttribute(name) {
            return Object.hasOwn(this.attributes, name) ? this.attributes[name] : null;
        }
    };
}

/**
 * A document with the two ids the note view mounts against, and - when `setup` is set - the setup
 * flow's own wrapper, which is the page the backup download is actually started from.
 */
function makePage({ mobile = true, setup = false } = {}) {
    const doc = {
        baseURI: 'http://127.0.0.1:19281/index.html?mobile',
        body: makeElement('body')
    };
    doc.body.classList = { contains: (name) => name === 'mobile' && mobile };
    doc.body.lang = 'zh';
    doc.createElement = (tag) => makeElement(tag);

    const root = makeElement('div');
    root.setAttribute('id', 'root-widget');
    const content = makeElement('div');
    content.setAttribute('id', 'mobile-content');
    const bar = makeElement('div');
    bar.setAttribute('id', 'mobile-bottom-bar');
    root.appendChild(content);
    root.appendChild(bar);

    // The setup page is a wrapper directly inside <body>, with no note view and no bottom bar.
    const wrapper = makeElement('div');
    wrapper.className = 'setup-outer-wrapper';
    if (setup) {
        doc.body.appendChild(wrapper);
    }

    doc.getElementById = (id) => (setup ? findById(wrapper, id) : findById(root, id));
    doc.querySelector = (selector) => {
        if (selector !== '.setup-outer-wrapper') {
            return null;
        }
        return setup ? wrapper : null;
    };
    // Both trees are reachable by id for a case that asks for the note view on a setup-shaped page.
    doc.noteViewRoot = root;
    return doc;
}

/** Depth-first search for an id, which is what `getElementById` does for the nodes we mount. */
function findById(node, id) {
    if (node.getAttribute('id') === id) {
        return node;
    }
    for (const child of node.children) {
        const found = findById(child, id);
        if (found) {
            return found;
        }
    }
    return null;
}

/** A window for `install()`; the banner needs nothing from it but a place to come from. */
function makeWindow(page) {
    return {
        document: page,
        location: { origin: 'http://127.0.0.1:19281' }
    };
}

/** A logger that keeps what the overlay said, so a case can assert the line it writes. */
function makeLog() {
    const lines = [];
    return {
        lines,
        info(message) {
            lines.push(String(message));
        },
        error(message) {
            lines.push(String(message));
        }
    };
}

/** The text of the banner's label, found by the class name the rules pin. */
function labelOf(banner) {
    const found = banner.children.find((child) => String(child.className).includes('tn-download-status-label'));
    assert.ok(found, 'the banner carries no label element: there is nothing a user can read');
    return found.textContent;
}

/** Whether a CSS colour is red enough to be read as a failure: `#rgb`, `#rrggbb` or `rgb()`. */
function isRed(value) {
    if (typeof value !== 'string' || value.length === 0) {
        return false;
    }
    let red;
    let green;
    let blue;
    const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(value);
    const full = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(value);
    const rgb = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i.exec(value);
    if (full) {
        red = parseInt(full[1], 16);
        green = parseInt(full[2], 16);
        blue = parseInt(full[3], 16);
    } else if (short) {
        red = parseInt(short[1] + short[1], 16);
        green = parseInt(short[2] + short[2], 16);
        blue = parseInt(short[3] + short[3], 16);
    } else if (rgb) {
        red = Number(rgb[1]);
        green = Number(rgb[2]);
        blue = Number(rgb[3]);
    } else {
        return false;
    }
    // Red means the red channel dominates both others by a wide margin, not merely "a warm grey".
    return red > 120 && red > green * 2 && red > blue * 2;
}
