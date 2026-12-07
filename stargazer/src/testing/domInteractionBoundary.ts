import { vi } from 'vitest';

/** jsdomにないOS入力・layout APIだけを補い、終了時に元のprototypeへ戻す。 */
export function installDomInteractionBoundary(): () => void {
  const methods = ['scrollIntoView', 'hasPointerCapture', 'setPointerCapture', 'releasePointerCapture'] as const;
  const original = methods.map((name) => [name, Object.getOwnPropertyDescriptor(HTMLElement.prototype, name)] as const);
  for (const name of methods) Object.defineProperty(HTMLElement.prototype, name, { configurable: true, value: vi.fn(() => name === 'hasPointerCapture' ? false : undefined) });
  vi.stubGlobal('PointerEvent', MouseEvent);
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => window.setTimeout(() => callback(performance.now()), 0));
  vi.stubGlobal('cancelAnimationFrame', (handle: number) => window.clearTimeout(handle));
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  return () => {
    for (const [name, descriptor] of original) {
      if (descriptor) Object.defineProperty(HTMLElement.prototype, name, descriptor);
      else Reflect.deleteProperty(HTMLElement.prototype, name);
    }
    vi.unstubAllGlobals();
  };
}
