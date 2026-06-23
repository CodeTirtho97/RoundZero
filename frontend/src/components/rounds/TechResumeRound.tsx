import LiveConversationalRound from "../shared/LiveConversationalRound";
import type { RoundBodyProps } from "../../lib/rounds";

export default function TechResumeRound(props: RoundBodyProps) {
  return (
    <LiveConversationalRound
      {...props}
      intro="I've looked over your resume. Walk me through a project you're most proud of and the key technical decisions you made."
    />
  );
}
