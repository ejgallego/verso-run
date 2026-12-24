import { createTemporalViews } from "./temporal.js";
import { hasSession as isLiveForm } from "./contract.js";
import { Execution, busyStates, canSubmit } from "./execution.js";
import { formatError } from "./lifetime.js";
import { PREVIEW_TIMEOUT_MS, previewScope, releaseCanvas, waitForPreview } from "./presenter.js";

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
      const scope = previewScope(true);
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
      ).finally(() => scope.close());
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
    const kind = description.form.presentation.kind;
    const scalar = description.form.input.kind;
    const isDisplay = kind === "display";
    const isLive = isLiveForm(description.form);
    const isSequence = kind === "sequence";
    const isHtml = kind === "html";
    const isCanvas = kind === "canvas";
    const isScene3D = kind === "scene3d";
    const isCustom = kind === "custom";
    const isMultiline = Boolean(description.form.input.multiline);
    const numeric = scalar === "nat" || scalar === "uint64";
    const resultName = entryResultName(description.declaration);

    const startInput = initialDraft ?? description.initialInput ?? "";
    const [inputValue, setInputValue] = useState(startInput);
    const [execution] = useState(() => new Execution(typeof document !== "undefined" && document.hidden));
    // A new presenter renders before the old binding's layout cleanup runs.
    // Keep the draft, but never interpret an old result with the new form.
    const [rendered, setRendered] = useState(null);
    const bound = rendered?.description === description && rendered.backend === backend &&
      rendered.disabledReason === disabledReason;
    const snapshot = bound ? rendered.snapshot : execution.idleSnapshot();
    const { state, ready, playing, progress, retained, resultInput, viewPayload, customStoppable, paused } = snapshot;
    const inputError = state === "invalid input" ? snapshot.text : "";
    const outputText = state === "invalid input" ? "" : snapshot.text;

    const consoleRef = useRef(null);
    const inputRef = useRef(null);
    const statusRef = useRef(null);
    const runRef = useRef(null);
    const stopRef = useRef(null);
    const playRef = useRef(null);
    const stepRef = useRef(null);
    const focusedRef = useRef(null);

    const viewTimerRef = useRef(null);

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

    // A binding owns its host and live playback. Replacing it retires every
    // pending presentation but leaves the reader's draft in the form.
    useLayoutEffect(() => {
      const close = execution.bind(description, disabledReason ? null : backend, (next, transition) => {
        if (transition) {
          captureFocus();
          // Stop is synchronous. Terminal states must wait for the result DOM.
          const el = outerElement();
          if (el && !disabledReason && !["success", "failed", "invalid input"].includes(next.state)) {
            el.dataset.state = next.state;
          }
        }
        setRendered({ description, backend, disabledReason, snapshot: next });
      });
      return () => {
        clearTimeout(viewTimerRef.current);
        close();
      };
    }, [backend, description, disabledReason]);

    const onViewReady = (token, value) => execution.viewReady(token, value);
    const displayViewError = (token, error) => execution.viewError(token, error);
    const handlePause = () => execution.setPaused(true);
    const handleResume = () => execution.setPaused(false);
    useLayoutEffect(() => {
      if (typeof document === "undefined") return;
      const changed = () => execution.setPaused(document.hidden);
      document.addEventListener("visibilitychange", changed);
      return () => document.removeEventListener("visibilitychange", changed);
    }, [execution]);

    // Compute stale, status text, and button states declaratively.
    const effectiveState = disabledReason ? "disabled" : state;
    const busy = busyStates.has(effectiveState);
    const stale = !disabledReason && !isLive && !isCustom && effectiveState === "success" &&
      resultInput !== null && inputValue !== resultInput;
    const editedLive = isLive && ready && resultInput !== null && inputValue !== resultInput;
    const { demand, behind, hasSession } = snapshot;
    // An overtaken frame is visible progress within the same update. Keep
    // the live status steady until the player catches up with the reader.
    const advancing = effectiveState === "advancing" || behind;
    const playLeads = isLive ? ready && !editedLive && Boolean(viewPayload) && (!isDisplay || demand === "step") :
      isSequence && !stale && effectiveState === "success" && viewPayload?.data.steps.length > 0;
    const traceStatus = playing ? "Playing" : "Trace ready";

    const statusLabel = disabledReason ? disabledReason :
      stale ? "Edited \u2014 Run to update" :
      isDisplay && ready && demand !== "step" ?
        (demand === "done" ? "Complete" : paused ? "Paused" :
          demand === "refine" || advancing ? "Updating" : "Ready") :
      isLive && ready && (effectiveState === "success" || effectiveState === "advancing") ?
        (playing ? "Playing" : advancing ? "Advancing" : "Paused") :
      effectiveState === "idle" ? "Ready" :
      effectiveState === "loading" && progress?.phase === "download" ? "Downloading Lean" :
      effectiveState === "loading" && progress?.phase === "start" ? "Starting Lean" :
      effectiveState === "success" && isSequence ? traceStatus :
      effectiveState[0].toUpperCase() + effectiveState.slice(1);

    const showMeter = !disabledReason && effectiveState === "loading" &&
      progress?.phase === "download" && progress.total > 0;
    const meterValue = showMeter ? Math.min(progress.loaded, progress.total) : 0;

    const runDisabled = Boolean(disabledReason) || !canSubmit(snapshot);
    const stoppable = busy || customStoppable || (isSequence && effectiveState === "success") ||
      (isLive && (ready || hasSession));
    const stopDisabled = Boolean(disabledReason) || !stoppable;

    // Install the controller before delivering results. A listener can stop
    // playback synchronously, including during the first frame of a restart.
    const prepare = () => execution.prepare();
    const stop = (nextState = "stopped") => {
      clearTimeout(viewTimerRef.current);
      execution.stop(nextState);
    };

    useLayoutEffect(() => {
      if (!controllerRef) return;
      controllerRef.current = {
        prepare,
        inView(shown) {
          clearTimeout(viewTimerRef.current);
          if (disabledReason || (shown && navigator.connection?.saveData)) return;
          viewTimerRef.current = setTimeout(
            shown ? prepare : () => execution.release(),
            shown ? DWELL_MS : RELEASE_MS,
          );
        },
        setActive: shown => execution.setActive(Boolean(shown)),
        stop,
        pause: handlePause,
        resume: handleResume,
      };
      return () => { controllerRef.current = null; };
    }, [controllerRef, disabledReason, execution]);

    // Synchronize host dataset attributes, transfer focus away from a button
    // that just became disabled, and dispatch queued lean-run-result events
    // AFTER DOM/attributes have committed.
    useLayoutEffect(() => {
      // Binding can queue a new snapshot in this commit. Placement metadata
      // and the disabled state already belong to the mounted props.
      const current = snapshot === execution.current;
      const el = outerElement();
      if (el) {
        if (current || !bound) {
          el.dataset.state = effectiveState;
          el.toggleAttribute("data-stale", stale);
        }
        if (context === "site") {
          el.dataset.enhanced = "true";
          el.dataset.instance = instanceId;
        }
      }
      if (!current) return;
      const focused = focusedRef.current;
      focusedRef.current = null;
      const root = el ?? consoleRef.current;
      if (focused && focused.disabled && root?.contains(focused)) {
        const order = focused === runRef.current
          ? [stopRef.current, playRef.current, stepRef.current]
          : [runRef.current, stopRef.current, playRef.current, stepRef.current];
        order.find(control => control && !control.disabled)?.focus({ preventScroll: true });
      }
      if (!disabledReason) execution.commit(snapshot, detail => {
        el?.dispatchEvent(new CustomEvent("lean-run-result", { bubbles: true, detail }));
      });
    });

    const onSubmit = event => {
      event.preventDefault();
      const input = inputRef.current?.value ?? inputValue;
      if (input !== inputValue) setInputValue(input);
      execution.submit(input);
    };

    const onInputChange = event => {
      const next = event.target.value;
      setInputValue(next);
      if (!execution.edit()) return;
      const { resultInput } = execution.current;
      const nextStale = resultInput !== null && next !== resultInput;
      const el = outerElement();
      if (el && !disabledReason) el.toggleAttribute("data-stale", nextStale);
      const textNode = statusRef.current?.firstChild;
      if (textNode?.nodeType === 3) {
        textNode.data = nextStale ? "Edited \u2014 Run to update" : (isSequence ? traceStatus : "Success");
      }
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
        playLeads, playing, onPlayingChange: value => execution.setPlaying(value),
        onReady: onViewReady, onError: displayViewError,
      });
    } else if (isLive) {
      const run = ready ? viewPayload.stage.run : null;
      viewNode = h(AutomatonView, {
        hasBoard: Boolean(viewPayload),
        content: description.form.presentation.frame,
        stage: viewPayload?.stage ?? null,
        title: resultName,
        retained,
        ready: ready && !paused,
        playing,
        playLeads,
        behind, delay: snapshot.delay, canStep: snapshot.canStep,
        onDelay: ms => execution.control(run, "delay", ms),
        onTarget: target => execution.control(run, "edit", target),
        playRef,
        stepRef,
        onPlayToggle: () => {
          if (document.hidden) return;
          captureFocus();
          execution.control(run, "toggle");
        },
        onStep: () => { if (!document.hidden) execution.control(run, "step"); },
        onPresent: (stage, swap) => execution.present(stage, swap),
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
        onStoppableChange: value => execution.setStoppable(value),
        onPausedStash: token => execution.pausedStash(token),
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
        // The displayed view outlives its paint token. Ignore a replaced view.
        onError: error => {
          if (execution.current.viewPayload === viewPayload) displayViewError(undefined, error);
        },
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
