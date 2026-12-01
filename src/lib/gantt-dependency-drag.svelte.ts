import type { GanttDependency } from '../shared/operations/task/gantt-view.ts';
import type { GanttPoint } from './gantt-dependency.ts';

export class GanttDependencyDrag {
  preview = $state<{ prerequisiteId: string; point: GanttPoint; targetId?: string }>();
  #cancel?: () => void;

  constructor(
    private readonly canConnect: () => boolean,
    private readonly onDrop: (edge: GanttDependency) => void,
  ) {}

  reset() {
    this.#cancel?.();
  }

  monitor = (body: HTMLElement) => {
    const desktop = matchMedia('(min-width: 761px) and (any-pointer: fine)');
    const listeners = new AbortController();
    const options = { signal: listeners.signal };
    let active: { pointerId: number; prerequisiteId: string; clientX: number; clientY: number } | undefined;

    const cancel = () => {
      if (!active) return;
      const { pointerId } = active;
      active = undefined;
      this.#cancel = undefined;
      this.preview = undefined;
      if (body.hasPointerCapture(pointerId)) body.releasePointerCapture(pointerId);
    };

    const refresh = () => {
      if (!active) return;
      if (!desktop.matches || !this.canConnect()) return cancel();
      const { prerequisiteId, clientX, clientY } = active;
      // Pointer capture 中も、実際にポインターの下にあるタスクを採る。
      const target = document.elementFromPoint(clientX, clientY)?.closest<HTMLElement>('[data-gantt-task]');
      const targetId = target && body.contains(target) ? target.dataset.ganttTask : undefined;
      const bounds = body.getBoundingClientRect();
      this.preview = {
        prerequisiteId,
        point: { x: clientX - bounds.left, y: clientY - bounds.top },
        targetId: targetId === prerequisiteId ? undefined : targetId,
      };
    };

    const move = (event: PointerEvent) => {
      if (active?.pointerId !== event.pointerId) return;
      active.clientX = event.clientX;
      active.clientY = event.clientY;
      refresh();
    };

    body.addEventListener(
      'pointerdown',
      (event) => {
        if (active || event.button !== 0 || !event.isPrimary || event.pointerType === 'touch') return;
        if (!desktop.matches || !this.canConnect() || !(event.target instanceof Element)) return;
        const prerequisiteId = event.target.closest<HTMLElement>('[data-gantt-connect]')?.dataset.ganttConnect;
        if (!prerequisiteId) return;
        event.preventDefault();
        const { pointerId, clientX, clientY } = event;
        body.setPointerCapture(pointerId);
        active = { pointerId, prerequisiteId, clientX, clientY };
        this.#cancel = cancel;
        refresh();
      },
      options,
    );
    body.addEventListener('pointermove', move, options);
    body.addEventListener(
      'pointerup',
      (event) => {
        if (active?.pointerId !== event.pointerId) return;
        move(event);
        const preview = this.preview;
        cancel();
        if (preview?.targetId) {
          this.onDrop({ prerequisite_task_id: preview.prerequisiteId, task_id: preview.targetId });
        }
      },
      options,
    );
    const lost = (event: PointerEvent) => {
      if (active?.pointerId === event.pointerId) cancel();
    };
    body.addEventListener('pointercancel', lost, options);
    body.addEventListener('lostpointercapture', lost, options);
    desktop.addEventListener('change', cancel, options);
    window.addEventListener('scroll', refresh, { ...options, capture: true, passive: true });
    window.addEventListener('blur', cancel, options);
    return () => {
      listeners.abort();
      cancel();
    };
  };
}
