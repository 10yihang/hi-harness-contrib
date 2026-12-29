import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import test from 'node:test';

const chrome =
  process.env.CHROME_BIN ??
  (process.platform === 'darwin'
    ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
    : 'google-chrome');

// Run the built desktop and example module against a local bridge.
function exercise(ui) {
  window.__hhDesktopLanguage = 'zh-CN';
  const scenario = location.search.slice(1);
  if (scenario === 'windows') window.__hhInstalledWindows = true;
  const [page] = ui.contributions;
  const settings = {
    id: 'options',
    kind: 'page',
    mode: 'append',
    target: 'app.navigation',
    label: 'Options',
  };
  const other = { ...page, id: 'second', label: 'Other', labels: {}, order: 10 };
  const extra = Array.from({ length: 20 }, (_, i) => ({
    ...other,
    id: 'extra-' + i,
    order: 30 + i,
  }));
  let target = page.target;
  function publish(next) {
    target = next;
    window.dispatchEvent(new Event('hh-plugins-changed'));
  }
  let state;
  let unmounts = 0;
  window.observe = (instance) => ({
    updatePage(next) {
      if (scenario === 'failure' && !next.active) throw new Error('Failed to pause');
      state = next;
      instance.updatePage(next);
    },
    unmount() {
      unmounts++;
      instance.unmount();
    },
  });
  async function postMessage({ method, path }) {
    if (method === 'account')
      return {
        revision: 'test',
        session: {
          account: { tenantId: 'test', accountId: 'demo', displayName: 'Demo' },
          agent: { agentId: 'one', name: 'Assistant' },
        },
      };
    if (
      method === 'chatRequest' &&
      path === '/v1/plugins/ui?platform=desktop&uiApiVersion=1&sidebar=1'
    ) {
      const item = {
        pluginId: 'scratchpad',
        version: '1.0.0',
        activationId: target,
        definition: {
          ...ui,
          entry: ui.entries.desktop,
          contributions: [{ ...page, target }, other, settings, ...extra],
        },
      };
      return { revision: target ?? 'stopped', items: target ? [item] : [], ideas: [] };
    }
    if (method === 'setDesktopLanguage') return;
    if (path === '/v1/chat/conversations/main')
      return {
        conversationId: 'main',
        profileId: 'pi',
        kind: 'pi',
        purpose: 'main',
        model: { id: 'test' },
        messages: [],
        events: [],
        runs: [],
        status: 'succeeded',
        canSend: true,
        runtimeProfileId: 'pi',
      };
    if (path?.startsWith('/v1/runtime-profiles?'))
      return [{ profileId: 'pi', kind: 'pi', availability: 'ready' }];
    if (path?.endsWith('/models')) return [];
    throw new Error('unavailable');
  }
  window.webkit = { messageHandlers: { hh: { postMessage } } };
  const find = (selector) => document.querySelector(selector);
  const note = () => find('.plugin-workspace .plugin-mount')?.shadowRoot?.querySelector('textarea');
  const button = () => find('[data-page="scratchpad:notes"]');
  async function until(check) {
    for (let i = 0; i < 100; i++) {
      if (check()) return;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    throw new Error('Waiting for ' + check + ' on ' + location.hash);
  }
  const openChat = () => find('.nav-button[aria-controls="session-list"]').click();
  async function navigation() {
    const draft = note();
    draft.value = '临时笔记';
    const rail = find('.rail-plugins');
    const labels = Array.from(rail.querySelectorAll('button'), (b) => b.ariaLabel);
    if (labels[0] !== 'Other' || labels[1] !== '便签' || labels.includes('Options'))
      throw new Error('Unexpected sidebar: ' + labels);
    if (
      rail.clientHeight === 0 ||
      rail.scrollHeight <= rail.clientHeight ||
      rail.getBoundingClientRect().bottom > find('.rail-actions').getBoundingClientRect().top
    )
      throw new Error('Plugin buttons must scroll without pushing account actions off screen');
    if (document.querySelectorAll('.plugin-page').length !== 1) throw new Error('Eager mount');
    const solid = () => button().querySelector('[data-icon-variant="solid"]');
    if (!solid() || getComputedStyle(solid()).opacity !== '1')
      throw new Error('Missing active icon');
    openChat();
    await until(() => find('.plugin-page[hidden]') && !state.active);
    if (getComputedStyle(solid()).opacity !== '0') throw new Error('Inactive icon is still solid');
    button().click();
    await until(() => button().ariaCurrent === 'page' && state.active);
    location.hash = 'about';
    const selector = '.language-settings-actions [role="combobox"]';
    await until(() => find(selector) && !state.active);
    const categories = find('.settings-sidebar').textContent;
    if (!categories.includes('Options') || categories.includes('便签'))
      throw new Error('Unexpected Settings pages: ' + categories);
    find(selector).dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    const english = () =>
      [...document.querySelectorAll('[role="option"]')].find((option) =>
        option.textContent.includes('English'),
      );
    await until(english);
    english().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await until(() => button().ariaLabel === 'Scratchpad' && note()?.ariaLabel === 'Scratchpad');
    if (state.active || state.locale !== 'en')
      throw new Error('Settings must keep the page paused');
    location.hash = 'scratchpad:notes';
    await until(() => !find(selector) && state.active);
    if (note() !== draft || draft.value !== '临时笔记') throw new Error('Lost draft');
    publish(null);
    await until(() => !button() && !draft.isConnected && location.hash === '#chat');
    if (unmounts !== 1) throw new Error('Expected one unmount');
  }
  async function windows() {
    note().value = 'Keep this draft';
    openChat();
    await until(() => window.__hhWindowsChatDraft && find('.chat-view [role="log"]'));
    if (window.__hhWindowsChatDraft() !== null)
      throw new Error('Windows can discard a mounted page');
    button().click();
    await until(() => state.active);
    if (note().value !== 'Keep this draft') throw new Error('Lost draft');
    publish(null);
    await until(() => !note() && window.__hhWindowsChatDraft?.());
  }
  async function relocation() {
    publish('app.navigation');
    await until(() => !button() && location.hash === '#chat' && find('.chat-view:not([hidden])'));
    location.hash = 'scratchpad:notes';
    await until(() =>
      find('.settings-content .plugin-mount')?.shadowRoot?.querySelector('textarea'),
    );
    publish('app.sidebar');
    await until(() => !find('.settings-sidebar') && button()?.ariaCurrent === 'page' && note());
  }
  async function failure() {
    openChat();
    await until(() => unmounts === 1);
    publish(null);
    await until(() => !button());
    if (unmounts !== 1) throw new Error('Failed instance unmounted twice');
  }
  const cases = { navigation, windows, relocation, failure };
  until(() => note() && state?.active)
    .then(() => cases[scenario]())
    .then(() => {
      document.body.dataset.verification = 'passed';
    })
    .catch((error) => {
      document.body.dataset.verification = String(error);
    });
}

test('desktop sidebar plugin pages', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'hh-sidebar-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const web = join(dir, 'web');
  await cp('apps/desktop/dist/web', web, { recursive: true });
  const fixture = 'tests/fixtures/scratchpad';
  const { hhPlugin } = JSON.parse(await readFile(join(fixture, 'package.json'), 'utf8'));
  await cp(join(fixture, 'ui'), join(web, 'scratchpad'), { recursive: true });
  await writeFile(
    join(web, 'observe.js'),
    `
    import { mount as scratchpad } from './scratchpad/index.js';
    export function mount(element, context) {
      return window.observe(scratchpad(element, context));
    }
  `,
  );
  const imports = {
    'hh://app/hh-plugins/test/scratchpad/1.0.0/app.sidebar/index.js': './observe.js',
    'hh://app/hh-plugins/test/scratchpad/1.0.0/app.navigation/index.js': './observe.js',
  };
  const file = join(web, 'index.html');
  const html = await readFile(file, 'utf8');
  const scripts = `<script type="importmap">${JSON.stringify({ imports })}</script>
    <script>(${exercise})(${JSON.stringify(hhPlugin.ui)})</script>`;
  await writeFile(file, html.replace('<head>', '<head>' + scripts));
  for (const [scenario, description] of [
    ['navigation', 'retain drafts and update activity, icons and language across navigation'],
    ['windows', 'block Windows WebView release until the sidebar plugin is unloaded'],
    ['relocation', 'reconcile a page moved between the sidebar and Settings'],
    ['failure', 'release an instance once when its update hook throws'],
  ])
    await t.test(description, async (t) => {
      try {
        const { stdout } = await promisify(execFile)(
          chrome,
          [
            '--headless',
            '--window-size=980,622',
            '--force-prefers-reduced-motion',
            '--disable-gpu',
            '--disable-background-networking',
            '--no-first-run',
            '--allow-file-access-from-files',
            '--user-data-dir=' + join(dir, scenario),
            '--virtual-time-budget=12000',
            '--dump-dom',
            pathToFileURL(file).href + '?' + scenario + '#scratchpad:notes',
          ],
          { timeout: 60000 },
        );
        assert.equal(stdout.match(/<body[^>]*data-verification="([^"]*)"/)?.[1], 'passed');
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
        t.skip('Chrome is unavailable');
      }
    });
});
