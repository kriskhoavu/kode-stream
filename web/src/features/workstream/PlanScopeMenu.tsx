import { useState } from 'react';
import { Check, ChevronDown, GitBranch, Layers } from 'lucide-react';
import { useMenuPopover } from '../../components/overlay';
import type { PlanScope } from './boardPreferences';
import './planScopeMenu.css';

const scopes: { id: PlanScope; label: string; hint: string; icon: typeof GitBranch }[] = [
  { id: 'checkout', label: 'Current', hint: 'This checkout only', icon: GitBranch },
  { id: 'all', label: 'All', hint: 'Every plan branch', icon: Layers }
];

/** Picks which plans the board shows: the checkout's only, or also those on other plan branches. */
export function PlanScopeMenu({ value, counts, onChange }: { value: PlanScope; counts: Record<PlanScope, number>; onChange: (scope: PlanScope) => void }) {
  const [open, setOpen] = useState(false);
  const menuRef = useMenuPopover(open, () => setOpen(false));
  const current = scopes.find((scope) => scope.id === value) ?? scopes[0];
  const choose = (scope: PlanScope) => {
    setOpen(false);
    if (scope !== value) onChange(scope);
  };
  return (
    <div className="plan-scope-menu" ref={menuRef}>
      <button type="button" className="plan-scope-trigger" aria-haspopup="menu" aria-expanded={open} aria-label={`Plans shown: ${current.label}, ${counts[value]}`} onClick={() => setOpen((shown) => !shown)}>
        <current.icon size={14} aria-hidden="true" />
        <span>{current.label}</span>
        <span className="plan-scope-count">{counts[value]}</span>
        <ChevronDown size={14} aria-hidden="true" className={open ? 'open' : undefined} />
      </button>
      {open && (
        <div className="plan-scope-popover" role="menu" aria-label="Plans shown">
          {scopes.map((scope) => (
            <button key={scope.id} type="button" role="menuitemradio" aria-checked={scope.id === value} onClick={() => choose(scope.id)}>
              <scope.icon size={14} aria-hidden="true" />
              <span className="plan-scope-text"><strong>{scope.label}</strong><small>{scope.hint}</small></span>
              <span className="plan-scope-count">{counts[scope.id]}</span>
              {scope.id === value ? <Check size={14} aria-hidden="true" /> : <span className="plan-scope-check" />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
