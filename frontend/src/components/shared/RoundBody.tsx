// Maps a round's type to its body component. Shared by the interview page and the
// standalone round window.
import { type RoundBodyProps } from "../../lib/rounds";

import BehavioralRound from "../rounds/BehavioralRound";
import DSARound from "../rounds/DSARound";
import MachineCodingRound from "../rounds/MachineCodingRound";
import OARound from "../rounds/OARound";
import SystemDesignRound from "../rounds/SystemDesignRound";
import TechResumeRound from "../rounds/TechResumeRound";
import LiveConversationalRound from "./LiveConversationalRound";

export default function RoundBody({ state, ...rest }: RoundBodyProps) {
  switch (state.type) {
    case "oa":
      return <OARound state={state} {...rest} />;
    case "dsa":
      return <DSARound state={state} {...rest} />;
    case "machine_coding":
      return <MachineCodingRound state={state} {...rest} />;
    case "system_design":
      return <SystemDesignRound state={state} {...rest} />;
    case "technical_resume":
      return <TechResumeRound state={state} {...rest} />;
    case "behavioral":
      return <BehavioralRound state={state} {...rest} />;
    default: // hiring_manager, hr
      return (
        <LiveConversationalRound
          state={state}
          {...rest}
          intro="Let's chat. Tell me what you're looking for in your next role and why this team."
        />
      );
  }
}
