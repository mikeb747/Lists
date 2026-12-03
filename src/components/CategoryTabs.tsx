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

  const tabsRef = useRef<HTMLElement>(null);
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
  const tabElementRef = useRef<HTMLButtonElement | null>(null);
  const pressedTabIdRef = useRef<string | null>(null);
  const ghostRef = useRef<HTMLElement | null>(null);
  const pointerXRef = useRef(0);
  const pointerYRef = useRef(0);
  const edgeScrollFrameRef = useRef<number | null>(null);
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

  const stopEdgeAutoScroll = () => {
    if (edgeScrollFrameRef.current !== null) {
      window.cancelAnimationFrame(edgeScrollFrameRef.current);
      edgeScrollFrameRef.current = null;
    }
  };

  const captureNavPointer = (pointerId: number) => {
    if (!tabsRef.current) return;
    try {
      if (!tabsRef.current.hasPointerCapture(pointerId)) {
        tabsRef.current.setPointerCapture(pointerId);
      }
    } catch {}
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

  useEffect(() => {
    if (!tabsRef.current) return;
    const activeBtn = tabsRef.current.querySelector<HTMLButtonElement>(
      `button.tab[data-tab="${CSS.escape(settings.activeTab)}"]`
    );
    if (!activeBtn) return;
    const navRect = tabsRef.current.getBoundingClientRect();
    const btnRect = activeBtn.getBoundingClientRect();
    if (btnRect.left < navRect.left + 20 || btnRect.right > navRect.right - 20) {
      const targetOffset =
        activeBtn.offsetLeft - tabsRef.current.clientWidth / 2 + activeBtn.offsetWidth / 2;
      tabsRef.current.scrollTo({ left: Math.max(0, targetOffset), behavior: 'smooth' });
    }
  }, [settings.activeTab]);

  useEffect(
    () => () => {
      stopMomentumScroll();
      stopEdgeAutoScroll();
      if (dragActivationTimerRef.current) window.clearTimeout(dragActivationTimerRef.current);
      if (tabOptionsTimerRef.current) window.clearTimeout(tabOptionsTimerRef.current);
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

  const isTabCompact = (tabId: string) => Boolean(settings.compactTabs?.[tabId]);
  const isTabHiddenFromTasks = (tabId: string) => Boolean(settings.hiddenFromTasksTabs?.[tabId]);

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

  const updateGhostTransform = (clientX: number, clientY: number) => {
    const ghost = ghostRef.current;
    if (!ghost) return;
    const x = clientX - grabOffsetRef.current.x;
    const y = clientY - grabOffsetRef.current.y;
    ghost.style.transform = `translate3d(${x}px, ${y}px, 0) scale(1.08) rotate(1.5deg)`;
  };

  const updateDraggedTabOrder = (clientX: number) => {
    const activeDragId = draggingCategoryIdRef.current;
    const tabs = tabsRef.current;
    if (!activeDragId || !tabs) return;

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
  };

  const startTabDrag = (categoryId: string, currentX?: number, currentY?: number) => {
    const tab = tabElementRef.current;
    if (!tab || pointerIdRef.current === null) return;

    captureNavPointer(pointerIdRef.current);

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
    document.body.appendChild(ghost);
    ghostRef.current = ghost;
    updateGhostTransform(activeX, activeY);

    dragOrderRef.current = [...categories];
    setDragOrder(dragOrderRef.current);
    draggingCategoryIdRef.current = categoryId;
    setDraggingCategoryId(categoryId);
    suppressClickRef.current = true;
    document.body.classList.add('dragging-tab-mode');

    const stepEdgeScroll = () => {
      const tabs = tabsRef.current;
      if (!tabs || !draggingCategoryIdRef.current) {
        edgeScrollFrameRef.current = null;
        return;
      }
      const bounds = tabs.getBoundingClientRect();
      let scrolled = false;
      if (pointerXRef.current < bounds.left + 44) {
        tabs.scrollLeft -= 8;
        scrolled = true;
      } else if (pointerXRef.current > bounds.right - 44) {
        tabs.scrollLeft += 8;
        scrolled = true;
      }
      if (scrolled) {
        updateDraggedTabOrder(pointerXRef.current);
        checkScroll();
      }
      edgeScrollFrameRef.current = window.requestAnimationFrame(stepEdgeScroll);
    };
    stopEdgeAutoScroll();
    edgeScrollFrameRef.current = window.requestAnimationFrame(stepEdgeScroll);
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

  const selectTabOrAction = (tabId: string) => {
    if (tabId === 'add') {
      openCategoryDialog(null);
      return;
    }
    updateSettings({ activeTab: tabId });
  };

  const finishTabGesture = (pointerId: number, cancelled = false) => {
    if (pointerIdRef.current !== pointerId) return;
    clearPressTimers();
    stopEdgeAutoScroll();

    const wasScrolling = isScrollingTabsRef.current;
    const wasDragging = Boolean(draggingCategoryIdRef.current);
    const wasArmed = Boolean(armedCategoryIdRef.current);
    const wasSuppressed = suppressClickRef.current;
    const tappedTabId = pressedTabIdRef.current;

    if (tabsRef.current) {
      try {
        if (tabsRef.current.hasPointerCapture(pointerId)) {
          tabsRef.current.releasePointerCapture(pointerId);
        }
      } catch {}
    }

    if (draggingCategoryIdRef.current) {
      const reordered = [...dragOrderRef.current];
      draggingCategoryIdRef.current = null;
      setDraggingCategoryId(null);
      dragOrderRef.current = [];
      setDragOrder([]);
      document.body.classList.remove('dragging-tab-mode');
      ghostRef.current?.remove();
      ghostRef.current = null;
      void reorderCategories(reordered);
    } else if (wasScrolling && !cancelled) {
      startMomentumScroll();
    }

    armedCategoryIdRef.current = null;
    setArmedCategoryId(null);
    pointerIdRef.current = null;
    tabElementRef.current = null;
    pressedTabIdRef.current = null;
    isScrollingTabsRef.current = false;

    // If this was a clean tap/click on a tab (no scroll, no drag, no hold action), select it directly
    if (!cancelled && !wasScrolling && !wasDragging && !wasArmed && !wasSuppressed && tappedTabId) {
      suppressClickRef.current = true;
      window.setTimeout(() => {
        suppressClickRef.current = false;
      }, 80);
      selectTabOrAction(tappedTabId);
    }
  };

  const handleNavPointerDown = (e: React.PointerEvent<HTMLElement>) => {
    if (e.button !== 0 || !e.isPrimary) return;
    if (pointerIdRef.current !== null && pointerIdRef.current !== e.pointerId) {
      finishTabGesture(pointerIdRef.current, true);
    }
    stopMomentumScroll();
    clearPressTimers();

    const targetButton = (e.target as HTMLElement).closest<HTMLButtonElement>('button.tab');
    const tabId = targetButton?.dataset.tab ?? null;
    const isUserCategory = targetButton?.dataset.userCategory === 'true';
    const canOpenOptions = Boolean(tabId && tabId !== 'add');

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
    tabElementRef.current = targetButton;
    pressedTabIdRef.current = tabId;

    const shortHoldMs = Math.max(150, Number(settings.tabDragHoldMs) || 400);
    const longHoldMs = Math.max(shortHoldMs + 250, Number(settings.tabOptionsHoldMs) || 1000);

    if (isUserCategory && tabId) {
      dragActivationTimerRef.current = window.setTimeout(() => {
        dragActivationTimerRef.current = null;
        if (pointerIdRef.current === e.pointerId && !isScrollingTabsRef.current) {
          captureNavPointer(e.pointerId);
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
  };

  const handleNavPointerMove = (e: React.PointerEvent<HTMLElement>) => {
    if (pointerIdRef.current !== e.pointerId) return;
    const { clientX, clientY } = e;
    const now = performance.now();
    const stepX = clientX - lastPointerXRef.current;
    const dt = now - lastPointerTimeRef.current;
    lastPointerXRef.current = clientX;
    lastPointerTimeRef.current = now;
    pointerXRef.current = clientX;
    pointerYRef.current = clientY;

    const deltaX = clientX - pointerStartPosRef.current.x;
    const deltaY = clientY - pointerStartPosRef.current.y;

    // Once short press-and-hold has picked up the tab, begin dragging as soon as finger moves > 5px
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

    if (draggingCategoryIdRef.current) {
      if (tabOptionsTimerRef.current) {
        window.clearTimeout(tabOptionsTimerRef.current);
        tabOptionsTimerRef.current = null;
      }
      updateGhostTransform(clientX, clientY);
      updateDraggedTabOrder(clientX);
      checkScroll();
      return;
    }

    // Before short-hold pickup triggers: start 1:1 horizontal tab bar sliding as soon as finger slides > 6px
    if (!isScrollingTabsRef.current && !armedCategoryIdRef.current) {
      if (Math.abs(deltaX) > 6 && Math.abs(deltaX) >= Math.abs(deltaY) * 0.5) {
        clearPressTimers();
        captureNavPointer(e.pointerId);
        armedCategoryIdRef.current = null;
        setArmedCategoryId(null);
        suppressClickRef.current = true;
        isScrollingTabsRef.current = true;
        virtualScrollLeftRef.current = pointerStartScrollLeftRef.current - deltaX + stepX;
      } else if (Math.abs(deltaY) > 14) {
        clearPressTimers();
        armedCategoryIdRef.current = null;
        setArmedCategoryId(null);
      }
    }

    if (isScrollingTabsRef.current) {
      if (dt > 0) {
        const instantVelocity = Math.max(-3.5, Math.min(3.5, stepX / dt));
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

  const handleNavPointerUp = (e: React.PointerEvent<HTMLElement>) => {
    finishTabGesture(e.pointerId, e.type === 'pointercancel');
  };

  const handleTabClick = (tabId: string) => {
    if (suppressClickRef.current) {
      suppressClickRef.current = false;
      return;
    }
    selectTabOrAction(tabId);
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
        onWheel={(e) => {
          if (!tabsRef.current || !hasOverflow) return;
          if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
            stopMomentumScroll();
            tabsRef.current.scrollLeft += e.deltaY;
            checkScroll();
          }
        }}
        onPointerDown={handleNavPointerDown}
        onPointerMove={handleNavPointerMove}
        onPointerUp={handleNavPointerUp}
        onPointerCancel={handleNavPointerUp}
        onLostPointerCapture={(e) => {
          // Ignore lostpointercapture bubbling from child <button> when implicit touch capture transfers to <nav>
          if (e.target !== e.currentTarget) return;
          finishTabGesture(e.pointerId, false);
        }}
        onPointerLeave={(e) => {
          if (
            e.pointerType === 'mouse' &&
            pointerIdRef.current === e.pointerId &&
            !isScrollingTabsRef.current &&
            !draggingCategoryIdRef.current &&
            !armedCategoryIdRef.current
          ) {
            finishTabGesture(e.pointerId, true);
          }
        }}
      >
        {/* All Tab */}
        <button
          type="button"
          draggable={false}
          className={`tab ${settings.activeTab === 'all' ? 'active' : ''}`}
          data-tab="all"
          data-compact={isTabCompact('all')}
          onClick={() => handleTabClick('all')}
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
              draggable={false}
              className={`tab ${isActive ? 'active' : ''} ${
                isArmed ? 'tab-pickup-armed' : ''
              } ${draggingCategoryId === cat.id ? 'tab-dragging-placeholder' : ''}`}
              data-tab={cat.id}
              data-user-category="true"
              data-compact={compact}
              data-hidden-from-tasks={hidden}
              data-tab-color={color || undefined}
              onClick={() => handleTabClick(cat.id)}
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
          draggable={false}
          className={`tab ${settings.activeTab === 'archive' ? 'active' : ''}`}
          data-tab="archive"
          data-compact={isTabCompact('archive')}
          onClick={() => handleTabClick('archive')}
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
              draggable={false}
              className={`tab add ${showExpandedNewTab ? 'expanded' : ''}`}
              data-tab="add"
              aria-label={showExpandedNewTab ? 'New Tab' : 'Add category'}
              title="Add new category"
              onClick={() => handleTabClick('add')}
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
      >
        <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
          <path fill="currentColor" d="M10 6 8.59 7.41 13.17 12l-4.58 4.59L10 18l6-6z" />
        </svg>
      </button>
    </div>
  );
};
