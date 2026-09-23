/**
 * CDN build (`<script src="https://js.trialguard.dev/v1/trialguard.js" async>`). Because the
 * script is async, pages queue calls before it arrives:
 *
 *   window.tgq = window.tgq || [];
 *   tgq.push(['init', { publishableKey: 'tg_pk_test_…' }]);
 *   tgq.push(['getToken', (token) => { … }]);
 *
 * On load the queue is drained and replaced with an object whose `push` runs commands
 * immediately, so the same snippet works before and after the script loads.
 */
import TrialGuard from './index.js';

type Command = [string, ...unknown[]];

interface TgWindow extends Window {
  TrialGuard?: typeof TrialGuard;
  tgq?: Command[] | { push: (cmd: Command) => void };
}

function run(cmd: unknown): void {
  try {
    if (!Array.isArray(cmd) || typeof cmd[0] !== 'string') return;
    const [name, ...args] = cmd as Command;
    if (name === 'init') TrialGuard.init(args[0] as Parameters<typeof TrialGuard.init>[0]);
    else if (name === 'getToken') {
      const callback = args[0];
      void TrialGuard.getToken().then((t) => typeof callback === 'function' && callback(t));
    }
  } catch {
    // A bad command must never break the host page.
  }
}

const w = window as TgWindow;
if (!w.TrialGuard) {
  w.TrialGuard = TrialGuard;
  const queued = Array.isArray(w.tgq) ? w.tgq : [];
  w.tgq = { push: run };
  for (const cmd of queued) run(cmd);
}
