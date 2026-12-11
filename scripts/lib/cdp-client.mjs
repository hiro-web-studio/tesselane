const timeoutMs = 10_000;

export function createCdpClient(socketUrl) {
  const socket = new WebSocket(socketUrl);
  const pending = new Map();
  const listeners = new Map();
  const { promise: opened, resolve: resolveOpen, reject: rejectOpen } = Promise.withResolvers();
  let nextId = 1;
  let failure;

  const opening = setTimeout(() => fail(new Error("CDP connection timed out")), timeoutMs);
  function fail(error) {
    if (failure) return;
    failure = error;
    clearTimeout(opening);
    rejectOpen(error);
    for (const { timer, reject } of pending.values()) {
      clearTimeout(timer);
      reject(error);
    }
    pending.clear();
    listeners.clear();
  }

  socket.addEventListener("open", () => {
    clearTimeout(opening);
    resolveOpen();
  }, { once: true });
  socket.addEventListener("error", () => fail(new Error("CDP WebSocket error")), { once: true });
  socket.addEventListener("close", ({ code }) => fail(new Error(`CDP WebSocket closed (${code})`)), { once: true });
  socket.addEventListener("message", ({ data }) => {
    const message = JSON.parse(String(data));
    if (!message.id) {
      for (const listener of listeners.get(message.method) ?? []) listener(message.params);
      return;
    }
    const request = pending.get(message.id);
    if (!request) return;
    pending.delete(message.id);
    clearTimeout(request.timer);
    if (message.error) request.reject(new Error(message.error.message));
    else request.resolve(message.result);
  });

  return {
    opened,
    send(method, params = {}) {
      if (failure) return Promise.reject(failure);
      const id = nextId++;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => fail(new Error(`CDP command timed out: ${method}`)), timeoutMs);
        pending.set(id, { resolve, reject, timer });
        try {
          socket.send(JSON.stringify({ id, method, params }));
        } catch (error) {
          fail(error);
        }
      });
    },
    on(method, listener) {
      const callbacks = listeners.get(method) ?? [];
      callbacks.push(listener);
      listeners.set(method, callbacks);
    },
    close() {
      fail(new Error("CDP connection closed by test"));
      socket.close();
    },
  };
}
