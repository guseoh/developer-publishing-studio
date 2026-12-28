import { useCallback, useState } from "react";

type Next<T> = T | ((value: T) => T);

/** State that is still there the next time Studio opens. */
export function useStored<T>(key: string, initial: T): [T, (value: Next<T>) => void] {
  const [value, setValue] = useState<T>(() => {
    try {
      return JSON.parse(localStorage.getItem(key) ?? "") as T;
    } catch {
      return initial;
    }
  });
  const store = useCallback((next: Next<T>) => setValue((old) => {
    const result = typeof next === "function" ? (next as (value: T) => T)(old) : next;
    localStorage.setItem(key, JSON.stringify(result));
    return result;
  }), [key]);
  return [value, store];
}
