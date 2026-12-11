import { useEffect, useLayoutEffect, useRef, useState } from 'react';

export function useDesktopSort({ items, revision, enabled, scope, save, onError, onLongPress }) {
  const grid = useRef(null);
  const nodes = useRef(new Map());
  const active = useRef(null);
  const previous = useRef(new Map());
  const suppressed = useRef(false);
  const [preview, setPreview] = useState(null);
  const [drag, setDrag] = useState(null);
  const [pending, setPending] = useState(false);
  const ids = preview || items.map((item) => item.key);

  function cancel() {
    clearTimeout(active.current?.holdTimer);
    if (active.current?.moved) suppressed.current = true;
    active.current = null;
    setDrag(null);
    setPreview(null);
  }
  useEffect(cancel, [revision, scope, enabled]);
  useEffect(() => {
    window.addEventListener('blur', cancel);
    window.addEventListener('resize', cancel);
    const escape = (event) => { if (event.key === 'Escape') cancel(); };
    window.addEventListener('keydown', escape);
    return () => { window.removeEventListener('blur', cancel); window.removeEventListener('resize', cancel); window.removeEventListener('keydown', escape); };
  }, []);

  useLayoutEffect(() => {
    const next = new Map();
    for (const [key, node] of nodes.current) {
      const now = { x: node.offsetLeft, y: node.offsetTop };
      const old = previous.current.get(key);
      if (old && key !== drag?.item.key && (old.x !== now.x || old.y !== now.y) && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
        node.getAnimations().forEach((animation) => animation.cancel());
        node.animate([{ transform: `translate(${old.x - now.x}px, ${old.y - now.y}px)` }, { transform: 'translate(0,0)' }], { duration: 180, easing: 'ease-out' });
      }
      next.set(key, now);
    }
    previous.current = next;
  }, [ids.join(','), drag?.item.key]);

  function update(x, y) {
    const current = active.current;
    if (!current || !grid.current) return;
    current.x = x; current.y = y;
    if (current.longPressed) return;
    if (!current.moved && Math.hypot(x - current.startX, y - current.startY) < 8) return;
    clearTimeout(current.holdTimer);
    current.moved = true;
    if (!current.canDrag) return;
    suppressed.current = true;
    const bounds = grid.current.getBoundingClientRect();
    const inside = x >= bounds.left && x <= bounds.right && y >= bounds.top && y <= bounds.bottom && y >= 0 && y <= innerHeight;
    current.inside = inside;
    let folder = null;
    if (inside) {
      const slots = [...nodes.current.entries()].map(([key, node]) => ({ key, x: bounds.left + node.offsetLeft, y: bounds.top + node.offsetTop, w: node.offsetWidth, h: node.offsetHeight }))
        .sort((a, b) => a.y - b.y || a.x - b.x);
      if (current.item.type === 'contact') {
        const hit = slots.find((slot) => {
          const item = items.find((entry) => entry.key === slot.key);
          return item?.type === 'folder' && Math.abs(x - (slot.x + slot.w / 2)) <= 36 && y >= slot.y + 4 && y <= slot.y + 76;
        });
        if (hit) folder = items.find((item) => item.key === hit.key);
      }
      if (!folder && slots.length) {
        let index = 0, distance = Infinity;
        slots.forEach((slot, i) => {
          const value = Math.hypot(x - slot.x - slot.w / 2, y - slot.y - slot.h / 2);
          if (value < distance) { distance = value; index = i; }
        });
        const nearest = slots[index];
        const approachingFolder = current.item.type === 'contact'
          && items.some((item) => item.key === nearest.key && item.type === 'folder')
          && y >= nearest.y && y <= nearest.y + 76;
        // Keep a folder still while the pointer approaches its icon. Its label
        // remains a sorting target, so contacts can also be ordered beside it.
        if (!approachingFolder) {
          const order = current.original.filter((key) => key !== current.item.key);
          order.splice(index, 0, current.item.key);
          current.order = order;
          setPreview(order);
        }
      }
    }
    current.folder = folder;
    setDrag({ item: current.item, x: x - current.offsetX, y: y - current.offsetY, width: current.width, folder });
  }

  // Continue scrolling while holding the pointer near the viewport edge.
  useEffect(() => {
    if (!drag) return;
    let frame;
    function tick() {
      const current = active.current;
      if (!current?.moved) return;
      const amount = current.y < 80 ? -10 : current.y > innerHeight - 64 ? 10 : 0;
      if (amount) { window.scrollBy(0, amount); update(current.x, current.y); }
      frame = requestAnimationFrame(tick);
    }
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [Boolean(drag)]);

  async function end(event) {
    const current = active.current;
    if (!current || current.pointerId !== event.pointerId) return;
    clearTimeout(current.holdTimer);
    if (current.longPressed) {
      active.current = null;
      setTimeout(() => onLongPress(current.item, { left: current.startX, top: current.startY }), 0);
      return;
    }
    update(event.clientX, event.clientY);
    active.current = null;
    setDrag(null);
    if (!current.canDrag || !current.moved || !current.inside || (!current.folder && current.order.join(',') === current.original.join(','))) { setPreview(null); return; }
    setPending(true);
    try { await save(current.folder ? { contact: current.item, folder: current.folder } : { order: current.order }); }
    catch (error) { onError(error); }
    finally { setPending(false); setPreview(null); }
  }
  return { grid, nodes, drag, pending, ids,
    clickAllowed(event) { if (event.detail === 0) return true; if (!suppressed.current) return true; suppressed.current = false; return false; },
    handlers: (item) => ({
      onPointerDown(event) {
        suppressed.current = false;
        if (pending || !event.isPrimary || event.button !== 0 || active.current) return;
        const rect = event.currentTarget.getBoundingClientRect();
        const original = items.map((entry) => entry.key);
        active.current = { item, pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, x: event.clientX, y: event.clientY,
          offsetX: event.clientX - rect.left, offsetY: event.clientY - rect.top, width: rect.width, moved: false, original, order: original };
        const current = active.current;
        current.canDrag = enabled;
        if (event.pointerType === 'touch') current.holdTimer = setTimeout(() => {
          if (active.current !== current || current.moved) return;
          suppressed.current = true;
          current.longPressed = true;
        }, 550);
        event.currentTarget.setPointerCapture(event.pointerId);
      },
      onPointerMove(event) { if (event.pointerId === active.current?.pointerId) update(event.clientX, event.clientY); },
      onPointerUp: end,
      onPointerCancel: cancel,
      onLostPointerCapture() { if (active.current) cancel(); },
      onDragStart: (event) => event.preventDefault(),
    }),
  };
}
