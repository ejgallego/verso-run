import React from "react";
export { acquireRuntimeWasm, prepareRuntime } from "../_out/cast-placement/vir-shell.mjs";

// Use the actual compiled adapter. Only the editor's widget-loading shell is
// replaced, since this test acquires its IR with the ordinary native fixture.
export default function Shell(props) {
  return React.createElement(globalThis.castMathView, props);
}
