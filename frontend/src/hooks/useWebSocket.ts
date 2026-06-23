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

    ws.onopen = () => {
      setConnected(true);
      setError(null); // clear any stale error (e.g. from a StrictMode-torn-down first socket)
    };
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
      // Detach handlers BEFORE closing. In React 18 StrictMode (dev) the effect mounts,
      // cleans up, then mounts again — the first socket is closed before it finishes
      // connecting, and without this its onerror/onclose would flip state to a spurious
      // "Connection error" even though the second socket connects fine.
      ws.onopen = null;
      ws.onclose = null;
      ws.onerror = null;
      ws.onmessage = null;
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
  const requestHint = useCallback(() => send({ type: "request_hint" }), [send]);

  return { connected, agentMessage, hint, error, sendUserMessage, sendCode, requestHint };
}

// Live socket for the voice-only conversational rounds (behavioral, technical resume,
// hiring manager, HR). Matches backend /ws/conversation/{round_id} — same agent_message/
// error/pong frames as DSA, but no code snapshots or hints.
//
// Client -> server: {type:"user_message",text} | {type:"ping"}
// Server -> client: {type:"agent_message",text,final} | {type:"error",text} | {type:"rate_limited",text} | {type:"pong"}
export function useConversationSocket(roundId: string | null) {
  const [connected, setConnected] = useState(false);
  const [agentMessage, setAgentMessage] = useState<AgentMessage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const wsRef = useRef<WebSocket | null>(null);

  useEffect(() => {
    if (!roundId) return;
    const token = getToken();
    if (!token) {
      setError("Not authenticated");
      return;
    }

    const ws = new WebSocket(
      `${WS_BASE_URL}/ws/conversation/${roundId}?token=${encodeURIComponent(token)}`
    );
    wsRef.current = ws;

    ws.onopen = () => {
      setConnected(true);
      setError(null);
    };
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
      } else if (msg.type === "error" || msg.type === "rate_limited") {
        setError(msg.text ?? "Unknown error");
      }
    };

    return () => {
      // Detach handlers BEFORE closing (React 18 StrictMode double-mount — see useDsaSocket).
      ws.onopen = null;
      ws.onclose = null;
      ws.onerror = null;
      ws.onmessage = null;
      wsRef.current = null;
      ws.close();
    };
  }, [roundId]);

  const sendUserMessage = useCallback((text: string) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "user_message", text }));
  }, []);

  return { connected, agentMessage, error, sendUserMessage };
}

// Live socket for the System Design round (backend /ws/system_design/{round_id}). Like
// the DSA socket, but the candidate pushes whiteboard screenshots instead of code.
//
// Client -> server: {type:"user_message",text} | {type:"whiteboard_update",image} | {type:"request_hint"} | {type:"ping"}
// Server -> client: {type:"agent_message",text,final} | {type:"hint",text} | {type:"error",text} | {type:"pong"}
export function useSystemDesignSocket(roundId: string | null) {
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

    const ws = new WebSocket(
      `${WS_BASE_URL}/ws/system_design/${roundId}?token=${encodeURIComponent(token)}`
    );
    wsRef.current = ws;

    ws.onopen = () => {
      setConnected(true);
      setError(null);
    };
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
      } else if (msg.type === "error" || msg.type === "rate_limited") {
        setError(msg.text ?? "Unknown error");
      }
    };

    return () => {
      // Detach handlers BEFORE closing (React 18 StrictMode double-mount — see useDsaSocket).
      ws.onopen = null;
      ws.onclose = null;
      ws.onerror = null;
      ws.onmessage = null;
      wsRef.current = null;
      ws.close();
    };
  }, [roundId]);

  const send = useCallback((payload: object) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(payload));
  }, []);

  const sendUserMessage = useCallback((text: string) => send({ type: "user_message", text }), [send]);
  const sendWhiteboard = useCallback((image: string) => send({ type: "whiteboard_update", image }), [send]);
  const requestHint = useCallback(() => send({ type: "request_hint" }), [send]);

  return { connected, agentMessage, hint, error, sendUserMessage, sendWhiteboard, requestHint };
}
