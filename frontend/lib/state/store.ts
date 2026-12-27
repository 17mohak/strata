import { useSyncExternalStore } from "react";

/** A very small store: one immutable object, listeners, and a selector hook. */
export class Store<T extends object> {
  private value: T;
  private listeners = new Set<() => void>();
  constructor(initial: T) {
    this.value = initial;
  }
  get = () => this.value;
  set(patch: Partial<T> | ((s: T) => Partial<T>)) {
    const p = typeof patch === "function" ? patch(this.value) : patch;
    this.value = { ...this.value, ...p };
    for (const l of this.listeners) l();
  }
  subscribe = (l: () => void) => {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  };
}

/** Select primitives or stable references; a selector that builds a new object each call would loop. */
export function useStore<T extends object, U>(store: Store<T>, select: (s: T) => U): U {
  return useSyncExternalStore(store.subscribe, () => select(store.get()), () => select(store.get()));
}
