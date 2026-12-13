// The 22 ontology classes as the web shows them: Korean name, one-line
// description, icon, node count and the domain each belongs to. Home, the
// schema page, the object explorer and the graph legend all read this, so a
// class looks the same wherever it appears.
//
// Labels and relationships mirror `ontology/registry.py` (the contract).
// Counts are the deterministic synthetic dataset — `python -m
// data.load_graph --dry-run` prints them.
// `tests/integration/test_web_ontology_meta.py` fails when any of it drifts.

import {
  Activity, AlertTriangle, Award, BookOpen, Boxes, Briefcase, Building,
  Building2, ClipboardList, Cloud, Cpu, Factory, FlaskConical, GitBranch,
  Layers, Leaf, MapPin, Package, Scale, Truck, Wrench,
  type LucideIcon,
} from "lucide-react";

export type DomainId = "bom" | "supply" | "standards" | "quality" | "ops";

/** Cytoscape node shapes used as the second (colour-blind-safe) encoding. */
export type DomainShape = "round-rectangle" | "diamond" | "hexagon" | "triangle" | "ellipse";

export interface Domain {
  id: DomainId;
  ko: string;
  /** Graph mark colour. Chosen so every pair clears the normal-vision floor on
   *  the dark surface; magenta/aqua are told apart by shape under deuteranopia. */
  color: string;
  shape: DomainShape;
}

export const DOMAINS: readonly Domain[] = [
  { id: "bom",       ko: "BOM 계층",  color: "#338ced", shape: "round-rectangle" },
  { id: "supply",    ko: "공급망",    color: "#d28e05", shape: "diamond" },
  { id: "standards", ko: "표준·규제", color: "#b9b9be", shape: "hexagon" },
  { id: "quality",   ko: "품질",      color: "#e24d8b", shape: "triangle" },
  { id: "ops",       ko: "운영·ESG",  color: "#00a888", shape: "ellipse" },
];

export interface ClassMeta {
  /** Registry label, e.g. `Component`. Also the `/objects/<label>` slug. */
  label: string;
  ko: string;
  desc: string;
  domain: DomainId;
  icon: LucideIcon;
  /** Nodes of this label in the synthetic dataset. */
  count: number;
}

export const CLASSES: readonly ClassMeta[] = [
  { label: "Product",          ko: "완제품",        desc: "최종 판매 단위, AMZN Tech 5개 라인",              domain: "bom",       icon: Package,       count: 80 },
  { label: "Module",           ko: "모듈",          desc: "여러 부품을 묶은 단위 (디스플레이, 인버터 등)",    domain: "bom",       icon: Boxes,         count: 392 },
  { label: "Component",        ko: "부품",          desc: "개별 부품 SKU (IC, PCB, 커넥터, 모터 등)",         domain: "bom",       icon: Cpu,           count: 2958 },
  { label: "RawMaterial",      ko: "원자재",        desc: "기초 소재 (실리콘 웨이퍼, Cu, Al 등)",             domain: "bom",       icon: Layers,        count: 200 },

  { label: "Manufacturer",     ko: "제조사",        desc: "AMZN Tech 4개 사업부 (HA, HE, VS, Innotek)",       domain: "supply",    icon: Factory,       count: 4 },
  { label: "Supplier",         ko: "1차 협력사",    desc: "직접 조달 협력사, RFM 점수 보유",                  domain: "supply",    icon: Building2,     count: 100 },
  { label: "SubSupplier",      ko: "2차 협력사",    desc: "간접 조달 협력사",                                 domain: "supply",    icon: Building,      count: 50 },
  { label: "CustomerAccount",  ko: "OEM 고객",      desc: "B2B 납품 계정 (자동차, Tier-1, 통신 등)",          domain: "supply",    icon: Briefcase,     count: 30 },
  { label: "Plant",            ko: "공장",          desc: "생산 시설, 7개국 (KR, CN, VN, MX, PL, US, IN)",    domain: "supply",    icon: Building2,     count: 40 },
  { label: "Region",           ko: "지역",          desc: "글로벌 공급망의 7개국 지역 분류",                  domain: "supply",    icon: MapPin,        count: 7 },
  { label: "TradeLane",        ko: "운송 lane",     desc: "글로벌 물류 경로, IRA·USMCA·CBAM 태그",            domain: "supply",    icon: Truck,         count: 120 },

  { label: "Standard",         ko: "표준",          desc: "JEDEC, IPC, AEC-Q, IATF, ISO",                     domain: "standards", icon: BookOpen,      count: 27 },
  { label: "Certification",    ko: "인증",          desc: "부품·공장 인증 레코드 (만료일 포함)",              domain: "standards", icon: Award,         count: 104 },
  { label: "Regulation",       ko: "규제",          desc: "REACH, RoHS, CBAM, IRA, USMCA",                    domain: "standards", icon: Scale,         count: 5 },
  { label: "Substance",        ko: "화학물질",      desc: "REACH SVHC, RoHS 물질과 일반 구성 물질",           domain: "standards", icon: FlaskConical,  count: 57 },

  { label: "QualityIncident",  ko: "품질 인시던트", desc: "품질 이슈와 불량 사례, 심각도별",                  domain: "quality",   icon: AlertTriangle, count: 300 },
  { label: "EightDReport",     ko: "8D 리포트",     desc: "8D 문제해결 보고서 (D1~D8)",                       domain: "quality",   icon: ClipboardList, count: 200 },
  { label: "RootCause",        ko: "근본원인",      desc: "인시던트 근본원인, 협력사·부품·공장과 연결",       domain: "quality",   icon: GitBranch,     count: 150 },

  { label: "Telemetry",        ko: "텔레메트리",    desc: "IoT 센서 메타데이터 (진동, 온도, 전류 등)",        domain: "ops",       icon: Activity,      count: 5000 },
  { label: "MaintenanceEvent", ko: "정비 이벤트",   desc: "PM, CM, PdM 정비 이력",                            domain: "ops",       icon: Wrench,        count: 800 },
  { label: "ESGIndicator",     ko: "ESG 지표",      desc: "수자원, 폐기물, 재해, 다양성 등",                  domain: "ops",       icon: Leaf,          count: 100 },
  { label: "CarbonScope",      ko: "탄소 Scope",    desc: "Scope 1·2·3 집계 (공장 × 기간)",                   domain: "ops",       icon: Cloud,         count: 120 },
];

const BY_LABEL: ReadonlyMap<string, ClassMeta> = new Map(CLASSES.map((c) => [c.label, c]));
const DOMAIN_BY_ID: ReadonlyMap<DomainId, Domain> = new Map(DOMAINS.map((d) => [d.id, d]));

/** Neutral mark for a label the registry doesn't know (defensive — the API
 *  only returns registry labels). */
export const UNKNOWN_DOMAIN: Domain = { id: "standards", ko: "기타", color: "#85858b", shape: "ellipse" };

export function classMeta(label: string | undefined | null): ClassMeta | undefined {
  return label ? BY_LABEL.get(label) : undefined;
}

export function domainOf(label: string | undefined | null): Domain {
  const meta = classMeta(label);
  return (meta && DOMAIN_BY_ID.get(meta.domain)) ?? UNKNOWN_DOMAIN;
}

export function classesIn(domain: DomainId): ClassMeta[] {
  return CLASSES.filter((c) => c.domain === domain);
}

export const TOTAL_NODES = CLASSES.reduce((sum, c) => sum + c.count, 0);

/** Edges and relationship types in the same dataset (same source as the counts). */
export const TOTAL_EDGES = 31119;
export const RELATION_TYPES = 27;

/** Class-level relationships: `(source)-[:TYPE]->(target)`, one per registry
 *  rule. A type can join several class pairs (LOCATED_IN, LINKED_TO, …). */
export type Relation = readonly [source: string, type: string, target: string];

export const RELATIONS: readonly Relation[] = [
  ["Product", "HAS_MODULE", "Module"],
  ["Module", "CONSISTS_OF", "Component"],
  ["Component", "MADE_OF", "RawMaterial"],
  ["Product", "MANUFACTURED_BY", "Manufacturer"],
  ["Manufacturer", "OPERATES", "Plant"],
  ["Plant", "LOCATED_IN", "Region"],
  ["Supplier", "LOCATED_IN", "Region"],
  ["SubSupplier", "LOCATED_IN", "Region"],
  ["CustomerAccount", "LOCATED_IN", "Region"],
  ["Component", "SUPPLIED_BY", "Supplier"],
  ["Supplier", "SUB_SUPPLIES", "SubSupplier"],
  ["Product", "SOLD_TO", "CustomerAccount"],
  ["TradeLane", "CONNECTS", "Region"],
  ["Plant", "SHIPS_VIA", "TradeLane"],
  ["TradeLane", "SUBJECT_TO", "Regulation"],
  ["Component", "CONFORMS_TO", "Standard"],
  ["Component", "CONTAINS_SUBSTANCE", "Substance"],
  ["Substance", "REGULATED_BY", "Regulation"],
  ["Plant", "CERTIFIED_BY", "Certification"],
  ["Component", "CERTIFIED_BY", "Certification"],
  ["Certification", "FOR_STANDARD", "Standard"],
  ["QualityIncident", "ABOUT", "Component"],
  ["QualityIncident", "AT_PLANT", "Plant"],
  ["MaintenanceEvent", "AT_PLANT", "Plant"],
  ["EightDReport", "ADDRESSES", "QualityIncident"],
  ["EightDReport", "IDENTIFIES", "RootCause"],
  ["RootCause", "LINKED_TO", "Supplier"],
  ["RootCause", "LINKED_TO", "Component"],
  ["RootCause", "LINKED_TO", "Plant"],
  ["Telemetry", "FROM", "Plant"],
  ["Telemetry", "MONITORS", "Component"],
  ["MaintenanceEvent", "PERFORMED_ON", "Component"],
  ["ESGIndicator", "MEASURED_AT", "Plant"],
  ["Plant", "EMITS", "CarbonScope"],
];

/** Relationships leaving and entering one class. */
export function relationsOf(label: string): { out: Relation[]; in: Relation[] } {
  return {
    out: RELATIONS.filter((r) => r[0] === label),
    in: RELATIONS.filter((r) => r[2] === label),
  };
}

/** The domain's graph mark as a small inline glyph — same shape and colour
 *  the graph canvas draws, so a legend, a list and a node read as one thing. */
export const SHAPE_PATHS: Record<DomainShape, string> = {
  "round-rectangle": "M3.5 1h5A2.5 2.5 0 0 1 11 3.5v5A2.5 2.5 0 0 1 8.5 11h-5A2.5 2.5 0 0 1 1 8.5v-5A2.5 2.5 0 0 1 3.5 1Z",
  diamond: "M6 0.5 11.5 6 6 11.5 0.5 6Z",
  hexagon: "M3 1h6l2.6 5L9 11H3L0.4 6Z",
  triangle: "M6 1 11.5 11h-11Z",
  ellipse: "M6 1a5 5 0 1 0 0 10A5 5 0 0 0 6 1Z",
};
