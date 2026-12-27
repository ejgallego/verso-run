// Only the widget-loading shell is controlled; View, Cast preview, and Run workers are real.
import React from "react";
export { acquireRuntimeWasm, prepareRuntime } from "../_out/cast-placement/vir-shell.mjs";

export default function Shell({ generation, ...props }) {
  return generation == null ? null : React.createElement(globalThis.castPlacementView, { ...props, key: generation });
}
