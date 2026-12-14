// Copyright (c) 2026 Lean FRO LLC. Released under Apache-2.0.
import React from "react";
import { EditorContext, EnvPosContext, useClientNotificationEffect,
  useServerNotificationEffect, useEvent, useRpcSession } from "@leanprover/infoview";
import { usePage, renderPage } from "verso-cast/preview";
import { RunPageProvider } from "./placement.js";

const headerStyle = {
  display: "grid",
  gap: ".25em",
  position: "sticky",
  top: 0,
  zIndex: 1,
  colorScheme: "light dark",
  background: "var(--vscode-editor-background, light-dark(#ffffff, #0d1117))",
  padding: ".5em 0",
};
const controlsStyle = {
  display: "flex",
  flexWrap: "wrap",
  alignItems: "center",
  gap: ".25em 1em",
};
const statusStyle = {
  margin: 0,
  minWidth: 0,
  height: "1.4em",
  lineHeight: "1.4em",
  whiteSpace: "nowrap",
  overflow: "hidden",
  textOverflow: "ellipsis",
};
const followStyle = `[data-cast-preview] .vir-verso-block-focused {
  scroll-margin-top: calc(var(--cast-shell-height, 0px) + .5em); scroll-margin-bottom: .5em; }`;

function kilobytes(bytes) {
  const tenths = Math.floor((bytes + 50) / 100);
  return `${Math.floor(tenths / 10)}.${tenths % 10} kB`;
}

const nanos = ms => Math.round(ms * 1e6);

function measure(update, committed, first) {
  const { notified, requested, received, decoded } = update.times ?? {};
  const server = update.phases.filter(phase => phase.key !== "decode");
  const serverNanos = server.reduce((sum, phase) => sum + phase.nanos, 0);
  const start = notified ?? requested;
  const label = `${notified !== undefined ? "Last edit" : first ? "Initial preview" : "Refresh"} · v${update.version}`;
  const ordered = [start, requested, received, decoded, committed].every(Number.isFinite) &&
    start <= requested && requested <= received && received <= decoded && decoded <= committed;
  if (!ordered || serverNanos > nanos(received - requested)) {
    return {
      measurement: { label, span: "server phases only", phases: server,
        about: "Only the phases timed on the server are included." },
      warning: "The browser readings were inconsistent with the server's; showing the server phases.",
    };
  }
  const phases = [
    ...(notified !== undefined ? [{ key: "lean", label: "Lean processing", nanos: nanos(requested - notified) }] : []),
    ...server,
    { key: "transport", label: "Transport", nanos: nanos(received - requested) - serverNanos },
    { key: "decode", label: "Decode", nanos: nanos(decoded - received) },
    { key: "render", label: "Render / commit", nanos: nanos(committed - decoded) },
  ];
  return {
    measurement: {
      label,
      span: notified !== undefined ? "edit → content committed" : "request → content committed",
      phases,
      total: nanos(committed - start),
      about: notified !== undefined
        ? "Lean processing spans the edit notification through the preview request after Lean checks the file."
        : "Timing starts at the preview request and excludes earlier elaboration.",
    },
  };
}

// Cast decodes the complete Debug.Report, including history and each measurement's about field.
const historyLimit = 30;

function createTimingStore() {
  let value = { measurement: null, details: [], notes: [], history: [] };
  const listeners = new Set();
  return {
    get: () => value,
    set(next) { value = next; for (const listener of listeners) listener(); },
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
  };
}

function TimingPanel({ store, debugPanel }) {
  const report = React.useSyncExternalStore(store.subscribe, store.get);
  return debugPanel ? React.createElement(debugPanel, { reportJson: JSON.stringify(report) }) : null;
}

const toggle = (label, checked, set) => React.createElement("label", { style: { whiteSpace: "nowrap" } },
  React.createElement("input", {
    type: "checkbox",
    checked,
    onChange: event => set(event.target.checked),
  }), ` ${label}`);

function useFollowedCursor(position, current) {
  const [held, setHeld] = React.useState(null);
  const line = position?.line, character = position?.character;
  if (current && Number.isInteger(line) && Number.isInteger(character) &&
      (held?.line !== line || held?.character !== character)) {
    const cursor = { line, character };
    setHeld(cursor);
    return cursor;
  }
  return held;
}

// One native selection lifetime for the displayed Manual page. Anchor RPC at
// the imported header so ordinary cursor movement does not select a new session.
export function PageHost({ uri, position, decode, view, debugPanel }) {
  const anchor = React.useMemo(() => ({ uri, line: 0, character: 0 }), [uri]);
  return React.createElement(EnvPosContext.Provider, { value: anchor },
    React.createElement(PageAtUri, { key: uri, uri, position, decode, view, debugPanel }));
}

function PageAtUri({ uri, position, decode, view, debugPanel }) {
  const session = useRpcSession();
  const editor = React.useContext(EditorContext);
  const owner = React.useRef(null);
  const versionRef = React.useRef(undefined);
  const notifiedAtRef = React.useRef(undefined);
  // `verso-cast/preview`'s `usePage` validates `reply.hasErrors` without exposing
  // it on `state.lastGood`. Keep it with the displayed page's RPC context
  // while Cast checks a replacement selection.
  const pageBySelection = React.useRef(new WeakMap());
  const [processing, setProcessing] = React.useState(false);
  const [version, setVersion] = React.useState(undefined);
  const [refresh, setRefresh] = React.useState(0);
  const [closed, setClosed] = React.useState(false);
  const [serverStopped, setServerStopped] = React.useState(false);
  const [selection, setSelection] = React.useState(null);
  const [debug, setDebug] = React.useState(false);
  const [followCursor, setFollowCursor] = React.useState(true);
  const [highlightChanges, setHighlightChanges] = React.useState(false);
  const section = React.useRef(null);
  const header = React.useRef(null);
  const followed = React.useRef(null);
  const [store] = React.useState(createTimingStore);
  const recorded = React.useRef({ lastId: null, completed: 0 });

  const invalidate = () => {
    // Run placement owners bind directly to this signal in native effects.
    // Abort is synchronous and precedes any replacement render or Wasm call.
    owner.current?.abort();
    setSelection(null);
  };

  useClientNotificationEffect("textDocument/didChange", event => {
    if (event.textDocument.uri !== uri || event.contentChanges.length === 0) return;
    invalidate();
    notifiedAtRef.current = performance.now();
    versionRef.current = event.textDocument.version;
    setVersion(event.textDocument.version);
    setProcessing(true);
  }, [uri]);

  useClientNotificationEffect("textDocument/didClose", event => {
    if (event.textDocument.uri !== uri) return;
    invalidate();
    notifiedAtRef.current = undefined;
    versionRef.current = undefined;
    setClosed(true);
    setProcessing(false);
    setVersion(undefined);
  }, [uri]);

  useClientNotificationEffect("textDocument/didOpen", event => {
    if (event.textDocument.uri !== uri) return;
    invalidate();
    notifiedAtRef.current = undefined;
    versionRef.current = event.textDocument.version;
    setClosed(false);
    setProcessing(false);
    setVersion(event.textDocument.version);
    setRefresh(value => value + 1);
  }, [uri]);

  useServerNotificationEffect("$/lean/fileProgress", event => {
    if (event.textDocument.uri !== uri) return;
    // Ignore progress notifications from superseded document versions so an
    // older version finishing cannot clear `processing` for a newer edit.
    const progressVersion = event.textDocument.version;
    if (typeof progressVersion === "number" &&
        typeof versionRef.current === "number" &&
        progressVersion < versionRef.current) {
      return;
    }
    const busy = event.processing.length > 0;
    if (busy && owner.current && !owner.current.signal.aborted) {
      invalidate();
      // A busy/finished pair can batch back to processing=false. Preserve the
      // invalidation so that pair still creates one replacement selection.
      setRefresh(value => value + 1);
    }
    setProcessing(busy);
  }, [uri]);

  useEvent(editor.events.serverStopped, reason => {
    // The real editor also sends undefined to clear status on cursor movement.
    // Keep closed document state separate so cursor movement cannot revive it.
    if (reason) {
      invalidate();
      setServerStopped(true);
    } else {
      setServerStopped(false);
    }
  }, [uri]);

  useEvent(editor.events.serverRestarted, () => {
    invalidate();
    notifiedAtRef.current = undefined;
    versionRef.current = undefined;
    setServerStopped(false);
    setProcessing(false);
    setVersion(undefined);
    setRefresh(value => value + 1);
  }, [uri]);

  React.useLayoutEffect(() => {
    if (processing || closed || serverStopped) return;
    const controller = new AbortController();
    owner.current = controller;
    const notifiedAt = notifiedAtRef.current;
    notifiedAtRef.current = undefined;
    setSelection(Object.freeze({ session, uri, expectedVersion: version, notifiedAt, signal: controller.signal }));
    return () => { controller.abort(); owner.current = null; };
  }, [session, uri, version, processing, closed, serverStopped, refresh]);

  const trackingDecode = React.useCallback((rpcSession, signal, reply) => {
    pageBySelection.current.set(signal, Object.freeze({
      session: rpcSession,
      signal,
      uri: reply.uri,
      version: reply.version,
      snapshotRef: reply.snapshotRef,
      hasErrors: Boolean(reply.hasErrors),
    }));
    return decode(rpcSession, signal, reply);
  }, [decode]);

  const state = usePage(selection, trackingDecode);
  const cursor = useFollowedCursor(position, state.matchesSelection);

  React.useEffect(() => {
    const node = section.current?.querySelector("article .vir-verso-block-focused") ?? null;
    if (node === followed.current) return;
    followed.current = node;
    if (!node) return;
    section.current.style.setProperty("--cast-shell-height", `${header.current?.offsetHeight ?? 0}px`);
    node.scrollIntoView({ block: "nearest" });
  });

  React.useEffect(() => {
    const update = state.lastUpdate;
    if (!update || update.id === recorded.current.lastId) return;
    recorded.current.lastId = update.id;
    const previous = store.get();
    if (!update.ok) {
      store.set({
        ...previous,
        details: [...previous.details.filter(([key]) => key !== "last update"), ["last update", update.kind || "failed"]],
      });
      return;
    }
    const { measurement, warning } = measure(update, performance.now(), recorded.current.completed++ === 0);
    const total = measurement.total ?? measurement.phases.reduce((sum, phase) => sum + phase.nanos, 0);
    store.set({
      measurement,
      details: [["payload", kilobytes(update.bytes)]],
      notes: warning ? [warning] : [],
      history: measurement.phases.length
        ? [...previous.history, { label: measurement.label, total }].slice(-historyLimit)
        : previous.history,
    });
  }, [state.lastUpdate, store]);

  const displayedPage = state.lastGood?.selection?.signal
    ? pageBySelection.current.get(state.lastGood.selection.signal) ?? null
    : null;
  const pageHasErrors = state.matchesSelection && displayedPage?.hasErrors;
  const message = state.status.kind === "loading" ? "Loading page…" :
    state.status.kind === "error" ? state.status.message :
    state.status.kind === "idle" ? "Waiting for a page…" :
    pageHasErrors ? "Page has Lean errors" : "";
  const messageTitle = pageHasErrors && state.status.kind === "ready"
    ? "Page has Lean errors — unaffected Run blocks stay runnable."
    : message;

  return React.createElement("section", {
    ref: section,
    "data-cast-preview": true,
    "data-cast-preview-current": state.matchesSelection,
    "data-cast-page-errors": pageHasErrors ? "true" : undefined,
  },
    React.createElement("style", null, followStyle),
    React.createElement("header", { ref: header, "data-cast-preview-shell": true, style: headerStyle },
      React.createElement("div", { style: controlsStyle },
        toggle("Debug", debug, setDebug),
        toggle("Follow cursor", followCursor, setFollowCursor),
        debug && toggle("Highlight changes", highlightChanges, setHighlightChanges)),
      React.createElement("p", { role: "status", title: messageTitle, style: statusStyle }, message),
      debug && React.createElement("div", { "data-cast-debug": true },
        React.createElement(TimingPanel, { store, debugPanel }))),
    React.createElement(RunPageProvider, {
      page: displayedPage,
      matchesSelection: state.matchesSelection,
    }, renderPage({ view }, state, {
      debug,
      cursor: followCursor ? cursor : null,
      highlightChanges: debug && highlightChanges,
    })));
}
