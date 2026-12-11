import { useEffect, useRef } from 'react';

/**
 * Runs an async fetch once per component instance (guards against React StrictMode
 * double-invoking effects). If a primitive dependency (e.g. a route id) changes while
 * the instance stays mounted, the fetch runs again so the page never shows stale data.
 * Non-primitive dependencies (such as the current user object, or null) are ignored for re-runs, so a
 * background revalidation of the user does not trigger a duplicate request.
 */
export function useFetchOnce(
  fetchFn: () => Promise<void>,
  deps: React.DependencyList = []
) {
  const lastKey = useRef<string | null>(null);
  const fetchRef = useRef(fetchFn);
  fetchRef.current = fetchFn;

  const key = JSON.stringify(
    deps.map((d) => (['string', 'number', 'boolean'].includes(typeof d) ? d : '__non_primitive__'))
  );

  useEffect(() => {
    if (lastKey.current === key) return;
    lastKey.current = key;
    void fetchRef.current();
  }, [key]);
}
