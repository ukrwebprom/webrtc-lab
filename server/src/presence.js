// Live sockets remain separate from grace-period presence: calls must only
// target a currently connected, authorized socket.
export function createPresence(users, changed, delay = 60000) {
  const pending = new Map();
  const connected = (id) => [...users.values()].some((user) => user.userId === id);
  function cancel(id) {
    clearTimeout(pending.get(id));
    pending.delete(id);
  }
  return {
    online: (id) => connected(id) || pending.has(id),
    connect(id) { cancel(id); changed(); },
    disconnect(id) {
      if (!connected(id) && !pending.has(id)) {
        const timer = setTimeout(() => {
          pending.delete(id);
          changed();
        }, delay);
        timer.unref?.();
        pending.set(id, timer);
      }
      changed();
    },
    dispose() { for (const id of pending.keys()) cancel(id); },
  };
}
