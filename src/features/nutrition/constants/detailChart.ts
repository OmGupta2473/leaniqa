// Buffer beyond the chart's own day range to fetch meal data for.
// Chart range = goal.created_at -> today (IST); fetch = chart range + this buffer.
export const DETAIL_CHART_FETCH_BUFFER_DAYS = 7;

// Fallback chart range when goal.created_at is unavailable.
export const DETAIL_CHART_DEFAULT_RANGE_DAYS = 90;