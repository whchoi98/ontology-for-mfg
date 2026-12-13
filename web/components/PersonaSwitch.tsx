'use client';

// Global persona switch, top-right of every page (floated over the page
// header by LayoutShell). 5 fixed mfg personas — no API call.

import { useRef, useState } from 'react';
import {
  BadgeCheck, Check, ChevronDown, DraftingCompass, Factory, ShoppingCart, Truck,
  type LucideIcon,
} from 'lucide-react';
import { useActivePersona } from '@/lib/persona-context';
import type { Persona } from '@/lib/types';

const PERSONAS: { id: Persona; label: string; icon: LucideIcon }[] = [
  { id: 'buyer',    label: 'Buyer 구매',    icon: ShoppingCart },
  { id: 'engineer', label: 'Engineer R&D', icon: DraftingCompass },
  { id: 'quality',  label: 'Quality 품질',  icon: BadgeCheck },
  { id: 'scm',      label: 'SCM 공급망',    icon: Truck },
  { id: 'plant',    label: 'Plant 생산',    icon: Factory },
];

export function PersonaSwitch() {
  const { active, setActive } = useActivePersona();
  const [open, setOpen] = useState(false);
  const popRef = useRef<HTMLDivElement | null>(null);

  const current = PERSONAS.find((p) => p.id === active) ?? PERSONAS[0];
  const CurrentIcon = current.icon;

  // Close when focus leaves the widget (outside click, Tab away).
  const handleBlur = (e: React.FocusEvent<HTMLDivElement>) => {
    if (!popRef.current?.contains(e.relatedTarget as Node)) setOpen(false);
  };

  return (
    <div className="relative" ref={popRef} onBlur={handleBlur}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-haspopup="true"
        aria-label={`페르소나 선택 — 현재 ${current.label}`}
        className="btn btn-secondary btn-sm"
      >
        <CurrentIcon strokeWidth={1.5} />
        <span className="max-w-36 truncate">{current.label}</span>
        <ChevronDown strokeWidth={1.5} className={`text-ink-500 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>

      {open && (
        <div className="pop-in absolute right-0 top-full mt-2 w-56 p-1 rounded-lg border border-ink-700 bg-ink-900 shadow-[0_8px_24px_rgb(0_0_0/0.4)] z-50">
          {PERSONAS.map((p) => {
            const isActive = active === p.id;
            const Icon = p.icon;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => { setActive(p.id); setOpen(false); }}
                className={[
                  'w-full h-8 px-2 rounded-md text-left text-sm flex items-center gap-2 transition-colors',
                  isActive ? 'bg-ink-800 text-ink-100' : 'text-ink-400 hover:bg-ink-800 hover:text-ink-100',
                ].join(' ')}
              >
                <Icon className="w-4 h-4 shrink-0 text-ink-500" strokeWidth={1.5} />
                <span className="flex-1">{p.label}</span>
                {isActive && <Check className="w-4 h-4 shrink-0 text-accent-300" strokeWidth={1.5} aria-label="선택됨" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
