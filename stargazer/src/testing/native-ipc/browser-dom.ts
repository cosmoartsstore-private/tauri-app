/** 専用Browserで本体DOMを操作し、実IPCによる更新・未完了・異常終了を記録する。 */
export function assert(condition: unknown, message: string): asserts condition { if (!condition) throw new Error(message); }
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value !== null && typeof value === 'object') return Object.fromEntries(Object.entries(value).sort(([left], [right]) => left.localeCompare(right)).map(([key, item]) => [key, canonical(item)]));
  return value;
}
export function equal(actual: unknown, expected: unknown, message: string) { assert(JSON.stringify(canonical(actual)) === JSON.stringify(canonical(expected)), `${message}: ${JSON.stringify(actual)}`); }
export function visible(element: Element) {
  const style = getComputedStyle(element);
  return element.getClientRects().length > 0 && style.display !== 'none' && style.visibility !== 'hidden' && !element.closest('[hidden],[inert],[aria-hidden="true"]');
}
export function textExists(text: string) {
  return Array.from(document.querySelectorAll('div,p,span,h1,h2,h3,td,th,dt,dd,strong,button')).some(element => visible(element) &&
    (element.textContent?.trim() === text || Array.from(element.childNodes).some(node => node.nodeType === Node.TEXT_NODE && node.textContent?.trim() === text)));
}
export function buttonLabel(button: HTMLButtonElement) {
  const labelledBy = button.getAttribute('aria-labelledby');
  return button.getAttribute('aria-label') ?? (labelledBy ? labelledBy.split(/\s+/).map(id => document.getElementById(id)?.textContent?.trim() ?? '').join(' ') : button.textContent?.trim());
}
export function findButton(label: string, scope: ParentNode = document) {
  const buttons = Array.from(scope.querySelectorAll('button')).filter(button => visible(button) && buttonLabel(button) === label);
  assert(buttons.length <= 1, `操作対象が一意ではありません: ${label}`); return buttons[0];
}
export function setField(element: HTMLInputElement | HTMLTextAreaElement, value: string) {
  assert(visible(element) && !element.disabled, '入力欄を操作できません。');
  const prototype = element instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(prototype, 'value')?.set; assert(setter, '入力のnative setterがありません。');
  setter.call(element, value); element.dispatchEvent(new Event('input', { bubbles: true }));
}

export type NativeSqlProbeTarget =
  | { target: 'shared'; eventName: string }
  | { target: 'session'; eventName: string; timestamp: string };

async function callNativeSqlProbe<T>(payload: NativeSqlProbeTarget & { mode: 'select' | 'execute'; sql: string }): Promise<T> {
  const endpoint = document.querySelector<HTMLMetaElement>('meta[name="stargazer-native-sql-probe"]')?.content;
  assert(endpoint, 'SQL probeの専用接続先がありません。');
  const response = await fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
  if (!response.ok) throw new Error(await response.text());
  return await response.json() as T;
}

export function probeSelectSql<T = Record<string, unknown>>(target: NativeSqlProbeTarget, sql: string): Promise<T[]> {
  return callNativeSqlProbe<T[]>({ ...target, mode: 'select', sql });
}

export async function probeExecSql(target: NativeSqlProbeTarget, sql: string): Promise<void> {
  await callNativeSqlProbe<{ ok: boolean }>({ ...target, mode: 'execute', sql });
}

export function createNativeUiProbe() {
  const checks: string[] = []; const interactions: string[] = []; let finished = false;
  const started = performance.now();
  function progress(stage: string, label: string) {
    if (!finished) document.title = `STARGAZER_NATIVE_IPC_PROGRESS:${JSON.stringify({ stage, label, elapsed_ms: Math.round(performance.now() - started), checks: [...checks] })}`;
  }
  function finish(ok: boolean, error = '', details: Record<string, unknown> = {}) {
    if (finished) return;
    // 結果全体は専用assetへのPOSTで送る。タイトルは進捗と受信失敗の通知に限定する。
    finished = true; const endpoint = document.querySelector<HTMLMetaElement>('meta[name="stargazer-native-report"]')?.content;
    function reportFailure(reason: unknown) { document.title = `STARGAZER_NATIVE_IPC_RESULT:${JSON.stringify({ ok: false, error: `専用Browser結果を送信できません: ${String(reason)}`, checks })}`; }
    if (!endpoint) { reportFailure('専用受信先がありません。'); return; }
    void fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...details, ok, error, checks }) })
      .then(response => { if (!response.ok) throw new Error(`HTTP ${response.status}`); }).catch(reportFailure);
  }
  function waitFor<T>(label: string, read: () => T | undefined): Promise<T> {
    return new Promise((resolve, reject) => {
      const observer = new MutationObserver(poll);
      const timeout = window.setTimeout(() => {
        observer.disconnect(); const navigation = Array.from(document.querySelectorAll<HTMLButtonElement>('nav button')).map(button => ({ label: buttonLabel(button), disabled: button.disabled, current: button.getAttribute('aria-current') }));
        reject(new Error(`${label}: DOM更新が完了しません。操作=${JSON.stringify(interactions)} nav=${JSON.stringify(navigation)} ${document.body.innerText.slice(-3500)}`));
      }, 10000);
      function poll() {
        try {
          const value = read(); if (value === undefined) return;
          observer.disconnect(); window.clearTimeout(timeout); resolve(value);
        } catch (error) { observer.disconnect(); window.clearTimeout(timeout); reject(error); }
      }
      observer.observe(document, { childList: true, subtree: true, attributes: true, characterData: true }); poll();
    });
  }
  async function clickWhere(label: string, read: () => HTMLButtonElement | undefined) {
    // 更新直後のmicrotaskではなく、Browserの描画frameを通してから現在DOMを操作する。
    await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    const button = await waitFor(label, () => { const candidate = read(); return candidate && visible(candidate) && !candidate.disabled ? candidate : undefined; });
    interactions.push(`操作:${label}`); button.click();
  }
  async function click(label: string, scope: ParentNode = document) { await clickWhere(label, () => findButton(label, scope)); }
  async function check(name: string, action: () => Promise<void>) { progress('check-start', name); await action(); checks.push(name); progress('check-complete', name); }
  window.addEventListener('error', event => finish(false, event.error instanceof Error ? event.error.stack ?? event.error.message : event.message));
  window.addEventListener('unhandledrejection', event => finish(false, String(event.reason)));
  document.addEventListener('click', event => { const button = event.target instanceof Element ? event.target.closest<HTMLButtonElement>('button') : null; if (button) interactions.push(`DOM click:${buttonLabel(button)}`); }, true);
  progress('probe-ready', 'Browser側の検証helper初期化');
  return { checks, finish, waitFor, click, clickWhere, check, progress };
}
