"use client";

import { useEffect, useState } from "react";
import { getEventsStreamUrl, RealtimeAuditEvent } from "@/lib/api";

export type SseConnectionState = "LIVE" | "RECONNECTING";

interface SharedRealtimeState {
  connectionState: SseConnectionState;
  latestEvent: RealtimeAuditEvent | null;
  liveFeed: RealtimeAuditEvent[];
}

type Listener = (state: SharedRealtimeState) => void;

let sharedState: SharedRealtimeState = {
  connectionState: "RECONNECTING",
  latestEvent: null,
  liveFeed: [],
};

const listeners = new Set<Listener>();
let activeSource: EventSource | null = null;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let retryAttempt = 0;

function emitState() {
  for (const listener of listeners) {
    listener(sharedState);
  }
}

function connectEventSource() {
  if (typeof window === "undefined" || activeSource) return;

  const url = getEventsStreamUrl();
  const es = new EventSource(url);
  activeSource = es;

  es.onopen = () => {
    retryAttempt = 0;
    sharedState = {
      ...sharedState,
      connectionState: "LIVE",
    };
    emitState();
  };

  es.onmessage = (event) => {
    try {
      const parsed = JSON.parse(event.data) as RealtimeAuditEvent;
      if (!parsed || !parsed.type) return;

      const deduped = [
        parsed,
        ...sharedState.liveFeed.filter((item) => item.id !== parsed.id),
      ].slice(0, 15);

      sharedState = {
        connectionState: "LIVE",
        latestEvent: parsed,
        liveFeed: deduped,
      };
      emitState();
    } catch {
      // Ignore malformed SSE payloads
    }
  };

  es.onerror = () => {
    es.close();
    activeSource = null;
    sharedState = {
      ...sharedState,
      connectionState: "RECONNECTING",
    };
    emitState();

    if (listeners.size === 0) return;
    if (reconnectTimer) clearTimeout(reconnectTimer);

    const delayMs = Math.min(10000, 1000 * Math.pow(2, retryAttempt));
    retryAttempt += 1;
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      if (listeners.size > 0) {
        connectEventSource();
      }
    }, delayMs);
  };
}

function disconnectIfUnused() {
  if (listeners.size > 0) return;
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  if (activeSource) {
    activeSource.close();
    activeSource = null;
  }
}

export function useRealtimeAudit(): SharedRealtimeState {
  const [state, setState] = useState<SharedRealtimeState>(sharedState);

  useEffect(() => {
    listeners.add(setState);
    connectEventSource();
    return () => {
      listeners.delete(setState);
      disconnectIfUnused();
    };
  }, []);

  return state;
}
