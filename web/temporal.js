import { MAX_FRAMES, frameErrorText } from "./contract.js";
import { Playback } from "./playback.js";
import { Scope, formatError, waitForSignal } from "./lifetime.js";
import { PREVIEW_TIMEOUT_MS, releaseCanvas, waitForPreview } from "./presenter.js";

let nextPanelId = 0;

function previewScope(initial = false) {
  const scope = new Scope();
  const message = initial
    ? "View loading timed out. Try Run again."
    : "Frame loading timed out. Try Run again.";
  const timer = setTimeout(() => scope.close(new DOMException(message, "TimeoutError")), PREVIEW_TIMEOUT_MS);
  scope.add(() => clearTimeout(timer));
  return scope;
}

function validateSequenceData(data) {
  if (!data || typeof data !== "object" || !Array.isArray(data.steps) || data.steps.length >= MAX_FRAMES) {
    return { frames: null, error: new Error(`A sequence presentation needs between 1 and ${MAX_FRAMES} frames`) };
  }
  const frames = [data.initial, ...data.steps];
  try {
    for (const frame of frames) frameErrorText(frame);
    return { frames, error: null };
  } catch (error) {
    return { frames: null, error };
  }
}

export function createTemporalViews(React, useInert, loadCanvas) {
  const { createElement: h, useLayoutEffect, useRef, useState } = React;

  function PlaybackControls({
    player, playing, ready, replay, primary, playRef, onPlayToggle, position, children,
  }) {
    return h("div", { className: "lean-run-view-toolbar", role: "group", "aria-label": "Playback" },
      h("button", {
        ref: playRef,
        type: "button",
        className: "lean-run-play",
        "data-primary": primary ? "" : undefined,
        "data-playing": playing ? "" : undefined,
        disabled: !ready,
        onClick: onPlayToggle,
      }, playing ? "Pause" : replay ? "Replay" : "Play"),
      children,
      h("label", { className: "lean-run-delay" }, "Delay",
        h("select", {
          "aria-label": "Delay between steps",
          disabled: !ready,
          defaultValue: String(player?.delay ?? 200),
          onChange: event => player.setDelay(Number(event.target.value)),
        }, [100, 200, 500, 1000, 2000].map(ms =>
          h("option", { key: ms, value: String(ms) }, ms / 1000 + " s"))),
      ),
      h("output", {
        className: "lean-run-sequence-position",
        "aria-live": playing ? "off" : "polite",
      }, position),
    );
  }

  // A new Run mounts a new cursor. Only its selected frame goes into the DOM.
  function SequenceInner({ frames, suspended, playLeads, playing, onPlayingChange, onReady, onError }) {
    const panelIdRef = useRef(null);
    if (!panelIdRef.current) panelIdRef.current = `lean-run-frame-${++nextPanelId}`;
    const panelId = panelIdRef.current;
    const tabRefs = useRef([]);
    const frameRef = useRef(null);
    const cursor = useRef(0);
    const loading = useRef(null);
    const [selected, setSelected] = useState(0);
    const last = frames.length - 1;
    const frame = frames[selected];
    const errorText = frameErrorText(frame);
    const position = `Step ${selected + 1} of ${frames.length}: ${frame.label}`;

    const [player] = useState(() => new Playback(async () => {
      const current = cursor.current;
      const next = current === last ? 0 : current + 1;
      const target = frames[next];
      // The renderer reuses an identical srcdoc without another load event.
      const changed = target.content !== frames[current].content;
      const scope = loading.current = previewScope();
      try {
        const painted = changed ? waitForPreview(frameRef.current, scope.signal) : null;
        cursor.current = next;
        setSelected(next);
        await painted;
        return next < last && target.error.kind === "none";
      } catch (error) {
        if (error?.name !== "AbortError") onError(error);
        return false;
      } finally {
        if (loading.current === scope) loading.current = null;
        scope.close();
      }
    }, () => onPlayingChange?.(player.playing), 1000));

    // A keyed cursor owns its first paint. Later selections never publish
    // another result, even when the reader returns to the first frame.
    useLayoutEffect(() => {
      const scope = previewScope(true);
      waitForPreview(frameRef.current, scope.signal).then(
        () => { if (!scope.signal.aborted) onReady(); },
        error => { if (error?.name !== "AbortError") onError(error); },
      ).finally(() => scope.close());
      return () => {
        scope.close();
        player.reset();
        loading.current?.close();
      };
    }, [player]);
    useLayoutEffect(() => {
      if (suspended) {
        player.reset();
        loading.current?.close();
      }
    }, [suspended]);

    // Scroll only the strip. Following a trace must not move the document.
    useLayoutEffect(() => {
      const tab = tabRefs.current[selected];
      const strip = tab?.parentElement;
      if (!strip) return;
      // Leave space for the focus outline at both ends.
      const inset = strip.firstElementChild.offsetLeft;
      const left = tab.offsetLeft - inset;
      const right = tab.offsetLeft + tab.offsetWidth + inset;
      if (left < strip.scrollLeft) strip.scrollLeft = left;
      else if (right > strip.scrollLeft + strip.clientWidth) strip.scrollLeft = right - strip.clientWidth;
    }, [selected]);

    const select = index => {
      player.reset();
      loading.current?.close();
      const target = Math.max(0, Math.min(index, last));
      cursor.current = target;
      setSelected(target);
      return target;
    };

    const onKeyDown = event => {
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      const targets = {
        ArrowLeft: selected - 1,
        ArrowUp: selected - 1,
        ArrowRight: selected + 1,
        ArrowDown: selected + 1,
        Home: 0,
        End: frames.length - 1,
      };
      if (!(event.key in targets)) return;
      event.preventDefault();
      const next = select(targets[event.key]);
      tabRefs.current[next]?.focus();
    };

    return h("div", { className: "lean-run-sequence-controls" },
      h(PlaybackControls, {
        player, playing, position, primary: playLeads, replay: last > 0 && selected === last,
        ready: last > 0 && !suspended,
        onPlayToggle: () => {
          if (player.playing) player.pause();
          else if (!document.hidden) player.play();
        },
      },
        h("button", {
          type: "button",
          className: "lean-run-sequence-prev",
          "aria-disabled": selected === 0 ? "true" : "false",
          onClick: () => { if (selected > 0) select(selected - 1); },
        }, "Previous"),
        h("button", {
          type: "button",
          className: "lean-run-sequence-next",
          "aria-disabled": selected + 1 === frames.length ? "true" : "false",
          onClick: () => { if (selected + 1 < frames.length) select(selected + 1); },
        }, "Next"),
      ),
      last > 0 && h("input", {
        type: "range", min: 0, max: last, value: selected,
        className: "lean-run-scrubber",
        "aria-label": "Recorded step", "aria-valuetext": position,
        onInput: event => select(Number(event.target.value)),
      }),
      h("div", {
        className: "lean-run-sequence-strip",
        role: "tablist",
        "aria-label": "Steps",
        onKeyDown,
      }, frames.map((item, i) => h("button", {
        key: i,
        ref: el => { tabRefs.current[i] = el; },
        type: "button",
        className: "lean-run-sequence-step",
        role: "tab",
        "aria-controls": panelId,
        "aria-selected": i === selected ? "true" : "false",
        tabIndex: i === selected ? 0 : -1,
        "data-step": String(i),
        onClick: () => select(i),
      }, item.label))),
      h("p", { className: "lean-run-sequence-error", role: "alert" }, errorText),
      h("iframe", {
        id: panelId, ref: frameRef,
        role: "tabpanel",
        className: "lean-run-sequence-frame",
        title: "Selected step",
        sandbox: "",
        referrerPolicy: "no-referrer",
        srcDoc: frame.content,
      }),
    );
  }

  function SequenceView({
    payload, title, retained, paused, playLeads, playing, onPlayingChange, onReady, onError,
  }) {
    const rootRef = useRef(null);
    useInert(rootRef, retained);

    const validated = payload ? validateSequenceData(payload.data) : { frames: null, error: null };

    useLayoutEffect(() => {
      if (validated.error) onError(payload.token, validated.error);
    }, [payload?.token]);

    return h("div", {
      ref: rootRef,
      className: "lean-run-sequence",
      role: "group",
      "aria-label": title,
      hidden: !(payload && validated.frames),
      "aria-busy": retained ? "true" : undefined,
    }, payload && validated.frames ? h(SequenceInner, {
      key: payload.token,
      frames: validated.frames, suspended: paused || retained, playLeads, playing, onPlayingChange,
      onReady: () => onReady(payload.token),
      onError: error => onError(payload.token, error),
    }) : null);
  }

  function TargetSliders({ controls, player, disabled, finished }) {
    const [draft, setDraft] = useState(() => controls.map(c => c.value));
    // Multiple inputs can fire before React commits the previous edit.
    const latest = useRef(draft);
    return controls.map((control, i) => {
      // A terminal frame retires edits that never reached Lean.
      const value = finished ? control.value : draft[i];
      return h("label", { key: i, className: "lean-run-target" },
        h("span", null, control.label),
        h("input", {
          type: "range", className: "lean-run-scrubber",
          "aria-label": control.label, min: control.min, max: control.max, step: 1,
          value, disabled,
          onInput: event => {
            const next = latest.current.slice();
            next[i] = event.currentTarget.valueAsNumber;
            latest.current = next;
            setDraft(next);
            player.retarget(next);
          },
        }),
        h("span", { "aria-hidden": "true" }, value));
    });
  }

  function AutomatonView({
    hasBoard, stage, content = "html", title, retained, ready, playing, playLeads, player,
    playRef, stepRef, onPlayToggle, onStep, acceptStage, onCommit, onError,
  }) {
    const rootRef = useRef(null);
    const frameRefs = useRef([null, null]);
    const activeSlotRef = useRef(0);
    const [activeSlot, setActiveSlot] = useState(0);
    const [shownFrame, setShownFrame] = useState(null);
    useInert(rootRef, retained);

    const visible = Boolean(hasBoard ?? stage);
    // A display shows Play and Step only while its model proposes steps.
    const showToolbar = !(shownFrame?.controls && shownFrame.demand !== "step");
    // Removing the toolbar drops keyboard focus. Read focus before the commit,
    // while the old buttons are still in the document.
    const toolbarFocused = useRef(false);
    const toolbarShown = useRef(showToolbar);
    if (toolbarShown.current && !showToolbar) {
      toolbarFocused.current = Boolean(rootRef.current?.querySelector(".lean-run-view-toolbar")
        ?.contains(document.activeElement));
    }
    toolbarShown.current = showToolbar;
    useLayoutEffect(() => {
      if (showToolbar || !toolbarFocused.current) return;
      toolbarFocused.current = false;
      const slider = rootRef.current?.querySelector(".lean-run-target input");
      (slider && !slider.disabled ? slider : rootRef.current)?.focus({ preventScroll: true });
    }, [showToolbar]);

    useLayoutEffect(() => {
      if (!visible) {
        activeSlotRef.current = 0;
        setActiveSlot(0);
        setShownFrame(null);
      }
    }, [visible]);

    // Both buffers belong to the board. A stage can be superseded while the
    // previous frame stays visible. Capture the nodes before React clears refs.
    useLayoutEffect(() => {
      if (!visible || content !== "canvas") return;
      const canvases = frameRefs.current.slice();
      return () => canvases.forEach(releaseCanvas);
    }, [visible, content]);

    useLayoutEffect(() => {
      if (!stage) return;
      let frameError = "";
      try {
        frameError = frameErrorText(stage.data, content);
      } catch (error) {
        onError(stage.token, error);
        return;
      }
      const nextSlot = 1 - activeSlotRef.current;
      const nextFrame = frameRefs.current[nextSlot];
      if (!nextFrame) {
        onError(stage.token, new Error("Missing staged automaton preview"));
        return;
      }
      const scope = previewScope(stage.isInitial);
      const paint = async () => {
        if (content === "canvas") {
          const { drawCanvas } = await waitForSignal(loadCanvas(), scope.signal);
          if (!scope.signal.aborted) drawCanvas(nextFrame, stage.data.content);
        } else {
          nextFrame.setAttribute("srcdoc", stage.data.content);
          await waitForPreview(nextFrame, scope.signal);
        }
      };
      paint().then(
        () => {
          if (scope.signal.aborted) return;
          scope.close();
          if (acceptStage && !acceptStage(stage)) return;
          activeSlotRef.current = nextSlot;
          setActiveSlot(nextSlot);
          setShownFrame(previous => ({
            label: stage.data.label, errorText: frameError,
            caption: content === "canvas" ? stage.data.content.caption : "",
            demand: stage.demand, controls: stage.controls,
            run: stage.isInitial ? stage.token : previous?.run,
          }));
          onCommit(stage.token);
        },
        error => {
          if (scope.signal.aborted && scope.signal.reason?.name !== "TimeoutError") return;
          scope.close();
          onError(stage.token, new Error(formatError(error)));
        },
      );
      return () => scope.close();
    }, [stage?.token]);

    const slotProps = slot => {
      const current = slot === activeSlot;
      const props = {
        ref: el => { frameRefs.current[slot] = el; },
        "data-preview": current ? "current" : "next",
        "aria-hidden": current ? "false" : "true",
      };
      if (content === "canvas") {
        return { ...props, className: "lean-run-canvas-surface", role: "img", hidden: !current,
          "aria-label": shownFrame?.caption || shownFrame?.label || "Canvas result" };
      }
      return { ...props, className: "lean-run-automaton-frame",
        title: current ? "Current state" : "Next state", sandbox: "", referrerPolicy: "no-referrer" };
    };

    return h("div", {
      ref: rootRef,
      className: "lean-run-automaton",
      tabIndex: -1,
      role: "group",
      "aria-label": title,
      hidden: !(visible && shownFrame),
      "aria-busy": retained ? "true" : undefined,
    }, visible ? h("div", { className: "lean-run-automaton-controls" },
      shownFrame?.controls && h(TargetSliders, {
        key: shownFrame.run, controls: shownFrame.controls, player,
        finished: shownFrame.demand === "done" || shownFrame.demand === "error",
        disabled: !ready || retained || shownFrame.demand === "done",
      }),
      !showToolbar ?
        h("output", { className: "lean-run-sequence-position" }, shownFrame.label) :
      h(PlaybackControls, {
        player, playing, ready, primary: playLeads, playRef, onPlayToggle,
        position: shownFrame?.label ?? "",
      },
        h("button", {
          ref: stepRef,
          type: "button",
          className: "lean-run-step",
          disabled: !ready || playing,
          onClick: onStep,
        }, "Step"),
      ),
      h("p", { className: "lean-run-sequence-error", role: "alert" }, shownFrame?.errorText ?? ""),
      content === "canvas" ? h("figure", { className: "lean-run-canvas-figure" },
        h("canvas", slotProps(0)),
        h("canvas", slotProps(1)),
        shownFrame?.caption && h("figcaption", { className: "lean-run-canvas-caption" }, shownFrame.caption),
      ) : h("div", { className: "lean-run-automaton-preview" },
        h("iframe", slotProps(0)),
        h("iframe", slotProps(1)),
      ),
    ) : null);
  }

  return { SequenceView, AutomatonView };
}
