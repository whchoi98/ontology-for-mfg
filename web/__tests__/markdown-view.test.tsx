import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { MarkdownView } from "@/components/MarkdownView";

describe("MarkdownView links", () => {
  it("opens markdown links in a new tab without handing over window.opener", () => {
    render(<MarkdownView text={'규격 원문은 [JEDEC JESD47](https://www.jedec.org/jesd47 "JESD47") 참고'} />);
    const link = screen.getByRole("link", { name: "JEDEC JESD47" });
    expect(link.getAttribute("href")).toBe("https://www.jedec.org/jesd47");
    expect(link.getAttribute("title")).toBe("JESD47");
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
  });

  it("does the same for GFM autolinks", () => {
    render(<MarkdownView text="출처: https://echa.europa.eu/candidate-list-table" />);
    const link = screen.getByRole("link");
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
  });

  it("still drops script URLs", () => {
    render(<MarkdownView text="[클릭](javascript:alert(1))" />);
    const link = screen.getByText("클릭");
    expect(link.getAttribute("href") ?? "").not.toMatch(/javascript:/i);
  });
});
