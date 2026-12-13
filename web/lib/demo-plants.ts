// Plant choices for the K (ESG / CBAM) and L (PdM / IoT) selectors.
//
// These are real ids from the synthetic graph (`data/synthetic/plants.py`):
// `AMZN-PLANT-001…040`, named `Plant-<REGION>-<n>` and numbered region by
// region (KR 001–008, CN 009–017, VN 018–022, MX 023–027, PL 028–031,
// US 032–036, IN 037–040). An id outside that set matches no Plant node, so the
// API would answer from its synthetic fallback instead of the graph.

export interface DemoPlant {
  id: string;
  name: string;
}

export const DEMO_PLANTS: readonly DemoPlant[] = [
  { id: "AMZN-PLANT-001", name: "Plant-KR-1" },
  { id: "AMZN-PLANT-002", name: "Plant-KR-2" },
  { id: "AMZN-PLANT-009", name: "Plant-CN-1" },
  { id: "AMZN-PLANT-018", name: "Plant-VN-1" },
  { id: "AMZN-PLANT-023", name: "Plant-MX-1" },
  { id: "AMZN-PLANT-028", name: "Plant-PL-1" },
  { id: "AMZN-PLANT-032", name: "Plant-US-1" },
  { id: "AMZN-PLANT-037", name: "Plant-IN-1" },
];
