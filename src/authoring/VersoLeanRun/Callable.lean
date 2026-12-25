/-
Copyright (c) 2026 Lean FRO LLC. All rights reserved.
Released under Apache 2.0 license as described in the file LICENSE.
Author: Emilio J. Gallego Arias
-/
module
public import VersoLeanRun.Model
public meta import VersoLeanRun.Model
public import Verso.Doc.Elab
meta import Verso.Instances.Deriving
public import Verso.Output.Html
public import VersoLeanRun.Preview
public import VersoLeanRun.Views
public meta import Vir.Attributes
public meta import Vir.Compiler.Interface.Classify.Signature
public meta import Lean.ToExpr
public section
open Lean Verso Doc Elab ArgParse
namespace VersoLeanRun

meta section
deriving instance Quote for StringInputMode
deriving instance Quote for InputKind
deriving instance Quote for DisplayContent
deriving instance Quote for PresentationKind
deriving instance Quote for FormKind
end

structure Config where
  entry : Ident
  input : Option String
  label : Option String := none
  height : Option Nat := none
  collapsed : Bool
  multiline : Bool := false

meta instance : FromArgs Config DocElabM where
  fromArgs := Config.mk <$> .named `entry .ident false <*> .named `input .string true <*>
    .named `label .string true <*> .named `height .nat true <*> .flag `collapsed false <*>
    .flag `multiline false

/-- Registration is selected by the Run entry, after independent type/form checks.
Keep VIR's attribute validator authoritative for executable IR and dependencies. -/
private meta def registerEntry (entry : Ident) (name : Name) : DocElabM Unit := do
  unless (vir_export.getState (← getEnv)).contains name do
    withExporting do
      let .ok attr := getAttributeImpl (← getEnv) `vir_export
        | throwErrorAt entry "Missing VIR export attribute"
      withRef entry <| attr.add name entry .global

/-- Imported entries and default model displays get a document-owned export. -/
private meta def callableAdapter (entry : Ident) (name : Name) (value : Expr) : DocElabM Name := do
  let env ← getEnv
  let isLocal := (env.getModuleIdxFor? name).isNone
  if isLocal && value == mkConst name then return name
  let adapter := env.mainModule ++ name ++ `leanRun
  let info ← getConstInfo name
  let type ← Lean.Meta.inferType value
  if let some existing := env.find? adapter then
    unless (env.getModuleIdxFor? adapter).isNone &&
        existing.type == type && existing.value? == some value &&
        (vir_export.getState env).contains adapter do
      throwErrorAt entry "Lean Run adapter name '{adapter}' is already in use"
  else
    withExporting do
      addAndCompile (.defnDecl {
        name := adapter, levelParams := [], type, value,
        hints := .abbrev,
        safety := if info.isUnsafe then .unsafe else .safe }) (logCompileErrors := false)
  return adapter

private meta def unsupportedForm {α : Type} (entry : Ident) (name : Name) (type : Expr)
    (signature : Vir.Interface.ClassifiedSignature) : DocElabM α := do
  let reason : MessageData :=
    if signature.effect != .pure then
      m!"This form cannot run effectful functions (effect: {signature.effect.label}). \
        Move I/O to the document build and export a pure function."
    else if signature.args.size != 1 then
      m!"This form needs one explicit argument; found {signature.args.size}. \
        Export a wrapper taking one String, Nat, Bool, or UInt64 input."
    else
      m!"This form supports homogeneous scalar calls or a scalar input returning Html, CanvasView, Scene3DView, Sequence, Automaton, RuntimeM (DisplayView α), or a rendered view. \
        Use a supported scalar type or return a typed rendered view. \
        A document extension can register a CustomResult presenter for another concrete result type."
  throwErrorAt entry "Lean Run entry '{name}' has type {type}.\n\
    This interface is supported by VIR, but not by this Run form.\n\
    {reason}\nUse a pure homogeneous scalar call, or a String, Nat, Bool, or UInt64 input returning Html, CanvasView, Scene3DView, Sequence, Automaton, RuntimeM (DisplayView α), or a rendered view."

/-- Default displays preserve HTML and otherwise use the model's `ToString` instance. -/
private meta def defaultRenderer (entry : Ident) (type : Expr) : DocElabM Expr :=
  Lean.Meta.withLocalDeclD `value type fun value => do
    let html ← if ← Lean.Meta.isDefEq type (mkConst ``Lean.Html) then pure value
      else
        let text ← try Lean.Meta.mkAppM ``toString #[value]
          catch _ => throwErrorAt entry
            "Lean Run cannot display model type {type} automatically. \
              Provide a ToString instance or return a custom view with '.view render'."
        Lean.Meta.mkAppM ``Lean.Html.text #[text]
    Lean.Meta.mkLambdaFVars #[value] html

private meta def wrapUnary (argument : Expr) (body : Expr) : DocElabM Expr := do
  instantiateMVars (← Lean.Meta.mkLambdaFVars #[argument] body)

/-- Choose the presentation before export classification. Models stay pure until
this document-owned adapter renders a sequence or starts a worker-local session. -/
private meta def describePresentation (entry : Ident) (name : Name) (info : ConstantInfo) :
    DocElabM (PresentationKind × Expr) := do
  let original := mkConst name
  let type ← Lean.Meta.whnf info.type
  match type with
  | .forallE binder domain result .default =>
    if !info.levelParams.isEmpty then return (.text, original)
    Lean.Meta.withLocalDeclD binder domain fun argument => do
      let result ← Lean.Meta.whnf (result.instantiate1 argument)
      if result.isConstOf ``Lean.Html then
        return (.html, ← wrapUnary argument (← Lean.Meta.mkAppM ``Preview.renderHtml #[mkApp original argument]))
      if ← Lean.Meta.isDefEq result (mkConst ``SequenceView) then
        return (.sequence, ← wrapUnary argument (← Lean.Meta.mkAppM ``Preview.renderSequence #[mkApp original argument]))
      if ← Lean.Meta.isDefEq result (mkConst ``AutomatonView) then
        return (.automaton, ← wrapUnary argument (← Lean.Meta.mkAppM ``Preview.renderAutomaton #[mkApp original argument]))
      let displayType := fun frame => mkApp (mkConst ``Lean.Vir.RuntimeM) (mkApp (mkConst ``DisplayView) (mkConst frame))
      if ← Lean.Meta.isDefEq result (displayType ``Lean.Html) then
        return (.display .html, ← wrapUnary argument (← Lean.Meta.mkAppM ``Preview.renderDisplay #[mkApp original argument]))
      if ← Lean.Meta.isDefEq result (displayType ``CanvasView) then
        return (.display .canvas, original)
      if ← Lean.Meta.isDefEq result (mkConst ``CanvasView) then return (.canvas, original)
      if ← Lean.Meta.isDefEq result (mkConst ``Scene3DView) then return (.scene3d, original)
      let sequence := result.isAppOfArity ``Sequence 1
      let automaton := result.isAppOfArity ``Automaton 1
      if !sequence && !automaton then
        let scalarBuiltIn := result.isConstOf ``String || result.isConstOf ``Nat ||
          result.isConstOf ``Bool || result.isConstOf ``UInt64
        if !scalarBuiltIn then
          if (← Lean.Meta.synthInstance? (mkApp (mkConst ``CustomResult) result)).isSome then
            if let .const resultType [] := result then
              return (.custom resultType.toString, original)
            throwErrorAt entry "Lean Run CustomResult presenter requires a concrete, unparameterized structure or inductive result type; got {result}."
        return (.text, original)
      if result.hasFVar then
        throwErrorAt entry "Lean Run automatic display needs a fixed model type. \
          Return a rendered view for a model whose type depends on the input."
      let render ← defaultRenderer entry result.getAppArgs[0]!
      let model := mkApp original argument
      let display ← if sequence then do
          let view ← Lean.Meta.mkAppM ``Sequence.view #[model, render]
          Lean.Meta.mkAppM ``Preview.renderSequence #[view]
        else do
          let label ← Lean.Meta.withLocalDeclD `index (mkConst ``Nat) fun index => do
            Lean.Meta.mkLambdaFVars #[index] (← Lean.Meta.mkAppM ``toString #[index])
          let view ← Lean.Meta.mkAppM ``Automaton.view #[model, render, label]
          Lean.Meta.mkAppM ``Preview.renderAutomaton #[view]
      return (if sequence then .sequence else .automaton, ← wrapUnary argument display)
  | _ => return (.text, original)

/-- Classify an explicitly resolved callable independently of genre-specific command elaboration.
Default model displays and imported entries receive a document-owned export. -/
meta def describeEntry (config : Config) (name : Name) (source : Syntax) : DocElabM Experiment := do
  if isPrivateName name then
    throwErrorAt config.entry "Lean Run entry '{name}' is private. \
      Export a public wrapper or remove 'private'."
  let info ← getConstInfo name
  if isNoncomputable (← getEnv) name then
    throwErrorAt config.entry "Lean Run entry '{name}' is non-executable.\n\
      Type: {info.type}\nUse an executable public definition instead of a noncomputable value."
  let entryType ← Lean.Meta.whnf info.type
  let (mode, value) ← describePresentation config.entry name info
  -- Validate the actual exported callable, including a generated model display.
  let sourceName := name
  let callableType ← if value == mkConst name then pure info.type else Lean.Meta.inferType value
  let callSignature ← match ← Vir.Interface.analyzeExportInterface callableType with
    | .ok sig => pure sig
    | .error (.classification (.inContext (.signatureResult _) .leanIO)) =>
      throwErrorAt config.entry "Lean Run entry '{name}' has type {info.type}.\n\
        Lean's IO cannot run in the browser. Move I/O to the document build and export a pure function."
    | .error error => throwErrorAt config.entry
        "Lean Run entry '{name}' has an unsupported VIR interface.\n\
          Type: {info.type}\nVIR: {error.toMessageData}"
  let form : FormKind ← match callSignature.args, callSignature.effect with
    | #[argument], effect => do
      unless effect == (if mode.isLive then .runtime else .pure) do
        unsupportedForm (α := Unit) config.entry sourceName entryType callSignature
      let input ← match argument.type with
        | .string => pure (InputKind.string (if config.multiline then .multiline else .line))
        | .nat => pure .nat
        | .bool => pure .bool
        | .uint64 => pure .uint64
        | _ => unsupportedForm config.entry sourceName entryType callSignature
      let admitted := match mode, callSignature.result with
        | .sequence, .structure result .. => result == ``Sequence
        | .automaton, .structure result .. => result == ``AutomatonSession
        | .display _, .structure result .. => result == ``DisplayView
        | .canvas, .structure result .. => result == ``CanvasView
        | .scene3d, .structure result .. => result == ``Scene3DView
        | .html, .structure result .. => result == ``Preview.RenderedHtml
        | .custom resultType, .structure result .. => result.toString == resultType
        | .custom resultType, .customInductive result .. => result.toString == resultType
        | .text, result => result == argument.type
        | _, _ => false
      unless admitted do
        unsupportedForm (α := Unit) config.entry sourceName entryType callSignature
      pure { input, presentation := mode }
    | _, _ => unsupportedForm config.entry sourceName entryType callSignature
  if config.multiline && form.scalar != .string then
    throwErrorAt config.entry "Lean Run multiline input requires a String argument"
  if form.scalar == .bool then
    if let some input := config.input then
      unless input == "true" || input == "false" do
        throwErrorAt config.entry "Lean Run Boolean preset must be 'true' or 'false'"
  if config.label.any (·.all Char.isWhitespace) then
    throwErrorAt config.entry "Lean Run label must not be empty"
  if let some height := config.height then
    unless form.isHtml || form.isSequence || form.presentation == .automaton || form.presentation == .display .html do
      throwErrorAt config.entry "Lean Run height applies only to HTML previews, sequences, automata and HTML displays"
    unless 80 ≤ height && height ≤ 1200 do
      throwErrorAt config.entry "Lean Run height must be between 80 and 1200 pixels"
  -- `(seed : String) → ...` names its input; an arrow type's binder is anonymous.
  let parameter := match entryType with
    | .forallE binder .. =>
      if binder.isAnonymous || binder.hasMacroScopes || binder.isInaccessibleUserName then none
      else some (binder.toString (escape := false))
    | _ => none
  let name ← callableAdapter config.entry name value
  registerEntry config.entry name
  let env ← getEnv
  let pos := (← getFileMap).toPosition <| source.getPos?.getD 0
  let experiment : Experiment := {
    program := env.mainModule.toString, declaration := sourceName.toString, callable := name.toString, form,
    producerModule := match env.getModuleIdxFor? name with
      | some idx => env.header.moduleNames[idx.toNat]!.toString
      | none => env.mainModule.toString,
    initialInput := config.input.getD (if form.scalar == .nat || form.scalar == .uint64 then "0"
      else if form.scalar == .bool then "false" else ""),
    collapsed := config.collapsed,
    sourceLine := pos.line, sourceColumn := pos.column,
    label := config.label, parameter, height := config.height }
  return experiment

/-- Quote validated metadata for native genre constructors. -/
meta def quoteExperiment (experiment : Experiment) : DocElabM Term := do
  return ← `(VersoLeanRun.Experiment.mk
    $(quote experiment.program) $(quote experiment.declaration) $(quote experiment.form)
    $(quote experiment.initialInput)
    $(quote experiment.collapsed)
    $(quote experiment.sourceLine) $(quote experiment.sourceColumn)
    $(quote experiment.producerModule) $(quote experiment.callable)
    $(quote experiment.label) $(quote experiment.parameter) $(quote experiment.height))

end VersoLeanRun
