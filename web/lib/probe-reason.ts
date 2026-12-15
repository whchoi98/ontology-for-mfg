// Why a group of an ops read has no answer, in the words the ops pages show.
// A group the API could not read carries the reason; it is shown as that state.
import type { ProbeError } from "@/lib/api-client";

export const REASON: Record<ProbeError, { short: string; detail: string }> = {
  access_denied:  { short: "권한 없음",    detail: "권한 없음: API 태스크 역할에 이 자원을 조회할 권한이 없습니다." },
  not_configured: { short: "설정 없음",    detail: "설정 없음: API에 이 자원의 위치가 설정되지 않아 조회하지 않았습니다." },
  not_found:      { short: "찾을 수 없음", detail: "찾을 수 없음: 이 이름의 자원이 없습니다." },
  unreachable:    { short: "응답 없음",    detail: "응답 없음: 제한 시간 안에 AWS API가 응답하지 않았습니다." },
  error:          { short: "조회 실패",    detail: "조회 실패: API 로그에서 원인을 확인하세요." },
};
