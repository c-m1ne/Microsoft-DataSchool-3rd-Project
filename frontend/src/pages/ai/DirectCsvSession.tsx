import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { useSession } from '../../session/SessionContext';
import { useSelectedBatch } from '../../session/selectedBatch';
import type { DirectSourceCsvResult } from '../../data/directSourceCsv';

type Preview = DirectSourceCsvResult | undefined;
const Context = createContext<{ preview: Preview; setPreview: (result: Preview) => void }>({
  preview: undefined, setPreview: () => {},
});

export function DirectCsvSessionProvider({ children }: { children: ReactNode }) {
  const { session } = useSession();
  const batchId = useSelectedBatch()?.id;
  const [entry, setEntry] = useState<{ session: typeof session; batchId: typeof batchId; preview: Preview }>();
  useEffect(() => setEntry(undefined), [session, batchId]);
  const preview = session?.role === 'admin' && entry && entry.session === session && entry.batchId === batchId
    ? entry.preview : undefined;
  return <Context.Provider value={{
    preview,
    setPreview: next => {
      if (session?.role === 'admin') setEntry({ session, batchId, preview: next });
    },
  }}>{children}</Context.Provider>;
}

export const useDirectCsvSession = () => useContext(Context);
