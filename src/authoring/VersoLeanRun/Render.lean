/-
Copyright (c) 2026 Lean FRO LLC. All rights reserved.
Released under Apache 2.0 license as described in the file LICENSE.
Author: Emilio J. Gallego Arias
-/
module
public import VersoLeanRun.Model
public import Verso.Output.Html
public section
open Lean Verso.Output
namespace VersoLeanRun

/-- Reader controls and invocation need only this description. Native AST metadata
retains producer ownership and source locations for publication diagnostics. -/
def Experiment.browserDescription (experiment : Experiment) : Json :=
  Json.mkObj [
    ("program", toJson experiment.program),
    ("declaration", toJson experiment.declaration),
    ("callable", toJson experiment.callable),
    ("form", toJson experiment.form),
    ("initialInput", toJson experiment.initialInput),
    ("collapsed", toJson experiment.collapsed)]

/-- Shared input, state, output, and preview controls. -/
def renderControls (experiment : Experiment) : Html := Id.run do
  let scalar := experiment.form.scalar
  let typeName := match scalar with
    | .nat => "Nat" | .uint64 => "UInt64" | .bool => "Bool" | .string => "String"
  -- Name the input by its purpose: the author's label, else the parameter.
  let label := match experiment.label, experiment.parameter with
    | some label, _ => html%{<span>{label}</span>}
    | none, some parameter => html%{<code>{parameter ++ " : " ++ typeName}</code>}
    | none, none => html%{<span>{match scalar with
        | .nat => "Natural number"
        | .uint64 => "Unsigned 64-bit integer"
        | .bool => "Boolean"
        | .string => "Text"}</span>}
  let initial := experiment.initialInput
  let numeric := scalar == .nat || scalar == .uint64
  let placeholder := if numeric then "0" else "Enter text"
  let control := if scalar == .bool then
    let options := if initial == "true" then
      html%{<option value="false">false</option><option value="true" selected="selected">true</option>}
      else html%{<option value="false" selected="selected">false</option><option value="true">true</option>}
    html%{<select>{options}</select>}
    else if experiment.form.multiline then
      -- HTML removes the first leading LF in textarea contents. Preserve the preset.
      html%{<textarea rows="4" maxlength="4096" placeholder={placeholder} spellcheck="false" autocapitalize="off" autocorrect="off" aria-keyshortcuts="Control+Enter Meta+Enter">{"\n" ++ initial}</textarea>}
    else if numeric then
      html%{<input type="text" inputmode="numeric" value={initial} placeholder={placeholder} maxlength="4096" autocomplete="off"/>}
    else html%{<input type="text" value={initial} placeholder={placeholder} maxlength="4096" autocomplete="off" spellcheck="false" autocapitalize="off" autocorrect="off"/>}
  -- The browser fills the hint with the platform's key.
  let hint := if experiment.form.multiline then
    html%{<p class="lean-run-input-hint" hidden="hidden"></p>} else .empty
  -- Name each result after its entry, as a page can hold several.
  let entry := match experiment.declaration.toName with
    | .str _ name => name
    | name => name.toString (escape := false)
  let resultName := s!"Result of {entry}"
  let preview := if experiment.form.isHtml then
    html%{<iframe class="lean-run-preview" title={resultName} sandbox="" referrerpolicy="no-referrer" hidden="hidden"></iframe>}
    else if experiment.form.isAutomaton then
      html%{<div class="lean-run-automaton" role="group" aria-label={resultName} hidden="hidden"/>}
    else if experiment.form.isSequence then
      html%{<div class="lean-run-sequence" role="group" aria-label={resultName} hidden="hidden"/>}
    else if experiment.form.isCanvas then
      html%{<div class="lean-run-canvas" hidden="hidden"/>}
    else if experiment.form.isScene3D then
      html%{<div class="lean-run-scene3d" hidden="hidden"/>}
    else if experiment.form.customResult?.isSome then
      html%{<div class="lean-run-result" hidden="hidden"/>}
    else .empty
  let inputNote := if experiment.form.isAutomaton then
    html%{<p class="lean-run-input-note" role="status"></p>} else .empty
  let console := html%{<div class="lean-run-console">
      <form>
        <label>{label}{control}</label>
        <button type="submit" data-primary="" disabled="disabled">Run</button>
        <button type="button" class="lean-run-stop" disabled="disabled">Stop</button>
      </form>
      {hint}
      <p class="lean-run-input-error" role="alert" hidden="hidden"></p>
      {inputNote}
      <p class="lean-run-status" role="status" aria-live="polite">Ready</p>
      <output class="lean-run-output" aria-label="Result"></output>
      {preview}
      <noscript>Enable JavaScript to run this compiled Lean example.</noscript>
    </div>}
  -- An author-chosen height for frame views; readers can still resize them.
  return match experiment.height with
    | some height => console.setAttribute "style" s!"--lean-run-frame-height: {height}px"
    | none => console

/-- Shared console markup around source already rendered by its native genre. -/
def renderConsole (experiment : Experiment) (source : Array Html) (instanceId : String)
    (rendererUrl : Option String := none) : Html := Id.run do
  let source := Lean.Html.ofArray source
  let sourcePanel := if experiment.collapsed then
    html%{<details class="lean-run-source"><summary>View Lean implementation</summary>{source}</details>}
    else html%{<div class="lean-run-source">{source}</div>}
  let console := html%{<section class="lean-run" data-experiment={experiment.browserDescription.compress} data-instance={instanceId}>
    {sourcePanel}
    {renderControls experiment}
  </section>}
  return match rendererUrl with
    | some url => console.setAttribute "data-lean-run-renderer" url
    | none => console

end VersoLeanRun
