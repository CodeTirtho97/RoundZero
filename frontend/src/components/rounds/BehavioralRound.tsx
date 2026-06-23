import LiveConversationalRound from "../shared/LiveConversationalRound";
import type { RoundBodyProps } from "../../lib/rounds";

export default function BehavioralRound(props: RoundBodyProps) {
  return (
    <LiveConversationalRound
      {...props}
      intro="Let's talk about your experience. Tell me about a challenging project you owned end to end."
    />
  );
}
