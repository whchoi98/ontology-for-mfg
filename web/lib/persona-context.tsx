"use client";

// PersonaContext — global "active persona" for the mfg demo.
// 5 fixed personas (buyer / engineer / quality / scm / plant).
// PersonaSwitch in the topbar writes; scenario pages read.
// Backed by localStorage so choice survives reload, and kept in step across
// same-origin documents (another tab, the Manny popup / iframe) through the
// `storage` event.

import { createContext, useContext, useEffect, useState } from "react";
import type { Persona } from "./types";

const STORAGE_KEY = "ontology-mfg.active-persona";
const PERSONAS: readonly Persona[] = ["buyer", "engineer", "quality", "scm", "plant"];

/** A stored value is only trusted if it names one of the five personas. */
function parsePersona(raw: string | null): Persona | null {
  return raw !== null && (PERSONAS as readonly string[]).includes(raw) ? (raw as Persona) : null;
}

interface Ctx {
  active: Persona;
  setActive: (p: Persona) => void;
  /**
   * Counts the persona changes made in this document: the stored choice applied
   * on mount and every setActive that names another persona. A change followed
   * from another document (`storage` event) moves `active` but is not counted.
   * The chat surfaces start a new conversation on this, not on `active`, so a
   * switch made elsewhere never clears a conversation here.
   */
  ownSwitches: number;
}

const PersonaContext = createContext<Ctx>({ active: "buyer", setActive: () => {}, ownSwitches: 0 });

interface PersonaState {
  active: Persona;
  ownSwitches: number;
}

export function PersonaProvider({ children }: { children: React.ReactNode }) {
  // One object: `active` and `ownSwitches` always change in the same render.
  const [state, setState] = useState<PersonaState>({ active: "buyer", ownSwitches: 0 });

  const switchHere = (p: Persona) =>
    setState((s) => (s.active === p ? s : { active: p, ownSwitches: s.ownSwitches + 1 }));

  // Hydrate from localStorage on mount (client-only — SSR-safe).
  useEffect(() => {
    try {
      const stored = parsePersona(localStorage.getItem(STORAGE_KEY));
      if (stored) switchHere(stored);
    } catch {
      // ignore
    }
  }, []);

  // Follow a persona change made in another document of this origin. The
  // `storage` event never fires in the document that wrote the value, so this
  // cannot loop with setActive below. A removed or invalid value keeps the
  // current persona.
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key !== STORAGE_KEY) return;
      const next = parsePersona(e.newValue);
      if (next) setState((s) => (s.active === next ? s : { ...s, active: next }));
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  const setActive = (p: Persona) => {
    switchHere(p);
    try { localStorage.setItem(STORAGE_KEY, p); } catch { /* ignore */ }
  };

  return (
    <PersonaContext.Provider value={{ active: state.active, setActive, ownSwitches: state.ownSwitches }}>
      {children}
    </PersonaContext.Provider>
  );
}

export function useActivePersona(): Ctx {
  return useContext(PersonaContext);
}
