import { useState } from 'react';
import { writePreference } from '../../shared/preferences/store';
import { type BoardLayout, layoutPreference, type PlanScope, planScopePreference, readBoardLayout, readPlanScope } from './boardPreferences';

export function useBoardView() {
	const [layout, setLayoutState] = useState<BoardLayout>(() => readBoardLayout());
	const setLayout = (next: BoardLayout) => {
		setLayoutState(next);
		writePreference(layoutPreference, next);
	};
	const [planScope, setPlanScopeState] = useState<PlanScope>(() => readPlanScope());
	const setPlanScope = (next: PlanScope) => {
		setPlanScopeState(next);
		writePreference(planScopePreference, next);
	};
	return { layout, setLayout, planScope, setPlanScope };
}
