// Shown on the pages that save definitions (/cq, /metrics) when the API answered
// from its in-process fallback: a save there is not a save.

import type { StoreBackend } from "@/lib/api-client";

export function StoreNotice({ store }: { store: StoreBackend | null }) {
  if (store !== "memory") return null;
  return (
    <div role="status" className="notice notice-warn">
      데이터베이스에 연결되지 않아 메모리 저장소로 동작합니다. 여기서 저장한 내용은 API를 재시작하면 사라지고
      다른 API 작업(task)과 공유되지 않습니다.
    </div>
  );
}
