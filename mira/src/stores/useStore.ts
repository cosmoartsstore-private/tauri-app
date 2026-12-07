import { useCallback, useSyncExternalStore } from 'react';
import type { Store } from './store';

// React コンポーネントから Store<T> を購読するためのフック。
export function useStore<T>(store: Store<T>): T {
  const subscribe = useCallback(
    (onStoreChange: () => void) => store.subscribe(onStoreChange),
    [store],
  );
  const getSnapshot = useCallback(() => store.get(), [store]);
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
