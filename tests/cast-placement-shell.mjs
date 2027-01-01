// Only the widget-loading shell is controlled; View, Cast preview, and Run workers are real.
import React from "react";
export { acquireRuntimeWasm, prepareRuntime } from "../_out/cast-placement/vir-shell.mjs";

export default function Shell({ generation, ...props }) {
  if (props.wasmPath !== "") throw Error("Worker path leaked into the panel");
  return generation == null ? null : React.createElement(globalThis.castPlacementView, { ...props, key: generation });
}
