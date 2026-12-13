// Header of a scenario page: the scenario letter (A–L), its Korean title and
// the pipeline the page runs on (BM25 / KNN / RRF / Cypher / …). Also used by
// the object explorer and the meta pages, which omit the letter.
//
// The active persona is not repeated here — the persona switch sits in the
// same row (see LayoutShell).

import { PageHeader } from "./PageHeader";

interface Props {
  scenario?: string;           // "A" .. "L" (omit for objects/meta pages)
  title: string;               // 의미 검색
  tech: string;                // 자연어 → BM25 + Titan v2 KNN + ... → 1-hop 그래프
  rightSlot?: React.ReactNode; // optional extras (counts, toggle buttons)
}

export function ScenarioHeader({ scenario, title, tech, rightSlot }: Props) {
  return (
    <PageHeader code={scenario} title={title} meta={tech}>
      {rightSlot}
    </PageHeader>
  );
}
