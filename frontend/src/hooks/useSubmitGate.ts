// Exam-mode submit gate: a round can't be finished until `fraction` of its time
// has elapsed. Returns seconds remaining until finishing is allowed (0 = unlocked).
import { useEffect, useState } from "react";

import { SUBMIT_GATE_FRACTION } from "../lib/constants";

export function useSubmitGate(deadline: number | null, durationSeconds: number, fraction = SUBMIT_GATE_FRACTION) {
  const compute = () => {
    if (!deadline || !durationSeconds) return 0;
    const start = deadline - durationSeconds;
    const allowedAt = start + fraction * durationSeconds;
    return Math.max(0, Math.ceil(allowedAt - Date.now() / 1000));
  };
  const [left, setLeft] = useState(compute);

  useEffect(() => {
    setLeft(compute());
    const id = setInterval(() => setLeft(compute()), 1000);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deadline, durationSeconds]);

  return left;
}
