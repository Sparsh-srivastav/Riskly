export const applyTriageMutationToRows = (rows, mutation) => {
  if (!Array.isArray(rows) || !mutation || mutation.event_type !== 'triage_mutation') {
    return rows;
  }
  return rows.map((row) => {
    if (row.id !== mutation.id) return row;
    return {
      ...row,
      urgency_level: mutation.urgency_level ?? row.urgency_level,
      ml_risk_score: mutation.ml_risk_score ?? row.ml_risk_score,
      status: mutation.urgency_level === 'critical' ? 'escalated' : row.status,
    };
  });
};
