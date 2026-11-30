/** Display-only request sharing. Never use this reader for an execution decision. */
export function createMappingDisplayReader({ readCurrent, readRelease, isActive, ttlMs = 4000, discoveryMs = 30000, now = Date.now }) {
  const status = new Map();
  const discovered = new Map();
  const currentFlights = new Map();
  const keyOf = (...parts) => JSON.stringify(parts);

  function read(batchId, releaseId, fileId) {
    const key = keyOf(batchId, releaseId, fileId);
    const previous = status.get(key);
    if (previous && (previous.pending || now() - previous.at < ttlMs)) return previous.promise;
    const entry = { pending: true, at: 0, promise: undefined };
    entry.promise = Promise.resolve().then(() => readRelease(batchId, releaseId, fileId)).then(value => {
      entry.at = now();
      entry.pending = false;
      return value;
    }, error => {
      if (status.get(key) === entry) status.delete(key);
      throw error;
    });
    status.set(key, entry);
    // Keep the cache bounded without evicting pending requests.
    for (const [oldKey, old] of status) {
      if (status.size <= 128) break;
      if (!old.pending && oldKey !== key) status.delete(oldKey);
    }
    return entry.promise;
  }

  async function current(batchId, targetVersion, fileId) {
    const key = keyOf(batchId, targetVersion, fileId);
    const known = discovered.get(key);
    if (known && now() - known.at < discoveryMs) {
      try {
        const value = await read(batchId, known.releaseId, fileId);
        if (!isActive(value) && discovered.get(key) === known) discovered.delete(key);
        return value;
      } catch (error) {
        if (discovered.get(key) === known) discovered.delete(key);
        throw error;
      }
    }
    if (currentFlights.has(key)) return currentFlights.get(key);
    discovered.delete(key);
    const pending = Promise.resolve().then(() => readCurrent(batchId, targetVersion, fileId)).then(value => {
      if (value && isActive(value)) {
        discovered.set(key, { releaseId: value.releaseId, at: now() });
        if (discovered.size > 128) discovered.delete(discovered.keys().next().value);
      }
      return value;
    }).finally(() => currentFlights.delete(key));
    currentFlights.set(key, pending);
    return pending;
  }

  return { read, current };
}
