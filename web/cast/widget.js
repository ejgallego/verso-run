import React from "react";
import VirShell from "__VIR_SHELL__";
import { acquireRuntimeWasm, prepareRuntime } from "__VIR_LOADERS__";
import { createBoundary } from "verso-cast/boundary";
import { RunPlacement, RunRuntimeProvider } from "./placement.js";
import katex from "__KATEX__";
import mathCss from "__KATEX_CSS__";
import { createMathComponent } from "verso-cast/katex";
import { createInfoviewWidget } from "verso-cast/infoview";
import { PreviewPanel } from "verso-cast/preview";

const MathFormula = createMathComponent(katex);
const { Boundary } = createBoundary(React);
const CastWidget = createInfoviewWidget(VirShell, props =>
  React.createElement(PreviewPanel, {
    ...props,
    retryLabel: "Retry preview",
    pageErrorTitle: "Page has Lean errors — unaffected Run blocks stay runnable.",
  }));

export default function Widget(props) {
  const manifest = props.runRuntimeManifest;
  const hasManifest = manifest !== null && typeof manifest === "object" && !Array.isArray(manifest);
  const expectedRuntimeContentId = props.expectedRuntimeContentId;
  const wasmPath = props.wasmPath === undefined ? "" : props.wasmPath;
  // Cursor updates decode fresh props. Embedded reads supply their own verified
  // manifest. Only a project asset depends on the widget's full descriptor.
  const assetKey = wasmPath && hasManifest ? JSON.stringify(manifest) : null;
  const prepare = React.useMemo(() => {
    if (typeof wasmPath !== "string" || (wasmPath && assetKey === null)) return null;
    const manifestForAsset = assetKey === null ? null : JSON.parse(assetKey);
    return async (rpcSession, signal) => {
      const { wasmBytes, runtimeManifest } = await acquireRuntimeWasm({
        rpcSession, signal, ...(wasmPath ? { wasmPath } : { expectedRuntimeContentId }),
      });
      return prepareRuntime({
        wasmBytes, runtimeManifest: runtimeManifest ?? manifestForAsset, expectedRuntimeContentId, signal,
      });
    };
  }, [assetKey, expectedRuntimeContentId, wasmPath]);
  return React.createElement(RunRuntimeProvider, { prepare, expectedRuntimeContentId },
    React.createElement("style", null, mathCss),
    React.createElement(CastWidget, {
      ...props, wasmPath: "", runPlacement: RunPlacement, runBoundary: Boundary, mathComponent: MathFormula,
    }));
}
