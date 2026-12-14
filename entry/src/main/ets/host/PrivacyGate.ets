/**
 * The privacy consent gate's own state (task privacy-consent/T-01, ADR 0038).
 *
 * Why the shell and not the page. The store review's first finding is that the app never asks the user to
 * read its privacy policy. A prompt drawn by the page would already be a page that has opened the local
 * database, so the claim "we processed nothing before you agreed" would be false; this shell draws the
 * dialog and the page is not built at all until the answer is yes.
 *
 * What this file owns, and what it does not:
 *
 *   - the POLICY TEXT is not here. It is the one source,
 *     `compatibility/overlay/standalone/60-about-privacy.js`, rendered into
 *     `rawfile/privacy.json` by `compatibility/build/build-store-docs.mjs` and compared by
 *     `qa/privacy-consent/T-01/case-01-shell-copy.test.mjs`. A copy typed into this file would be the
 *     drift ADR 0017 exists to prevent (ADR 0038 §decisions 3);
 *   - the DECISION is not here either: whether to ask is `needsConsent()`, a pure function, so the rule
 *     "ask when the agreed version is not the current one" is testable without a device.
 *
 * The two failures that must not become a lockout: an unreadable policy file, and an unreadable
 * preference store. The first is reported and the gate is NOT shown - an app that cannot show the policy
 * must not ask the user to agree to it; the second reads as "never agreed", which shows the gate, which
 * is the safe direction (asking twice is a nuisance, never a legal problem).
 */

import { common } from '@kit.AbilityKit';
import { preferences } from '@kit.ArkData';
import { util } from '@kit.ArkTS';

/** One section of the policy, as the generator writes it. */
export interface PrivacySection {
    id: string;
    heading: string;
    paragraphs: string[];
}

/** The whole policy, as the generator writes it into `rawfile/privacy.json`. */
export interface PrivacyPolicy {
    version: string;
    title: string;
    summary: string;
    sections: PrivacySection[];
}

/** The rawfile the store-docs build writes, relative to `entry/src/main/resources`. */
const RAWFILE: string = 'privacy.json';

/** The preferences file and key shared with the rest of the shell. */
const PREFERENCES_NAME: string = 'trilium_host';
const AGREED_VERSION_KEY: string = 'privacy_agreed_version';

export class PrivacyGate {
    private static shared: PrivacyGate | null = null;

    static instance(): PrivacyGate {
        if (PrivacyGate.shared === null) {
            PrivacyGate.shared = new PrivacyGate();
        }
        return PrivacyGate.shared;
    }

    /**
     * Whether the gate has to be shown.
     *
     * The only input is the pair of versions: the one the user agreed to (empty when they never did) and
     * the one this build ships. Equal means already answered; anything else means ask. That covers the
     * first launch (empty), a policy revision (older), and a downgrade (newer agreed version) - the last
     * one deliberately asks again rather than guessing that the older text is acceptable.
     */
    static needsConsent(agreedVersion: string, currentVersion: string): boolean {
        if (currentVersion === '') {
            return false; // no policy to agree to: a build without the rawfile must not lock the user out
        }
        return agreedVersion !== currentVersion;
    }

    /** Reads and parses `rawfile/privacy.json`, or answers null and says why. */
    readPolicy(context: common.UIAbilityContext): PrivacyPolicy | null {
        try {
            const bytes: Uint8Array = context.resourceManager.getRawFileContentSync(RAWFILE);
            const decoder: util.TextDecoder = util.TextDecoder.create('utf-8', { ignoreBOM: true });
            const text: string = decoder.decodeToString(bytes);
            const parsed: PrivacyPolicy = JSON.parse(text) as PrivacyPolicy;
            if (typeof parsed.version !== 'string' || Array.isArray(parsed.sections) === false) {
                console.error('[PRIVACY-ERROR] rawfile=' + RAWFILE + ' is not the shape the gate needs');
                return null;
            }
            console.info('[PRIVACY] policy version=' + parsed.version +
                ' sections=' + parsed.sections.length);
            return parsed;
        } catch (error) {
            console.error('[PRIVACY-ERROR] stage=read-rawfile rawfile=' + RAWFILE +
                ' message=' + (error as Error).message);
            return null;
        }
    }

    /** The version this user agreed to, or the empty string when they never did. */
    async agreedVersion(context: common.UIAbilityContext): Promise<string> {
        try {
            const store: preferences.Preferences = await preferences.getPreferences(context, PREFERENCES_NAME);
            const stored: preferences.ValueType = await store.get(AGREED_VERSION_KEY, '');
            const text: string = typeof stored === 'string' ? stored as string : '';
            console.info('[PRIVACY] agreed=' + (text === '' ? 'never' : text));
            return text;
        } catch (error) {
            // An unreadable store reads as "never agreed": asking twice is a nuisance, never a problem.
            console.error('[PRIVACY-ERROR] stage=read-preferences message=' + (error as Error).message);
            return '';
        }
    }

    /**
     * Records the agreement. A write that fails is logged and NOT thrown: the user said yes, and making
     * them see the dialog again on the next launch because storage refused a byte is the worse outcome -
     * they would learn to dismiss it without reading, which is the opposite of what the gate is for.
     */
    async rememberAgreement(context: common.UIAbilityContext, version: string): Promise<void> {
        try {
            const store: preferences.Preferences = await preferences.getPreferences(context, PREFERENCES_NAME);
            await store.put(AGREED_VERSION_KEY, version);
            await store.flush();
            console.info('[PRIVACY] agreed=' + version + ' stored');
        } catch (error) {
            console.error('[PRIVACY-ERROR] stage=write-preferences version=' + version +
                ' message=' + (error as Error).message);
        }
    }
}
