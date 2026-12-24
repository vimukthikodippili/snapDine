// Stands in for socket.io-client in tests: lets the test act as the server.
type Listener = (...args: unknown[]) => void;

export function createFakeSocket() {
  const listeners = new Map<string, Set<Listener>>();
  const anyListeners = new Set<Listener>();
  const fire = (event: string, ...args: unknown[]) =>
    listeners.get(event)?.forEach((listener) => listener(...args));
  return {
    auth: {} as Record<string, unknown>,
    on(event: string, listener: Listener) {
      listeners.set(event, (listeners.get(event) ?? new Set()).add(listener));
      return this;
    },
    onAny(listener: Listener) {
      anyListeners.add(listener);
      return this;
    },
    removeAllListeners() {
      listeners.clear();
      anyListeners.clear();
      return this;
    },
    connect() {
      fire("connect");
      return this;
    },
    disconnect() {
      fire("disconnect");
      return this;
    },
    /** Simulates the server pushing an event to this client. */
    serverEmit(event: string, payload: unknown) {
      anyListeners.forEach((listener) => listener(event, payload));
    },
    fire,
  };
}

export type FakeSocket = ReturnType<typeof createFakeSocket>;
