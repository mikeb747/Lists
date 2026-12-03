import React, { useState, useEffect, useRef } from 'react';
import { usePlanner } from '../context/PlannerContext';
import { TaskCard } from './TaskCard';
import { Task } from '../types';

export const TaskList: React.FC = () => {
  const {
    tasks,
    categories,
    settings,
    updateSettings,
    openTaskDialog,
    reorderTasks,
    searchQuery,
    setSearchQuery,
    searchAllTabs,
    addTask,
  } = usePlanner();
  const listRef = useRef<HTMLElement>(null);
  const tasksContainerRef = useRef<HTMLDivElement>(null);
  const pointerIdRef = useRef<number | null>(null);
  const draggingTaskIdRef = useRef<string | null>(null);
  const dragOrderRef = useRef<Task[]>([]);
  const initialDragOrderRef = useRef<Task[]>([]);
  const pointerYRef = useRef(0);
  const ghostRef = useRef<HTMLElement | null>(null);
  const grabOffsetXRef = useRef(0);
  const grabOffsetYRef = useRef(0);
  const autoScrollFrameRef = useRef<number | null>(null);
  const pointerMoveListenerRef = useRef<((event: PointerEvent) => void) | null>(null);
  const pointerEndListenerRef = useRef<((event: PointerEvent) => void) | null>(null);
  const preventScrollListenerRef = useRef<((event: Event) => void) | null>(null);
  const pendingDragStartRef = useRef<{ pointerId: number; x: number; y: number } | null>(null);
  const dragActivationTimerRef = useRef<number | null>(null);
  const pendingDragMoveListenerRef = useRef<((event: PointerEvent) => void) | null>(null);
  const tabSwipeStartRef = useRef<{ pointerId: number; x: number; y: number; time: number } | null>(
    null
  );
  const [draggingTaskId, setDraggingTaskId] = useState<string | null>(null);
  const [dragOrder, setDragOrder] = useState<Task[]>([]);
  const [isFullPage, setIsFullPage] = useState(false);

  const getTodayISO = () => {
    const now = new Date();
    const offset = now.getTimezoneOffset();
    return new Date(now.getTime() - offset * 60000).toISOString().slice(0, 10);
  };

  const addDaysISO = (days: number) => {
    const now = new Date(`${getTodayISO()}T00:00:00`);
    now.setDate(now.getDate() + days);
    const offset = now.getTimezoneOffset();
    return new Date(now.getTime() - offset * 60000).toISOString().slice(0, 10);
  };

  const isTabCompact = Boolean(settings.compactTabs?.[settings.activeTab]);

  const isTabHiddenFromTasks = (catId?: string) => {
    if (!catId) return false;
    return Boolean(settings.hiddenFromTasksTabs?.[catId]);
  };

  // Filter tasks based on activeTab, searchQuery, hideCompleted, and sortMode
  let filtered: Task[] = [...tasks];
  const { activeTab, sortMode, hideCompleted } = settings;
  const trimmedQuery = searchQuery.trim().toLowerCase();
  const categoryNameById = new Map(categories.map((c) => [c.id, c.name.toLowerCase()]));

  if (trimmedQuery && searchAllTabs) {
    filtered = filtered.filter((t) => {
      if (t.isSubheading) return false;
      if (activeTab !== 'archive' && hideCompleted && t.completed) return false;
      const matchesName = t.name.toLowerCase().includes(trimmedQuery);
      const matchesSubtask = (t.subtasks || []).some((s) =>
        s.title.toLowerCase().includes(trimmedQuery)
      );
      const matchesCategory = t.categoryId
        ? (categoryNameById.get(t.categoryId) || '').includes(trimmedQuery)
        : false;
      return matchesName || matchesSubtask || matchesCategory;
    });
  } else if (activeTab === 'archive') {
    filtered = filtered.filter((t) => t.completed && !t.isSubheading);
  } else {
    if (activeTab === 'all') {
      filtered = filtered.filter((t) => {
        if (t.isSubheading) return false;
        if (t.categoryId && isTabHiddenFromTasks(t.categoryId)) return false;
        return true;
      });
    } else {
      filtered = filtered.filter((t) => t.categoryId === activeTab);
    }

    if (hideCompleted) {
      filtered = filtered.filter((t) => t.isSubheading || !t.completed);
    }
  }

  if (trimmedQuery && !searchAllTabs) {
    filtered = filtered.filter((t) => {
      if (t.isSubheading) return false;
      const matchesName = t.name.toLowerCase().includes(trimmedQuery);
      const matchesSubtask = (t.subtasks || []).some((s) =>
        s.title.toLowerCase().includes(trimmedQuery)
      );
      return matchesName || matchesSubtask;
    });
  }

  // Sort mode specific filters
  if (sortMode === 'today') {
    const today = getTodayISO();
    filtered = filtered.filter((t) => !t.isSubheading && t.dueDate === today);
  } else if (sortMode === 'tomorrow') {
    const tomorrow = addDaysISO(1);
    filtered = filtered.filter((t) => !t.isSubheading && t.dueDate === tomorrow);
  } else if (sortMode === 'due7') {
    const start = getTodayISO();
    const end = addDaysISO(7);
    filtered = filtered.filter(
      (t) => !t.isSubheading && t.dueDate && t.dueDate >= start && t.dueDate <= end
    );
  } else if (sortMode === 'quickWins') {
    filtered = filtered.filter(
      (t) => !t.isSubheading && Number(t.importance) >= 4 && Number(t.estimatedTime) <= 120
    );
  }

  // Sorting
  const byManual = (a: Task, b: Task) => (a.sortPosition ?? 0) - (b.sortPosition ?? 0);

  if (sortMode === 'manual') {
    filtered.sort(byManual);
  } else if (sortMode === 'today' || sortMode === 'tomorrow' || sortMode === 'importance') {
    filtered.sort((a, b) =>
      b.isSubheading ? -1 : a.isSubheading ? 1 : b.importance - a.importance || byManual(a, b)
    );
  } else if (sortMode === 'time') {
    filtered.sort((a, b) =>
      b.isSubheading ? -1 : a.isSubheading ? 1 : a.estimatedTime - b.estimatedTime || byManual(a, b)
    );
  } else if (sortMode === 'quickWins') {
    filtered.sort(
      (a, b) =>
        b.importance - a.importance ||
        a.estimatedTime - b.estimatedTime ||
        byManual(a, b)
    );
  } else if (sortMode === 'due7') {
    filtered.sort((a, b) => String(a.dueDate).localeCompare(String(b.dueDate)) || byManual(a, b));
  }

  const placeDraggedTask = (pointerY: number) => {
    const draggedId = draggingTaskIdRef.current;
    const list = listRef.current;
    if (!draggedId || !list) return;

    const currentOrder = dragOrderRef.current;
    const remaining = currentOrder.filter((task) => task.id !== draggedId);
    let insertionIndex = remaining.length;
    const wrappers = Array.from(list.querySelectorAll<HTMLElement>('.task-item-wrapper'));
    for (let i = 0; i < remaining.length; i++) {
      const wrapper = wrappers.find((candidate) => candidate.dataset.id === remaining[i].id);
      if (wrapper && pointerY < wrapper.getBoundingClientRect().top + wrapper.offsetHeight / 2) {
        insertionIndex = i;
        break;
      }
    }

    const draggedTask = currentOrder.find((task) => task.id === draggedId);
    if (!draggedTask) return;
    remaining.splice(insertionIndex, 0, draggedTask);
    if (remaining.some((task, index) => task.id !== currentOrder[index]?.id)) {
      dragOrderRef.current = remaining;
      setDragOrder(remaining);
    }
  };

  const finishTaskDrag = (pointerId: number) => {
    if (pointerIdRef.current !== pointerId) return;
    pointerIdRef.current = null;
    draggingTaskIdRef.current = null;
    if (pointerMoveListenerRef.current) {
      window.removeEventListener('pointermove', pointerMoveListenerRef.current);
      pointerMoveListenerRef.current = null;
    }
    if (pointerEndListenerRef.current) {
      window.removeEventListener('pointerup', pointerEndListenerRef.current);
      window.removeEventListener('pointercancel', pointerEndListenerRef.current);
      pointerEndListenerRef.current = null;
    }
    if (preventScrollListenerRef.current) {
      document.removeEventListener('touchmove', preventScrollListenerRef.current);
      document.removeEventListener('wheel', preventScrollListenerRef.current);
      preventScrollListenerRef.current = null;
    }
    if (autoScrollFrameRef.current !== null) {
      cancelAnimationFrame(autoScrollFrameRef.current);
      autoScrollFrameRef.current = null;
    }

    const finalOrder = dragOrderRef.current;
    const initialOrder = initialDragOrderRef.current;
    const changed = finalOrder.some((task, index) => task.id !== initialOrder[index]?.id);
    document.body.classList.remove('dragging-task-mode');
    ghostRef.current?.remove();
    ghostRef.current = null;
    setDraggingTaskId(null);
    setDragOrder([]);

    if (changed) {
      const visibleIds = new Set(initialOrder.map((task) => task.id));
      let visibleIndex = 0;
      const allTasksByOrder = [...tasks].sort(byManual);
      const reorderedTasks = allTasksByOrder.map((task) =>
        visibleIds.has(task.id) ? finalOrder[visibleIndex++] : task
      );
      void reorderTasks(reorderedTasks);
    }
  };

  const beginTaskDrag = (
    task: Task,
    handle: HTMLButtonElement,
    pointerId: number,
    clientX: number,
    clientY: number
  ) => {
    if (pointerIdRef.current !== pointerId) return;
    draggingTaskIdRef.current = task.id;
    pointerYRef.current = clientY;

    const card = handle.closest('.task-card');
    if (card instanceof HTMLElement) {
      const bounds = card.getBoundingClientRect();
      const ghost = card.cloneNode(true) as HTMLElement;
      ghost.classList.remove('dragging');
      ghost.classList.add('drag-ghost-preview');
      ghost.style.width = `${bounds.width}px`;
      ghost.style.left = `${bounds.left}px`;
      ghost.style.top = `${bounds.top}px`;
      ghostRef.current = ghost;
      grabOffsetXRef.current = clientX - bounds.left;
      grabOffsetYRef.current = clientY - bounds.top;
      document.body.appendChild(ghost);
    }

    const startingOrder = [...filtered];
    dragOrderRef.current = startingOrder;
    initialDragOrderRef.current = startingOrder;
    setDragOrder(startingOrder);
    setDraggingTaskId(task.id);
    document.body.classList.add('dragging-task-mode');

    pointerEndListenerRef.current = (event) => finishTaskDrag(event.pointerId);
    window.addEventListener('pointerup', pointerEndListenerRef.current);
    window.addEventListener('pointercancel', pointerEndListenerRef.current);
    pointerMoveListenerRef.current = (event) => {
      if (pointerIdRef.current !== event.pointerId) return;
      if (event.cancelable) event.preventDefault();
      pointerYRef.current = event.clientY;
      if (ghostRef.current) {
        ghostRef.current.style.left = `${event.clientX - grabOffsetXRef.current}px`;
        ghostRef.current.style.top = `${event.clientY - grabOffsetYRef.current}px`;
      }
      placeDraggedTask(event.clientY);
    };
    window.addEventListener('pointermove', pointerMoveListenerRef.current, { passive: false });
    preventScrollListenerRef.current = (event) => event.preventDefault();
    document.addEventListener('touchmove', preventScrollListenerRef.current, { passive: false });
    document.addEventListener('wheel', preventScrollListenerRef.current, { passive: false });

    const autoScroll = () => {
      if (pointerIdRef.current === null) return;
      const y = pointerYRef.current;
      if (y < 52) window.scrollBy(0, -7);
      else if (y > window.innerHeight - 52) window.scrollBy(0, 7);
      placeDraggedTask(y);
      autoScrollFrameRef.current = requestAnimationFrame(autoScroll);
    };
    autoScrollFrameRef.current = requestAnimationFrame(autoScroll);
  };

  const handleReorderStart = (task: Task, e: React.PointerEvent<HTMLButtonElement>) => {
    if (!isManual || !e.isPrimary || e.button !== 0 || pointerIdRef.current !== null) return;
    e.preventDefault();
    e.stopPropagation();

    const { pointerId, clientX, clientY, currentTarget } = e;
    pointerIdRef.current = pointerId;
    pendingDragStartRef.current = { pointerId, x: clientX, y: clientY };
    currentTarget.setPointerCapture(pointerId);

    pendingDragMoveListenerRef.current = (event) => {
      const pending = pendingDragStartRef.current;
      if (!pending || event.pointerId !== pending.pointerId) return;
      if (Math.hypot(event.clientX - pending.x, event.clientY - pending.y) <= 12) return;
      if (dragActivationTimerRef.current !== null) {
        window.clearTimeout(dragActivationTimerRef.current);
        dragActivationTimerRef.current = null;
      }
      window.removeEventListener('pointermove', pendingDragMoveListenerRef.current!);
      pendingDragMoveListenerRef.current = null;
      pendingDragStartRef.current = null;
      pointerIdRef.current = null;
    };
    window.addEventListener('pointermove', pendingDragMoveListenerRef.current);
    dragActivationTimerRef.current = window.setTimeout(() => {
      dragActivationTimerRef.current = null;
      pendingDragStartRef.current = null;
      if (pendingDragMoveListenerRef.current) {
        window.removeEventListener('pointermove', pendingDragMoveListenerRef.current);
        pendingDragMoveListenerRef.current = null;
      }
      beginTaskDrag(task, currentTarget, pointerId, clientX, clientY);
    }, settings.tabDragHoldMs || 400);
  };

  const handleReorderMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    const pending = pendingDragStartRef.current;
    if (!pending || e.pointerId !== pending.pointerId) return;
    if (Math.hypot(e.clientX - pending.x, e.clientY - pending.y) > 12) {
      if (dragActivationTimerRef.current !== null) {
        window.clearTimeout(dragActivationTimerRef.current);
        dragActivationTimerRef.current = null;
      }
      if (pendingDragMoveListenerRef.current) {
        window.removeEventListener('pointermove', pendingDragMoveListenerRef.current);
        pendingDragMoveListenerRef.current = null;
      }
      pendingDragStartRef.current = null;
      pointerIdRef.current = null;
    }
  };

  const handleReorderEnd = (e: React.PointerEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    if (pendingDragStartRef.current?.pointerId === e.pointerId) {
      if (dragActivationTimerRef.current !== null) {
        window.clearTimeout(dragActivationTimerRef.current);
        dragActivationTimerRef.current = null;
      }
      if (pendingDragMoveListenerRef.current) {
        window.removeEventListener('pointermove', pendingDragMoveListenerRef.current);
        pendingDragMoveListenerRef.current = null;
      }
      pendingDragStartRef.current = null;
      pointerIdRef.current = null;
      return;
    }
    finishTaskDrag(e.pointerId);
  };

  useEffect(
    () => () => {
      if (autoScrollFrameRef.current !== null) {
        cancelAnimationFrame(autoScrollFrameRef.current);
      }
      if (dragActivationTimerRef.current !== null) {
        window.clearTimeout(dragActivationTimerRef.current);
      }
      if (pendingDragMoveListenerRef.current) {
        window.removeEventListener('pointermove', pendingDragMoveListenerRef.current);
      }
      if (pointerMoveListenerRef.current) {
        window.removeEventListener('pointermove', pointerMoveListenerRef.current);
      }
      if (pointerEndListenerRef.current) {
        window.removeEventListener('pointerup', pointerEndListenerRef.current);
        window.removeEventListener('pointercancel', pointerEndListenerRef.current);
      }
      if (preventScrollListenerRef.current) {
        document.removeEventListener('touchmove', preventScrollListenerRef.current);
        document.removeEventListener('wheel', preventScrollListenerRef.current);
      }
      ghostRef.current?.remove();
      document.body.classList.remove('dragging-task-mode');
    },
    []
  );

  // Reactive detection of full page of tasks, measured strictly from the task items container
  // so mounting/unmounting the inline vs. floating "New Task +" button cannot cause a ResizeObserver flicker loop.
  useEffect(() => {
    if (filtered.length === 0) {
      setIsFullPage(false);
      return;
    }

    const INLINE_BUTTON_CLEARANCE_PX = 92;
    const checkOverflow = () => {
      const container = tasksContainerRef.current;
      if (!container) return;
      const rect = container.getBoundingClientRect();
      const tasksBottomInDoc = rect.bottom + window.scrollY;
      const viewHeight = window.innerHeight || document.documentElement.clientHeight;
      const nextIsFullPage = tasksBottomInDoc + INLINE_BUTTON_CLEARANCE_PX > viewHeight;
      setIsFullPage((prev) => (prev === nextIsFullPage ? prev : nextIsFullPage));
    };

    checkOverflow();
    window.addEventListener('resize', checkOverflow);
    const rId = requestAnimationFrame(checkOverflow);

    let ro: ResizeObserver | null = null;
    if (tasksContainerRef.current && typeof ResizeObserver !== 'undefined') {
      try {
        ro = new ResizeObserver(checkOverflow);
        ro.observe(tasksContainerRef.current);
      } catch (_) {}
    }

    return () => {
      window.removeEventListener('resize', checkOverflow);
      cancelAnimationFrame(rId);
      ro?.disconnect();
    };
  }, [filtered.length, isTabCompact, settings.activeTab, settings.sortMode, settings.hideCompleted]);

  const categoryMap = new Map(categories.map((c) => [c.id, c]));
  const visibleTasks = draggingTaskId ? dragOrder : filtered;
  const orderedTabIds = ['all', ...categories.map((c) => c.id), 'archive'];

  const handleMainPointerDown = (e: React.PointerEvent<HTMLElement>) => {
    if (!e.isPrimary || e.button !== 0 || draggingTaskIdRef.current) return;
    const target = e.target as HTMLElement;
    // Let individual task cards handle their own swipe-to-complete / swipe-to-delete gestures
    if (
      target.closest(
        '.task-card:not(.subheading), button, input, textarea, select, a, [role="button"]'
      )
    ) {
      tabSwipeStartRef.current = null;
      return;
    }
    tabSwipeStartRef.current = {
      pointerId: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      time: performance.now(),
    };
  };

  const handleMainPointerUp = (e: React.PointerEvent<HTMLElement>) => {
    const start = tabSwipeStartRef.current;
    tabSwipeStartRef.current = null;
    if (!start || start.pointerId !== e.pointerId || draggingTaskIdRef.current) return;

    const deltaX = e.clientX - start.x;
    const deltaY = e.clientY - start.y;
    const elapsed = performance.now() - start.time;

    if (
      elapsed < 650 &&
      Math.abs(deltaX) >= 58 &&
      Math.abs(deltaX) > Math.abs(deltaY) * 1.4
    ) {
      const currentIndex = orderedTabIds.indexOf(activeTab);
      if (currentIndex === -1) return;
      const nextIndex = deltaX < 0 ? currentIndex + 1 : currentIndex - 1;
      if (nextIndex >= 0 && nextIndex < orderedTabIds.length) {
        updateSettings({ activeTab: orderedTabIds[nextIndex] });
      }
    }
  };

  const handleMainPointerCancel = () => {
    tabSwipeStartRef.current = null;
  };

  // Case 1: When there are no tasks in a tab -> Button in middle horizontal and vertical of screen
  if (filtered.length === 0) {
    if (trimmedQuery) {
      const activeCategoryId =
        activeTab !== 'all' && activeTab !== 'archive' ? activeTab : '';
      return (
        <main
          id="task-list"
          className="task-list"
          aria-live="polite"
          ref={listRef}
          onPointerDown={handleMainPointerDown}
          onPointerUp={handleMainPointerUp}
          onPointerCancel={handleMainPointerCancel}
        >
          <div className="empty-state-centered">
            <h2>No matching tasks</h2>
            <p>
              No tasks match “{searchQuery.trim()}”{' '}
              {searchAllTabs ? 'across your tabs.' : 'in this tab.'}
            </p>
            <button
              type="button"
              className="new-task-btn empty-center"
              aria-label="Quick add searched task"
              onClick={() => {
                void addTask({
                  name: searchQuery.trim(),
                  categoryId: activeCategoryId,
                }).then((created) => {
                  if (created) setSearchQuery('');
                });
              }}
            >
              Add “{searchQuery.trim()}” +
            </button>
          </div>
        </main>
      );
    }

    const getEmptyCopy = (): [string, string] => {
      if (activeTab === 'archive') {
        return ['No archived tasks', 'Completed tasks appear here.'];
      }
      if (sortMode === 'today') {
        return ['No tasks due today', 'Tasks scheduled for today will appear here.'];
      }
      if (sortMode === 'tomorrow') {
        return ['No tasks due tomorrow', 'Tasks scheduled for tomorrow will appear here.'];
      }
      if (sortMode === 'quickWins') {
        return ['No quick wins', 'Quick wins have importance 4+ and take 120 minutes or less.'];
      }
      if (sortMode === 'due7') {
        return ['Nothing due in the next 7 days', 'Tasks with a due date this week will show here.'];
      }
      return ['No tasks yet', 'Tap below to add your first task, or swipe sideways to switch tabs.'];
    };

    const [heading, subtitle] = getEmptyCopy();

    return (
      <main
        id="task-list"
        className="task-list"
        aria-live="polite"
        ref={listRef}
        onPointerDown={handleMainPointerDown}
        onPointerUp={handleMainPointerUp}
        onPointerCancel={handleMainPointerCancel}
      >
        <div className="empty-state-centered">
          <h2>{heading}</h2>
          <p>{subtitle}</p>
          <button
            type="button"
            className="new-task-btn empty-center"
            aria-label="New Task"
            onClick={() => openTaskDialog(null)}
          >
            New Task +
          </button>
        </div>
      </main>
    );
  }

  const isArchive = activeTab === 'archive';
  const isManual = sortMode === 'manual' && !isArchive && !trimmedQuery;

  return (
    <main
      id="task-list"
      ref={listRef}
      className={`task-list ${isTabCompact ? 'compact-list' : ''}`}
      aria-live="polite"
      onPointerDown={handleMainPointerDown}
      onPointerUp={handleMainPointerUp}
      onPointerCancel={handleMainPointerCancel}
    >
      <div ref={tasksContainerRef} className="task-items-group">
        {visibleTasks.map((task) => (
          <TaskCard
            key={task.id}
            task={task}
            category={task.categoryId ? categoryMap.get(task.categoryId) : undefined}
            isCompact={isTabCompact}
            manualOrder={isManual}
            isArchive={isArchive}
            isDragging={draggingTaskId === task.id}
            onReorderStart={(e) => handleReorderStart(task, e)}
            onReorderMove={handleReorderMove}
            onReorderEnd={handleReorderEnd}
          />
        ))}
      </div>

      {/* Case 2: When there are only a couple of tasks -> Button is just below the bottom task */}
      {!isFullPage && (
        <div className="new-task-inline-wrap">
          <button
            type="button"
            className="new-task-btn"
            aria-label="New Task"
            onClick={() => openTaskDialog(null)}
          >
            New Task +
          </button>
        </div>
      )}

      {/* Case 3: When there is a full page of tasks -> Button floats above at bottom of screen, always visible */}
      {isFullPage && (
        <button
          type="button"
          id="fab"
          className="new-task-btn new-task-btn-floating"
          aria-label="New Task"
          title="Add new task"
          onClick={() => openTaskDialog(null)}
        >
          New Task +
        </button>
      )}
    </main>
  );
};
