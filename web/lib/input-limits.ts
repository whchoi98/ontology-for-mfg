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
