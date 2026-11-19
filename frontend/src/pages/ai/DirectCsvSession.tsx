import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { useSession } from '../../session/SessionContext';
import { useSelectedBatch } from '../../session/selectedBatch';
import type { DirectSourceCsvResult } from '../../data/directSourceCsv';

type Preview = DirectSourceCsvResult | undefined;
export type TargetDraftFields = Record<string, { candidateId: string; name: string; type: string }>;
export type DirectCsvWorkspace = {
  source: File;
  suppliedTarget?: File;
  context: string;
  logicalName: string;
  physicalName: string;
  fields: TargetDraftFields;
};
const Context = createContext<{ preview: Preview; workspace?: DirectCsvWorkspace; setPreview: (result: Preview, workspace?: DirectCsvWorkspace) => void }>({
  preview: undefined, setPreview: () => {},
});

export function DirectCsvSessionProvider({ children }: { children: ReactNode }) {
  const { session } = useSession();
  const batchId = useSelectedBatch()?.id;
  const [entry, setEntry] = useState<{ session: typeof session; batchId: typeof batchId; preview: Preview; workspace?: DirectCsvWorkspace }>();
  useEffect(() => setEntry(undefined), [session, batchId]);
  const scoped = session?.role === 'admin' && entry && entry.session === session && entry.batchId === batchId
    ? entry : undefined;
  return <Context.Provider value={{
    preview: scoped?.preview,
    workspace: scoped?.workspace,
    setPreview: (next, workspace) => {
      if (session?.role === 'admin') setEntry({ session, batchId, preview: next, workspace });
    },
  }}>{children}</Context.Provider>;
}

export const useDirectCsvSession = () => useContext(Context);
