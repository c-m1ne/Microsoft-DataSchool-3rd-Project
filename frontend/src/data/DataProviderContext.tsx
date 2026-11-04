import { createContext, useContext, type ReactNode } from 'react';
import { emptyProvider, type DataProvider } from './DataProvider';

const Ctx = createContext<DataProvider>(emptyProvider);

export function DataProviderRoot({ provider = emptyProvider, children }: { provider?: DataProvider; children: ReactNode }) {
  return <Ctx.Provider value={provider}>{children}</Ctx.Provider>;
}

export function useDataProvider(): DataProvider {
  return useContext(Ctx);
}
