import { Columns3, GitBranch, Layers, ListOrdered } from 'lucide-react';
import { readStringPreference } from '../../shared/preferences/store';
import type { ItemStatus } from '../../lib/types';
import { type ViewSwitcherOption } from '../../components/ViewSwitcher';

export type BoardLayout = 'board' | 'list';
export const boardLayouts: ViewSwitcherOption<BoardLayout>[] = [{ id: 'board', label: 'Board', icon: Columns3 }, { id: 'list', label: 'List', icon: ListOrdered }];
export const layoutPreference = 'workstreamLayout';
export const columnLabels: Partial<Record<ItemStatus, string>> = { unsorted: 'To do' };
export const taskStartColumn: ItemStatus = 'draft';
export function readBoardLayout(): BoardLayout {
  return readStringPreference(layoutPreference) === 'list' ? 'list' : 'board';
}

/** Which plans the board shows: those on the checkout only, or also those on other plan branches. */
export type PlanScope = 'checkout' | 'all';
export const planScopePreference = 'workstreamPlanScope';
export function planScopes(checkout: number, all: number): ViewSwitcherOption<PlanScope>[] {
  return [
    { id: 'checkout', label: 'This branch', icon: GitBranch, suffix: `(${checkout})` },
    { id: 'all', label: 'All branches', icon: Layers, suffix: `(${all})` }
  ];
}
export function readPlanScope(): PlanScope {
  return readStringPreference(planScopePreference) === 'all' ? 'all' : 'checkout';
}
