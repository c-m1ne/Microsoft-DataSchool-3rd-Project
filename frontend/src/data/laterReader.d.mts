export declare function createLaterReader(options?: { ttlMs?: number; waitMs?: number }): <T>(key: string, load: () => Promise<T>) => Promise<T | undefined>;
