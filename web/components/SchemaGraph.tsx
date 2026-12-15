"use client";

// The ontology itself as a graph: 22 classes and the relationships the
// registry declares between them. The two classes most others hang off
// (Component, Plant) sit in the middle; the rest form one ring in domain
// order, so a domain reads as an arc of one colour and shape.

import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { CLASSES, RELATIONS } from "@/lib/ontology-meta";
import type { CytoscapeGraph } from "@/lib/types";

const CytoscapeView = dynamic(
  () => import("./CytoscapeView").then((m) => m.CytoscapeView),
  { ssr: false },
);

const HUB_DEGREE = 8;

const DEGREE = new Map<string, number>();
for (const [source, , target] of RELATIONS) {
  DEGREE.set(source, (DEGREE.get(source) ?? 0) + 1);
  DEGREE.set(target, (DEGREE.get(target) ?? 0) + 1);
}

// Module-level: the same object on every render, so the canvas is built once.
const GRAPH: CytoscapeGraph = {
  nodes: CLASSES.map((c) => ({
    data: { id: c.label, label: c.label, name_ko: c.ko, _ring: (DEGREE.get(c.label) ?? 0) >= HUB_DEGREE ? 2 : 1 },
  })),
  edges: RELATIONS.map(([source, type, target]) => ({
    data: { id: `${source}-${type}-${target}`, source, target, type },
  })),
};

interface Props {
  /** Class label to mark as the one in view. */
  selected?: string | null;
  onSelect?: (label: string) => void;
  /** Tap opens the class in the object explorer (for server-rendered pages,
   *  which can't pass a callback). */
  linkToObjects?: boolean;
  height?: number | string;
}

export function SchemaGraph({ selected, onSelect, linkToObjects = false, height = 560 }: Props) {
  const router = useRouter();
  return (
    <CytoscapeView
      graph={GRAPH}
      anchorIds={selected ? [selected] : undefined}
      onNodeTap={(label) => {
        if (linkToObjects) router.push(`/objects/${label}`);
        else onSelect?.(label);
      }}
      height={height}
      detail={false}
      legendBy="domain"
      hint={linkToObjects ? "클래스를 누르면 객체 목록으로 이동합니다" : "클래스를 누르면 관계와 속성을 표시합니다"}
    />
  );
}
