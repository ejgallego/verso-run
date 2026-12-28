import LeanRunGallery.Examples
import LeanRunGallery.Resources
import VersoLeanRun.Publish

open Verso Genre Manual

def main :=
  manualMain (%doc LeanRunGallery.Examples)
    (config := { extraCss := {CSS.mk (include_str "../../web/demo.css"),
                              CSS.mk (include_str "../../web/demo-examples.css"),
                              CSS.mk (include_str "../../web/demo-code.css")}
                 contentSecurityPolicy := { allowWebAssemblyCompilation := true } })
    (extraSteps := [VersoLeanRun.publish LeanRunGallery.resources])
