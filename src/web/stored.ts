import { useState } from "react";

/** State that is still there the next time Studio opens. */
export function useStored<T>(key: string, initial: T): [T, (value: T) => void] {
  const [value, setValue] = useState<T>(() => {
    try {
      return JSON.parse(localStorage.getItem(key) ?? "") as T;
    } catch {
      return initial;
    }
  });
  return [value, (next) => {
    setValue(next);
    localStorage.setItem(key, JSON.stringify(next));
  }];
}
