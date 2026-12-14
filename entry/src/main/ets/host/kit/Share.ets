import { KitCall, E_UNAVAILABLE, toKitError } from '../../core/kit-shape';

/**
 * `share` - the system share panel (§C4) - is task T-16's, and it is also the one capability that
 * needs a HMS kit dependency the PM has to approve first.
 *
 * Until then it answers `E_UNAVAILABLE`, the same way `PickImage.ets` does: a named refusal the page
 * can show, instead of a panel that never appears or a `status` nobody measured. The contract's
 * status rules (`shared` / `cancelled`, the two listeners, the 60 second fallback) are T-16's to
 * build, and this file's body is the only thing it replaces.
 */
export async function share(call: KitCall): Promise<string> {
    const titleChars: number = call.title === undefined ? 0 : call.title.length;
    console.info('[KIT] share is not built yet (title ' + titleChars + ' chars): task T-16 owns it');
    return JSON.stringify(toKitError(E_UNAVAILABLE, 'share is not implemented yet (task T-16)'));
}
