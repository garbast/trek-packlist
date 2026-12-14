import { useEffect, useRef, useState } from 'preact/hooks';

async function readSession(key: string): Promise<unknown> {
  try {
    return await trek.session.get(key);
  } catch {
    return undefined;
  }
}

function writeSession(key: string, value: unknown): void {
  try {
    void Promise.resolve(trek.session.set(key, value)).catch(() => {});
  } catch {
    // the session store is a convenience only
  }
}

/**
 * The collapsed categories of one closet or list, kept in the host session under `key`
 * so they survive navigation and reloads. A click before the store answered wins.
 */
export function useCollapsed(key: string | null): [ReadonlySet<string>, (id: string, collapsed: boolean) => void] {
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const touched = useRef(false);

  useEffect(() => {
    touched.current = false;
    setCollapsed(new Set());
    if (key === null) return;
    let alive = true;
    void readSession(key).then((value) => {
      if (!alive || touched.current || !Array.isArray(value)) return;
      setCollapsed(new Set(value.filter((id): id is string => typeof id === 'string')));
    });
    return () => {
      alive = false;
    };
  }, [key]);

  const change = (id: string, collapse: boolean) => {
    touched.current = true;
    const next = new Set(collapsed);
    if (collapse) next.add(id);
    else next.delete(id);
    setCollapsed(next);
    if (key !== null) writeSession(key, [...next]);
  };

  return [collapsed, change];
}
