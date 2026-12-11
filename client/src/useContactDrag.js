import { useEffect, useRef, useState } from 'react';
import { CELL_WIDTH, CELL_HEIGHT, GRID_COLUMNS } from '../../shared/contact-grid.js';

export function useContactDrag({ contacts, rows, online, move, onError }) {
  const viewport = useRef(null);
  const active = useRef(null);
  const suppressClick = useRef(false);
  const [drag, setDrag] = useState(null);
  const [saving, setSaving] = useState(null);

  function cancel() {
    if (active.current?.moved) suppressClick.current = true;
    active.current = null;
    setDrag(null);
  }
  useEffect(() => {
    const current = active.current;
    if (!current) return;
    const contact = contacts.find((item) => item.id === current.id);
    if (!online || !contact || contact.column !== current.column || contact.row !== current.row) cancel();
  }, [contacts, online]);
  useEffect(() => {
    window.addEventListener('blur', cancel);
    return () => window.removeEventListener('blur', cancel);
  }, []);

  function update(clientX, clientY) {
    const current = active.current;
    const view = viewport.current;
    if (!current || !view) return;
    current.lastX = clientX;
    current.lastY = clientY;
    const dx = clientX - current.x + view.scrollLeft - current.scrollLeft;
    const dy = clientY - current.y + view.scrollTop - current.scrollTop;
    if (!current.moved && Math.hypot(dx, dy) < 8) return;
    current.moved = true;
    suppressClick.current = true;
    const column = Math.round(current.column + dx / CELL_WIDTH);
    const row = Math.round(current.row + dy / CELL_HEIGHT);
    const bounds = view.getBoundingClientRect();
    const inside = clientX >= bounds.left && clientX < bounds.right && clientY >= bounds.top && clientY < bounds.bottom
      && column >= 0 && column < GRID_COLUMNS && row >= 0 && row < rows;
    const valid = inside && !contacts.some((item) => item.id !== current.id && item.column === column && item.row === row);
    current.drop = { column, row, valid };
    setDrag({ id: current.id, dx, dy, column, row, inside, valid });
  }

  async function end(event) {
    const current = active.current;
    if (!current || event.pointerId !== current.pointerId) return;
    update(event.clientX, event.clientY);
    const drop = current.drop;
    active.current = null;
    setDrag(null);
    if (!current.moved || !drop?.valid || (drop.column === current.column && drop.row === current.row)) return;
    const position = { id: current.id, column: drop.column, row: drop.row };
    setSaving(position);
    try { await move(position); }
    catch (error) { onError(error.message); }
    finally { setSaving(null); }
  }

  return {
    viewport, drag, saving,
    onScroll: () => { const current = active.current; if (current) update(current.lastX, current.lastY); },
    clickAllowed: () => {
      if (!suppressClick.current) return true;
      suppressClick.current = false;
      return false;
    },
    handlers: (contact) => ({
      onPointerDown(event) {
        if (!event.isPrimary || event.button !== 0 || saving || !online || active.current) return;
        suppressClick.current = false;
        active.current = { id: contact.id, column: contact.column, row: contact.row, pointerId: event.pointerId,
          x: event.clientX, y: event.clientY, lastX: event.clientX, lastY: event.clientY,
          scrollLeft: viewport.current.scrollLeft, scrollTop: viewport.current.scrollTop, moved: false };
        event.currentTarget.setPointerCapture(event.pointerId);
      },
      onPointerMove(event) { if (event.pointerId === active.current?.pointerId) update(event.clientX, event.clientY); },
      onPointerUp: end,
      onPointerCancel: cancel,
      onLostPointerCapture: cancel,
      onDragStart: (event) => event.preventDefault(),
      onContextMenu: (event) => event.preventDefault(),
    }),
  };
}
