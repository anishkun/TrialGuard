import { TrialGuardClient } from './client.js';

export { TrialGuardClient, SDK_VERSION, type InitOptions } from './client.js';

/**
 * The page-wide SDK instance:
 *
 *   import TrialGuard from '@trialguard/sdk';
 *   TrialGuard.init({ publishableKey: 'tg_pk_test_…' });
 *   const clientToken = await TrialGuard.getToken(); // string | null, never throws
 */
const TrialGuard = new TrialGuardClient();
export default TrialGuard;
