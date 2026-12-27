// Only the widget-loading shell is controlled; View, Cast preview, and Run workers are real.
import React from "react";
export { prepareRuntime } from "lean-vir";

export default function Shell({ generation, ...props }) {
  return generation == null ? null : React.createElement(globalThis.castPlacementView, { ...props, key: generation });
}
