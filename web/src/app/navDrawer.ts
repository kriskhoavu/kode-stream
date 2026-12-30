import { createContext, useContext } from 'react';

/** How a page opens the left nav while the nav is a drawer. */
export interface NavDrawer {
	/** The focus returns to the button that opened the drawer. A click does not focus a button in every browser, so the button names itself. */
	open: (opener: HTMLElement) => void;
	/** How many chats wait on the person. */
	waiting: number;
}

/** Unset on a wide window, where the left nav stands beside the page. */
export const NavDrawerContext = createContext<NavDrawer | undefined>(undefined);

export function useNavDrawer(): NavDrawer | undefined {
	return useContext(NavDrawerContext);
}
