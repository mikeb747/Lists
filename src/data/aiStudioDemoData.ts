import { Capacitor } from '@capacitor/core';
import { Category, Task } from '../types';

export const AI_STUDIO_DEMO_ID_PREFIX = 'aistudio-demo-';

export function isAiStudioDemoId(id?: string | null): boolean {
  return Boolean(id && id.startsWith(AI_STUDIO_DEMO_ID_PREFIX));
}

export function isAiStudioPreviewHost(): boolean {
  if (typeof window === 'undefined' || Capacitor.isNativePlatform()) {
    return false;
  }
  const host = window.location.hostname.toLowerCase();
  return (
    (host.startsWith('ais-dev-') || host.startsWith('ais-pre-')) &&
    host.endsWith('.run.app')
  );
}

function relativeDate(offsetDays: number): string {
  const date = new Date();
  date.setDate(date.getDate() + offsetDays);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function createAiStudioDemoData(): { categories: Category[]; tasks: Task[] } {
  const nowIso = new Date().toISOString();

  const categories: Category[] = [
    {
      id: `${AI_STUDIO_DEMO_ID_PREFIX}cat-focus`,
      name: 'Focus',
      sortPosition: 0,
      color: 'blue',
      updatedAt: nowIso,
    },
    {
      id: `${AI_STUDIO_DEMO_ID_PREFIX}cat-errands`,
      name: 'Errands',
      sortPosition: 1,
      color: 'teal',
      updatedAt: nowIso,
    },
    {
      id: `${AI_STUDIO_DEMO_ID_PREFIX}cat-home`,
      name: 'Home',
      sortPosition: 2,
      color: 'amber',
      updatedAt: nowIso,
    },
    {
      id: `${AI_STUDIO_DEMO_ID_PREFIX}cat-work`,
      name: 'Work',
      sortPosition: 3,
      color: 'purple',
      updatedAt: nowIso,
    },
    {
      id: `${AI_STUDIO_DEMO_ID_PREFIX}cat-projects`,
      name: 'Projects',
      sortPosition: 4,
      color: 'indigo',
      updatedAt: nowIso,
    },
  ];

  const [focusCat, errandsCat, homeCat, workCat, projectsCat] = categories;

  interface DemoTaskSeed {
    name: string;
    importance: number;
    estimatedTime: number;
    dueOffset: number | null;
    subtasks?: Array<{ title: string; completed?: boolean }>;
  }

  const taskGroups: Array<{ categoryId: string; key: string; items: DemoTaskSeed[] }> = [
    // Tab 1: 1 task
    {
      categoryId: focusCat.id,
      key: 'focus',
      items: [
        {
          name: 'Review weekly goals and lock in top 3 priorities',
          importance: 5,
          estimatedTime: 25,
          dueOffset: 0,
          subtasks: [
            { title: 'Check calendar commitments', completed: true },
            { title: 'Pick single must-finish milestone' },
          ],
        },
      ],
    },
    // Tab 2: 2 tasks
    {
      categoryId: errandsCat.id,
      key: 'errands',
      items: [
        { name: 'Pick up prescription from pharmacy', importance: 4, estimatedTime: 15, dueOffset: 0 },
        { name: 'Drop off parcel at post office', importance: 3, estimatedTime: 20, dueOffset: 1 },
      ],
    },
    // Tab 3: 5 tasks
    {
      categoryId: homeCat.id,
      key: 'home',
      items: [
        { name: 'Check car tyre pressure and washer fluid', importance: 4, estimatedTime: 20, dueOffset: -1 },
        { name: 'Order replacement water filter cartridges', importance: 3, estimatedTime: 10, dueOffset: 1 },
        { name: 'Book annual boiler service', importance: 4, estimatedTime: 15, dueOffset: 3 },
        { name: 'Sort hallway coat hooks and shoe rack', importance: 2, estimatedTime: 35, dueOffset: 5 },
        { name: 'Deep clean kitchen extractor filter', importance: 2, estimatedTime: 30, dueOffset: null },
      ],
    },
    // Tab 4: 8 tasks
    {
      categoryId: workCat.id,
      key: 'work',
      items: [
        { name: 'Send Q4 project timeline update to stakeholders', importance: 5, estimatedTime: 45, dueOffset: -1 },
        { name: 'Prepare slides for Friday design review', importance: 5, estimatedTime: 60, dueOffset: 0 },
        { name: 'Review pull requests for mobile sync updates', importance: 4, estimatedTime: 30, dueOffset: 0 },
        { name: 'Confirm travel itinerary for client workshop', importance: 4, estimatedTime: 20, dueOffset: 1 },
        { name: 'Update onboarding checklist for new starter', importance: 3, estimatedTime: 40, dueOffset: 2 },
        { name: 'Submit monthly expense receipts', importance: 3, estimatedTime: 15, dueOffset: 3 },
        { name: 'Audit shared drive permissions', importance: 2, estimatedTime: 25, dueOffset: 6 },
        { name: 'Archive completed sprint notes', importance: 1, estimatedTime: 15, dueOffset: null },
      ],
    },
    // Tab 5: 20 tasks
    {
      categoryId: projectsCat.id,
      key: 'projects',
      items: [
        { name: 'Measure alcove shelves for living room build', importance: 5, estimatedTime: 30, dueOffset: -1 },
        { name: 'Compare oak vs birch plywood quotes', importance: 4, estimatedTime: 25, dueOffset: 0 },
        { name: 'Sketch cable management layout behind desk', importance: 4, estimatedTime: 20, dueOffset: 0 },
        { name: 'Order concealed shelf brackets and wall anchors', importance: 4, estimatedTime: 15, dueOffset: 1 },
        { name: 'Test wood stain samples on offcut pieces', importance: 3, estimatedTime: 45, dueOffset: 1 },
        { name: 'Sand and prime timber panels', importance: 3, estimatedTime: 90, dueOffset: 2 },
        { name: 'Plan smart LED strip channel routing', importance: 3, estimatedTime: 35, dueOffset: 2 },
        { name: 'Check stud positions with wall scanner', importance: 4, estimatedTime: 20, dueOffset: 3 },
        { name: 'Cut rear cable grommet holes', importance: 3, estimatedTime: 30, dueOffset: 4 },
        { name: 'Apply first coat of matte polyurethane', importance: 3, estimatedTime: 45, dueOffset: 5 },
        { name: 'Lightly sand with 320-grit between coats', importance: 2, estimatedTime: 25, dueOffset: 6 },
        { name: 'Apply second protective topcoat', importance: 3, estimatedTime: 45, dueOffset: 7 },
        { name: 'Mount wall cleats level with laser guide', importance: 5, estimatedTime: 60, dueOffset: 8 },
        { name: 'Fit shelves and check front alignment', importance: 4, estimatedTime: 40, dueOffset: 9 },
        { name: 'Wire dimmable warm-white strip controller', importance: 3, estimatedTime: 50, dueOffset: 10 },
        { name: 'Organise studio reference books by height', importance: 2, estimatedTime: 30, dueOffset: null },
        { name: 'Label power bricks under the workstation', importance: 2, estimatedTime: 20, dueOffset: null },
        { name: 'Back up CAD measurements and parts list', importance: 2, estimatedTime: 15, dueOffset: null },
        { name: 'Donate surplus hardware and offcuts', importance: 1, estimatedTime: 25, dueOffset: null },
        { name: 'Take finished before-and-after photos', importance: 1, estimatedTime: 15, dueOffset: null },
      ],
    },
  ];

  const tasks: Task[] = [];
  let sortPosition = 0;

  for (const group of taskGroups) {
    group.items.forEach((item, index) => {
      tasks.push({
        id: `${AI_STUDIO_DEMO_ID_PREFIX}task-${group.key}-${index + 1}`,
        name: item.name,
        importance: item.importance,
        estimatedTime: item.estimatedTime,
        estimatedTimeUnit: 'minutes',
        dueDate: item.dueOffset === null ? '' : relativeDate(item.dueOffset),
        categoryId: group.categoryId,
        completed: false,
        sortPosition: sortPosition++,
        subtasks: item.subtasks?.map((sub, subIdx) => ({
          id: `${AI_STUDIO_DEMO_ID_PREFIX}sub-${group.key}-${index + 1}-${subIdx + 1}`,
          title: sub.title,
          completed: Boolean(sub.completed),
        })),
        createdAt: nowIso,
        updatedAt: nowIso,
      });
    });
  }

  return { categories, tasks };
}
