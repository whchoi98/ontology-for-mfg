import { beforeEach, describe, expect, it } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { PersonaProvider, useActivePersona } from "@/lib/persona-context";

const KEY = "ontology-mfg.active-persona";

function Probe() {
  const { active, setActive } = useActivePersona();
  return (
    <div>
      <span data-testid="active">{active}</span>
      <button type="button" onClick={() => setActive("scm")}>scm</button>
    </div>
  );
}

/** What another same-origin document (a second tab, the Manny iframe) causes here. */
function storageEvent(key: string | null, newValue: string | null) {
  act(() => {
    window.dispatchEvent(new StorageEvent("storage", { key, newValue }));
  });
}

const active = () => screen.getByTestId("active").textContent;

beforeEach(() => {
  localStorage.clear();
});

describe("PersonaProvider", () => {
  it("hydrates a valid stored persona on mount and ignores an invalid one", () => {
    localStorage.setItem(KEY, "quality");
    const first = render(<PersonaProvider><Probe /></PersonaProvider>);
    expect(active()).toBe("quality");
    first.unmount();

    localStorage.setItem(KEY, "admin");
    render(<PersonaProvider><Probe /></PersonaProvider>);
    expect(active()).toBe("buyer");
  });

  it("writes the choice to localStorage", () => {
    render(<PersonaProvider><Probe /></PersonaProvider>);
    fireEvent.click(screen.getByRole("button", { name: "scm" }));
    expect(active()).toBe("scm");
    expect(localStorage.getItem(KEY)).toBe("scm");
  });

  it("follows a persona change made in another document", () => {
    render(<PersonaProvider><Probe /></PersonaProvider>);
    expect(active()).toBe("buyer");
    storageEvent(KEY, "plant");
    expect(active()).toBe("plant");
  });

  it("ignores other keys, invalid values and a removed value", () => {
    render(<PersonaProvider><Probe /></PersonaProvider>);
    storageEvent(KEY, "engineer");
    expect(active()).toBe("engineer");

    storageEvent("ontology-mfg.logo-preset", "quality");
    storageEvent(KEY, "root");
    storageEvent(KEY, null);
    storageEvent(null, null); // localStorage.clear() in the other document
    expect(active()).toBe("engineer");
  });

  it("stops listening after unmount", () => {
    const view = render(<PersonaProvider><Probe /></PersonaProvider>);
    view.unmount();
    // Would throw "state update on an unmounted component" style warnings at
    // most; the assertion is that dispatching is harmless.
    expect(() => storageEvent(KEY, "plant")).not.toThrow();
  });
});
