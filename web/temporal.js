import { MAX_FRAMES, frameErrorText } from "./contract.js";
import { Playback } from "./playback.js";
import { formatError } from "./lifetime.js";
import { paintLiveFrame, previewScope, releaseCanvas, waitForPreview } from "./presenter.js";

let nextPanelId = 0;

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
    delay, onDelay, playing, behind, ready, replay, primary, playRef, onPlayToggle, position, children,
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
          defaultValue: String(delay ?? 200),
          onChange: event => onDelay(Number(event.target.value)),
        }, [100, 200, 500, 1000, 2000].map(ms =>
          h("option", { key: ms, value: String(ms) }, ms / 1000 + " s"))),
      ),
      h("output", {
        className: "lean-run-sequence-position",
        "aria-live": playing || behind ? "off" : "polite",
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
        if (scope.closed) return;
        if (next < last && target.error.kind === "none") player.finish();
        else player.reset();
      } catch (error) {
        if (error?.name !== "AbortError") {
          player.reset();
          onError(error);
        }
      } finally {
        if (loading.current === scope) loading.current = null;
        scope.close();
      }
    }, () => onPlayingChange?.(player.playing), 1000));

    // A keyed cursor owns its first paint. Later selections never publish
    // another result, even when the reader returns to the first frame.
    const initial = useRef({ loaded: false });
    useLayoutEffect(() => {
      const scope = initial.current && previewScope(true);
      if (scope) waitForPreview(frameRef.current, scope.signal, initial.current).then(
        () => {
          if (scope.closed) return;
          initial.current = null;
          onReady();
        },
        error => { if (error?.name !== "AbortError") onError(error); },
      ).finally(() => scope.close());
      return () => {
        scope?.close();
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
        delay: player.delay, onDelay: ms => player.setDelay(ms),
        playing, position, primary: playLeads, replay: last > 0 && selected === last,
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

  function TargetSliders({ controls, onTarget, disabled, finished }) {
    const [draft, setDraft] = useState(() => controls.map(c => c.value));
    // Multiple inputs can fire before React commits the previous edit.
    const latest = useRef(draft);
    return h("div", { className: "lean-run-targets" }, controls.map((control, i) => {
      // A terminal frame retires edits that never reached Lean.
      const value = finished ? control.value : draft[i];
      const pending = control.value !== value;
      return h("label", { key: i, className: "lean-run-target" },
        h("span", null, control.label),
        h("span", { className: "lean-run-target-value", "aria-hidden": "true" },
          pending && h("span", null, control.value, " → "), value),
        h("input", {
          type: "range", className: "lean-run-scrubber",
          "aria-label": control.label, min: control.min, max: control.max, step: 1,
          "aria-valuetext": pending ? `${value} requested, frame target ${control.value}` : undefined,
          value, disabled,
          onInput: event => {
            const next = latest.current.slice();
            next[i] = event.currentTarget.valueAsNumber;
            latest.current = next;
            setDraft(next);
            onTarget(next);
          },
        }));
    }));
  }

  function AutomatonView({
    hasBoard, stage, content = "html", title, retained, ready, playing, canStep, playLeads, delay, onDelay, onTarget, behind,
    playRef, stepRef, onPlayToggle, onStep, onPresent, onError,
  }) {
    const rootRef = useRef(null);
    const surfaces = [useRef(null), useRef(null)];
    const [shownFrame, setShownFrame] = useState(null);
    const activeSlot = shownFrame?.slot ?? 0;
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
      if (!visible) setShownFrame(null);
      if (!visible || content !== "canvas") return;
      // Capture both buffers before React detaches their refs.
      const canvases = surfaces.map(ref => ref.current);
      return () => canvases.forEach(releaseCanvas);
    }, [visible, content]);

    // Only an accepted paint swaps the slot, label and controls together.
    useLayoutEffect(() => {
      if (!stage) return;
      let frameError = "";
      try {
        frameError = frameErrorText(stage.data, content);
      } catch (error) {
        onError(stage.token, error);
        return;
      }
      const slot = 1 - activeSlot;
      const scope = previewScope(stage.isInitial);
      paintLiveFrame(surfaces[slot].current, content, stage.data.content, loadCanvas, scope.signal).then(
        () => {
          if (scope.closed) return;
          onPresent(stage, () => setShownFrame({
            slot,
            label: stage.data.label, errorText: frameError,
            caption: content === "canvas" ? stage.data.content.caption : "",
            demand: stage.demand, controls: stage.controls,
            run: stage.run,
          }));
        },
        error => {
          if (scope.signal.reason?.name !== "AbortError") onError(stage.token, new Error(formatError(error)));
        },
      ).finally(() => scope.close());
      return () => scope.close();
    }, [stage?.token]);

    const slotProps = slot => {
      const current = slot === activeSlot;
      const props = {
        ref: surfaces[slot],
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
        key: shownFrame.run, controls: shownFrame.controls, onTarget,
        finished: shownFrame.demand === "done" || shownFrame.demand === "error",
        disabled: !ready || retained || shownFrame.demand === "done",
      }),
      !showToolbar ?
        h("output", { className: "lean-run-sequence-position",
          "aria-live": behind ? "off" : "polite" }, shownFrame.label) :
      h(PlaybackControls, {
        delay, onDelay, playing, behind, ready, primary: playLeads, playRef, onPlayToggle,
        position: shownFrame?.label ?? "",
      },
        h("button", {
          ref: stepRef,
          type: "button",
          className: "lean-run-step",
          disabled: !ready || !canStep,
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
