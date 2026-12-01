import { SvelteMap } from 'svelte/reactivity';
import type { GanttDates } from '../shared/gantt.ts';
import { ganttBarChange, ganttDragDays, type GanttBarDragMode, type GanttBarPeriod } from './gantt-bar-dates.ts';

export type GanttBarTarget = { id: string; kind: 'epic' | 'story' | 'task'; title: string };
type Bar = { target: GanttBarTarget; period: GanttBarPeriod; before: GanttDates; enabled: boolean };
type Preview = { phase: 'dragging' | 'saving'; period: GanttBarPeriod; tipLeft: number; tipTop: number };
type Options = {
  timeline: () => HTMLElement | undefined;
  scroller: () => HTMLElement | undefined;
  days: () => number;
  onDrop: (target: GanttBarTarget, dates: Partial<GanttDates>, expected: Partial<GanttDates>) => void;
};

export class GanttBarDrag {
  readonly #options: Options;
  readonly #bars = new WeakMap<HTMLElement, () => Bar>();
  readonly #previews = new SvelteMap<string, Preview>();
  #cancel: (() => void) | undefined;
  #activeId = $state<string>();
  #pendingId = $state<string>();

  constructor(options: Options) {
    this.#options = options;
  }

  get tip() {
    const id = this.#activeId ?? this.#pendingId;
    return id === undefined ? undefined : this.previewOf(id);
  }

  previewOf(id: string) {
    return this.#previews.get(id);
  }

  register(node: HTMLElement, bar: () => Bar) {
    this.#bars.set(node, bar);
    return () => this.#bars.delete(node);
  }

  // 行ごとにポインターを監視せず、時間軸の本体でまとめて受ける。
  monitor = (body: HTMLElement) => {
    const narrow = matchMedia('(max-width: 760px)');
    const listeners = new AbortController();
    const options = { signal: listeners.signal };
    let drag: {
      pointer: number;
      x: number;
      lastClientX: number;
      node: HTMLElement;
      mode: GanttBarDragMode;
      bar: Bar;
      read: () => Bar;
    } | null = null;

    const cancel = () => {
      if (drag === null) return;
      const { pointer, bar } = drag;
      drag = null;
      this.#cancel = undefined;
      this.#activeId = undefined;
      this.#previews.delete(bar.target.id);
      if (body.hasPointerCapture(pointer)) body.releasePointerCapture(pointer);
    };

    const position = (clientX: number) => {
      const axis = this.#options.timeline()?.getBoundingClientRect();
      if (!axis || axis.width === 0) return null;
      return {
        x: Math.max(0, Math.min(clientX - axis.left, axis.width)),
        dayWidth: axis.width / this.#options.days(),
      };
    };
    const update = (source: NonNullable<typeof drag>) => {
      const point = position(source.lastClientX);
      const scroller = this.#options.scroller();
      if (narrow.matches || !source.read().enabled || !point || !scroller) return cancel();
      const { period, before, target } = source.bar;
      const change = ganttBarChange(period, before, source.mode, ganttDragDays(point.x - source.x, point.dayWidth));
      const bounds = scroller.getBoundingClientRect();
      this.#previews.set(target.id, {
        phase: 'dragging',
        period: change?.period ?? period,
        tipLeft: bounds.left + bounds.width / 2,
        tipTop: source.node.getBoundingClientRect().top,
      });
      return change;
    };

    const updatePointer = (event: PointerEvent) => {
      if (drag === null || event.pointerId !== drag.pointer) return;
      drag.lastClientX = event.clientX;
      return update(drag);
    };
    window.addEventListener(
      'scroll',
      () => {
        if (drag !== null) update(drag);
      },
      { ...options, capture: true, passive: true },
    );

    body.addEventListener(
      'pointerdown',
      (event) => {
        if (event.button !== 0 || !event.isPrimary || narrow.matches || drag !== null) return;
        const element = event.target instanceof Element ? event.target : null;
        if (element?.closest('[data-gantt-connect]')) return;
        const node = element?.closest<HTMLElement>('[data-gantt-bar]');
        const read = node && this.#bars.get(node);
        const bar = read?.();
        const point = position(event.clientX);
        if (!node || !read || !bar?.enabled || !point) return;
        const edge = element?.closest<HTMLElement>('[data-gantt-edge]')?.dataset.ganttEdge;
        const mode = edge === 'start' || edge === 'end' ? edge : 'move';
        if (mode === 'move' && bar.period.start.on > bar.period.end.on) return;
        event.preventDefault();
        body.setPointerCapture(event.pointerId);
        drag = { pointer: event.pointerId, x: point.x, lastClientX: event.clientX, node, mode, bar, read };
        this.#activeId = bar.target.id;
        this.#cancel = cancel;
        update(drag);
      },
      options,
    );
    body.addEventListener('pointermove', updatePointer, options);
    body.addEventListener(
      'pointerup',
      (event) => {
        if (drag === null || event.pointerId !== drag.pointer) return;
        const target = drag.bar.target;
        const change = updatePointer(event);
        const preview = this.previewOf(target.id);
        cancel();
        if (change && preview) {
          this.#pendingId = target.id;
          this.#previews.set(target.id, { ...preview, phase: 'saving' });
          this.#options.onDrop(target, change.dates, change.expected);
        }
      },
      options,
    );
    const lost = (event: PointerEvent) => {
      if (event.pointerId === drag?.pointer) cancel();
    };
    body.addEventListener('lostpointercapture', lost, options);
    body.addEventListener('pointercancel', lost, options);
    narrow.addEventListener('change', cancel, options);
    return () => {
      cancel();
      listeners.abort();
    };
  };

  clearPending() {
    if (this.#pendingId === undefined) return;
    this.#previews.delete(this.#pendingId);
    this.#pendingId = undefined;
  }

  reset() {
    this.#cancel?.();
  }
}
