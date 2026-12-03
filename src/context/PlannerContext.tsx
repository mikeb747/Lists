import React, { createContext, useContext, useEffect, useState, useCallback, useRef } from 'react';
import { Capacitor, type PluginListenerHandle } from '@capacitor/core';
import { Directory, Encoding, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import { User, onAuthStateChanged } from 'firebase/auth';
import { collection, doc, onSnapshot } from 'firebase/firestore';
import {
  Task,
  TaskDeletion,
  Category,
  CategoryDeletion,
  Settings,
  SortMode,
  CloudSyncStatus,
} from '../types';
import * as dbService from '../services/db';
import {
  auth,
  db,
  signInCloudWithGoogle,
  signOutCloud,
  pushTaskToCloud,
  deleteTaskFromCloud,
  pushTaskDeletionToCloud,
  pushCategoryToCloud,
  deleteCategoryFromCloud,
  pushCategoryDeletionToCloud,
  pushSettingsToCloud,
  pushAllToCloud,
  overwriteCloudWithLocal,
  fetchCloudData,
  handleFirestoreError,
  OperationType,
} from '../services/firebase';
import { playReminderChime } from '../services/audio';
import { LocalNotifications } from '@capacitor/local-notifications';
import {
  isAndroidNative,
  requestReminderPermission,
  synchronizeAndroidReminders,
  TASK_REMINDER_ACTION_TYPE,
} from '../services/nativeReminders';
import {
  createAiStudioDemoData,
  isAiStudioDemoId,
  isAiStudioPreviewHost,
} from '../data/aiStudioDemoData';

const THEME_HEADER_COLORS: Record<string, string> = {
  purple: '#6750a4',
  indigo: '#4f46e5',
  blue: '#0061a4',
  sky: '#0284c7',
  cyan: '#0891b2',
  teal: '#006a60',
  mint: '#059669',
  green: '#386a20',
  lime: '#65a30d',
  amber: '#d97706',
  orange: '#8b5000',
  deeporange: '#c2410c',
  red: '#b91c1c',
  rose: '#984061',
  pink: '#db2777',
  slate: '#475569',
};

const CURRENT_SYNC_SCHEMA_VERSION = 2;

const DEFAULT_SETTINGS: Settings = {
  sortMode: 'manual',
  hideCompleted: true,
  theme: 'system',
  visualStyle: 'classic',
  colorTheme: 'purple',
  activeTab: 'all',
  compactTabs: {},
  tabColors: {},
  hiddenFromTasksTabs: {},
  tabDragHoldMs: 400,
  tabOptionsHoldMs: 1000,
  appName: 'Lists',
  taskColorMode: 'both',
  syncSchemaVersion: CURRENT_SYNC_SCHEMA_VERSION,
};

function parseTimestampMs(iso?: string): number {
  if (!iso) return 0;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : 0;
}

function migrateTaskEstimatedTime(task: Task): Task {
  if (task.isSubheading) {
    if (task.estimatedTime === 0 && task.estimatedTimeUnit === 'minutes') return task;
    return {
      ...task,
      estimatedTime: 0,
      estimatedTimeUnit: 'minutes',
    };
  }
  if (task.estimatedTimeUnit === 'minutes') return task;
  const raw = Number(task.estimatedTime);
  if (!Number.isFinite(raw) || raw < 0) {
    return {
      ...task,
      estimatedTime: 60,
      estimatedTimeUnit: 'minutes',
    };
  }
  if (raw === 0) {
    return {
      ...task,
      estimatedTime: 0,
      estimatedTimeUnit: 'minutes',
    };
  }
  // Guard against older app versions stripping `estimatedTimeUnit` from minute values
  // (e.g. 15, 30, 60, 120), which would otherwise be double-multiplied by 60.
  const isLikelyAlreadyMinutes = Number.isInteger(raw) && raw >= 15;
  return {
    ...task,
    estimatedTime: isLikelyAlreadyMinutes ? raw : Math.round(raw * 60),
    estimatedTimeUnit: 'minutes',
  };
}

async function uploadPendingCategoryDeletions(userId: string): Promise<void> {
  const deletions = await dbService.getAllCategoryDeletions();
  for (const deletion of deletions) {
    if (deletion.userId !== userId) continue;
    await pushCategoryDeletionToCloud(deletion, userId);
    await deleteCategoryFromCloud(deletion.categoryId, userId);
  }
}

async function uploadPendingTaskDeletions(userId: string): Promise<void> {
  const deletions = await dbService.getAllTaskDeletions();
  for (const deletion of deletions) {
    if (deletion.userId !== userId) continue;
    await pushTaskDeletionToCloud(deletion, userId);
    await deleteTaskFromCloud(deletion.taskId, userId);
  }
}

export interface ConfirmDialogOptions {
  title: string;
  message: string;
  okLabel?: string;
  okClass?: string;
  onConfirm: () => void | Promise<void>;
}

interface PlannerContextType {
  tasks: Task[];
  categories: Category[];
  settings: Settings;
  cloudUser: User | null;
  syncStatus: CloudSyncStatus;
  syncStatusMsg: string;
  lastCloudTaskCount: number;
  activeReminderTask: Task | null;
  toastMessage: string | null;
  showToast: (msg: string) => void;

  // Search & Quick-Add
  searchOpen: boolean;
  setSearchOpen: React.Dispatch<React.SetStateAction<boolean>>;
  searchQuery: string;
  setSearchQuery: React.Dispatch<React.SetStateAction<string>>;
  searchAllTabs: boolean;
  setSearchAllTabs: React.Dispatch<React.SetStateAction<boolean>>;

  // CRUD
  addTask: (data: Partial<Task>) => Promise<boolean>;
  updateTask: (task: Task) => Promise<boolean>;
  deleteTask: (taskId: string) => Promise<void>;
  toggleComplete: (task: Task) => Promise<void>;
  reorderTasks: (newTasks: Task[]) => Promise<void>;
  moveTaskToCategory: (taskId: string, categoryId: string) => Promise<void>;
  convertSubtasksToTasks: (task: Task) => Promise<void>;

  addCategory: (name: string) => Promise<string | null>;
  updateCategory: (category: Category) => Promise<void>;
  deleteCategory: (categoryId: string) => Promise<void>;
  reorderCategories: (newCats: Category[]) => Promise<void>;

  updateSettings: (partial: Partial<Settings>) => Promise<void>;
  bulkAddTasks: (lines: string[], targetCategoryId: string) => Promise<number>;

  // Cloud Sync
  connectCloud: () => Promise<void>;
  disconnectCloud: () => Promise<void>;
  pushAllToCloudAction: () => Promise<void>;
  overwriteCloudAction: () => Promise<void>;
  pullCloudAction: () => Promise<void>;

  exportLocalBackup: () => void;
  importLocalBackup: (file: File) => Promise<void>;

  // Dialogs / Sheets
  taskDialogOpen: boolean;
  editingTask: Task | null;
  openTaskDialog: (task?: Task | null) => void;
  closeTaskDialog: () => void;

  categoryDialogOpen: boolean;
  editingCategory: Category | null;
  openCategoryDialog: (category?: Category | null) => void;
  closeCategoryDialog: () => void;

  categoryActionsOpen: boolean;
  actionTabId: string | null;
  openCategoryActions: (tabId: string) => void;
  closeCategoryActions: () => void;

  taskActionsOpen: boolean;
  actionTask: Task | null;
  openTaskActions: (task: Task) => void;
  closeTaskActions: () => void;

  moveTaskSheetOpen: boolean;
  movingTask: Task | null;
  openMoveTaskSheet: (task: Task) => void;
  closeMoveTaskSheet: () => void;

  filterSheetOpen: boolean;
  openFilterSheet: () => void;
  closeFilterSheet: () => void;

  bulkPasteSheetOpen: boolean;
  openBulkPasteSheet: () => void;
  closeBulkPasteSheet: () => void;

  settingsSheetOpen: boolean;
  openSettingsSheet: () => void;
  closeSettingsSheet: () => void;

  appNameDialogOpen: boolean;
  openAppNameDialog: () => void;
  closeAppNameDialog: () => void;

  confirmState: ConfirmDialogOptions | null;
  confirmAction: (opts: ConfirmDialogOptions) => void;
  closeConfirm: () => void;

  // Reminders
  dismissReminderToast: () => void;
  snoozeReminder: (minutes: number, taskId?: string) => Promise<void>;
}

const PlannerContext = createContext<PlannerContextType | undefined>(undefined);

function computeNextRecurrenceDate(baseDateStr: string, recurrence: string): string {
  if (!recurrence || recurrence === 'none') return '';
  const now = new Date();
  const offset = now.getTimezoneOffset();
  const today = new Date(now.getTime() - offset * 60000).toISOString().slice(0, 10);

  let d: Date;
  if (baseDateStr && baseDateStr >= today) {
    d = new Date(`${baseDateStr}T00:00:00`);
  } else {
    d = new Date(`${today}T00:00:00`);
  }

  if (recurrence === 'daily') {
    d.setDate(d.getDate() + 1);
  } else if (recurrence === 'weekdays') {
    do {
      d.setDate(d.getDate() + 1);
    } while (d.getDay() === 0 || d.getDay() === 6);
  } else if (recurrence === 'weekly') {
    d.setDate(d.getDate() + 7);
  } else if (recurrence === 'biweekly') {
    d.setDate(d.getDate() + 14);
  } else if (recurrence === 'monthly') {
    d.setMonth(d.getMonth() + 1);
  }
  const dOffset = d.getTimezoneOffset();
  return new Date(d.getTime() - dOffset * 60000).toISOString().slice(0, 10);
}

function computeNextReminderDate(baseReminderISO: string, recurrence: string): string {
  if (!baseReminderISO || !recurrence || recurrence === 'none') return '';
  let d = new Date(baseReminderISO);
  if (isNaN(d.getTime())) return '';
  const now = new Date();
  if (d < now) {
    const origHours = d.getHours();
    const origMins = d.getMinutes();
    d = new Date();
    d.setHours(origHours, origMins, 0, 0);
  }

  if (recurrence === 'daily') {
    d.setDate(d.getDate() + 1);
  } else if (recurrence === 'weekdays') {
    do {
      d.setDate(d.getDate() + 1);
    } while (d.getDay() === 0 || d.getDay() === 6);
  } else if (recurrence === 'weekly') {
    d.setDate(d.getDate() + 7);
  } else if (recurrence === 'biweekly') {
    d.setDate(d.getDate() + 14);
  } else if (recurrence === 'monthly') {
    d.setMonth(d.getMonth() + 1);
  }

  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const hours = String(d.getHours()).padStart(2, '0');
  const mins = String(d.getMinutes()).padStart(2, '0');
  return `${year}-${month}-${day}T${hours}:${mins}`;
}

export const PlannerProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);

  const [cloudUser, setCloudUser] = useState<User | null>(null);

  const [syncStatus, setSyncStatus] = useState<CloudSyncStatus>('offline');
  const [syncStatusMsg, setSyncStatusMsg] = useState<string>('Signed out from live sync');
  const [lastCloudTaskCount, setLastCloudTaskCount] = useState<number>(0);

  const [activeReminderTask, setActiveReminderTask] = useState<Task | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [tasksLoaded, setTasksLoaded] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchAllTabs, setSearchAllTabs] = useState(true);
  const reminderPermissionWarningShownRef = useRef(false);
  const versionWarningShownRef = useRef(false);

  // Dialogs
  const [taskDialogOpen, setTaskDialogOpen] = useState(false);
  const [editingTask, setEditingTask] = useState<Task | null>(null);

  const [categoryDialogOpen, setCategoryDialogOpen] = useState(false);
  const [editingCategory, setEditingCategory] = useState<Category | null>(null);

  const [categoryActionsOpen, setCategoryActionsOpen] = useState(false);
  const [actionTabId, setActionTabId] = useState<string | null>(null);

  const [taskActionsOpen, setTaskActionsOpen] = useState(false);
  const [actionTask, setActionTask] = useState<Task | null>(null);

  const [moveTaskSheetOpen, setMoveTaskSheetOpen] = useState(false);
  const [movingTask, setMovingTask] = useState<Task | null>(null);

  const [filterSheetOpen, setFilterSheetOpen] = useState(false);
  const [bulkPasteSheetOpen, setBulkPasteSheetOpen] = useState(false);
  const [settingsSheetOpen, setSettingsSheetOpen] = useState(false);
  const [appNameDialogOpen, setAppNameDialogOpen] = useState(false);

  const [confirmState, setConfirmState] = useState<ConfirmDialogOptions | null>(null);

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
    setTimeout(() => {
      setToastMessage((cur) => (cur === msg ? null : cur));
    }, 3200);
  }, []);
  const showToastRef = useRef(showToast);
  showToastRef.current = showToast;

  const runCloudWrite = useCallback(
    (label: string, promise: Promise<void>) => {
      void promise.catch((error) => {
        console.error(`Cloud sync failed (${label}):`, error);
        setSyncStatus('error');
        setSyncStatusMsg(
          `Sync failed (${label}): ${error instanceof Error ? error.message : String(error)}`
        );
      });
    },
    []
  );

  const ensureReminderPermission = useCallback(async (task: Task) => {
    const reminderTime = new Date(task.reminderAt || '').getTime();
    if (
      !task.reminderAt ||
      task.completed ||
      task.isSubheading ||
      !Number.isFinite(reminderTime) ||
      reminderTime <= Date.now()
    ) {
      return true;
    }
    try {
      return await requestReminderPermission();
    } catch (error) {
      console.error('Failed to request Android notification permission:', error);
      return false;
    }
  }, []);

  // Theme application
  useEffect(() => {
    const theme = settings.theme;
    const isDark =
      theme === 'dark' ||
      (theme === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);

    document.documentElement.dataset.theme = isDark ? 'dark' : 'light';
    const colorKey = settings.colorTheme || 'purple';
    document.documentElement.dataset.color = colorKey;
    const styleKey = settings.visualStyle || 'classic';
    document.documentElement.dataset.style = styleKey;

    const headerColor = isDark
      ? styleKey === 'gradient'
        ? '#0f1117'
        : '#1c1b1f'
      : THEME_HEADER_COLORS[colorKey] || '#6750a4';
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', headerColor);

    const appTitle = settings.appName || 'Lists';
    document.title = appTitle;
  }, [settings.theme, settings.visualStyle, settings.colorTheme, settings.appName]);

  // Initial local DB load: On fresh install, do NOT seed "Personal" and "Work" (categories start empty)
  useEffect(() => {
    async function loadLocal() {
      try {
        const [loadedTasks, loadedCats, loadedSettings] = await Promise.all([
          dbService.getAllTasks(),
          dbService.getAllCategories(),
          dbService.getSettings(),
        ]);
        const normalizedTasks = (loadedTasks || []).map(migrateTaskEstimatedTime);
        for (let i = 0; i < normalizedTasks.length; i++) {
          if (loadedTasks[i].estimatedTimeUnit !== 'minutes') {
            await dbService.putTask(normalizedTasks[i]);
          }
        }
        const existingCats = loadedCats || [];

        if (
          isAiStudioPreviewHost() &&
          normalizedTasks.length === 0 &&
          existingCats.length === 0 &&
          !auth.currentUser
        ) {
          const demo = createAiStudioDemoData();
          for (const demoCat of demo.categories) {
            await dbService.putCategory(demoCat);
          }
          for (const demoTask of demo.tasks) {
            await dbService.putTask(demoTask);
          }
          setCategories(demo.categories);
          setTasks(demo.tasks);
          setTasksLoaded(true);
        } else {
          setTasks(normalizedTasks);
          setTasksLoaded(true);
          // Note: On real installs (PWA / Android APK), categories start empty with no seeded demo data.
          setCategories(existingCats);
        }

        if (loadedSettings) {
          setSettings((prev) => ({ ...prev, ...loadedSettings }));
        }
      } catch (err) {
        console.error('Failed to load local DB:', err);
      }
    }
    loadLocal();
  }, []);

  // Listen to Firebase Auth state
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (user) => {
      setCloudUser(user);
      if (user) {
        setSyncStatus('connecting');
        setSyncStatusMsg('Connecting to live cloud sync...');
      } else {
        setSyncStatus('offline');
        setSyncStatusMsg('Signed out from live sync');
      }
    });
    return () => unsub();
  }, []);

  // Subscribe to real-time Firestore when cloudUser is present
  useEffect(() => {
    if (!cloudUser || !db) return;
    const uid = cloudUser.uid;
    let isActive = true;

    const tasksRef = collection(db, 'users', uid, 'tasks');
    const categoriesRef = collection(db, 'users', uid, 'categories');
    const categoryDeletionsRef = collection(db, 'users', uid, 'categoryDeletions');
    const taskDeletionsRef = collection(db, 'users', uid, 'taskDeletions');
    const settingsDocRef = doc(db, 'users', uid, 'settings', 'prefs');

    let initialTasks = false;
    let initialCats = false;
    let initialDeletions = false;
    let initialTaskDeletions = false;
    let initialMergeStarted = false;
    let initialMergeCompleted = false;
    let pendingRemoteTasksAfterMerge = false;
    let pendingRemoteCatsAfterMerge = false;
    let latestRemoteTasks: Task[] = [];
    let latestRemoteCategories: Category[] = [];
    let remoteSyncSchemaVersion = 0;
    let schemaVersionStamped = false;
    const deletedCategoryIds = new Set<string>();
    const confirmedDeletionIds = new Set<string>();
    const deletionSyncInProgress = new Map<string, Promise<void>>();
    const cloudCategoryDeleteInFlight = new Map<string, Promise<void>>();
    const deletedTaskIds = new Set<string>();
    const confirmedTaskDeletionIds = new Set<string>();
    const taskDeletionSyncInProgress = new Map<string, Promise<void>>();
    const cloudTaskDeleteInFlight = new Map<string, Promise<void>>();

    const notifyVersionSkewOnce = (msg: string) => {
      if (!isActive || versionWarningShownRef.current) return;
      versionWarningShownRef.current = true;
      showToastRef.current(msg);
    };

    const markSynced = () => {
      if (!isActive) return;
      const timeStr = new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
      setSyncStatus('synced');
      setSyncStatusMsg(`Live Synced at ${timeStr} ✓`);
    };

    const deleteCloudCategoryForTombstone = (categoryId: string): Promise<void> => {
      const existing = cloudCategoryDeleteInFlight.get(categoryId);
      if (existing) return existing;
      const promise = deleteCategoryFromCloud(categoryId, uid).finally(() => {
        if (cloudCategoryDeleteInFlight.get(categoryId) === promise) {
          cloudCategoryDeleteInFlight.delete(categoryId);
        }
      });
      cloudCategoryDeleteInFlight.set(categoryId, promise);
      return promise;
    };

    const deleteCloudTaskForTombstone = (taskId: string): Promise<void> => {
      const existing = cloudTaskDeleteInFlight.get(taskId);
      if (existing) return existing;
      const promise = deleteTaskFromCloud(taskId, uid).finally(() => {
        if (cloudTaskDeleteInFlight.get(taskId) === promise) {
          cloudTaskDeleteInFlight.delete(taskId);
        }
      });
      cloudTaskDeleteInFlight.set(taskId, promise);
      return promise;
    };

    const removeDeletedLocalCategories = async (
      categoryIds: Iterable<string>,
      syncSettings = true
    ) => {
      const ids = new Set(categoryIds);
      if (ids.size === 0 || !isActive) return;
      for (const categoryId of ids) await dbService.deleteCategory(categoryId);
      if (!isActive) return;
      setCategories((prev) => prev.filter((category) => !ids.has(category.id)));
      setSettings((prev) => {
        if (!ids.has(prev.activeTab)) return prev;
        const next = {
          ...prev,
          activeTab: 'all',
          syncSchemaVersion: Math.max(prev.syncSchemaVersion ?? 0, CURRENT_SYNC_SCHEMA_VERSION),
          updatedAt: new Date().toISOString(),
        };
        const saveSettings = async () => {
          await dbService.saveSettings(next);
          if (syncSettings) await pushSettingsToCloud(next, uid);
        };
        void saveSettings().catch((error) => {
          console.error('Failed to update settings after category deletion:', error);
          if (isActive) {
            setSyncStatus('error');
            setSyncStatusMsg(
              `Settings sync failed: ${error instanceof Error ? error.message : String(error)}`
            );
          }
        });
        return next;
      });
    };

    const removeDeletedLocalTasks = async (taskIds: Iterable<string>) => {
      const ids = new Set(taskIds);
      if (ids.size === 0 || !isActive) return;
      for (const taskId of ids) await dbService.deleteTask(taskId);
      if (!isActive) return;
      setTasks((prev) => prev.filter((task) => !ids.has(task.id)));
    };

    const syncCategoryDeletion = (deletion: CategoryDeletion): Promise<void> => {
      const existingSync = deletionSyncInProgress.get(deletion.categoryId);
      if (existingSync) return existingSync;

      const syncPromise = (async () => {
        await pushCategoryDeletionToCloud(deletion, uid);
        deletedCategoryIds.add(deletion.categoryId);
        confirmedDeletionIds.add(deletion.categoryId);
        await removeDeletedLocalCategories([deletion.categoryId]);
        await deleteCloudCategoryForTombstone(deletion.categoryId);
      })();
      deletionSyncInProgress.set(deletion.categoryId, syncPromise);
      const clearSync = () => {
        if (deletionSyncInProgress.get(deletion.categoryId) === syncPromise) {
          deletionSyncInProgress.delete(deletion.categoryId);
        }
      };
      void syncPromise.then(clearSync, clearSync);
      return syncPromise;
    };

    const syncPendingCategoryDeletions = async () => {
      const localDeletions = await dbService.getAllCategoryDeletions();
      for (const deletion of localDeletions) {
        if (deletion.userId === uid && !confirmedDeletionIds.has(deletion.categoryId)) {
          await syncCategoryDeletion(deletion);
        }
      }
    };

    const syncTaskDeletion = (deletion: TaskDeletion): Promise<void> => {
      const existingSync = taskDeletionSyncInProgress.get(deletion.taskId);
      if (existingSync) return existingSync;

      const syncPromise = (async () => {
        await pushTaskDeletionToCloud(deletion, uid);
        deletedTaskIds.add(deletion.taskId);
        confirmedTaskDeletionIds.add(deletion.taskId);
        await removeDeletedLocalTasks([deletion.taskId]);
        await deleteCloudTaskForTombstone(deletion.taskId);
      })();
      taskDeletionSyncInProgress.set(deletion.taskId, syncPromise);
      const clearSync = () => {
        if (taskDeletionSyncInProgress.get(deletion.taskId) === syncPromise) {
          taskDeletionSyncInProgress.delete(deletion.taskId);
        }
      };
      void syncPromise.then(clearSync, clearSync);
      return syncPromise;
    };

    const syncPendingTaskDeletions = async () => {
      const localDeletions = await dbService.getAllTaskDeletions();
      for (const deletion of localDeletions) {
        if (deletion.userId === uid && !confirmedTaskDeletionIds.has(deletion.taskId)) {
          await syncTaskDeletion(deletion);
        }
      }
    };

    const applyRemoteTasks = async (remoteTasks: Task[]) => {
      if (!isActive) return;
      const resurrectedTasks = remoteTasks.filter((task) => deletedTaskIds.has(task.id));
      if (resurrectedTasks.length > 0) {
        notifyVersionSkewOnce(
          'An older version of Lists on another device restored a deleted task. Please update all devices to the latest version.'
        );
        for (const task of resurrectedTasks) {
          void deleteCloudTaskForTombstone(task.id).catch((error) => {
            console.warn('Failed to re-delete resurrected task:', error);
          });
        }
      }

      const activeRemoteTasks = remoteTasks.filter((task) => !deletedTaskIds.has(task.id));
      setTasks(activeRemoteTasks);
      setLastCloudTaskCount(activeRemoteTasks.length);
      const remoteIds = new Set(activeRemoteTasks.map((t) => t.id));
      const existingLocal = await dbService.getAllTasks();
      for (const localTask of existingLocal) {
        if (!remoteIds.has(localTask.id)) {
          await dbService.deleteTask(localTask.id);
        }
      }
      for (const t of activeRemoteTasks) {
        await dbService.putTask(t);
      }
    };

    const applyRemoteCategories = async (remoteCats: Category[]) => {
      if (!isActive) return;
      const resurrectedCategories = remoteCats.filter((category) =>
        deletedCategoryIds.has(category.id)
      );
      if (resurrectedCategories.length > 0) {
        notifyVersionSkewOnce(
          'An older version of Lists on another device restored a deleted tab. Please update all devices to the latest version.'
        );
        for (const category of resurrectedCategories) {
          void deleteCloudCategoryForTombstone(category.id).catch((error) => {
            console.warn('Failed to re-delete resurrected category:', error);
          });
        }
      }

      const sorted = remoteCats
        .filter((category) => !deletedCategoryIds.has(category.id))
        .sort((a, b) => (a.sortPosition ?? 0) - (b.sortPosition ?? 0));
      const categoriesByName = new Map<string, Category>();
      const categoryIdMap = new Map<string, string>();
      const uniqueCategories: Category[] = [];

      for (const category of sorted) {
        const nameKey = category.name.trim().toLowerCase();
        const existing = categoriesByName.get(nameKey);
        if (existing) {
          categoryIdMap.set(category.id, existing.id);
        } else {
          categoriesByName.set(nameKey, category);
          categoryIdMap.set(category.id, category.id);
          uniqueCategories.push(category);
        }
      }
      const duplicateCategoryIds = new Set(
        sorted
          .filter((category) => categoryIdMap.get(category.id) !== category.id)
          .map((category) => category.id)
      );

      setCategories(uniqueCategories);
      const uniqueIds = new Set(uniqueCategories.map((c) => c.id));
      const existingLocalCats = await dbService.getAllCategories();
      for (const localCat of existingLocalCats) {
        if (!uniqueIds.has(localCat.id)) {
          await dbService.deleteCategory(localCat.id);
        }
      }
      for (const category of uniqueCategories) await dbService.putCategory(category);

      if (duplicateCategoryIds.size > 0 && isActive) {
        const localTasks = await dbService.getAllTasks();
        const existingTasksById = new Map(localTasks.map((task) => [task.id, task]));
        const lastPositionByCategory = new Map<string, number>();
        for (const task of localTasks) {
          if (!duplicateCategoryIds.has(task.categoryId)) {
            lastPositionByCategory.set(
              task.categoryId,
              Math.max(lastPositionByCategory.get(task.categoryId) ?? -1, task.sortPosition ?? -1)
            );
          }
        }
        const movedTasks = localTasks
          .filter((task) => duplicateCategoryIds.has(task.categoryId))
          .sort((a, b) => (a.sortPosition ?? 0) - (b.sortPosition ?? 0));
        const movedTaskIds = new Set(movedTasks.map((task) => task.id));
        const remappedTasks = localTasks.map((task) => {
          const categoryId = categoryIdMap.get(task.categoryId) || task.categoryId;
          if (!duplicateCategoryIds.has(task.categoryId)) {
            return categoryId === task.categoryId ? task : { ...task, categoryId };
          }
          const nextPosition = (lastPositionByCategory.get(categoryId) ?? -1) + 1;
          lastPositionByCategory.set(categoryId, nextPosition);
          return { ...task, categoryId, sortPosition: nextPosition };
        });

        setTasks(remappedTasks);
        for (const task of remappedTasks) {
          if (
            movedTaskIds.has(task.id) ||
            existingTasksById.get(task.id)?.categoryId !== task.categoryId
          ) {
            await dbService.putTask(task);
          }
        }
        setSettings((prev) => {
          const activeTab = categoryIdMap.get(prev.activeTab) || prev.activeTab;
          if (activeTab === prev.activeTab) return prev;
          const updated = { ...prev, activeTab };
          void dbService.saveSettings(updated);
          void pushSettingsToCloud(updated, uid).catch((err) => {
            console.error('Failed to sync activeTab after category dedup:', err);
          });
          return updated;
        });
        for (const categoryId of duplicateCategoryIds) {
          await deleteCategoryFromCloud(categoryId, uid);
        }
        for (const task of remappedTasks) {
          if (movedTaskIds.has(task.id)) await pushTaskToCloud(task, uid);
        }
      }
    };

    const mergeInitialLocalData = async () => {
      if (
        !isActive ||
        !initialTasks ||
        !initialCats ||
        !initialDeletions ||
        !initialTaskDeletions ||
        initialMergeStarted
      ) {
        return;
      }
      initialMergeStarted = true;
      const snapshotRemoteTasks = [...latestRemoteTasks];
      const snapshotRemoteCategories = [...latestRemoteCategories];

      try {
        const [localTasks, allLocalCategories, localCategoryDeletions, localTaskDeletions] =
          await Promise.all([
            dbService.getAllTasks(),
            dbService.getAllCategories(),
            dbService.getAllCategoryDeletions(),
            dbService.getAllTaskDeletions(),
          ]);
        if (!isActive) return;

        for (const deletion of localCategoryDeletions) {
          if (deletion.userId === uid) {
            deletedCategoryIds.add(deletion.categoryId);
            if (!confirmedDeletionIds.has(deletion.categoryId)) {
              try {
                await syncCategoryDeletion(deletion);
              } catch (deletionError) {
                console.warn(
                  'Skipping pending category deletion sync during initial merge:',
                  deletionError
                );
              }
            }
          }
        }

        for (const deletion of localTaskDeletions) {
          if (deletion.userId === uid) {
            deletedTaskIds.add(deletion.taskId);
            if (!confirmedTaskDeletionIds.has(deletion.taskId)) {
              try {
                await syncTaskDeletion(deletion);
              } catch (deletionError) {
                console.warn(
                  'Skipping pending task deletion sync during initial merge:',
                  deletionError
                );
              }
            }
          }
        }

        // Re-delete any remote categories or tasks that have tombstones (e.g. uploaded by an older app)
        for (const remoteCat of snapshotRemoteCategories) {
          if (deletedCategoryIds.has(remoteCat.id)) {
            void deleteCloudCategoryForTombstone(remoteCat.id).catch((err) => {
              console.warn('Failed to clean up tombstoned remote category during merge:', err);
            });
          }
        }
        for (const remoteTask of snapshotRemoteTasks) {
          if (deletedTaskIds.has(remoteTask.id)) {
            void deleteCloudTaskForTombstone(remoteTask.id).catch((err) => {
              console.warn('Failed to clean up tombstoned remote task during merge:', err);
            });
          }
        }

        const localCategories = allLocalCategories.filter(
          (category) => !deletedCategoryIds.has(category.id) && !isAiStudioDemoId(category.id)
        );
        const remoteCategories = snapshotRemoteCategories
          .filter((category) => !deletedCategoryIds.has(category.id))
          .sort((a, b) => (a.sortPosition ?? 0) - (b.sortPosition ?? 0));
        const categoryIdMap = new Map<string, string>();
        const categoriesByName = new Map<string, Category>();
        const mergedCategoriesById = new Map<string, Category>();
        const mergedCategories: Category[] = [];
        const categoriesToPushToCloud = new Set<string>();
        let nextCategoryPosition =
          remoteCategories.reduce((max, category) => Math.max(max, category.sortPosition ?? -1), -1) +
          1;

        for (const category of remoteCategories) {
          const nameKey = category.name.trim().toLowerCase();
          const existing = categoriesByName.get(nameKey);
          if (existing) {
            categoryIdMap.set(category.id, existing.id);
            continue;
          }
          categoriesByName.set(nameKey, category);
          mergedCategoriesById.set(category.id, category);
          categoryIdMap.set(category.id, category.id);
          mergedCategories.push(category);
        }

        const duplicateRemoteCategoryIds = remoteCategories
          .filter((category) => categoryIdMap.get(category.id) !== category.id)
          .map((category) => category.id);

        for (const category of localCategories) {
          // Match by category ID FIRST so renames on another device are preserved instead of overwritten
          const mappedRemoteId = categoryIdMap.get(category.id);
          if (mappedRemoteId) {
            const remoteCategory = mergedCategoriesById.get(mappedRemoteId);
            if (remoteCategory && mappedRemoteId === category.id) {
              const localMs = parseTimestampMs(category.updatedAt);
              const remoteMs = parseTimestampMs(remoteCategory.updatedAt);
              if (localMs > remoteMs) {
                const newNameKey = category.name.trim().toLowerCase();
                const conflictingCategory = categoriesByName.get(newNameKey);
                if (!conflictingCategory || conflictingCategory.id === category.id) {
                  const oldNameKey = remoteCategory.name.trim().toLowerCase();
                  if (oldNameKey !== newNameKey) {
                    categoriesByName.delete(oldNameKey);
                  }
                  categoriesByName.set(newNameKey, category);
                  mergedCategoriesById.set(category.id, category);
                  const idx = mergedCategories.findIndex((c) => c.id === category.id);
                  if (idx !== -1) mergedCategories[idx] = category;
                  categoriesToPushToCloud.add(category.id);
                }
              }
            }
            continue;
          }

          // Fallback to matching by name only for genuinely local-only IDs
          const nameKey = category.name.trim().toLowerCase();
          const cloudCategory = categoriesByName.get(nameKey);
          if (cloudCategory) {
            categoryIdMap.set(category.id, cloudCategory.id);
            continue;
          }

          const mergedCategory = {
            ...category,
            sortPosition: nextCategoryPosition++,
          };
          categoriesByName.set(nameKey, mergedCategory);
          mergedCategoriesById.set(mergedCategory.id, mergedCategory);
          categoryIdMap.set(category.id, category.id);
          mergedCategories.push(mergedCategory);
          categoriesToPushToCloud.add(mergedCategory.id);
        }

        const resolveCategoryId = (catId?: string): string => {
          if (!catId || deletedCategoryIds.has(catId)) return '';
          return categoryIdMap.get(catId) || catId;
        };

        const activeRemoteTasks = snapshotRemoteTasks.filter(
          (task) => !deletedTaskIds.has(task.id)
        );
        const activeLocalTasks = localTasks
          .map(migrateTaskEstimatedTime)
          .filter((task) => !deletedTaskIds.has(task.id) && !isAiStudioDemoId(task.id));
        const localTasksById = new Map(activeLocalTasks.map((task) => [task.id, task]));
        const remoteTaskIds = new Set(activeRemoteTasks.map((task) => task.id));
        const tasksToPushToCloud = new Set<string>();

        const mergedTasks: Task[] = activeRemoteTasks.map((remoteTask) => {
          const localTask = localTasksById.get(remoteTask.id);
          if (
            localTask &&
            parseTimestampMs(localTask.updatedAt) > parseTimestampMs(remoteTask.updatedAt)
          ) {
            const remappedCategoryId = resolveCategoryId(localTask.categoryId);
            const winningLocalTask =
              remappedCategoryId !== localTask.categoryId
                ? { ...localTask, categoryId: remappedCategoryId }
                : localTask;
            tasksToPushToCloud.add(winningLocalTask.id);
            return winningLocalTask;
          }

          const remappedCategoryId = resolveCategoryId(remoteTask.categoryId);
          if (remappedCategoryId !== remoteTask.categoryId) {
            tasksToPushToCloud.add(remoteTask.id);
            return { ...remoteTask, categoryId: remappedCategoryId };
          }
          return remoteTask;
        });

        let nextSortPosition =
          mergedTasks.reduce((max, task) => Math.max(max, task.sortPosition ?? 0), -1) + 1;
        const localOnlyTasks = activeLocalTasks
          .filter((task) => !remoteTaskIds.has(task.id))
          .sort((a, b) => (a.sortPosition ?? 0) - (b.sortPosition ?? 0))
          .map((task) => {
            tasksToPushToCloud.add(task.id);
            return {
              ...task,
              categoryId: resolveCategoryId(task.categoryId),
              sortPosition: nextSortPosition++,
            };
          });
        mergedTasks.push(...localOnlyTasks);

        if (!isActive) return;
        setCategories(mergedCategories);
        setTasks(mergedTasks);
        setLastCloudTaskCount(mergedTasks.length);

        const mergedCategoryIds = new Set(mergedCategories.map((c) => c.id));
        for (const localCat of allLocalCategories) {
          if (!mergedCategoryIds.has(localCat.id)) {
            await dbService.deleteCategory(localCat.id);
          }
        }
        const mergedTaskIds = new Set(mergedTasks.map((t) => t.id));
        for (const localTask of localTasks) {
          if (!mergedTaskIds.has(localTask.id)) {
            await dbService.deleteTask(localTask.id);
          }
        }
        for (const category of mergedCategories) await dbService.putCategory(category);
        for (const task of mergedTasks) await dbService.putTask(task);

        for (const categoryId of duplicateRemoteCategoryIds) {
          await deleteCategoryFromCloud(categoryId, uid);
        }
        for (const category of mergedCategories) {
          if (categoriesToPushToCloud.has(category.id)) {
            await pushCategoryToCloud(category, uid);
          }
        }
        for (const task of mergedTasks) {
          if (tasksToPushToCloud.has(task.id)) {
            await pushTaskToCloud(task, uid);
          }
        }

        initialMergeCompleted = true;

        // Apply any newer remote snapshots that arrived while mergeInitialLocalData was running
        if (pendingRemoteCatsAfterMerge) {
          pendingRemoteCatsAfterMerge = false;
          await applyRemoteCategories(latestRemoteCategories);
        }
        if (pendingRemoteTasksAfterMerge) {
          pendingRemoteTasksAfterMerge = false;
          await applyRemoteTasks(latestRemoteTasks);
        }
        markSynced();
      } catch (error) {
        initialMergeStarted = false;
        console.error('Failed to merge local data with cloud data:', error);
        if (isActive) {
          setSyncStatus('error');
          setSyncStatusMsg(
            `Cloud merge error: ${error instanceof Error ? error.message : String(error)}`
          );
        }
      }
    };

    const unsubDeletions = onSnapshot(
      categoryDeletionsRef,
      async (snapshot) => {
        if (!isActive) return;
        const cloudDeletions: CategoryDeletion[] = [];
        const serverDeletions: CategoryDeletion[] = [];
        snapshot.forEach((docSnap) => {
          const categoryId = docSnap.id;
          const deletion: CategoryDeletion = {
            id: `${uid}:${categoryId}`,
            categoryId,
            userId: uid,
            deletedAt: String(docSnap.data().deletedAt || new Date().toISOString()),
          };
          cloudDeletions.push(deletion);
          deletedCategoryIds.add(categoryId);
          if (!docSnap.metadata.hasPendingWrites) {
            confirmedDeletionIds.add(categoryId);
            serverDeletions.push(deletion);
          }
        });

        for (const deletion of cloudDeletions) {
          await dbService.putCategoryDeletion(deletion);
        }
        await removeDeletedLocalCategories(deletedCategoryIds, !snapshot.metadata.fromCache);

        if (!snapshot.metadata.fromCache && !snapshot.metadata.hasPendingWrites) {
          try {
            const remoteCategoryIdSet = new Set(latestRemoteCategories.map((c) => c.id));
            for (const deletion of serverDeletions) {
              if (remoteCategoryIdSet.has(deletion.categoryId)) {
                await deleteCloudCategoryForTombstone(deletion.categoryId);
              }
            }
            await syncPendingCategoryDeletions();
          } catch (error) {
            console.error('Failed to synchronize category deletions:', error);
          }
          initialDeletions = true;
          await mergeInitialLocalData();
        }
      },
      (error) => {
        console.warn('Category deletion sync error (continuing category & task sync):', error);
        try {
          handleFirestoreError(error, OperationType.GET, `users/${uid}/categoryDeletions`);
        } catch (e) {
          console.warn('Category deletion sync error details:', e);
        }
        // Never deadlock category or task syncing if categoryDeletions listener errors
        initialDeletions = true;
        void mergeInitialLocalData();
      }
    );

    const unsubTaskDeletions = onSnapshot(
      taskDeletionsRef,
      async (snapshot) => {
        if (!isActive) return;
        const cloudDeletions: TaskDeletion[] = [];
        const serverDeletions: TaskDeletion[] = [];
        snapshot.forEach((docSnap) => {
          const taskId = docSnap.id;
          const deletion: TaskDeletion = {
            id: `${uid}:${taskId}`,
            taskId,
            userId: uid,
            deletedAt: String(docSnap.data().deletedAt || new Date().toISOString()),
          };
          cloudDeletions.push(deletion);
          deletedTaskIds.add(taskId);
          if (!docSnap.metadata.hasPendingWrites) {
            confirmedTaskDeletionIds.add(taskId);
            serverDeletions.push(deletion);
          }
        });

        for (const deletion of cloudDeletions) {
          await dbService.putTaskDeletion(deletion);
        }
        await removeDeletedLocalTasks(deletedTaskIds);

        if (!snapshot.metadata.fromCache && !snapshot.metadata.hasPendingWrites) {
          try {
            const remoteTaskIdSet = new Set(latestRemoteTasks.map((t) => t.id));
            for (const deletion of serverDeletions) {
              if (remoteTaskIdSet.has(deletion.taskId)) {
                await deleteCloudTaskForTombstone(deletion.taskId);
              }
            }
            await syncPendingTaskDeletions();
          } catch (error) {
            console.error('Failed to synchronize task deletions:', error);
          }
          initialTaskDeletions = true;
          await mergeInitialLocalData();
        }
      },
      (error) => {
        console.warn('Task deletion sync error (continuing category & task sync):', error);
        try {
          handleFirestoreError(error, OperationType.GET, `users/${uid}/taskDeletions`);
        } catch (e) {
          console.warn('Task deletion sync error details:', e);
        }
        // Never deadlock category or task syncing if taskDeletions listener errors
        initialTaskDeletions = true;
        void mergeInitialLocalData();
      }
    );

    const unsubTasks = onSnapshot(
      tasksRef,
      async (snapshot) => {
        if (!isActive) return;
        const hasPending = snapshot.metadata.hasPendingWrites;
        const remoteTasks: Task[] = [];
        const migratedRemoteTasks: Task[] = [];
        snapshot.forEach((docSnap) => {
          const rawTask = { id: docSnap.id, ...docSnap.data() } as Task;
          const task = migrateTaskEstimatedTime(rawTask);
          remoteTasks.push(task);
          if (rawTask.estimatedTimeUnit !== 'minutes' && !deletedTaskIds.has(task.id)) {
            migratedRemoteTasks.push(task);
          }
        });

        if (
          migratedRemoteTasks.length > 0 &&
          remoteSyncSchemaVersion >= CURRENT_SYNC_SCHEMA_VERSION &&
          !snapshot.metadata.fromCache
        ) {
          notifyVersionSkewOnce(
            'An older version of Lists on another device is syncing legacy task formats. Please update all devices.'
          );
        }

        try {
          for (const task of migratedRemoteTasks) await pushTaskToCloud(task, uid);
        } catch (error) {
          console.error('Failed to migrate cloud task estimates:', error);
          if (isActive) {
            setSyncStatus('error');
            setSyncStatusMsg(
              `Cloud estimate migration failed: ${
                error instanceof Error ? error.message : String(error)
              }`
            );
          }
          return;
        }

        const isFirst = !initialTasks;
        if (!snapshot.metadata.fromCache) {
          initialTasks = true;
        }
        latestRemoteTasks = remoteTasks;
        setLastCloudTaskCount(remoteTasks.filter((t) => !deletedTaskIds.has(t.id)).length);

        if (!initialMergeCompleted) {
          if (initialMergeStarted && !snapshot.metadata.fromCache && !hasPending) {
            pendingRemoteTasksAfterMerge = true;
          }
          await mergeInitialLocalData();
        } else if ((!hasPending || isFirst) && !snapshot.metadata.fromCache) {
          await applyRemoteTasks(remoteTasks);
          markSynced();
        }
      },
      (error) => {
        if (isActive) {
          setSyncStatus('error');
          setSyncStatusMsg(`Sync error: ${error.message}`);
        }
        try {
          handleFirestoreError(error, OperationType.GET, `users/${uid}/tasks`);
        } catch (e) {
          console.warn('Tasks sync error:', e);
        }
      }
    );

    const unsubCats = onSnapshot(
      categoriesRef,
      async (snapshot) => {
        if (!isActive) return;
        const hasPending = snapshot.metadata.hasPendingWrites;
        const remoteCats: Category[] = [];
        snapshot.forEach((docSnap) => {
          remoteCats.push({ id: docSnap.id, ...docSnap.data() } as Category);
        });

        const isFirst = !initialCats;
        if (!snapshot.metadata.fromCache) {
          initialCats = true;
        }
        latestRemoteCategories = remoteCats;

        if (!initialMergeCompleted) {
          if (initialMergeStarted && !snapshot.metadata.fromCache && !hasPending) {
            pendingRemoteCatsAfterMerge = true;
          }
          await mergeInitialLocalData();
        } else if ((!hasPending || isFirst) && !snapshot.metadata.fromCache) {
          try {
            await applyRemoteCategories(remoteCats);
            markSynced();
          } catch (error) {
            console.error('Failed to apply remote categories:', error);
            if (isActive) {
              setSyncStatus('error');
              setSyncStatusMsg(
                `Category sync error: ${error instanceof Error ? error.message : String(error)}`
              );
            }
          }
        }
      },
      (error) => {
        if (isActive) {
          setSyncStatus('error');
          setSyncStatusMsg(`Category sync error: ${error.message}`);
        }
        try {
          handleFirestoreError(error, OperationType.GET, `users/${uid}/categories`);
        } catch (e) {
          console.warn('Categories sync error:', e);
        }
      }
    );

    const unsubSettings = onSnapshot(
      settingsDocRef,
      async (docSnap) => {
        if (!isActive) return;
        if (docSnap.exists() && !docSnap.metadata.hasPendingWrites) {
          const remoteSettings = docSnap.data() as Partial<Settings>;
          const remoteVersion =
            typeof remoteSettings.syncSchemaVersion === 'number'
              ? remoteSettings.syncSchemaVersion
              : 0;
          remoteSyncSchemaVersion = Math.max(remoteSyncSchemaVersion, remoteVersion);
          if (remoteVersion > CURRENT_SYNC_SCHEMA_VERSION) {
            notifyVersionSkewOnce(
              'A newer version of Lists is syncing to your account. Please update this device.'
            );
          }

          const shouldUpgradeSchemaVersion =
            !docSnap.metadata.fromCache &&
            !schemaVersionStamped &&
            remoteVersion < CURRENT_SYNC_SCHEMA_VERSION;
          if (shouldUpgradeSchemaVersion) {
            schemaVersionStamped = true;
          }

          setSettings((prev) => {
            const merged: Settings = {
              ...prev,
              ...remoteSettings,
              syncSchemaVersion: Math.max(
                prev.syncSchemaVersion ?? 0,
                remoteVersion,
                CURRENT_SYNC_SCHEMA_VERSION
              ),
            };
            void dbService.saveSettings(merged);
            if (shouldUpgradeSchemaVersion) {
              void pushSettingsToCloud(merged, uid).catch((err) => {
                console.warn('Failed to stamp sync schema version in cloud settings:', err);
              });
            }
            return merged;
          });
        }
      },
      (error) => {
        try {
          handleFirestoreError(error, OperationType.GET, `users/${uid}/settings/prefs`);
        } catch (e) {
          console.warn('Settings sync error:', e);
        }
      }
    );

    return () => {
      isActive = false;
      unsubTasks();
      unsubCats();
      unsubDeletions();
      unsubTaskDeletions();
      unsubSettings();
    };
  }, [cloudUser]);

  useEffect(() => {
    if (!tasksLoaded || !isAndroidNative()) return;
    const syncReminders = () => {
      const hasUpcomingReminder = tasks.some((task) => {
        const reminderTime = task.reminderAt ? new Date(task.reminderAt).getTime() : NaN;
        return (
          !task.completed &&
          !task.isSubheading &&
          !task.reminderFired &&
          Number.isFinite(reminderTime) &&
          reminderTime > Date.now()
        );
      });
      void synchronizeAndroidReminders(tasks)
        .then((exactAlarmsEnabled) => {
          if (exactAlarmsEnabled || !hasUpcomingReminder) {
            reminderPermissionWarningShownRef.current = false;
          } else if (!reminderPermissionWarningShownRef.current) {
            reminderPermissionWarningShownRef.current = true;
            showToast(
              'Android reminders may be delayed or blocked. Allow notifications and Alarms & reminders for Lists in Android settings.'
            );
          }
        })
        .catch((error) => {
          console.error('Failed to synchronize Android reminders:', error);
          showToast('Android reminders could not be updated');
        });
    };

    const syncWhenVisible = () => {
      if (document.visibilityState === 'visible') syncReminders();
    };
    syncReminders();
    document.addEventListener('visibilitychange', syncWhenVisible);
    window.addEventListener('focus', syncWhenVisible);
    return () => {
      document.removeEventListener('visibilitychange', syncWhenVisible);
      window.removeEventListener('focus', syncWhenVisible);
    };
  }, [tasks, tasksLoaded, showToast]);

  // Reminder checking interval
  const checkPendingReminders = useCallback(() => {
    const now = Date.now();
    tasks.forEach((task) => {
      if (task.completed || task.isSubheading || !task.reminderAt || task.reminderFired) {
        return;
      }
      const timeMs = new Date(task.reminderAt).getTime();
      if (!isNaN(timeMs) && now >= timeMs) {
        // Fire reminder
        playReminderChime();
        setActiveReminderTask(task);

        // Update task state as fired
        const updated = { ...task, reminderFired: true, updatedAt: new Date().toISOString() };
        dbService.putTask(updated);
        setTasks((prev) => prev.map((t) => (t.id === task.id ? updated : t)));
        if (cloudUser) {
          pushTaskToCloud(updated, cloudUser.uid);
        }

        // Web Notifications API
        if ('Notification' in window && Notification.permission === 'granted') {
          const appName = settings.appName || 'Lists';
          const notifTitle = `Reminder: ${task.name}`;
          const notifOptions: NotificationOptions = {
            body: `${appName} • ${task.dueDate ? `Due ${task.dueDate} • ` : ''}Importance ${task.importance}/5`,
            icon: './icons/icon-512.png',
            badge: './icons/notification.png',
            tag: `task-reminder-${task.id}`,
            data: { taskId: task.id },
          };
          try {
            const notif = new Notification(notifTitle, notifOptions);
            notif.onclick = () => {
              window.focus();
              notif.close();
            };
          } catch (_) {}
        }
      }
    });
  }, [tasks, cloudUser, settings.appName]);

  useEffect(() => {
    if (isAndroidNative()) return;
    checkPendingReminders();
    const interval = setInterval(checkPendingReminders, 15000);
    const onVisibility = () => {
      if (!document.hidden) checkPendingReminders();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [checkPendingReminders]);

  // CRUD Operations
  const addTask = useCallback(
    async (data: Partial<Task>) => {
      const name = data.name?.trim() || '';
      const nameKey = name.toLowerCase();
      if (nameKey && tasks.some((task) => task.name.trim().toLowerCase() === nameKey)) {
        showToast(`A task named “${name}” already exists`);
        return false;
      }
      const maxSort = tasks.reduce((max, t) => Math.max(max, t.sortPosition || 0), 0);
      const newTask: Task = {
        id: crypto.randomUUID(),
        name,
        importance: data.importance || 3,
        estimatedTime: data.estimatedTime !== undefined ? data.estimatedTime : 60,
        estimatedTimeUnit: 'minutes',
        dueDate: data.dueDate || '',
        categoryId: data.categoryId || '',
        completed: false,
        sortPosition: maxSort + 1,
        isSubheading: Boolean(data.isSubheading),
        recurrence: data.recurrence || 'none',
        reminderAt: data.reminderAt || '',
        reminderFired: false,
        subtasks: data.subtasks || [],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };

      const notificationPermissionGranted = await ensureReminderPermission(newTask);
      await dbService.putTask(newTask);
      setTasks((prev) => [...prev, newTask]);
      if (cloudUser) {
        runCloudWrite('add task', pushTaskToCloud(newTask, cloudUser.uid));
      }
      showToast(
        notificationPermissionGranted
          ? 'Task added'
          : 'Task added, but Android notifications or exact alarms are disabled; reminders may be delayed'
      );
      return true;
    },
    [tasks, cloudUser, showToast, ensureReminderPermission, runCloudWrite]
  );

  const updateTask = useCallback(
    async (task: Task) => {
      const updated: Task = {
        ...task,
        estimatedTimeUnit: 'minutes',
        updatedAt: new Date().toISOString(),
      };
      const previousTask = tasks.find((existingTask) => existingTask.id === task.id);
      const notificationPermissionGranted =
        updated.reminderAt &&
        updated.reminderAt !== previousTask?.reminderAt &&
        !updated.completed &&
        !updated.isSubheading
          ? await ensureReminderPermission(updated)
          : true;
      await dbService.putTask(updated);
      setTasks((prev) => prev.map((t) => (t.id === task.id ? updated : t)));
      if (cloudUser) {
        runCloudWrite('update task', pushTaskToCloud(updated, cloudUser.uid));
      }
      if (!notificationPermissionGranted) {
        showToast(
          'Task saved, but Android notifications or exact alarms are disabled; reminders may be delayed'
        );
      }
      return notificationPermissionGranted;
    },
    [tasks, cloudUser, showToast, ensureReminderPermission, runCloudWrite]
  );

  const deleteTask = useCallback(
    async (taskId: string) => {
      const deletion: TaskDeletion = {
        id: `${cloudUser?.uid ?? 'local'}:${taskId}`,
        taskId,
        userId: cloudUser?.uid ?? null,
        deletedAt: new Date().toISOString(),
      };
      await dbService.putTaskDeletion(deletion);
      await dbService.deleteTask(taskId);
      setTasks((prev) => prev.filter((t) => t.id !== taskId));
      if (cloudUser) {
        runCloudWrite(
          'delete task',
          (async () => {
            try {
              await pushTaskDeletionToCloud(deletion, cloudUser.uid);
            } catch (tombstoneErr) {
              console.warn('Could not write task deletion tombstone:', tombstoneErr);
            }
            await deleteTaskFromCloud(taskId, cloudUser.uid);
          })()
        );
      }
      showToast('Task deleted');
    },
    [cloudUser, showToast, runCloudWrite]
  );

  const toggleComplete = useCallback(
    async (task: Task) => {
      const isBecomingCompleted = !task.completed;
      const completedAt = isBecomingCompleted ? new Date().toISOString() : null;

      // Handle recurrence when completing
      if (isBecomingCompleted && task.recurrence && task.recurrence !== 'none') {
        const nextDueDate = computeNextRecurrenceDate(task.dueDate || new Date().toISOString().slice(0, 10), task.recurrence);
        const nextReminderAt = task.reminderAt ? computeNextReminderDate(task.reminderAt, task.recurrence) : '';
        const nextSubtasks = (task.subtasks || []).map((s) => ({ ...s, id: crypto.randomUUID(), completed: false }));

        const maxSort = tasks.reduce((max, t) => Math.max(max, t.sortPosition || 0), 0);
        const nextTask: Task = {
          ...task,
          id: crypto.randomUUID(),
          completed: false,
          completedAt: null,
          dueDate: nextDueDate,
          reminderAt: nextReminderAt,
          reminderFired: false,
          subtasks: nextSubtasks,
          sortPosition: maxSort + 1,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        };

        const nextReminderPermissionGranted = await ensureReminderPermission(nextTask);
        await dbService.putTask(nextTask);
        setTasks((prev) => [...prev, nextTask]);
        if (cloudUser) runCloudWrite('add recurring task', pushTaskToCloud(nextTask, cloudUser.uid));
        showToast(
          nextReminderPermissionGranted
            ? `Completed! Next occurrence scheduled for ${nextDueDate || 'next cycle'}`
            : 'Next task created, but Android notifications or exact alarms are disabled; reminders may be delayed'
        );
      }

      const updated: Task = {
        ...task,
        completed: isBecomingCompleted,
        completedAt,
        updatedAt: new Date().toISOString(),
      };

      const notificationPermissionGranted =
        !isBecomingCompleted && updated.reminderAt && !updated.reminderFired
          ? await ensureReminderPermission(updated)
          : true;
      await dbService.putTask(updated);
      setTasks((prev) => prev.map((t) => (t.id === task.id ? updated : t)));
      if (cloudUser) {
        runCloudWrite('toggle complete', pushTaskToCloud(updated, cloudUser.uid));
      }
      if (!notificationPermissionGranted) {
        showToast(
          'Task updated, but Android notifications or exact alarms are disabled; reminders may be delayed'
        );
      }
    },
    [tasks, cloudUser, showToast, ensureReminderPermission, runCloudWrite]
  );

  const reorderTasks = useCallback(
    async (newTasks: Task[]) => {
      const reorderedTasks = newTasks.map((task, index) => ({
        ...task,
        sortPosition: index,
        updatedAt: new Date().toISOString(),
      }));
      setTasks(reorderedTasks);
      for (const t of reorderedTasks) {
        await dbService.putTask(t);
        if (cloudUser) {
          runCloudWrite('reorder tasks', pushTaskToCloud(t, cloudUser.uid));
        }
      }
    },
    [cloudUser, runCloudWrite]
  );

  const moveTaskToCategory = useCallback(
    async (taskId: string, categoryId: string) => {
      const task = tasks.find((t) => t.id === taskId);
      if (!task) return;
      const updated: Task = {
        ...task,
        categoryId,
        updatedAt: new Date().toISOString(),
      };
      await dbService.putTask(updated);
      setTasks((prev) => prev.map((t) => (t.id === taskId ? updated : t)));
      if (cloudUser) runCloudWrite('move task', pushTaskToCloud(updated, cloudUser.uid));
      showToast('Task moved');
    },
    [tasks, cloudUser, showToast, runCloudWrite]
  );

  const convertSubtasksToTasks = useCallback(
    async (task: Task) => {
      if (!task.subtasks || task.subtasks.length === 0) return;
      const subtasks = [...task.subtasks];
      const existingNames = new Set(tasks.map((item) => item.name.trim().toLowerCase()));
      const tasksToCreate = subtasks.filter((subtask) => {
        const nameKey = subtask.title.trim().toLowerCase();
        if (existingNames.has(nameKey)) return false;
        existingNames.add(nameKey);
        return true;
      });
      const taskNamesToCreate = new Set(tasksToCreate.map((subtask) => subtask.id));
      const skippedCount = subtasks.length - tasksToCreate.length;
      if (!tasksToCreate.length) {
        showToast('No tasks created because those names already exist');
        return;
      }
      let maxSort = tasks.reduce((max, t) => Math.max(max, t.sortPosition || 0), 0);

      const created: Task[] = [];
      for (const s of tasksToCreate) {
        maxSort++;
        const nt: Task = {
          id: crypto.randomUUID(),
          name: s.title,
          importance: task.importance,
          estimatedTime: Math.max(1, Math.round(task.estimatedTime / subtasks.length)),
          estimatedTimeUnit: 'minutes',
          dueDate: task.dueDate,
          categoryId: task.categoryId,
          completed: s.completed,
          sortPosition: maxSort,
          subtasks: [],
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        };
        await dbService.putTask(nt);
        if (cloudUser) pushTaskToCloud(nt, cloudUser.uid);
        created.push(nt);
      }

      const clearedTask: Task = {
        ...task,
        subtasks: subtasks.filter((subtask) => !taskNamesToCreate.has(subtask.id)),
        updatedAt: new Date().toISOString(),
      };
      await dbService.putTask(clearedTask);
      if (cloudUser) pushTaskToCloud(clearedTask, cloudUser.uid);

      setTasks((prev) => [...prev.map((t) => (t.id === task.id ? clearedTask : t)), ...created]);
      showToast(
        skippedCount
          ? `Converted ${created.length} subtasks; kept ${skippedCount} duplicate${skippedCount === 1 ? '' : 's'}`
          : `Converted ${created.length} subtasks into tasks`
      );
    },
    [tasks, cloudUser, showToast]
  );

  const addCategory = useCallback(
    async (name: string) => {
      const trimmed = name.trim();
      if (!trimmed) return null;
      const maxSort = categories.reduce((max, c) => Math.max(max, c.sortPosition ?? -1), -1);
      const newCat: Category = {
        id: crypto.randomUUID(),
        name: trimmed,
        sortPosition: maxSort + 1,
        updatedAt: new Date().toISOString(),
      };
      await dbService.putCategory(newCat);
      setCategories((prev) => [...prev, newCat]);
      if (cloudUser) {
        runCloudWrite('add tab', pushCategoryToCloud(newCat, cloudUser.uid));
      }
      showToast(`Tab “${trimmed}” created`);
      return newCat.id;
    },
    [categories, cloudUser, showToast, runCloudWrite]
  );

  const updateCategory = useCallback(
    async (category: Category) => {
      const updated: Category = {
        ...category,
        updatedAt: new Date().toISOString(),
      };
      await dbService.putCategory(updated);
      setCategories((prev) => prev.map((c) => (c.id === category.id ? updated : c)));
      if (cloudUser) {
        runCloudWrite('update tab', pushCategoryToCloud(updated, cloudUser.uid));
      }
    },
    [cloudUser, runCloudWrite]
  );

  const deleteCategory = useCallback(
    async (categoryId: string) => {
      const deletion: CategoryDeletion = {
        id: `${cloudUser?.uid ?? 'local'}:${categoryId}`,
        categoryId,
        userId: cloudUser?.uid ?? null,
        deletedAt: new Date().toISOString(),
      };
      await dbService.putCategoryDeletion(deletion);
      await dbService.deleteCategory(categoryId);
      setCategories((prev) => prev.filter((c) => c.id !== categoryId));
      if (cloudUser) {
        void (async () => {
          try {
            await pushCategoryDeletionToCloud(deletion, cloudUser.uid);
          } catch (tombstoneErr) {
            console.warn('Could not write category deletion tombstone:', tombstoneErr);
          }
          await deleteCategoryFromCloud(categoryId, cloudUser.uid);
        })().catch((error) => {
          console.error('Failed to synchronize deleted category:', error);
          showToast('Tab removed locally; cloud deletion will retry when connected');
        });
      }
      setSettings((prev) => {
        if (prev.activeTab === categoryId) {
          const next = { ...prev, activeTab: 'all' };
          void dbService.saveSettings(next).catch((error) => {
            console.error('Failed to save settings after category deletion:', error);
            showToast('Tab removed, but settings could not be saved');
          });
          return next;
        }
        return prev;
      });
      showToast('Tab removed');
    },
    [cloudUser, showToast]
  );

  const reorderCategories = useCallback(
    async (newCats: Category[]) => {
      setCategories(newCats);
      for (let i = 0; i < newCats.length; i++) {
        const c = { ...newCats[i], sortPosition: i, updatedAt: new Date().toISOString() };
        await dbService.putCategory(c);
        if (cloudUser) {
          runCloudWrite('reorder tabs', pushCategoryToCloud(c, cloudUser.uid));
        }
      }
    },
    [cloudUser, runCloudWrite]
  );

  const updateSettings = useCallback(
    async (partial: Partial<Settings>) => {
      setSettings((prev) => {
        const next: Settings = {
          ...prev,
          ...partial,
          syncSchemaVersion: Math.max(prev.syncSchemaVersion ?? 0, CURRENT_SYNC_SCHEMA_VERSION),
          updatedAt: new Date().toISOString(),
        };
        void dbService.saveSettings(next);
        if (cloudUser) {
          runCloudWrite('update settings', pushSettingsToCloud(next, cloudUser.uid));
        }
        return next;
      });
    },
    [cloudUser, runCloudWrite]
  );

  const bulkAddTasks = useCallback(
    async (lines: string[], targetCategoryId: string) => {
      const validLines = lines.map((l) => l.trim()).filter(Boolean);
      if (!validLines.length) return 0;

      let maxSort = tasks.reduce((max, t) => Math.max(max, t.sortPosition || 0), 0);
      const existingNames = new Set(tasks.map((task) => task.name.trim().toLowerCase()));
      const newTasks: Task[] = [];

      for (const line of validLines) {
        const nameKey = line.toLowerCase();
        if (existingNames.has(nameKey)) continue;
        existingNames.add(nameKey);
        maxSort++;
        const t: Task = {
          id: crypto.randomUUID(),
          name: line,
          importance: 3,
          estimatedTime: 60,
          estimatedTimeUnit: 'minutes',
          dueDate: '',
          categoryId: targetCategoryId || '',
          completed: false,
          sortPosition: maxSort,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        };
        await dbService.putTask(t);
        if (cloudUser) pushTaskToCloud(t, cloudUser.uid);
        newTasks.push(t);
      }

      setTasks((prev) => [...prev, ...newTasks]);
      const skipped = validLines.length - newTasks.length;
      showToast(
        skipped
          ? `Added ${newTasks.length} tasks; skipped ${skipped} duplicate${skipped === 1 ? '' : 's'}`
          : `Added ${newTasks.length} tasks`
      );
      return newTasks.length;
    },
    [tasks, cloudUser, showToast]
  );

  // Cloud Actions
  const connectCloud = useCallback(async () => {
    try {
      setSyncStatus('connecting');
      setSyncStatusMsg('Opening Google sign-in window...');
      const user = await signInCloudWithGoogle();
      setCloudUser(user);
      setSyncStatus('synced');
      setSyncStatusMsg(`Connected as ${user.email} ✓`);
      showToast(`Connected as ${user.displayName || user.email}`);
    } catch (err: unknown) {
      console.error('Cloud connect error:', err);
      const errorObject = typeof err === 'object' && err !== null ? err : null;
      const errorCode =
        errorObject && 'code' in errorObject ? String(errorObject.code) : '';
      const errorMessage =
        errorObject && 'message' in errorObject
          ? String(errorObject.message)
          : String(err);
      let msg = errorMessage || 'Failed to sign in';
      if (
        errorCode === '10' ||
        /^10\b/.test(errorMessage.trim()) ||
        errorMessage.includes('ApiException: 10')
      ) {
        msg =
          'Google sign-in error 10 (DEVELOPER_ERROR): Ensure SHA-1 (CF:93:CC:40:D2:59:8C:10:28:AE:BE:06:CC:26:3C:A9:E3:50:70:0B) is added to your com.mikeb747.lists Android app in Firebase Console, delete any duplicate com.mikeb747.lists app entry, and update FIREBASE_ANDROID_GOOGLE_SERVICES_JSON with a freshly downloaded google-services.json.';
      } else if (errorCode === 'auth/popup-blocked') {
        msg = 'Popup was blocked by your browser. Please allow popups.';
      } else if (errorCode === 'auth/popup-closed-by-user') {
        msg = 'Sign-in cancelled.';
      }
      setSyncStatus('error');
      setSyncStatusMsg(msg);
      showToast(msg);
    }
  }, [showToast]);

  const disconnectCloud = useCallback(async () => {
    await signOutCloud();
    setCloudUser(null);
    setSyncStatus('offline');
    setSyncStatusMsg('Signed out from live sync');
    showToast('Disconnected from Cloud Sync');
  }, [showToast]);

  const pushAllToCloudAction = useCallback(async () => {
    if (!cloudUser) return;
    try {
      try {
        await uploadPendingCategoryDeletions(cloudUser.uid);
      } catch (deletionErr) {
        console.warn('Skipping pending category deletions during cloud push:', deletionErr);
      }
      try {
        await uploadPendingTaskDeletions(cloudUser.uid);
      } catch (deletionErr) {
        console.warn('Skipping pending task deletions during cloud push:', deletionErr);
      }
      const settingsToPush: Settings = {
        ...settings,
        syncSchemaVersion: Math.max(settings.syncSchemaVersion ?? 0, CURRENT_SYNC_SCHEMA_VERSION),
      };
      await pushAllToCloud(tasks, categories, settingsToPush, cloudUser.uid);
      showToast('Merged all local tasks to cloud');
    } catch (err: any) {
      showToast(`Cloud push failed: ${err.message}`);
    }
  }, [cloudUser, tasks, categories, settings, showToast]);

  const overwriteCloudAction = useCallback(async () => {
    if (!cloudUser) return;
    try {
      try {
        await uploadPendingCategoryDeletions(cloudUser.uid);
      } catch (deletionErr) {
        console.warn('Skipping pending category deletions during cloud overwrite:', deletionErr);
      }
      try {
        await uploadPendingTaskDeletions(cloudUser.uid);
      } catch (deletionErr) {
        console.warn('Skipping pending task deletions during cloud overwrite:', deletionErr);
      }
      const settingsToPush: Settings = {
        ...settings,
        syncSchemaVersion: Math.max(settings.syncSchemaVersion ?? 0, CURRENT_SYNC_SCHEMA_VERSION),
      };
      await overwriteCloudWithLocal(tasks, categories, settingsToPush, cloudUser.uid);
      showToast('Replaced cloud database with local tasks');
    } catch (err: any) {
      showToast(`Cloud overwrite failed: ${err.message}`);
    }
  }, [cloudUser, tasks, categories, settings, showToast]);

  const pullCloudAction = useCallback(async () => {
    if (!cloudUser) return;
    try {
      try {
        await uploadPendingCategoryDeletions(cloudUser.uid);
      } catch (deletionErr) {
        console.warn('Skipping pending category deletions during cloud pull:', deletionErr);
      }
      try {
        await uploadPendingTaskDeletions(cloudUser.uid);
      } catch (deletionErr) {
        console.warn('Skipping pending task deletions during cloud pull:', deletionErr);
      }
      const data = await fetchCloudData(cloudUser.uid);
      if (data) {
        for (const deletion of data.categoryDeletions) {
          await dbService.putCategoryDeletion(deletion);
          await dbService.deleteCategory(deletion.categoryId);
        }
        for (const deletion of data.taskDeletions) {
          await dbService.putTaskDeletion(deletion);
          await dbService.deleteTask(deletion.taskId);
        }
        const normalizedTasks = data.tasks.map(migrateTaskEstimatedTime);
        const sortedCategories = [...data.categories].sort(
          (a, b) => (a.sortPosition ?? 0) - (b.sortPosition ?? 0)
        );
        setTasks(normalizedTasks);
        setCategories(sortedCategories);
        if (data.settings) setSettings((prev) => ({ ...prev, ...data.settings }));

        const pulledTaskIds = new Set(normalizedTasks.map((t) => t.id));
        const existingLocalTasks = await dbService.getAllTasks();
        for (const localTask of existingLocalTasks) {
          if (!pulledTaskIds.has(localTask.id)) {
            await dbService.deleteTask(localTask.id);
          }
        }
        for (let i = 0; i < normalizedTasks.length; i++) {
          await dbService.putTask(normalizedTasks[i]);
          if (data.tasks[i].estimatedTimeUnit !== 'minutes') {
            await pushTaskToCloud(normalizedTasks[i], cloudUser.uid);
          }
        }
        const pulledCatIds = new Set(sortedCategories.map((c) => c.id));
        const existingLocalCats = await dbService.getAllCategories();
        for (const localCat of existingLocalCats) {
          if (!pulledCatIds.has(localCat.id)) {
            await dbService.deleteCategory(localCat.id);
          }
        }
        for (const c of sortedCategories) await dbService.putCategory(c);
        if (data.settings) await dbService.saveSettings({ ...settings, ...data.settings });

        showToast(`Pulled ${data.tasks.length} tasks and ${sortedCategories.length} tabs from cloud`);
      }
    } catch (err: any) {
      showToast(`Pull from cloud failed: ${err.message}`);
    }
  }, [cloudUser, settings, showToast]);

  // Local JSON Export/Import
  const exportLocalBackup = useCallback(async () => {
    const data = {
      version: 1,
      exportedAt: new Date().toISOString(),
      tasks,
      categories,
      settings,
    };
    const json = JSON.stringify(data, null, 2);
    const now = new Date();
    const timestamp = [
      now.getFullYear(),
      String(now.getMonth() + 1).padStart(2, '0'),
      String(now.getDate()).padStart(2, '0'),
      String(now.getHours()).padStart(2, '0'),
      String(now.getMinutes()).padStart(2, '0'),
    ].join('');
    const fileName = `lists-bak-${timestamp}.json`;
    if (Capacitor.isNativePlatform()) {
      try {
        const file = await Filesystem.writeFile({
          path: fileName,
          data: json,
          directory: Directory.Cache,
          encoding: Encoding.UTF8,
        });
        await Share.share({
          title: 'Lists JSON backup',
          files: [file.uri],
          dialogTitle: 'Save or share backup',
        });
        showToast('Choose a destination to save your backup');
      } catch (error) {
        console.error('Failed to export native backup:', error);
        showToast('Backup could not be shared. Check available storage and try again.');
      }
      return;
    }

    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast('Exported backup file');
  }, [tasks, categories, settings, showToast]);

  const importLocalBackup = useCallback(
    async (file: File) => {
      try {
        const text = await file.text();
        const data = JSON.parse(text);
        if (!data || !Array.isArray(data.tasks)) {
          throw new Error('Invalid backup file format');
        }
        const normalizedTasks = data.tasks.map((task: Task) => migrateTaskEstimatedTime(task));
        for (const task of normalizedTasks) await dbService.putTask(task);
        if (Array.isArray(data.categories)) {
          for (const c of data.categories) await dbService.putCategory(c);
        }
        if (data.settings) {
          await dbService.saveSettings({ ...settings, ...data.settings });
        }
        setTasks(normalizedTasks);
        if (Array.isArray(data.categories)) setCategories(data.categories);
        if (data.settings) setSettings((prev) => ({ ...prev, ...data.settings }));
        showToast(`Imported ${data.tasks.length} tasks`);
      } catch (err: any) {
        showToast(`Import failed: ${err.message}`);
      }
    },
    [settings, showToast]
  );

  // Dialog open / close handlers
  const openTaskDialog = useCallback((task?: Task | null) => {
    setEditingTask(task || null);
    setTaskDialogOpen(true);
  }, []);
  const closeTaskDialog = useCallback(() => setTaskDialogOpen(false), []);

  const openCategoryDialog = useCallback((category?: Category | null) => {
    setEditingCategory(category || null);
    setCategoryDialogOpen(true);
  }, []);
  const closeCategoryDialog = useCallback(() => setCategoryDialogOpen(false), []);

  const openCategoryActions = useCallback((tabId: string) => {
    setActionTabId(tabId);
    setCategoryActionsOpen(true);
  }, []);
  const closeCategoryActions = useCallback(() => setCategoryActionsOpen(false), []);

  const openTaskActions = useCallback((task: Task) => {
    setActionTask(task);
    setTaskActionsOpen(true);
  }, []);
  const closeTaskActions = useCallback(() => setTaskActionsOpen(false), []);

  const openMoveTaskSheet = useCallback((task: Task) => {
    setMovingTask(task);
    setMoveTaskSheetOpen(true);
  }, []);
  const closeMoveTaskSheet = useCallback(() => setMoveTaskSheetOpen(false), []);

  const openFilterSheet = useCallback(() => setFilterSheetOpen(true), []);
  const closeFilterSheet = useCallback(() => setFilterSheetOpen(false), []);

  const openBulkPasteSheet = useCallback(() => setBulkPasteSheetOpen(true), []);
  const closeBulkPasteSheet = useCallback(() => setBulkPasteSheetOpen(false), []);

  const openSettingsSheet = useCallback(() => setSettingsSheetOpen(true), []);
  const closeSettingsSheet = useCallback(() => setSettingsSheetOpen(false), []);

  const openAppNameDialog = useCallback(() => setAppNameDialogOpen(true), []);
  const closeAppNameDialog = useCallback(() => setAppNameDialogOpen(false), []);

  const confirmAction = useCallback((opts: ConfirmDialogOptions) => {
    setConfirmState(opts);
  }, []);
  const closeConfirm = useCallback(() => setConfirmState(null), []);

  const dismissReminderToast = useCallback(() => setActiveReminderTask(null), []);

  const snoozeReminder = useCallback(
    async (minutes: number, taskId?: string) => {
      const reminderTask = taskId
        ? tasks.find((task) => task.id === taskId)
        : activeReminderTask;
      if (!reminderTask) return;
      const newTime = new Date(Date.now() + minutes * 60 * 1000);
      const year = newTime.getFullYear();
      const month = String(newTime.getMonth() + 1).padStart(2, '0');
      const day = String(newTime.getDate()).padStart(2, '0');
      const hours = String(newTime.getHours()).padStart(2, '0');
      const mins = String(newTime.getMinutes()).padStart(2, '0');

      const updated: Task = {
        ...reminderTask,
        reminderAt: `${year}-${month}-${day}T${hours}:${mins}`,
        reminderFired: false,
        updatedAt: new Date().toISOString(),
      };
      const notificationPermissionGranted = await updateTask(updated);
      setActiveReminderTask((current) => (current?.id === reminderTask.id ? null : current));
      showToast(
        notificationPermissionGranted
          ? `Snoozed for ${minutes} minutes`
          : `Snoozed for ${minutes} minutes, but Android notifications or exact alarms are disabled`
      );
    },
    [activeReminderTask, tasks, updateTask, showToast]
  );

  const snoozeReminderRef = useRef(snoozeReminder);
  useEffect(() => {
    snoozeReminderRef.current = snoozeReminder;
  }, [snoozeReminder]);

  useEffect(() => {
    if (!tasksLoaded || !isAndroidNative()) return;

    let disposed = false;
    let listener: PluginListenerHandle | null = null;
    const registerListener = async () => {
      await LocalNotifications.registerActionTypes({
        types: [
          {
            id: TASK_REMINDER_ACTION_TYPE,
            actions: [{ id: 'snooze-15', title: 'Snooze 15m', foreground: true }],
          },
        ],
      });
      const registeredListener = await LocalNotifications.addListener(
        'localNotificationActionPerformed',
        (event) => {
          if (
            event.actionId !== 'snooze-15' ||
            event.notification.extra?.source !== 'lists-task-reminder' ||
            typeof event.notification.extra?.taskId !== 'string'
          ) {
            return;
          }
          void snoozeReminderRef.current(15, event.notification.extra.taskId).catch((error) => {
            console.error('Failed to snooze Android reminder:', error);
            showToast('Could not snooze Android reminder');
          });
        }
      );
      if (disposed) {
        await registeredListener.remove();
      } else {
        listener = registeredListener;
      }
    };
    void registerListener().catch((error) => {
      if (disposed) return;
      console.error('Failed to register Android reminder actions:', error);
      showToast('Android reminder actions could not be enabled');
    });

    return () => {
      disposed = true;
      if (listener) {
        void listener.remove().catch((error) => {
          console.error('Failed to remove Android reminder listener:', error);
        });
      }
    };
  }, [tasksLoaded, showToast]);

  return (
    <PlannerContext.Provider
      value={{
        tasks,
        categories,
        settings,
        cloudUser,
        syncStatus,
        syncStatusMsg,
        lastCloudTaskCount,
        activeReminderTask,
        toastMessage,
        showToast,

        searchOpen,
        setSearchOpen,
        searchQuery,
        setSearchQuery,
        searchAllTabs,
        setSearchAllTabs,

        addTask,
        updateTask,
        deleteTask,
        toggleComplete,
        reorderTasks,
        moveTaskToCategory,
        convertSubtasksToTasks,
        addCategory,
        updateCategory,
        deleteCategory,
        reorderCategories,
        updateSettings,
        bulkAddTasks,

        connectCloud,
        disconnectCloud,
        pushAllToCloudAction,
        overwriteCloudAction,
        pullCloudAction,

        exportLocalBackup,
        importLocalBackup,

        taskDialogOpen,
        editingTask,
        openTaskDialog,
        closeTaskDialog,

        categoryDialogOpen,
        editingCategory,
        openCategoryDialog,
        closeCategoryDialog,

        categoryActionsOpen,
        actionTabId,
        openCategoryActions,
        closeCategoryActions,

        taskActionsOpen,
        actionTask,
        openTaskActions,
        closeTaskActions,

        moveTaskSheetOpen,
        movingTask,
        openMoveTaskSheet,
        closeMoveTaskSheet,

        filterSheetOpen,
        openFilterSheet,
        closeFilterSheet,

        bulkPasteSheetOpen,
        openBulkPasteSheet,
        closeBulkPasteSheet,

        settingsSheetOpen,
        openSettingsSheet,
        closeSettingsSheet,

        appNameDialogOpen,
        openAppNameDialog,
        closeAppNameDialog,

        confirmState,
        confirmAction,
        closeConfirm,

        dismissReminderToast,
        snoozeReminder,
      }}
    >
      {children}
    </PlannerContext.Provider>
  );
};

export const usePlanner = () => {
  const context = useContext(PlannerContext);
  if (!context) {
    throw new Error('usePlanner must be used within a PlannerProvider');
  }
  return context;
};
