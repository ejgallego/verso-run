import React from "react";
import VirShell from "__VIR_SHELL__";
import katex from "__KATEX__";
import mathCss from "__KATEX_CSS__";
import { createBoundary } from "verso-cast/boundary";
import { createMathComponent } from "verso-cast/katex";
import { PageHost } from "./page.js";
import {
  RunRuntimeProvider,
  RunPlacement,
  createRunRuntime,
  runConsoleCss,
  runCastCss,
} from "./placement.js";

const MathFormula = createMathComponent(katex);
const { Boundary: HostBoundary } = createBoundary(React);

export default function Widget(props) {
  const manifest = props.runRuntimeManifest;
  const wasmPath = props.wasmPath;
  const runtime = React.useMemo(
    () => createRunRuntime({ manifest, wasmPath, contentId: __RUN_RUNTIME_CONTENT_ID__ }),
    [manifest, wasmPath],
  );
  return React.createElement(RunRuntimeProvider, { runtime },
    React.createElement("style", null, runConsoleCss),
    React.createElement("style", null, runCastCss),
    React.createElement("style", null, mathCss),
    React.createElement(VirShell, {
      ...props,
      pageHost: PageHost,
      hostBoundary: HostBoundary,
      runPlacement: RunPlacement,
      mathComponent: MathFormula,
    }));
}
