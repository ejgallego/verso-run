import VersoRunGuide
import GuideResources
import VersoLeanRun.Publish
open Verso Genre Manual

def main := manualMain (%doc VersoRunGuide)
  (config := { contentSecurityPolicy := { allowWebAssemblyCompilation := true }
               extraCss := {CSS.mk (include_str "../web/demo-code.css"), CSS.mk r#"
main pre {
  padding: 0.8em 1em;
  border: 1px solid color-mix(in srgb, currentColor 22%, transparent);
  border-radius: 0.3em;
}
main table.tabular { width: 100%; margin-inline: 0; border-collapse: collapse; }
main table.tabular :is(td, th) {
  padding: 0.5em 0.8em 0.5em 0;
  border-bottom: 1px solid color-mix(in srgb, currentColor 18%, transparent);
  text-align: left;
  vertical-align: top;
}
@media (min-width: 900px) {
  main table.tabular td:first-child > p > code { white-space: nowrap; }
}
@media (max-width: 600px) {
  main table.tabular { font-size: 0.85em; }
  main table.tabular :is(td, th) { overflow-wrap: anywhere; }
}
/* Reserve room for heading permalinks instead of letting their absolute
   positioning extend the page beyond a narrow viewport. */
@media (max-width: 600px) {
  main .permalink-widget.inline { display: inline-block; width: 1.5em; }
}
"#} })
  (extraSteps := [VersoLeanRun.publish VersoRunGuide.resources])
