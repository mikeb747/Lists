import React, { useRef, useEffect, useState } from 'react';
import { usePlanner } from '../context/PlannerContext';
import { Category } from '../types';

export const CategoryTabs: React.FC = () => {
  const {
    categories,
    settings,
    updateSettings,
    openCategoryDialog,
    openCategoryActions,
    reorderCategories,
  } = usePlanner();

  const tabsRef = useRef<HTMLDivElement>(null);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);
  const [hasOverflow, setHasOverflow] = useState(false);
  const [dragOrder, setDragOrder] = useState<Category[]>([]);
  const [draggingCategoryId, setDraggingCategoryId] = useState<string | null>(null);
  const [armedCategoryId, setArmedCategoryId] = useState<string | null>(null);
  const dragOrderRef = useRef<Category[]>([]);
  const draggingCategoryIdRef = useRef<string | null>(null);
  const armedCategoryIdRef = useRef<string | null>(null);
  const armedAnchorPosRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });

  const dragActivationTimerRef = useRef<number | null>(null);
  const tabOptionsTimerRef = useRef<number | null>(null);
  const pointerStartPosRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const pointerStartScrollLeftRef = useRef(0);
  const virtualScrollLeftRef = useRef(0);
  const lastPointerXRef = useRef(0);
  const lastPointerTimeRef = useRef(0);
  const scrollVelocityRef = useRef(0);
  const momentumFrameRef = useRef<number | null>(null);
  const pointerIdRef = useRef<number | null>(null);
  const pointerMoveListenerRef = useRef<((event: PointerEvent) => void) | null>(null);
  const pointerEndListenerRef = useRef<((event: PointerEvent) => void) | null>(null);
  const tabElementRef = useRef<HTMLElement | null>(null);
  const ghostRef = useRef<HTMLElement | null>(null);
  const pointerXRef = useRef(0);
  const pointerYRef = useRef(0);
  const edgeScrollIntervalRef = useRef<number | null>(null);
  const grabOffsetRef = useRef({ x: 0, y: 0 });
  const isScrollingTabsRef = useRef(false);
  const suppressClickRef = useRef(false);

  const [containerWidth, setContainerWidth] = useState<number>(
    typeof window !== 'undefined' ? window.innerWidth : 760
  );
  const visibleCategories = draggingCategoryId ? dragOrder : categories;

  const stopMomentumScroll = () => {
    if (momentumFrameRef.current !== null) {
      window.cancelAnimationFrame(momentumFrameRef.current);
      momentumFrameRef.current = null;
    }
    scrollVelocityRef.current = 0;
  };

  const checkScroll = () => {
    if (!tabsRef.current) return;
    const { scrollLeft, scrollWidth, clientWidth } = tabsRef.current;
    setContainerWidth(clientWidth);
    const overflow = scrollWidth > clientWidth + 2;
    setHasOverflow(overflow);
    setCanScrollLeft(overflow && scrollLeft > 2);
    setCanScrollRight(overflow && Math.ceil(scrollLeft + clientWidth) < scrollWidth - 2);
  };

  useEffect(() => {
    checkScroll();
    window.addEventListener('resize', checkScroll);
    return () => window.removeEventListener('resize', checkScroll);
  }, [categories, dragOrder]);

  useEffect(
    () => () => {
      stopMomentumScroll();
      if (dragActivationTimerRef.current) window.clearTimeout(dragActivationTimerRef.current);
      if (tabOptionsTimerRef.current) window.clearTimeout(tabOptionsTimerRef.current);
      if (edgeScrollIntervalRef.current !== null) {
        window.clearInterval(edgeScrollIntervalRef.current);
      }
      if (pointerMoveListenerRef.current) {
        window.removeEventListener('pointermove', pointerMoveListenerRef.current);
      }
      if (pointerEndListenerRef.current) {
        window.removeEventListener('pointerup', pointerEndListenerRef.current);
        window.removeEventListener('pointercancel', pointerEndListenerRef.current);
      }
      ghostRef.current?.remove();
      document.body.classList.remove('dragging-tab-mode');
    },
    []
  );

  const scrollLeft = () => {
    stopMomentumScroll();
    tabsRef.current?.scrollBy({ left: -220, behavior: 'smooth' });
  };

  const scrollRight = () => {
    stopMomentumScroll();
    tabsRef.current?.scrollBy({ left: 220, behavior: 'smooth' });
  };

  const isTabCompact = (tabId: string) => {
    return Boolean(settings.compactTabs?.[tabId]);
  };

  const isTabHiddenFromTasks = (tabId: string) => {
    return Boolean(settings.hiddenFromTasksTabs?.[tabId]);
  };

  const getTabColor = (category: Category) => {
    if (settings.tabColors?.[category.id]) return settings.tabColors[category.id];
    return category.color || '';
  };

  const vibrate = (duration: number) => {
    try {
      navigator.vibrate?.(duration);
    } catch {}
  };

  const clearPressTimers = () => {
    if (dragActivationTimerRef.current) {
      window.clearTimeout(dragActivationTimerRef.current);
      dragActivationTimerRef.current = null;
    }
    if (tabOptionsTimerRef.current) {
      window.clearTimeout(tabOptionsTimerRef.current);
      tabOptionsTimerRef.current = null;
    }
  };

  const startTabDrag = (categoryId: string, currentX?: number, currentY?: number) => {
    const tab = tabElementRef.current;
    if (!tab || pointerIdRef.current === null) return;

    const rect = tab.getBoundingClientRect();
    const ghost = tab.cloneNode(true) as HTMLElement;
    ghost.classList.remove('tab-pickup-armed');
    ghost.classList.add('tab-ghost-preview');
    ghost.style.width = `${rect.width}px`;
    ghost.style.height = `${rect.height}px`;
    const activeX = currentX ?? pointerXRef.current;
    const activeY = currentY ?? pointerYRef.current;
    grabOffsetRef.current = {
      x: Math.min(Math.max(pointerStartPosRef.current.x - rect.left, 8), rect.width - 8),
      y: Math.min(Math.max(pointerStartPosRef.current.y - rect.top, 8), rect.height - 8),
    };
    ghost.style.left = `${activeX - grabOffsetRef.current.x}px`;
    ghost.style.top = `${activeY - grabOffsetRef.current.y}px`;
    document.body.appendChild(ghost);
    ghostRef.current = ghost;
    dragOrderRef.current = [...categories];
    setDragOrder(dragOrderRef.current);
    draggingCategoryIdRef.current = categoryId;
    setDraggingCategoryId(categoryId);
    suppressClickRef.current = true;
    document.body.classList.add('dragging-tab-mode');
    edgeScrollIntervalRef.current = window.setInterval(() => {
      const tabs = tabsRef.current;
      if (!tabs) return;
      const bounds = tabs.getBoundingClientRect();
      if (pointerXRef.current < bounds.left + 40) tabs.scrollLeft -= 10;
      else if (pointerXRef.current > bounds.right - 40) tabs.scrollLeft += 10;
      checkScroll();
    }, 16);
  };

  const startMomentumScroll = () => {
    const tabs = tabsRef.current;
    if (!tabs) return;
    const elapsedSinceMove = performance.now() - lastPointerTimeRef.current;
    if (elapsedSinceMove > 80 || Math.abs(scrollVelocityRef.current) < 0.12) {
      scrollVelocityRef.current = 0;
      return;
    }

    let lastFrameTime = performance.now();
    const step = (now: number) => {
      const currentTabs = tabsRef.current;
      if (!currentTabs) {
        momentumFrameRef.current = null;
        return;
      }
      const dt = Math.min(32, Math.max(1, now - lastFrameTime));
      lastFrameTime = now;

      const delta = scrollVelocityRef.current * dt;
      const maxScroll = Math.max(0, currentTabs.scrollWidth - currentTabs.clientWidth);
      const nextScroll = Math.max(0, Math.min(maxScroll, virtualScrollLeftRef.current - delta));
      virtualScrollLeftRef.current = nextScroll;
      currentTabs.scrollLeft = nextScroll;
      checkScroll();

      // Exponential friction decay tuned for smooth touch flicks
      scrollVelocityRef.current *= Math.pow(0.94, dt / 16);

      if (
        Math.abs(scrollVelocityRef.current) >= 0.04 &&
        nextScroll > 0 &&
        nextScroll < maxScroll
      ) {
        momentumFrameRef.current = window.requestAnimationFrame(step);
      } else {
        momentumFrameRef.current = null;
        scrollVelocityRef.current = 0;
      }
    };
    momentumFrameRef.current = window.requestAnimationFrame(step);
  };

  const finishTabGesture = (pointerId: number, cancelled = false) => {
    if (pointerIdRef.current !== pointerId) return;
    clearPressTimers();
    if (draggingCategoryIdRef.current) {
      const reordered = [...dragOrderRef.current];
      draggingCategoryIdRef.current = null;
      setDraggingCategoryId(null);
      dragOrderRef.current = [];
      setDragOrder([]);
      document.body.classList.remove('dragging-tab-mode');
      if (edgeScrollIntervalRef.current !== null) {
        window.clearInterval(edgeScrollIntervalRef.current);
        edgeScrollIntervalRef.current = null;
      }
      ghostRef.current?.remove();
      ghostRef.current = null;
      void reorderCategories(reordered);
    } else if (isScrollingTabsRef.current && !cancelled) {
      startMomentumScroll();
    }
    armedCategoryIdRef.current = null;
    setArmedCategoryId(null);
    if (pointerMoveListenerRef.current) {
      window.removeEventListener('pointermove', pointerMoveListenerRef.current);
      pointerMoveListenerRef.current = null;
    }
    if (pointerEndListenerRef.current) {
      window.removeEventListener('pointerup', pointerEndListenerRef.current);
      window.removeEventListener('pointercancel', pointerEndListenerRef.current);
      pointerEndListenerRef.current = null;
    }
    pointerIdRef.current = null;
    tabElementRef.current = null;
    isScrollingTabsRef.current = false;
  };

  const handlePointerMove = (pointerId: number, clientX: number, clientY: number) => {
    if (pointerIdRef.current !== pointerId) return;
    const now = performance.now();
    const stepX = clientX - lastPointerXRef.current;
    const dt = now - lastPointerTimeRef.current;
    lastPointerXRef.current = clientX;
    lastPointerTimeRef.current = now;
    pointerXRef.current = clientX;
    pointerYRef.current = clientY;

    const deltaX = clientX - pointerStartPosRef.current.x;
    const deltaY = clientY - pointerStartPosRef.current.y;

    // If short press-and-hold has picked up the tab, begin dragging as soon as finger moves > 5px
    if (!draggingCategoryIdRef.current && armedCategoryIdRef.current) {
      const moveFromPickup = Math.hypot(
        clientX - armedAnchorPosRef.current.x,
        clientY - armedAnchorPosRef.current.y
      );
      if (moveFromPickup > 5) {
        const categoryId = armedCategoryIdRef.current;
        armedCategoryIdRef.current = null;
        setArmedCategoryId(null);
        if (tabOptionsTimerRef.current) {
          window.clearTimeout(tabOptionsTimerRef.current);
          tabOptionsTimerRef.current = null;
        }
        startTabDrag(categoryId, clientX, clientY);
      }
    }

    const activeDragId = draggingCategoryIdRef.current;
    if (activeDragId) {
      if (tabOptionsTimerRef.current) {
        window.clearTimeout(tabOptionsTimerRef.current);
        tabOptionsTimerRef.current = null;
      }
      const ghost = ghostRef.current;
      if (ghost) {
        ghost.style.left = `${clientX - grabOffsetRef.current.x}px`;
        ghost.style.top = `${clientY - grabOffsetRef.current.y}px`;
      }

      const tabs = tabsRef.current;
      if (tabs) {
        const currentOrder = dragOrderRef.current;
        const remaining = currentOrder.filter((category) => category.id !== activeDragId);
        const buttons = tabs.querySelectorAll<HTMLButtonElement>('[data-user-category="true"]');
        let insertionIndex = remaining.length;
        for (let i = 0; i < remaining.length; i++) {
          const button = Array.from(buttons).find(
            (candidate) => candidate.dataset.tab === remaining[i].id
          );
          if (button && clientX < button.getBoundingClientRect().left + button.offsetWidth / 2) {
            insertionIndex = i;
            break;
          }
        }
        const dragged = currentOrder.find((category) => category.id === activeDragId);
        if (dragged) {
          remaining.splice(insertionIndex, 0, dragged);
          if (remaining.some((category, index) => category.id !== currentOrder[index]?.id)) {
            dragOrderRef.current = remaining;
            setDragOrder(remaining);
          }
        }
      }
      checkScroll();
      return;
    }

    // Before short-hold pickup triggers: start 1:1 horizontal tab bar sliding as soon as finger slides > 5px
    if (!isScrollingTabsRef.current && !armedCategoryIdRef.current) {
      if (Math.abs(deltaX) > 5 && Math.abs(deltaX) >= Math.abs(deltaY)) {
        clearPressTimers();
        armedCategoryIdRef.current = null;
        setArmedCategoryId(null);
        suppressClickRef.current = true;
        isScrollingTabsRef.current = true;
        // Align virtualScrollLeft so the first frame reflects the exact displacement from touch start
        virtualScrollLeftRef.current = pointerStartScrollLeftRef.current - deltaX + stepX;
      } else if (Math.abs(deltaY) > 14) {
        clearPressTimers();
        armedCategoryIdRef.current = null;
        setArmedCategoryId(null);
      }
    }

    if (isScrollingTabsRef.current) {
      if (dt > 0) {
        const instantVelocity = stepX / dt;
        scrollVelocityRef.current = scrollVelocityRef.current * 0.35 + instantVelocity * 0.65;
      }
      if (tabsRef.current) {
        const maxScroll = Math.max(0, tabsRef.current.scrollWidth - tabsRef.current.clientWidth);
        const nextScroll = Math.max(
          0,
          Math.min(maxScroll, virtualScrollLeftRef.current - stepX)
        );
        virtualScrollLeftRef.current = nextScroll;
        tabsRef.current.scrollLeft = nextScroll;
      }
      checkScroll();
    }
  };

  const handlePointerDown = (
    tabId: string | null,
    isUserCategory: boolean,
    e: React.PointerEvent<HTMLElement>,
    canOpenOptions = true
  ) => {
    if (e.button !== 0 || !e.isPrimary || pointerIdRef.current !== null) return;
    stopMomentumScroll();
    clearPressTimers();
    const currentScrollLeft = tabsRef.current?.scrollLeft ?? 0;
    pointerStartPosRef.current = { x: e.clientX, y: e.clientY };
    pointerXRef.current = e.clientX;
    pointerYRef.current = e.clientY;
    lastPointerXRef.current = e.clientX;
    lastPointerTimeRef.current = performance.now();
    pointerStartScrollLeftRef.current = currentScrollLeft;
    virtualScrollLeftRef.current = currentScrollLeft;
    isScrollingTabsRef.current = false;
    suppressClickRef.current = false;
    pointerIdRef.current = e.pointerId;
    tabElementRef.current = e.currentTarget;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {}

    const shortHoldMs = Math.max(150, Number(settings.tabDragHoldMs) || 400);
    const longHoldMs = Math.max(shortHoldMs + 250, Number(settings.tabOptionsHoldMs) || 1000);

    if (isUserCategory && tabId) {
      dragActivationTimerRef.current = window.setTimeout(() => {
        dragActivationTimerRef.current = null;
        if (pointerIdRef.current === e.pointerId && !isScrollingTabsRef.current) {
          armedCategoryIdRef.current = tabId;
          setArmedCategoryId(tabId);
          armedAnchorPosRef.current = { x: pointerXRef.current, y: pointerYRef.current };
          suppressClickRef.current = true;
          vibrate(18);
        }
      }, shortHoldMs);
    }

    if (canOpenOptions && tabId) {
      tabOptionsTimerRef.current = window.setTimeout(() => {
        tabOptionsTimerRef.current = null;
        if (
          pointerIdRef.current !== e.pointerId ||
          draggingCategoryIdRef.current ||
          isScrollingTabsRef.current
        ) {
          return;
        }
        if (dragActivationTimerRef.current) {
          window.clearTimeout(dragActivationTimerRef.current);
          dragActivationTimerRef.current = null;
        }
        armedCategoryIdRef.current = null;
        setArmedCategoryId(null);
        suppressClickRef.current = true;
        vibrate(35);
        openCategoryActions(tabId);
      }, longHoldMs);
    }

    pointerMoveListenerRef.current = (event) => {
      if (pointerIdRef.current !== event.pointerId) return;
      if (event.cancelable) event.preventDefault();
      handlePointerMove(event.pointerId, event.clientX, event.clientY);
    };
    window.addEventListener('pointermove', pointerMoveListenerRef.current, { passive: false });
    pointerEndListenerRef.current = (event) =>
      finishTabGesture(event.pointerId, event.type === 'pointercancel');
    window.addEventListener('pointerup', pointerEndListenerRef.current);
    window.addEventListener('pointercancel', pointerEndListenerRef.current);
  };

  const handlePointerUp = (e: React.PointerEvent) =>
    finishTabGesture(e.pointerId, e.type === 'pointercancel');

  const handleTabClick = (tabId: string) => {
    if (suppressClickRef.current) {
      suppressClickRef.current = false;
      return;
    }
    updateSettings({ activeTab: tabId });
  };

  const handleAddTabClick = () => {
    if (suppressClickRef.current) {
      suppressClickRef.current = false;
      return;
    }
    openCategoryDialog(null);
  };

  const fadeClass = [
    hasOverflow ? 'has-overflow' : '',
    canScrollLeft ? 'fade-left' : '',
    canScrollRight ? 'fade-right' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div className={`tabs-wrapper ${fadeClass}`} id="tabs-wrapper">
      <button
        type="button"
        id="tab-scroll-left"
        className="tab-scroll-btn left"
        aria-label="Scroll tabs left"
        title="Scroll tabs left"
        disabled={!canScrollLeft}
        onClick={scrollLeft}
        style={{ display: hasOverflow ? 'grid' : 'none' }}
      >
        <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
          <path fill="currentColor" d="M15.41 7.41 14 6l-6 6 6 6 1.41-1.41L10.83 12z" />
        </svg>
      </button>

      <nav
        className="tabs"
        id="category-tabs"
        aria-label="Categories"
        ref={tabsRef}
        onScroll={checkScroll}
        onPointerDown={(e) => {
          if (e.target === e.currentTarget) {
            handlePointerDown(null, false, e, false);
          }
        }}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
      >
        {/* All Tab */}
        <button
          type="button"
          className={`tab ${settings.activeTab === 'all' ? 'active' : ''}`}
          data-tab="all"
          data-compact={isTabCompact('all')}
          onClick={() => handleTabClick('all')}
          onPointerDown={(e) => handlePointerDown('all', false, e)}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          onContextMenu={(e) => {
            e.preventDefault();
            if (e.button === 2) openCategoryActions('all');
          }}
        >
          All
        </button>

        {/* User Categories */}
        {visibleCategories.map((cat) => {
          const isActive = settings.activeTab === cat.id;
          const compact = isTabCompact(cat.id);
          const hidden = isTabHiddenFromTasks(cat.id);
          const color = getTabColor(cat);
          const isArmed = armedCategoryId === cat.id && draggingCategoryId !== cat.id;

          return (
            <button
              key={cat.id}
              type="button"
              className={`tab ${isActive ? 'active' : ''} ${
                isArmed ? 'tab-pickup-armed' : ''
              } ${draggingCategoryId === cat.id ? 'tab-dragging-placeholder' : ''}`}
              data-tab={cat.id}
              data-user-category="true"
              data-compact={compact}
              data-hidden-from-tasks={hidden}
              data-tab-color={color || undefined}
              onClick={() => handleTabClick(cat.id)}
              onPointerDown={(e) => handlePointerDown(cat.id, true, e)}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerUp}
              onContextMenu={(e) => {
                e.preventDefault();
                if (e.button === 2) openCategoryActions(cat.id);
              }}
            >
              {cat.name}
            </button>
          );
        })}

        {/* Archive Tab */}
        <button
          type="button"
          className={`tab ${settings.activeTab === 'archive' ? 'active' : ''}`}
          data-tab="archive"
          data-compact={isTabCompact('archive')}
          onClick={() => handleTabClick('archive')}
          onPointerDown={(e) => handlePointerDown('archive', false, e)}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          onContextMenu={(e) => {
            e.preventDefault();
            if (e.button === 2) openCategoryActions('archive');
          }}
        >
          Archive
        </button>

        {/* Add Tab Button */}
        {(() => {
          const isOnlyAllAndArchive = categories.length === 0;
          const showExpandedNewTab = isOnlyAllAndArchive && !hasOverflow && containerWidth >= 280;

          return (
            <button
              type="button"
              className={`tab add ${showExpandedNewTab ? 'expanded' : ''}`}
              data-tab="add"
              aria-label={showExpandedNewTab ? 'New Tab' : 'Add category'}
              title="Add new category"
              onClick={handleAddTabClick}
              onPointerDown={(e) => handlePointerDown(null, false, e, false)}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerUp}
            >
              {showExpandedNewTab ? 'New Tab +' : '+'}
            </button>
          );
        })()}
      </nav>

      <button
        type="button"
        id="tab-scroll-right"
        className="tab-scroll-btn right"
        aria-label="Scroll tabs right"
        title="Scroll tabs right"
        disabled={!canScrollRight}
        onClick={scrollRight}
        style={{ display: hasOverflow ? 'grid' : 'none' }}
      >
        <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
          <path fill="currentColor" d="M10 6 8.59 7.41 13.17 12l-4.58 4.59L10 18l6-6z" />
        </svg>
      </button>
    </div>
  );
};
