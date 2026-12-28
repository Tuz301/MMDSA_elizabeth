import type { Secrets, Store } from "../src/types";

export function memoryStore(): Store & { all: Map<string, string> } {
  const all = new Map<string, string>();
  return {
    all,
    get: async <T,>(key: string) => (all.has(key) ? (JSON.parse(all.get(key)!) as T) : null),
    list: async <T,>(prefix: string) =>
      [...all].filter(([key]) => key.startsWith(prefix)).map(([, value]) => JSON.parse(value) as T),
    put: async (entries) => {
      for (const [key, value] of Object.entries(entries)) {
        if (value === null) all.delete(key);
        else all.set(key, JSON.stringify(value));
      }
    },
  };
}

export function memorySecrets(): Secrets & { all: Map<string, string> } {
  const all = new Map<string, string>();
  return {
    all,
    get: async (key) => all.get(key) ?? null,
    set: async (key, value) => void (value === null ? all.delete(key) : all.set(key, value)),
  };
}
