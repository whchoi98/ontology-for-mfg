// Length limits the API enforces on free-text input (Pydantic `Field(max_length=…)`).
// The forms set them as `maxLength`, so an over-long value never leaves the browser
// and comes back as a raw 422. `tests/integration/test_web_input_limits.py` fails
// when a value here and its API field drift apart.

/** `ChatRequest.msg` — api/routers/chat.py (`MSG_MAX_CHARS`). */
export const CHAT_MSG_MAX = 4000;
/** `SearchRequest.q` — api/routers/search.py. */
export const SEARCH_QUERY_MAX = 500;
/** `InsightsRequest.question` — api/routers/insights.py. */
export const INSIGHTS_QUESTION_MAX = 1000;
/** `SpecRequest.requirements` — api/routers/spec_match.py. */
export const SPEC_REQUIREMENTS_MAX = 2000;

/** `CqInput.question` — api/services/cq.py (`SuggestRequest.question` has the same bound). */
export const CQ_QUESTION_MAX = 500;
/** `CqInput.cypher` — api/services/cq.py. */
export const CQ_CYPHER_MAX = 4000;
/** `CommentRequest.text` — api/routers/cq.py. */
export const CQ_COMMENT_MAX = 1000;
/** `StatusRequest.note` — api/routers/cq.py. */
export const CQ_NOTE_MAX = 300;
/** `MetricInput.name` — api/services/metrics.py. */
export const METRIC_NAME_MAX = 80;
/** `MetricInput.description` — api/services/metrics.py. */
export const METRIC_DESCRIPTION_MAX = 500;
/** `MetricInput.unit` — api/services/metrics.py. */
export const METRIC_UNIT_MAX = 40;
/** `MetricInput.cypher` — api/services/metrics.py. */
export const METRIC_CYPHER_MAX = 4000;
