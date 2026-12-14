/**
 * The layer's one assembly point: the stylesheets, then the host plumbing, in the order the overlay
 * file names used to encode.
 *
 * The scripts: `host-core` is the seam (`register()`/`install()`); `bridge-http` creates
 * `window.__triliumHostApi` and the shared delivery point; `deliver-chunks` is the assembling half of
 * that delivery; `bridge-kit` adds the one `kit` entry to the handler table; `pick-image` is the
 * picture menu. Their order is the overlay's own: the numbers 10 -> 30 -> 31 -> 40 -> 45 ->
 * 50/52/55/57 -> 60/60/61/62 -> 63 -> 64 -> 72 -> 85 -> 95 are what it used to be. What
 * `qa/fork-web-client/T-12/case-01-boot-order.test.mjs` guards differs by half: the stylesheet half
 * is ordered and guarded; the script half is a set (each module reachable), because a wrong script
 * order cannot be observed from the modules' own tests.
 *
 * The stylesheets are imported HERE and by no other module of the layer: a `.css` import inside a
 * unit module makes that module unimportable under plain `node` (`ERR_UNKNOWN_FILE_EXTENSION`), and
 * sixty-odd unit cases import these modules directly. Their order is the order the absorbed files had
 * as files - every `*.css` by name, then the scripts - and since T-10a this file is the only place
 * that order is written down: there is no directory listing behind it any more.
 */
// 05: the custom properties every other stylesheet reads (`mobile-tree.css:33` uses
// `--tn-tree-row-height` with no fallback). It led the page before; it leads here too.
import './tokens.css';
// 46: the attach menu's picture rows.
import './pick-image.css';
// 50/52/55/57: the mobile layout, global rules, so they are imported here rather than by a module.
import './mobile-layout.css';
import './mobile-setup.css';
import './mobile-sync.css';
import './mobile-tree.css';
// 61/62/63: the 关于 page, the desktop-only sentences, the splash being hidden before it is drawn.
import './about.css';
import './desktop-only.css';
import './splash-hidden.css';

// The scripts, in their own order.
import './host-core';
import './bridge-http';
import './deliver-chunks';
import './bridge-kit';
import './pick-image';
import './about';
import './desktop-only';
import './sync-destination';
import './download-status';
import './page-phases';
// The "set a protected password" dialog (task T-01 of job `in-app-password`), called rather than
// merely imported, because its listener is the one thing that must not exist twice on a page. It sits
// BEFORE `offline-draft` on purpose: that one is the layer's last entry, and it has to stay last
// (`qa/offline-sync/T-01/case-01`, "wiring 3").
import { install as installSetProtectedPassword } from './set-protected-password';
// 96: the draft kept when the page goes away (task T-01 of job `offline-sync`). It is called rather
// than merely imported, because its listeners are arguments: nothing else in the layer may install
// them a second time.
import { installOfflineDraft } from './offline-draft';

installSetProtectedPassword();
installOfflineDraft();
