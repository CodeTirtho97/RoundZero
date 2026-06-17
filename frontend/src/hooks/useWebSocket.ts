// WebSocket client for the live DSA round (matches backend app/routers/voice.py).
//
// Client -> server: {type:"user_message",text} | {type:"code_update",language,code} | {type:"ping"}
// Server -> client: {type:"agent_message",text,final} | {type:"hint",text} | {type:"error",text} | {type:"pong"}
import { useCallback, useEffect, useRef, useState } from "react";

import { WS_BASE_URL, getToken } from "../lib/constants";

export interface AgentMessage {
  text: string;
  final: boolean;
  at: number;
}

interface ServerMessage {
  type: string;
  text?: string;
  final?: boolean;
}

export function useDsaSocket(roundId: string | null) {
  const [connected, setConnected] = useState(false);
  const [agentMessage, setAgentMessage] = useState<AgentMessage | null>(null);
  const [hint, setHint] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const wsRef = useRef<WebSocket | null>(null);

  useEffect(() => {
    if (!roundId) return;
    const token = getToken();
    if (!token) {
      setError("Not authenticated");
      return;
    }

    const ws = new WebSocket(`${WS_BASE_URL}/ws/dsa/${roundId}?token=${encodeURIComponent(token)}`);
    wsRef.current = ws;

    ws.onopen = () => setConnected(true);
    ws.onclose = () => setConnected(false);
    ws.onerror = () => setError("Connection error");
    ws.onmessage = (event) => {
      let msg: ServerMessage;
      try {
        msg = JSON.parse(event.data as string);
      } catch {
        return;
      }
      if (msg.type === "agent_message") {
        setAgentMessage({ text: msg.text ?? "", final: !!msg.final, at: Date.now() });
      } else if (msg.type === "hint") {
        setHint(msg.text ?? "");
      } else if (msg.type === "error") {
        setError(msg.text ?? "Unknown error");
      }
    };

    return () => {
      wsRef.current = null;
      ws.close();
    };
  }, [roundId]);

  const send = useCallback((payload: object) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(payload));
  }, []);

  const sendUserMessage = useCallback(
    (text: string) => send({ type: "user_message", text }),
    [send]
  );
  const sendCode = useCallback(
    (language: string, code: string) => send({ type: "code_update", language, code }),
    [send]
  );

  return { connected, agentMessage, hint, error, sendUserMessage, sendCode };
}
