const DOT_COUNT = 98;
const CYCLE_SECONDS = 6;

const threatCategories = {
  5: "fraud",
  17: "phishing",
  30: "impersonation",
  45: "harassment",
  54: "spam",
  68: "fraud",
  80: "fraud",
  96: "phishing",
  12: "spam",
  27: "fraud",
  41: "impersonation",
  58: "harassment",
  90: "phishing",
};

export default function ThreatGrid() {
  const dots = Array.from({ length: DOT_COUNT }, (_, index) => {
    const category = threatCategories[index];

    return {
      id: index,
      category,
      delay: `${((index % 14) / 14) * CYCLE_SECONDS}s`,
      isPulse: category === "fraud" && [27, 68, 80].includes(index),
    };
  });

  return (
    <div className="riskly-auth-threat-grid" aria-hidden="true">
      {dots.map((dot) => (
        <span
          key={dot.id}
          className={[
            "riskly-auth-dot",
            dot.category ? "is-threat" : "",
            dot.category ? `threat-${dot.category}` : "",
            dot.isPulse ? "is-pulse" : "",
          ].filter(Boolean).join(" ")}
          style={{ "--dot-delay": dot.delay }}
        />
      ))}
      <span className="riskly-auth-sweep" />
    </div>
  );
}
