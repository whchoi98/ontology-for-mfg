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
}

const PersonaContext = createContext<Ctx>({ active: "buyer", setActive: () => {} });

export function PersonaProvider({ children }: { children: React.ReactNode }) {
  const [active, setActiveState] = useState<Persona>("buyer");

  // Hydrate from localStorage on mount (client-only — SSR-safe).
  useEffect(() => {
    try {
      const stored = parsePersona(localStorage.getItem(STORAGE_KEY));
      if (stored) setActiveState(stored);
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
      if (next) setActiveState(next);
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  const setActive = (p: Persona) => {
    setActiveState(p);
    try { localStorage.setItem(STORAGE_KEY, p); } catch { /* ignore */ }
  };

  return (
    <PersonaContext.Provider value={{ active, setActive }}>
      {children}
    </PersonaContext.Provider>
  );
}

export function useActivePersona(): Ctx {
  return useContext(PersonaContext);
}
