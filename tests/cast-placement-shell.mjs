// Only the widget-loading shell is controlled; View, Cast preview, and Run workers are real.
import React from "react";

export default function Shell(props) {
  return React.createElement(globalThis.castPlacementView, {
    ...props,
    pos: { uri: "file:///CastEditorFixture.lean", line: 5, character: 0 },
  });
}
