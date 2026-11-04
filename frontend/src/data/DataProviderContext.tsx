// 2026-11-04(수) [화면에서 데이터 제공자를 바꿔 끼울 필요]로 데이터 제공자 컨텍스트 추가
import { createContext, useContext, type ReactNode } from 'react';
import { emptyProvider, type DataProvider } from './DataProvider';

const Ctx = createContext<DataProvider>(emptyProvider);

export function DataProviderRoot({ provider = emptyProvider, children }: { provider?: DataProvider; children: ReactNode }) {
  return <Ctx.Provider value={provider}>{children}</Ctx.Provider>;
}

export function useDataProvider(): DataProvider {
  return useContext(Ctx);
}
