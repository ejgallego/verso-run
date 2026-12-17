import { createTemporalViews } from "./temporal.js";
import { ExperimentHost } from "./host.js";
import { Playback, DisplayPlayback } from "./playback.js";
import { validateInput, scalarKind, presentationKind } from "./contract.js";
import { Scope, formatError } from "./lifetime.js";
import { PREVIEW_TIMEOUT_MS, releaseCanvas, waitForPreview } from "./presenter.js";

// States in which a placement is working and Run must not start another call.
export const busyStates = new Set(["loading", "running", "loading view", "advancing"]);

const DWELL_MS = 500;
const RELEASE_MS = 15000;

// Lazy-load optional graphics and custom-result presenters on demand so
// scalar/HTML/sequence pages never parse 2D Canvas or WebGL2 code.
// Rejected promises are never retained so explicit retry recovers.
function lazyImport(loader) {
  let pending = null;
  return () => {
    if (!pending) {
      pending = loader().catch(error => {
        pending = null;
        throw error;
      });
    }
    return pending;
  };
}

const loadCanvas = lazyImport(() => import("./canvas.js"));
const loadScene3D = lazyImport(() => import("./scene3d.js"));
const loadResultView = lazyImport(() => import("./result-view.js"));

const SCALAR_TYPE_NAME = { nat: "Nat", uint64: "UInt64", bool: "Bool", string: "String" };
const SCALAR_FALLBACK_LABEL = {
  nat: "Natural number",
  uint64: "Unsigned 64-bit integer",
  bool: "Boolean",
  string: "Text",
};

function timeoutError(message) {
  return new DOMException(message, "TimeoutError");
}

function isTimeoutReason(reason) {
  return reason?.name === "TimeoutError";
}

function entryResultName(declaration) {
  const text = String(declaration ?? "");
  const dot = text.lastIndexOf(".");
  return `Result of ${dot >= 0 ? text.slice(dot + 1) : text}`;
}

function megabytes(bytes) {
  return (bytes / 1e6).toFixed(1);
}

function platformShortcutHint() {
  const platform = typeof navigator !== "undefined"
    ? (navigator.userAgentData?.platform ?? navigator.platform ?? "")
    : "";
  return /Mac|iPhone|iPad/.test(platform) ? "\u2318 Return runs the example" : "Ctrl+Enter runs the example";
}

async function withDeadline(promise, ms, message) {
  let timer = null;
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(timeoutError(message)), ms);
      }),
    ]);
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
}

/**
 * Build the shared declarative verso-run UI components for any React-compatible
 * runtime (VS Code's React in Cast, or vendored preact/compat on static sites).
 */
export function createRunUi(React) {
  const {
    createElement: h,
    Component,
    useState,
    useLayoutEffect,
    useRef,
  } = React;

  // Memoize createComponent(React) per presenter module so repeated runs update
  // props on the mounted React component instead of remounting from scratch.
  const reactPresenterCache = new WeakMap();

  class ErrorBoundary extends Component {
    constructor(props) {
      super(props);
      this.state = { error: null };
      this._committedKey = undefined;
      this._failedKey = undefined;
    }
    static getDerivedStateFromError(error) {
      return { error };
    }
    componentDidCatch(error) {
      this._failedKey = this.props.resetKey;
      this.props.onError?.(error);
    }
    _notifyCommitted() {
      if (this.props.onCommitted && !this.state.error &&
          this._failedKey !== this.props.resetKey &&
          this._committedKey !== this.props.resetKey) {
        this._committedKey = this.props.resetKey;
        this.props.onCommitted();
      }
    }
    componentDidMount() {
      this._notifyCommitted();
    }
    componentDidUpdate(prevProps) {
      if (prevProps.resetKey !== this.props.resetKey && this.state.error) {
        this.setState({ error: null });
        return;
      }
      this._notifyCommitted();
    }
    render() {
      if (this.state.error) {
        return h("p", { className: "lean-run-sequence-error", role: "alert" },
          `View failed: ${formatError(this.state.error)}`);
      }
      return this.props.children;
    }
  }

  function useInert(ref, inert) {
    useLayoutEffect(() => {
      if (ref.current) ref.current.inert = Boolean(inert);
    }, [inert]);
  }

  const { SequenceView, AutomatonView } = createTemporalViews(React, useInert, loadCanvas);

  function HtmlPreview({ payload, title, retained, onReady, onError }) {
    const frameRef = useRef(null);
    useInert(frameRef, retained);

    useLayoutEffect(() => {
      const frame = frameRef.current;
      if (!frame) return;
      if (!payload) {
        frame.removeAttribute("srcdoc");
        return;
      }
      if (!payload.data || typeof payload.data !== "object" || typeof payload.data.srcdoc !== "string") {
        onError(payload.token, new Error("Invalid Lean HTML preview payload"));
        return;
      }
      const scope = new Scope();
      const timer = setTimeout(
        () => scope.close(timeoutError("View loading timed out. Try Run again.")),
        PREVIEW_TIMEOUT_MS,
      );
      scope.add(() => clearTimeout(timer));
      // Unhide before setting srcdoc so Chromium attaches and fires load reliably.
      frame.hidden = false;
      frame.setAttribute("srcdoc", payload.data.srcdoc);
      waitForPreview(frame, scope.signal).then(
        () => {
          if (!scope.signal.aborted) onReady(payload.token);
        },
        error => {
          if (scope.signal.aborted && !isTimeoutReason(scope.signal.reason)) return;
          const failure = scope.signal.aborted ? scope.signal.reason : error;
          onError(payload.token, new Error(formatError(failure)));
        },
      );
      return () => scope.close();
    }, [payload?.token]);

    return h("iframe", {
      ref: frameRef,
      className: "lean-run-preview",
      title,
      sandbox: "",
      referrerPolicy: "no-referrer",
      hidden: !payload,
      "aria-busy": retained ? "true" : undefined,
    });
  }

  function CanvasView({ payload, onReady, onError }) {
    const canvasRef = useRef(null);

    useLayoutEffect(() => {
      const canvas = canvasRef.current;
      if (!payload) {
        releaseCanvas(canvas);
        return;
      }
      let cancelled = false;
      loadCanvas().then(
        ({ drawCanvas }) => {
          if (cancelled || !canvasRef.current) return;
          try {
            drawCanvas(canvasRef.current, payload.data);
            onReady(payload.token);
          } catch (error) {
            onError(payload.token, error);
          }
        },
        error => {
          if (!cancelled) onError(payload.token, error);
        },
      );
      return () => {
        cancelled = true;
        releaseCanvas(canvas);
      };
    }, [payload?.token]);

    const caption = payload?.data?.caption || "";
    return h("div", { className: "lean-run-canvas", hidden: !payload },
      payload ? h("figure", { className: "lean-run-canvas-figure" },
        h("canvas", {
          ref: canvasRef,
          role: "img",
          className: "lean-run-canvas-surface",
          "aria-label": caption || "Lean 2D canvas output",
        }),
        caption ? h("figcaption", { className: "lean-run-canvas-caption" }, caption) : null,
      ) : null,
    );
  }

  function Scene3DView({ payload, onReady, onError }) {
    const slotRef = useRef(null);
    const hostRef = useRef(null);
    const activeTokenRef = useRef(payload?.token ?? 0);
    activeTokenRef.current = payload?.token ?? 0;

    useLayoutEffect(() => () => {
      hostRef.current?.dispose();
      hostRef.current = null;
    }, []);

    useLayoutEffect(() => {
      if (!payload) {
        hostRef.current?.clear();
        return;
      }
      let cancelled = false;
      loadScene3D().then(
        ({ Scene3DHost }) => {
          if (cancelled || !slotRef.current) return;
          if (!hostRef.current) {
            hostRef.current = new Scene3DHost(
              slotRef.current,
              error => onError(activeTokenRef.current, error),
            );
          }
          return hostRef.current.show(payload.data).then(shown => {
            if (!cancelled && shown) onReady(payload.token);
          });
        },
        error => {
          if (!cancelled) onError(payload.token, error);
        },
      );
      return () => { cancelled = true; };
    }, [payload?.token]);

    return h("div", { ref: slotRef, className: "lean-run-scene3d", hidden: !payload });
  }

  function CustomResultView({
    payload, paused, onReady, onError, onStoppableChange, onPausedStash,
    importModule = url => import(url),
  }) {
    const slotRef = useRef(null);
    const imperativeRef = useRef(null);
    const abortRef = useRef(null);
    const presenterAbortRef = useRef(null);
    const activeTokenRef = useRef(payload?.token ?? 0);
    const pausedRef = useRef(paused);
    const [reactPresenter, setReactPresenter] = useState(null);

    activeTokenRef.current = payload?.token ?? 0;
    pausedRef.current = paused;

    useLayoutEffect(() => () => {
      presenterAbortRef.current?.abort();
      presenterAbortRef.current = null;
      abortRef.current?.abort();
      abortRef.current = null;
      imperativeRef.current?.dispose();
      imperativeRef.current = null;
    }, []);

    useLayoutEffect(() => {
      const rv = imperativeRef.current;
      if (!rv) return;
      if (paused) {
        rv.pause();
        onStoppableChange(Boolean(rv.stoppable));
      } else {
        rv.resume().then(shown => {
          onStoppableChange(Boolean(rv.stoppable));
          if (shown) onReady(activeTokenRef.current, rv.value);
        });
      }
    }, [paused]);

    useLayoutEffect(() => {
      if (!payload) {
        presenterAbortRef.current?.abort();
        presenterAbortRef.current = null;
        setReactPresenter(null);
        imperativeRef.current?.clear();
        onStoppableChange(false);
        return;
      }
      const rendererUrl = payload.meta?.rendererUrl;
      if (!rendererUrl) {
        onError(payload.token, new Error("Missing custom result renderer URL"));
        return;
      }
      let cancelled = false;
      const run = async () => {
        try {
          const mod = await withDeadline(
            importModule(rendererUrl),
            PREVIEW_TIMEOUT_MS,
            "Custom result renderer timed out. Try Run again.",
          );
          if (cancelled) return;
          // React component presenter contract: export createComponent(React) =>
          // function Component({ value, signal, paused }).
          if (mod && typeof mod.createComponent === "function") {
            let Comp = reactPresenterCache.get(mod);
            if (!Comp) {
              Comp = mod.createComponent(React);
              if (typeof Comp !== "function") {
                throw new Error("Custom result createComponent(React) must return a component function");
              }
              reactPresenterCache.set(mod, Comp);
            }
            imperativeRef.current?.clear();
            presenterAbortRef.current?.abort();
            const controller = new AbortController();
            presenterAbortRef.current = controller;
            onStoppableChange(false);
            setReactPresenter({
              Comp,
              value: payload.data,
              token: payload.token,
              signal: controller.signal,
            });
            return;
          }
          // Imperative ResultView presenter: ResultView._present owns its own
          // 15s deadline and pause/stash/resume lifecycle.
          presenterAbortRef.current?.abort();
          presenterAbortRef.current = null;
          setReactPresenter(null);
          const { ResultView } = await withDeadline(
            loadResultView(),
            PREVIEW_TIMEOUT_MS,
            "Custom result host timed out. Try Run again.",
          );
          if (cancelled || !slotRef.current) return;
          if (!imperativeRef.current) {
            const abort = new AbortController();
            abortRef.current = abort;
            imperativeRef.current = new ResultView(
              slotRef.current,
              abort.signal,
              error => onError(activeTokenRef.current, error),
            );
          }
          const rv = imperativeRef.current;
          if (pausedRef.current) {
            rv.stash(payload.data, payload.meta);
            onStoppableChange(Boolean(rv.stoppable));
            onPausedStash?.(payload.token);
            return;
          }
          onStoppableChange(true);
          const shown = await rv.show(payload.data, payload.meta);
          if (cancelled) return;
          onStoppableChange(Boolean(rv.stoppable));
          if (shown) onReady(payload.token, payload.data);
        } catch (error) {
          if (cancelled) return;
          onStoppableChange(false);
          onError(payload.token, error);
        }
      };
      void run();

      return () => {
        cancelled = true;
      };
    }, [payload?.token]);

    if (reactPresenter) {
      return h("div", { className: "lean-run-result" },
        h(ErrorBoundary, {
          resetKey: reactPresenter.token,
          onError: error => onError(reactPresenter.token, error),
          onCommitted: () => onReady(reactPresenter.token, reactPresenter.value),
        },
          h(reactPresenter.Comp, {
            value: reactPresenter.value,
            signal: reactPresenter.signal,
            paused,
          }),
        ),
      );
    }

    return h("div", { ref: slotRef, className: "lean-run-result", hidden: !payload });
  }

  function RunConsole({
    description,
    backend,
    context = "site",
    hostElement = null,
    instanceId = "lean-run-0",
    disabledReason = null,
    initialDraft = null,
    controllerRef = null,
    importCustomModule = undefined,
  }) {
    const kind = presentationKind(description.form);
    const scalar = scalarKind(description.form);
    const isDisplay = kind === "display";
    const isLive = kind === "automaton" || isDisplay;
    const isSequence = kind === "sequence";
    const isHtml = kind === "html";
    const isCanvas = kind === "canvas";
    const isScene3D = kind === "scene3d";
    const isCustom = kind === "custom";
    const hasView = isHtml || isSequence || isLive || isCanvas || isScene3D || isCustom;
    const isMultiline = Boolean(description.form?.input?.multiline);
    const numeric = scalar === "nat" || scalar === "uint64";
    const resultName = entryResultName(description.declaration);

    const startInput = initialDraft ?? description.initialInput ?? "";
    const [inputValue, setInputValue] = useState(startInput);
    const [state, setState] = useState("idle");
    const [commitSeq, setCommitSeq] = useState(0);
    const [outputText, setOutputText] = useState("");
    const [inputError, setInputError] = useState("");
    const [progress, setProgress] = useState(null);
    const [retained, setRetained] = useState(false);
    const [ready, setReady] = useState(false);
    const [playing, setPlaying] = useState(false);
    const [appliedInput, setAppliedInput] = useState(null);
    const [resultInput, setResultInput] = useState(null);
    const [viewPayload, setViewPayload] = useState(null);
    const [customStoppable, setCustomStoppable] = useState(false);
    const [active, setActive] = useState(true);
    const [paused, setPaused] = useState(() => typeof document !== "undefined" && document.hidden);

    const consoleRef = useRef(null);
    const inputRef = useRef(null);
    const statusRef = useRef(null);
    const runRef = useRef(null);
    const stopRef = useRef(null);
    const playRef = useRef(null);
    const stepRef = useRef(null);
    const focusedRef = useRef(null);

    const hostRef = useRef(null);
    const playerRef = useRef(null);
    const tokenRef = useRef(0);
    const settledTokenRef = useRef(0);
    const stateRef = useRef("idle");
    const readyRef = useRef(false);
    const rerunRef = useRef(false);
    const resumeAfterStartRef = useRef(false);
    const viewPayloadRef = useRef(null);
    const commitResolverRef = useRef(null);
    const viewTimerRef = useRef(null);
    const disabledRef = useRef(Boolean(disabledReason));
    const activeRef = useRef(true);
    const pausedRef = useRef(paused);
    const transitionSeqRef = useRef(0);
    const pendingEmitRef = useRef(null);

    stateRef.current = state;
    readyRef.current = ready;
    viewPayloadRef.current = viewPayload;
    disabledRef.current = Boolean(disabledReason);
    activeRef.current = active;
    pausedRef.current = paused;

    // Reset input only when the declaration's own initialInput changes (e.g. a
    // different block), preserving typed edits across unrelated Cast refreshes.
    const prevDescKeyRef = useRef(`${description.declaration}:${description.initialInput}`);
    useLayoutEffect(() => {
      const nextKey = `${description.declaration}:${description.initialInput}`;
      if (prevDescKeyRef.current !== nextKey) {
        prevDescKeyRef.current = nextKey;
        const initial = description.initialInput ?? "";
        setInputValue(initial);
        if (inputRef.current) inputRef.current.value = initial;
      }
    }, [description.declaration, description.initialInput]);

    const outerElement = () => hostElement ?? consoleRef.current?.closest(".lean-run") ?? null;

    const captureFocus = () => {
      if (typeof document !== "undefined") focusedRef.current = document.activeElement;
    };

    const queueEmit = (nextState, result = null) => {
      pendingEmitRef.current = { state: nextState, result, seq: transitionSeqRef.current };
    };

    const settleCommit = (expectedToken = null) => {
      // Both painted and superseded frames can settle before the host
      // promise resumes and installs its waiter. Cancellation has no token.
      if (expectedToken !== null) settledTokenRef.current = expectedToken;
      const entry = commitResolverRef.current;
      if (!entry) return;
      if (expectedToken !== null && entry.token !== expectedToken) return;
      commitResolverRef.current = null;
      entry.resolve(expectedToken !== null);
    };

    const transition = (nextState, text = "") => {
      captureFocus();
      const seq = ++transitionSeqRef.current;
      pendingEmitRef.current = null;
      stateRef.current = nextState;
      const el = outerElement();
      // Non-terminal/clearing states update data-state immediately so synchronous
      // Stop checks and back-to-back submits never observe a previous terminal state.
      // Terminal result states commit data-state in useLayoutEffect so observers
      // waking on data-state always see committed output, error, and view DOM.
      if (el && !disabledRef.current && !["success", "failed", "invalid input"].includes(nextState)) {
        el.dataset.state = nextState;
      }
      setState(nextState);
      setCommitSeq(seq);
      if (nextState !== "loading") setProgress(null);
      if (nextState === "invalid input") {
        setInputError(text);
        setOutputText("");
      } else {
        setInputError("");
        setOutputText(text);
      }
    };

    const clearView = keep => {
      settleCommit();
      if (keep && viewPayloadRef.current) {
        setRetained(true);
        // For automata, cancel any in-flight staged frame immediately while
        // keeping the last committed board visible and inert until Restart finishes.
        if (isLive && viewPayloadRef.current.stage) {
          const retainedOnly = { ...viewPayloadRef.current, stage: null };
          viewPayloadRef.current = retainedOnly;
          setViewPayload(retainedOnly);
        }
      } else {
        setRetained(false);
        viewPayloadRef.current = null;
        setViewPayload(null);
        setCustomStoppable(false);
      }
    };

    const resetTransientState = () => {
      tokenRef.current++;
      transitionSeqRef.current++;
      pendingEmitRef.current = null;
      clearTimeout(viewTimerRef.current);
      settleCommit();
      rerunRef.current = false;
      resumeAfterStartRef.current = false;
      readyRef.current = false;
      setReady(false);
      setPlaying(false);
      setRetained(false);
      viewPayloadRef.current = null;
      setViewPayload(null);
      setProgress(null);
      setInputError("");
      setOutputText("");
      setCustomStoppable(false);
    };

    const displayViewError = (token, error) => {
      if (token !== undefined && token !== tokenRef.current) return;
      settleCommit();
      setRetained(false);
      viewPayloadRef.current = null;
      setViewPayload(null);
      setCustomStoppable(false);
      if (isLive) {
        readyRef.current = false;
        setReady(false);
        setPlaying(false);
        playerRef.current?.reset();
        hostRef.current?.stop();
      }
      transition("failed", `Could not display the view. Try Run again. ${formatError(error)}`);
      queueEmit("failed");
    };

    const onViewReady = (token, customValue) => {
      if (token !== tokenRef.current) return;
      setRetained(false);
      const current = viewPayloadRef.current;
      if (isLive) {
        const frame = current?.stage?.data;
        if (isDisplay) playerRef.current.commit(current.stage.demand);
        const ok = frame?.error?.kind === "none";
        const wasInitial = Boolean(current?.stage?.isInitial);
        if (wasInitial) {
          const shouldResume = resumeAfterStartRef.current;
          resumeAfterStartRef.current = false;
          readyRef.current = ok;
          setReady(ok);
          const shownState = ok ? "success" : "invalid input";
          transition(shownState, shownState === "invalid input" ? (frame.error.value ?? "") : "");
          queueEmit(shownState, ok ? frame : null);
          // Settle this completed commit BEFORE play() starts the next advance
          // and installs its own commit resolver.
          settleCommit(token);
          if (ok && shouldResume && !pausedRef.current && (!isDisplay || current.stage.demand === "step")) playerRef.current?.play();
        } else {
          if (!ok) {
            readyRef.current = false;
            setReady(false);
            playerRef.current?.pause();
          }
          transition(ok ? "success" : "failed");
          queueEmit(ok ? "success" : "failed", ok ? frame : null);
          settleCommit(token);
        }
        return;
      }
      // SequenceView.error carries the input diagnostic in its only frame.
      // A later error is part of a trace the reader can still inspect.
      const invalid = isSequence && !current.data.steps.length && current.data.initial.error.kind === "some";
      const state = invalid ? "invalid input" : "success";
      transition(state);
      queueEmit(state, invalid ? null : customValue ?? current?.data ?? null);
      settleCommit(token);
    };

    const handlePause = () => {
      pausedRef.current = true;
      resumeAfterStartRef.current = false;
      if (isDisplay) playerRef.current?.suspend(true);
      else playerRef.current?.pause();
      setPaused(true);
      if (isCustom && stateRef.current === "loading view" && viewPayloadRef.current) {
        transition("paused");
      }
    };

    const handleResume = () => {
      pausedRef.current = false;
      setPaused(false);
      if (isDisplay) playerRef.current?.suspend(false);
      if (isCustom && stateRef.current === "paused" && viewPayloadRef.current) {
        transition("loading view");
      }
    };

    // Subscribe to document visibilitychange directly inside RunConsole so both
    // published sites and the Cast infoview pause recorded, live and custom
    // views when hidden (StrictMode-safe symmetric cleanup).
    useLayoutEffect(() => {
      if (typeof document === "undefined") return;
      const onVisibilityChange = () => {
        if (document.hidden) handlePause();
        else handleResume();
      };
      document.addEventListener("visibilitychange", onVisibilityChange);
      return () => document.removeEventListener("visibilitychange", onVisibilityChange);
    }, [isCustom, isDisplay]);

    // Own the ExperimentHost and Playback for the lifetime of this
    // description + backend pair. Every rebind clears previous generation state
    // while preserving the reader's typed draft.
    useLayoutEffect(() => {
      resetTransientState();
      if (disabledReason || !backend) return;
      let alive = true;
      const liveFrame = (value, token, isInitial) => ({
        kind, hasBoard: true,
        stage: isDisplay
          ? { data: value.frame, controls: value.controls, demand: value.demand, token, isInitial }
          : { data: value, token, isInitial },
      });
      const host = new ExperimentHost(description, (nextState, value = "", meta = null) => {
        if (!alive) return;
        if (["idle", "stopped", "failed"].includes(nextState)) resumeAfterStartRef.current = false;
        if (isLive && nextState === "advancing") {
          transition(nextState);
          return;
        }
        if (isLive && nextState === "success" && readyRef.current && viewPayloadRef.current) {
          const token = ++tokenRef.current;
          const next = liveFrame(value, token, false);
          viewPayloadRef.current = next;
          setViewPayload(next);
          return;
        }
        if (isLive) {
          readyRef.current = false;
          setReady(false);
          setPlaying(false);
          playerRef.current?.reset();
        }
        const canRetain = isHtml || isSequence || isLive;
        const keep = canRetain && rerunRef.current && ["idle", "loading", "running", "success"].includes(nextState);
        rerunRef.current = keep && nextState !== "success";
        if (!keep || nextState === "stopped" || nextState === "idle" || nextState === "failed") {
          tokenRef.current++;
        }
        clearView(keep);
        if (nextState === "success" && hasView) {
          const token = ++tokenRef.current;
          if (isLive) {
            const next = liveFrame(value, token, true);
            viewPayloadRef.current = next;
            transition("loading view");
            setViewPayload(next);
            return;
          }
          const next = { kind, data: value, meta, token, isInitial: true };
          viewPayloadRef.current = next;
          if (isCustom && pausedRef.current) {
            setViewPayload(next);
            transition("paused");
            return;
          }
          transition("loading view");
          setViewPayload(next);
        } else {
          transition(nextState, value);
          queueEmit(nextState, nextState === "success" ? value : null);
        }
      }, backend, nextProgress => {
        if (!alive || stateRef.current !== "loading") return;
        setProgress(nextProgress);
      });
      hostRef.current = host;

      const Player = isDisplay ? DisplayPlayback : Playback;
      const player = isLive ? new Player(async target => {
        let resolveCommit;
        const waitCommit = new Promise(resolve => { resolveCommit = resolve; });
        if (isDisplay && target !== null) await host.dispatch(target);
        else await host.advance();
        if (!alive) throw new DOMException("Presentation stopped", "AbortError");
        const expectedToken = tokenRef.current;
        if (settledTokenRef.current === expectedToken) return;
        commitResolverRef.current = { token: expectedToken, resolve: resolveCommit };
        if (!await waitCommit) throw new DOMException("Presentation stopped", "AbortError");
      }, () => {
        if (!alive) return;
        setPlaying(Boolean(player.playing));
      }) : null;
      if (isDisplay) player.suspend(pausedRef.current);
      playerRef.current = player;

      transition("idle");
      return () => {
        alive = false;
        tokenRef.current++;
        clearTimeout(viewTimerRef.current);
        settleCommit();
        player?.reset();
        host.dispose();
        hostRef.current = null;
        playerRef.current = null;
      };
    }, [backend, description, disabledReason]);

    // Compute stale, status text, and button states declaratively.
    const effectiveState = disabledReason ? "disabled" : state;
    const busy = busyStates.has(effectiveState);
    const stale = !disabledReason && !isLive && !isCustom && effectiveState === "success" &&
      resultInput !== null && inputValue !== resultInput;
    const editedLive = isLive && ready && appliedInput !== null && inputValue !== appliedInput;
    const demand = isDisplay ? playerRef.current?.demand : null;
    const playLeads = isLive ? ready && !editedLive && Boolean(viewPayload) && (!isDisplay || demand === "step") :
      isSequence && !stale && effectiveState === "success" && viewPayload?.data.steps.length > 0;
    const traceStatus = playing ? "Playing" : "Trace ready";

    const statusLabel = disabledReason ? disabledReason :
      stale ? "Edited \u2014 Run to update" :
      isDisplay && ready && demand !== "step" ?
        (demand === "done" ? "Complete" : paused ? "Paused" :
          demand === "refine" || effectiveState === "advancing" ? "Updating" : "Ready") :
      isLive && ready && (effectiveState === "success" || effectiveState === "advancing") ?
        (playing ? "Playing" : effectiveState === "advancing" ? "Advancing" : "Paused") :
      effectiveState === "idle" ? "Ready" :
      effectiveState === "loading" && progress?.phase === "download" ? "Downloading Lean" :
      effectiveState === "loading" && progress?.phase === "start" ? "Starting Lean" :
      effectiveState === "success" && isSequence ? traceStatus :
      effectiveState[0].toUpperCase() + effectiveState.slice(1);

    const showMeter = !disabledReason && effectiveState === "loading" &&
      progress?.phase === "download" && progress.total > 0;
    const meterValue = showMeter ? Math.min(progress.loaded, progress.total) : 0;

    const runDisabled = Boolean(disabledReason) || !active || (busy && !(isLive && ready));
    const stoppable = busy || customStoppable || (isSequence && effectiveState === "success") ||
      (isLive && (ready || hostRef.current?.session));
    const stopDisabled = Boolean(disabledReason) || !stoppable;

    // Synchronize host dataset attributes, transfer focus away from a button
    // that just became disabled, and dispatch queued lean-run-result events
    // AFTER DOM/attributes have committed.
    useLayoutEffect(() => {
      const el = outerElement();
      if (el) {
        el.dataset.state = effectiveState;
        el.toggleAttribute("data-stale", stale);
        if (context === "site") {
          el.dataset.enhanced = "true";
          el.dataset.instance = instanceId;
        }
      }
      const focused = focusedRef.current;
      focusedRef.current = null;
      const root = el ?? consoleRef.current;
      if (focused && focused.disabled && root?.contains(focused)) {
        const order = focused === runRef.current
          ? [stopRef.current, playRef.current, stepRef.current]
          : [runRef.current, stopRef.current, playRef.current, stepRef.current];
        order.find(control => control && !control.disabled)?.focus({ preventScroll: true });
      }
      if (disabledReason) {
        pendingEmitRef.current = null;
      } else {
        const pending = pendingEmitRef.current;
        if (pending && el &&
            pending.seq === commitSeq &&
            effectiveState === stateRef.current &&
            pending.state === effectiveState) {
          pendingEmitRef.current = null;
          el.dispatchEvent(new CustomEvent("lean-run-result", {
            bubbles: true,
            detail: { state: pending.state, result: pending.result },
          }));
        }
      }
    });

    // Expose imperative controller for Slides, pagehide, Cast abort, and
    // viewport preloading without leaking React internals.
    const prepare = () => {
      if (disabledRef.current) return;
      if (!["failed", "stopped"].includes(stateRef.current)) hostRef.current?.prepare();
    };

    const stop = (nextState = "stopped") => {
      captureFocus();
      tokenRef.current++;
      rerunRef.current = false;
      clearTimeout(viewTimerRef.current);
      hostRef.current?.stop(nextState);
    };

    useLayoutEffect(() => {
      if (!controllerRef) return;
      controllerRef.current = {
        prepare,
        inView(shown) {
          clearTimeout(viewTimerRef.current);
          if (disabledRef.current || (shown && navigator.connection?.saveData)) return;
          viewTimerRef.current = setTimeout(
            shown ? prepare : () => hostRef.current?.release(),
            shown ? DWELL_MS : RELEASE_MS,
          );
        },
        setActive(shown) {
          const next = Boolean(shown);
          activeRef.current = next;
          setActive(next);
        },
        stop,
        pause: handlePause,
        resume: handleResume,
      };
      return () => { controllerRef.current = null; };
    });

    const onSubmit = event => {
      event.preventDefault();
      // Check synchronous refs so rapid back-to-back submits before commit
      // cannot overwrite resultInput / appliedInput for an already-running call.
      if (disabledRef.current || !activeRef.current ||
          (busyStates.has(stateRef.current) && !(isLive && readyRef.current))) {
        return;
      }
      const currentInput = inputRef.current ? inputRef.current.value : inputValue;
      if (currentInput !== inputValue) setInputValue(currentInput);
      try {
        validateInput(scalar, currentInput);
      } catch (error) {
        hostRef.current?.reset();
        transition("invalid input", error.message);
        queueEmit("invalid input");
        return;
      }
      const canRetain = isHtml || isSequence || isLive;
      rerunRef.current = canRetain && Boolean(viewPayloadRef.current) && stateRef.current !== "invalid input";
      if (isLive) {
        const wasPlaying = Boolean(playerRef.current?.playing);
        // Synchronously invalidate any in-flight advance frame BEFORE stopping
        // the old session so a retiring iframe load cannot publish success for
        // the replacement run.
        tokenRef.current++;
        if (rerunRef.current) clearView(true);
        if (hostRef.current?.session || hostRef.current?.pending) hostRef.current.stop("idle");
        resumeAfterStartRef.current = wasPlaying;
        setAppliedInput(currentInput);
      }
      setResultInput(currentInput);
      hostRef.current?.invoke(currentInput).catch(() => {});
    };

    const onInputChange = event => {
      const next = event.target.value;
      setInputValue(next);
      if (isLive) return;
      if (stateRef.current === "success" && !isCustom) {
        const nextStale = resultInput !== null && next !== resultInput;
        const el = outerElement();
        if (el && !disabledRef.current) el.toggleAttribute("data-stale", nextStale);
        const textNode = statusRef.current?.firstChild;
        if (textNode && textNode.nodeType === 3) {
          textNode.data = nextStale ? "Edited \u2014 Run to update" : (isSequence ? traceStatus : "Success");
        }
        return;
      }
      rerunRef.current = false;
      hostRef.current?.reset();
    };

    const onTextareaKeyDown = event => {
      if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
        event.preventDefault();
        event.currentTarget.form?.requestSubmit();
      }
    };

    const hintId = isMultiline ? `${instanceId}-hint` : null;
    const errorId = `${instanceId}-error`;
    const describedBy = [hintId, inputError ? errorId : null].filter(Boolean).join(" ") || undefined;
    const placeholder = numeric ? "0" : "Enter text";

    let labelNode;
    if (description.label) {
      labelNode = h("span", null, description.label);
    } else if (description.parameter) {
      labelNode = h("code", null, `${description.parameter} : ${SCALAR_TYPE_NAME[scalar]}`);
    } else {
      labelNode = h("span", null, SCALAR_FALLBACK_LABEL[scalar]);
    }

    let controlNode;
    if (scalar === "bool") {
      controlNode = h("select", {
        ref: inputRef,
        defaultValue: initialDraft ?? description.initialInput ?? "false",
        "aria-invalid": inputError ? "true" : undefined,
        "aria-describedby": describedBy,
        onChange: onInputChange,
      },
        h("option", { value: "false" }, "false"),
        h("option", { value: "true" }, "true"),
      );
    } else if (isMultiline) {
      controlNode = h("textarea", {
        ref: inputRef,
        rows: 4,
        maxLength: 4096,
        defaultValue: startInput,
        placeholder,
        spellCheck: "false",
        autoCapitalize: "off",
        autoCorrect: "off",
        "aria-keyshortcuts": "Control+Enter Meta+Enter",
        "aria-invalid": inputError ? "true" : undefined,
        "aria-describedby": describedBy,
        onInput: onInputChange,
        onKeyDown: onTextareaKeyDown,
      });
    } else {
      controlNode = h("input", {
        ref: inputRef,
        type: "text",
        inputMode: numeric ? "numeric" : undefined,
        defaultValue: startInput,
        placeholder,
        maxLength: 4096,
        autoComplete: "off",
        spellCheck: numeric ? undefined : "false",
        autoCapitalize: numeric ? undefined : "off",
        autoCorrect: numeric ? undefined : "off",
        "aria-invalid": inputError ? "true" : undefined,
        "aria-describedby": describedBy,
        onInput: onInputChange,
      });
    }

    let viewNode = null;
    if (isHtml) {
      viewNode = h(HtmlPreview, {
        payload: viewPayload, title: resultName, retained,
        onReady: onViewReady, onError: displayViewError,
      });
    } else if (isSequence) {
      viewNode = h(SequenceView, {
        payload: viewPayload, title: resultName, retained: retained || effectiveState === "loading view", paused,
        playLeads, playing, onPlayingChange: setPlaying,
        onReady: onViewReady, onError: displayViewError,
      });
    } else if (isLive) {
      viewNode = h(AutomatonView, {
        hasBoard: Boolean(viewPayload?.hasBoard),
        content: description.form.presentation.frame,
        stage: viewPayload?.stage ?? null,
        title: resultName,
        retained,
        ready: ready && (!isDisplay || !paused),
        playing,
        playLeads,
        player: playerRef.current,
        playRef,
        stepRef,
        onPlayToggle: () => {
          if (!readyRef.current || document.hidden) return;
          captureFocus();
          if (playerRef.current?.playing) playerRef.current.pause();
          else playerRef.current?.play();
        },
        onStep: () => {
          if (!readyRef.current || document.hidden) return;
          if (isDisplay) playerRef.current?.requestStep();
          else void playerRef.current?.step();
        },
        acceptStage: stage => {
          if (stage.token !== tokenRef.current) return false;
          // A newer target arrived before this frame painted. Keep the last
          // complete image while the next event uses the updated model.
          if (isDisplay && playerRef.current?.hasNextTarget &&
              !["done", "error"].includes(stage.demand)) {
            settleCommit(stage.token);
            return false;
          }
          return true;
        },
        onCommit: onViewReady,
        onError: displayViewError,
      });
    } else if (isCanvas) {
      viewNode = h(CanvasView, {
        payload: viewPayload, onReady: onViewReady, onError: displayViewError,
      });
    } else if (isScene3D) {
      viewNode = h(Scene3DView, {
        payload: viewPayload, onReady: onViewReady, onError: displayViewError,
      });
    } else if (isCustom) {
      viewNode = h(CustomResultView, {
        payload: viewPayload,
        paused,
        onReady: onViewReady,
        onError: displayViewError,
        onStoppableChange: setCustomStoppable,
        onPausedStash: token => {
          if (token === tokenRef.current) transition("paused");
        },
        importModule: importCustomModule,
      });
    }

    const consoleStyle = typeof description.height === "number"
      ? { "--lean-run-frame-height": `${description.height}px` }
      : undefined;

    const preloadHandlers = context !== "infoview" ? {
      onPointerEnter: prepare,
      onFocus: prepare,
      onTouchStart: prepare,
    } : {};

    return h("div", {
      ref: consoleRef,
      className: "lean-run-console",
      style: consoleStyle,
      ...preloadHandlers,
    },
      h("form", { onSubmit },
        h("label", null, labelNode, controlNode),
        h("button", {
          ref: runRef,
          type: "submit",
          "data-primary": !playLeads ? "" : undefined,
          disabled: runDisabled,
        }, isLive && ready ? "Restart" : "Run"),
        h("button", {
          ref: stopRef,
          type: "button",
          className: "lean-run-stop",
          disabled: stopDisabled,
          onClick: () => stop(),
        }, "Stop"),
      ),
      isMultiline ? h("p", { className: "lean-run-input-hint", id: hintId }, platformShortcutHint()) : null,
      h("p", {
        className: "lean-run-input-error",
        id: errorId,
        role: "alert",
        hidden: !inputError,
      }, inputError),
      isLive ? h("p", {
        className: "lean-run-input-note",
        role: "status",
      }, editedLive ? "Edits apply on Restart." : "") : null,
      h("p", { ref: statusRef, className: "lean-run-status", role: "status", "aria-live": "polite" },
        statusLabel,
        h("span", { className: "lean-run-progress", hidden: !showMeter },
          h("progress", {
            "aria-label": "Download",
            max: showMeter ? progress.total : undefined,
            value: showMeter ? meterValue : undefined,
          }),
          h("span", { "aria-hidden": "true" },
            showMeter ? `${megabytes(meterValue)} of ${megabytes(progress.total)} MB` : ""),
        ),
      ),
      h("output", { className: "lean-run-output", "aria-label": "Result" }, outputText),
      viewNode ? h(ErrorBoundary, {
        resetKey: viewPayload?.stage?.token ?? viewPayload?.token ?? 0,
        onError: error => displayViewError(viewPayloadRef.current?.stage?.token ?? viewPayloadRef.current?.token, error),
      }, viewNode) : null,
    );
  }

  return {
    ErrorBoundary,
    HtmlPreview,
    SequenceView,
    AutomatonView,
    CanvasView,
    Scene3DView,
    CustomResultView,
    RunConsole,
  };
}
