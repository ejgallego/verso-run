// Copyright (c) 2026 Lean FRO LLC. Released under Apache-2.0.
import React from "react";
import { EditorContext, EnvPosContext, useClientNotificationEffect,
  useServerNotificationEffect, useEvent, useRpcSession } from "@leanprover/infoview";
import { usePage, renderPage } from "verso-cast/preview";

const headerStyle = {
  display: "flex",
  alignItems: "center",
  gap: "1em",
  position: "sticky",
  top: 0,
  zIndex: 1,
  colorScheme: "light dark",
  background: "var(--vscode-editor-background, light-dark(#ffffff, #0d1117))",
  padding: ".5em 0",
};
const statusStyle = {
  margin: 0,
  minWidth: 0,
  whiteSpace: "nowrap",
  overflow: "hidden",
  textOverflow: "ellipsis",
};

// One native selection lifetime for the displayed Manual page. Anchor RPC at
// the imported header so ordinary cursor movement does not select a new session.
export function PageHost({ uri, decode, view }) {
  const anchor = React.useMemo(() => ({ uri, line: 0, character: 0 }), [uri]);
  return React.createElement(EnvPosContext.Provider, { value: anchor },
    React.createElement(PageAtUri, { key: uri, uri, decode, view }));
}

function PageAtUri({ uri, decode, view }) {
  const session = useRpcSession();
  const editor = React.useContext(EditorContext);
  const owner = React.useRef(null);
  const versionRef = React.useRef(undefined);
  // `verso-cast/preview`'s `usePage` validates `reply.hasErrors` without exposing
  // it on `state.lastGood`; cache it per selection signal until `verso-cast` does.
  const hasErrorsBySelection = React.useRef(new WeakMap());
  const [processing, setProcessing] = React.useState(false);
  const [version, setVersion] = React.useState(undefined);
  const [refresh, setRefresh] = React.useState(0);
  const [closed, setClosed] = React.useState(false);
  const [serverStopped, setServerStopped] = React.useState(false);
  const [selection, setSelection] = React.useState(null);
  const [debug, setDebug] = React.useState(false);

  const invalidate = () => {
    // Run placement owners bind directly to this signal in native effects.
    // Abort is synchronous and precedes any replacement render or Wasm call.
    owner.current?.abort();
    setSelection(null);
  };

  useClientNotificationEffect("textDocument/didChange", event => {
    if (event.textDocument.uri !== uri || event.contentChanges.length === 0) return;
    invalidate();
    versionRef.current = event.textDocument.version;
    setVersion(event.textDocument.version);
    setProcessing(true);
  }, [uri]);

  useClientNotificationEffect("textDocument/didClose", event => {
    if (event.textDocument.uri !== uri) return;
    invalidate();
    versionRef.current = undefined;
    setClosed(true);
    setProcessing(false);
    setVersion(undefined);
  }, [uri]);

  useClientNotificationEffect("textDocument/didOpen", event => {
    if (event.textDocument.uri !== uri) return;
    invalidate();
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
    setSelection(Object.freeze({ session, uri, expectedVersion: version, signal: controller.signal }));
    return () => { controller.abort(); owner.current = null; };
  }, [session, uri, version, processing, closed, serverStopped, refresh]);

  const trackingDecode = React.useCallback((rpcSession, signal, reply) => {
    hasErrorsBySelection.current.set(signal, Boolean(reply.hasErrors));
    return decode(rpcSession, signal, reply);
  }, [decode]);

  const state = usePage(selection, trackingDecode);
  const pageHasErrors = Boolean(
    state.matchesSelection &&
    state.lastGood?.selection?.signal &&
    hasErrorsBySelection.current.get(state.lastGood.selection.signal));
  const message = state.status.kind === "loading" ? "Loading page…" :
    state.status.kind === "error" ? state.status.message :
    state.status.kind === "idle" ? "Waiting for a page…" :
    pageHasErrors ? "Page has Lean errors" : "";
  const messageTitle = pageHasErrors && state.status.kind === "ready"
    ? "Page has Lean errors — unaffected Run blocks stay runnable."
    : message;

  return React.createElement("section", {
    "data-cast-preview-current": state.matchesSelection,
    "data-cast-page-errors": pageHasErrors ? "true" : undefined,
  },
    React.createElement("header", { "data-cast-preview-shell": true, style: headerStyle },
      React.createElement("label", { style: { whiteSpace: "nowrap" } },
        React.createElement("input", {
          type: "checkbox",
          checked: debug,
          onChange: event => setDebug(event.target.checked),
        }),
        " Debug",
      ),
      React.createElement("p", { role: "status", title: messageTitle, style: statusStyle }, message)),
    debug && React.createElement("aside", { "data-cast-debug": true },
      "Whole checked page · raw document · no website traversal"),
    renderPage({ view }, state, { debug }));
}
